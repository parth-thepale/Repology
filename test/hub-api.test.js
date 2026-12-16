import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createReposHandler, normalizeRepoItem } from '../api/hub/repos.js';
import {
  createIssuesHandler,
  normalizeRestIssueItem,
  GET as issuesGet,
} from '../api/hub/issues.js';
import * as issuesMod from '../api/hub/issues.js';
import { GET as reposGet } from '../api/hub/repos.js';
import { createMemoryCache } from '../api/_lib/cache.js';
import { createIpRateLimiter, createUpstreamBudgetGuard } from '../api/_lib/rate-limit.js';

function createSampleGithubRepo(overrides = {}) {
  return {
    full_name: 'vitejs/vite',
    name: 'vite',
    owner: {
      login: 'vitejs',
      avatar_url: 'https://avatars.githubusercontent.com/u/65625612?v=4',
    },
    description: 'Next generation frontend tooling.',
    html_url: 'https://github.com/vitejs/vite',
    language: 'TypeScript',
    stargazers_count: 70000,
    forks_count: 6300,
    open_issues_count: 420,
    has_issues: true,
    archived: false,
    fork: false,
    private: false,
    default_branch: 'main',
    license: { spdx_id: 'MIT' },
    topics: ['vite', 'frontend', 'build-tool'],
    pushed_at: '2026-12-01T12:00:00Z',
    updated_at: '2026-12-02T12:00:00Z',
    ...overrides,
  };
}

function createSampleRestIssueItem(overrides = {}) {
  return {
    node_id: 'I_rest_99',
    id: 99,
    number: 99,
    title: 'Document plugin lifecycle hooks',
    html_url: 'https://github.com/vitejs/vite/issues/99',
    repository_url: 'https://api.github.com/repos/vitejs/vite',
    state: 'open',
    created_at: '2026-11-20T09:00:00Z',
    updated_at: '2026-12-03T11:00:00Z',
    comments: 2,
    assignees: [],
    labels: [
      { name: 'good first issue', color: '7057ff' },
      { name: 'documentation', color: '#0075CA' },
    ],
    ...overrides,
  };
}

function createTestDeps(fetchImpl, overrides = {}) {
  let now = overrides.initialNow ?? Date.UTC(2026, 11, 6, 12, 0, 0);
  const cache = createMemoryCache({ maxEntries: 50, nowFn: () => now });
  const ipLimiter = createIpRateLimiter({
    maxRequests: overrides.maxIpRequests ?? 25,
    windowMs: 60_000,
    nowFn: () => now,
  });
  const budgetGuard = createUpstreamBudgetGuard({
    restSearchPerMin: overrides.restSearchPerMin ?? 8,
    lowWaterRemaining: overrides.lowWaterRemaining ?? 2,
    nowFn: () => now,
  });

  return {
    cache,
    ipLimiter,
    budgetGuard,
    fetchImpl,
    nowFn: () => now,
    advanceTime: (ms) => {
      now += ms;
    },
    sleepFn: async () => {},
    randomFn: () => 0.1,
  };
}

