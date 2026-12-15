/**
 * GET /api/analyze
 * Vercel Serverless Function for authenticated, commit-aware public repository analysis.
 * Completely isolated from Hub endpoints (`/api/hub/*`) and browser PAT flows.
 */

import { validateRepoSlug } from './_lib/validation.js';
import { createIpRateLimiter, extractClientIp } from './_lib/rate-limit.js';
import { jsonError, jsonSuccess, methodNotAllowed } from './_lib/response.js';
import { defaultAnalysisService } from './_lib/analyze-service.js';

const ALLOWED_QUERY_KEYS = new Set(['owner', 'repo', 'mode', 'refresh']);
const ALLOWED_MODES = new Set(['full', 'compare']);

export const analysisIpLimiter = createIpRateLimiter({
  maxRequests: 30,
  windowMs: 60_000,
});

function validateAnalyzeParams(searchParams) {
  for (const key of searchParams.keys()) {
    if (!ALLOWED_QUERY_KEYS.has(key)) {
      return {
        ok: false,
        message: `Unsupported query parameter: ${key}.`,
      };
    }
  }

  const rawOwner = (searchParams.get('owner') || '').trim();
  const rawRepo = (searchParams.get('repo') || '').trim();
  if (!rawOwner || !rawRepo) {
    return { ok: false, message: 'Both owner and repo parameters are required.' };
  }

  const slugCheck = validateRepoSlug(`${rawOwner}/${rawRepo}`);
  if (!slugCheck.ok || !slugCheck.value) {
    return { ok: false, message: slugCheck.message || 'Invalid owner/repo identifier.' };
  }

  const mode = (searchParams.get('mode') || 'full').trim().toLowerCase();
  if (!ALLOWED_MODES.has(mode)) {
    return { ok: false, message: 'mode must be full or compare.' };
  }

  const refreshRaw = (searchParams.get('refresh') || '').trim().toLowerCase();
  let forceRefresh = false;
  if (refreshRaw === '1' || refreshRaw === 'true') {
    forceRefresh = true;
  } else if (refreshRaw !== '' && refreshRaw !== '0' && refreshRaw !== 'false') {
    return { ok: false, message: 'refresh must be 0, 1, true, or false.' };
  }

  const [owner, repo] = slugCheck.value.split('/');
  return {
    ok: true,
    data: { owner, repo, mode, forceRefresh },
  };
}

/**
 * Factory creating the `GET /api/analyze` handler with injectable dependencies for tests.
 */
export function createAnalyzeHandler({
  analysisService = defaultAnalysisService,
  ipLimiter = analysisIpLimiter,
} = {}) {
  return async function handleAnalyzeRequest(request) {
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

    const validated = validateAnalyzeParams(url.searchParams);
    if (!validated.ok) {
      return jsonError({
        status: 400,
        code: 'INVALID_PARAMETER',
        message: validated.message,
        degraded: false,
      });
    }

    const ipCheck = ipLimiter.check(extractClientIp(request));
    if (!ipCheck.allowed) {
      return jsonError({
        status: 429,
        code: 'RATE_LIMITED',
        message: 'Too many repository analysis requests from this network. Please wait briefly.',
        retryAfterSeconds: ipCheck.retryAfterSeconds,
        degraded: true,
      });
    }

    const result = await analysisService.analyzeRepositoryServer(
      validated.data.owner,
      validated.data.repo,
      {
        mode: validated.data.mode,
        forceRefresh: validated.data.forceRefresh,
      }
    );

    if (!result.ok) {
      return jsonError({
        status: result.status || 502,
        code: result.code || 'UPSTREAM_ERROR',
        message: result.message || 'Unable to analyze repository right now.',
        retryAfterSeconds: result.retryAfterSeconds ?? null,
        degraded: result.degraded ?? (result.status !== 400 && result.status !== 404 && result.status !== 403),
      });
    }

    // no-store on HTTP/CDN so every request verifies the live commit SHA before serving cached analysis
    return jsonSuccess({ ok: true, data: result.data }, { cacheProfile: 'no-store' });
  };
}

const defaultHandler = createAnalyzeHandler();

export async function GET(request) {
  return defaultHandler(request);
}
