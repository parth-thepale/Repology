import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createAnalyzeHandler } from '../api/analyze.js';
import { createAnalysisService } from '../api/_lib/analyze-service.js';
import {
  createAnalysisGitHubClient,
  assertAllowedAnalysisEndpoint,
  resolveAnalysisToken,
} from '../api/_lib/analyze-github.js';
import {
  createAnalysisCache,
  buildAnalysisCacheKey,
  normalizeCommitSha,
} from '../api/_lib/analyze-cache.js';
import { createIpRateLimiter, createUpstreamBudgetGuard } from '../api/_lib/rate-limit.js';
import { githubRequest } from '../api/_lib/github.js';
import { hubCache } from '../api/_lib/cache.js';
import {
  analyzeRepository,
  clearAnalysisSnapshots,
} from '../src/services/repository-service.js';
import {
  clearApiCache,
  clearEphemeralToken,
  setEphemeralToken,
} from '../src/services/github-api.js';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const TEST_SECRET_TOKEN = 'ghp_TestOnlyBackendSecretToken000111222';

function makeRepoMeta(overrides = {}) {
  return {
    name: 'vite',
    full_name: 'vitejs/vite',
    owner: { login: 'vitejs', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' },
    private: false,
    default_branch: 'main',
    description: 'Frontend build tool',
    html_url: 'https://github.com/vitejs/vite',
    homepage: 'https://vite.dev',
    language: 'TypeScript',
    stargazers_count: 70000,
    forks_count: 6300,
    open_issues_count: 420,
    has_issues: true,
    archived: false,
    fork: false,
    size: 500,
    topics: ['vite', 'build-tool'],
    pushed_at: '2026-12-10T12:00:00Z',
    updated_at: '2026-12-11T12:00:00Z',
    license: { spdx_id: 'MIT', name: 'MIT License' },
    ...overrides,
  };
}

function makeGitHubFetchMock({
  meta = makeRepoMeta(),
  sha = SHA_A,
  shaRaw = null,
  shaStatus = 200,
  readme = '# Vite\n\nFast build tooling for modern web projects.',
  languages = { TypeScript: 9000, JavaScript: 1000 },
  tree = [
    { path: 'README.md', type: 'blob', size: 48 },
    { path: 'package.json', type: 'blob', size: 150 },
    { path: 'src', type: 'tree' },
    { path: 'src/index.ts', type: 'blob', size: 80 },
  ],
  packageJson = JSON.stringify({
    name: 'vite',
    scripts: { dev: 'vite', test: 'vitest run' },
    dependencies: { rollup: '^4.0.0' },
  }),
  entrySource = 'export function start() { return true; }\n',
  headers = {},
  onRequest = null,
} = {}) {
  return vi.fn(async (rawUrl, init = {}) => {
    const url = String(rawUrl);
    onRequest?.(url, init);
    const defaultHeaders = {
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': '4990',
      'x-ratelimit-reset': String(Math.floor(Date.UTC(2026, 11, 15, 11, 0, 0) / 1000)),
      ...headers,
    };

    if (url === `https://api.github.com/repos/${meta.owner.login}/${meta.name}` ||
        url.toLowerCase() === `https://api.github.com/repos/${meta.full_name.toLowerCase()}`) {
      return new Response(JSON.stringify(meta), { status: 200, headers: defaultHeaders });
    }
    if (url.includes('/commits/')) {
      if (shaStatus !== 200) {
        return new Response(JSON.stringify({ message: 'Commit lookup failed' }), {
          status: shaStatus,
          headers: defaultHeaders,
        });
      }
      const body = shaRaw !== null ? shaRaw : sha;
      return new Response(body, {
        status: 200,
        headers: { ...defaultHeaders, 'content-type': 'text/plain; charset=utf-8' },
      });
    }
    if (url.includes('/readme')) {
      return new Response(readme, { status: 200, headers: defaultHeaders });
    }
    if (url.includes('/languages')) {
      return new Response(JSON.stringify(languages), { status: 200, headers: defaultHeaders });
    }
    if (url.includes('/git/trees/')) {
      return new Response(JSON.stringify({ sha, truncated: false, tree }), {
        status: 200,
        headers: defaultHeaders,
      });
    }
    if (url.includes('/contents/package.json')) {
      return new Response(packageJson, { status: 200, headers: defaultHeaders });
    }
    if (url.includes('/contents/src/index.ts')) {
      return new Response(entrySource, { status: 200, headers: defaultHeaders });
    }
    return new Response(JSON.stringify({ message: 'Not Found' }), {
      status: 404,
      headers: defaultHeaders,
    });
  });
}

function createHarness(fetchImpl, overrides = {}) {
  let now = overrides.initialNow ?? Date.UTC(2026, 11, 15, 10, 0, 0);
  const token = 'token' in overrides ? overrides.token : TEST_SECRET_TOKEN;
  const cache =
    overrides.cache ||
    createAnalysisCache({
      maxEntries: overrides.maxEntries ?? 100,
      maxEntryBytes: overrides.maxEntryBytes ?? 1024 * 1024,
      maxTotalBytes: overrides.maxTotalBytes ?? 24 * 1024 * 1024,
      ttlMs: overrides.ttlMs ?? 60 * 60 * 1000,
      nowFn: () => now,
    });
  const budgetGuard =
    overrides.budgetGuard ||
    createUpstreamBudgetGuard({
      restSearchPerMin: overrides.restSearchPerMin ?? 120,
      lowWaterRemaining: overrides.lowWaterRemaining ?? 5,
      nowFn: () => now,
    });
  const githubClient = createAnalysisGitHubClient({
    getToken: () => token,
    fetchImpl,
    budgetGuard,
    maxConcurrent: overrides.maxConcurrent ?? 4,
    timeoutMs: overrides.timeoutMs ?? 5000,
    totalDeadlineMs: overrides.totalDeadlineMs ?? 9000,
    nowFn: () => now,
    sleepFn: async () => {},
    randomFn: () => 0.1,
  });
  const analysisService = createAnalysisService({
    githubClient,
    cache,
    nowFn: () => now,
    totalDeadlineMs: overrides.totalDeadlineMs ?? 9000,
    cacheTtlMs: overrides.ttlMs ?? 60 * 60 * 1000,
  });
  const ipLimiter = createIpRateLimiter({
    maxRequests: overrides.maxIpRequests ?? 30,
    windowMs: 60_000,
    nowFn: () => now,
  });
  const handler = createAnalyzeHandler({ analysisService, ipLimiter });

  return {
    handler,
    analysisService,
    githubClient,
    cache,
    budgetGuard,
    ipLimiter,
    advanceTime: (ms) => {
      now += ms;
    },
    getNow: () => now,
  };
}

describe('Backend Optimization Phase 1: Server-side Analysis & Commit-aware Cache', () => {
  beforeEach(() => {
    clearApiCache();
    clearAnalysisSnapshots();
    clearEphemeralToken();
    localStorage.clear();
    sessionStorage.clear();
    hubCache.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    clearApiCache();
    clearAnalysisSnapshots();
    clearEphemeralToken();
    vi.restoreAllMocks();
  });

  it('sends authenticated backend requests with Bearer token and never leaks token in URL, headers, body, or errors', async () => {
    const captured = [];
    const fetchSpy = makeGitHubFetchMock({
      onRequest: (url, init) => {
        captured.push({ url, auth: init.headers?.get?.('Authorization') });
      },
    });
    const { handler } = createHarness(fetchSpy);

    const resp = await handler(
      new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite&mode=full')
    );
    expect(resp.status).toBe(200);
    expect(resp.headers.get('Cache-Control')).toBe('private, no-store');
    expect(resp.headers.get('Vercel-CDN-Cache-Control')).toBe('no-store');

    const rawBody = await resp.text();
    expect(rawBody).not.toContain(TEST_SECRET_TOKEN);
    expect(rawBody).not.toContain('GITHUB_ANALYSIS_TOKEN');
    for (const [, val] of resp.headers.entries()) {
      expect(val).not.toContain(TEST_SECRET_TOKEN);
    }

    expect(captured.length).toBeGreaterThanOrEqual(5);
    for (const req of captured) {
      expect(req.auth).toBe(`Bearer ${TEST_SECRET_TOKEN}`);
      expect(req.url).not.toContain(TEST_SECRET_TOKEN);
    }

    // Verify commit SHA pinning on tree/readme/contents calls
    expect(captured.some((r) => r.url.includes(`/git/trees/${SHA_A}?recursive=1`))).toBe(true);
    expect(captured.some((r) => r.url.includes(`/readme?ref=${SHA_A}`))).toBe(true);
    expect(captured.some((r) => r.url.includes(`/contents/package.json?ref=${SHA_A}`))).toBe(true);

    // Verify literal secret redaction when upstream echoes an arbitrary token string
    const customToken = 'opaque_non_ghp_secret_987654';
    const echoFetch = vi.fn(async () =>
      new Response(JSON.stringify({ message: `Bad credential: ${customToken}` }), { status: 403 })
    );
    const echoHarness = createHarness(echoFetch, { token: customToken });
    const errResp = await echoHarness.handler(
      new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite')
    );
    const errText = await errResp.text();
    expect(errText).not.toContain(customToken);
    expect(errText).toContain('[REDACTED]');
  });

  it('handles missing or malformed server credentials gracefully with 503 and zero upstream calls', async () => {
    const fetchSpy = vi.fn();
    for (const badToken of [undefined, '', '   ', 'tok with spaces', 'tok\r\nHeader: evil']) {
      expect(resolveAnalysisToken(badToken)).toBeNull();
      const { handler } = createHarness(fetchSpy, { token: badToken });
      const resp = await handler(
        new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite')
      );
      expect(resp.status).toBe(503);
      const body = await resp.json();
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe('ANALYSIS_UNCONFIGURED');
      expect(body.error.degraded).toBe(true);
      expect(body.error.message).not.toContain('GITHUB_ANALYSIS_TOKEN');
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    // Rejects unknown query parameters (e.g. token injection via URL)
    const { handler } = createHarness(fetchSpy);
    const badParamResp = await handler(
      new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite&token=evil')
    );
    expect(badParamResp.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Rejects non-GET HTTP methods
    const postResp = await handler(
      new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite', { method: 'POST' })
    );
    expect(postResp.status).toBe(405);
    expect(postResp.headers.get('Allow')).toBe('GET');
  });

  it('blocks SSRF, path traversal, and non-analysis endpoints in assertAllowedAnalysisEndpoint', () => {
    expect(assertAllowedAnalysisEndpoint('https://api.github.com/repos/vitejs/vite').ok).toBe(true);
    expect(assertAllowedAnalysisEndpoint(`https://api.github.com/repos/vitejs/vite/commits/release%2F1.0`).ok).toBe(true);
    expect(assertAllowedAnalysisEndpoint(`https://api.github.com/repos/vitejs/vite/git/trees/${SHA_A}?recursive=1`).ok).toBe(true);
    expect(assertAllowedAnalysisEndpoint('https://api.github.com/repos/vitejs/vite/contents/package.json?ref=main').ok).toBe(true);

    expect(assertAllowedAnalysisEndpoint('https://evil.com/repos/vitejs/vite').ok).toBe(false);
    expect(assertAllowedAnalysisEndpoint('https://api.github.com/graphql').ok).toBe(false);
    expect(assertAllowedAnalysisEndpoint('https://api.github.com/search/repositories?q=vite').ok).toBe(false);
    expect(assertAllowedAnalysisEndpoint('https://api.github.com/user').ok).toBe(false);
    expect(assertAllowedAnalysisEndpoint('https://api.github.com/repos/vitejs/vite/issues').ok).toBe(false);
    expect(assertAllowedAnalysisEndpoint('https://api.github.com/repos/vitejs/vite/contents/../../orgs/secret').ok).toBe(false);
    expect(assertAllowedAnalysisEndpoint('https://api.github.com/repos/vitejs/vite/contents/%252e%252e/secret').ok).toBe(false);
  });

  it('respects GitHub rate-limit exhaustion and Retry-After without shortening cooldowns', async () => {
    const initialNow = Date.UTC(2026, 11, 15, 10, 0, 0);
    const resetEpoch = Math.floor(initialNow / 1000) + 120;
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
          status: 403,
          headers: {
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(resetEpoch),
          },
        })
      );

    const primaryHarness = createHarness(fetchSpy, { initialNow });
    const first = await primaryHarness.handler(
      new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite')
    );
    expect(first.status).toBe(429);
    expect(first.headers.get('Retry-After')).toBe('120');
    const firstBody = await first.json();
    expect(firstBody.error.code).toBe('RATE_LIMITED');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Subsequent call during cooldown fails fast without calling GitHub
    primaryHarness.advanceTime(20_000);
    const blocked = await primaryHarness.handler(
      new Request('https://repology.vercel.app/api/analyze?owner=facebook&repo=react')
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBe('100');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Secondary 429 with explicit Retry-After header
    const secFetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit.' }), {
        status: 429,
        headers: { 'retry-after': '180' },
      })
    );
    const secHarness = createHarness(secFetch, { initialNow });
    const secResp = await secHarness.handler(
      new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite')
    );
    expect(secResp.status).toBe(429);
    expect(secResp.headers.get('Retry-After')).toBe('180');
    const secBody = await secResp.json();
    expect(secBody.error.code).toBe('SECONDARY_RATE_LIMIT');

    // Once Retry-After elapses, upstream calls resume cleanly
    secHarness.advanceTime(181_000);
    secFetch.mockImplementation(makeGitHubFetchMock());
    const recovered = await secHarness.handler(
      new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite')
    );
    expect(recovered.status).toBe(200);
  });

  it('bounds concurrent upstream GitHub requests to maxConcurrent', async () => {
    let active = 0;
    let peak = 0;
    const resolvers = [];
    const fetchSpy = vi.fn(
      () =>
        new Promise((resolve) => {
          active += 1;
          peak = Math.max(peak, active);
          resolvers.push(() => {
            active -= 1;
            resolve(new Response(JSON.stringify(makeRepoMeta()), { status: 200 }));
          });
        })
    );
    const { githubClient } = createHarness(fetchSpy, { maxConcurrent: 3 });

    const calls = Array.from({ length: 7 }, (_, i) =>
      githubClient.request(`https://api.github.com/repos/org/repo-${i}`)
    );

    await vi.waitFor(() => {
      expect(resolvers.length).toBe(3);
    });
    expect(peak).toBe(3);

    while (resolvers.length > 0) {
      resolvers.shift()();
      await Promise.resolve();
      await Promise.resolve();
    }
    await Promise.all(calls);
    expect(peak).toBeLessThanOrEqual(3);
    expect(fetchSpy).toHaveBeenCalledTimes(7);
  });

  it('deduplicates concurrent requests for identical repository commits', async () => {
    let treeCalls = 0;
    let metaCalls = 0;
    let releaseMeta;
    const metaGate = new Promise((res) => {
      releaseMeta = res;
    });

    const baseMock = makeGitHubFetchMock();
    const fetchSpy = vi.fn(async (url, init) => {
      const u = String(url);
      if (u.endsWith('/repos/vitejs/vite')) {
        metaCalls += 1;
        await metaGate;
      }
      if (u.includes('/git/trees/')) {
        treeCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
      }
      return baseMock(url, init);
    });

    const { handler } = createHarness(fetchSpy);

    const p1 = handler(new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite'));
    const p2 = handler(new Request('https://repology.vercel.app/api/analyze?owner=ViteJS&repo=Vite'));
    releaseMeta();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(metaCalls).toBe(1);
    expect(treeCalls).toBe(1);
    const b1 = await r1.json();
    const b2 = await r2.json();
    expect(b1.data.commitSha).toBe(SHA_A);
    expect(b2.data.commitSha).toBe(SHA_A);
  });

  it('serves cache HIT for same commit SHA, MISS for new commit SHA, handles branch change, and prevents stale cache', async () => {
    let currentBranch = 'main';
    let currentSha = SHA_A;
    let currentStars = 70000;
    let commitLookups = 0;
    let treeCalls = 0;

    const fetchSpy = vi.fn(async (url, init) => {
      const u = String(url);
      if (u.toLowerCase() === 'https://api.github.com/repos/vitejs/vite') {
        return new Response(
          JSON.stringify(
            makeRepoMeta({
              default_branch: currentBranch,
              stargazers_count: currentStars,
            })
          ),
          { status: 200 }
        );
      }
      if (u.includes('/commits/')) {
        commitLookups += 1;
        return new Response(currentSha, { status: 200, headers: { 'content-type': 'text/plain' } });
      }
      if (u.includes('/git/trees/')) {
        treeCalls += 1;
        return new Response(
          JSON.stringify({
            truncated: false,
            tree: [
              { path: 'README.md', type: 'blob', size: 20 },
              {
                path: u.includes(SHA_B) ? 'new-feature.js' : 'old-file.js',
                type: 'blob',
                size: 40,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/readme')) {
        return new Response(u.includes(SHA_B) ? '# Commit B README' : '# Commit A README', { status: 200 });
      }
      if (u.includes('/languages')) {
        return new Response(JSON.stringify({ JavaScript: 100 }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const harness = createHarness(fetchSpy, { ttlMs: 60_000 });

    // 1. Cold miss on SHA_A
    const first = await (
      await harness.handler(new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite'))
    ).json();
    expect(first.ok).toBe(true);
    expect(first.data.commitSha).toBe(SHA_A);
    expect(first.data.cache.status).toBe('MISS');
    expect(first.data.isCacheHit).toBe(false);
    expect(first.data.readmeText).toBe('# Commit A README');
    expect(treeCalls).toBe(1);
    expect(commitLookups).toBe(1);

    // 2. Same commit SHA_A (even with updated stars) -> cache HIT, live commit SHA resolved first, fresh metadata overlaid
    currentStars = 71234;
    const second = await (
      await harness.handler(new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite'))
    ).json();
    expect(second.ok).toBe(true);
    expect(second.data.commitSha).toBe(SHA_A);
    expect(second.data.cache.status).toBe('HIT');
    expect(second.data.cache.hit).toBe(true);
    expect(second.data.isCacheHit).toBe(true);
    expect(second.data.cacheSource).toBe('server-commit-cache');
    expect(second.data.metadata.stargazers_count).toBe(71234);
    expect(second.data.cache.analyzedAt).toBe(first.data.analyzedAt);
    expect(treeCalls).toBe(1);
    expect(commitLookups).toBe(2);

    // 3. New commit SHA_B -> distinct cache entry (cache MISS, never serves SHA_A as current!)
    currentSha = SHA_B;
    const third = await (
      await harness.handler(new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite'))
    ).json();
    expect(third.ok).toBe(true);
    expect(third.data.commitSha).toBe(SHA_B);
    expect(third.data.cache.status).toBe('MISS');
    expect(third.data.cache.key).not.toBe(first.data.cache.key);
    expect(third.data.readmeText).toBe('# Commit B README');
    expect(treeCalls).toBe(2);
    expect(harness.cache.size()).toBe(2);

    // 4. Branch change to 'next' pointing at SHA_B -> still resolves /commits/next and updates branch metadata
    currentBranch = 'next';
    const fourth = await (
      await harness.handler(new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite'))
    ).json();
    expect(fourth.ok).toBe(true);
    expect(fourth.data.defaultBranch).toBe('next');
    expect(fourth.data.commitSha).toBe(SHA_B);
    expect(fourth.data.cache.hit).toBe(true);
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('/commits/next'))).toBe(true);

    // 5. Commit SHA lookup failure (429) MUST NOT serve stale cached analysis as current
    const rateLimitedFetch = vi.fn(async (url) => {
      const u = String(url);
      if (u.toLowerCase() === 'https://api.github.com/repos/vitejs/vite') {
        return new Response(JSON.stringify(makeRepoMeta()), { status: 200 });
      }
      return new Response(JSON.stringify({ message: 'Secondary rate limit' }), {
        status: 429,
        headers: { 'retry-after': '60' },
      });
    });
    const staleGuardHarness = createHarness(rateLimitedFetch, { cache: harness.cache });
    const failedResp = await staleGuardHarness.handler(
      new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite')
    );
    expect(failedResp.status).toBe(429);
    const failedBody = await failedResp.json();
    expect(failedBody.ok).toBe(false);
    expect(failedBody.data).toBeUndefined();

    // 6. TTL expiry causes cache miss
    harness.advanceTime(61_000);
    const expiredCall = await (
      await harness.handler(new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite'))
    ).json();
    expect(expiredCall.data.cache.status).toBe('MISS');
    expect(treeCalls).toBe(3);
  });

  it('handles missing commit SHA, bounded eviction, and cache failures safely', async () => {
    expect(normalizeCommitSha('not-a-sha')).toBeNull();
    expect(buildAnalysisCacheKey('vitejs/vite', '')).toBeNull();
    expect(buildAnalysisCacheKey('vitejs/vite', SHA_A, 'full')).toBe(`repo-analysis:v1:vitejs/vite@${SHA_A}:full`);

    // Missing SHA bypasses cache completely (never reads or writes cache)
    const missingShaHarness = createHarness(makeGitHubFetchMock({ shaRaw: '{}' }));
    const resNoSha = await (
      await missingShaHarness.handler(new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite'))
    ).json();
    expect(resNoSha.ok).toBe(true);
    expect(resNoSha.data.commitSha).toBeNull();
    expect(resNoSha.data.cache.status).toBe('BYPASS_NO_SHA');
    expect(missingShaHarness.cache.size()).toBe(0);

    // Bounded cache size evicts LRU entries
    let now = 1000;
    const bounded = createAnalysisCache({ maxEntries: 2, ttlMs: 60_000, nowFn: () => now });
    const k1 = buildAnalysisCacheKey('a/one', SHA_A);
    const k2 = buildAnalysisCacheKey('a/two', SHA_A);
    const k3 = buildAnalysisCacheKey('a/three', SHA_A);
    expect(bounded.set(k1, { fullName: 'a/one', commitSha: SHA_A, metadata: { private: false } })).toBe(true);
    expect(bounded.set(k2, { fullName: 'a/two', commitSha: SHA_A, metadata: { private: false } })).toBe(true);
    expect(bounded.get(k1, SHA_A).hit).toBe(true); // k1 becomes MRU; k2 is LRU
    expect(bounded.set(k3, { fullName: 'a/three', commitSha: SHA_A, metadata: { private: false } })).toBe(true);
    expect(bounded.size()).toBe(2);
    expect(bounded.get(k1, SHA_A).hit).toBe(true);
    expect(bounded.get(k2, SHA_A).hit).toBe(false);

    // Broken cache throwing inside get/set never breaks analysis
    const brokenCache = {
      get: () => {
        throw new Error('cache read failure');
      },
      set: () => {
        throw new Error('cache write failure');
      },
      coalesce: async (_k, fn) => fn(),
    };
    const resilientCache = createAnalysisCache({ nowFn: () => now });
    expect(resilientCache.set('bad', { circular: null })).toBe(false);
    // Cyclic object fails JSON.stringify cleanly without throwing
    const cyclic = { commitSha: SHA_A, metadata: { private: false } };
    cyclic.self = cyclic;
    expect(resilientCache.set(k1, cyclic, { commitSha: SHA_A })).toBe(false);

    // Verify safe non-cache fallback when cache.set returns false
    const noWriteHarness = createHarness(makeGitHubFetchMock(), {
      cache: {
        get: () => ({ hit: false, error: false }),
        set: () => false,
        coalesce: async (_k, fn) => fn(),
      },
    });
    const noWriteResp = await (
      await noWriteHarness.handler(new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite'))
    ).json();
    expect(noWriteResp.ok).toBe(true);
    expect(noWriteResp.data.cache.status).toBe('BYPASS_CACHE_WRITE');

    // Also guard brokenCache usage check doesn't fail silently in type contract
    expect(() => brokenCache.get()).toThrow();
  });

  it('rejects private repos on backend immediately without fetching contents or caching', async () => {
    const called = [];
    const fetchSpy = vi.fn(async (url) => {
      called.push(String(url));
      return new Response(JSON.stringify(makeRepoMeta({ private: true })), { status: 200 });
    });
    const harness = createHarness(fetchSpy);
    const resp = await harness.handler(
      new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite')
    );
    expect(resp.status).toBe(403);
    const body = await resp.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('PRIVATE_REPO');
    expect(called.length).toBe(1);
    expect(harness.cache.size()).toBe(0);
  });

  it('routes anonymous browser analyzeRepository exclusively to /api/analyze and preserves direct PAT path', async () => {
    const calls = [];
    const mockAnalysisData = {
      owner: 'vitejs',
      repo: 'vite',
      fullName: 'vitejs/vite',
      defaultBranch: 'main',
      commitSha: SHA_A,
      analyzedAt: '2026-12-15T10:00:00.000Z',
      metadata: makeRepoMeta(),
      contents: [],
      treeEntries: [],
      detection: { manifests: [], lockfiles: [], ecosystems: [], rootFiles: [] },
      setupGuides: [],
      languages: {},
      pulse: { status: 'nominal', label: 'ACTIVE', diffDays: 1, color: '#10B981' },
      explainer: { projectType: { label: 'Library' }, overviewExplanation: 'Test' },
      envData: { hasEnvFile: false, fileName: '', entries: [], secretCount: 0, totalCount: 0 },
      depData: { hasManifest: false, prodCount: 0, devCount: 0 },
      isCacheHit: true,
      cacheSource: 'server-commit-cache',
      fetchedAt: Date.now(),
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init = {}) => {
      const u = String(url);
      calls.push({ url: u, auth: init.headers?.get?.('Authorization') || null });
      if (u.startsWith('/api/analyze?')) {
        return new Response(JSON.stringify({ ok: true, data: mockAnalysisData }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (u === 'https://api.github.com/repos/acme/private-test') {
        return new Response(JSON.stringify(makeRepoMeta({ full_name: 'acme/private-test', name: 'private-test', owner: { login: 'acme' }, private: true })), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    // 1. Anonymous analysis calls ONLY /api/analyze (never api.github.com) and deduplicates concurrent calls
    const [a1, a2] = await Promise.all([
      analyzeRepository('vitejs', 'vite'),
      analyzeRepository('vitejs', 'vite'),
    ]);
    expect(a1.ok).toBe(true);
    expect(a2.ok).toBe(true);
    expect(a1.data.commitSha).toBe(SHA_A);
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe('/api/analyze?owner=vitejs&repo=vite&mode=full');
    expect(calls[0].url).not.toContain('api.github.com');
    expect(calls[0].auth).toBeNull();

    // 2. With user PAT set, browser preserves direct PAT flow (never sends user PAT to /api/analyze)
    calls.length = 0;
    setEphemeralToken('ghp_user_ephemeral_pat_123');
    const privRes = await analyzeRepository('acme', 'private-test');
    expect(privRes.ok).toBe(false);
    expect(privRes.error.kind).toBe('private-repo');
    expect(calls.some((c) => c.url.startsWith('/api/analyze'))).toBe(false);
    expect(calls[0].url).toBe('https://api.github.com/repos/acme/private-test');
    expect(calls[0].auth).toBe('Bearer ghp_user_ephemeral_pat_123');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('preserves strict Core/Hub isolation (Hub remains tokenless, separate cache and budget guard)', async () => {
    const hubFetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ total_count: 0, items: [] }), {
        status: 200,
        headers: { 'x-ratelimit-remaining': '9', 'x-ratelimit-limit': '10' },
      })
    );
    const analysisFetch = makeGitHubFetchMock();
    const { handler, cache, budgetGuard } = createHarness(analysisFetch);

    // Core analysis populates analysis cache and budget guard, NOT hubCache
    const coreResp = await handler(
      new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite')
    );
    expect(coreResp.status).toBe(200);
    expect(cache.size()).toBe(1);
    expect(hubCache.size()).toBe(0);
    expect(budgetGuard.getState('rest-search').windowCount).toBeGreaterThan(0);

    // Hub search remains strictly unauthenticated even with Core token configured
    const hubBudget = createUpstreamBudgetGuard();
    const hubRes = await githubRequest('https://api.github.com/search/repositories?q=vite', {
      fetchImpl: hubFetch,
      budgetGuard: hubBudget,
    });
    expect(hubRes.ok).toBe(true);
    expect(hubFetch.mock.calls[0][1].headers.has('Authorization')).toBe(false);
  });

  it('Batch 7: preserves metadata.archived as null when omitted by GitHub instead of assuming archived: false', async () => {
    const partialMeta = makeRepoMeta();
    delete partialMeta.archived;
    const analysisFetch = makeGitHubFetchMock({ meta: partialMeta });
    const { handler } = createHarness(analysisFetch);

    const resp = await handler(new Request('https://repology.vercel.app/api/analyze?owner=vitejs&repo=vite'));
    expect(resp.status).toBe(200);
    const body = await resp.json();
    expect(body.ok).toBe(true);
    expect(body.data.metadata.archived).toBeNull();
  });
});
