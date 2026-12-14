/**
 * Standardized HTTP Response helpers for Vercel Node.js Functions (Web Standard Fetch API).
 * Ensures consistent JSON shapes, explicit CDN caching policies, no-store on errors,
 * and automatic secret/token redaction on error payloads.
 */

export const CACHE_HEADERS = Object.freeze({
  repos: {
    'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
    'Vercel-CDN-Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
  },
  issues: {
    'Cache-Control': 'public, max-age=30, s-maxage=120, stale-while-revalidate=300',
    'Vercel-CDN-Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300',
  },
  'stale-fallback': {
    'Cache-Control': 'private, no-store',
    'Vercel-CDN-Cache-Control': 'no-store',
  },
  'no-store': {
    'Cache-Control': 'private, no-store',
    'Vercel-CDN-Cache-Control': 'no-store',
  },
});

const TOKEN_REDACTION_PATTERNS = [
  /gh[pousr]_[a-zA-Z0-9_]+/g,
  /github_pat_[a-zA-Z0-9_]+/g,
  /Bearer\s+[A-Za-z0-9._-]+/gi,
];

/**
 * Removes any credential-like substrings from client-facing error messages.
 * @param {unknown} value
 * @returns {string}
 */
export function redactSensitiveText(value) {
  let text = typeof value === 'string' ? value : String(value || '');
  for (const pattern of TOKEN_REDACTION_PATTERNS) {
    text = text.replace(pattern, '[REDACTED]');
  }
  return text;
}

/**
 * Builds a canonical JSON success Response with strict content-type and cache headers.
 * @param {object} payload
 * @param {{ status?: number, cacheProfile?: keyof typeof CACHE_HEADERS, headers?: Record<string, string> }} [options]
 * @returns {Response}
 */
export function jsonSuccess(payload, { status = 200, cacheProfile = 'no-store', headers = {} } = {}) {
  const cacheHeaders = CACHE_HEADERS[cacheProfile] || CACHE_HEADERS['no-store'];
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...cacheHeaders,
      ...headers,
    },
  });
}

/**
 * Builds a canonical JSON error Response. Errors are NEVER cached by browser or CDN.
 * @param {{ status?: number, code?: string, message?: string, retryAfterSeconds?: number | null, degraded?: boolean, headers?: Record<string, string> }} [options]
 * @returns {Response}
 */
export function jsonError({
  status = 500,
  code = 'UPSTREAM_ERROR',
  message = 'Unable to retrieve public GitHub data right now.',
  retryAfterSeconds = null,
  degraded = true,
  headers = {},
} = {}) {
  const normalizedRetryAfter =
    Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? Math.ceil(retryAfterSeconds) : null;

  const extraHeaders = { ...headers };
  if (normalizedRetryAfter !== null) {
    extraHeaders['Retry-After'] = String(normalizedRetryAfter);
  }

  return new Response(
    JSON.stringify({
      ok: false,
      error: {
        code,
        message: redactSensitiveText(message),
        retryAfterSeconds: normalizedRetryAfter,
        degraded: Boolean(degraded),
      },
    }),
    {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        ...CACHE_HEADERS['no-store'],
        ...extraHeaders,
      },
    }
  );
}

/**
 * Computes activity cadence label strictly from a GitHub `pushedAt` timestamp.
 * Explicitly paired with provenance labels; never fabricates a numeric health score.
 * @param {string | null | undefined} pushedAt
 * @param {number} [nowMs=Date.now()]
 * @returns {'ACTIVE' | 'MODERATE' | 'DORMANT' | 'UNKNOWN'}
 */
export function computeActivityCadence(pushedAt, nowMs = Date.now()) {
  if (!pushedAt) return 'UNKNOWN';
  const ts = Date.parse(pushedAt);
  if (!Number.isFinite(ts)) return 'UNKNOWN';
  const diffDays = Math.max(0, Math.floor((nowMs - ts) / 86_400_000));
  if (diffDays <= 30) return 'ACTIVE';
  if (diffDays <= 180) return 'MODERATE';
  return 'DORMANT';
}

/**
 * Standard 405 Method Not Allowed response for GET-only endpoints.
 * @returns {Response}
 */
export function methodNotAllowed() {
  return jsonError({
    status: 405,
    code: 'METHOD_NOT_ALLOWED',
    message: 'Only GET requests are supported on this endpoint.',
    degraded: false,
    headers: { Allow: 'GET' },
  });
}
