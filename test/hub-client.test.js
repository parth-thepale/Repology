import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALLOWED_ISSUE_ACTIVITY as BACKEND_ISSUE_ACTIVITY,
  ALLOWED_ISSUE_CATEGORIES as BACKEND_ISSUE_CATEGORIES,
  ALLOWED_ISSUE_SORTS as BACKEND_ISSUE_SORTS,
  ALLOWED_LANGUAGES as BACKEND_LANGUAGES,
  ALLOWED_MIN_STARS as BACKEND_MIN_STARS,
  ALLOWED_ORDERS as BACKEND_ORDERS,
  ALLOWED_REPO_ACTIVITY as BACKEND_REPO_ACTIVITY,
  ALLOWED_REPO_SORTS as BACKEND_REPO_SORTS,
  ALLOWED_TOPICS as BACKEND_TOPICS,
  MAX_ISSUE_PER_PAGE as BACKEND_MAX_ISSUE_PER_PAGE,
  MAX_QUERY_LENGTH as BACKEND_MAX_QUERY_LENGTH,
  MAX_REPO_PAGE as BACKEND_MAX_REPO_PAGE,
  MAX_REPO_PER_PAGE as BACKEND_MAX_REPO_PER_PAGE,
  MAX_SEARCH_RESULTS as BACKEND_MAX_SEARCH_RESULTS,
} from '../api/_lib/validation.js';
import {
  ALLOWED_ISSUE_ACTIVITY,
  ALLOWED_ISSUE_CATEGORIES,
  ALLOWED_ISSUE_SORTS,
  ALLOWED_LANGUAGES,
  ALLOWED_MIN_STARS,
  ALLOWED_ORDERS,
  ALLOWED_REPO_ACTIVITY,
  ALLOWED_REPO_SORTS,
  ALLOWED_TOPICS,
  CLIENT_CACHE_TTLS,
  ISSUE_CATEGORY_LABELS,
  MAX_ISSUE_PER_PAGE,
  MAX_QUERY_LENGTH,
  MAX_REPO_PAGE,
  MAX_REPO_PER_PAGE,
  MAX_SEARCH_RESULTS,
} from '../src/hub/hub-constants.js';
import {
  applyRepoKeywordTransition,
  buildIssueApiUrl,
  buildIssueRouteUrl,
  buildRepoApiUrl,
  buildRepoRouteUrl,
  getIssueDefaultFilters,
  getIssueInputHints,
  getMaxRepoPage,
  getRepoDefaultFilters,
  getRepoInputHints,
  normalizeIssueFilters,
  normalizeRepoFilters,
  parseIssueFiltersFromSearch,
  parseRepoFiltersFromSearch,
} from '../src/hub/hub-url.js';
import {
  clearHubClientCache,
  clearHubCooldown,
  createHubApiClient,
  getHubCooldownState,
  resolveRetryAfterSeconds,
} from '../src/hub/hub-api.js';

function makeJsonResponse(body, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      ...headers,
    },
  });
}

