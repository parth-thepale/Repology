/**
 * Best-effort per-instance IP throttling and bounded upstream REST Search budget guard.
 * IMPORTANT: In-memory counters and cooldowns are strictly instance-local and ephemeral.
 * Unauthenticated GitHub Search quotas (10 req/min) are IP-scoped across shared Vercel
 * egress NAT IPs. This guard reduces burst pressure on warm serverless instances but does
 * NOT provide a globally synchronized quota across Vercel regions or function instances.
 */

const MIN_COOLDOWN_SECONDS = 5;

/**
 * Extracts a best-effort client IP from Vercel request headers.
 * @param {Request} request
 * @returns {string}
 */
export function extractClientIp(request) {
  const headers = request?.headers;
  if (!headers || typeof headers.get !== 'function') return 'unknown';
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0].trim().slice(0, 64);
    if (first) return first;
  }
  const realIp = headers.get('x-real-ip');
  return realIp ? realIp.trim().slice(0, 64) : 'unknown';
}

/**
 * Parses Retry-After header (delta seconds or HTTP-date) into seconds from `nowMs`.
 * @param {string | null | undefined} raw
 * @param {number} [nowMs=Date.now()]
 * @returns {number | null}
 */
export function parseRetryAfterSeconds(raw, nowMs = Date.now()) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const secs = Number(trimmed);
    return Number.isFinite(secs) && secs >= 0 ? Math.ceil(secs) : null;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.ceil((dateMs - nowMs) / 1000));
  }
  return null;
}

/**
 * Creates a bounded per-instance IP rate limiter (best-effort burst protection).
 * @param {{ maxRequests?: number, windowMs?: number, maxTrackedIps?: number, nowFn?: () => number }} [options]
 */
export function createIpRateLimiter({
  maxRequests = 25,
  windowMs = 60_000,
  maxTrackedIps = 1000,
  nowFn = () => Date.now(),
} = {}) {
  const buckets = new Map();

  function prune(now) {
    for (const [ip, entry] of buckets.entries()) {
      if (now >= entry.resetAt) {
        buckets.delete(ip);
      }
    }
    while (buckets.size >= maxTrackedIps) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  function check(ip = 'unknown') {
    const key = String(ip || 'unknown').slice(0, 64);
    const now = nowFn();
    let entry = buckets.get(key);

    if (!entry || now >= entry.resetAt) {
      if (!entry && buckets.size >= maxTrackedIps) {
        prune(now);
      }
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }

    if (entry.count >= maxRequests) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
        scope: 'instance-best-effort',
      };
    }

    entry.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - entry.count),
      retryAfterSeconds: 0,
      scope: 'instance-best-effort',
    };
  }

  function clear() {
    buckets.clear();
  }

  return { check, clear };
}

/**
 * Tracks bounded per-instance upstream REST Search request budgets and triggers
 * cooldowns when unauthenticated GitHub Search quota nears exhaustion or limits trigger.
 * Note: Strictly instance-local; does NOT synchronize across Vercel serverless instances.
 * @param {{ restSearchPerMin?: number, lowWaterRemaining?: number, nowFn?: () => number }} [options]
 */
