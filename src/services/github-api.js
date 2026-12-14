/**
 * GitHub REST API client with local persistent cache (30m TTL), in-flight request deduplication,
 * real-time rate limit tracking with countdown formatting, and optional ephemeral PAT token support.
 */

const BASE_URL = 'https://api.github.com';
const API_VERSION = '2022-11-28';
const CACHE_MAX_ENTRIES = 40;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const PERSISTENT_CACHE_MAX_BYTES = 120 * 1024;
const PERSISTENT_TREE_MAX_BYTES = 48 * 1024;
const PERSISTENT_TREE_MAX_ENTRIES = 500;
const MAX_CONCURRENT_REQUESTS = 4;
const DEFAULT_TIMEOUT_MS = 15000;
const UNKNOWN_COOLDOWN_FALLBACK_SEC = 60;
const MAX_RECOVERY_BACKOFF_SEC = 300;
const MAX_TIMEOUT_MS = 2147483647;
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
 * @property {'primary' | 'secondary'} [limitType]
 * @property {number | null} [retryAfterSeconds]
 */

/**
 * Global rate-limit tracking for the current session.
 * Kept synchronized with authState for backwards-compatible consumers.
 */
export const sessionRateLimit = {
  remaining: null,
  limit: null,
  resetEpoch: null,
  isLimited: false,
  hasCustomToken: false,
  tokenError: false,
  limitType: null,
  retryAfterSeconds: null,
  secondaryResetEpoch: null,
  clockOffsetSeconds: 0,
};

const rateLimitOrderState = {
  lastServerDateMs: null,
  lastPrimaryResetRaw: null,
  secondaryServerDateMs: null,
  primaryLimited: false,
  secondaryLimited: false,
  unknownSecondaryTargetEpoch: null,
  unknownPrimaryTargetEpoch: null,
};

const recoveryState = {
  timerId: null,
  inFlightPromise: null,
  inFlightGeneration: null,
  consecutiveFailures: 0,
  backoffUntilEpoch: null,
  paused: false,
};

const rateLimitListeners = new Set();

/**
 * Centralized authentication state & generation coordinator.
 * Avoids storing raw PAT strings in module-level Maps; uses monotonic generation IDs instead.
 */
const authState = {
  generation: 0,
  hasToken: false,
  authScope: 'anon',
  tokenFingerprint: null,
  tokenError: false,
  storageError: false,
};

let candidateValidationSeq = 0;

/**
 * In-memory cache & active authenticated request handles keyed by authGeneration.
 * Token strings are never embedded into cache keys or persisted to storage.
 */
const responseCache = new Map();
const inFlightRequests = new Map();
const activeAuthRequests = new Set();
let activeNetworkRequests = 0;
const pendingRequestQueue = [];