describe('Batch 1 (Tokenless): GET /api/hub/repos', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects non-GET HTTP methods with 405 and Allow: GET', async () => {
    const handler = createReposHandler(createTestDeps(vi.fn()));
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const resp = await handler(new Request('https://repology.vercel.app/api/hub/repos', { method }));
      expect(resp.status).toBe(405);
      expect(resp.headers.get('Allow')).toBe('GET');
      expect(resp.headers.get('Cache-Control')).toBe('private, no-store');
      const body = await resp.json();
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe('METHOD_NOT_ALLOWED');
    }
    expect(typeof reposGet).toBe('function');
  });

  it('validates parameters, rejects qualifier injection, and rejects out-of-range pagination', async () => {
    const fetchSpy = vi.fn();
    const handler = createReposHandler(createTestDeps(fetchSpy));

    const badCalls = [
      'https://repology.vercel.app/api/hub/repos?q=org:secret',
      'https://repology.vercel.app/api/hub/repos?q=-is:public',
      'https://repology.vercel.app/api/hub/repos?q=-archived:false',
      'https://repology.vercel.app/api/hub/repos?q=react%20OR%20vite',
      'https://repology.vercel.app/api/hub/repos?language=Malbolge',
      'https://repology.vercel.app/api/hub/repos?topic=unapproved',
      'https://repology.vercel.app/api/hub/repos?minStars=999',
      'https://repology.vercel.app/api/hub/repos?page=34&perPage=30',
      'https://repology.vercel.app/api/hub/repos?perPage=31',
      'https://repology.vercel.app/api/hub/repos?evilParam=1',
    ];

    for (const url of badCalls) {
      const resp = await handler(new Request(url));
      expect(resp.status).toBe(400);
      expect(resp.headers.get('Cache-Control')).toBe('private, no-store');
      const body = await resp.json();
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe('INVALID_PARAMETER');
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('executes unauthenticated GitHub REST repository search with zero Authorization header and normalized schema', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          total_count: 1500,
          incomplete_results: false,
          items: [
            createSampleGithubRepo({ license: { spdx_id: 'NOASSERTION' } }),
            createSampleGithubRepo({ full_name: 'secret/private-leak', private: true }),
          ],
        }),
        { status: 200, headers: { 'x-ratelimit-remaining': '9', 'x-ratelimit-limit': '10' } }
      )
    );

    const handler = createReposHandler(createTestDeps(fetchSpy));
    const resp = await handler(
      new Request(
        'https://repology.vercel.app/api/hub/repos?q=%22state%20management%22&language=TypeScript&topic=frontend&minStars=500&activity=30d&beginnerFriendly=true&sort=stars&page=2&perPage=20'
      )
    );

    expect(resp.status).toBe(200);
    expect(resp.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(resp.headers.get('Cache-Control')).toContain('s-maxage=300');
    expect(resp.headers.get('Vercel-CDN-Cache-Control')).toContain('s-maxage=300');

    const [upstreamRawUrl, upstreamInit] = fetchSpy.mock.calls[0];
    expect(upstreamInit.headers.has('Authorization')).toBe(false);

    const upstreamUrl = new URL(upstreamRawUrl);
    expect(upstreamUrl.origin).toBe('https://api.github.com');
    expect(upstreamUrl.pathname).toBe('/search/repositories');
    expect(upstreamUrl.searchParams.get('q')).toBe(
      'is:public archived:false language:TypeScript topic:frontend stars:>=500 pushed:>=2026-11-06 good-first-issues:>0 "state management"'
    );
    expect(upstreamUrl.searchParams.get('sort')).toBe('stars');
    expect(upstreamUrl.searchParams.get('page')).toBe('2');
    expect(upstreamUrl.searchParams.get('per_page')).toBe('20');

    const body = await resp.json();
    expect(body.ok).toBe(true);
    expect(body.source).toBe('github-rest-search');
    expect(body.meta).toMatchObject({
      page: 2,
      perPage: 20,
      totalCount: 1500,
      cappedTotalCount: 660,
      hasNextPage: true,
      hasPrevPage: true,
      cache: 'MISS',
      degraded: false,
    });

    // Private repo filtered out defensively; NOASSERTION normalized to null
    expect(body.items.length).toBe(1);
    expect(body.items[0]).toMatchObject({
      fullName: 'vitejs/vite',
      owner: 'vitejs',
      name: 'vite',
      primaryLanguage: 'TypeScript',
      stargazersCount: 70000,
      forksCount: 6300,
      openIssuesAndPrsCount: 420,
      licenseSpdx: null,
      signals: {
        cadence: 'ACTIVE',
        cadenceSource: 'Repology-estimated (from GitHub pushedAt)',
        hasBeginnerIssueFilterMatch: true,
      },
    });
    expect(normalizeRepoItem({ private: true })).toBeNull();
  });

  it('serves L1_HIT cache without consuming IP quota, coalesces misses, and falls back to L1_STALE_FALLBACK on eligible errors', async () => {
    const fetchSpy = vi
      .fn()
      .mockImplementationOnce(async () => {
        await new Promise((r) => setTimeout(r, 15));
        return new Response(
          JSON.stringify({ total_count: 1, incomplete_results: false, items: [createSampleGithubRepo()] }),
          { status: 200, headers: { 'x-ratelimit-remaining': '9' } }
        );
      })
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit.' }), {
          status: 429,
          headers: { 'retry-after': '180' },
        })
      );

    const deps = createTestDeps(fetchSpy, { maxIpRequests: 2 });
    const handler = createReposHandler(deps);
    const ipHeaders = { 'x-forwarded-for': '198.51.100.7' };
    const reqUrl = 'https://repology.vercel.app/api/hub/repos?language=TypeScript&sort=stars';

    // Concurrent identical requests coalesce into 1 upstream call (consumes 1 IP check per miss caller before coalesce)
    const [r1, r2] = await Promise.all([
      handler(new Request(reqUrl, { headers: ipHeaders })),
      handler(new Request(reqUrl, { headers: ipHeaders })),
    ]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect((await r1.json()).meta.cache).toBe('MISS');
    expect((await r2.json()).meta.cache).toBe('MISS');

    // Warm follow-up hits L1_HIT even when miss IP quota (2) is already exhausted!
    for (let i = 0; i < 3; i++) {
      const hitResp = await handler(
        new Request('https://repology.vercel.app/api/hub/repos?sort=stars&language=typescript', { headers: ipHeaders })
      );
      expect(hitResp.status).toBe(200);
      expect((await hitResp.json()).meta.cache).toBe('L1_HIT');
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Uncached miss with exhausted IP quota IS rejected with 429
    const throttledMiss = await handler(
      new Request('https://repology.vercel.app/api/hub/repos?q=uncached', { headers: ipHeaders })
    );
    expect(throttledMiss.status).toBe(429);

    // Advance into stale window (> 5m, < 30m) so IP window also resets, then trigger 429 -> serves L1_STALE_FALLBACK
    deps.advanceTime(6 * 60 * 1000);
    const staleResp = await handler(new Request(reqUrl, { headers: ipHeaders }));
    expect(staleResp.status).toBe(200);
    expect(staleResp.headers.get('Cache-Control')).toBe('private, no-store');
    expect(staleResp.headers.get('Vercel-CDN-Cache-Control')).toBe('no-store');
    const staleBody = await staleResp.json();
    expect(staleBody.meta.cache).toBe('L1_STALE_FALLBACK');
    expect(staleBody.meta.degraded).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Advance past stale window (> 30m) and verify fresh fetch works without any token
    deps.advanceTime(25 * 60 * 1000);
    const recoveryFetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ total_count: 0, items: [] }), {
        status: 200,
        headers: { 'x-ratelimit-remaining': '9' },
      })
    );
    const freshResp = await createReposHandler(createTestDeps(recoveryFetch))(new Request(reqUrl));
    expect(freshResp.status).toBe(200);
    const freshBody = await freshResp.json();
    expect(freshBody.ok).toBe(true);
    expect(freshBody.error).toBeUndefined();
  });

  it('handles 401/403 without token errors, enforces IP miss limits, and redacts sensitive strings', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Forbidden with Bearer ghp_secret123456' }), {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.UTC(2026, 11, 6, 12, 0, 0) / 1000) + 45) },
      })
    );

    const deps = createTestDeps(fetchSpy, { maxIpRequests: 2 });
    const handler = createReposHandler(deps);
    const ipHeaders = { 'x-forwarded-for': '198.51.100.8' };

    const errResp = await handler(new Request('https://repology.vercel.app/api/hub/repos?q=react', { headers: ipHeaders }));
    expect(errResp.status).toBe(429);
    expect(errResp.headers.get('Retry-After')).toBe('45');
    expect(errResp.headers.get('Cache-Control')).toBe('private, no-store');
    const errBody = await errResp.json();
    expect(errBody.error.code).toBe('RATE_LIMITED');
    expect(JSON.stringify(errBody)).not.toContain('ghp_secret123456');
    expect(JSON.stringify(errBody)).not.toContain('HUB_UNCONFIGURED');

    // Non-rate-limit 401 never caches and never mentions token authentication
    const authErrHandler = createReposHandler(
      createTestDeps(
        vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Requires auth' }), { status: 401 }))
      )
    );
    const res401 = await authErrHandler(new Request('https://repology.vercel.app/api/hub/repos?q=authcheck'));
    expect(res401.status).toBe(502);
    const body401 = await res401.json();
    expect(body401.error.code).toBe('UPSTREAM_ERROR');
    expect(body401.error.message.toLowerCase()).not.toContain('token');

    // Per-IP miss limiter still blocks burst misses
    const secondFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ total_count: 0, items: [] }), { status: 200 })
    );
    const ipHandler = createReposHandler(createTestDeps(secondFetch, { maxIpRequests: 2 }));
    await ipHandler(new Request('https://repology.vercel.app/api/hub/repos?q=one', { headers: ipHeaders }));
    await ipHandler(new Request('https://repology.vercel.app/api/hub/repos?q=two', { headers: ipHeaders }));
    const throttled = await ipHandler(
      new Request('https://repology.vercel.app/api/hub/repos?q=three', { headers: ipHeaders })
    );
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get('Retry-After')).toBeTruthy();
    expect(secondFetch).toHaveBeenCalledTimes(2);
  });
});

