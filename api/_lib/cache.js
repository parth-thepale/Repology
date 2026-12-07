/**
 * Ephemeral, instance-local bounded L1 memory cache and in-flight coalescer.
 * Note: Serverless instances do NOT share memory globally across Vercel PoPs or cold starts.
 */

import { extractClientIp } from './rate-limit.js';
import { jsonError, jsonSuccess, methodNotAllowed } from './response.js';

export const STALE_ELIGIBLE_CODES = new Set([
  'RATE_LIMITED',
  'SECONDARY_RATE_LIMIT',
  'UPSTREAM_ERROR',
  'UPSTREAM_TIMEOUT',
]);

export const CACHE_TTLS = Object.freeze({
  repos: Object.freeze({
    freshMs: 5 * 60 * 1000, // 5 minutes fresh
    staleMs: 30 * 60 * 1000, // 30 minutes max stale fallback window
  }),
  issues: Object.freeze({
    freshMs: 2 * 60 * 1000, // 2 minutes fresh
    staleMs: 15 * 60 * 1000, // 15 minutes max stale fallback window
  }),
});

export const DEFAULT_MAX_ENTRIES = 150;

/**
 * Creates a bounded in-memory L1 cache with distinct fresh, stale, and expired lifecycles.
 * @param {{ maxEntries?: number, nowFn?: () => number }} [options]
 */
export function createMemoryCache({ maxEntries = DEFAULT_MAX_ENTRIES, nowFn = () => Date.now() } = {}) {
  const store = new Map();
  const inFlight = new Map();

  function classify(entry, now) {
    if (!entry) return 'miss';
    if (now < entry.freshUntil) return 'fresh';
    if (now < entry.staleUntil) return 'stale';
    return 'expired';
  }

  function touch(key, entry) {
    store.delete(key);
    store.set(key, entry);
  }

  /**
   * Returns data only when the entry is within its fresh TTL window.
   * Stale or expired entries return null so normal requests revalidate upstream.
   * @param {string} key
   */
  function getFresh(key) {
    const entry = store.get(key);
    if (!entry) return null;
    const now = nowFn();
    const state = classify(entry, now);
    if (state === 'fresh') {
      touch(key, entry);
      return { status: 'fresh', data: entry.data, ageMs: Math.max(0, now - entry.storedAt) };
    }
    if (state === 'expired') {
      store.delete(key);
    }
    return null;
  }

  /**
   * Returns stale-but-bounded public data ONLY for approved degradation scenarios
   * (upstream rate-limit cooldown or transient 5xx failure). Never returns expired entries.
   * @param {string} key
   */
  function getStaleFallback(key) {
    const entry = store.get(key);
    if (!entry) return null;
    const now = nowFn();
    const state = classify(entry, now);
    if (state === 'expired') {
      store.delete(key);
      return null;
    }
    if (state === 'fresh' || state === 'stale') {
      return { status: state, data: entry.data, ageMs: Math.max(0, now - entry.storedAt) };
    }
    return null;
  }

  /**
   * Inspects entry lifecycle state without altering eviction order.
   * @param {string} key
   * @returns {'fresh' | 'stale' | 'expired' | 'miss'}
   */
  function inspect(key) {
    const entry = store.get(key);
    return classify(entry, nowFn());
  }

  /**
   * Stores successful public payloads only. Errors or malformed payloads are skipped.
   * @param {string} key
   * @param {object} data
   * @param {{ freshMs: number, staleMs: number }} ttl
   * @returns {boolean}
   */
  function set(key, data, ttl) {
    if (!key || !data || typeof data !== 'object' || data.ok === false) {
      return false;
    }
    const freshMs = Number(ttl?.freshMs);
    const staleMs = Number(ttl?.staleMs);
    if (!Number.isFinite(freshMs) || freshMs <= 0) {
      return false;
    }
    const effectiveStaleMs = Number.isFinite(staleMs) && staleMs >= freshMs ? staleMs : freshMs;

    if (!store.has(key) && store.size >= maxEntries) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) {
        store.delete(oldestKey);
      }
    }

    const now = nowFn();
    touch(key, {
      data,
      storedAt: now,
      freshUntil: now + freshMs,
      staleUntil: now + effectiveStaleMs,
    });
    return true;
  }

  /**
   * Deduplicates concurrent identical upstream requests within the same warm instance.
   * @template T
   * @param {string} key
   * @param {() => Promise<T>} factory
   * @returns {Promise<T>}
   */
  async function coalesce(key, factory) {
    if (inFlight.has(key)) {
      return inFlight.get(key);
    }
    const promise = Promise.resolve().then(factory);
    inFlight.set(key, promise);
    try {
      return await promise;
    } finally {
      inFlight.delete(key);
    }
  }

  function clear() {
    store.clear();
    inFlight.clear();
  }

  function size() {
    return store.size;
  }

  return {
    getFresh,
    getStaleFallback,
    inspect,
    set,
    coalesce,
    clear,
    size,
  };
}

