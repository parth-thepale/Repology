/**
 * Dedicated server-side authenticated GitHub REST client for Repology Core repository analysis.
 * Completely isolated from Hub's tokenless `api/_lib/github.js` and `upstreamBudgetGuard`.
 *
 * Security invariants:
 * - Reads credential strictly from server environment variable `GITHUB_ANALYSIS_TOKEN`.
 * - Never sends requests to non-api.github.com origins or disallowed endpoints.
 * - Never exposes credentials in URLs, responses, error messages, or logs.
 * - Fails explicitly with 503 ANALYSIS_UNCONFIGURED when credential is missing or malformed.
 */

import { parseRateLimitHeaders } from './github.js';
import { createUpstreamBudgetGuard, parseRetryAfterSeconds } from './rate-limit.js';
import { redactSensitiveText } from './response.js';

const GITHUB_API_ORIGIN = 'https://api.github.com';
const API_VERSION = '2022-11-28';
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_TOTAL_DEADLINE_MS = 9000;
const DEFAULT_MAX_CONCURRENT = 4;
const MIN_RETRY_HEADROOM_MS = 1000;
const MAX_TRANSIENT_RETRIES = 1;
const TRANSIENT_STATUSES = new Set([502, 503, 504]);
const OWNER_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9_-]*[a-zA-Z0-9])?$/;
const REPO_REGEX = /^[a-zA-Z0-9_.-]+$/;
const VALID_TOKEN_REGEX = /^[\x21-\x7e]+$/;

/**
 * Isolated budget guard for authenticated Core analysis (5,000 req/hr typical capacity).
 * Separate from Hub's unauthenticated Search guard (`upstreamBudgetGuard`).
 */
export const analysisBudgetGuard = createUpstreamBudgetGuard({
  restSearchPerMin: 120,
  lowWaterRemaining: 5,
});

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function redactToken(value, token) {
  let text = redactSensitiveText(value);
  if (token && typeof text === 'string' && text.includes(token)) {
    text = text.split(token).join('[REDACTED]');
  }
  return text;
}

/**
 * Resolves and validates the server-only GitHub analysis credential.
 * Returns null if missing, empty, or malformed.
 * @param {string | undefined} [rawToken]
 * @returns {string | null}
 */
export function resolveAnalysisToken(rawToken = process.env.GITHUB_ANALYSIS_TOKEN) {
  if (typeof rawToken !== 'string') return null;
  const trimmed = rawToken.trim();
  if (!trimmed || !VALID_TOKEN_REGEX.test(trimmed)) return null;
  return trimmed;
}

/**
 * Strict endpoint allowlist for Core repository analysis read-only REST calls.
 * Blocks SSRF, path traversal, double-encoded traversal, GraphQL, and unrelated API routes.
 * @param {string} rawUrl
 * @returns {{ ok: true, url: string } | { ok: false, message: string }}
 */
