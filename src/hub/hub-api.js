/**
 * Batch 2B Headless Hub API Client.
 * Provides canonical query caching, in-flight deduplication, AbortController lane cancellation,
 * stale-response discarding, 429/503 Retry-After cooldown tracking, and backend envelope normalization.
 * Never imports api/_lib and never starts background polling.
 */

import { CLIENT_CACHE_TTLS, DEFAULT_COOLDOWN_SECONDS } from './hub-constants.js';
import { buildIssueApiUrl, buildRepoApiUrl } from './hub-url.js';

const DEFAULT_MAX_CACHE_ENTRIES = 60;
const DEFAULT_CLIENT_TIMEOUT_MS = 11_000;

/**
 * Parses Retry-After delay in whole seconds from backend JSON envelope, HTTP Retry-After header,
 * or applies safe cooldown fallback when HTTP status is 429/503.
 * @param {Response | null | undefined} response
 * @param {object | null | undefined} payload
 * @param {number} nowMs
 * @returns {number | null}
 */
export function resolveRetryAfterSeconds(response, payload, nowMs = Date.now()) {
  const bodyRetry = Number(payload?.error?.retryAfterSeconds);
  if (Number.isFinite(bodyRetry) && bodyRetry > 0) {
    return Math.ceil(bodyRetry);
  }

  const headerVal =
    response?.headers && typeof response.headers.get === 'function'
      ? response.headers.get('retry-after')
      : null;

  if (typeof headerVal === 'string' && headerVal.trim()) {
    const trimmed = headerVal.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const secs = Number(trimmed);
      if (Number.isFinite(secs) && secs > 0) {
        return Math.ceil(secs);
      }
    } else {
      const parsedMs = Date.parse(trimmed);
      if (Number.isFinite(parsedMs)) {
        const deltaSecs = Math.ceil((parsedMs - nowMs) / 1000);
        if (deltaSecs > 0) return deltaSecs;
      }
    }
  }

  const status = response?.status;
  if (status === 429 || status === 503) {
    return DEFAULT_COOLDOWN_SECONDS;
  }

  return null;
}

function sanitizePublicMessage(message) {
  return String(message || '')
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]+\b/g, '[REDACTED]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]+\b/g, '[REDACTED]')
    .replace(/\bBearer\s+[A-Za-z0-9._-]+\b/gi, 'Bearer [REDACTED]');
}

function buildSuccessResult(payload, url, { fromClientCache = false, clientCachedAtMs = null, cooldown }) {
  const meta = payload.meta && typeof payload.meta === 'object' ? payload.meta : {};
  const isStaleFallback = meta.cache === 'L1_STALE_FALLBACK';
  const incompleteResults = Boolean(meta.incompleteResults);
  const malformedItemCount = Number.isFinite(Number(meta.malformedItemCount)) ? Number(meta.malformedItemCount) : 0;
  const isPartialResponse = isStaleFallback || incompleteResults || malformedItemCount > 0 || Boolean(meta.partialResponse);
  return {
    ok: true,
    aborted: false,
    stale: false,
    fromClientCache,
    ...(fromClientCache ? { clientCachedAtMs } : {}),
    url,
    source: payload.source || 'github-rest-search',
    meta,
    items: payload.items,
    data: payload,
    isStaleFallback,
    incompleteResults,
    malformedItemCount,
    isPartialResponse,
    degraded: Boolean(meta.degraded),
    cooldown,
  };
}

