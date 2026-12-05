/**
 * GitHub REST API client with local persistent cache (30m TTL), in-flight request deduplication,
 * real-time rate limit tracking with countdown formatting, and optional ephemeral PAT token support.
 */

const BASE_URL = 'https://api.github.com';
const API_VERSION = '2022-11-28';
const CACHE_MAX_ENTRIES = 40;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const PERSISTENT_CACHE_MAX_BYTES = 120 * 1024;
const DEFAULT_TIMEOUT_MS = 15000;
const STORAGE_CACHE_PREFIX = 'repology_cache_v2_';
const LEGACY_STORAGE_CACHE_PREFIX = 'repology_cache_v1_';
const TOKEN_STORAGE_KEY = 'repology_ephemeral_pat';

/**
 * @typedef {'not-found' | 'empty-repo' | 'private-repo' | 'rate-limit' | 'network' | 'forbidden' | 'server' | 'invalid-response' | 'unknown'} ApiErrorKind
 *
 * @typedef {Object} ApiError
 * @property {ApiErrorKind} kind
 * @property {number} status
 * @property {string} message
 * @property {number | null} rateLimitReset - Unix epoch timestamp (seconds) when rate limit resets
 * @property {number | null} rateLimitRemaining
 * @property {string | null} resetTimeFormatted
 */

/**
 * Global rate-limit tracking for the current session.
 */
export const sessionRateLimit = {
  remaining: null,
  limit: null,
  resetEpoch: null,
  isLimited: false,
  hasCustomToken: false,
  tokenError: false,
};

/**
 * In-memory cache & token-isolated auth scopes.
 * Token strings are never embedded into cache keys or persisted to storage.
 */
const responseCache = new Map();
const tokenScopeMap = new Map();
let authScopeCounter = 0;

function getAuthCacheScope(token) {
  if (!token) return 'anon';
  if (!tokenScopeMap.has(token)) {
    tokenScopeMap.set(token, `auth_${++authScopeCounter}`);
  }
  return tokenScopeMap.get(token);
}

function purgeAuthenticatedMemoryCache() {
  for (const [key, entry] of responseCache.entries()) {
    if (entry?.scope && entry.scope !== 'anon') {
      responseCache.delete(key);
    }
  }
  for (const key of inFlightRequests.keys()) {
    if (!key.startsWith('anon:')) {
      inFlightRequests.delete(key);
    }
  }
}

function setMemoryCache(key, value) {
  if (!responseCache.has(key) && responseCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    responseCache.delete(oldestKey);
  }
  responseCache.set(key, {
    ...value,
    timestamp: value.timestamp || Date.now(),
  });
}

/**
 * In-flight promise map to deduplicate simultaneous requests
 */
const inFlightRequests = new Map();

/**
 * Retrieve ephemeral token from sessionStorage if provided by user.
 * @returns {string | null}
 */
export function getEphemeralToken() {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const token = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
      sessionRateLimit.hasCustomToken = Boolean(token);
      return token;
    }
  } catch {
    // Storage inaccessible
  }
  return null;
}

/**
 * Save user-entered ephemeral token into sessionStorage and isolate cache scope.
 * @param {string} token
 */
export function setEphemeralToken(token) {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const prevToken = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
      const trimmed = typeof token === 'string' ? token.trim() : '';
      // Reject whitespace/control chars to prevent HTTP header injection
      if (trimmed && !/[\s\r\n\x00-\x1f\x7f]/.test(trimmed)) {
        if (prevToken !== trimmed) {
          if (prevToken) tokenScopeMap.delete(prevToken);
          purgeAuthenticatedMemoryCache();
        }
        window.sessionStorage.setItem(TOKEN_STORAGE_KEY, trimmed);
        sessionRateLimit.hasCustomToken = true;
        sessionRateLimit.tokenError = false;
      } else {
        if (prevToken) tokenScopeMap.delete(prevToken);
        purgeAuthenticatedMemoryCache();
        window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
        sessionRateLimit.hasCustomToken = false;
        sessionRateLimit.tokenError = false;
      }
    }
  } catch {
    // Storage inaccessible
  }
}