export function assertAllowedAnalysisEndpoint(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, message: 'Empty upstream GitHub URL.' };
  }
  const trimmed = rawUrl.trim();
  if (/[\x00-\x1f\x7f\\@]/.test(trimmed)) {
    return { ok: false, message: 'Blocked malformed upstream GitHub URL.' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, message: 'Invalid upstream GitHub URL.' };
  }

  if (parsed.origin !== GITHUB_API_ORIGIN || parsed.username || parsed.password) {
    return { ok: false, message: 'Upstream host is restricted to api.github.com.' };
  }

  let decodedPath;
  let doubleDecodedPath;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
    doubleDecodedPath = /%[0-9a-f]{2}/i.test(decodedPath)
      ? decodeURIComponent(decodedPath)
      : decodedPath;
  } catch {
    return { ok: false, message: 'Malformed encoding in upstream GitHub URL.' };
  }

  const hasTraversalOrBackslash = (p) =>
    /[\x00-\x1f\x7f\\]/.test(p) || /(?:^|\/)\.\.(?:\/|$)/.test(p) || /(?:^|\/)\.(?:\/|$)/.test(p);

  if (hasTraversalOrBackslash(parsed.pathname) || hasTraversalOrBackslash(decodedPath) || hasTraversalOrBackslash(doubleDecodedPath)) {
    return { ok: false, message: 'Path traversal is not permitted in upstream URLs.' };
  }

  const rawSegments = parsed.pathname.split('/').filter(Boolean);
  if (rawSegments.length < 3 || rawSegments[0] !== 'repos') {
    return { ok: false, message: 'Upstream GitHub endpoint is not on the analysis allowlist.' };
  }

  let owner;
  let repo;
  try {
    owner = decodeURIComponent(rawSegments[1]);
    repo = decodeURIComponent(rawSegments[2]);
  } catch {
    return { ok: false, message: 'Invalid repository identifier encoding.' };
  }

  if (
    !owner ||
    !repo ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..' ||
    !OWNER_REGEX.test(owner) ||
    !REPO_REGEX.test(repo)
  ) {
    return { ok: false, message: 'Invalid repository identifier in upstream URL.' };
  }

  const rest = rawSegments.slice(3);
  const allowed =
    rest.length === 0 ||
    (rest.length === 1 && (rest[0] === 'languages' || rest[0] === 'readme')) ||
    (rest.length === 2 && rest[0] === 'commits' && Boolean(rest[1])) ||
    (rest.length === 3 && rest[0] === 'git' && rest[1] === 'trees' && Boolean(rest[2])) ||
    (rest.length >= 1 && rest[0] === 'contents');

  if (!allowed) {
    return { ok: false, message: 'Upstream GitHub endpoint is not on the analysis allowlist.' };
  }

  return { ok: true, url: parsed.toString() };
}

/**
 * Creates a bounded concurrency limiter (FIFO semaphore) for upstream GitHub requests.
 * @param {number} [maxConcurrent=4]
 */
export function createConcurrencyLimiter(maxConcurrent = DEFAULT_MAX_CONCURRENT) {
  const limit = Math.max(1, Number.isFinite(maxConcurrent) ? Math.floor(maxConcurrent) : DEFAULT_MAX_CONCURRENT);
  let active = 0;
  const queue = [];

  return async function runWithLimit(fn) {
    if (active >= limit) {
      await new Promise((resolve) => queue.push(resolve));
    }
    active += 1;
    try {
      return await fn();
    } finally {
      active -= 1;
      const next = queue.shift();
      if (next) next();
    }
  };
}

function computeRateLimitRetrySeconds(rateInfo, guardAfter, nowMs) {
  if (rateInfo.retryAfterSeconds !== null && rateInfo.retryAfterSeconds > 0) {
    return rateInfo.retryAfterSeconds;
  }
  if (Number.isFinite(rateInfo.resetEpoch)) {
    const resetDelta = Math.ceil((rateInfo.resetEpoch * 1000 - nowMs) / 1000);
    if (resetDelta > 0) return resetDelta;
  }
  return guardAfter.inCooldown ? guardAfter.cooldownSecondsRemaining : 60;
}

function computeJitteredBackoffMs(attempt, randomFn = Math.random) {
  const baseMs = 200 * Math.pow(2, attempt);
  return baseMs + Math.floor(randomFn() * 150);
}

/**
 * Creates an authenticated server-side GitHub REST client with token secrecy,
 * bounded concurrency, in-flight GET deduplication, rate-limit tracking, Retry-After
 * handling, and bounded transient retries.
 */