function buildFallbackHttpError(status, payload, retryAfterSeconds, contentType = '') {
  const rawErr = payload && typeof payload === 'object' ? payload.error : null;
  if (rawErr && typeof rawErr === 'object' && typeof rawErr.message === 'string' && rawErr.message) {
    return {
      code: typeof rawErr.code === 'string' && rawErr.code ? rawErr.code : 'UPSTREAM_ERROR',
      message: sanitizePublicMessage(rawErr.message),
      retryAfterSeconds,
      degraded: typeof rawErr.degraded === 'boolean' ? rawErr.degraded : status !== 400,
    };
  }

  if (status === 401 || status === 403) {
    return {
      code: 'UPSTREAM_ERROR',
      message: `Hub upstream rejected the request (HTTP ${status}).`,
      retryAfterSeconds,
      degraded: true,
    };
  }

  if (status === 429) {
    return {
      code: 'RATE_LIMITED',
      message: 'Hub search rate limit reached. Please wait for the cooldown before retrying.',
      retryAfterSeconds,
      degraded: true,
    };
  }
  if (status === 503) {
    return {
      code: 'SERVICE_UNAVAILABLE',
      message: 'Hub search service is temporarily unavailable. Please retry after the cooldown.',
      retryAfterSeconds,
      degraded: true,
    };
  }
  if (status === 504) {
    return {
      code: 'UPSTREAM_TIMEOUT',
      message: 'Hub API request timed out upstream (HTTP 504).',
      retryAfterSeconds,
      degraded: true,
    };
  }
  if (status === 400) {
    return {
      code: 'INVALID_PARAMETER',
      message: 'Invalid Hub search parameters.',
      retryAfterSeconds: null,
      degraded: false,
    };
  }

  const isHtml = String(contentType || '').toLowerCase().includes('text/html');
  return {
    code: 'UPSTREAM_ERROR',
    message: status
      ? isHtml
        ? `Hub API returned HTTP ${status} (HTML error page instead of JSON).`
        : `Hub API returned HTTP ${status}.`
      : 'Unable to reach Hub API.',
    retryAfterSeconds,
    degraded: true,
  };
}

/**
 * Factory creating an isolated Hub API client with injectable fetch and clock for tests.
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {() => number} [options.nowFn]
 * @param {{ reposMs?: number, issuesMs?: number }} [options.cacheTtls]
 * @param {number} [options.maxCacheEntries]
 * @param {number} [options.requestTimeoutMs]
 */
