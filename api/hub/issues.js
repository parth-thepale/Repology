/**
 * GET /api/hub/issues
 * Vercel Serverless Function for unauthenticated public GitHub issue discovery.
 * Uses REST `GET /search/issues` exclusively (no GraphQL, no N+1 `/repos/*` hydration).
 */

import {
  MAX_SEARCH_RESULTS,
  buildIssueSearchQuery,
  sanitizeHttpsUrl,
  validateIssueSearchParams,
  validateRepoSlug,
} from '../_lib/validation.js';
import { CACHE_TTLS, executeCachedDiscoveryRequest, hubCache } from '../_lib/cache.js';
import { ipRateLimiter, upstreamBudgetGuard } from '../_lib/rate-limit.js';
import { githubRequest } from '../_lib/github.js';
import { extractIssueBodyEvidence } from '../../src/hub/beginner-discovery.js';

const REST_CURSOR_REGEX = /^rest_page_(\d+)$/;

const REST_SORT_PARAMS = Object.freeze({
  updated: 'updated',
  created: 'created',
  comments: 'comments',
  reactions: 'reactions-+1',
});

function normalizeLabelColor(color) {
  if (typeof color !== 'string') return null;
  const trimmed = color.trim().replace(/^#/, '');
  return /^[0-9a-fA-F]{3,8}$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

function normalizeLabels(rawLabels) {
  if (!Array.isArray(rawLabels)) return [];
  return rawLabels
    .filter((l) => l && typeof l.name === 'string' && l.name.trim())
    .slice(0, 6)
    .map((l) => ({
      name: l.name.trim(),
      color: normalizeLabelColor(l.color),
    }));
}

function parseRepoSlugFromApiUrl(repositoryUrl) {
  if (typeof repositoryUrl !== 'string') return null;
  try {
    const parsed = new URL(repositoryUrl);
    if (parsed.origin !== 'https://api.github.com') return null;
    const match = parsed.pathname.match(/^\/repos\/([^/]+\/[^/]+)$/);
    if (!match) return null;
    const slugCheck = validateRepoSlug(match[1]);
    return slugCheck.ok && slugCheck.value ? slugCheck.value : null;
  } catch {
    return null;
  }
}

/**
 * Normalizes a GitHub REST `/search/issues` item into the canonical Hub issue schema.
 * Never triggers N+1 `/repos/*` requests; missing repository metrics remain explicitly null.
 */
export function normalizeRestIssueItem(item) {
  if (!item || typeof item !== 'object' || item.pull_request || item.repository?.private === true) {
    return null;
  }

  const htmlUrl = sanitizeHttpsUrl(item.html_url);
  const fullName = parseRepoSlugFromApiUrl(item.repository_url);
  const title = typeof item.title === 'string' ? item.title.trim() : '';
  const issueNum = Number(item.number);
  if (!htmlUrl || !fullName || !title || !Number.isSafeInteger(issueNum) || issueNum <= 0) {
    return null;
  }
  try {
    const parsedHtml = new URL(htmlUrl);
    if (
      parsedHtml.origin !== 'https://github.com' ||
      !parsedHtml.pathname.toLowerCase().startsWith(`/${fullName.toLowerCase()}/issues/`)
    ) {
      return null;
    }
  } catch {
    return null;
  }

  const hasAssigneeData = Array.isArray(item.assignees) || item.assignee !== undefined;
  const assigneeCount = Array.isArray(item.assignees) ? item.assignees.length : item.assignee ? 1 : 0;
  const rawState = typeof item.state === 'string' ? item.state.trim().toUpperCase() : '';
  const state = rawState === 'OPEN' || rawState === 'CLOSED' ? rawState : 'UNKNOWN';
  const commentsNum =
    item.comments !== undefined && item.comments !== null && item.comments !== '' && Number.isFinite(Number(item.comments)) && Number(item.comments) >= 0
      ? Number(item.comments)
      : null;

  return {
    id: String(item.node_id || item.id || `${fullName}#${issueNum}`),
    number: issueNum,
    title,
    htmlUrl,
    state,
    stateReason:
      typeof item.state_reason === 'string' && item.state_reason.trim() ? item.state_reason.trim() : null,
    createdAt: typeof item.created_at === 'string' && item.created_at.trim() ? item.created_at.trim() : null,
    updatedAt: typeof item.updated_at === 'string' && item.updated_at.trim() ? item.updated_at.trim() : null,
    commentsCount: commentsNum,
    isUnassigned: hasAssigneeData ? assigneeCount === 0 : null,
    isDraft: item.draft === true,
    isLocked: item.locked === true ? true : item.locked === false ? false : null,
    activeLockReason:
      typeof item.active_lock_reason === 'string' && item.active_lock_reason.trim()
        ? item.active_lock_reason.trim()
        : null,
    labels: normalizeLabels(item.labels),
    descriptionEvidence: extractIssueBodyEvidence(item.body),
    repository: {
      fullName,
      htmlUrl: `https://github.com/${fullName}`,
      primaryLanguage: null,
      stargazersCount: null,
      pushedAt: null,
      isArchived: item.repository?.archived === true ? true : item.repository?.archived === false ? false : null,
      archiveStatus:
        item.repository?.archived === true ? 'archived' : item.repository?.archived === false ? 'active' : 'unknown',
      licenseSpdx: null,
    },
    provenance: {
      categoryLabeling: 'GitHub-labeled',
      difficultyEstimate: 'Unverified',
      repoCadence: 'UNKNOWN',
      repoCadenceSource: 'Unavailable in REST search',
    },
  };
}

/**
 * Factory creating the `GET /api/hub/issues` handler with injectable dependencies for deterministic testing.
 */
export function createIssuesHandler({
  cache = hubCache,
  ipLimiter = ipRateLimiter,
  budgetGuard = upstreamBudgetGuard,
  fetchImpl = globalThis.fetch,
  nowFn = () => Date.now(),
  sleepFn,
  randomFn,
} = {}) {
  return async function handleIssuesRequest(request) {
    return executeCachedDiscoveryRequest(request, {
      cache,
      ipLimiter,
      validateParams: validateIssueSearchParams,
      ttl: CACHE_TTLS.issues,
      cacheProfile: 'issues',
      nowFn,
      fetchUpstream: async (params) => {
        const builtQuery = buildIssueSearchQuery(params);
        if (!builtQuery.ok) {
          return {
            ok: false,
            status: 400,
            code: builtQuery.error.code,
            message: builtQuery.error.message,
            degraded: false,
          };
        }

        let restPage = 1;
        if (params.cursor) {
          const restCursorMatch = params.cursor.match(REST_CURSOR_REGEX);
          if (!restCursorMatch) {
            return {
              ok: false,
              status: 400,
              code: 'INVALID_PARAMETER',
              message: 'Pagination cursor is incompatible with REST search; restart from page 1.',
              degraded: false,
            };
          }
          restPage = Number.parseInt(restCursorMatch[1], 10);
        }

        if (!Number.isSafeInteger(restPage) || restPage < 1 || restPage * params.perPage > MAX_SEARCH_RESULTS) {
          return {
            ok: false,
            status: 400,
            code: 'INVALID_PARAMETER',
            message: `Requested page exceeds GitHub Search's ${MAX_SEARCH_RESULTS}-result pagination limit.`,
            degraded: false,
          };
        }

        const upstreamParams = new URLSearchParams({
          q: builtQuery.query,
          sort: REST_SORT_PARAMS[params.sort] || 'updated',
          order: 'desc',
          per_page: String(params.perPage),
          page: String(restPage),
        });

        const upstreamUrl = `https://api.github.com/search/issues?${upstreamParams.toString()}`;
        const restRes = await githubRequest(upstreamUrl, {
          bucket: 'rest-search',
          fetchImpl,
          budgetGuard,
          nowFn,
          ...(sleepFn ? { sleepFn } : {}),
          ...(randomFn ? { randomFn } : {}),
        });

        if (!restRes.ok) {
          return restRes;
        }

        const rawData = restRes.data;
        if (!rawData || typeof rawData !== 'object' || !Array.isArray(rawData.items)) {
          return {
            ok: false,
            status: 502,
            code: 'UPSTREAM_ERROR',
            message: 'GitHub returned an invalid issue search payload (missing items array).',
            retryAfterSeconds: null,
          };
        }

        const rawItems = rawData.items;
        let malformedItemCount = 0;
        const items = [];
        for (const rawItem of rawItems) {
          const normalized = normalizeRestIssueItem(rawItem);
          if (normalized) {
            items.push(normalized);
          } else {
            const isExpectedFilterSkip =
              rawItem && typeof rawItem === 'object' && (Boolean(rawItem.pull_request) || rawItem.repository?.private === true);
            if (!isExpectedFilterSkip) {
              malformedItemCount += 1;
            }
          }
        }

        const hasValidTotal =
          rawData.total_count !== undefined &&
          rawData.total_count !== null &&
          rawData.total_count !== '' &&
          Number.isFinite(Number(rawData.total_count));
        const totalCount = hasValidTotal ? Math.max(0, Number(rawData.total_count)) : items.length;
        const maxReachable = Math.floor(MAX_SEARCH_RESULTS / params.perPage) * params.perPage;
        const cappedTotalCount = Math.min(totalCount, maxReachable);
        const hasNextPage =
          (restPage + 1) * params.perPage <= MAX_SEARCH_RESULTS && restPage * params.perPage < cappedTotalCount;
        const incompleteResults = Boolean(rawData.incomplete_results);
        const partialResponse = incompleteResults || malformedItemCount > 0 || !hasValidTotal;

        return {
          ok: true,
          payload: {
            ok: true,
            source: 'github-rest-search',
            meta: {
              perPage: params.perPage,
              totalCount,
              totalCountKnown: hasValidTotal,
              incompleteResults,
              malformedItemCount,
              partialResponse,
              hasNextPage,
              endCursor: hasNextPage ? `rest_page_${restPage + 1}` : null,
              hasPreviousPage: restPage > 1,
              startCursor: restPage > 1 ? `rest_page_${restPage - 1}` : null,
              graphqlCost: null,
              cache: 'MISS',
              degraded: partialResponse,
              generatedAt: new Date(nowFn()).toISOString(),
            },
            items,
          },
        };
      },
    });
  };
}

const defaultHandler = createIssuesHandler();

export async function GET(request) {
  return defaultHandler(request);
}
