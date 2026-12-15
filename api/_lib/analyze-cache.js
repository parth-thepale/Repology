/**
 * Commit-aware bounded L1 cache and in-flight coalescer for Repology Core repository analysis.
 * Completely separate from Hub's `hubCache` in `api/_lib/cache.js`.
 *
 * Cache identity: `repository_full_name + commit_sha` (scoped by analysis mode: `full` | `compare`).
 * Stores serialized normalized JSON to prevent mutation leaks and enforce exact byte bounds.
 * Note: Serverless memory caches are instance-local and ephemeral across Vercel PoPs/cold starts.
 */

export const COMMIT_SHA_REGEX = /^[0-9a-f]{40,64}$/i;
export const DEFAULT_ANALYSIS_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour (immutable commit snapshots)
export const DEFAULT_ANALYSIS_MAX_ENTRIES = 100;
export const DEFAULT_ANALYSIS_MAX_ENTRY_BYTES = 1024 * 1024; // 1 MB per cached repo snapshot
export const DEFAULT_ANALYSIS_MAX_TOTAL_BYTES = 24 * 1024 * 1024; // 24 MB total L1 budget

function byteLength(str) {
  if (typeof Buffer !== 'undefined' && typeof Buffer.byteLength === 'function') {
    return Buffer.byteLength(str, 'utf8');
  }
  return str.length * 2;
}

/**
 * Validates and normalizes a Git commit SHA (40-64 hex chars, lowercase).
 * Returns null if missing or invalid so callers never cache against bogus identities.
 * @param {unknown} rawSha
 * @returns {string | null}
 */
export function normalizeCommitSha(rawSha) {
  if (typeof rawSha !== 'string') return null;
  const trimmed = rawSha.trim();
  return COMMIT_SHA_REGEX.test(trimmed) ? trimmed.toLowerCase() : null;
}

/**
 * Builds canonical commit-aware cache key from `repository_full_name + commit_sha` and mode.
 * Returns null when identity is incomplete or malformed.
 * @param {string} fullName
 * @param {string} commitSha
 * @param {'full' | 'compare'} [mode='full']
 * @returns {string | null}
 */
export function buildAnalysisCacheKey(fullName, commitSha, mode = 'full') {
  if (typeof fullName !== 'string' || !fullName.trim()) return null;
  const normalizedName = fullName.trim().toLowerCase();
  if (!/^[^/\s]+\/[^/\s]+$/.test(normalizedName)) return null;
  const normalizedSha = normalizeCommitSha(commitSha);
  if (!normalizedSha) return null;
  const normalizedMode = mode === 'compare' ? 'compare' : 'full';
  return `repo-analysis:v1:${normalizedName}@${normalizedSha}:${normalizedMode}`;
}

/**
 * Creates a bounded, TTL-enforced, failure-safe commit-aware analysis cache with coalescing.
 */