export function createHubApiClient({
  fetchImpl = (...args) => globalThis.fetch(...args),
  nowFn = () => Date.now(),
  cacheTtls = CLIENT_CACHE_TTLS,
  maxCacheEntries = DEFAULT_MAX_CACHE_ENTRIES,
  requestTimeoutMs = DEFAULT_CLIENT_TIMEOUT_MS,
} = {}) {
  const responseCache = new Map();
  const inFlightByUrl = new Map();
  const activeRequests = new Set();
  const laneStateMap = new Map();
  let nextRequestSeq = 0;

  let cooldownState = {
    cooldownUntilMs: 0,
    status: null,
    code: null,
    message: null,
  };

  function getCooldownState() {
    const now = nowFn();
    if (cooldownState.cooldownUntilMs > now) {
      return {
        active: true,
        retryAfterSeconds: Math.max(1, Math.ceil((cooldownState.cooldownUntilMs - now) / 1000)),
        cooldownUntilMs: cooldownState.cooldownUntilMs,
        status: cooldownState.status,
        code: cooldownState.code,
        message: cooldownState.message,
      };
    }

    if (cooldownState.cooldownUntilMs !== 0) {
      cooldownState = {
        cooldownUntilMs: 0,
        status: null,
        code: null,
        message: null,
      };
    }

    return {
      active: false,
      retryAfterSeconds: 0,
      cooldownUntilMs: 0,
      status: null,
      code: null,
      message: null,
    };
  }

  function recordCooldown({ status, code, message, retryAfterSeconds }) {
    const now = nowFn();
    const secs =
      Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
        ? Math.ceil(retryAfterSeconds)
        : DEFAULT_COOLDOWN_SECONDS;
    const targetUntil = now + secs * 1000;
    if (targetUntil >= cooldownState.cooldownUntilMs) {
      cooldownState = {
        cooldownUntilMs: targetUntil,
        status,
        code,
        message,
      };
    }
  }

  function getCachedEntry(url) {
    const entry = responseCache.get(url);
    if (!entry) return null;
    if (nowFn() >= entry.expiresAtMs) {
      responseCache.delete(url);
      return null;
    }
    // Refresh insertion order for bounded LRU behavior
    responseCache.delete(url);
    responseCache.set(url, entry);
    return entry;
  }

  function hasNewerActiveRequest(url, requestSeq) {
    if (!Number.isFinite(requestSeq)) return false;
    for (const activeEntry of activeRequests) {
      if (
        activeEntry.url === url &&
        activeEntry.requestSeq > requestSeq &&
        !activeEntry.controller.signal.aborted
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Stores verified public payloads into fresh client cache.
   * Bypass-cache requests supersede cache-write eligibility via monotonic `requestSeq`
   * (independent of wall-clock timestamps):
   * - Normal requests read fresh cache and coalesce onto active entries.
   * - `bypassCache: true` skips cache read and in-flight dedupe, starting a higher `requestSeq` fetch.
   * - If older (`requestSeq` < active newer non-aborted request) settles first, its write is skipped
   *   so it does not cache pre-refresh data while the refresh is in-flight; callers still get its result.
   * - If newer settles first and caches, a later-settling older request cannot overwrite cache.
   * - If the newer request is cancelled before settling, a still-valid older request may populate cache.
   */
  function setCachedEntry(url, payload, ttlMs, requestSeq = 0) {
    if (!url || !payload || payload.ok !== true || !Array.isArray(payload.items)) {
      return false;
    }
    // Do not promote degraded or L1 stale fallback payloads into fresh client cache
    if (payload.meta?.degraded === true || payload.meta?.cache === 'L1_STALE_FALLBACK') {
      return false;
    }
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      return false;
    }

    const now = nowFn();
    const existing = responseCache.get(url);
    if (existing) {
      if (existing.requestSeq > requestSeq) {
        return false;
      }
      if (now >= existing.expiresAtMs) {
        responseCache.delete(url);
      }
    }

    if (hasNewerActiveRequest(url, requestSeq)) {
      return false;
    }

    if (!responseCache.has(url) && responseCache.size >= maxCacheEntries) {
      const oldestKey = responseCache.keys().next().value;
      if (oldestKey !== undefined) responseCache.delete(oldestKey);
    }
    responseCache.set(url, {
      payload,
      cachedAtMs: now,
      expiresAtMs: now + ttlMs,
      requestSeq,
    });
    return true;
  }

  function ensureLaneState(lane) {
    let state = laneStateMap.get(lane);
    if (!state) {
      state = { seq: 0, url: '', activeSubs: new Map() };
      laneStateMap.set(lane, state);
    }
    return state;
  }

  function cancelLane(lane) {
    const prev = laneStateMap.get(lane);
    if (!prev) return;
    const prevUrl = prev.url;
    const pendingCancels = [...prev.activeSubs.values()];
    prev.seq += 1;
    prev.url = '';
    prev.activeSubs.clear();

    for (const cancelSub of pendingCancels) {
      cancelSub(true);
    }

    if (prevUrl) {
      const inFlight = inFlightByUrl.get(prevUrl);
      if (inFlight && inFlight.controller?.signal.aborted) {
        inFlightByUrl.delete(prevUrl);
      }
    }
  }

  function cancelAll() {
    for (const lane of [...laneStateMap.keys()]) {
      cancelLane(lane);
    }
    for (const entry of [...activeRequests]) {
      entry.subscribers.clear();
      if (entry.controller && !entry.controller.signal.aborted) {
        entry.controller.abort();
      }
      activeRequests.delete(entry);
    }
    inFlightByUrl.clear();
  }

  function getStats() {
    let activeSubscribers = 0;
    for (const entry of activeRequests) {
      activeSubscribers += entry.subscribers.size;
    }
    let activeLaneSubscribers = 0;
    for (const laneState of laneStateMap.values()) {
      activeLaneSubscribers += laneState.activeSubs.size;
    }
    return {
      cacheSize: responseCache.size,
      inFlightCount: activeRequests.size,
      activeSubscribers,
      activeLaneSubscribers,
    };
  }

  function clearCooldown() {
    cooldownState = {
      cooldownUntilMs: 0,
      status: null,
      code: null,
      message: null,
    };
  }

  function clearCache() {
    responseCache.clear();
  }

  function reset() {
    cancelAll();
    clearCache();
    clearCooldown();
    laneStateMap.clear();
  }

  function buildAbortResult(url, stale = false) {
    return {
      ok: false,
      aborted: true,
      stale: Boolean(stale),
      fromCooldown: false,
      error: null,
      url,
      cooldown: getCooldownState(),
    };
  }

  async function executeRequest({
    lane,
    url,
    ttlMs,
    bypassCache = false,
    signal,
    ignoreCooldown = false,
  }) {
    if (signal?.aborted) {
      return buildAbortResult(url, false);
    }

    const laneState = ensureLaneState(lane);

    // 1. Canonical fresh cache check (always safe even during upstream cooldown)
    if (!bypassCache) {
      const cached = getCachedEntry(url);
      if (cached) {
        if (laneState.activeSubs.size > 0 && laneState.url !== url) {
          cancelLane(lane);
        } else {
          laneState.seq += 1;
          laneState.url = url;
        }
        return buildSuccessResult(cached.payload, url, {
          fromClientCache: true,
          clientCachedAtMs: cached.cachedAtMs || null,
          cooldown: getCooldownState(),
        });
      }
    }

    // 2. Cooldown protection check before issuing network miss
    const currentCooldown = getCooldownState();
    if (!ignoreCooldown && currentCooldown.active) {
      if (laneState.activeSubs.size > 0 && laneState.url !== url) {
        cancelLane(lane);
      }
      return {
        ok: false,
        aborted: false,
        stale: false,
        fromCooldown: true,
        status: currentCooldown.status || 429,
        url,
        error: {
          code: currentCooldown.code || 'RATE_LIMITED',
          message:
            currentCooldown.message ||
            `Hub requests are cooling down. Retry in ${currentCooldown.retryAfterSeconds}s.`,
          retryAfterSeconds: currentCooldown.retryAfterSeconds,
          degraded: true,
        },
        cooldown: currentCooldown,
      };
    }

    // 3. Coalesce identical active request OR cancel superseded request on same lane
    let entry = !bypassCache ? inFlightByUrl.get(url) : null;
    if (entry && entry.controller.signal.aborted) {
      entry = null;
    }
    let mySeq;
    const subscriberToken = Symbol('hub-subscriber');

    if (entry) {
      if (laneState.url && laneState.url !== url && laneState.activeSubs.size > 0) {
        cancelLane(lane);
      }
      mySeq = laneState.seq || 1;
      if (laneState.seq === 0) {
        laneState.seq = 1;
      }
    } else {
      if (laneState.activeSubs.size > 0) {
        cancelLane(lane);
      }
      laneState.seq += 1;
      mySeq = laneState.seq;

      const controller = new AbortController();
      const subscribers = new Set();
      const requestSeq = ++nextRequestSeq;
      let newEntry = null;

      const promise = (async () => {
        let timedOut = false;
        const timeoutId =
          Number.isFinite(requestTimeoutMs) && requestTimeoutMs > 0
            ? setTimeout(() => {
                timedOut = true;
                if (!controller.signal.aborted) {
                  controller.abort();
                }
              }, requestTimeoutMs)
            : null;

        try {
          const response = await fetchImpl(url, {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: controller.signal,
          });

          if (controller.signal.aborted) {
            if (timedOut) {
              return {
                kind: 'error',
                status: 504,
                error: {
                  code: 'TIMEOUT',
                  message: 'Timed out waiting for Repology Hub API response.',
                  retryAfterSeconds: null,
                  degraded: true,
                },
              };
            }
            return { kind: 'aborted', stale: true };
          }

          const contentType =
            response?.headers && typeof response.headers.get === 'function'
              ? String(response.headers.get('content-type') || '').toLowerCase()
              : '';
          const isHtmlResponse = contentType.includes('text/html');

          let payload = null;
          if (!isHtmlResponse) {
            try {
              payload = await response.json();
            } catch {
              payload = null;
            }
          }

          if (controller.signal.aborted) {
            if (timedOut) {
              return {
                kind: 'error',
                status: 504,
                error: {
                  code: 'TIMEOUT',
                  message: 'Timed out waiting for Repology Hub API response.',
                  retryAfterSeconds: null,
                  degraded: true,
                },
              };
            }
            return { kind: 'aborted', stale: true };
          }

          const nowMs = nowFn();

          if (!response.ok) {
            const retrySecs = resolveRetryAfterSeconds(response, payload, nowMs);
            const normalizedErr = buildFallbackHttpError(response.status, payload, retrySecs, contentType);
            if (response.status === 429 || response.status === 503) {
              recordCooldown({
                status: response.status,
                code: normalizedErr.code,
                message: normalizedErr.message,
                retryAfterSeconds: retrySecs,
              });
            }
            return {
              kind: 'error',
              status: response.status,
              error: normalizedErr,
            };
          }

          if (payload && typeof payload === 'object' && payload.ok === false) {
            const retrySecs = resolveRetryAfterSeconds(response, payload, nowMs);
            const normalizedErr = buildFallbackHttpError(
              response.status || 400,
              payload,
              retrySecs,
              contentType
            );
            return {
              kind: 'error',
              status: response.status || 400,
              error: normalizedErr,
            };
          }

          if (
            isHtmlResponse ||
            !payload ||
            typeof payload !== 'object' ||
            payload.ok !== true ||
            !Array.isArray(payload.items)
          ) {
            return {
              kind: 'error',
              status: isHtmlResponse ? 502 : response.status || 502,
              error: {
                code: 'INVALID_RESPONSE',
                message: isHtmlResponse
                  ? 'Hub API endpoint returned HTML instead of JSON. Ensure /api/hub/* routes are active.'
                  : 'Hub endpoint returned malformed response data.',
                retryAfterSeconds: null,
                degraded: true,
              },
            };
          }

          // Settle this entry before attempting cache write so hasNewerActiveRequest inspects only other live requests
          if (newEntry) activeRequests.delete(newEntry);
          if (payload.meta?.cache !== 'L1_STALE_FALLBACK') {
            setCachedEntry(url, payload, ttlMs, requestSeq);
          }

          return {
            kind: 'success',
            payload,
          };
        } catch (err) {
          if (timedOut) {
            return {
              kind: 'error',
              status: 504,
              error: {
                code: 'TIMEOUT',
                message: 'Timed out waiting for Repology Hub API response.',
                retryAfterSeconds: null,
                degraded: true,
              },
            };
          }
          if (err?.name === 'AbortError' || controller.signal.aborted) {
            return { kind: 'aborted', stale: true };
          }
          const isOffline =
            typeof globalThis.navigator !== 'undefined' && globalThis.navigator.onLine === false;
          if (isOffline) {
            return {
              kind: 'error',
              status: 0,
              error: {
                code: 'OFFLINE',
                message: 'Browser appears to be offline. Reconnect and retry manually.',
                retryAfterSeconds: null,
                degraded: true,
              },
            };
          }
          return {
            kind: 'error',
            status: 0,
            error: {
              code: 'NETWORK_ERROR',
              message:
                'Unable to reach Repology Hub API (/api/hub/*). Check connectivity or ensure the local API server (vercel dev) is running.',
              retryAfterSeconds: null,
              degraded: true,
            },
          };
        } finally {
          if (timeoutId !== null) clearTimeout(timeoutId);
          if (newEntry) activeRequests.delete(newEntry);
          if (inFlightByUrl.get(url)?.controller === controller) {
            inFlightByUrl.delete(url);
          }
        }
      })();

      newEntry = { url, controller, promise, subscribers, requestSeq };
      entry = newEntry;
      activeRequests.add(newEntry);
      inFlightByUrl.set(url, newEntry);
    }

    let subCleaned = false;
    let resolveLocalAbort = null;
    const localAbortPromise = new Promise((resolve) => {
      resolveLocalAbort = resolve;
    });

    const cancelThisSubscriber = (isStale = true) => {
      if (subCleaned) return;
      subCleaned = true;
      entry.subscribers.delete(subscriberToken);
      laneState.activeSubs.delete(subscriberToken);
      if (entry.subscribers.size === 0 && !entry.controller.signal.aborted) {
        activeRequests.delete(entry);
        entry.controller.abort();
        if (inFlightByUrl.get(url)?.controller === entry.controller) {
          inFlightByUrl.delete(url);
        }
      }
      if (typeof resolveLocalAbort === 'function') {
        resolveLocalAbort({ kind: 'aborted', stale: Boolean(isStale) });
      }
    };

    entry.subscribers.add(subscriberToken);
    laneState.url = url;
    laneState.activeSubs.set(subscriberToken, cancelThisSubscriber);

    let externalAbortListener = null;

    if (signal) {
      externalAbortListener = () => {
        cancelThisSubscriber(false);
      };
      signal.addEventListener('abort', externalAbortListener, { once: true });
    }

    let rawOutcome;
    try {
      rawOutcome = await Promise.race([entry.promise, localAbortPromise]);
    } finally {
      subCleaned = true;
      entry.subscribers.delete(subscriberToken);
      laneState.activeSubs.delete(subscriberToken);
      if (laneState.activeSubs.size === 0 && laneState.url === url) {
        laneState.url = '';
      }
      if (signal && externalAbortListener) {
        signal.removeEventListener('abort', externalAbortListener);
      }
    }

    const activeLaneNow = laneStateMap.get(lane);
    const isSuperseded = Boolean(activeLaneNow && activeLaneNow.seq !== mySeq);

    if (rawOutcome.kind === 'aborted' || isSuperseded) {
      return buildAbortResult(url, rawOutcome.kind === 'aborted' ? rawOutcome.stale || isSuperseded : true);
    }

    if (rawOutcome.kind === 'error') {
      return {
        ok: false,
        aborted: false,
        stale: false,
        fromCooldown: false,
        status: rawOutcome.status,
        url,
        error: rawOutcome.error,
        cooldown: getCooldownState(),
      };
    }

    const { payload } = rawOutcome;
    return buildSuccessResult(payload, url, {
      fromClientCache: false,
      cooldown: getCooldownState(),
    });
  }

  /**
   * Fetches repositories from GET /api/hub/repos using canonical query caching & lane cancellation.
   * @param {object} [filters]
   * @param {object} [options]
   */
  function fetchRepos(
    filters = {},
    { lane = 'repos', bypassCache = false, signal, ignoreCooldown = false } = {}
  ) {
    const url = buildRepoApiUrl(filters);
    return executeRequest({
      lane,
      url,
      ttlMs: cacheTtls.reposMs ?? CLIENT_CACHE_TTLS.reposMs,
      bypassCache,
      signal,
      ignoreCooldown,
    });
  }

  /**
   * Fetches beginner/labeled issues from GET /api/hub/issues using canonical query caching & lane cancellation.
   * @param {object} [filters]
   * @param {object} [options]
   */
  function fetchIssues(
    filters = {},
    { lane = 'issues', bypassCache = false, signal, ignoreCooldown = false } = {}
  ) {
    const url = buildIssueApiUrl(filters);
    return executeRequest({
      lane,
      url,
      ttlMs: cacheTtls.issuesMs ?? CLIENT_CACHE_TTLS.issuesMs,
      bypassCache,
      signal,
      ignoreCooldown,
    });
  }

  return {
    fetchRepos,
    fetchIssues,
    cancelLane,
    cancelAll,
    getCooldownState,
    clearCooldown,
    clearCache,
    getStats,
    reset,
  };
}

export const defaultHubClient = createHubApiClient();

export const fetchHubRepos = (filters, options) => defaultHubClient.fetchRepos(filters, options);
export const fetchHubIssues = (filters, options) => defaultHubClient.fetchIssues(filters, options);
export const cancelHubRequests = (lane) =>
  lane ? defaultHubClient.cancelLane(lane) : defaultHubClient.cancelAll();
export const getHubCooldownState = () => defaultHubClient.getCooldownState();
export const clearHubCooldown = () => defaultHubClient.clearCooldown();
export const clearHubClientCache = () => defaultHubClient.clearCache();