export function createUpstreamBudgetGuard({
  restSearchPerMin = 8,
  lowWaterRemaining = 2,
  nowFn = () => Date.now(),
} = {}) {
  const state = {
    'rest-search': {
      maxPerMin: restSearchPerMin,
      lowWaterRemaining,
      windowCount: 0,
      windowResetAt: 0,
      cooldownUntil: 0,
      reason: null,
      lastRemaining: null,
    },
  };

  function getBucket(bucketName) {
    return state[bucketName] || state['rest-search'];
  }

  function check(bucketName = 'rest-search') {
    const bucket = getBucket(bucketName);
    const now = nowFn();

    if (now < bucket.cooldownUntil) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.cooldownUntil - now) / 1000)),
        reason: bucket.reason || 'upstream-cooldown',
      };
    }

    if (now >= bucket.windowResetAt) {
      bucket.windowCount = 0;
      bucket.windowResetAt = now + 60_000;
    }

    if (bucket.windowCount >= bucket.maxPerMin) {
      const waitSecs = Math.max(1, Math.ceil((bucket.windowResetAt - now) / 1000));
      return {
        allowed: false,
        retryAfterSeconds: waitSecs,
        reason: 'instance-budget-exhausted',
      };
    }

    return { allowed: true, retryAfterSeconds: 0, reason: null };
  }

  function consume(bucketName = 'rest-search') {
    const bucket = getBucket(bucketName);
    const now = nowFn();
    if (now >= bucket.windowResetAt) {
      bucket.windowCount = 0;
      bucket.windowResetAt = now + 60_000;
    }
    bucket.windowCount += 1;
  }

  /**
   * Inspects GitHub HTTP status, rate-limit headers, and Retry-After to engage cooldowns
   * without shortening longer explicit upstream Retry-After or reset windows.
   */
  function recordResponse(bucketName = 'rest-search', { status = 200, headers = null, apiMessage = '' } = {}) {
    const bucket = getBucket(bucketName);
    const now = nowFn();

    const remainingRaw = headers?.get?.('x-ratelimit-remaining');
    const resetRaw = headers?.get?.('x-ratelimit-reset');
    const retryAfterRaw = headers?.get?.('retry-after');

    const headerRemaining = remainingRaw !== null && remainingRaw !== undefined ? Number.parseInt(remainingRaw, 10) : null;
    const headerResetEpoch = resetRaw ? Number.parseInt(resetRaw, 10) : null;
    const retryAfterSecs = parseRetryAfterSeconds(retryAfterRaw, now);

    const effectiveRemaining = Number.isFinite(headerRemaining) ? headerRemaining : null;
    if (effectiveRemaining !== null) {
      bucket.lastRemaining = effectiveRemaining;
    }

    const isSecondaryLimit =
      status === 429 ||
      Boolean(retryAfterSecs !== null) ||
      /secondary rate|abuse/i.test(apiMessage || '');
    const isPrimaryLimit =
      (status === 403 && (/rate limit/i.test(apiMessage || '') || effectiveRemaining === 0)) ||
      effectiveRemaining === 0;
    const isNearExhaustion =
      effectiveRemaining !== null && effectiveRemaining <= bucket.lowWaterRemaining;

    if (isSecondaryLimit || isPrimaryLimit || isNearExhaustion) {
      let cooldownSecs;
      if (retryAfterSecs !== null && retryAfterSecs > 0) {
        cooldownSecs = Math.ceil(retryAfterSecs);
      } else if (Number.isFinite(headerResetEpoch)) {
        const resetDelta = Math.ceil((headerResetEpoch * 1000 - now) / 1000);
        cooldownSecs = resetDelta > 0 ? resetDelta : MIN_COOLDOWN_SECONDS;
      } else {
        cooldownSecs = isSecondaryLimit ? 60 : 30;
      }

      const boundedSecs = Math.max(1, cooldownSecs);
      bucket.cooldownUntil = Math.max(bucket.cooldownUntil, now + boundedSecs * 1000);
      bucket.reason = isSecondaryLimit
        ? 'secondary-rate-limit'
        : isPrimaryLimit
          ? 'primary-rate-limit'
          : 'emergency-low-quota';
    }
  }

  function getState(bucketName = 'rest-search') {
    const bucket = getBucket(bucketName);
    const now = nowFn();
    return {
      inCooldown: now < bucket.cooldownUntil,
      cooldownSecondsRemaining: now < bucket.cooldownUntil ? Math.ceil((bucket.cooldownUntil - now) / 1000) : 0,
      reason: now < bucket.cooldownUntil ? bucket.reason : null,
      windowCount: now < bucket.windowResetAt ? bucket.windowCount : 0,
      maxPerMin: bucket.maxPerMin,
      lastRemaining: bucket.lastRemaining,
    };
  }

  function reset() {
    for (const bucket of Object.values(state)) {
      bucket.windowCount = 0;
      bucket.windowResetAt = 0;
      bucket.cooldownUntil = 0;
      bucket.reason = null;
      bucket.lastRemaining = null;
    }
  }

  return { check, consume, recordResponse, getState, reset };
}

export const ipRateLimiter = createIpRateLimiter();
export const upstreamBudgetGuard = createUpstreamBudgetGuard();