describe('Batch 1 (Tokenless): GET /api/hub/issues (REST-Only)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('exposes no GraphQL helpers/queries and rejects non-GET methods and invalid issue parameters', async () => {
    expect(issuesMod.ISSUE_SEARCH_GRAPHQL_QUERY).toBeUndefined();
    expect(issuesMod.normalizeGraphqlIssueNode).toBeUndefined();
    expect(typeof issuesGet).toBe('function');

    const fetchSpy = vi.fn();
    const handler = createIssuesHandler(createTestDeps(fetchSpy));

    const postResp = await handler(new Request('https://repology.vercel.app/api/hub/issues', { method: 'POST' }));
    expect(postResp.status).toBe(405);
    expect(postResp.headers.get('Allow')).toBe('GET');

    const badRepoResp = await handler(new Request('https://repology.vercel.app/api/hub/issues?repo=owner/..'));
    expect(badRepoResp.status).toBe(400);

    const badQualResp = await handler(new Request('https://repology.vercel.app/api/hub/issues?q=-archived:false'));
    expect(badQualResp.status).toBe(400);

    // Incompatible GraphQL-style cursor is rejected without calling upstream
    const badCursorResp = await handler(
      new Request('https://repology.vercel.app/api/hub/issues?category=bug&cursor=Y3Vyc29yOjIw')
    );
    expect(badCursorResp.status).toBe(400);
    expect((await badCursorResp.json()).error.code).toBe('INVALID_PARAMETER');

    // Out-of-bounds page exceeding 1,000 Search API cap is rejected without calling upstream
    const overCapResp = await handler(
      new Request('https://repology.vercel.app/api/hub/issues?perPage=25&cursor=rest_page_41')
    );
    expect(overCapResp.status).toBe(400);
    expect((await overCapResp.json()).error.code).toBe('INVALID_PARAMETER');

    // Zero page cursor rejected
    const zeroCursorResp = await handler(
      new Request('https://repology.vercel.app/api/hub/issues?perPage=25&cursor=rest_page_0')
    );
    expect(zeroCursorResp.status).toBe(400);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('uses REST /search/issues without Authorization, filters private/PRs, and preserves null enrichment schema', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          total_count: 50,
          items: [
            createSampleRestIssueItem(),
            createSampleRestIssueItem({
              number: 100,
              pull_request: { url: 'https://api.github.com/repos/vitejs/vite/pulls/100' },
            }),
            createSampleRestIssueItem({
              number: 101,
              repository: { private: true },
            }),
          ],
        }),
        { status: 200, headers: { 'x-ratelimit-remaining': '9', 'x-ratelimit-limit': '10' } }
      )
    );

    const handler = createIssuesHandler(createTestDeps(fetchSpy));
    const resp = await handler(
      new Request(
        'https://repology.vercel.app/api/hub/issues?category=good-first-issue&language=TypeScript&unassigned=true&sort=reactions&perPage=15'
      )
    );

    expect(resp.status).toBe(200);
    expect(resp.headers.get('Cache-Control')).toContain('s-maxage=120');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [upstreamRawUrl, upstreamInit] = fetchSpy.mock.calls[0];
    expect(upstreamInit.headers.has('Authorization')).toBe(false);
    const upstreamUrl = new URL(upstreamRawUrl);
    expect(upstreamUrl.origin).toBe('https://api.github.com');
    expect(upstreamUrl.pathname).toBe('/search/issues');
    expect(upstreamUrl.searchParams.get('q')).toBe(
      'is:issue is:open is:public archived:false label:"good first issue","good-first-issue","first-timers-only" no:assignee language:TypeScript updated:>=2026-09-07'
    );
    expect(upstreamUrl.searchParams.get('sort')).toBe('reactions-+1');
    expect(upstreamUrl.searchParams.get('order')).toBe('desc');
    expect(upstreamUrl.searchParams.get('per_page')).toBe('15');
    expect(upstreamUrl.searchParams.get('page')).toBe('1');

    const body = await resp.json();
    expect(body.ok).toBe(true);
    expect(body.source).toBe('github-rest-search');
    expect(body.meta).toMatchObject({
      perPage: 15,
      totalCount: 50,
      hasNextPage: true,
      endCursor: 'rest_page_2',
      hasPreviousPage: false,
      startCursor: null,
      graphqlCost: null,
      cache: 'MISS',
      degraded: false,
    });

    expect(body.items.length).toBe(1);
    expect(body.items[0]).toMatchObject({
      number: 99,
      htmlUrl: 'https://github.com/vitejs/vite/issues/99',
      isUnassigned: true,
      commentsCount: 2,
      labels: [
        { name: 'good first issue', color: '7057ff' },
        { name: 'documentation', color: '0075ca' },
      ],
      repository: {
        fullName: 'vitejs/vite',
        htmlUrl: 'https://github.com/vitejs/vite',
        primaryLanguage: null,
        stargazersCount: null,
        pushedAt: null,
        isArchived: null,
        licenseSpdx: null,
      },
      provenance: {
        categoryLabeling: 'GitHub-labeled',
        difficultyEstimate: 'Unverified',
        repoCadence: 'UNKNOWN',
        repoCadenceSource: 'Unavailable in REST search',
      },
    });
    expect(body.items[0].body).toBeUndefined();
    expect(body.items[0].descriptionEvidence.status).toBe('unavailable');
    expect(normalizeRestIssueItem({ pull_request: {} })).toBeNull();
    expect(normalizeRestIssueItem({ repository: { private: true } })).toBeNull();
  });

  it('extracts bounded descriptionEvidence from REST /search/issues body without N+1 calls or exposing raw body', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          total_count: 1,
          items: [
            createSampleRestIssueItem({
              number: 188,
              title: 'Quick fix for login helper',
              state_reason: null,
              body: 'Refactor OAuth authentication across 6 files, add a database schema migration, and write integration tests. Blocked by #42.',
            }),
          ],
        }),
        { status: 200, headers: { 'x-ratelimit-remaining': '9', 'x-ratelimit-limit': '10' } }
      )
    );

    const handler = createIssuesHandler(createTestDeps(fetchSpy));
    const resp = await handler(
      new Request('https://repology.vercel.app/api/hub/issues?repo=vitejs/vite&category=good-first-issue')
    );
    expect(resp.status).toBe(200);
    // Single GitHub REST search call — zero N+1 /repos/*/issues/* requests
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = await resp.json();
    expect(body.items[0].body).toBeUndefined();
    expect(body.items[0].descriptionEvidence).toMatchObject({
      status: 'present',
      complexityLevel: 'high',
      hasExternalBlocker: true,
      dependencyRefs: ['#42'],
      testingLevel: 'integration-or-e2e',
      mentionsLargeScopeNumber: true,
    });
    expect(body.items[0].descriptionEvidence.complexityHits).toEqual(
      expect.arrayContaining(['Architecture / refactor', 'Security / auth', 'Database / schema migration'])
    );
  });

  it('fixes REST pagination cursors across pages (startCursor = rest_page_(N-1)) and caps at 1,000 results', async () => {
    const fetchSpy = vi
      .fn()
      // Page 2 of 2500 total (> 1000 cap)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            total_count: 2500,
            items: [createSampleRestIssueItem({ number: 201, title: 'Page 2 issue' })],
          }),
          { status: 200, headers: { 'x-ratelimit-remaining': '8' } }
        )
      )
      // Page 3
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            total_count: 2500,
            items: [createSampleRestIssueItem({ number: 301, title: 'Page 3 issue' })],
          }),
          { status: 200, headers: { 'x-ratelimit-remaining': '7' } }
        )
      )
      // Page 40 (40 * 25 = 1000 -> last reachable page)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            total_count: 2500,
            items: [createSampleRestIssueItem({ number: 1000, title: 'Last reachable page issue' })],
          }),
          { status: 200, headers: { 'x-ratelimit-remaining': '6' } }
        )
      );

    const handler = createIssuesHandler(createTestDeps(fetchSpy));

    const p2Resp = await handler(
      new Request('https://repology.vercel.app/api/hub/issues?category=bug&perPage=25&cursor=rest_page_2')
    );
    expect(p2Resp.status).toBe(200);
    const p2Body = await p2Resp.json();
    expect(p2Body.meta).toMatchObject({
      hasPreviousPage: true,
      startCursor: 'rest_page_1',
      hasNextPage: true,
      endCursor: 'rest_page_3',
    });

    const p3Resp = await handler(
      new Request('https://repology.vercel.app/api/hub/issues?category=bug&perPage=25&cursor=rest_page_3')
    );
    expect(p3Resp.status).toBe(200);
    const p3Body = await p3Resp.json();
    expect(p3Body.meta).toMatchObject({
      hasPreviousPage: true,
      startCursor: 'rest_page_2',
      hasNextPage: true,
      endCursor: 'rest_page_4',
    });

    const p40Resp = await handler(
      new Request('https://repology.vercel.app/api/hub/issues?category=bug&perPage=25&cursor=rest_page_40')
    );
    expect(p40Resp.status).toBe(200);
    const p40Body = await p40Resp.json();
    expect(p40Body.meta).toMatchObject({
      hasPreviousPage: true,
      startCursor: 'rest_page_39',
      hasNextPage: false,
      endCursor: null,
    });
  });

  it('prevents dangling endCursor when perPage does not divide 1,000 (e.g. perPage=15) and preserves divisor bounds', async () => {
    const fetchSpy = vi
      .fn()
      // perPage=15, page 65 (975/990 reachable) -> hasNextPage true -> rest_page_66
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            total_count: 2500,
            items: [createSampleRestIssueItem({ number: 975, title: 'Page 65 issue' })],
          }),
          { status: 200, headers: { 'x-ratelimit-remaining': '9' } }
        )
      )
      // perPage=15, page 66 (990/1000 cap; page 67 would be 1005) -> hasNextPage false, endCursor null
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            total_count: 2500,
            items: [createSampleRestIssueItem({ number: 990, title: 'Page 66 issue' })],
          }),
          { status: 200, headers: { 'x-ratelimit-remaining': '8' } }
        )
      )
      // perPage=20, page 49 (980/1000) -> hasNextPage true -> rest_page_50
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            total_count: 2500,
            items: [createSampleRestIssueItem({ number: 980, title: 'Page 49 issue' })],
          }),
          { status: 200, headers: { 'x-ratelimit-remaining': '7' } }
        )
      )
      // perPage=20, page 50 (1000/1000) -> hasNextPage false, endCursor null
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            total_count: 2500,
            items: [createSampleRestIssueItem({ number: 1000, title: 'Page 50 issue' })],
          }),
          { status: 200, headers: { 'x-ratelimit-remaining': '6' } }
        )
      );

    const handler = createIssuesHandler(createTestDeps(fetchSpy));

    const p65Resp = await handler(
      new Request('https://repology.vercel.app/api/hub/issues?category=bug&perPage=15&cursor=rest_page_65')
    );
    expect(p65Resp.status).toBe(200);
    expect((await p65Resp.json()).meta).toMatchObject({
      perPage: 15,
      totalCount: 2500,
      hasPreviousPage: true,
      startCursor: 'rest_page_64',
      hasNextPage: true,
      endCursor: 'rest_page_66',
    });

    const p66Resp = await handler(
      new Request('https://repology.vercel.app/api/hub/issues?category=bug&perPage=15&cursor=rest_page_66')
    );
    expect(p66Resp.status).toBe(200);
    expect((await p66Resp.json()).meta).toMatchObject({
      perPage: 15,
      totalCount: 2500,
      hasPreviousPage: true,
      startCursor: 'rest_page_65',
      hasNextPage: false,
      endCursor: null,
    });

    const p49Resp = await handler(
      new Request('https://repology.vercel.app/api/hub/issues?category=bug&perPage=20&cursor=rest_page_49')
    );
    expect(p49Resp.status).toBe(200);
    expect((await p49Resp.json()).meta).toMatchObject({
      perPage: 20,
      hasPreviousPage: true,
      startCursor: 'rest_page_48',
      hasNextPage: true,
      endCursor: 'rest_page_50',
    });

    const p50Resp = await handler(
      new Request('https://repology.vercel.app/api/hub/issues?category=bug&perPage=20&cursor=rest_page_50')
    );
    expect(p50Resp.status).toBe(200);
    expect((await p50Resp.json()).meta).toMatchObject({
      perPage: 20,
      hasPreviousPage: true,
      startCursor: 'rest_page_49',
      hasNextPage: false,
      endCursor: null,
    });

    // Cursors exceeding 1,000-result cap must be rejected cleanly with 400 without upstream fetch
    for (const overUrl of [
      'https://repology.vercel.app/api/hub/issues?category=bug&perPage=15&cursor=rest_page_67',
      'https://repology.vercel.app/api/hub/issues?category=bug&perPage=20&cursor=rest_page_51',
      'https://repology.vercel.app/api/hub/issues?category=bug&perPage=25&cursor=rest_page_41',
    ]) {
      const overResp = await handler(new Request(overUrl));
      expect(overResp.status).toBe(400);
      expect((await overResp.json()).error.code).toBe('INVALID_PARAMETER');
    }

    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it('serves L1_STALE_FALLBACK on 429/403 rate limits and enforces cooldown without shortening Retry-After', async () => {
    const fetchSpy = vi
      .fn()
      // Initial success populates L1 cache
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            total_count: 1,
            items: [createSampleRestIssueItem()],
          }),
          { status: 200, headers: { 'x-ratelimit-remaining': '9' } }
        )
      )
      // After L1 fresh expiry -> REST returns 429 secondary rate limit with Retry-After: 240
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit.' }), {
          status: 429,
          headers: { 'retry-after': '240' },
        })
      );

    const deps = createTestDeps(fetchSpy);
    const handler = createIssuesHandler(deps);
    const reqUrl = 'https://repology.vercel.app/api/hub/issues?category=bug';

    const okResp = await handler(new Request(reqUrl));
    expect(okResp.status).toBe(200);

    // Advance past 2m fresh window into stale window (< 15m) -> 429 serves L1_STALE_FALLBACK
    deps.advanceTime(3 * 60 * 1000);
    const staleResp = await handler(new Request(reqUrl));
    expect(staleResp.status).toBe(200);
    expect(staleResp.headers.get('Cache-Control')).toBe('private, no-store');
    expect((await staleResp.json()).meta.cache).toBe('L1_STALE_FALLBACK');
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Uncached query 10s later returns 429 directly with remaining 230s (never shortened to 120s)
    deps.advanceTime(10 * 1000);
    const uncachedResp = await handler(
      new Request('https://repology.vercel.app/api/hub/issues?category=enhancement')
    );
    expect(uncachedResp.status).toBe(429);
    expect(uncachedResp.headers.get('Retry-After')).toBe('230');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('handles empty result sets and bounded transient 502 retry cleanly', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ total_count: 0, items: [] }), {
          status: 200,
          headers: { 'x-ratelimit-remaining': '8' },
        })
      );

    const handler = createIssuesHandler(createTestDeps(fetchSpy));
    const resp = await handler(new Request('https://repology.vercel.app/api/hub/issues?q=%22nonexistent%20xyz%22'));
    expect(resp.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const body = await resp.json();
    expect(body.ok).toBe(true);
    expect(body.source).toBe('github-rest-search');
    expect(body.items).toEqual([]);
    expect(body.meta.totalCount).toBe(0);
    expect(body.meta.hasNextPage).toBe(false);
    expect(body.meta.hasPreviousPage).toBe(false);
    expect(body.meta.startCursor).toBeNull();
    expect(body.meta.endCursor).toBeNull();
  });

  it('serves L1_STALE_FALLBACK on upstream timeout (504) and recovers cleanly once GitHub succeeds again', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            total_count: 1,
            items: [createSampleRestIssueItem({ number: 55, title: 'Initial issue' })],
          }),
          { status: 200, headers: { 'x-ratelimit-remaining': '9' } }
        )
      )
      .mockRejectedValueOnce(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            total_count: 1,
            items: [createSampleRestIssueItem({ number: 77, title: 'Recovered fresh issue' })],
          }),
          { status: 200, headers: { 'x-ratelimit-remaining': '8' } }
        )
      );

    const deps = createTestDeps(fetchSpy);
    const handler = createIssuesHandler(deps);
    const reqUrl = 'https://repology.vercel.app/api/hub/issues?category=good-first-issue';

    const first = await handler(new Request(reqUrl));
    expect(first.status).toBe(200);

    // Expire 2m fresh window into stale window (< 15m) -> AbortError timeout falls back to L1_STALE_FALLBACK
    deps.advanceTime(3 * 60 * 1000);
    const staleOnTimeout = await handler(new Request(reqUrl));
    expect(staleOnTimeout.status).toBe(200);
    expect(staleOnTimeout.headers.get('Cache-Control')).toBe('private, no-store');
    const stalePayload = await staleOnTimeout.json();
    expect(stalePayload.meta.cache).toBe('L1_STALE_FALLBACK');
    expect(stalePayload.items[0].title).toBe('Initial issue');

    // Subsequent call once upstream recovers writes fresh response cleanly
    const recovered = await handler(new Request(reqUrl));
    expect(recovered.status).toBe(200);
    const recPayload = await recovered.json();
    expect(recPayload.meta.cache).toBe('MISS');
    expect(recPayload.items[0].title).toBe('Recovered fresh issue');
  });

  it('keeps unknown issue state, missing assignees, draft/locked flags, and archived flag accurate in normalizeRestIssueItem without N+1 calls', () => {
    const partial = normalizeRestIssueItem({
      id: 404,
      number: 404,
      title: 'Partial payload from GitHub search',
      html_url: 'https://github.com/vitejs/vite/issues/404',
      repository_url: 'https://api.github.com/repos/vitejs/vite',
      state: undefined,
      draft: true,
      locked: true,
      active_lock_reason: 'too heated',
      repository: { archived: true },
    });
    expect(partial.state).toBe('UNKNOWN');
    expect(partial.isUnassigned).toBeNull();
    expect(partial.isDraft).toBe(true);
    expect(partial.isLocked).toBe(true);
    expect(partial.activeLockReason).toBe('too heated');
    expect(partial.repository.isArchived).toBe(true);
    expect(partial.repository.archiveStatus).toBe('archived');
    expect(partial.commentsCount).toBeNull();
    expect(partial.createdAt).toBeNull();
    expect(partial.updatedAt).toBeNull();

    const omittedArchived = normalizeRestIssueItem({
      id: 405,
      number: 405,
      title: 'Issue without archived or comments fields',
      html_url: 'https://github.com/vitejs/vite/issues/405',
      repository_url: 'https://api.github.com/repos/vitejs/vite',
      state: 'open',
      assignees: [],
    });
    expect(omittedArchived.repository.isArchived).toBeNull();
    expect(omittedArchived.repository.archiveStatus).toBe('unknown');
    expect(omittedArchived.commentsCount).toBeNull();

    // Spoofed/PR URL without pull_request object is rejected cleanly
    expect(
      normalizeRestIssueItem({
        id: 406,
        number: 406,
        title: 'Disguised PR URL',
        html_url: 'https://github.com/vitejs/vite/pull/406',
        repository_url: 'https://api.github.com/repos/vitejs/vite',
        state: 'open',
      })
    ).toBeNull();
    expect(
      normalizeRestIssueItem({
        id: 407,
        number: 407,
        title: 'Mismatched repo HTML URL',
        html_url: 'https://github.com/evil/other/issues/407',
        repository_url: 'https://api.github.com/repos/vitejs/vite',
        state: 'open',
      })
    ).toBeNull();
  });

  it('Batch 7: rejects malformed non-array upstream payloads and surfaces incomplete_results & skipped malformed items', async () => {
    const fetchSpy = vi
      .fn()
      // 1. Malformed upstream JSON missing `items` array -> 502 UPSTREAM_ERROR (not silently empty 200)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ total_count: 5 }), {
          status: 200,
          headers: { 'x-ratelimit-remaining': '9' },
        })
      )
      // 2. Partial upstream response (incomplete_results: true, missing total_count, one corrupt item)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            incomplete_results: true,
            items: [
              createSampleRestIssueItem({ number: 511, title: 'Valid partial issue', repository: { archived: false } }),
              { id: 999, number: 999, title: 'Corrupt item missing html_url', repository_url: 'https://api.github.com/repos/vitejs/vite' },
            ],
          }),
          { status: 200, headers: { 'x-ratelimit-remaining': '8' } }
        )
      );

    const deps = createTestDeps(fetchSpy);
    const handler = createIssuesHandler(deps);

    const badResp = await handler(new Request('https://repology.vercel.app/api/hub/issues?repo=vitejs/vite'));
    expect(badResp.status).toBe(502);
    const badBody = await badResp.json();
    expect(badBody.ok).toBe(false);
    expect(badBody.error.code).toBe('UPSTREAM_ERROR');
    expect(deps.cache.size()).toBe(0);

    const partialResp = await handler(
      new Request('https://repology.vercel.app/api/hub/issues?repo=vitejs/vite&category=documentation')
    );
    expect(partialResp.status).toBe(200);
    const partialBody = await partialResp.json();
    expect(partialBody.ok).toBe(true);
    expect(partialBody.items.length).toBe(1);
    expect(partialBody.items[0].repository.isArchived).toBe(false);
    expect(partialBody.items[0].repository.archiveStatus).toBe('active');
    expect(partialBody.meta).toMatchObject({
      incompleteResults: true,
      malformedItemCount: 1,
      partialResponse: true,
      totalCountKnown: false,
      degraded: true,
    });
  });
});