/**
 * Clear the ephemeral token.
 */
export function clearEphemeralToken() {
  setEphemeralToken('');
}

/**
 * Clear the in-memory and localStorage caches.
 */
export function clearApiCache() {
  responseCache.clear();
  inFlightRequests.clear();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const keysToRemove = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && (k.startsWith(STORAGE_CACHE_PREFIX) || k.startsWith(LEGACY_STORAGE_CACHE_PREFIX))) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach((k) => window.localStorage.removeItem(k));
    }
  } catch {
    // LocalStorage error
  }
}

/**
 * Format unix timestamp in seconds to a human-readable local time (e.g. 23:45).
 * @param {number} epochSeconds
 * @returns {string}
 */
export function formatResetTime(epochSeconds) {
  if (!epochSeconds) return 'shortly';
  try {
    const date = new Date(epochSeconds * 1000);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'shortly';
  }
}

/**
 * Formats a live remaining countdown (e.g. "14m 22s" or "45s").
 * @param {number | null} epochSeconds
 * @returns {string}
 */
export function formatResetCountdown(epochSeconds) {
  if (!epochSeconds) return '60/HR';
  const now = Math.floor(Date.now() / 1000);
  const diff = epochSeconds - now;
  if (diff <= 0) return 'READY';
  if (diff < 60) return `${diff}s`;
  const mins = Math.floor(diff / 60);
  const secs = diff % 60;
  return `${mins}m ${secs < 10 ? '0' : ''}${secs}s`;
}

/**
 * Inspect response headers and update session rate limit state.
 * @param {Headers} headers
 */
export function recordRateLimitHeaders(headers) {
  if (!headers) return;
  const remainingRaw = headers.get('x-ratelimit-remaining');
  const limitRaw = headers.get('x-ratelimit-limit');
  const resetRaw = headers.get('x-ratelimit-reset');

  if (remainingRaw !== null) {
    const parsed = parseInt(remainingRaw, 10);
    if (Number.isFinite(parsed)) {
      sessionRateLimit.remaining = parsed;
      sessionRateLimit.isLimited = parsed === 0;
    }
  }
  if (limitRaw !== null) {
    const parsed = parseInt(limitRaw, 10);
    if (Number.isFinite(parsed)) {
      sessionRateLimit.limit = parsed;
    }
  }
  if (resetRaw !== null) {
    const parsed = parseInt(resetRaw, 10);
    if (Number.isFinite(parsed)) {
      sessionRateLimit.resetEpoch = parsed;
    }
  }
}

function parseRetryAfterEpoch(retryAfterRaw) {
  if (!retryAfterRaw) return null;
  const secs = Number(retryAfterRaw);
  if (Number.isFinite(secs) && secs >= 0) {
    return Math.floor(Date.now() / 1000) + Math.ceil(secs);
  }
  const dateMs = Date.parse(retryAfterRaw);
  if (Number.isFinite(dateMs)) {
    return Math.floor(dateMs / 1000);
  }
  return null;
}

/**
 * Normalizes an HTTP response or fetch error into a standardized ApiError.
 * @param {Response | Error | unknown} errorOrResponse
 * @param {string} [contextMessage]
 * @param {{ apiMessage?: string, hasToken?: boolean }} [extra]
 * @returns {ApiError}
 */