export function createAnalysisGitHubClient({
  getToken = () => process.env.GITHUB_ANALYSIS_TOKEN,
  fetchImpl = globalThis.fetch,
  budgetGuard = analysisBudgetGuard,
  maxConcurrent = DEFAULT_MAX_CONCURRENT,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  totalDeadlineMs = DEFAULT_TOTAL_DEADLINE_MS,
  nowFn = () => Date.now(),
  sleepFn = defaultSleep,
  randomFn = Math.random,
} = {}) {
  const runLimited = createConcurrencyLimiter(maxConcurrent);
  const inFlight = new Map();

  async function request(endpointUrl, { accept = 'application/vnd.github+json', asRawText = false, deadlineAtMs = null, bypassDedupe = false } = {}) {
    const token = resolveAnalysisToken(getToken());
    if (!token) {
      return {
        ok: false,
        status: 503,
        code: 'ANALYSIS_UNCONFIGURED',
        message: 'Server-side GitHub analysis credential is not configured.',
        retryAfterSeconds: null,
        degraded: true,
      };
    }

    const endpointCheck = assertAllowedAnalysisEndpoint(endpointUrl);
    if (!endpointCheck.ok) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_PARAMETER',
        message: endpointCheck.message,
        retryAfterSeconds: null,
        degraded: false,
      };
    }

    const dedupeKey = `${endpointCheck.url}|${accept}|${asRawText ? 'text' : 'json'}`;
    if (!bypassDedupe && inFlight.has(dedupeKey)) {
      return inFlight.get(dedupeKey);
    }

    const execute = async () => {
      const startedAtMs = nowFn();
      const effectiveDeadlineMs =
        Number.isFinite(deadlineAtMs) && deadlineAtMs > 0
          ? deadlineAtMs
          : Number.isFinite(totalDeadlineMs) && totalDeadlineMs > 0
            ? startedAtMs + totalDeadlineMs
            : Number.POSITIVE_INFINITY;

      let lastFailure = null;

      for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt++) {
        const remainingBudgetMs = effectiveDeadlineMs - nowFn();
        if (remainingBudgetMs <= 0) {
          return (
            lastFailure || {
              ok: false,
              status: 504,
              code: 'UPSTREAM_TIMEOUT',
              message: 'GitHub request timed out.',
              retryAfterSeconds: null,
              degraded: true,
            }
          );
        }

        const guardStatus = budgetGuard.check('rest-search');
        if (!guardStatus.allowed) {
          return (
            (lastFailure && attempt > 0 ? lastFailure : null) || {
              ok: false,
              status: 429,
              code: guardStatus.reason === 'secondary-rate-limit' ? 'SECONDARY_RATE_LIMIT' : 'RATE_LIMITED',
              message: 'GitHub API capacity for repository analysis is temporarily cooling down. Please retry shortly.',
              retryAfterSeconds: guardStatus.retryAfterSeconds,
              degraded: true,
            }
          );
        }

        const result = await runLimited(async () => {
          const innerRemainingMs = effectiveDeadlineMs - nowFn();
          if (innerRemainingMs <= 0) {
            return {
              kind: 'return',
              value: {
                ok: false,
                status: 504,
                code: 'UPSTREAM_TIMEOUT',
                message: 'GitHub request timed out.',
                retryAfterSeconds: null,
                degraded: true,
              },
            };
          }

          budgetGuard.consume('rest-search');

          const effectiveTimeoutMs =
            timeoutMs > 0 ? Math.min(timeoutMs, Math.max(1, Math.ceil(innerRemainingMs))) : Math.max(1, Math.ceil(innerRemainingMs));

          const controller = new AbortController();
          const timerId = effectiveTimeoutMs > 0 ? setTimeout(() => controller.abort(), effectiveTimeoutMs) : null;

          try {
            const headers = new Headers({
              Accept: accept,
              'X-GitHub-Api-Version': API_VERSION,
              'User-Agent': 'Repology-Analysis-Backend/1.0',
              Authorization: `Bearer ${token}`,
            });

            const response = await fetchImpl(endpointCheck.url, {
              method: 'GET',
              headers,
              signal: controller.signal,
            });

            const currentNowMs = nowFn();
            const rateInfo = parseRateLimitHeaders(response.headers, currentNowMs);

            if (response.ok) {
              let data;
              try {
                data = asRawText ? await response.text() : await response.json();
              } catch {
                return {
                  kind: 'return',
                  value: {
                    ok: false,
                    status: 502,
                    code: 'UPSTREAM_ERROR',
                    message: 'GitHub returned malformed response data.',
                    retryAfterSeconds: null,
                    degraded: true,
                  },
                };
              }

              // Avoid treating a stray Retry-After: 0 on 200 OK as a secondary rate limit
              if (rateInfo.remaining !== null || (rateInfo.retryAfterSeconds !== null && rateInfo.retryAfterSeconds > 0)) {
                budgetGuard.recordResponse('rest-search', {
                  status: response.status,
                  headers: response.headers,
                });
              }

              return {
                kind: 'return',
                value: {
                  ok: true,
                  status: response.status,
                  data,
                  rateLimit: rateInfo,
                  contentType: response.headers?.get?.('content-type') || '',
                },
              };
            }

            let apiMessage = '';
            try {
              const errBody = await response.clone().json();
              if (errBody && typeof errBody.message === 'string') {
                apiMessage = redactToken(errBody.message, token);
              }
            } catch {
              // Non-JSON error body
            }

            const isRateLimit =
              response.status === 429 ||
              (response.status === 403 &&
                (/rate limit|secondary rate|abuse/i.test(apiMessage) ||
                  rateInfo.remaining === 0 ||
                  rateInfo.retryAfterSeconds !== null));

            if (isRateLimit) {
              budgetGuard.recordResponse('rest-search', {
                status: response.status,
                headers: response.headers,
                apiMessage,
              });
              const isSecondary =
                response.status === 429 ||
                /secondary rate|abuse/i.test(apiMessage) ||
                rateInfo.retryAfterSeconds !== null;
              const guardAfter = budgetGuard.getState('rest-search');
              const retrySecs = computeRateLimitRetrySeconds(rateInfo, guardAfter, currentNowMs);
              return {
                kind: 'return',
                value: {
                  ok: false,
                  status: 429,
                  code: isSecondary ? 'SECONDARY_RATE_LIMIT' : 'RATE_LIMITED',
                  message: isSecondary
                    ? 'GitHub triggered a temporary secondary rate limit. Please wait before retrying.'
                    : 'GitHub API rate limit exhausted for repository analysis. Please wait for quota reset.',
                  retryAfterSeconds: retrySecs,
                  degraded: true,
                },
              };
            }

            if (rateInfo.remaining !== null && rateInfo.remaining <= 5) {
              budgetGuard.recordResponse('rest-search', {
                status: response.status,
                headers: response.headers,
                apiMessage,
              });
            }

            if (response.status === 401) {
              return {
                kind: 'return',
                value: {
                  ok: false,
                  status: 502,
                  code: 'UPSTREAM_AUTH_ERROR',
                  message: 'Server GitHub credential was rejected by GitHub (HTTP 401).',
                  retryAfterSeconds: null,
                  degraded: true,
                },
              };
            }

            if (response.status === 403) {
              return {
                kind: 'return',
                value: {
                  ok: false,
                  status: 403,
                  code: 'UPSTREAM_FORBIDDEN',
                  message: apiMessage
                    ? `GitHub denied access to this repository resource: ${apiMessage}`
                    : 'GitHub denied access to this repository resource (HTTP 403).',
                  retryAfterSeconds: null,
                  degraded: true,
                },
              };
            }

            if (response.status === 404) {
              if (/repository is empty/i.test(apiMessage)) {
                return {
                  kind: 'return',
                  value: {
                    ok: false,
                    status: 404,
                    code: 'EMPTY_REPO',
                    message: 'This repository has no commits or files yet (empty repository).',
                    retryAfterSeconds: null,
                    degraded: false,
                  },
                };
              }
              return {
                kind: 'return',
                value: {
                  ok: false,
                  status: 404,
                  code: 'NOT_FOUND',
                  message: 'We couldn’t access this repository. Check the URL and make sure it is public.',
                  retryAfterSeconds: null,
                  degraded: false,
                },
              };
            }

            if (response.status === 409) {
              return {
                kind: 'return',
                value: {
                  ok: false,
                  status: 409,
                  code: 'EMPTY_REPO',
                  message: 'This repository has no commits or files yet (empty repository).',
                  retryAfterSeconds: null,
                  degraded: false,
                },
              };
            }

            if (response.status === 422) {
              return {
                kind: 'return',
                value: {
                  ok: false,
                  status: 422,
                  code: 'INVALID_PARAMETER',
                  message: apiMessage || 'GitHub could not process this repository request (HTTP 422).',
                  retryAfterSeconds: null,
                  degraded: false,
                },
              };
            }

            if (TRANSIENT_STATUSES.has(response.status)) {
              const retryAfterSecs = parseRetryAfterSeconds(response.headers?.get?.('retry-after'), currentNowMs);
              const failure = {
                ok: false,
                status: 502,
                code: 'UPSTREAM_ERROR',
                message: `GitHub upstream returned temporary HTTP ${response.status}.`,
                retryAfterSeconds: retryAfterSecs,
                degraded: true,
              };
              const backoffMs =
                retryAfterSecs !== null && retryAfterSecs > 0
                  ? retryAfterSecs * 1000
                  : computeJitteredBackoffMs(attempt, randomFn);
              const canRetry =
                attempt < MAX_TRANSIENT_RETRIES &&
                rateInfo.remaining !== 0 &&
                budgetGuard.check('rest-search').allowed &&
                effectiveDeadlineMs - (nowFn() + backoffMs) >= MIN_RETRY_HEADROOM_MS;

              return canRetry ? { kind: 'retry', backoffMs, failure } : { kind: 'return', value: failure };
            }

            return {
              kind: 'return',
              value: {
                ok: false,
                status: response.status >= 500 ? 502 : response.status,
                code: 'UPSTREAM_ERROR',
                message: redactToken(`GitHub returned HTTP ${response.status}.`, token),
                retryAfterSeconds: null,
                degraded: true,
              },
            };
          } catch (err) {
            if (err?.name === 'AbortError') {
              return {
                kind: 'return',
                value: {
                  ok: false,
                  status: 504,
                  code: 'UPSTREAM_TIMEOUT',
                  message: 'GitHub request timed out.',
                  retryAfterSeconds: null,
                  degraded: true,
                },
              };
            }
            const failure = {
              ok: false,
              status: 502,
              code: 'UPSTREAM_ERROR',
              message: 'Could not reach GitHub API.',
              retryAfterSeconds: null,
              degraded: true,
            };
            const backoffMs = computeJitteredBackoffMs(attempt, randomFn);
            const canRetry =
              attempt < MAX_TRANSIENT_RETRIES &&
              budgetGuard.check('rest-search').allowed &&
              effectiveDeadlineMs - (nowFn() + backoffMs) >= MIN_RETRY_HEADROOM_MS;
            return canRetry ? { kind: 'retry', backoffMs, failure } : { kind: 'return', value: failure };
          } finally {
            if (timerId) clearTimeout(timerId);
          }
        });

        if (result.kind === 'return') {
          return result.value;
        }
        lastFailure = result.failure;
        await sleepFn(result.backoffMs);
      }

      return (
        lastFailure || {
          ok: false,
          status: 502,
          code: 'UPSTREAM_ERROR',
          message: 'Upstream request failed after retry.',
          retryAfterSeconds: null,
          degraded: true,
        }
      );
    };

    if (bypassDedupe) {
      return execute();
    }

    const promise = execute();
    inFlight.set(dedupeKey, promise);
    try {
      return await promise;
    } finally {
      if (inFlight.get(dedupeKey) === promise) {
        inFlight.delete(dedupeKey);
      }
    }
  }

  return { request };
}

export const defaultAnalysisGitHubClient = createAnalysisGitHubClient();