describe('Batch 2B: Backend Contract Parity & Boundary Hygiene', () => {
  it('matches documented backend validation enums and limits without importing api/_lib in src/hub', () => {
    expect(MAX_QUERY_LENGTH).toBe(BACKEND_MAX_QUERY_LENGTH);
    expect(MAX_REPO_PER_PAGE).toBe(BACKEND_MAX_REPO_PER_PAGE);
    expect(MAX_REPO_PAGE).toBe(BACKEND_MAX_REPO_PAGE);
    expect(MAX_ISSUE_PER_PAGE).toBe(BACKEND_MAX_ISSUE_PER_PAGE);
    expect(MAX_SEARCH_RESULTS).toBe(BACKEND_MAX_SEARCH_RESULTS);

    expect(ALLOWED_LANGUAGES).toEqual(BACKEND_LANGUAGES);
    expect(ALLOWED_TOPICS).toEqual(BACKEND_TOPICS);
    expect(ALLOWED_MIN_STARS).toEqual(BACKEND_MIN_STARS);
    expect(ALLOWED_REPO_ACTIVITY).toEqual(BACKEND_REPO_ACTIVITY);
    expect(ALLOWED_REPO_SORTS).toEqual(BACKEND_REPO_SORTS);
    expect(ALLOWED_ORDERS).toEqual(BACKEND_ORDERS);
    expect(ALLOWED_ISSUE_CATEGORIES).toEqual(BACKEND_ISSUE_CATEGORIES);
    expect(ALLOWED_ISSUE_ACTIVITY).toEqual(BACKEND_ISSUE_ACTIVITY);
    expect(ALLOWED_ISSUE_SORTS).toEqual(BACKEND_ISSUE_SORTS);
    expect(ISSUE_CATEGORY_LABELS.all).toBe('Beginner & Help Wanted (All)');

    const hubDir = path.resolve(__dirname, '../src/hub');
    for (const file of fs.readdirSync(hubDir)) {
      const content = fs.readFileSync(path.join(hubDir, file), 'utf-8');
      expect(content).not.toMatch(/(?:from|import)\s*\(?['"][^'"]*api\/_lib/);
      expect(content).not.toMatch(/['"]\.\.?\/.*api\/_lib/);
    }
  });
});

describe('Batch 2B: Hub Bidirectional URL & Filter Serialization', () => {
  it('serializes clean defaults and preserves conditional repo defaults across empty vs keyword queries', () => {
    expect(buildRepoApiUrl()).toBe('/api/hub/repos');
    expect(buildRepoRouteUrl()).toBe('/hub/repos');
    expect(parseRepoFiltersFromSearch('')).toEqual(getRepoDefaultFilters(false));

    // Empty query defaults differ from keyword defaults; explicit minStars=0 on empty query must round-trip
    const explicitZeroStars = normalizeRepoFilters({ q: '', minStars: 0, activity: 'any' });
    const zeroRoute = buildRepoRouteUrl(explicitZeroStars);
    expect(zeroRoute).toBe('/hub/repos?activity=any&minStars=0');
    expect(parseRepoFiltersFromSearch(zeroRoute)).toEqual(explicitZeroStars);

    // Keyword search uses keyword-specific defaults cleanly without clutter
    const keywordState = normalizeRepoFilters({ q: 'react', language: 'typescript' });
    expect(keywordState.minStars).toBe(0);
    expect(keywordState.activity).toBe('any');
    expect(keywordState.sort).toBe('best-match');
    expect(keywordState.language).toBe('TypeScript');

    const keywordRoute = buildRepoRouteUrl(keywordState);
    expect(keywordRoute).toBe('/hub/repos?language=TypeScript&q=react');
    expect(parseRepoFiltersFromSearch(keywordRoute)).toEqual(keywordState);

    // Explicit overrides on keyword search survive round-trip
    const overriddenKeyword = normalizeRepoFilters({
      q: 'react',
      minStars: 500,
      sort: 'stars',
      beginnerFriendly: true,
      page: 2,
      perPage: 30,
    });
    const overriddenUrl = buildRepoRouteUrl(overriddenKeyword);
    expect(parseRepoFiltersFromSearch(overriddenUrl)).toEqual(overriddenKeyword);
  });

  it('transitions repo defaults cleanly when keyword toggles and bounds pages to the 1,000-result cap', () => {
    const browseState = getRepoDefaultFilters(false);
    const enteredKeyword = applyRepoKeywordTransition({ ...browseState, page: 3 }, 'vite');
    expect(enteredKeyword.q).toBe('vite');
    expect(enteredKeyword.minStars).toBe(0);
    expect(enteredKeyword.activity).toBe('any');
    expect(enteredKeyword.sort).toBe('best-match');
    expect(enteredKeyword.page).toBe(1);

    // Clearing keyword reverts untouched defaults back to curated browse defaults
    const clearedKeyword = applyRepoKeywordTransition(enteredKeyword, '');
    expect(clearedKeyword).toEqual(browseState);

    // Explicit non-default user overrides are preserved across keyword transitions
    const customBrowse = normalizeRepoFilters({ minStars: 1000, sort: 'forks' });
    const withQuery = applyRepoKeywordTransition(customBrowse, 'cli');
    expect(withQuery.minStars).toBe(1000);
    expect(withQuery.sort).toBe('forks');
    expect(withQuery.activity).toBe('any');

    // Page clamping respects 1,000-result limit
    expect(getMaxRepoPage(30)).toBe(33);
    expect(getMaxRepoPage(20)).toBe(33);
    expect(normalizeRepoFilters({ perPage: 30, page: 99 }).page).toBe(33);
  });

  it('round-trips issue filters and produces canonical sorted keys regardless of property order', () => {
    expect(buildIssueApiUrl()).toBe('/api/hub/issues');
    expect(buildIssueRouteUrl()).toBe('/hub/issues');
    expect(parseIssueFiltersFromSearch('')).toEqual(getIssueDefaultFilters());

    const filtersA = {
      category: 'bug',
      language: 'python',
      repo: 'vitejs/vite',
      unassigned: false,
      activity: '30d',
      sort: 'reactions',
      perPage: 15,
      cursor: 'rest_page_3',
      q: 'memory leak',
    };
    const filtersB = {
      q: 'memory leak',
      cursor: 'rest_page_3',
      perPage: 15,
      sort: 'reactions',
      activity: '30d',
      unassigned: false,
      repo: 'vitejs/vite',
      language: 'Python',
      category: 'bug',
    };

    expect(buildIssueApiUrl(filtersA)).toBe(buildIssueApiUrl(filtersB));
    const route = buildIssueRouteUrl(filtersA);
    expect(parseIssueFiltersFromSearch(route)).toEqual(normalizeIssueFilters(filtersA));
  });

  it('provides lightweight UX hints only without stripping server-authoritative query text', () => {
    const complexQuery = 'org:vercel "server components"';
    const url = buildRepoApiUrl({ q: complexQuery });
    expect(url).toContain(encodeURIComponent(complexQuery).replace(/%20/g, '+'));

    expect(getRepoInputHints({ q: 'react' })).toEqual({ valid: true, hints: {} });
    expect(getRepoInputHints({ q: 'a'.repeat(121) }).valid).toBe(false);
    expect(getIssueInputHints({ repo: 'invalid-slug' })).toEqual({
      valid: false,
      hints: { repo: 'Use owner/repo format (for example, vitejs/vite).' },
    });
    expect(getIssueInputHints({ repo: 'vitejs/vite', q: 'docs' })).toEqual({
      valid: true,
      hints: {},
    });
  });
});

describe('Batch 2B: Hub API Client Caching, Deduplication, Cancellation & Cooldowns', () => {
  let fakeNowMs = 1_700_000_000_000;

  beforeEach(() => {
    fakeNowMs = 1_700_000_000_000;
    vi.restoreAllMocks();
  });

  it('caches canonical responses respecting TTLs and performs zero polling', async () => {
    const fetchSpy = vi.fn(async () =>
      makeJsonResponse({
        ok: true,
        source: 'github-rest-search',
        meta: { page: 1, perPage: 20, totalCount: 1, cache: 'MISS', degraded: false },
        items: [{ fullName: 'vitejs/vite' }],
      })
    );
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');

    const client = createHubApiClient({
      fetchImpl: fetchSpy,
      nowFn: () => fakeNowMs,
      cacheTtls: { reposMs: CLIENT_CACHE_TTLS.reposMs, issuesMs: CLIENT_CACHE_TTLS.issuesMs },
    });

    const first = await client.fetchRepos({ language: 'typescript', minStars: 100 });
    expect(first.ok).toBe(true);
    expect(first.fromClientCache).toBe(false);
    expect(first.items).toEqual([{ fullName: 'vitejs/vite' }]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Same canonical filters with different casing/order hit client cache immediately
    fakeNowMs += 30_000;
    const second = await client.fetchRepos({ activity: '90d', sort: 'stars', language: 'TypeScript' });
    expect(second.ok).toBe(true);
    expect(second.fromClientCache).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // After repos TTL (60s) expires, revalidates upstream
    fakeNowMs += 31_000;
    const third = await client.fetchRepos({ language: 'TypeScript' });
    expect(third.ok).toBe(true);
    expect(third.fromClientCache).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Bounded LRU eviction when maxCacheEntries is exceeded
    const lruClient = createHubApiClient({
      fetchImpl: vi.fn(async (url) =>
        makeJsonResponse({
          ok: true,
          source: 'github-rest-search',
          meta: { page: 1, perPage: 20, totalCount: 1, cache: 'MISS', degraded: false },
          items: [{ fullName: url }],
        })
      ),
      nowFn: () => fakeNowMs,
      maxCacheEntries: 2,
    });
    await lruClient.fetchRepos({ q: 'one' });
    await lruClient.fetchRepos({ q: 'two' });
    await lruClient.fetchRepos({ q: 'one' }); // touch 'one'
    await lruClient.fetchRepos({ q: 'three' }); // evicts 'two'
    expect((await lruClient.fetchRepos({ q: 'one' })).fromClientCache).toBe(true);
    expect((await lruClient.fetchRepos({ q: 'two' })).fromClientCache).toBe(false);

    // Singleton default client cleanup helpers work safely
    clearHubClientCache();
    clearHubCooldown();
    expect(getHubCooldownState().active).toBe(false);

    expect(setIntervalSpy).not.toHaveBeenCalled();
  });

  it('deduplicates concurrent identical requests into a single network call', async () => {
    let resolveFetch;
    const fetchSpy = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        })
    );

    const client = createHubApiClient({ fetchImpl: fetchSpy, nowFn: () => fakeNowMs });

    const p1 = client.fetchIssues({ category: 'good-first-issue', language: 'rust' });
    const p2 = client.fetchIssues({ language: 'Rust', category: 'good-first-issue' });

    expect(fetchSpy).toHaveBeenCalledTimes(1);

    resolveFetch(
      makeJsonResponse({
        ok: true,
        source: 'github-rest-search',
        meta: { perPage: 20, totalCount: 1, hasNextPage: false, cache: 'MISS', degraded: false },
        items: [{ id: '1', number: 7, title: 'Fix doc typo' }],
      })
    );

    const [res1, res2] = await Promise.all([p1, p2]);
    expect(res1.ok).toBe(true);
    expect(res2.ok).toBe(true);
    expect(res1.items).toHaveLength(1);
    expect(res2.items).toHaveLength(1);
  });

  it('aborts superseded requests on the same lane and discards late-resolving stale responses', async () => {
    const signals = [];
    const resolvers = [];
    const fetchSpy = vi.fn(
      (_url, init) =>
        new Promise((resolve) => {
          signals.push(init.signal);
          resolvers.push(resolve);
        })
    );

    const client = createHubApiClient({ fetchImpl: fetchSpy, nowFn: () => fakeNowMs });

    const reqReact = client.fetchRepos({ q: 'react' }, { lane: 'repos' });
    const reqVue = client.fetchRepos({ q: 'vue' }, { lane: 'repos' });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);

    // Newer request finishes first
    resolvers[1](
      makeJsonResponse({
        ok: true,
        source: 'github-rest-search',
        meta: { page: 1, perPage: 20, totalCount: 1, cache: 'MISS', degraded: false },
        items: [{ fullName: 'vuejs/core' }],
      })
    );
    const vueRes = await reqVue;
    expect(vueRes.ok).toBe(true);
    expect(vueRes.items[0].fullName).toBe('vuejs/core');

    // Superseded request ignores signal and resolves LATE with a 429 error -> must be discarded & not trigger cooldown!
    resolvers[0](
      makeJsonResponse(
        { ok: false, error: { code: 'RATE_LIMITED', message: 'Late rate limit', retryAfterSeconds: 60 } },
        { status: 429 }
      )
    );
    const reactRes = await reqReact;
    expect(reactRes.ok).toBe(false);
    expect(reactRes.aborted).toBe(true);
    expect(reactRes.stale).toBe(true);
    expect(client.getCooldownState().active).toBe(false);

    // Verify stale discarded result was not cached
    fakeNowMs += 1000;
    const reqReactRetry = client.fetchRepos({ q: 'react' }, { lane: 'repos' });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    resolvers[2](
      makeJsonResponse({
        ok: true,
        source: 'github-rest-search',
        meta: { page: 1, perPage: 20, totalCount: 1, cache: 'MISS', degraded: false },
        items: [{ fullName: 'facebook/react' }],
      })
    );
    const freshReact = await reqReactRetry;
    expect(freshReact.ok).toBe(true);
    expect(freshReact.items[0].fullName).toBe('facebook/react');
  });

  it('handles AbortError rejections cleanly and honors external AbortSignal without breaking cross-lane waiters', async () => {
    let resolveShared;
    const fetchSpy = vi.fn((url, init) => {
      if (url.includes('abortme')) {
        const err = new Error('The user aborted a request.');
        err.name = 'AbortError';
        return Promise.reject(err);
      }
      return new Promise((resolve) => {
        init.signal?.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          resolve(Promise.reject(err));
        });
        resolveShared = resolve;
      });
    });

    const client = createHubApiClient({ fetchImpl: fetchSpy, nowFn: () => fakeNowMs });

    const abortedRes = await client.fetchRepos({ q: 'abortme' });
    expect(abortedRes.ok).toBe(false);
    expect(abortedRes.aborted).toBe(true);
    expect(abortedRes.error).toBeNull();
    expect(client.getCooldownState().active).toBe(false);

    // Two lanes sharing the same canonical URL: aborting one external signal leaves sibling intact
    const extController = new AbortController();
    const laneA = client.fetchRepos({ q: 'shared' }, { lane: 'lane-a', signal: extController.signal });
    const laneB = client.fetchRepos({ q: 'shared' }, { lane: 'lane-b' });
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    extController.abort();
    const resA = await laneA;
    expect(resA.ok).toBe(false);
    expect(resA.aborted).toBe(true);

    resolveShared(
      makeJsonResponse({
        ok: true,
        source: 'github-rest-search',
        meta: { page: 1, perPage: 20, totalCount: 1, cache: 'MISS', degraded: false },
        items: [{ fullName: 'shared/repo' }],
      })
    );
    const resB = await laneB;
    expect(resB.ok).toBe(true);
    expect(resB.items[0].fullName).toBe('shared/repo');
  });

  it('enforces 429/503 cooldowns from body & Retry-After headers while allowing fresh cached reads', async () => {
    let callIdx = 0;
    const fetchSpy = vi.fn(async (url) => {
      callIdx++;
      if (callIdx === 1 && url.includes('cached')) {
        return makeJsonResponse({
          ok: true,
          source: 'github-rest-search',
          meta: { page: 1, perPage: 20, totalCount: 1, cache: 'MISS', degraded: false },
          items: [{ fullName: 'cached/repo' }],
        });
      }
      if (url.includes('429')) {
        return makeJsonResponse(
          {
            ok: false,
            error: {
              code: 'RATE_LIMITED',
              message: 'Too many requests',
              retryAfterSeconds: 45,
              degraded: true,
            },
          },
          { status: 429, headers: { 'Retry-After': '45' } }
        );
      }
      return makeJsonResponse(
        {
          ok: false,
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'Upstream temporarily overloaded',
            retryAfterSeconds: null,
            degraded: true,
          },
        },
        { status: 503, headers: { 'Retry-After': '20' } }
      );
    });

    const client = createHubApiClient({ fetchImpl: fetchSpy, nowFn: () => fakeNowMs });

    // Seed one cached entry first
    const cachedSeed = await client.fetchRepos({ q: 'cached' });
    expect(cachedSeed.ok).toBe(true);

    // 429 triggers 45s cooldown
    const rateRes = await client.fetchRepos({ q: '429' });
    expect(rateRes.ok).toBe(false);
    expect(rateRes.status).toBe(429);
    expect(rateRes.error.code).toBe('RATE_LIMITED');
    expect(rateRes.error.retryAfterSeconds).toBe(45);
    expect(client.getCooldownState().active).toBe(true);

    // Uncached miss during cooldown short-circuits cleanly without hitting network
    fakeNowMs += 10_000;
    const blockedRes = await client.fetchIssues({ q: 'blocked' });
    expect(blockedRes.ok).toBe(false);
    expect(blockedRes.fromCooldown).toBe(true);
    expect(blockedRes.error.retryAfterSeconds).toBe(35);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Fresh cached entry STILL serves safely during active cooldown
    const warmHit = await client.fetchRepos({ q: 'cached' });
    expect(warmHit.ok).toBe(true);
    expect(warmHit.fromClientCache).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Advance past 45s cooldown and verify 503 Retry-After HTTP header parsing
    fakeNowMs += 36_000;
    expect(client.getCooldownState().active).toBe(false);

    const err503 = await client.fetchIssues({ q: 'overload' });
    expect(err503.ok).toBe(false);
    expect(err503.status).toBe(503);
    expect(err503.error.retryAfterSeconds).toBe(20);
    expect(client.getCooldownState().retryAfterSeconds).toBe(20);

    // Verify decimal, integer, zero, negative, malformed, and HTTP-date Retry-After parsing + 429/503 fallback
    const futureDate = new Date(fakeNowMs + 13_000).toUTCString();
    const pastDate = new Date(fakeNowMs - 5_000).toUTCString();
    expect(
      resolveRetryAfterSeconds({ status: 429, headers: new Headers({ 'retry-after': '12.5' }) }, null, fakeNowMs)
    ).toBe(13);
    expect(
      resolveRetryAfterSeconds({ status: 503, headers: new Headers({ 'retry-after': '0.2' }) }, null, fakeNowMs)
    ).toBe(1);
    expect(
      resolveRetryAfterSeconds({ status: 429, headers: new Headers({ 'retry-after': '18' }) }, null, fakeNowMs)
    ).toBe(18);
    expect(
      resolveRetryAfterSeconds({ status: 503, headers: new Headers({ 'retry-after': futureDate }) }, null, fakeNowMs)
    ).toBe(13);
    expect(
      resolveRetryAfterSeconds({ status: 429, headers: new Headers({ 'retry-after': pastDate }) }, null, fakeNowMs)
    ).toBe(30);
    expect(
      resolveRetryAfterSeconds({ status: 429, headers: new Headers({ 'retry-after': 'invalid' }) }, null, fakeNowMs)
    ).toBe(30);
    expect(
      resolveRetryAfterSeconds({ status: 429, headers: new Headers({ 'retry-after': '0' }) }, null, fakeNowMs)
    ).toBe(30);
    expect(
      resolveRetryAfterSeconds({ status: 503, headers: new Headers({ 'retry-after': '-10' }) }, null, fakeNowMs)
    ).toBe(30);
    expect(
      resolveRetryAfterSeconds({ status: 502, headers: new Headers({ 'retry-after': '-5' }) }, null, fakeNowMs)
    ).toBeNull();
    expect(resolveRetryAfterSeconds({ status: 429, headers: new Headers() }, null, fakeNowMs)).toBe(30);
    expect(resolveRetryAfterSeconds({ status: 503, headers: new Headers() }, null, fakeNowMs)).toBe(30);
  });

  it('Batch 2B.1: handles same-lane duplicate subscribers, prompt partial lane abort, supersession, and zero leaks', async () => {
    const calls = [];
    const client = createHubApiClient({
      nowFn: () => fakeNowMs,
      fetchImpl: (url, init) =>
        new Promise((resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
          calls.push({ url, signal: init.signal, resolve });
        }),
    });

    // 1) Same lane + same URL + two subscribers + cancelLane (plus idempotent repeated cancel)
    const dupA = client.fetchRepos({ q: 'dup-cancel' }, { lane: 'repos' });
    const dupB = client.fetchRepos({ q: 'dup-cancel' }, { lane: 'repos' });
    expect(calls).toHaveLength(1);
    expect(client.getStats()).toMatchObject({
      inFlightCount: 1,
      activeSubscribers: 2,
      activeLaneSubscribers: 2,
    });

    client.cancelLane('repos');
    client.cancelLane('repos'); // idempotent
    expect(calls[0].signal.aborted).toBe(true);

    const [dupResA, dupResB] = await Promise.all([dupA, dupB]);
    expect(dupResA).toMatchObject({ ok: false, aborted: true, stale: true, error: null });
    expect(dupResB).toMatchObject({ ok: false, aborted: true, stale: true, error: null });
    expect(client.getStats()).toMatchObject({
      inFlightCount: 0,
      activeSubscribers: 0,
      activeLaneSubscribers: 0,
    });

    // 2) Same lane + same URL + two subscribers superseded by a different URL while another lane remains subscribed
    const s1 = client.fetchRepos({ q: 'shared-super' }, { lane: 'repos' });
    const s2 = client.fetchRepos({ q: 'shared-super' }, { lane: 'repos' });
    const sibling = client.fetchRepos({ q: 'shared-super' }, { lane: 'discover' });
    expect(calls).toHaveLength(2);
    expect(client.getStats()).toMatchObject({
      inFlightCount: 1,
      activeSubscribers: 3,
      activeLaneSubscribers: 3,
    });

    // Superseding 'repos' cancels both s1 and s2 promptly while keeping shared-super alive for 'discover'
    const otherReq = client.fetchRepos({ q: 'other-url' }, { lane: 'repos' });
    expect(calls).toHaveLength(3);
    expect(calls[1].signal.aborted).toBe(false);

    // s1 and s2 resolve promptly WITHOUT waiting for shared-super upstream settlement
    const [s1Res, s2Res] = await Promise.all([s1, s2]);
    expect(s1Res).toMatchObject({ ok: false, aborted: true, stale: true, error: null });
    expect(s2Res).toMatchObject({ ok: false, aborted: true, stale: true, error: null });
    expect(client.getStats()).toMatchObject({
      inFlightCount: 2,
      activeSubscribers: 2,
      activeLaneSubscribers: 2,
    });

    // Settle sibling and replacement requests
    calls[1].resolve(
      makeJsonResponse({
        ok: true,
        source: 'github-rest-search',
        meta: { page: 1, perPage: 20, totalCount: 1, cache: 'MISS', degraded: false },
        items: [{ fullName: 'shared/winner' }],
      })
    );
    calls[2].resolve(
      makeJsonResponse({
        ok: true,
        source: 'github-rest-search',
        meta: { page: 1, perPage: 20, totalCount: 1, cache: 'MISS', degraded: false },
        items: [{ fullName: 'other/winner' }],
      })
    );
    const [sibRes, otherRes] = await Promise.all([sibling, otherReq]);
    expect(sibRes.ok).toBe(true);
    expect(sibRes.items[0].fullName).toBe('shared/winner');
    expect(otherRes.ok).toBe(true);
    expect(otherRes.items[0].fullName).toBe('other/winner');
    expect(client.getStats()).toMatchObject({
      inFlightCount: 0,
      activeSubscribers: 0,
      activeLaneSubscribers: 0,
    });

    // 3) Same lane + same URL + two subscribers superseded with NO other lane -> aborts old fetch
    const solo1 = client.fetchRepos({ q: 'solo-super' }, { lane: 'solo' });
    const solo2 = client.fetchRepos({ q: 'solo-super' }, { lane: 'solo' });
    const soloNext = client.fetchRepos({ q: 'solo-next' }, { lane: 'solo' });
    expect(calls[3].signal.aborted).toBe(true);
    const [solo1Res, solo2Res] = await Promise.all([solo1, solo2]);
    expect(solo1Res.aborted).toBe(true);
    expect(solo2Res.aborted).toBe(true);
    calls[4].resolve(
      makeJsonResponse({
        ok: true,
        source: 'github-rest-search',
        meta: { page: 1, perPage: 20, totalCount: 1, cache: 'MISS', degraded: false },
        items: [{ fullName: 'solo/next' }],
      })
    );
    expect((await soloNext).items[0].fullName).toBe('solo/next');

    // 4) Two lanes sharing URL: cancel first (resolves promptly, fetch alive), then cancel final (aborts & cleans)
    const laneOne = client.fetchRepos({ q: 'two-lane' }, { lane: 'lane-1' });
    const laneTwo = client.fetchRepos({ q: 'two-lane' }, { lane: 'lane-2' });
    expect(calls).toHaveLength(6);
    client.cancelLane('lane-1');
    expect(calls[5].signal.aborted).toBe(false);
    expect(await laneOne).toMatchObject({ ok: false, aborted: true, stale: true, error: null });
    expect(client.getStats()).toMatchObject({
      inFlightCount: 1,
      activeSubscribers: 1,
      activeLaneSubscribers: 1,
    });

    client.cancelLane('lane-2');
    client.cancelAll(); // idempotent cleanup
    expect(calls[5].signal.aborted).toBe(true);
    expect(await laneTwo).toMatchObject({ ok: false, aborted: true, stale: true, error: null });
    expect(client.getStats()).toMatchObject({
      inFlightCount: 0,
      activeSubscribers: 0,
      activeLaneSubscribers: 0,
    });

    // 5) Same lane + external AbortSignal on first subscriber preserves sibling subscriber cleanly
    const extAbort = new AbortController();
    const extFirst = client.fetchRepos({ q: 'same-lane-ext' }, { lane: 'ext', signal: extAbort.signal });
    const extSecond = client.fetchRepos({ q: 'same-lane-ext' }, { lane: 'ext' });
    expect(calls).toHaveLength(7);

    extAbort.abort();
    expect(calls[6].signal.aborted).toBe(false);
    expect(await extFirst).toMatchObject({ ok: false, aborted: true, stale: false, error: null });

    calls[6].resolve(
      makeJsonResponse({
        ok: true,
        source: 'github-rest-search',
        meta: { page: 1, perPage: 20, totalCount: 1, cache: 'MISS', degraded: false },
        items: [{ fullName: 'ext/survivor' }],
      })
    );
    const extSecondRes = await extSecond;
    expect(extSecondRes.ok).toBe(true);
    expect(extSecondRes.items[0].fullName).toBe('ext/survivor');
    expect(client.getStats()).toMatchObject({
      inFlightCount: 0,
      activeSubscribers: 0,
      activeLaneSubscribers: 0,
    });
  });

  it('propagates L1_STALE_FALLBACK metadata without locking degraded responses in fresh cache', async () => {
    let attempt = 0;
    const fetchSpy = vi.fn(async () => {
      attempt++;
      if (attempt === 1) {
        return makeJsonResponse({
          ok: true,
          source: 'github-rest-search',
          meta: {
            perPage: 20,
            totalCount: 5,
            hasNextPage: false,
            endCursor: null,
            hasPreviousPage: false,
            startCursor: null,
            graphqlCost: null,
            cache: 'L1_STALE_FALLBACK',
            degraded: true,
            generatedAt: '2026-12-06T00:00:00.000Z',
          },
          items: [{ id: 'i1', number: 10, title: 'Cached stale issue' }],
        });
      }
      return makeJsonResponse({
        ok: true,
        source: 'github-rest-search',
        meta: {
          perPage: 20,
          totalCount: 5,
          hasNextPage: false,
          endCursor: null,
          hasPreviousPage: false,
          startCursor: null,
          graphqlCost: null,
          cache: 'MISS',
          degraded: false,
          generatedAt: '2026-12-06T00:01:00.000Z',
        },
        items: [{ id: 'i1', number: 10, title: 'Fresh recovered issue' }],
      });
    });

    const client = createHubApiClient({ fetchImpl: fetchSpy, nowFn: () => fakeNowMs });

    const staleRes = await client.fetchIssues({ category: 'help-wanted' });
    expect(staleRes.ok).toBe(true);
    expect(staleRes.isStaleFallback).toBe(true);
    expect(staleRes.degraded).toBe(true);
    expect(staleRes.meta.cache).toBe('L1_STALE_FALLBACK');
    expect(staleRes.fromClientCache).toBe(false);

    // Next call must NOT serve degraded payload out of fresh client cache
    const recoveredRes = await client.fetchIssues({ category: 'help-wanted' });
    expect(recoveredRes.ok).toBe(true);
    expect(recoveredRes.isStaleFallback).toBe(false);
    expect(recoveredRes.degraded).toBe(false);
    expect(recoveredRes.items[0].title).toBe('Fresh recovered issue');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('normalizes malformed JSON, invalid payload shape, backend 400 errors, and network failures cleanly', async () => {
    let mode = 'bad-json';
    const fetchSpy = vi.fn(async () => {
      if (mode === 'bad-json') {
        return new Response('<html>502 Bad Gateway</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      if (mode === 'missing-items') {
        return makeJsonResponse({ ok: true, source: 'github-rest-search', meta: {} });
      }
      if (mode === 'bad-params') {
        return makeJsonResponse(
          {
            ok: false,
            error: {
              code: 'INVALID_PARAMETER',
              message: 'Search query cannot contain GitHub search qualifiers.',
              retryAfterSeconds: null,
              degraded: false,
            },
          },
          { status: 400 }
        );
      }
      throw new TypeError('Failed to fetch');
    });

    const client = createHubApiClient({ fetchImpl: fetchSpy, nowFn: () => fakeNowMs });

    const r1 = await client.fetchRepos({ q: 'a' });
    expect(r1.ok).toBe(false);
    expect(r1.error.code).toBe('INVALID_RESPONSE');
    expect(client.getCooldownState().active).toBe(false);

    mode = 'missing-items';
    const r2 = await client.fetchRepos({ q: 'b' });
    expect(r2.ok).toBe(false);
    expect(r2.error.code).toBe('INVALID_RESPONSE');

    mode = 'bad-params';
    const r3 = await client.fetchRepos({ q: 'org:vercel vite' });
    expect(r3.ok).toBe(false);
    expect(r3.status).toBe(400);
    expect(r3.error.code).toBe('INVALID_PARAMETER');
    expect(r3.error.degraded).toBe(false);

    mode = 'network-error';
    const r4 = await client.fetchRepos({ q: 'c' });
    expect(r4.ok).toBe(false);
    expect(r4.status).toBe(0);
    expect(r4.error.code).toBe('NETWORK_ERROR');
    expect(r4.error.degraded).toBe(true);
    expect(client.getCooldownState().active).toBe(false);
  });

  it('Batch 2B.2: prevents older requests from overwriting newer cached results and tracks bypassCache active stats accurately', async () => {
    const calls = [];
    const client = createHubApiClient({
      nowFn: () => fakeNowMs,
      fetchImpl: (url, init) =>
        new Promise((resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
          calls.push({ url, signal: init.signal, resolve });
        }),
    });

    const repoOk = (name) =>
      makeJsonResponse({
        ok: true,
        source: 'github-rest-search',
        meta: { page: 1, perPage: 20, totalCount: 1, cache: 'MISS', degraded: false },
        items: [{ fullName: name }],
      });

    // 1) Older normal + newer bypassCache: stats count both; newer settles 1st; older settles last -> cache retains newer & older callers still receive older
    const pOld1 = client.fetchRepos({ q: 'race-rev' }, { lane: 'laneA', bypassCache: false });
    const pNew1 = client.fetchRepos({ q: 'race-rev' }, { lane: 'laneB', bypassCache: true });
    expect(calls).toHaveLength(2);
    expect(client.getStats()).toMatchObject({
      cacheSize: 0,
      inFlightCount: 2,
      activeSubscribers: 2,
      activeLaneSubscribers: 2,
    });

    calls[1].resolve(repoOk('acme/newer-first'));
    const resNew1 = await pNew1;
    expect(resNew1.ok).toBe(true);
    expect(resNew1.items[0].fullName).toBe('acme/newer-first');
    expect(client.getStats()).toMatchObject({
      cacheSize: 1,
      inFlightCount: 1,
      activeSubscribers: 1,
      activeLaneSubscribers: 1,
    });

    calls[0].resolve(repoOk('acme/older-late'));
    const resOld1 = await pOld1;
    expect(resOld1.ok).toBe(true);
    expect(resOld1.items[0].fullName).toBe('acme/older-late');
    expect(client.getStats()).toMatchObject({
      cacheSize: 1,
      inFlightCount: 0,
      activeSubscribers: 0,
      activeLaneSubscribers: 0,
    });

    // Cache must retain acme/newer-first even when checked with clock unchanged
    const afterRace1 = await client.fetchRepos({ q: 'race-rev' }, { lane: 'reader' });
    expect(afterRace1.fromClientCache).toBe(true);
    expect(afterRace1.items[0].fullName).toBe('acme/newer-first');
    expect(calls).toHaveLength(2);

    // 2) Older settles 1st while newer bypassCache remains active: older must NOT populate cache; older callers get older; laneC coalesces onto active newer
    const pOld2 = client.fetchRepos({ q: 'race-fwd' }, { lane: 'laneA', bypassCache: false });
    const pNew2 = client.fetchRepos({ q: 'race-fwd' }, { lane: 'laneB', bypassCache: true });
    expect(calls).toHaveLength(4);

    calls[2].resolve(repoOk('acme/older-early'));
    const resOld2 = await pOld2;
    expect(resOld2.ok).toBe(true);
    expect(resOld2.items[0].fullName).toBe('acme/older-early');
    expect(client.getStats()).toMatchObject({
      cacheSize: 1, // unchanged from prior race-rev entry; race-fwd not cached yet
      inFlightCount: 1,
      activeSubscribers: 1,
      activeLaneSubscribers: 1,
    });

    const pCoalesced2 = client.fetchRepos({ q: 'race-fwd' }, { lane: 'laneC', bypassCache: false });
    expect(calls).toHaveLength(4); // joined pNew2 cleanly
    calls[3].resolve(repoOk('acme/newer-second'));
    const [resNew2, resCoalesced2] = await Promise.all([pNew2, pCoalesced2]);
    expect(resNew2.items[0].fullName).toBe('acme/newer-second');
    expect(resCoalesced2.items[0].fullName).toBe('acme/newer-second');

    const afterRace2 = await client.fetchRepos({ q: 'race-fwd' }, { lane: 'reader' });
    expect(afterRace2.fromClientCache).toBe(true);
    expect(afterRace2.items[0].fullName).toBe('acme/newer-second');

    // 3) Newer bypassCache is cancelled while older succeeds later -> policy permits older to cache safely cleanly
    const pOld3 = client.fetchRepos({ q: 'cancel-new' }, { lane: 'laneA', bypassCache: false });
    const pNew3 = client.fetchRepos({ q: 'cancel-new' }, { lane: 'laneB', bypassCache: true });
    expect(calls).toHaveLength(6);

    client.cancelLane('laneB');
    expect(calls[5].signal.aborted).toBe(true);
    expect(calls[4].signal.aborted).toBe(false);
    expect((await pNew3).aborted).toBe(true);
    expect(client.getStats()).toMatchObject({
      inFlightCount: 1,
      activeSubscribers: 1,
      activeLaneSubscribers: 1,
    });

    calls[4].resolve(repoOk('acme/older-survivor'));
    const resOld3 = await pOld3;
    expect(resOld3.ok).toBe(true);
    expect(resOld3.items[0].fullName).toBe('acme/older-survivor');
    expect((await client.fetchRepos({ q: 'cancel-new' }, { lane: 'reader' })).items[0].fullName).toBe(
      'acme/older-survivor'
    );

    // 4) Two bypassCache requests for same URL with reversed settlement order
    const pBypass1 = client.fetchRepos({ q: 'dual-bypass' }, { lane: 'laneA', bypassCache: true });
    const pBypass2 = client.fetchRepos({ q: 'dual-bypass' }, { lane: 'laneB', bypassCache: true });
    expect(calls).toHaveLength(8);
    expect(client.getStats()).toMatchObject({
      inFlightCount: 2,
      activeSubscribers: 2,
      activeLaneSubscribers: 2,
    });

    calls[7].resolve(repoOk('acme/bypass-2'));
    expect((await pBypass2).items[0].fullName).toBe('acme/bypass-2');
    calls[6].resolve(repoOk('acme/bypass-1'));
    const resBypass1 = await pBypass1;
    expect(resBypass1.ok).toBe(true);
    expect(resBypass1.items[0].fullName).toBe('acme/bypass-1');

    const afterDual = await client.fetchRepos({ q: 'dual-bypass' }, { lane: 'reader' });
    expect(afterDual.fromClientCache).toBe(true);
    expect(afterDual.items[0].fullName).toBe('acme/bypass-2');

    // 5) Overlapping bypassCache requests cancelled one-by-one return all stats to zero cleanly
    const pCanA = client.fetchRepos({ q: 'cancel-both' }, { lane: 'laneA', bypassCache: false });
    const pCanB = client.fetchRepos({ q: 'cancel-both' }, { lane: 'laneB', bypassCache: true });
    client.cancelLane('laneA');
    expect(client.getStats()).toMatchObject({
      inFlightCount: 1,
      activeSubscribers: 1,
      activeLaneSubscribers: 1,
    });
    client.cancelLane('laneB');
    expect((await Promise.all([pCanA, pCanB])).every((r) => r.aborted)).toBe(true);
    expect(client.getStats()).toMatchObject({
      inFlightCount: 0,
      activeSubscribers: 0,
      activeLaneSubscribers: 0,
    });
  });

  it('Stage 4: distinguishes OFFLINE, NETWORK_ERROR, TIMEOUT, caller cancellation, HTML error pages, and post-failure recovery', async () => {
    vi.useFakeTimers();

    // 1) Client timeout -> 504 TIMEOUT (distinct from caller AbortSignal abort)
    let callIdx = 0;
    const clientTimeout = createHubApiClient({
      nowFn: () => Date.now(),
      requestTimeoutMs: 50,
      fetchImpl: (_url, init) => {
        callIdx += 1;
        if (callIdx === 1) {
          return new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
            );
          });
        }
        return Promise.resolve(
          makeJsonResponse({
            ok: true,
            source: 'github-rest-search',
            meta: { page: 1, perPage: 20, totalCount: 1, cache: 'MISS', degraded: false },
            items: [{ fullName: 'acme/recovered-after-timeout' }],
          })
        );
      },
    });

    const pTimeout = clientTimeout.fetchRepos({ q: 'timeout-case' });
    await vi.advanceTimersByTimeAsync(60);
    const timeoutRes = await pTimeout;
    expect(timeoutRes.ok).toBe(false);
    expect(timeoutRes.aborted).toBe(false);
    expect(timeoutRes.status).toBe(504);
    expect(timeoutRes.error.code).toBe('TIMEOUT');
    expect(clientTimeout.getCooldownState().active).toBe(false);

    // Retry after timeout recovers cleanly and populates fresh cache
    const recoveredTimeout = await clientTimeout.fetchRepos({ q: 'timeout-case' });
    expect(recoveredTimeout.ok).toBe(true);
    expect(recoveredTimeout.items[0].fullName).toBe('acme/recovered-after-timeout');

    // Caller AbortSignal still returns aborted: true instead of TIMEOUT
    const callerCtrl = new AbortController();
    const slowAbortClient = createHubApiClient({
      nowFn: () => Date.now(),
      requestTimeoutMs: 500,
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () =>
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
          );
        }),
    });
    const pAbort = slowAbortClient.fetchRepos({ q: 'caller-abort' }, { signal: callerCtrl.signal });
    callerCtrl.abort();
    const abortedRes = await pAbort;
    expect(abortedRes.aborted).toBe(true);
    expect(abortedRes.error).toBeNull();

    // 2) Offline vs unreachable NETWORK_ERROR classification
    const netClient = createHubApiClient({
      nowFn: () => Date.now(),
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const origOnLineDesc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    try {
      const offlineRes = await netClient.fetchRepos({ q: 'offline-case' });
      expect(offlineRes.ok).toBe(false);
      expect(offlineRes.status).toBe(0);
      expect(offlineRes.error.code).toBe('OFFLINE');
    } finally {
      if (origOnLineDesc) {
        Object.defineProperty(navigator, 'onLine', origOnLineDesc);
      } else {
        Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
      }
    }

    const unreachableRes = await netClient.fetchRepos({ q: 'unreachable-case' });
    expect(unreachableRes.ok).toBe(false);
    expect(unreachableRes.status).toBe(0);
    expect(unreachableRes.error.code).toBe('NETWORK_ERROR');

    // 3) HTML 502 error page and HTML 200 SPA fallback detection
    const htmlClient = createHubApiClient({
      nowFn: () => Date.now(),
      fetchImpl: async (url) => {
        if (url.includes('502')) {
          return new Response('<html><body>502 Bad Gateway</body></html>', {
            status: 502,
            headers: { 'content-type': 'text/html' },
          });
        }
        if (url.includes('504')) {
          return new Response('FUNCTION_INVOCATION_TIMEOUT', {
            status: 504,
            headers: { 'content-type': 'text/plain' },
          });
        }
        return new Response('<!DOCTYPE html><html></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    });

    const html502 = await htmlClient.fetchRepos({ q: '502' });
    expect(html502.ok).toBe(false);
    expect(html502.status).toBe(502);
    expect(html502.error.code).toBe('UPSTREAM_ERROR');
    expect(html502.error.message).toContain('HTML');

    const text504 = await htmlClient.fetchRepos({ q: '504' });
    expect(text504.ok).toBe(false);
    expect(text504.status).toBe(504);
    expect(text504.error.code).toBe('UPSTREAM_TIMEOUT');

    const html200 = await htmlClient.fetchRepos({ q: 'spa-fallback' });
    expect(html200.ok).toBe(false);
    expect(html200.status).toBe(502);
    expect(html200.error.code).toBe('INVALID_RESPONSE');
    expect(html200.error.message).toContain('HTML');

    vi.useRealTimers();
  });

  it('keeps Subscriber B active on a coalesced request until client timeout when Subscriber A aborts', async () => {
    vi.useFakeTimers();
    try {
      const signals = [];
      const fetchSpy = vi.fn((_url, init) => {
        signals.push(init.signal);
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        });
      });

      const client = createHubApiClient({
        fetchImpl: fetchSpy,
        nowFn: () => Date.now(),
        requestTimeoutMs: 200,
      });

      const ctrlA = new AbortController();
      const ctrlB = new AbortController();

      const pA = client.fetchRepos({ q: 'coalesce-timeout' }, { lane: 'laneA', signal: ctrlA.signal });
      const pB = client.fetchRepos({ q: 'coalesce-timeout' }, { lane: 'laneB', signal: ctrlB.signal });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(client.getStats()).toMatchObject({
        inFlightCount: 1,
        activeSubscribers: 2,
        activeLaneSubscribers: 2,
      });

      await vi.advanceTimersByTimeAsync(50);
      ctrlA.abort();

      const resA = await pA;
      expect(resA).toMatchObject({ ok: false, aborted: true, stale: false, error: null });
      expect(signals[0].aborted).toBe(false);
      expect(client.getStats()).toMatchObject({
        inFlightCount: 1,
        activeSubscribers: 1,
        activeLaneSubscribers: 1,
      });

      await vi.advanceTimersByTimeAsync(150);
      const resB = await pB;
      expect(signals[0].aborted).toBe(true);
      expect(resB.ok).toBe(false);
      expect(resB.aborted).toBe(false);
      expect(resB.status).toBe(504);
      expect(resB.error.code).toBe('TIMEOUT');
      expect(client.getStats()).toMatchObject({
        inFlightCount: 0,
        activeSubscribers: 0,
        activeLaneSubscribers: 0,
      });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cleans up request timers and external AbortSignal listeners across success, timeout, and caller cancellation', async () => {
    vi.useFakeTimers();
    try {
      const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');

      // 1) Success cleanup
      const okCtrl = new AbortController();
      const okAddSpy = vi.spyOn(okCtrl.signal, 'addEventListener');
      const okRemSpy = vi.spyOn(okCtrl.signal, 'removeEventListener');

      const clientOk = createHubApiClient({
        nowFn: () => Date.now(),
        requestTimeoutMs: 500,
        fetchImpl: () =>
          new Promise((resolve) => {
            setTimeout(
              () =>
                resolve(
                  makeJsonResponse({
                    ok: true,
                    source: 'github-rest-search',
                    meta: { page: 1, perPage: 20, totalCount: 1, cache: 'MISS', degraded: false },
                    items: [{ fullName: 'acme/clean-ok' }],
                  })
                ),
              20
            );
          }),
      });

      const okPending = clientOk.fetchRepos({ q: 'clean-success' }, { signal: okCtrl.signal });
      await vi.advanceTimersByTimeAsync(20);
      const okRes = await okPending;
      expect(okRes.ok).toBe(true);
      expect(okAddSpy).toHaveBeenCalledTimes(1);
      expect(okRemSpy).toHaveBeenCalledTimes(1);
      expect(okRemSpy.mock.calls[0][1]).toBe(okAddSpy.mock.calls[0][1]);
      expect(clearTimeoutSpy).toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      expect(clientOk.getStats()).toMatchObject({ inFlightCount: 0, activeSubscribers: 0, activeLaneSubscribers: 0 });

      // 2) Timeout cleanup
      const toCtrl = new AbortController();
      const toAddSpy = vi.spyOn(toCtrl.signal, 'addEventListener');
      const toRemSpy = vi.spyOn(toCtrl.signal, 'removeEventListener');

      const clientTimeout = createHubApiClient({
        nowFn: () => Date.now(),
        requestTimeoutMs: 500,
        fetchImpl: (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => {
              reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
            });
          }),
      });

      const clearBeforeTo = clearTimeoutSpy.mock.calls.length;
      const toPending = clientTimeout.fetchRepos({ q: 'clean-timeout' }, { signal: toCtrl.signal });
      await vi.advanceTimersByTimeAsync(500);
      const toRes = await toPending;
      expect(toRes.status).toBe(504);
      expect(toRes.error.code).toBe('TIMEOUT');
      expect(toAddSpy).toHaveBeenCalledTimes(1);
      expect(toRemSpy).toHaveBeenCalledTimes(1);
      expect(toRemSpy.mock.calls[0][1]).toBe(toAddSpy.mock.calls[0][1]);
      expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThan(clearBeforeTo);
      expect(vi.getTimerCount()).toBe(0);
      expect(clientTimeout.getStats()).toMatchObject({ inFlightCount: 0, activeSubscribers: 0, activeLaneSubscribers: 0 });

      // 3) Caller cancellation cleanup
      const cancelCtrl = new AbortController();
      const cancelAddSpy = vi.spyOn(cancelCtrl.signal, 'addEventListener');
      const cancelRemSpy = vi.spyOn(cancelCtrl.signal, 'removeEventListener');
      const clearBeforeCancel = clearTimeoutSpy.mock.calls.length;

      const cancelPending = clientTimeout.fetchRepos({ q: 'clean-cancel' }, { signal: cancelCtrl.signal });
      cancelCtrl.abort();
      const cancelRes = await cancelPending;
      await Promise.resolve();
      expect(cancelRes.aborted).toBe(true);
      expect(cancelAddSpy).toHaveBeenCalledTimes(1);
      expect(cancelRemSpy).toHaveBeenCalledTimes(1);
      expect(cancelRemSpy.mock.calls[0][1]).toBe(cancelAddSpy.mock.calls[0][1]);
      expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThan(clearBeforeCancel);
      expect(vi.getTimerCount()).toBe(0);
      expect(clientTimeout.getStats()).toMatchObject({ inFlightCount: 0, activeSubscribers: 0, activeLaneSubscribers: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('prevents a late 200 OK from clearing or overwriting an already-recorded 429 cooldown', async () => {
    let resolveSlowOk;
    const fetchSpy = vi.fn((url) => {
      if (url.includes('slow-ok')) {
        return new Promise((resolve) => {
          resolveSlowOk = resolve;
        });
      }
      if (url.includes('hit-429')) {
        return Promise.resolve(
          makeJsonResponse(
            {
              ok: false,
              error: {
                code: 'RATE_LIMITED',
                message: 'GitHub Search rate limit reached.',
                retryAfterSeconds: 90,
                degraded: true,
              },
            },
            { status: 429, headers: { 'Retry-After': '90' } }
          )
        );
      }
      return Promise.resolve(
        makeJsonResponse({
          ok: true,
          source: 'github-rest-search',
          meta: { page: 1, perPage: 20, totalCount: 0, cache: 'MISS', degraded: false },
          items: [],
        })
      );
    });

    const client = createHubApiClient({ fetchImpl: fetchSpy, nowFn: () => fakeNowMs });

    const pSlowOk = client.fetchRepos({ q: 'slow-ok' }, { lane: 'laneA' });
    const pRateLimited = client.fetchRepos({ q: 'hit-429' }, { lane: 'laneB' });

    const limitRes = await pRateLimited;
    expect(limitRes.ok).toBe(false);
    expect(limitRes.status).toBe(429);
    expect(client.getCooldownState()).toMatchObject({
      active: true,
      retryAfterSeconds: 90,
      status: 429,
      code: 'RATE_LIMITED',
    });

    // Late 200 OK resolves afterwards -> delivers its own payload without clearing or resetting cooldown
    resolveSlowOk(
      makeJsonResponse({
        ok: true,
        source: 'github-rest-search',
        meta: { page: 1, perPage: 20, totalCount: 1, cache: 'MISS', degraded: false },
        items: [{ fullName: 'acme/late-ok' }],
      })
    );

    const lateOkRes = await pSlowOk;
    expect(lateOkRes.ok).toBe(true);
    expect(lateOkRes.items[0].fullName).toBe('acme/late-ok');
    expect(client.getCooldownState()).toMatchObject({
      active: true,
      retryAfterSeconds: 90,
      status: 429,
      code: 'RATE_LIMITED',
    });

    // Uncached follow-up remains blocked locally by active 90s cooldown without firing another fetch
    const blockedRes = await client.fetchRepos({ q: 'still-blocked' }, { lane: 'laneC' });
    expect(blockedRes.ok).toBe(false);
    expect(blockedRes.fromCooldown).toBe(true);
    expect(blockedRes.error.retryAfterSeconds).toBe(90);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('Batch 7: exposes partial-response flags, never caches L1_STALE_FALLBACK in client cache, and redacts token strings in errors', async () => {
    const fetchSpy = vi
      .fn()
      // 1. L1_STALE_FALLBACK incomplete payload -> must NOT enter 120s fresh client cache
      .mockResolvedValueOnce(
        makeJsonResponse({
          ok: true,
          source: 'github-rest-search',
          meta: {
            perPage: 25,
            totalCount: 1,
            incompleteResults: true,
            malformedItemCount: 1,
            partialResponse: true,
            cache: 'L1_STALE_FALLBACK',
            degraded: true,
          },
          items: [{ id: 'a/b#1', number: 1, title: 'Fallback issue' }],
        })
      )
      // 2. Subsequent call hits network cleanly because stale fallback wasn't client-cached
      .mockResolvedValueOnce(
        makeJsonResponse({
          ok: true,
          source: 'github-rest-search',
          meta: {
            perPage: 25,
            totalCount: 1,
            incompleteResults: false,
            malformedItemCount: 0,
            partialResponse: false,
            cache: 'MISS',
            degraded: false,
          },
          items: [{ id: 'a/b#1', number: 1, title: 'Recovered fresh issue' }],
        })
      )
      // 3. 401/403 upstream message accidentally containing token string -> sanitized cleanly
      .mockResolvedValueOnce(
        makeJsonResponse(
          {
            ok: false,
            error: {
              code: 'UPSTREAM_ERROR',
              message: 'Rejected credential ghp_LeakedSecretTokenValue999 on upstream call',
            },
          },
          { status: 403 }
        )
      );

    const client = createHubApiClient({ fetchImpl: fetchSpy, nowFn: () => fakeNowMs });
    const staleRes = await client.fetchIssues({ repo: 'a/b' });
    expect(staleRes.ok).toBe(true);
    expect(staleRes.isStaleFallback).toBe(true);
    expect(staleRes.isPartialResponse).toBe(true);
    expect(staleRes.incompleteResults).toBe(true);
    expect(staleRes.malformedItemCount).toBe(1);

    const recoveredRes = await client.fetchIssues({ repo: 'a/b' });
    expect(recoveredRes.ok).toBe(true);
    expect(recoveredRes.fromClientCache).toBe(false);
    expect(recoveredRes.isPartialResponse).toBe(false);
    expect(recoveredRes.items[0].title).toBe('Recovered fresh issue');

    const errRes = await client.fetchIssues({ repo: 'c/d' });
    expect(errRes.ok).toBe(false);
    expect(errRes.error.message).toContain('[REDACTED]');
    expect(errRes.error.message).not.toContain('ghp_LeakedSecretTokenValue999');
  });
});