export function normalizeApiError(errorOrResponse, contextMessage = '', extra = {}) {
  const apiMessage = typeof extra?.apiMessage === 'string' ? extra.apiMessage : '';
  const hasToken = Boolean(extra?.hasToken);

  if (errorOrResponse instanceof Response) {
    const status = errorOrResponse.status;
    const remainingRaw = errorOrResponse.headers.get('x-ratelimit-remaining');
    const resetRaw = errorOrResponse.headers.get('x-ratelimit-reset');
    const retryAfter = errorOrResponse.headers.get('retry-after');
    const remainingNum = remainingRaw !== null ? parseInt(remainingRaw, 10) : null;
    const resetParsed = resetRaw ? parseInt(resetRaw, 10) : null;
    const resetEpoch = Number.isFinite(resetParsed) ? resetParsed : parseRetryAfterEpoch(retryAfter);
    const formattedReset = resetEpoch ? formatResetTime(resetEpoch) : null;
    const validRemaining = Number.isFinite(remainingNum) ? remainingNum : null;

    if (status === 401) {
      return {
        kind: 'forbidden',
        status,
        message: hasToken
          ? 'GitHub rejected the current Personal Access Token (HTTP 401). Clear or replace it in the quota dialog.'
          : 'GitHub requires authentication for this endpoint (HTTP 401). Provide an optional PAT or try a public repository.',
        rateLimitReset: resetEpoch,
        rateLimitRemaining: validRemaining,
        resetTimeFormatted: formattedReset,
      };
    }

    if (status === 404) {
      if (/repository is empty/i.test(apiMessage)) {
        return {
          kind: 'empty-repo',
          status,
          message: 'This repository has no commits or files yet (empty repository).',
          rateLimitReset: resetEpoch,
          rateLimitRemaining: validRemaining,
          resetTimeFormatted: formattedReset,
        };
      }
      return {
        kind: 'not-found',
        status,
        message: 'We couldn’t access this repository. Check the URL and make sure it is public.',
        rateLimitReset: resetEpoch,
        rateLimitRemaining: validRemaining,
        resetTimeFormatted: formattedReset,
      };
    }

    const isRateLimitMessage = /rate limit|secondary rate|abuse/i.test(apiMessage);
    if (status === 403 && validRemaining !== null && validRemaining > 0 && !retryAfter && !isRateLimitMessage) {
      return {
        kind: 'forbidden',
        status,
        message: 'Access forbidden by GitHub API (HTTP 403). Check repository permissions or token scopes.',
        rateLimitReset: resetEpoch,
        rateLimitRemaining: validRemaining,
        resetTimeFormatted: formattedReset,
      };
    }

    if (status === 403 || status === 429) {
      return {
        kind: 'rate-limit',
        status,
        message: formattedReset
          ? `GitHub is limiting requests from this network right now. Limit resets around ${formattedReset}.`
          : 'GitHub is limiting requests from this network right now. Wait for the limit to reset, or try again later.',
        rateLimitReset: resetEpoch,
        rateLimitRemaining: validRemaining ?? 0,
        resetTimeFormatted: formattedReset,
      };
    }

    if (status === 422) {
      return {
        kind: 'invalid-response',
        status,
        message: apiMessage || 'GitHub could not process this repository request (HTTP 422). Check the repository reference.',
        rateLimitReset: resetEpoch,
        rateLimitRemaining: validRemaining,
        resetTimeFormatted: formattedReset,
      };
    }

    if (status >= 500) {
      return {
        kind: 'server',
        status,
        message: `GitHub returned a temporary server error (HTTP ${status}). Wait a moment and retry.`,
        rateLimitReset: resetEpoch,
        rateLimitRemaining: validRemaining,
        resetTimeFormatted: formattedReset,
      };
    }

    return {
      kind: 'unknown',
      status,
      message: contextMessage || apiMessage || `GitHub API returned HTTP ${status}. Please try again later.`,
      rateLimitReset: resetEpoch,
      rateLimitRemaining: validRemaining,
      resetTimeFormatted: formattedReset,
    };
  }

  if (errorOrResponse instanceof Error) {
    if (errorOrResponse.name === 'AbortError') {
      return {
        kind: 'network',
        status: 0,
        message: 'Request was cancelled.',
        rateLimitReset: null,
        rateLimitRemaining: null,
        resetTimeFormatted: null,
      };
    }

    if (errorOrResponse instanceof SyntaxError || errorOrResponse.name === 'SyntaxError') {
      return {
        kind: 'invalid-response',
        status: 0,
        message: 'GitHub returned malformed JSON data.',
        rateLimitReset: null,
        rateLimitRemaining: null,
        resetTimeFormatted: null,
      };
    }

    return {
      kind: 'network',
      status: 0,
      message: 'Couldn’t reach GitHub. Check your internet connection and retry.',
      rateLimitReset: null,
      rateLimitRemaining: null,
      resetTimeFormatted: null,
    };
  }

  return {
    kind: 'unknown',
    status: 0,
    message: 'An unexpected error occurred while contacting GitHub.',
    rateLimitReset: null,
    rateLimitRemaining: null,
    resetTimeFormatted: null,
  };
}

