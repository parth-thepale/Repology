/**
 * Server-side unauthenticated GitHub REST client for Repology Hub serverless functions.
 * Never sends Authorization headers, enforces strict endpoint allowlists, bounded timeouts,
 * bounded retries (transient 502/503/504 only when budget and cooldown permit), and
 * instance-local rate-limit guards.
 */

import { assertAllowedGitHubEndpoint } from './validation.js';
import { parseRetryAfterSeconds, upstreamBudgetGuard } from './rate-limit.js';
import { redactSensitiveText } from './response.js';

const API_VERSION = '2022-11-28';
const DEFAULT_TIMEOUT_MS = 4500;
const DEFAULT_TOTAL_DEADLINE_MS = 8000;
const MIN_RETRY_HEADROOM_MS = 1200;
const MAX_TRANSIENT_RETRIES = 1; // At most 2 total attempts bounded within serverless deadline
const TRANSIENT_STATUSES = new Set([502, 503, 504]);

/**
 * Parses GitHub rate-limit response headers into numeric telemetry.
 * @param {Headers | null | undefined} headers
 * @param {number} [nowMs=Date.now()]
 */
export function parseRateLimitHeaders(headers, nowMs = Date.now()) {
  if (!headers || typeof headers.get !== 'function') {
    return { limit: null, remaining: null, resetEpoch: null, resource: null, retryAfterSeconds: null };
  }
  const parseIntOrNull = (val) => {
    if (val === null || val === undefined || val === '') return null;
    const parsed = Number.parseInt(String(val), 10);
    return Number.isFinite(parsed) ? parsed : null;
  };
  return {
    limit: parseIntOrNull(headers.get('x-ratelimit-limit')),
    remaining: parseIntOrNull(headers.get('x-ratelimit-remaining')),
    resetEpoch: parseIntOrNull(headers.get('x-ratelimit-reset')),
    resource: headers.get('x-ratelimit-resource') || null,
    retryAfterSeconds: parseRetryAfterSeconds(headers.get('retry-after'), nowMs),
  };
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeJitteredBackoffMs(attempt, randomFn = Math.random) {
  const baseMs = 250 * Math.pow(2, attempt);
  const jitterMs = Math.floor(randomFn() * 200);
  return baseMs + jitterMs;
}

function computeRateLimitRetrySeconds(rateInfo, guardAfter, nowMs) {
  if (rateInfo.retryAfterSeconds !== null) {
    return rateInfo.retryAfterSeconds;
  }
  if (Number.isFinite(rateInfo.resetEpoch)) {
    const resetDelta = Math.ceil((rateInfo.resetEpoch * 1000 - nowMs) / 1000);
    if (resetDelta > 0) return resetDelta;
  }
  return guardAfter.inCooldown ? guardAfter.cooldownSecondsRemaining : 60;
}

function rateLimitBlockResult(guardStatus) {
  return {
    ok: false,
    status: 429,
    code: guardStatus.reason === 'secondary-rate-limit' ? 'SECONDARY_RATE_LIMIT' : 'RATE_LIMITED',
    message:
      'Hub GitHub capacity is temporarily cooling down. Please retry shortly or inspect repositories directly in the Analyzer.',
    retryAfterSeconds: guardStatus.retryAfterSeconds,
  };
}

/**
 * Executes an unauthenticated server-side GitHub REST request with strict safety bounds.
 * @param {string} endpointUrl
 * @param {object} [options]
 */
export async function githubRequest(
  endpointUrl,
  {
    method = 'GET',
    body = null,
    bucket = 'rest-search',
    timeoutMs = DEFAULT_TIMEOUT_MS,
    totalDeadlineMs = DEFAULT_TOTAL_DEADLINE_MS,
    fetchImpl = globalThis.fetch,
    budgetGuard = upstreamBudgetGuard,
    sleepFn = defaultSleep,
    randomFn = Math.random,
    nowFn = () => Date.now(),
  } = {}
) {
  const endpointCheck = assertAllowedGitHubEndpoint(endpointUrl);
  if (!endpointCheck.ok) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PARAMETER',
      message: endpointCheck.message,
      retryAfterSeconds: null,
    };
  }

  let lastFailure = null;
  const startedAtMs = nowFn();
  const hasDeadline = Number.isFinite(totalDeadlineMs) && totalDeadlineMs > 0;
  const deadlineAtMs = hasDeadline ? startedAtMs + totalDeadlineMs : Number.POSITIVE_INFINITY;

  for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt++) {
    const remainingBudgetMs = deadlineAtMs - nowFn();
    if (remainingBudgetMs <= 0) {
      return (
        lastFailure || {
          ok: false,
          status: 504,
          code: 'UPSTREAM_TIMEOUT',
          message: 'GitHub request timed out.',
          retryAfterSeconds: null,
        }
      );
    }

    const guardStatus = budgetGuard.check(bucket);
    if (!guardStatus.allowed) {
      return lastFailure && attempt > 0 ? lastFailure : rateLimitBlockResult(guardStatus);
    }

    // Consume instance budget for every actual upstream attempt
    budgetGuard.consume(bucket);

    const effectiveTimeoutMs = hasDeadline
      ? timeoutMs > 0
        ? Math.min(timeoutMs, Math.max(1, Math.ceil(remainingBudgetMs)))
        : Math.max(1, Math.ceil(remainingBudgetMs))
      : timeoutMs;

    const controller = new AbortController();
    const timerId = effectiveTimeoutMs > 0 ? setTimeout(() => controller.abort(), effectiveTimeoutMs) : null;

    try {
      const headers = new Headers({
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': API_VERSION,
        'User-Agent': 'Repology-Hub-Proxy/1.0',
      });
      if (body !== null) {
        headers.set('Content-Type', 'application/json');
      }

      const response = await fetchImpl(endpointCheck.url, {
        method,
        headers,
        body,
        signal: controller.signal,
      });

      const currentNowMs = nowFn();
      const rateInfo = parseRateLimitHeaders(response.headers, currentNowMs);

      if (response.ok) {
        let data;
        try {
          data = await response.json();
        } catch {
          return {
            ok: false,
            status: 502,
            code: 'UPSTREAM_ERROR',
            message: 'GitHub returned malformed JSON data.',
            retryAfterSeconds: null,
          };
        }

        budgetGuard.recordResponse(bucket, {
          status: response.status,
          headers: response.headers,
        });

        return {
          ok: true,
          status: response.status,
          data,
          rateLimit: rateInfo,
        };
      }

      let apiMessage = '';
      try {
        const errBody = await response.clone().json();
        if (errBody && typeof errBody.message === 'string') {
          apiMessage = redactSensitiveText(errBody.message);
        }
      } catch {
        // Ignore non-JSON error bodies
      }

      budgetGuard.recordResponse(bucket, {
        status: response.status,
        headers: response.headers,
        apiMessage,
      });

      const isRateLimit =
        response.status === 429 ||
        (response.status === 403 &&
          (/rate limit|secondary rate|abuse/i.test(apiMessage) ||
            rateInfo.remaining === 0 ||
            rateInfo.retryAfterSeconds !== null));

      if (isRateLimit) {
        const isSecondary =
          response.status === 429 ||
          /secondary rate|abuse/i.test(apiMessage) ||
          rateInfo.retryAfterSeconds !== null;
        const guardAfter = budgetGuard.getState(bucket);
        const retrySecs = computeRateLimitRetrySeconds(rateInfo, guardAfter, currentNowMs);

        return {
          ok: false,
          status: 429,
          code: isSecondary ? 'SECONDARY_RATE_LIMIT' : 'RATE_LIMITED',
          message: 'Hub search rate limit reached. Try again after cooldown or analyze a repository directly.',
          retryAfterSeconds: retrySecs,
        };
      }

      // Transient upstream server error: bounded single retry only when quota & cooldown permit
      if (TRANSIENT_STATUSES.has(response.status)) {
        const hasQuotaBlock = rateInfo.remaining === 0 || rateInfo.retryAfterSeconds !== null;
        const nextGuard = budgetGuard.check(bucket);
        lastFailure = {
          ok: false,
          status: 502,
          code: 'UPSTREAM_ERROR',
          message: `GitHub upstream returned temporary HTTP ${response.status}.`,
          retryAfterSeconds: rateInfo.retryAfterSeconds,
        };

        const backoffMs = computeJitteredBackoffMs(attempt, randomFn);
        const remainingAfterBackoff = deadlineAtMs - (nowFn() + backoffMs);
        if (
          attempt < MAX_TRANSIENT_RETRIES &&
          !hasQuotaBlock &&
          nextGuard.allowed &&
          remainingAfterBackoff >= MIN_RETRY_HEADROOM_MS
        ) {
          await sleepFn(backoffMs);
          continue;
        }
        return lastFailure;
      }

      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          status: 502,
          upstreamStatus: response.status,
          code: 'UPSTREAM_ERROR',
          message: `GitHub rejected the public Hub search request (HTTP ${response.status}).`,
          retryAfterSeconds: null,
        };
      }

      if (response.status === 422) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_PARAMETER',
          message: apiMessage || 'GitHub rejected the search query.',
          retryAfterSeconds: null,
        };
      }

      return {
        ok: false,
        status: response.status >= 500 ? 502 : response.status,
        code: 'UPSTREAM_ERROR',
        message: `GitHub returned HTTP ${response.status}.`,
        retryAfterSeconds: null,
      };
    } catch (err) {
      if (err?.name === 'AbortError') {
        return {
          ok: false,
          status: 504,
          code: 'UPSTREAM_TIMEOUT',
          message: 'GitHub request timed out.',
          retryAfterSeconds: null,
        };
      }

      lastFailure = {
        ok: false,
        status: 502,
        code: 'UPSTREAM_ERROR',
        message: 'Temporary network error contacting GitHub.',
        retryAfterSeconds: null,
      };

      const backoffMs = computeJitteredBackoffMs(attempt, randomFn);
      const remainingAfterBackoff = deadlineAtMs - (nowFn() + backoffMs);
      if (
        attempt < MAX_TRANSIENT_RETRIES &&
        budgetGuard.check(bucket).allowed &&
        remainingAfterBackoff >= MIN_RETRY_HEADROOM_MS
      ) {
        await sleepFn(backoffMs);
        continue;
      }

      return {
        ok: false,
        status: 502,
        code: 'UPSTREAM_ERROR',
        message: 'Could not reach GitHub API.',
        retryAfterSeconds: null,
      };
    } finally {
      if (timerId) clearTimeout(timerId);
    }
  }

  return (
    lastFailure || {
      ok: false,
      status: 502,
      code: 'UPSTREAM_ERROR',
      message: 'Upstream request failed after retry.',
      retryAfterSeconds: null,
    }
  );
}
