/**
 * Test helper: bridges browser calls to `/api/analyze?...` through the real
 * `createAnalyzeHandler` / `createAnalysisService` / `createAnalysisGitHubClient`
 * backed by a test's existing GitHub `fetch` mock.
 * Never used in production code.
 */

import { createAnalyzeHandler } from '../../api/analyze.js';
import { createAnalysisService } from '../../api/_lib/analyze-service.js';
import { createAnalysisGitHubClient } from '../../api/_lib/analyze-github.js';
import { createAnalysisCache } from '../../api/_lib/analyze-cache.js';
import { createIpRateLimiter, createUpstreamBudgetGuard } from '../../api/_lib/rate-limit.js';

export function withAnalyzeApiBridge(githubFetchImpl, { token = 'ghp_test_bridge_token_000', lowWaterRemaining = -1, nowFn = () => Date.now() } = {}) {
  let activeSignal = null;
  const cache = createAnalysisCache({ nowFn });
  const budgetGuard = createUpstreamBudgetGuard({
    restSearchPerMin: 500,
    lowWaterRemaining,
    nowFn,
  });
  const githubClient = createAnalysisGitHubClient({
    getToken: () => token,
    fetchImpl: (url, init = {}) => {
      const mergedInit = activeSignal ? { ...init, signal: activeSignal } : init;
      return githubFetchImpl(url, mergedInit);
    },
    budgetGuard,
    maxConcurrent: 4,
    timeoutMs: 5000,
    totalDeadlineMs: 9000,
    nowFn,
    sleepFn: async () => {},
    randomFn: () => 0.1,
  });
  const analysisService = createAnalysisService({
    githubClient,
    cache,
    nowFn,
    totalDeadlineMs: 9000,
  });
  const ipLimiter = createIpRateLimiter({ maxRequests: 500, windowMs: 60_000, nowFn });
  const handler = createAnalyzeHandler({ analysisService, ipLimiter });

  return function bridgedFetch(rawUrl, init = {}) {
    const urlStr = String(rawUrl);
    if (urlStr.startsWith('/api/analyze?') || urlStr === '/api/analyze') {
      const absUrl = `https://repology.vercel.app${urlStr}`;
      const prevSignal = activeSignal;
      activeSignal = init?.signal || null;
      const req = new Request(absUrl, {
        method: init?.method || 'GET',
        headers: init?.headers,
      });
      return handler(req).finally(() => {
        activeSignal = prevSignal;
      });
    }
    return githubFetchImpl(rawUrl, init);
  };
}