export const hubCache = createMemoryCache();

/**
 * Shared GET request runner for Hub discovery endpoints:
 * enforces GET-only, validates query params, checks best-effort IP limiter,
 * serves L1 fresh cache, coalesces concurrent misses, and applies stale-only fallback
 * for eligible public-data upstream failures. Never caches errors.
 */
export async function executeCachedDiscoveryRequest(
  request,
  {
    cache = hubCache,
    ipLimiter,
    validateParams,
    ttl,
    cacheProfile,
    fetchUpstream,
    nowFn = () => Date.now(),
  }
) {
  if (!request || request.method !== 'GET') {
    return methodNotAllowed();
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return jsonError({
      status: 400,
      code: 'INVALID_PARAMETER',
      message: 'Malformed request URL.',
      degraded: false,
    });
  }

  const nowMs = nowFn();
  const validated = validateParams(url.searchParams, nowMs);
  if (!validated.ok) {
    return jsonError({
      status: 400,
      code: validated.error.code,
      message: validated.error.message,
      degraded: false,
    });
  }

  const params = validated.data;

  // Serve warm L1 fresh hits before consuming per-IP upstream-protection quota
  const cachedFresh = cache.getFresh(params.cacheKey);
  if (cachedFresh) {
    return jsonSuccess(
      {
        ...cachedFresh.data,
        meta: {
          ...cachedFresh.data.meta,
          cache: 'L1_HIT',
        },
      },
      { cacheProfile }
    );
  }

  // Best-effort per-instance IP burst protection for cache misses (not globally enforced across Vercel instances)
  const ipCheck = ipLimiter.check(extractClientIp(request));
  if (!ipCheck.allowed) {
    return jsonError({
      status: 429,
      code: 'RATE_LIMITED',
      message: 'Too many Hub search requests from this network in a short window. Please wait briefly.',
      retryAfterSeconds: ipCheck.retryAfterSeconds,
      degraded: true,
    });
  }

  const outcome = await cache.coalesce(params.cacheKey, async () => {
    const rechecked = cache.getFresh(params.cacheKey);
    if (rechecked) {
      return {
        kind: 'fresh',
        cacheProfile,
        payload: {
          ...rechecked.data,
          meta: {
            ...rechecked.data.meta,
            cache: 'L1_HIT',
          },
        },
      };
    }

    const upstream = await fetchUpstream(params);
    if (!upstream.ok) {
      if (STALE_ELIGIBLE_CODES.has(upstream.code)) {
        const stale = cache.getStaleFallback(params.cacheKey);
        if (stale) {
          return {
            kind: 'stale',
            cacheProfile: 'stale-fallback',
            payload: {
              ...stale.data,
              meta: {
                ...stale.data.meta,
                cache: 'L1_STALE_FALLBACK',
                degraded: true,
              },
            },
          };
        }
      }
      return { kind: 'error', error: upstream };
    }

    cache.set(params.cacheKey, upstream.payload, ttl);
    return { kind: 'fresh', cacheProfile, payload: upstream.payload };
  });

  if (outcome.kind === 'error') {
    return jsonError({
      status: outcome.error.status || 502,
      code: outcome.error.code || 'UPSTREAM_ERROR',
      message: outcome.error.message || 'Unable to retrieve public GitHub data right now.',
      retryAfterSeconds: outcome.error.retryAfterSeconds ?? null,
      degraded: outcome.error.degraded ?? outcome.error.status !== 400,
    });
  }

  return jsonSuccess(outcome.payload, { cacheProfile: outcome.cacheProfile });
}