/**
 * Retrieve cached item from localStorage for anonymous public requests only.
 * Returns { data, etag, fresh } so expired entries with an ETag can be revalidated.
 * @param {string} key
 * @returns {{ data: any, etag: string | null, fresh: boolean } | null}
 */
function getFromPersistentCache(key) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(STORAGE_CACHE_PREFIX + key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.data === undefined || (parsed.data && typeof parsed.data === 'object' && parsed.data.private === true)) {
        window.localStorage.removeItem(STORAGE_CACHE_PREFIX + key);
        return null;
      }
      const fresh = Date.now() - (parsed.timestamp || 0) < CACHE_TTL_MS;
      if (!fresh && !parsed.etag) {
        window.localStorage.removeItem(STORAGE_CACHE_PREFIX + key);
        return null;
      }
      return { data: parsed.data, etag: parsed.etag || null, fresh };
    }
  } catch {
    // LocalStorage quota or parse error
  }
  return null;
}

/**
 * Save unauthenticated public JSON item to persistent localStorage cache with bounded eviction.
 * @param {string} key
 * @param {any} data
 * @param {string | null} [etag]
 */
function saveToPersistentCache(key, data, etag = null) {
  try {
    if (data && typeof data === 'object' && data.private === true) return;
    if (typeof window !== 'undefined' && window.localStorage) {
      const serialized = JSON.stringify({ data, timestamp: Date.now(), etag: etag || null });
      if (serialized.length > PERSISTENT_CACHE_MAX_BYTES) return;

      const storage = window.localStorage;
      const now = Date.now();
      const cacheEntries = [];

      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!k) continue;
        if (k.startsWith(LEGACY_STORAGE_CACHE_PREFIX)) {
          storage.removeItem(k);
          continue;
        }
        if (!k.startsWith(STORAGE_CACHE_PREFIX)) continue;
        try {
          const parsed = JSON.parse(storage.getItem(k) || 'null');
          if (!parsed || (now - (parsed.timestamp || 0) >= CACHE_TTL_MS && !parsed.etag)) {
            storage.removeItem(k);
          } else {
            cacheEntries.push({ key: k, timestamp: parsed.timestamp || 0 });
          }
        } catch {
          storage.removeItem(k);
        }
      }

      if (cacheEntries.length >= CACHE_MAX_ENTRIES) {
        cacheEntries.sort((a, b) => a.timestamp - b.timestamp);
        const evictCount = cacheEntries.length - CACHE_MAX_ENTRIES + 1;
        for (let i = 0; i < evictCount; i++) {
          storage.removeItem(cacheEntries[i].key);
        }
      }

      storage.setItem(STORAGE_CACHE_PREFIX + key, serialized);
    }
  } catch {
    // Storage quota reached; non-critical
  }
}

/**
 * Low-level GitHub fetcher with token-isolated caching, ETag revalidation, deduplication, timeout, and rate-limit tracking.
 * @param {string} endpoint - Relative path (e.g. '/repos/owner/repo')
 * @param {RequestInit & { bypassCache?: boolean, asRawText?: boolean, timeoutMs?: number }} [options]
 * @returns {Promise<{ ok: true, data: any, headers?: Headers, isCacheHit?: boolean, revalidated?: boolean } | { ok: false, error: ApiError }>}
 */
