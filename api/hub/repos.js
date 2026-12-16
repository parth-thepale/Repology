/**
 * GET /api/hub/repos
 * Vercel Serverless Function for unauthenticated public GitHub repository discovery.
 * Reuses validation, L1 cache + coalescing, rate-limit guards, GitHub REST client, and Response helpers.
 */

import {
  MAX_REPO_PAGE,
  MAX_SEARCH_RESULTS,
  buildRepoSearchQuery,
  sanitizeHttpsUrl,
  validateRepoSearchParams,
} from '../_lib/validation.js';
import { CACHE_TTLS, executeCachedDiscoveryRequest, hubCache } from '../_lib/cache.js';
import { ipRateLimiter, upstreamBudgetGuard } from '../_lib/rate-limit.js';
import { githubRequest } from '../_lib/github.js';
import { computeActivityCadence } from '../_lib/response.js';

function truncateText(text, maxLen = 280) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 3)}...` : trimmed;
}

/**
 * Normalizes a GitHub REST repository search item into a lean, safe schema.
 * Drops private repositories defensively even if upstream returns an unexpected entry.
 * @param {object} raw
 * @param {{ beginnerFriendly?: boolean, nowMs?: number }} [options]
 */
export function normalizeRepoItem(raw, { beginnerFriendly = false, nowMs = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object' || raw.private === true) {
    return null;
  }

  const fullName = typeof raw.full_name === 'string' ? raw.full_name.trim() : '';
  const owner = typeof raw.owner?.login === 'string' ? raw.owner.login.trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const htmlUrl = sanitizeHttpsUrl(raw.html_url);

  if (!fullName || !owner || !name || !htmlUrl) {
    return null;
  }

  const licenseRaw = typeof raw.license?.spdx_id === 'string' ? raw.license.spdx_id.trim() : '';
  const licenseSpdx = licenseRaw && licenseRaw !== 'NOASSERTION' ? licenseRaw : null;

  const topics = Array.isArray(raw.topics)
    ? raw.topics
        .filter((t) => typeof t === 'string' && t.trim())
        .map((t) => t.trim().toLowerCase())
        .slice(0, 6)
    : [];

  const pushedAt = typeof raw.pushed_at === 'string' ? raw.pushed_at : null;
  const cadence = computeActivityCadence(pushedAt, nowMs);

  return {
    fullName,
    owner,
    name,
    ownerAvatarUrl: sanitizeHttpsUrl(raw.owner?.avatar_url),
    description: truncateText(raw.description, 280),
    htmlUrl,
    primaryLanguage: typeof raw.language === 'string' && raw.language ? raw.language : null,
    stargazersCount: Number.isFinite(Number(raw.stargazers_count)) ? Number(raw.stargazers_count) : 0,
    forksCount: Number.isFinite(Number(raw.forks_count)) ? Number(raw.forks_count) : 0,
    openIssuesAndPrsCount: Number.isFinite(Number(raw.open_issues_count)) ? Number(raw.open_issues_count) : 0,
    hasIssues: raw.has_issues !== false,
    isArchived: Boolean(raw.archived),
    isFork: Boolean(raw.fork),
    defaultBranch: typeof raw.default_branch === 'string' && raw.default_branch ? raw.default_branch : 'main',
    licenseSpdx,
    topics,
    pushedAt,
    updatedAt: typeof raw.updated_at === 'string' ? raw.updated_at : null,
    signals: {
      cadence,
      cadenceSource: cadence === 'UNKNOWN' ? 'Unavailable' : 'Repology-estimated (from GitHub pushedAt)',
      hasBeginnerIssueFilterMatch: Boolean(beginnerFriendly),
    },
  };
}

/**
 * Factory creating the `GET /api/hub/repos` handler with injectable dependencies for deterministic testing.
 */
export function createReposHandler({
  cache = hubCache,
  ipLimiter = ipRateLimiter,
  budgetGuard = upstreamBudgetGuard,
  fetchImpl = globalThis.fetch,
  nowFn = () => Date.now(),
  sleepFn,
  randomFn,
} = {}) {
  return async function handleReposRequest(request) {
    return executeCachedDiscoveryRequest(request, {
      cache,
      ipLimiter,
      validateParams: validateRepoSearchParams,
      ttl: CACHE_TTLS.repos,
      cacheProfile: 'repos',
      nowFn,
      fetchUpstream: async (params) => {
        const builtQuery = buildRepoSearchQuery(params);
        if (!builtQuery.ok) {
          return {
            ok: false,
            status: 400,
            code: builtQuery.error.code,
            message: builtQuery.error.message,
            degraded: false,
          };
        }

        const upstreamParams = new URLSearchParams({
          q: builtQuery.query,
          per_page: String(params.perPage),
          page: String(params.page),
        });
        if (params.sort !== 'best-match') {
          upstreamParams.set('sort', params.sort);
          upstreamParams.set('order', params.order);
        }

        const upstreamUrl = `https://api.github.com/search/repositories?${upstreamParams.toString()}`;
        const upstreamRes = await githubRequest(upstreamUrl, {
          bucket: 'rest-search',
          fetchImpl,
          budgetGuard,
          nowFn,
          ...(sleepFn ? { sleepFn } : {}),
          ...(randomFn ? { randomFn } : {}),
        });

        if (!upstreamRes.ok) {
          return upstreamRes;
        }

        const rawData = upstreamRes.data;
        if (!rawData || typeof rawData !== 'object' || !Array.isArray(rawData.items)) {
          return {
            ok: false,
            status: 502,
            code: 'UPSTREAM_ERROR',
            message: 'GitHub returned an invalid repository search payload (missing items array).',
            retryAfterSeconds: null,
          };
        }

        const rawItems = rawData.items;
        const currentMs = nowFn();
        let malformedItemCount = 0;
        const items = [];
        for (const rawItem of rawItems) {
          const normalized = normalizeRepoItem(rawItem, { beginnerFriendly: params.beginnerFriendly, nowMs: currentMs });
          if (normalized) {
            items.push(normalized);
          } else if (!(rawItem && typeof rawItem === 'object' && rawItem.private === true)) {
            malformedItemCount += 1;
          }
        }

        const totalCount = Math.max(0, Number(rawData.total_count) || 0);
        const maxReachable = Math.min(MAX_SEARCH_RESULTS, MAX_REPO_PAGE * params.perPage);
        const cappedTotalCount = Math.min(totalCount, maxReachable);
        const hasNextPage = params.page < MAX_REPO_PAGE && params.page * params.perPage < cappedTotalCount;
        const incompleteResults = Boolean(rawData.incomplete_results);

        return {
          ok: true,
          payload: {
            ok: true,
            source: 'github-rest-search',
            meta: {
              page: params.page,
              perPage: params.perPage,
              totalCount,
              cappedTotalCount,
              incompleteResults,
              malformedItemCount,
              partialResponse: incompleteResults || malformedItemCount > 0,
              hasNextPage,
              hasPrevPage: params.page > 1,
              cache: 'MISS',
              degraded: incompleteResults || malformedItemCount > 0,
              generatedAt: new Date(currentMs).toISOString(),
            },
            items,
          },
        };
      },
    });
  };
}

const defaultHandler = createReposHandler();

export async function GET(request) {
  return defaultHandler(request);
}