export function createAnalysisCache({
  maxEntries = DEFAULT_ANALYSIS_MAX_ENTRIES,
  maxEntryBytes = DEFAULT_ANALYSIS_MAX_ENTRY_BYTES,
  maxTotalBytes = DEFAULT_ANALYSIS_MAX_TOTAL_BYTES,
  ttlMs = DEFAULT_ANALYSIS_CACHE_TTL_MS,
  nowFn = () => Date.now(),
} = {}) {
  const store = new Map();
  const inFlight = new Map();
  let totalBytes = 0;

  function removeEntry(key) {
    const existing = store.get(key);
    if (!existing) return;
    store.delete(key);
    totalBytes = Math.max(0, totalBytes - existing.bytes);
  }

  function evictExpired(now) {
    for (const [k, entry] of store.entries()) {
      if (!entry || now >= entry.expiresAt) {
        removeEntry(k);
      }
    }
  }

  /**
   * Reads a cached normalized analysis entry only when key, commit SHA, and TTL are valid.
   * Returns `{ hit: false, error: true }` safely on storage/parse failures without throwing.
   */
  function get(key, expectedCommitSha = null) {
    if (!key) return { hit: false, error: false };
    try {
      const entry = store.get(key);
      if (!entry) return { hit: false, error: false };

      const now = nowFn();
      if (now >= entry.expiresAt) {
        removeEntry(key);
        return { hit: false, error: false };
      }

      if (expectedCommitSha) {
        const expected = normalizeCommitSha(expectedCommitSha);
        if (!expected || entry.commitSha !== expected) {
          removeEntry(key);
          return { hit: false, error: false };
        }
      }

      const data = JSON.parse(entry.json);
      if (!data || typeof data !== 'object' || data.metadata?.private === true) {
        removeEntry(key);
        return { hit: false, error: false };
      }

      // Refresh LRU insertion order
      store.delete(key);
      store.set(key, entry);

      return {
        hit: true,
        error: false,
        data,
        meta: {
          key,
          repository: entry.fullName,
          commitSha: entry.commitSha,
          branch: entry.branch,
          mode: entry.mode,
          analyzedAt: entry.analyzedAt,
          storedAt: entry.storedAt,
          expiresAt: entry.expiresAt,
          ttlMs: entry.ttlMs,
        },
      };
    } catch {
      try {
        removeEntry(key);
      } catch {
        // Ignore secondary cleanup error
      }
      return { hit: false, error: true };
    }
  }

  /**
   * Stores normalized public repository analysis JSON with commit metadata and strict bounds.
   * Never caches private repos, missing commit SHAs, or oversized payloads.
   */
  function set(key, normalizedData, meta = {}) {
    if (!key || !normalizedData || typeof normalizedData !== 'object') return false;
    if (normalizedData.metadata?.private === true || normalizedData.private === true) return false;
    const commitSha = normalizeCommitSha(meta.commitSha || normalizedData.commitSha);
    if (!commitSha) return false;

    const effectiveTtlMs = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : DEFAULT_ANALYSIS_CACHE_TTL_MS;
    try {
      const json = JSON.stringify(normalizedData);
      const bytes = byteLength(json);
      if (bytes <= 0 || bytes > maxEntryBytes || bytes > maxTotalBytes) {
        return false;
      }

      const now = nowFn();
      evictExpired(now);
      if (store.has(key)) {
        removeEntry(key);
      }

      while (
        store.size > 0 &&
        (store.size >= maxEntries || totalBytes + bytes > maxTotalBytes)
      ) {
        const oldestKey = store.keys().next().value;
        if (oldestKey === undefined) break;
        removeEntry(oldestKey);
      }

      store.set(key, {
        json,
        bytes,
        fullName: String(meta.fullName || normalizedData.fullName || '').toLowerCase(),
        commitSha,
        branch: typeof meta.branch === 'string' ? meta.branch : normalizedData.defaultBranch || 'main',
        mode: meta.mode === 'compare' ? 'compare' : 'full',
        analyzedAt: typeof meta.analyzedAt === 'string' ? meta.analyzedAt : normalizedData.analyzedAt || new Date(now).toISOString(),
        storedAt: now,
        expiresAt: now + effectiveTtlMs,
        ttlMs: effectiveTtlMs,
      });
      totalBytes += bytes;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Deduplicates concurrent async operations keyed by identical request or commit identity.
   */
  async function coalesce(key, factory) {
    if (!key) return factory();
    if (inFlight.has(key)) {
      return inFlight.get(key);
    }
    const promise = Promise.resolve().then(factory);
    inFlight.set(key, promise);
    try {
      return await promise;
    } finally {
      if (inFlight.get(key) === promise) {
        inFlight.delete(key);
      }
    }
  }

  function clear() {
    store.clear();
    inFlight.clear();
    totalBytes = 0;
  }

  function size() {
    return store.size;
  }

  function byteSize() {
    return totalBytes;
  }

  return {
    get,
    set,
    coalesce,
    clear,
    size,
    byteSize,
  };
}

export const analysisCache = createAnalysisCache();