function fingerprintToken(token) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < token.length; i++) {
    const c = token.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${token.length}:${h1.toString(36)}:${h2.toString(36)}`;
}

function getSessionStorageSafe() {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return { storage: null, error: new Error('sessionStorage unavailable') };
    }
    return { storage: window.sessionStorage, error: null };
  } catch (err) {
    return { storage: null, error: err };
  }
}

function notifyRateLimitListeners(event = {}) {
  for (const listener of rateLimitListeners) {
    try {
      listener(event, { ...sessionRateLimit });
    } catch {
      // Ignore subscriber errors so telemetry listeners cannot break API state
    }
  }
}

export function subscribeRateLimitChange(listener) {
  if (typeof listener !== 'function') return () => {};
  rateLimitListeners.add(listener);
  return () => {
    rateLimitListeners.delete(listener);
  };
}

/**
 * Returns a read-only snapshot of the current GitHub API quota & recovery state.
 */
export function getRateLimitSnapshot() {
  const auth = getAuthState();
  return {
    ...sessionRateLimit,
    ...auth,
    recoveryPaused: recoveryState.paused,
    recoveryScheduled: recoveryState.timerId !== null,
    backoffUntilEpoch: recoveryState.backoffUntilEpoch,
  };
}

export function cancelScheduledRateLimitRecovery({ invalidateInFlight = false } = {}) {
  if (recoveryState.timerId !== null) {
    clearTimeout(recoveryState.timerId);
    recoveryState.timerId = null;
  }
  if (invalidateInFlight) {
    recoveryState.inFlightPromise = null;
    recoveryState.inFlightGeneration = null;
    recoveryState.consecutiveFailures = 0;
    recoveryState.backoffUntilEpoch = null;
  }
}

function resetRateLimitQuotaState({ hasCustomToken = authState.hasToken, tokenError = false } = {}) {
  cancelScheduledRateLimitRecovery({ invalidateInFlight: true });
  sessionRateLimit.remaining = null;
  sessionRateLimit.limit = null;
  sessionRateLimit.resetEpoch = null;
  sessionRateLimit.isLimited = false;
  sessionRateLimit.hasCustomToken = Boolean(hasCustomToken);
  sessionRateLimit.tokenError = Boolean(tokenError);
  sessionRateLimit.limitType = null;
  sessionRateLimit.retryAfterSeconds = null;
  sessionRateLimit.secondaryResetEpoch = null;
  sessionRateLimit.clockOffsetSeconds = 0;
  rateLimitOrderState.lastServerDateMs = null;
  rateLimitOrderState.lastPrimaryResetRaw = null;
  rateLimitOrderState.secondaryServerDateMs = null;
  rateLimitOrderState.primaryLimited = false;
  rateLimitOrderState.secondaryLimited = false;
  rateLimitOrderState.unknownSecondaryTargetEpoch = null;
  rateLimitOrderState.unknownPrimaryTargetEpoch = null;
}

function invalidateOldAuthRequests(minValidGeneration) {
  for (const handle of activeAuthRequests) {
    if (handle.authenticated && handle.authGeneration < minValidGeneration && !handle.controller.signal.aborted) {
      handle.controller.abort();
    }
  }
}

function bumpAuthGeneration({ hasToken, tokenFingerprint = null, tokenError = false, resetQuota = true } = {}) {
  authState.generation += 1;
  authState.hasToken = Boolean(hasToken);
  authState.authScope = authState.hasToken ? `auth_${authState.generation}` : 'anon';
  authState.tokenFingerprint = authState.hasToken ? tokenFingerprint : null;
  authState.tokenError = Boolean(tokenError);
  purgeAuthenticatedMemoryCache();
  // Invalidate all older-generation in-flight coalescing entries (including anon -> PAT -> anon transitions)
  inFlightRequests.clear();
  invalidateOldAuthRequests(authState.generation);
  if (resetQuota) {
    resetRateLimitQuotaState({ hasCustomToken: authState.hasToken, tokenError: authState.tokenError });
  } else {
    sessionRateLimit.hasCustomToken = authState.hasToken;
    sessionRateLimit.tokenError = authState.tokenError;
  }
  return authState.generation;
}

function syncAuthStateFromStoredToken(token) {
  if (!token) {
    if (authState.hasToken) {
      bumpAuthGeneration({ hasToken: false, tokenFingerprint: null, tokenError: false, resetQuota: true });
    } else {
      authState.authScope = 'anon';
      authState.tokenFingerprint = null;
      sessionRateLimit.hasCustomToken = false;
    }
    return null;
  }

  const fp = fingerprintToken(token);
  if (!authState.hasToken || authState.tokenFingerprint !== fp) {
    bumpAuthGeneration({ hasToken: true, tokenFingerprint: fp, tokenError: false, resetQuota: true });
  } else {
    sessionRateLimit.hasCustomToken = true;
  }
  return token;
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
  if (responseCache.has(key)) {
    responseCache.delete(key);
  }
  while (responseCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    responseCache.delete(oldestKey);
  }
  responseCache.set(key, {
    ...value,
    timestamp: value.timestamp || Date.now(),
  });
}

/**
 * Validate a candidate Personal Access Token synchronously.
 * Accepts printable non-whitespace ASCII only (0x21-0x7E); rejects empty, whitespace,
 * control characters, and non-ASCII characters without mutating any active token state.
 * @param {unknown} token
 * @returns {{ ok: true, token: string } | { ok: false, reason: 'empty' | 'invalid-format', message: string }}
 */
export function validateEphemeralToken(token) {
  if (typeof token !== 'string' || token.trim().length === 0) {
    return {
      ok: false,
      reason: 'empty',
      message: 'Enter a Personal Access Token to save, or use [CLEAR_TOKEN] to remove the active token.',
    };
  }
  if (!/^[\x21-\x7e]+$/.test(token)) {
    return {
      ok: false,
      reason: 'invalid-format',
      message: 'Token must contain printable ASCII characters only (no spaces, control characters, or non-ASCII characters).',
    };
  }
  return { ok: true, token };
}

/**
 * Return a safe non-secret snapshot of the current authentication state.
 * @returns {{ generation: number, hasToken: boolean, tokenError: boolean, storageError: boolean }}
 */
export function getAuthState() {
  getEphemeralToken();
  return {
    generation: authState.generation,
    hasToken: authState.hasToken,
    tokenError: authState.tokenError,
    storageError: authState.storageError,
  };
}

/**
 * Retrieve ephemeral token from sessionStorage if provided by user.
 * @returns {string | null}
 */
export function getEphemeralToken() {
  const { storage } = getSessionStorageSafe();
  if (!storage) {
    authState.storageError = typeof window !== 'undefined';
    syncAuthStateFromStoredToken(null);
    return null;
  }
  try {
    const stored = storage.getItem(TOKEN_STORAGE_KEY);
    authState.storageError = false;
    if (!stored) {
      return syncAuthStateFromStoredToken(null);
    }
    const check = validateEphemeralToken(stored);
    if (!check.ok) {
      try {
        storage.removeItem(TOKEN_STORAGE_KEY);
      } catch {
        // Ignore cleanup failure
      }
      return syncAuthStateFromStoredToken(null);
    }
    return syncAuthStateFromStoredToken(check.token);
  } catch {
    authState.storageError = true;
    syncAuthStateFromStoredToken(null);
    return null;
  }
}

/**
 * Save user-entered ephemeral token into sessionStorage and isolate cache scope.
 * Never clears an existing token when given empty or invalid input.
 * @param {string} token
 * @returns {{ ok: true, changed: boolean, generation: number } | { ok: false, reason: 'empty' | 'invalid-format' | 'storage-unavailable', message: string }}
 */
function setEphemeralTokenInternal(token, { invalidateCandidates = true } = {}) {
  const check = validateEphemeralToken(token);
  if (!check.ok) {
    return check;
  }

  const { storage } = getSessionStorageSafe();
  if (!storage) {
    authState.storageError = true;
    return {
      ok: false,
      reason: 'storage-unavailable',
      message: 'Browser sessionStorage is unavailable or blocked. Token could not be saved.',
    };
  }

  try {
    const prevToken = storage.getItem(TOKEN_STORAGE_KEY);
    storage.setItem(TOKEN_STORAGE_KEY, check.token);
    authState.storageError = false;
    if (invalidateCandidates) {
      candidateValidationSeq += 1;
    }

    const fp = fingerprintToken(check.token);
    const changed = prevToken !== check.token || !authState.hasToken || authState.tokenFingerprint !== fp;

    if (changed) {
      bumpAuthGeneration({ hasToken: true, tokenFingerprint: fp, tokenError: false, resetQuota: true });
    } else {
      authState.tokenError = false;
      sessionRateLimit.hasCustomToken = true;
      sessionRateLimit.tokenError = false;
    }

    return { ok: true, changed, generation: authState.generation };
  } catch {
    authState.storageError = true;
    return {
      ok: false,
      reason: 'storage-unavailable',
      message: 'Failed to save token to browser sessionStorage (storage may be blocked or full).',
    };
  }
}

export function setEphemeralToken(token) {
  return setEphemeralTokenInternal(token, { invalidateCandidates: true });
}

/**
 * Explicitly clear the ephemeral token, reset auth/rate-limit state, and purge auth caches.
 * @returns {{ ok: true, cleared: boolean, generation: number } | { ok: false, reason: 'storage-unavailable', message: string }}
 */
export function clearEphemeralToken() {
  candidateValidationSeq += 1;
  const { storage } = getSessionStorageSafe();
  if (!storage) {
    authState.storageError = typeof window !== 'undefined';
    const hadState = authState.hasToken;
    if (hadState) {
      bumpAuthGeneration({ hasToken: false, tokenFingerprint: null, tokenError: false, resetQuota: true });
    } else {
      authState.tokenError = false;
      resetRateLimitQuotaState({ hasCustomToken: false, tokenError: false });
    }
    if (typeof window !== 'undefined') {
      return {
        ok: false,
        reason: 'storage-unavailable',
        message: 'Browser sessionStorage is unavailable or blocked. Token could not be cleared.',
      };
    }
    return { ok: true, cleared: hadState, generation: authState.generation };
  }

  try {
    const prevToken = storage.getItem(TOKEN_STORAGE_KEY);
    storage.removeItem(TOKEN_STORAGE_KEY);
    authState.storageError = false;
    const hadToken = Boolean(prevToken) || authState.hasToken;
    if (hadToken) {
      bumpAuthGeneration({ hasToken: false, tokenFingerprint: null, tokenError: false, resetQuota: true });
    } else {
      authState.tokenError = false;
      purgeAuthenticatedMemoryCache();
      resetRateLimitQuotaState({ hasCustomToken: false, tokenError: false });
    }
    return { ok: true, cleared: hadToken, generation: authState.generation };
  } catch {
    authState.storageError = true;
    return {
      ok: false,
      reason: 'storage-unavailable',
      message: 'Failed to clear token from browser sessionStorage.',
    };
  }
}

/**
 * Clear the in-memory and localStorage caches.
 */
export function clearApiCache() {
  cancelScheduledRateLimitRecovery({ invalidateInFlight: true });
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
  notifyRateLimitListeners({ cacheCleared: true });
}

/**
 * Format unix timestamp in seconds to a human-readable local time (e.g. 23:45).
 * @param {number} epochSeconds
 * @returns {string}
 */
export function formatResetTime(epochSeconds) {
  if (typeof epochSeconds !== 'number' || !Number.isFinite(epochSeconds) || epochSeconds <= 0) return 'shortly';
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
 * @param {number} [nowMs]
 * @returns {string}
 */
export function formatResetCountdown(epochSeconds, nowMs = Date.now()) {
  if (typeof epochSeconds !== 'number' || !Number.isFinite(epochSeconds) || epochSeconds <= 0) return '60/HR';
  const now = Math.floor(nowMs / 1000);
  const diff = epochSeconds - now;
  if (diff <= 0) return 'READY';
  if (diff < 60) return `${diff}s`;
  const mins = Math.floor(diff / 60);
  const secs = diff % 60;
  return `${mins}m ${secs < 10 ? '0' : ''}${secs}s`;
}

function parseStrictNonNegInt(raw) {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 0 ? raw : null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function parseStrictPositiveInt(raw) {
  const parsed = parseStrictNonNegInt(raw);
  return parsed !== null && parsed > 0 ? parsed : null;
}

function parseHttpDateMs(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  // HTTP-dates always contain alphabetic tokens (weekday/month/GMT or ISO T/Z); reject bare numbers like "-10"
  if (!trimmed || !/[a-z]/i.test(trimmed)) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

function normalizeServerResetEpoch(rawServerResetEpoch, serverDateMs, nowMs = Date.now()) {
  const serverResetSec = parseStrictPositiveInt(rawServerResetEpoch);
  if (serverResetSec === null) return null;
  if (serverDateMs === null) {
    return serverResetSec;
  }
  const localNowSec = Math.floor(nowMs / 1000);
  const serverNowSec = Math.floor(serverDateMs / 1000);
  const deltaSec = serverResetSec - serverNowSec;
  return Math.max(0, localNowSec + deltaSec);
}

/**
 * Parse Retry-After header (seconds or HTTP-date), using server Date to neutralize clock skew.
 * @param {string | null} retryAfterRaw
 * @param {number | null} [serverDateMs=null]
 * @param {number} [nowMs=Date.now()]
 * @returns {{ seconds: number, resetEpoch: number } | null}
 */
export function parseRetryAfterHeader(retryAfterRaw, serverDateMs = null, nowMs = Date.now()) {
  if (typeof retryAfterRaw !== 'string') return null;
  const trimmed = retryAfterRaw.trim();
  if (!trimmed) return null;

  const localNowSec = Math.floor(nowMs / 1000);
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) return null;
    const seconds = Math.ceil(num);
    return { seconds, resetEpoch: localNowSec + seconds };
  }

  const targetMs = parseHttpDateMs(trimmed);
  if (targetMs === null) return null;
  const refMs = serverDateMs !== null ? serverDateMs : nowMs;
  const seconds = Math.max(0, Math.ceil((targetMs - refMs) / 1000));
  return { seconds, resetEpoch: localNowSec + seconds };
}

function parseRetryAfterEpoch(retryAfterRaw, serverDateMs = null, nowMs = Date.now()) {
  return parseRetryAfterHeader(retryAfterRaw, serverDateMs, nowMs)?.resetEpoch ?? null;
}

function classifyRateLimitDetails(status, headers, apiMessage = '', nowMs = Date.now()) {
  const serverDateMs = parseHttpDateMs(headers?.get?.('date'));
  const validRemaining = parseStrictNonNegInt(headers?.get?.('x-ratelimit-remaining'));
  const validLimit = parseStrictPositiveInt(headers?.get?.('x-ratelimit-limit'));
  const rawPrimaryReset = parseStrictPositiveInt(headers?.get?.('x-ratelimit-reset'));
  const localPrimaryReset = normalizeServerResetEpoch(rawPrimaryReset, serverDateMs, nowMs);
  const retryAfter = parseRetryAfterHeader(headers?.get?.('retry-after'), serverDateMs, nowMs);

  const hasSecondaryText = /secondary rate|abuse|wait a few minutes|too many requests/i.test(apiMessage);
  const hasAnyRateLimitText = hasSecondaryText || /rate limit/i.test(apiMessage);
  const isForbiddenNonRateLimit =
    status === 403 && validRemaining !== null && validRemaining > 0 && retryAfter === null && !hasAnyRateLimitText;

  const isRateLimit = (status === 403 && !isForbiddenNonRateLimit) || status === 429;
  const isSecondary =
    isRateLimit &&
    (hasSecondaryText ||
      (retryAfter !== null && validRemaining !== 0) ||
      (status === 429 && (retryAfter !== null || validRemaining !== 0)));

  return {
    serverDateMs,
    validRemaining,
    validLimit,
    rawPrimaryReset,
    localPrimaryReset,
    retryAfter,
    isForbiddenNonRateLimit,
    isRateLimit,
    isSecondary,
    limitType: isRateLimit ? (isSecondary ? 'secondary' : 'primary') : null,
  };
}

function getRecoveryBackoffSeconds(consecutiveFailures) {
  return Math.min(MAX_RECOVERY_BACKOFF_SEC, 15 * Math.pow(2, Math.max(0, Math.min(consecutiveFailures, 4))));
}

function getNextRecoveryEpoch(nowMs = Date.now()) {
  if (!sessionRateLimit.isLimited || authState.tokenError) {
    return null;
  }
  const nowSec = Math.floor(nowMs / 1000);
  const targets = [];

  if (rateLimitOrderState.secondaryLimited || sessionRateLimit.limitType === 'secondary') {
    if (sessionRateLimit.secondaryResetEpoch !== null) {
      targets.push(sessionRateLimit.secondaryResetEpoch);
    } else if (rateLimitOrderState.unknownSecondaryTargetEpoch !== null) {
      targets.push(rateLimitOrderState.unknownSecondaryTargetEpoch);
    } else {
      const fallback = nowSec + UNKNOWN_COOLDOWN_FALLBACK_SEC;
      rateLimitOrderState.unknownSecondaryTargetEpoch = fallback;
      targets.push(fallback);
    }
  }

  if (rateLimitOrderState.primaryLimited || sessionRateLimit.remaining === 0) {
    if (sessionRateLimit.resetEpoch !== null) {
      targets.push(sessionRateLimit.resetEpoch);
    } else if (rateLimitOrderState.unknownPrimaryTargetEpoch !== null) {
      targets.push(rateLimitOrderState.unknownPrimaryTargetEpoch);
    } else {
      const fallback = nowSec + UNKNOWN_COOLDOWN_FALLBACK_SEC;
      rateLimitOrderState.unknownPrimaryTargetEpoch = fallback;
      targets.push(fallback);
    }
  }

  if (targets.length === 0) return null;
  let targetEpoch = Math.min(...targets);

  if (recoveryState.backoffUntilEpoch !== null) {
    targetEpoch = Math.max(targetEpoch, recoveryState.backoffUntilEpoch);
  }
  return targetEpoch;
}

export function pauseRateLimitRecovery() {
  recoveryState.paused = true;
  if (recoveryState.timerId !== null) {
    clearTimeout(recoveryState.timerId);
    recoveryState.timerId = null;
  }
}

function scheduleRateLimitRecovery(nowMs = Date.now()) {
  if (recoveryState.timerId !== null) {
    clearTimeout(recoveryState.timerId);
    recoveryState.timerId = null;
  }
  if (recoveryState.paused || !sessionRateLimit.isLimited || authState.tokenError) {
    return null;
  }
  const targetEpoch = getNextRecoveryEpoch(nowMs);
  if (targetEpoch === null) return null;

  const rawDelayMs = targetEpoch * 1000 - nowMs;
  const delayMs = Math.max(0, Math.min(rawDelayMs, MAX_TIMEOUT_MS));

  recoveryState.timerId = setTimeout(() => {
    recoveryState.timerId = null;
    runRateLimitRecoveryProbe();
  }, delayMs);

  return targetEpoch;
}

export function recheckRateLimitRecovery({ resume = true, nowMs = Date.now() } = {}) {
  if (resume) {
    recoveryState.paused = false;
  }
  if (!sessionRateLimit.isLimited || authState.tokenError || recoveryState.paused) {
    return Promise.resolve({ ok: true, recovered: !sessionRateLimit.isLimited, skipped: true });
  }
  const targetEpoch = getNextRecoveryEpoch(nowMs);
  const nowSec = Math.floor(nowMs / 1000);
  if (targetEpoch !== null && nowSec >= targetEpoch) {
    return runRateLimitRecoveryProbe({ nowMs });
  }
  scheduleRateLimitRecovery(nowMs);
  return Promise.resolve({ ok: false, skipped: 'cooldown-active', nextCheckEpoch: targetEpoch });
}

export async function runRateLimitRecoveryProbe({ force = false, nowMs = Date.now() } = {}) {
  const probeAuthGen = getAuthState().generation;
  if (authState.tokenError) {
    cancelScheduledRateLimitRecovery({ invalidateInFlight: false });
    return { ok: false, recovered: false, reason: 'token-error' };
  }
  if (!sessionRateLimit.isLimited && !force) {
    cancelScheduledRateLimitRecovery({ invalidateInFlight: false });
    return { ok: true, recovered: true, alreadyReady: true };
  }

  const targetEpoch = getNextRecoveryEpoch(nowMs);
  const nowSec = Math.floor(nowMs / 1000);
  if (!force && sessionRateLimit.isLimited && targetEpoch !== null && nowSec < targetEpoch) {
    scheduleRateLimitRecovery(nowMs);
    return { ok: false, recovered: false, skipped: 'cooldown-active', nextCheckEpoch: targetEpoch };
  }

  if (recoveryState.inFlightPromise && recoveryState.inFlightGeneration === probeAuthGen) {
    return recoveryState.inFlightPromise;
  }

  const probePromise = (async () => {
    try {
      recoveryState.backoffUntilEpoch = null;
      const res = await githubFetch('/rate_limit', { bypassCache: true, fromRecoveryProbe: true });
      if (probeAuthGen !== authState.generation) {
        return { ok: false, recovered: false, aborted: true };
      }

      const settledNowMs = Date.now();
      const settledNowSec = Math.floor(settledNowMs / 1000);

      if (res.ok && res.data?.resources?.core) {
        const core = res.data.resources.core;
        const serverDateMs = parseHttpDateMs(res.headers?.get?.('date'));
        const rawReset = parseStrictPositiveInt(core.reset);
        const remaining = parseStrictNonNegInt(core.remaining);
        const limit = parseStrictPositiveInt(core.limit);

        applyCoreQuotaUpdate({
          remaining,
          limit,
          rawReset,
          serverDateMs,
          isSuccessResponse: true,
          fromRecoveryProbe: true,
          skipRecoverySchedule: true,
          authGeneration: probeAuthGen,
          nowMs: settledNowMs,
        });

        if (!sessionRateLimit.isLimited) {
          recoveryState.consecutiveFailures = 0;
          recoveryState.backoffUntilEpoch = null;
          cancelScheduledRateLimitRecovery({ invalidateInFlight: false });
          return {
            ok: true,
            recovered: true,
            remaining: sessionRateLimit.remaining,
            limit: sessionRateLimit.limit,
            resetEpoch: sessionRateLimit.resetEpoch,
          };
        }

        // Still rate-limited: only apply backoff if waiting for an unknown or already-elapsed reset deadline
        const primaryResetPending =
          rateLimitOrderState.primaryLimited && sessionRateLimit.resetEpoch !== null && sessionRateLimit.resetEpoch > settledNowSec;
        if (!primaryResetPending) {
          recoveryState.consecutiveFailures += 1;
          const backoffSec = getRecoveryBackoffSeconds(recoveryState.consecutiveFailures - 1);
          recoveryState.backoffUntilEpoch = settledNowSec + backoffSec;
          if (rateLimitOrderState.primaryLimited) {
            rateLimitOrderState.unknownPrimaryTargetEpoch = settledNowSec + backoffSec;
          }
        } else {
          recoveryState.consecutiveFailures = 0;
          recoveryState.backoffUntilEpoch = null;
        }
        scheduleRateLimitRecovery(settledNowMs);
        notifyRateLimitListeners({ recovered: false, stillLimited: true });
        return { ok: true, recovered: false, remaining: sessionRateLimit.remaining };
      }

      recoveryState.consecutiveFailures += 1;
      if (!sessionRateLimit.isLimited) {
        recoveryState.consecutiveFailures = 0;
        recoveryState.backoffUntilEpoch = null;
        return { ok: true, recovered: true };
      }
      if (res.error?.status === 401) {
        recoveryState.backoffUntilEpoch = null;
        cancelScheduledRateLimitRecovery({ invalidateInFlight: false });
        notifyRateLimitListeners({ recovered: false, error: res.error });
        return { ok: false, recovered: false, error: res.error };
      }
      const backoffSec = getRecoveryBackoffSeconds(recoveryState.consecutiveFailures - 1);
      recoveryState.backoffUntilEpoch = settledNowSec + backoffSec;
      if (rateLimitOrderState.secondaryLimited && sessionRateLimit.secondaryResetEpoch === null) {
        rateLimitOrderState.unknownSecondaryTargetEpoch = settledNowSec + backoffSec;
      } else if (rateLimitOrderState.primaryLimited && (sessionRateLimit.resetEpoch === null || sessionRateLimit.resetEpoch <= settledNowSec)) {
        rateLimitOrderState.unknownPrimaryTargetEpoch = settledNowSec + backoffSec;
      }
      scheduleRateLimitRecovery(settledNowMs);
      notifyRateLimitListeners({ recovered: false, error: res.error });
      return { ok: false, recovered: false, error: res.error };
    } finally {
      if (recoveryState.inFlightPromise === probePromise) {
        recoveryState.inFlightPromise = null;
        recoveryState.inFlightGeneration = null;
      }
    }
  })();

  recoveryState.inFlightPromise = probePromise;
  recoveryState.inFlightGeneration = probeAuthGen;
  return probePromise;
}

function applyCoreQuotaUpdate({
  remaining = null,
  limit = null,
  rawReset = null,
  serverDateMs = null,
  retryAfter = null,
  isSecondary = false,
  isPrimaryLimitResponse = false,
  isSuccessResponse = false,
  fromRecoveryProbe = false,
  skipRecoverySchedule = false,
  resource = null,
  authGeneration = authState.generation,
  nowMs = Date.now(),
} = {}) {
  if (authGeneration !== authState.generation) {
    return { updated: false, reason: 'stale-auth-generation' };
  }

  const normalizedResource = typeof resource === 'string' ? resource.trim().toLowerCase() : '';
  const isCoreBucket = !normalizedResource || normalizedResource === 'core';
  if (!isCoreBucket && !isSecondary && !isPrimaryLimitResponse) {
    return { updated: false, reason: 'non-core-resource' };
  }
  const localNowSec = Math.floor(nowMs / 1000);

  if (serverDateMs !== null && rateLimitOrderState.lastServerDateMs !== null && serverDateMs < rateLimitOrderState.lastServerDateMs) {
    return { updated: false, reason: 'stale-server-date' };
  }

  const isStrictlyNewerDate =
    serverDateMs !== null && rateLimitOrderState.lastServerDateMs !== null && serverDateMs > rateLimitOrderState.lastServerDateMs;

  let acceptPrimary = isCoreBucket;
  if (acceptPrimary && !isStrictlyNewerDate) {
    if (rawReset !== null && rateLimitOrderState.lastPrimaryResetRaw !== null) {
      if (rawReset < rateLimitOrderState.lastPrimaryResetRaw) {
        acceptPrimary = false;
      } else if (
        !fromRecoveryProbe &&
        rawReset === rateLimitOrderState.lastPrimaryResetRaw &&
        remaining !== null &&
        sessionRateLimit.remaining !== null &&
        remaining > sessionRateLimit.remaining
      ) {
        acceptPrimary = false;
      }
    } else if (
      !fromRecoveryProbe &&
      (rawReset === null || rateLimitOrderState.lastPrimaryResetRaw === null) &&
      remaining !== null &&
      sessionRateLimit.remaining !== null &&
      remaining > sessionRateLimit.remaining
    ) {
      acceptPrimary = false;
    }
  }

  if (serverDateMs !== null && (rateLimitOrderState.lastServerDateMs === null || serverDateMs >= rateLimitOrderState.lastServerDateMs)) {
    rateLimitOrderState.lastServerDateMs = serverDateMs;
    sessionRateLimit.clockOffsetSeconds = Math.floor(serverDateMs / 1000) - localNowSec;
  }

  const wasLimited = sessionRateLimit.isLimited;
  let updated = false;

  if (acceptPrimary) {
    if (remaining !== null) {
      sessionRateLimit.remaining = remaining;
      rateLimitOrderState.primaryLimited = remaining === 0;
      if (remaining > 0) {
        rateLimitOrderState.unknownPrimaryTargetEpoch = null;
      } else if (rawReset === null && sessionRateLimit.resetEpoch === null) {
        rateLimitOrderState.unknownPrimaryTargetEpoch =
          rateLimitOrderState.unknownPrimaryTargetEpoch ?? (localNowSec + UNKNOWN_COOLDOWN_FALLBACK_SEC);
      }
      updated = true;
    }
    if (limit !== null) {
      sessionRateLimit.limit = limit;
      updated = true;
    }
    if (rawReset !== null) {
      const localReset = normalizeServerResetEpoch(rawReset, serverDateMs, nowMs);
      if (localReset !== null) {
        sessionRateLimit.resetEpoch = localReset;
        rateLimitOrderState.lastPrimaryResetRaw = rawReset;
        updated = true;
      }
    }
  }

  if (isSecondary) {
    rateLimitOrderState.secondaryLimited = true;
    if (serverDateMs !== null && (rateLimitOrderState.secondaryServerDateMs === null || serverDateMs > rateLimitOrderState.secondaryServerDateMs)) {
      rateLimitOrderState.secondaryServerDateMs = serverDateMs;
    }
    if (retryAfter !== null) {
      const prevSecondaryReset = sessionRateLimit.secondaryResetEpoch;
      const shouldReplace = isStrictlyNewerDate || prevSecondaryReset === null || retryAfter.resetEpoch >= prevSecondaryReset;
      if (shouldReplace) {
        sessionRateLimit.retryAfterSeconds = retryAfter.seconds;
        sessionRateLimit.secondaryResetEpoch = retryAfter.resetEpoch;
        rateLimitOrderState.unknownSecondaryTargetEpoch = null;
      }
    } else if (sessionRateLimit.secondaryResetEpoch === null) {
      rateLimitOrderState.unknownSecondaryTargetEpoch =
        rateLimitOrderState.unknownSecondaryTargetEpoch ?? (localNowSec + UNKNOWN_COOLDOWN_FALLBACK_SEC);
    }
    updated = true;
  } else if (isPrimaryLimitResponse) {
    if (acceptPrimary || sessionRateLimit.remaining === 0) {
      rateLimitOrderState.primaryLimited = true;
      if (retryAfter !== null) {
        sessionRateLimit.retryAfterSeconds = retryAfter.seconds;
        sessionRateLimit.secondaryResetEpoch = retryAfter.resetEpoch;
        rateLimitOrderState.unknownPrimaryTargetEpoch = null;
      } else {
        sessionRateLimit.retryAfterSeconds = null;
        sessionRateLimit.secondaryResetEpoch = null;
        if (sessionRateLimit.resetEpoch === null) {
          rateLimitOrderState.unknownPrimaryTargetEpoch =
            rateLimitOrderState.unknownPrimaryTargetEpoch ?? (localNowSec + UNKNOWN_COOLDOWN_FALLBACK_SEC);
        }
      }
      updated = true;
    }
  } else if (acceptPrimary && isSuccessResponse && (rateLimitOrderState.secondaryLimited || sessionRateLimit.limitType === 'secondary')) {
    const newerThanSecondary =
      serverDateMs !== null &&
      rateLimitOrderState.secondaryServerDateMs !== null &&
      serverDateMs > rateLimitOrderState.secondaryServerDateMs;
    const cooldownElapsed =
      sessionRateLimit.secondaryResetEpoch !== null && localNowSec >= sessionRateLimit.secondaryResetEpoch;

    if (fromRecoveryProbe || newerThanSecondary || cooldownElapsed) {
      rateLimitOrderState.secondaryLimited = false;
      rateLimitOrderState.secondaryServerDateMs = null;
      rateLimitOrderState.unknownSecondaryTargetEpoch = null;
      sessionRateLimit.retryAfterSeconds = null;
      sessionRateLimit.secondaryResetEpoch = null;
      updated = true;
    }
  }

  const stillSecondary = rateLimitOrderState.secondaryLimited;
  const stillPrimary = rateLimitOrderState.primaryLimited || sessionRateLimit.remaining === 0;
  sessionRateLimit.isLimited = stillSecondary || stillPrimary;
  sessionRateLimit.limitType = stillSecondary ? 'secondary' : stillPrimary ? 'primary' : null;

  if (!sessionRateLimit.isLimited) {
    cancelScheduledRateLimitRecovery({ invalidateInFlight: false });
    recoveryState.consecutiveFailures = 0;
    if (wasLimited) {
      notifyRateLimitListeners({ recovered: true });
    } else if (updated) {
      notifyRateLimitListeners({ recovered: false, updated: true });
    }
  } else {
    if (!skipRecoverySchedule) {
      scheduleRateLimitRecovery(nowMs);
    }
    if (updated) {
      notifyRateLimitListeners({ recovered: false, updated: true });
    }
  }

  return { updated };
}

/**
 * Inspect response headers and update session rate limit state while guarding against
 * out-of-order responses, secondary rate limits, Retry-After cooldowns, and clock skew.
 * @param {Headers} headers
 * @param {{ authGeneration?: number, status?: number | null, apiMessage?: string, nowMs?: number, fromRecoveryProbe?: boolean, skipRecoverySchedule?: boolean }} [meta]
 * @returns {{ updated: boolean, reason?: string }}
 */
export function recordRateLimitHeaders(headers, meta = {}) {
  if (!headers) return { updated: false, reason: 'missing-headers' };
  const {
    authGeneration,
    status = null,
    apiMessage = '',
    nowMs = Date.now(),
    fromRecoveryProbe = false,
    skipRecoverySchedule = false,
  } = meta || {};
  if (authGeneration !== undefined && authGeneration !== authState.generation) {
    return { updated: false, reason: 'stale-auth-generation' };
  }

  const serverDateMs = parseHttpDateMs(headers.get('date'));
  const remaining = parseStrictNonNegInt(headers.get('x-ratelimit-remaining'));
  const limit = parseStrictPositiveInt(headers.get('x-ratelimit-limit'));
  const rawReset = parseStrictPositiveInt(headers.get('x-ratelimit-reset'));
  const retryAfter = parseRetryAfterHeader(headers.get('retry-after'), serverDateMs, nowMs);
  const resource = headers.get('x-ratelimit-resource');

  let isSecondary = false;
  let isPrimaryLimitResponse = false;
  if (status === 403 || status === 429) {
    const classified = classifyRateLimitDetails(status, headers, apiMessage, nowMs);
    isSecondary = classified.isSecondary;
    isPrimaryLimitResponse = classified.isRateLimit && !classified.isSecondary;
  } else if (status === null && retryAfter !== null) {
    isSecondary = remaining !== 0;
    isPrimaryLimitResponse = remaining === 0;
  }

  const isSuccessResponse = status !== null && status >= 200 && status < 400;

  return applyCoreQuotaUpdate({
    remaining,
    limit,
    rawReset,
    serverDateMs,
    retryAfter,
    isSecondary,
    isPrimaryLimitResponse,
    isSuccessResponse,
    fromRecoveryProbe,
    skipRecoverySchedule,
    resource,
    authGeneration: authGeneration ?? authState.generation,
    nowMs,
  });
}

/**
 * Normalizes an HTTP response or fetch error into a standardized ApiError.
 * @param {Response | Error | unknown} errorOrResponse
 * @param {string} [contextMessage]
 * @param {{ apiMessage?: string, hasToken?: boolean, nowMs?: number }} [extra]
 * @returns {ApiError}
 */
export function normalizeApiError(errorOrResponse, contextMessage = '', extra = {}) {
  const apiMessage = typeof extra?.apiMessage === 'string' ? extra.apiMessage : '';
  const hasToken = Boolean(extra?.hasToken);
  const nowMs = typeof extra?.nowMs === 'number' ? extra.nowMs : Date.now();

  if (errorOrResponse instanceof Response) {
    const status = errorOrResponse.status;
    const rl = classifyRateLimitDetails(status, errorOrResponse.headers, apiMessage, nowMs);
    const {
      validRemaining,
      localPrimaryReset,
      retryAfter,
      isForbiddenNonRateLimit,
      isSecondary,
      limitType,
    } = rl;

    const effectiveReset = isSecondary
      ? (retryAfter?.resetEpoch ?? null)
      : (retryAfter?.resetEpoch ?? localPrimaryReset);
    const formattedReset = effectiveReset ? formatResetTime(effectiveReset) : null;

    if (status === 401) {
      return {
        kind: 'forbidden',
        status,
        message: hasToken
          ? 'GitHub rejected the current Personal Access Token (HTTP 401). Clear or replace it in the quota dialog.'
          : 'GitHub requires authentication for this endpoint (HTTP 401). Provide an optional PAT or try a public repository.',
        rateLimitReset: effectiveReset,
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
          rateLimitReset: effectiveReset,
          rateLimitRemaining: validRemaining,
          resetTimeFormatted: formattedReset,
        };
      }
      return {
        kind: 'not-found',
        status,
        message: 'We couldn’t access this repository. Check the URL and make sure it is public.',
        rateLimitReset: effectiveReset,
        rateLimitRemaining: validRemaining,
        resetTimeFormatted: formattedReset,
      };
    }

    if (isForbiddenNonRateLimit) {
      return {
        kind: 'forbidden',
        status,
        message: 'Access forbidden by GitHub API (HTTP 403). Check repository permissions or token scopes.',
        rateLimitReset: effectiveReset,
        rateLimitRemaining: validRemaining,
        resetTimeFormatted: formattedReset,
      };
    }

    if (status === 403 || status === 429) {
      let message;
      if (isSecondary) {
        message = retryAfter
          ? `GitHub triggered a temporary secondary rate limit (burst protection). Retry after ${retryAfter.seconds}s${formattedReset ? ` (around ${formattedReset})` : ''}.`
          : 'GitHub triggered a temporary secondary rate limit (burst protection). Wait a moment before retrying.';
      } else {
        message = formattedReset
          ? `GitHub is limiting requests from this network right now. Primary quota resets around ${formattedReset}.`
          : 'GitHub is limiting requests from this network right now. Wait for the primary quota to reset, or try again later.';
      }

      return {
        kind: 'rate-limit',
        status,
        limitType,
        retryAfterSeconds: retryAfter?.seconds ?? null,
        message,
        rateLimitReset: effectiveReset,
        rateLimitRemaining: isSecondary ? validRemaining : (validRemaining ?? 0),
        rateLimitLimit: rl.validLimit ?? (hasToken ? 5000 : 60),
        primaryResetEpoch: localPrimaryReset,
        primaryResetFormatted: localPrimaryReset ? formatResetTime(localPrimaryReset) : null,
        secondaryResetEpoch: isSecondary ? (retryAfter?.resetEpoch ?? null) : null,
        hasCustomToken: hasToken,
        resetTimeFormatted: formattedReset,
      };
    }

    if (status === 422) {
      return {
        kind: 'invalid-response',
        status,
        message: apiMessage || 'GitHub could not process this repository request (HTTP 422). Check the repository reference.',
        rateLimitReset: effectiveReset,
        rateLimitRemaining: validRemaining,
        resetTimeFormatted: formattedReset,
      };
    }

    if (status >= 500) {
      return {
        kind: 'server',
        status,
        message: `GitHub returned a temporary server error (HTTP ${status}). Wait a moment and retry.`,
        rateLimitReset: effectiveReset,
        rateLimitRemaining: validRemaining,
        resetTimeFormatted: formattedReset,
      };
    }

    return {
      kind: 'unknown',
      status,
      message: contextMessage || apiMessage || `GitHub API returned HTTP ${status}. Please try again later.`,
      rateLimitReset: effectiveReset,
      rateLimitRemaining: validRemaining,
      resetTimeFormatted: formattedReset,
    };
  }

  if (
    errorOrResponse instanceof Error ||
    (typeof DOMException !== 'undefined' && errorOrResponse instanceof DOMException) ||
    errorOrResponse?.name === 'AbortError'
  ) {
    if (errorOrResponse.name === 'AbortError') {
      if (extra?.isTimeout) {
        return {
          kind: 'network',
          status: 0,
          isTimeout: true,
          message: 'GitHub API request timed out. Check your connection and retry.',
          rateLimitReset: null,
          rateLimitRemaining: null,
          resetTimeFormatted: null,
        };
      }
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

    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    return {
      kind: 'network',
      status: 0,
      isOffline,
      message: isOffline
        ? 'You appear to be offline. Reconnect to reach GitHub API, or inspect preserved cached / offline demo data.'
        : 'Couldn’t reach GitHub. Check your internet connection and retry.',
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
      return {
        data: parsed.data,
        etag: parsed.etag || null,
        fresh,
        timestamp: typeof parsed.timestamp === 'number' ? parsed.timestamp : null,
      };
    }
  } catch {
    // LocalStorage quota or parse error
  }
  return null;
}

function isPersistEligible(pathname, data) {
  if (data === undefined || data === null) return false;
  if (typeof data === 'object' && data.private === true) return false;
  if (pathname === '/rate_limit' || /\/issues(?:$|\/)/.test(pathname)) return false;
  if (/\/git\/trees\//.test(pathname)) {
    if (data?.truncated === true) return false;
    if (Array.isArray(data?.tree) && data.tree.length > PERSISTENT_TREE_MAX_ENTRIES) return false;
  }
  return true;
}

/**
 * Save unauthenticated public JSON item to persistent localStorage cache with bounded eviction.
 * @param {string} key
 * @param {any} data
 * @param {string | null} [etag]
 * @param {string} [pathname]
 */
function saveToPersistentCache(key, data, etag = null, pathname = '') {
  try {
    if (!isPersistEligible(pathname, data)) return;
    if (typeof window !== 'undefined' && window.localStorage) {
      const serialized = JSON.stringify({ data, timestamp: Date.now(), etag: etag || null });
      if (serialized.length > PERSISTENT_CACHE_MAX_BYTES) return;
      if (/\/git\/trees\//.test(pathname) && serialized.length > PERSISTENT_TREE_MAX_BYTES) return;

      const storage = window.localStorage;
      const now = Date.now();
      const cacheEntries = [];

      const keysToCheck = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k) keysToCheck.push(k);
      }

      for (const k of keysToCheck) {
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

function acquireRequestSlot(signal, authGeneration) {
  if (signal?.aborted || authGeneration !== authState.generation) {
    return Promise.resolve(false);
  }
  if (activeNetworkRequests < MAX_CONCURRENT_REQUESTS) {
    activeNetworkRequests += 1;
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let settled = false;
    const queueEntry = {
      onAbort: null,
      grant: null,
    };
    const cleanup = (granted) => {
      if (settled) return;
      settled = true;
      if (queueEntry.onAbort && signal) {
        signal.removeEventListener('abort', queueEntry.onAbort);
      }
      const idx = pendingRequestQueue.indexOf(queueEntry);
      if (idx !== -1) pendingRequestQueue.splice(idx, 1);
      resolve(granted);
    };
    queueEntry.onAbort = () => cleanup(false);
    queueEntry.grant = () => {
      if (settled) return false;
      settled = true;
      if (queueEntry.onAbort && signal) {
        signal.removeEventListener('abort', queueEntry.onAbort);
      }
      if (signal?.aborted || authGeneration !== authState.generation) {
        resolve(false);
        return false;
      }
      activeNetworkRequests += 1;
      resolve(true);
      return true;
    };
    if (signal) {
      signal.addEventListener('abort', queueEntry.onAbort, { once: true });
    }
    pendingRequestQueue.push(queueEntry);
  });
}

function releaseRequestSlot() {
  activeNetworkRequests = Math.max(0, activeNetworkRequests - 1);
  while (activeNetworkRequests < MAX_CONCURRENT_REQUESTS && pendingRequestQueue.length > 0) {
    const next = pendingRequestQueue.shift();
    if (next.grant()) {
      break;
    }
  }
}

function createAbortResult() {
  return {
    ok: false,
    error: normalizeApiError(new DOMException('The user aborted a request.', 'AbortError')),
  };
}

function awaitInFlightEntry(inFlightKey, entry, externalSignal) {
  if (externalSignal?.aborted) {
    return Promise.resolve(createAbortResult());
  }

  const waiter = { aborted: false };
  entry.waiters.add(waiter);

  if (!externalSignal) {
    return entry.promise.finally(() => {
      entry.waiters.delete(waiter);
    });
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      entry.waiters.delete(waiter);
      externalSignal.removeEventListener('abort', onExternalAbort);
      resolve(result);
    };
    const onExternalAbort = () => {
      waiter.aborted = true;
      entry.waiters.delete(waiter);
      if (entry.waiters.size === 0 && !entry.settled) {
        if (inFlightRequests.get(inFlightKey) === entry) {
          inFlightRequests.delete(inFlightKey);
        }
        entry.controller.abort();
      }
      finish(createAbortResult());
    };

    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    entry.promise.then(finish, (err) => finish({ ok: false, error: normalizeApiError(err) }));
  });
}

/**
 * Low-level GitHub fetcher with token-isolated LRU caching, ETag revalidation, shared AbortSignal-safe
 * deduplication, concurrency limiting, timeout, and rate-limit tracking.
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
    fromRecoveryProbe = false,
    timeoutMs: customTimeoutMs,
    signal: externalSignal,
    headers: customHeaders,
    ...fetchInit
  } = options;

  const url = urlObj.toString();
  const pathname = urlObj.pathname;
  const method = String(fetchInit.method || 'GET').toUpperCase();
  const token = getEphemeralToken();
  const requestAuthGen = authState.generation;
  const authScope = token ? authState.authScope : 'anon';
  const cacheKey = `${authScope}:${url}:${asRawText ? 'text' : 'json'}`;
  const canShareInFlight = !bypassCache && method === 'GET' && !fetchInit.body;
  const inFlightKey = `${authScope}:g${requestAuthGen}:${url}:${asRawText ? 'text' : 'json'}`;
  const persistentKey = `${url}:${asRawText ? 'text' : 'json'}`;

  let staleEntry = null;

  // 1. Check token-scoped LRU in-memory cache and (for eligible anonymous public calls only) localStorage
  if (!bypassCache && method === 'GET') {
    if (responseCache.has(cacheKey)) {
      const cached = responseCache.get(cacheKey);
      if (Date.now() - (cached.timestamp || 0) < CACHE_TTL_MS) {
        // Promote entry to MRU tail
        responseCache.delete(cacheKey);
        responseCache.set(cacheKey, cached);
        return { ok: true, data: cached.data, headers: cached.headers, isCacheHit: true, cacheSource: 'memory-lru', fetchedAt: cached.timestamp || null };
      }
      if (cached.etag) {
        staleEntry = { data: cached.data, etag: cached.etag, timestamp: cached.timestamp || null };
      } else {
        responseCache.delete(cacheKey);
      }
    }
    if (!token && isPersistEligible(pathname, {})) {
      const persisted = getFromPersistentCache(persistentKey);
      if (persisted !== null) {
        if (persisted.fresh) {
          setMemoryCache(cacheKey, {
            data: persisted.data,
            headers: new Headers(),
            etag: persisted.etag,
            scope: authScope,
            timestamp: persisted.timestamp || Date.now(),
          });
          return { ok: true, data: persisted.data, isCacheHit: true, cacheSource: 'localStorage', fetchedAt: persisted.timestamp || null };
        }
        if (persisted.etag) {
          staleEntry = { data: persisted.data, etag: persisted.etag, timestamp: persisted.timestamp || null };
        }
      }
    }
  }

  if (externalSignal?.aborted) {
    return createAbortResult();
  }

  // 2. Deduplicate equivalent concurrent GET requests in this auth generation, including callers with independent AbortSignals
  if (canShareInFlight && inFlightRequests.has(inFlightKey)) {
    return awaitInFlightEntry(inFlightKey, inFlightRequests.get(inFlightKey), externalSignal);
  }

  const timeoutMs = typeof customTimeoutMs === 'number' ? customTimeoutMs : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const entry = {
    controller,
    authGeneration: requestAuthGen,
    waiters: new Set(),
    settled: false,
    promise: null,
  };

  entry.promise = (async () => {
    const activeHandle = {
      controller,
      authGeneration: requestAuthGen,
      authenticated: Boolean(token),
    };
    activeAuthRequests.add(activeHandle);

    const bypassQueue = pathname === '/rate_limit';
    let slotAcquired = false;
    let timeoutId = null;
    let timedOut = false;

    const buildSupersededResult = () => ({
      ok: false,
      error: normalizeApiError(new DOMException('Request superseded by authentication change.', 'AbortError')),
    });

    const buildStaleFallback = (error) => {
      if (
        !staleEntry ||
        (staleEntry.data && typeof staleEntry.data === 'object' && staleEntry.data.private === true) ||
        /\/issues(?:$|\/)/.test(pathname) ||
        !['rate-limit', 'network', 'server'].includes(error?.kind)
      ) {
        return {};
      }
      return { staleFallback: { data: staleEntry.data, timestamp: staleEntry.timestamp || null } };
    };

    try {
      if (!bypassQueue) {
        if (activeNetworkRequests < MAX_CONCURRENT_REQUESTS) {
          activeNetworkRequests += 1;
          slotAcquired = true;
        } else {
          slotAcquired = await acquireRequestSlot(controller.signal, requestAuthGen);
          if (!slotAcquired) {
            if (requestAuthGen !== authState.generation) {
              return buildSupersededResult();
            }
            return createAbortResult();
          }
        }
      }

      if (requestAuthGen !== authState.generation) {
        return buildSupersededResult();
      }

      timeoutId = timeoutMs > 0 ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs) : null;

      const headers = new Headers(customHeaders || {});
      headers.set('Accept', asRawText ? 'application/vnd.github.raw' : 'application/vnd.github+json');
      headers.set('X-GitHub-Api-Version', API_VERSION);

      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      if (!bypassCache && staleEntry?.etag) {
        headers.set('If-None-Match', staleEntry.etag);
      }

      const fetchCall = fetch(url, {
        ...fetchInit,
        signal: controller.signal,
        headers,
      });

      const response = await new Promise((resolve, reject) => {
        if (controller.signal.aborted) {
          reject(new DOMException('The user aborted a request.', 'AbortError'));
          return;
        }
        const onAbort = () => reject(new DOMException('The user aborted a request.', 'AbortError'));
        controller.signal.addEventListener('abort', onAbort, { once: true });
        Promise.resolve(fetchCall).then(
          (res) => {
            controller.signal.removeEventListener('abort', onAbort);
            resolve(res);
          },
          (err) => {
            controller.signal.removeEventListener('abort', onAbort);
            reject(err);
          }
        );
      });

      // Discard stale responses from superseded auth generations before any state/cache mutation
      if (requestAuthGen !== authState.generation) {
        return buildSupersededResult();
      }

      const responseNowMs = Date.now();
      recordRateLimitHeaders(response.headers, {
        authGeneration: requestAuthGen,
        status: response.status,
        nowMs: responseNowMs,
        fromRecoveryProbe,
        skipRecoverySchedule: fromRecoveryProbe,
      });

      // Conditional 304 Not Modified preserves rate-limit quota and refreshes local cache TTL
      if (response.status === 304 && staleEntry) {
        const refreshedEtag = response.headers.get('etag') || staleEntry.etag;
        if (token) {
          authState.tokenError = false;
          sessionRateLimit.tokenError = false;
        }
        setMemoryCache(cacheKey, {
          data: staleEntry.data,
          headers: response.headers,
          etag: refreshedEtag,
          scope: authScope,
          timestamp: responseNowMs,
        });
        if (!token && !asRawText) {
          saveToPersistentCache(persistentKey, staleEntry.data, refreshedEtag, pathname);
        }
        return { ok: true, data: staleEntry.data, headers: response.headers, isCacheHit: true, revalidated: true, cacheSource: 'etag-revalidated', fetchedAt: responseNowMs };
      }

      if (!response.ok) {
        if (response.status === 401 && token) {
          authState.tokenError = true;
          sessionRateLimit.tokenError = true;
          cancelScheduledRateLimitRecovery({ invalidateInFlight: false });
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
        if (requestAuthGen !== authState.generation) {
          return buildSupersededResult();
        }
        if ((response.status === 403 || response.status === 429) && apiMessage) {
          recordRateLimitHeaders(response.headers, {
            authGeneration: requestAuthGen,
            status: response.status,
            apiMessage,
            nowMs: responseNowMs,
            fromRecoveryProbe,
            skipRecoverySchedule: fromRecoveryProbe,
          });
        }
        const error = normalizeApiError(response, '', { apiMessage, hasToken: Boolean(token), nowMs: responseNowMs });
        return { ok: false, error, ...buildStaleFallback(error) };
      }

      if (token) {
        authState.tokenError = false;
        sessionRateLimit.tokenError = false;
      }

      const data = asRawText ? await response.text() : await response.json();
      if (requestAuthGen !== authState.generation) {
        return buildSupersededResult();
      }

      const etag = response.headers.get('etag') || null;
      const isPrivateRepoPayload = Boolean(data && typeof data === 'object' && data.private === true);

      // Never cache private repository metadata/content persistently or across token rotations
      if (!isPrivateRepoPayload && method === 'GET') {
        setMemoryCache(cacheKey, { data, headers: response.headers, etag, scope: authScope, timestamp: responseNowMs });
        if (!asRawText && !token) {
          saveToPersistentCache(persistentKey, data, etag, pathname);
        }
      }

      return { ok: true, data, headers: response.headers, isCacheHit: false, cacheSource: 'network', fetchedAt: responseNowMs };
    } catch (err) {
      if (requestAuthGen !== authState.generation) {
        return buildSupersededResult();
      }
      const error = normalizeApiError(err, '', { isTimeout: timedOut && !externalSignal?.aborted });
      return { ok: false, error, ...buildStaleFallback(error) };
    } finally {
      entry.settled = true;
      activeAuthRequests.delete(activeHandle);
      if (timeoutId) clearTimeout(timeoutId);
      if (slotAcquired) releaseRequestSlot();
      if (canShareInFlight && inFlightRequests.get(inFlightKey) === entry) {
        inFlightRequests.delete(inFlightKey);
      }
    }
  })();

  if (canShareInFlight) {
    inFlightRequests.set(inFlightKey, entry);
  }
  return awaitInFlightEntry(inFlightKey, entry, externalSignal);
}

/**
 * Validate a candidate PAT against GitHub /rate_limit without mutating active token,
 * sessionStorage, sessionRateLimit, or caches.
 * @param {string} candidateToken
 * @param {{ signal?: AbortSignal, timeoutMs?: number }} [options]
 * @returns {Promise<{ ok: true, status: number, remaining: number, limit: number, resetEpoch: number } | { ok: false, reason: 'empty' | 'invalid-format' | 'unauthorized' | 'http-error' | 'aborted' | 'network' | 'invalid-response', status: number, message: string }>}
 */
export async function probeTokenCandidate(candidateToken, { signal: externalSignal, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const check = validateEphemeralToken(candidateToken);
  if (!check.ok) {
    return { ok: false, reason: check.reason, status: 0, message: check.message };
  }
  if (externalSignal?.aborted) {
    return { ok: false, reason: 'aborted', status: 0, message: 'Token validation cancelled.' };
  }

  const controller = new AbortController();
  const timeoutId = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const isAborted = () => controller.signal.aborted || Boolean(externalSignal?.aborted);

  try {
    const response = await fetch(`${BASE_URL}/rate_limit`, {
      signal: controller.signal,
      headers: new Headers({
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': API_VERSION,
        Authorization: `Bearer ${check.token}`,
      }),
    });

    if (isAborted()) {
      return { ok: false, reason: 'aborted', status: 0, message: 'Token validation cancelled.' };
    }

    if (response.status === 401) {
      return {
        ok: false,
        reason: 'unauthorized',
        status: 401,
        message: 'GitHub rejected this Personal Access Token (HTTP 401).',
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        reason: 'http-error',
        status: response.status,
        message: `Quota verification failed (HTTP ${response.status}).`,
      };
    }

    const data = await response.json();
    if (isAborted()) {
      return { ok: false, reason: 'aborted', status: 0, message: 'Token validation cancelled.' };
    }

    const core = data?.resources?.core;
    if (!core || !Number.isFinite(core.remaining) || !Number.isFinite(core.limit)) {
      return {
        ok: false,
        reason: 'invalid-response',
        status: response.status,
        message: 'GitHub returned an unexpected /rate_limit response.',
      };
    }

    const nowMs = Date.now();
    const serverDateMs = parseHttpDateMs(response.headers?.get?.('date'));
    const rawReset = parseStrictPositiveInt(core.reset);
    const localReset = normalizeServerResetEpoch(rawReset, serverDateMs, nowMs);

    return {
      ok: true,
      status: response.status,
      remaining: core.remaining,
      limit: core.limit,
      resetEpoch: localReset,
      rawReset,
      serverDateMs,
    };
  } catch (err) {
    if (err?.name === 'AbortError' || isAborted()) {
      return { ok: false, reason: 'aborted', status: 0, message: 'Token validation cancelled.' };
    }
    return {
      ok: false,
      reason: 'network',
      status: 0,
      message: 'Network error while verifying token with GitHub.',
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Validate a candidate PAT with GitHub and persist/activate it only if verification succeeds.
 * Never leaves an HTTP 401-rejected PAT active in sessionStorage; preserves any previously active
 * valid token if replacement validation fails.
 * @param {string} rawToken
 * @param {{ signal?: AbortSignal, onBeforeActivate?: () => void }} [options]
 */
export async function activateValidatedToken(rawToken, { signal, onBeforeActivate } = {}) {
  const check = validateEphemeralToken(rawToken);
  if (!check.ok) {
    return { ok: false, reason: check.reason, status: 0, preservedPrevious: false, message: check.message };
  }

  // Sync current storage state before claiming sequence / probing
  const prevToken = getEphemeralToken();
  if (authState.storageError) {
    return {
      ok: false,
      reason: 'storage-unavailable',
      status: 0,
      preservedPrevious: false,
      message: 'Browser sessionStorage is unavailable or blocked. Token could not be saved.',
    };
  }

  const hadValidPrevious = Boolean(prevToken) && !authState.tokenError;
  if (signal?.aborted) {
    return {
      ok: false,
      reason: 'aborted',
      status: 0,
      preservedPrevious: hadValidPrevious,
      message: 'Token validation cancelled.',
    };
  }

  const myCandidateSeq = ++candidateValidationSeq;
  const startGen = authState.generation;

  const isSuperseded = () =>
    Boolean(signal?.aborted) || myCandidateSeq !== candidateValidationSeq || authState.generation !== startGen;

  const probe = await probeTokenCandidate(check.token, { signal });
  if (isSuperseded()) {
    return {
      ok: false,
      reason: 'aborted',
      status: 0,
      preservedPrevious: authState.hasToken && !authState.tokenError,
      message: 'Token validation superseded or cancelled.',
    };
  }
  if (!probe.ok) {
    if (probe.reason === 'aborted') {
      return { ok: false, reason: 'aborted', status: 0, preservedPrevious: hadValidPrevious, message: probe.message };
    }
    if (probe.status === 401 && prevToken && authState.tokenError) {
      // Previous token was already rejected with 401; do not keep a known-bad PAT in sessionStorage
      clearEphemeralToken();
      return {
        ok: false,
        reason: 'unauthorized',
        status: 401,
        preservedPrevious: false,
        message: '[ERR_401] GitHub rejected this token. Any previously invalid session token was cleared.',
      };
    }
    if (probe.status === 401) {
      return {
        ok: false,
        reason: 'unauthorized',
        status: 401,
        preservedPrevious: hadValidPrevious,
        message: hadValidPrevious
          ? '[ERR_401] GitHub rejected the new token. Your previous active token was preserved.'
          : '[ERR_401] GitHub rejected this token. Check or clear it.',
      };
    }
    return {
      ok: false,
      reason: probe.reason,
      status: probe.status,
      preservedPrevious: hadValidPrevious,
      message: hadValidPrevious
        ? `[WARN] Could not verify replacement token (${probe.status ? `HTTP ${probe.status}` : 'network error'}). Your previous active token was preserved.`
        : `[WARN] Could not verify token (${probe.status ? `HTTP ${probe.status}` : 'network error'}). Token was not activated.`,
    };
  }

  onBeforeActivate?.();
  if (isSuperseded()) {
    return {
      ok: false,
      reason: 'aborted',
      status: 0,
      preservedPrevious: authState.hasToken && !authState.tokenError,
      message: 'Token validation superseded or cancelled.',
    };
  }

  const saved = setEphemeralTokenInternal(check.token, { invalidateCandidates: true });
  if (!saved.ok) {
    return {
      ok: false,
      reason: saved.reason,
      status: 0,
      preservedPrevious: hadValidPrevious,
      message: saved.message,
    };
  }

  applyCoreQuotaUpdate({
    remaining: probe.remaining,
    limit: probe.limit,
    rawReset: probe.rawReset ?? null,
    serverDateMs: probe.serverDateMs ?? null,
    isSuccessResponse: true,
    fromRecoveryProbe: true,
    authGeneration: saved.generation,
  });
  if (sessionRateLimit.resetEpoch === null && probe.resetEpoch !== null) {
    sessionRateLimit.resetEpoch = probe.resetEpoch;
  }
  sessionRateLimit.hasCustomToken = true;
  sessionRateLimit.tokenError = false;
  authState.tokenError = false;

  return {
    ok: true,
    status: probe.status,
    changed: saved.changed,
    generation: saved.generation,
    remaining: probe.remaining,
    limit: probe.limit,
    resetEpoch: sessionRateLimit.resetEpoch,
  };
}

/**
 * Proactively inspects the rate limit quota from GitHub for the active session token (if any).
 * This endpoint (/rate_limit) does not consume or decrement your rate limit budget.
 * @returns {Promise<{ ok: boolean, status?: number, remaining?: number, limit?: number, resetEpoch?: number, aborted?: boolean }>}
 */
export async function probeInitialRateLimit() {
  const probeAuthGen = getAuthState().generation;
  try {
    const res = await githubFetch('/rate_limit', { bypassCache: true });
    if (probeAuthGen !== authState.generation) {
      return { ok: false, aborted: true, status: 0 };
    }
    if (res.ok && res.data && res.data.resources?.core) {
      const core = res.data.resources.core;
      const serverDateMs = parseHttpDateMs(res.headers?.get?.('date'));
      const rawReset = parseStrictPositiveInt(core.reset);
      applyCoreQuotaUpdate({
        remaining: parseStrictNonNegInt(core.remaining),
        limit: parseStrictPositiveInt(core.limit),
        rawReset,
        serverDateMs,
        isSuccessResponse: true,
        authGeneration: probeAuthGen,
      });
      sessionRateLimit.tokenError = false;
      authState.tokenError = false;
      return {
        ok: true,
        remaining: sessionRateLimit.remaining,
        limit: sessionRateLimit.limit,
        resetEpoch: sessionRateLimit.resetEpoch,
      };
    }
    return { ok: false, status: res.error?.status || 0 };
  } catch {
    return { ok: false, status: 0 };
  }
}