export async function githubFetch(endpoint, options = {}) {
  if (typeof endpoint !== 'string' || !endpoint.trim()) {
    return {
      ok: false,
      error: {
        kind: 'invalid-response',
        status: 0,
        message: 'Invalid API endpoint.',
        rateLimitReset: null,
        rateLimitRemaining: null,
        resetTimeFormatted: null,
      },
    };
  }

  let normalizedEndpoint = endpoint.trim();
  if (!normalizedEndpoint.startsWith('/')) {
    normalizedEndpoint = `/${normalizedEndpoint}`;
  }

  // Prevent control characters, protocol-relative, authority-override, backslash, or encoded traversal tricks BEFORE URL resolution
  if (/[\x00-\x1f\x7f]/.test(normalizedEndpoint)) {
    return {
      ok: false,
      error: {
        kind: 'invalid-response',
        status: 0,
        message: 'Blocked malformed API endpoint.',
        rateLimitReset: null,
        rateLimitRemaining: null,
        resetTimeFormatted: null,
      },
    };
  }

  let rawPath = normalizedEndpoint.split(/[?#]/)[0];
  let doubleDecodedPath = rawPath;
  try {
    rawPath = decodeURIComponent(rawPath);
    if (/%[0-9a-f]{2}/i.test(rawPath)) {
      doubleDecodedPath = decodeURIComponent(rawPath);
    } else {
      doubleDecodedPath = rawPath;
    }
  } catch {
    // Reject malformed percent-encoding
    return {
      ok: false,
      error: {
        kind: 'invalid-response',
        status: 0,
        message: 'Blocked malformed API endpoint.',
        rateLimitReset: null,
        rateLimitRemaining: null,
        resetTimeFormatted: null,
      },
    };
  }
  const hasTraversalOrScheme = (p) => /^\/\/|\\|^\/https?:/i.test(p) || /(?:^|[\/\\])\.\.(?:[\/\\]|$)/.test(p);
  if (/^\/\/|@|\\|^\/https?:/i.test(normalizedEndpoint) || hasTraversalOrScheme(rawPath) || hasTraversalOrScheme(doubleDecodedPath)) {
    return {
      ok: false,
      error: {
        kind: 'invalid-response',
        status: 0,
        message: 'Blocked malformed API endpoint.',
        rateLimitReset: null,
        rateLimitRemaining: null,
        resetTimeFormatted: null,
      },
    };
  }

  let urlObj;
  try {
    urlObj = new URL(`${BASE_URL}${normalizedEndpoint}`);
  } catch {
    return {
      ok: false,
      error: {
        kind: 'invalid-response',
        status: 0,
        message: 'Blocked malformed API endpoint.',
        rateLimitReset: null,
        rateLimitRemaining: null,
        resetTimeFormatted: null,
      },
    };
  }

  if (urlObj.origin !== BASE_URL || /(?:^|\/)\.\.(?:\/|$)/.test(decodeURIComponent(urlObj.pathname))) {
    return {
      ok: false,
      error: {
        kind: 'invalid-response',
        status: 0,
        message: 'Blocked malformed API endpoint.',
        rateLimitReset: null,
        rateLimitRemaining: null,
        resetTimeFormatted: null,
      },
    };
  }

  const {
    bypassCache = false,
    asRawText = false,
    timeoutMs: customTimeoutMs,
    signal: externalSignal,
    headers: customHeaders,
    ...fetchInit
  } = options;

  const url = urlObj.toString();
  const token = getEphemeralToken();
  const authScope = getAuthCacheScope(token);
  const cacheKey = `${authScope}:${url}:${asRawText ? 'text' : 'json'}`;
  const persistentKey = `${url}:${asRawText ? 'text' : 'json'}`;

  let staleEntry = null;

  // 1. Check token-scoped in-memory cache and (for anonymous public calls only) localStorage
  if (!bypassCache) {
    if (responseCache.has(cacheKey)) {
      const cached = responseCache.get(cacheKey);
      if (Date.now() - (cached.timestamp || 0) < CACHE_TTL_MS) {
        return { ok: true, data: cached.data, headers: cached.headers, isCacheHit: true };
      }
      if (cached.etag) {
        staleEntry = { data: cached.data, etag: cached.etag };
      } else {
        responseCache.delete(cacheKey);
      }
    }
    if (!token) {
      const persisted = getFromPersistentCache(persistentKey);
      if (persisted !== null) {
        if (persisted.fresh) {
          setMemoryCache(cacheKey, {
            data: persisted.data,
            headers: new Headers(),
            etag: persisted.etag,
            scope: authScope,
          });
          return { ok: true, data: persisted.data, isCacheHit: true };
        }
        if (persisted.etag) {
          staleEntry = { data: persisted.data, etag: persisted.etag };
        }
      }
    }
  }

  // 2. Deduplicate in-flight requests only when caller did not attach an independent AbortSignal
  if (!externalSignal && inFlightRequests.has(cacheKey)) {
    return inFlightRequests.get(cacheKey);
  }

  const timeoutMs = typeof customTimeoutMs === 'number' ? customTimeoutMs : DEFAULT_TIMEOUT_MS;

  const fetchPromise = (async () => {
    const controller = new AbortController();
    const timeoutId = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      const headers = new Headers(customHeaders || {});
      headers.set('Accept', asRawText ? 'application/vnd.github.raw' : 'application/vnd.github+json');
      headers.set('X-GitHub-Api-Version', API_VERSION);

      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      if (!bypassCache && staleEntry?.etag) {
        headers.set('If-None-Match', staleEntry.etag);
      }

      const response = await fetch(url, {
        ...fetchInit,
        signal: controller.signal,
        headers,
      });

      recordRateLimitHeaders(response.headers);

      // Conditional 304 Not Modified preserves rate-limit quota and refreshes local cache TTL
      if (response.status === 304 && staleEntry) {
        const refreshedEtag = response.headers.get('etag') || staleEntry.etag;
        if (token) {
          sessionRateLimit.tokenError = false;
        }
        setMemoryCache(cacheKey, {
          data: staleEntry.data,
          headers: response.headers,
          etag: refreshedEtag,
          scope: authScope,
        });
        if (!token && !asRawText) {
          saveToPersistentCache(persistentKey, staleEntry.data, refreshedEtag);
        }
        return { ok: true, data: staleEntry.data, headers: response.headers, isCacheHit: true, revalidated: true };
      }

      if (!response.ok) {
        if (response.status === 401 && token) {
          sessionRateLimit.tokenError = true;
        }
        let apiMessage = '';
        try {
          const errJson = await response.clone().json();
          if (errJson && typeof errJson.message === 'string') {
            apiMessage = errJson.message;
          }
        } catch {
          // Non-JSON error body
        }
        const error = normalizeApiError(response, '', { apiMessage, hasToken: Boolean(token) });
        return { ok: false, error };
      }

      if (token) {
        sessionRateLimit.tokenError = false;
      }

      const data = asRawText ? await response.text() : await response.json();
      const etag = response.headers.get('etag') || null;
      const isPrivateRepoPayload = Boolean(data && typeof data === 'object' && data.private === true);

      // Never cache private repository metadata/content persistently or across token rotations
      if (!isPrivateRepoPayload && (!token || getEphemeralToken() === token)) {
        setMemoryCache(cacheKey, { data, headers: response.headers, etag, scope: authScope });
        if (!asRawText && !token) {
          saveToPersistentCache(persistentKey, data, etag);
        }
      }

      return { ok: true, data, headers: response.headers, isCacheHit: false };
    } catch (err) {
      const error = normalizeApiError(err);
      return { ok: false, error };
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
      if (!externalSignal) inFlightRequests.delete(cacheKey);
    }
  })();

  if (!externalSignal) {
    inFlightRequests.set(cacheKey, fetchPromise);
  }
  return fetchPromise;
}

/**
 * Proactively inspects the unauthenticated rate limit quota from GitHub.
 * This endpoint (/rate_limit) does not consume or decrement your rate limit budget.
 * @returns {Promise<{ ok: boolean, status?: number, remaining?: number, limit?: number, resetEpoch?: number }>}
 */
export async function probeInitialRateLimit() {
  try {
    const res = await githubFetch('/rate_limit', { bypassCache: true });
    if (res.ok && res.data && res.data.resources?.core) {
      const core = res.data.resources.core;
      sessionRateLimit.remaining = core.remaining;
      sessionRateLimit.limit = core.limit;
      sessionRateLimit.resetEpoch = core.reset;
      sessionRateLimit.isLimited = core.remaining === 0;
      sessionRateLimit.tokenError = false;
      return {
        ok: true,
        remaining: core.remaining,
        limit: core.limit,
        resetEpoch: core.reset,
      };
    }
    return { ok: false, status: res.error?.status || 0 };
  } catch {
    return { ok: false, status: 0 };
  }
}
