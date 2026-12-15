import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import * as validationMod from '../api/_lib/validation.js';
import * as cacheMod from '../api/_lib/cache.js';
import * as rateLimitMod from '../api/_lib/rate-limit.js';
import * as githubMod from '../api/_lib/github.js';
import * as responseMod from '../api/_lib/response.js';

const {
  validateRepoSearchParams,
  validateIssueSearchParams,
  sanitizeSearchKeywords,
  validateRepoSlug,
  buildRepoCacheKey,
  buildIssueCacheKey,
  buildRepoSearchQuery,
  buildIssueSearchQuery,
  assertAllowedGitHubEndpoint,
  sanitizeHttpsUrl,
  MAX_QUERY_LENGTH,
  MAX_REPO_PAGE,
  MAX_REPO_PER_PAGE,
  MAX_ISSUE_PER_PAGE,
} = validationMod;
const { createMemoryCache, CACHE_TTLS } = cacheMod;
const {
  extractClientIp,
  parseRetryAfterSeconds,
  createIpRateLimiter,
  createUpstreamBudgetGuard,
} = rateLimitMod;
const {
  parseRateLimitHeaders,
  githubRequest,
} = githubMod;
const {
  CACHE_HEADERS,
  redactSensitiveText,
  jsonSuccess,
  jsonError,
  methodNotAllowed,
} = responseMod;

describe('Batch 0: Validation & SSRF Guards', () => {
  const fixedNow = Date.UTC(2026, 11, 6, 12, 0, 0);

  it('normalizes repository search defaults when query is empty vs non-empty', () => {
    const emptyRes = validateRepoSearchParams(new URLSearchParams(''), fixedNow);
    expect(emptyRes.ok).toBe(true);
    expect(emptyRes.data).toMatchObject({
      q: '',
      minStars: 100,
      activity: '90d',
      activityDate: '2026-09-07',
      sort: 'stars',
      order: 'desc',
      page: 1,
      perPage: 20,
      beginnerFriendly: false,
    });

    const queryRes = validateRepoSearchParams(new URLSearchParams('q=vite&language=typescript'), fixedNow);
    expect(queryRes.ok).toBe(true);
    expect(queryRes.data).toMatchObject({
      q: 'vite',
      language: 'TypeScript',
      minStars: 0,
      activity: 'any',
      activityDate: '',
      sort: 'best-match',
    });
  });

  it('rejects disallowed filters, unknown parameters, oversized queries, and pagination above 1,000 cap', () => {
    expect(validateRepoSearchParams('unknownParam=1').ok).toBe(false);
    expect(validateRepoSearchParams('language=Brainfuck').ok).toBe(false);
    expect(validateRepoSearchParams('topic=arbitrary-topic').ok).toBe(false);
    expect(validateRepoSearchParams('minStars=42').ok).toBe(false);
    expect(validateRepoSearchParams('activity=7d').ok).toBe(false);
    expect(validateRepoSearchParams('sort=random').ok).toBe(false);
    expect(validateRepoSearchParams('order=sideways').ok).toBe(false);
    expect(validateRepoSearchParams('beginnerFriendly=yes').ok).toBe(false);
    expect(validateRepoSearchParams(`perPage=${MAX_REPO_PER_PAGE + 1}`).ok).toBe(false);
    expect(validateRepoSearchParams(`page=${MAX_REPO_PAGE + 1}`).ok).toBe(false);
    expect(validateRepoSearchParams('page=34&perPage=30').ok).toBe(false);
    expect(validateRepoSearchParams(`q=${'a'.repeat(MAX_QUERY_LENGTH + 1)}`).ok).toBe(false);
  });

  it('rejects GitHub search qualifiers, negative qualifiers, and boolean overrides with clear errors', () => {
    const rejectedInputs = [
      'org:secret',
      'is:private',
      'is:public',
      'archived:true',
      'archived:false',
      '-is:public',
      '-archived:false',
      '-org:acme',
      '+is:private',
      'react org:secret',
      'react (-is:private)',
      'label:"good first issue"',
      '-label:"bug"',
      'repo:owner/secret',
      'stars:>100',
      'org:',
      'is:',
      'archived:',
      '-is:',
      'is::private',
      'react OR vite',
      'NOT archived',
      'foo AND bar',
      'react OR',
    ];

    for (const input of rejectedInputs) {
      const res = sanitizeSearchKeywords(input);
      expect(res.ok, `Expected "${input}" to be rejected`).toBe(false);
      expect(res.message).toBeTruthy();
      const repoParamRes = validateRepoSearchParams(new URLSearchParams({ q: input }), fixedNow);
      expect(repoParamRes.ok).toBe(false);
      expect(repoParamRes.error.code).toBe('INVALID_PARAMETER');
    }
  });

  it('preserves legitimate quoted phrases, mixed keywords, and normal non-qualifier punctuation', () => {
    expect(sanitizeSearchKeywords('"state management"')).toEqual({ ok: true, value: '"state management"' });
    expect(sanitizeSearchKeywords('  "react hooks"   typescript  ')).toEqual({
      ok: true,
      value: '"react hooks" typescript',
    });
    expect(sanitizeSearchKeywords('"react   hooks"   "next.js"')).toEqual({
      ok: true,
      value: '"react   hooks" "next.js"',
    });
    expect(sanitizeSearchKeywords('C++   C#  node.js  foo-bar  async/await  (v2.0)  hello, world!')).toEqual({
      ok: true,
      value: 'C++ C# node.js foo-bar async/await (v2.0) hello, world!',
    });
    expect(sanitizeSearchKeywords('std::vector tokio::sync')).toEqual({
      ok: true,
      value: 'std::vector tokio::sync',
    });
    expect(sanitizeSearchKeywords('Error: connection timeout')).toEqual({
      ok: true,
      value: 'Error: connection timeout',
    });
    expect(sanitizeSearchKeywords('react or vue not archived')).toEqual({
      ok: true,
      value: 'react or vue not archived',
    });
    expect(sanitizeSearchKeywords('foo - bar')).toEqual({
      ok: true,
      value: 'foo - bar',
    });
    expect(sanitizeSearchKeywords('   ')).toEqual({ ok: true, value: '' });
    expect(sanitizeSearchKeywords(null)).toEqual({ ok: true, value: '' });
  });

  it('rejects control characters, non-strings, oversized queries, and malformed quotes/parens', () => {
    expect(sanitizeSearchKeywords(12345).ok).toBe(false);
    expect(sanitizeSearchKeywords('bad\x00query').ok).toBe(false);
    expect(sanitizeSearchKeywords('bad\nquery').ok).toBe(false);
    expect(sanitizeSearchKeywords('bad\rquery').ok).toBe(false);
    expect(sanitizeSearchKeywords('bad\x7fquery').ok).toBe(false);
    expect(sanitizeSearchKeywords('a'.repeat(MAX_QUERY_LENGTH + 1)).ok).toBe(false);
    expect(sanitizeSearchKeywords('a'.repeat(MAX_QUERY_LENGTH)).ok).toBe(true);

    expect(sanitizeSearchKeywords('"unclosed phrase').ok).toBe(false);
    expect(sanitizeSearchKeywords('foo "unclosed').ok).toBe(false);
    expect(sanitizeSearchKeywords('""').ok).toBe(false);
    expect(sanitizeSearchKeywords('"   "').ok).toBe(false);
    expect(sanitizeSearchKeywords('"escaped\\"quote"').ok).toBe(false);
    expect(sanitizeSearchKeywords('(unbalanced').ok).toBe(false);
    expect(sanitizeSearchKeywords('break)out(').ok).toBe(false);
  });

  it('constructs server-controlled repository and issue queries exclusively through trusted builders', () => {
    const validRepoParams = validateRepoSearchParams(
      'q="state management" vite&language=typescript&topic=devtools&minStars=500&activity=30d&beginnerFriendly=true',
      fixedNow
    );
    expect(validRepoParams.ok).toBe(true);

    const repoQuery = buildRepoSearchQuery(validRepoParams.data);
    expect(repoQuery.ok).toBe(true);
    expect(repoQuery.query).toBe(
      'is:public archived:false language:TypeScript topic:devtools stars:>=500 pushed:>=2026-11-06 good-first-issues:>0 "state management" vite'
    );

    // Even if called directly with unvalidated q, trusted builders refuse qualifier injection
    expect(buildRepoSearchQuery({ q: '-archived:false' }).ok).toBe(false);
    expect(buildRepoSearchQuery({ q: 'is:private' }).ok).toBe(false);

    const validIssueParams = validateIssueSearchParams(
      'q="error handling"&category=bug&language=rust&repo=tokio-rs/tokio&unassigned=true&activity=90d',
      fixedNow
    );
    expect(validIssueParams.ok).toBe(true);

    const issueQuery = buildIssueSearchQuery(validIssueParams.data);
    expect(issueQuery.ok).toBe(true);
    expect(issueQuery.query).toBe(
      'is:issue is:open is:public archived:false label:bug no:assignee language:Rust repo:tokio-rs/tokio updated:>=2026-09-07 "error handling"'
    );

    expect(buildIssueSearchQuery({ q: 'org:internal-org' }).ok).toBe(false);
    expect(buildIssueSearchQuery({ q: '-is:public' }).ok).toBe(false);
  });

  it('validates issue search parameters, repo slugs, and cursors', () => {
    const okRes = validateIssueSearchParams(
      'category=documentation&language=python&repo=fastapi/fastapi&unassigned=false&perPage=25&cursor=Y3Vyc29yOjIw',
      fixedNow
    );
    expect(okRes.ok).toBe(true);
    expect(okRes.data).toMatchObject({
      category: 'documentation',
      language: 'Python',
      repo: 'fastapi/fastapi',
      unassigned: false,
      perPage: 25,
      cursor: 'Y3Vyc29yOjIw',
      sort: 'updated',
    });

    expect(validateIssueSearchParams('category=invalid').ok).toBe(false);
    expect(validateIssueSearchParams(`perPage=${MAX_ISSUE_PER_PAGE + 1}`).ok).toBe(false);
    expect(validateIssueSearchParams('repo=owner/..').ok).toBe(false);
    expect(validateIssueSearchParams('repo=onlyowner').ok).toBe(false);
    expect(validateIssueSearchParams('cursor=bad$cursor!').ok).toBe(false);
    expect(validateIssueSearchParams('extra=1').ok).toBe(false);
    expect(validateRepoSlug('acme/tool.js').ok).toBe(true);
  });

  it('produces identical canonical cache keys regardless of parameter order or language casing', () => {
    const a = validateRepoSearchParams('sort=stars&language=typescript&q=CLI%20Tool', fixedNow);
    const b = validateRepoSearchParams('q=cli%20tool&language=TypeScript&sort=stars', fixedNow);
    expect(a.ok && b.ok).toBe(true);
    expect(a.data.cacheKey).toBe(b.data.cacheKey);
    expect(buildRepoCacheKey(a.data)).toBe(buildRepoCacheKey(b.data));

    const ia = validateIssueSearchParams('sort=comments&category=bug&language=RUST', fixedNow);
    const ib = validateIssueSearchParams('language=rust&category=bug&sort=comments', fixedNow);
    expect(ia.ok && ib.ok).toBe(true);
    expect(ia.data.cacheKey).toBe(ib.data.cacheKey);
    expect(buildIssueCacheKey(ia.data)).toBe(buildIssueCacheKey(ib.data));
  });

  it('blocks non-allowlisted or SSRF upstream GitHub endpoints (including removed /graphql) and non-HTTPS output URLs', () => {
    expect(assertAllowedGitHubEndpoint('https://api.github.com/search/repositories?q=vite').ok).toBe(true);
    expect(assertAllowedGitHubEndpoint('https://api.github.com/search/issues?q=is:issue').ok).toBe(true);
    expect(assertAllowedGitHubEndpoint('https://api.github.com/graphql').ok).toBe(false);
    expect(assertAllowedGitHubEndpoint('https://api.github.com/rate_limit').ok).toBe(false);
    expect(assertAllowedGitHubEndpoint('https://evil.com/search/repositories').ok).toBe(false);
    expect(assertAllowedGitHubEndpoint('https://api.github.com/repos/owner/private').ok).toBe(false);
    expect(assertAllowedGitHubEndpoint('https://api.github.com/search/../user').ok).toBe(false);
    expect(assertAllowedGitHubEndpoint('https://user:pass@api.github.com/search/repositories').ok).toBe(false);

    expect(sanitizeHttpsUrl('https://github.com/vitejs/vite')).toBe('https://github.com/vitejs/vite');
    expect(sanitizeHttpsUrl('http://github.com/vitejs/vite')).toBeNull();
    expect(sanitizeHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeHttpsUrl('https://user:pass@github.com/a/b')).toBeNull();
  });
});

describe('Batch 0: Instance-Local Cache Lifecycle & Coalescing', () => {
  it('separates fresh, stale, and expired entries and restricts stale reads to fallback path', () => {
    let now = 1_000_000;
    const cache = createMemoryCache({ maxEntries: 3, nowFn: () => now });

    expect(cache.set('k1', { ok: true, items: [1] }, { freshMs: 5_000, staleMs: 15_000 })).toBe(true);
    expect(cache.inspect('k1')).toBe('fresh');
    expect(cache.getFresh('k1')?.data.items).toEqual([1]);

    // Move into stale window
    now += 6_000;
    expect(cache.inspect('k1')).toBe('stale');
    expect(cache.getFresh('k1')).toBeNull();
    expect(cache.getStaleFallback('k1')?.status).toBe('stale');

    // Move past stale window (expired)
    now += 10_000;
    expect(cache.inspect('k1')).toBe('expired');
    expect(cache.getStaleFallback('k1')).toBeNull();
    expect(cache.size()).toBe(0);
  });

  it('evicts oldest entry when maxEntries is reached and refuses to cache errors', () => {
    let now = 1000;
    const cache = createMemoryCache({ maxEntries: 2, nowFn: () => now });

    expect(cache.set('err', { ok: false, error: {} }, CACHE_TTLS.repos)).toBe(false);
    expect(cache.size()).toBe(0);

    cache.set('a', { ok: true, id: 'a' }, CACHE_TTLS.repos);
    cache.set('b', { ok: true, id: 'b' }, CACHE_TTLS.repos);
    // Touch 'a' so 'b' becomes LRU
    expect(cache.getFresh('a')?.data.id).toBe('a');
    cache.set('c', { ok: true, id: 'c' }, CACHE_TTLS.repos);

    expect(cache.size()).toBe(2);
    expect(cache.getFresh('b')).toBeNull();
    expect(cache.getFresh('a')?.data.id).toBe('a');
    expect(cache.getFresh('c')?.data.id).toBe('c');
  });

  it('coalesces concurrent identical in-flight calls and cleans up after failure', async () => {
    const cache = createMemoryCache();
    let executions = 0;

    const factory = async () => {
      executions += 1;
      await new Promise((r) => setTimeout(r, 10));
      return { ok: true, count: executions };
    };

    const [r1, r2, r3] = await Promise.all([
      cache.coalesce('same-key', factory),
      cache.coalesce('same-key', factory),
      cache.coalesce('same-key', factory),
    ]);

    expect(executions).toBe(1);
    expect(r1).toEqual(r2);
    expect(r2).toEqual(r3);

    await expect(
      cache.coalesce('err-key', async () => {
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');

    const retried = await cache.coalesce('err-key', async () => ({ ok: true, recovered: true }));
    expect(retried.recovered).toBe(true);
  });
});

describe('Batch 0: Best-Effort Rate Limiter & Upstream Budget Cooldown', () => {
  it('extracts client IPs safely and enforces bounded per-instance IP windows', () => {
    const req = new Request('https://example.com/api/hub/repos', {
      headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.1' },
    });
    expect(extractClientIp(req)).toBe('203.0.113.10');
    expect(extractClientIp(new Request('https://example.com'))).toBe('unknown');

    let now = 50_000;
    const limiter = createIpRateLimiter({ maxRequests: 2, windowMs: 10_000, maxTrackedIps: 2, nowFn: () => now });

    expect(limiter.check('1.1.1.1').allowed).toBe(true);
    expect(limiter.check('1.1.1.1').allowed).toBe(true);
    const blocked = limiter.check('1.1.1.1');
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(10);
    expect(blocked.scope).toBe('instance-best-effort');

    // Window expiry resets counter
    now += 10_001;
    expect(limiter.check('1.1.1.1').allowed).toBe(true);
  });

  it('enforces 8/min default local REST budget and honors full upstream Retry-After and reset headers', () => {
    let now = 1_700_000_000_000;
    expect(parseRetryAfterSeconds('45', now)).toBe(45);
    expect(parseRetryAfterSeconds(new Date(now + 30_000).toUTCString(), now)).toBe(30);
    expect(parseRetryAfterSeconds('invalid', now)).toBeNull();

    const defaultGuard = createUpstreamBudgetGuard({ nowFn: () => now });
    expect(defaultGuard.getState('rest-search').maxPerMin).toBe(8);

    const guard = createUpstreamBudgetGuard({ restSearchPerMin: 2, lowWaterRemaining: 2, nowFn: () => now });

    // Local per-minute dispatch budget
    expect(guard.check('rest-search').allowed).toBe(true);
    guard.consume('rest-search');
    guard.consume('rest-search');
    expect(guard.check('rest-search').allowed).toBe(false);
    expect(guard.check('rest-search').reason).toBe('instance-budget-exhausted');

    // Advance past 60s window
    now += 61_000;
    expect(guard.check('rest-search').allowed).toBe(true);

    // Secondary rate limit with longer Retry-After (900s) is preserved faithfully (never shortened to 120s)
    guard.recordResponse('rest-search', {
      status: 429,
      headers: new Headers({ 'retry-after': '900' }),
      apiMessage: 'You have exceeded a secondary rate limit.',
    });
    const cooldownState = guard.getState('rest-search');
    expect(cooldownState.inCooldown).toBe(true);
    expect(cooldownState.cooldownSecondsRemaining).toBe(900);
    expect(cooldownState.reason).toBe('secondary-rate-limit');

    // Low water remaining triggers emergency cooldown up to x-ratelimit-reset
    const lowWaterGuard = createUpstreamBudgetGuard({ restSearchPerMin: 8, lowWaterRemaining: 2, nowFn: () => now });
    lowWaterGuard.recordResponse('rest-search', {
      status: 200,
      headers: new Headers({
        'x-ratelimit-remaining': '2',
        'x-ratelimit-reset': String(Math.floor(now / 1000) + 42),
      }),
    });
    expect(lowWaterGuard.getState('rest-search').inCooldown).toBe(true);
    expect(lowWaterGuard.getState('rest-search').cooldownSecondsRemaining).toBe(42);
    expect(lowWaterGuard.getState('rest-search').reason).toBe('emergency-low-quota');
  });
});

describe('Batch 1: Tokenless GitHub Server Client (No Auth, Timeout, Retry, Rate-Limit Headers)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('operates without GITHUB_HUB_TOKEN, sends no Authorization header, and removes GraphQL client', async () => {
    expect(githubMod.getHubToken).toBeUndefined();
    expect(githubMod.githubGraphqlRequest).toBeUndefined();
    expect(rateLimitMod.upstreamBudgetGuard.getState('graphql')).toEqual(
      rateLimitMod.upstreamBudgetGuard.getState('rest-search')
    );

    const fetchSpy = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ total_count: 1, items: [] }), {
        status: 200,
        headers: { 'x-ratelimit-limit': '10', 'x-ratelimit-remaining': '9' },
      })
    );
    const guard = createUpstreamBudgetGuard();
    const res = await githubRequest('https://api.github.com/search/repositories?q=vite', {
      fetchImpl: fetchSpy,
      budgetGuard: guard,
    });
    expect(res.ok).toBe(true);
    expect(res.code).not.toBe('HUB_UNCONFIGURED');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][1].headers.has('Authorization')).toBe(false);
    expect(guard.getState('rest-search').windowCount).toBe(1);
  });

  it('performs at most 1 retry on 502/503 consuming budget per attempt, and skips retry on rate-limit signals or cooldown', async () => {
    let now = 1_700_000_000_000;
    const guard = createUpstreamBudgetGuard({ restSearchPerMin: 8, nowFn: () => now });
    const retryFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ total_count: 1, items: [] }), {
          status: 200,
          headers: { 'x-ratelimit-remaining': '8', 'x-ratelimit-limit': '10' },
        })
      );

    const okAfterRetry = await githubRequest('https://api.github.com/search/repositories?q=vite', {
      fetchImpl: retryFetch,
      budgetGuard: guard,
      sleepFn: async () => {},
      randomFn: () => 0.1,
      nowFn: () => now,
    });
    expect(okAfterRetry.ok).toBe(true);
    expect(retryFetch).toHaveBeenCalledTimes(2);
    expect(retryFetch.mock.calls[0][1].headers.has('Authorization')).toBe(false);
    // Both upstream attempts consumed local budget
    expect(guard.getState('rest-search').windowCount).toBe(2);

    // 503 with Retry-After must NOT retry and must engage cooldown
    const retryAfter503Fetch = vi.fn().mockResolvedValueOnce(
      new Response('Service Unavailable', {
        status: 503,
        headers: { 'retry-after': '180' },
      })
    );
    const guard503 = createUpstreamBudgetGuard({ restSearchPerMin: 8, nowFn: () => now });
    const res503 = await githubRequest('https://api.github.com/search/repositories?q=vite', {
      fetchImpl: retryAfter503Fetch,
      budgetGuard: guard503,
      sleepFn: async () => {},
      nowFn: () => now,
    });
    expect(res503.ok).toBe(false);
    expect(res503.status).toBe(502);
    expect(res503.retryAfterSeconds).toBe(180);
    expect(retryAfter503Fetch).toHaveBeenCalledTimes(1);
    expect(guard503.getState('rest-search').inCooldown).toBe(true);
    expect(guard503.getState('rest-search').cooldownSecondsRemaining).toBe(180);

    // 502 with x-ratelimit-remaining: 0 must NOT retry
    const exhausted502Fetch = vi.fn().mockResolvedValueOnce(
      new Response('Bad Gateway', {
        status: 502,
        headers: {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': String(Math.floor(now / 1000) + 55),
        },
      })
    );
    const guardExhausted = createUpstreamBudgetGuard({ restSearchPerMin: 8, nowFn: () => now });
    const resExhausted502 = await githubRequest('https://api.github.com/search/repositories?q=rust', {
      fetchImpl: exhausted502Fetch,
      budgetGuard: guardExhausted,
      sleepFn: async () => {},
      nowFn: () => now,
    });
    expect(resExhausted502.ok).toBe(false);
    expect(exhausted502Fetch).toHaveBeenCalledTimes(1);
    expect(guardExhausted.getState('rest-search').inCooldown).toBe(true);

    // 502 when local budget only had 1 slot remaining must NOT retry once exhausted
    const tightGuard = createUpstreamBudgetGuard({ restSearchPerMin: 1, nowFn: () => now });
    const singleSlotFetch = vi.fn().mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }));
    const tightRes = await githubRequest('https://api.github.com/search/repositories?q=node', {
      fetchImpl: singleSlotFetch,
      budgetGuard: tightGuard,
      sleepFn: async () => {},
      nowFn: () => now,
    });
    expect(tightRes.ok).toBe(false);
    expect(singleSlotFetch).toHaveBeenCalledTimes(1);

    // 429 with long Retry-After (300s) must NOT retry and must preserve full 300s cooldown
    const limitFetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit.' }), {
        status: 429,
        headers: { 'retry-after': '300' },
      })
    );
    const limitGuard = createUpstreamBudgetGuard({ restSearchPerMin: 8, nowFn: () => now });
    const limitedRes = await githubRequest('https://api.github.com/search/repositories?q=react', {
      fetchImpl: limitFetch,
      budgetGuard: limitGuard,
      sleepFn: async () => {},
      nowFn: () => now,
    });
    expect(limitedRes.ok).toBe(false);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.code).toBe('SECONDARY_RATE_LIMIT');
    expect(limitedRes.retryAfterSeconds).toBe(300);
    expect(limitFetch).toHaveBeenCalledTimes(1);

    // Subsequent call 10s later short-circuits in cooldown with honest 290s remaining (not shortened to 120s)
    now += 10_000;
    const blockedRes = await githubRequest('https://api.github.com/search/repositories?q=go', {
      fetchImpl: limitFetch,
      budgetGuard: limitGuard,
      nowFn: () => now,
    });
    expect(blockedRes.ok).toBe(false);
    expect(blockedRes.status).toBe(429);
    expect(blockedRes.retryAfterSeconds).toBe(290);
    expect(limitFetch).toHaveBeenCalledTimes(1);

    // Timeout (AbortError) returns 504 immediately without retry
    const freshGuard = createUpstreamBudgetGuard({ nowFn: () => now });
    const abortErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });
    const timeoutFetch = vi.fn().mockRejectedValueOnce(abortErr);
    const timeoutRes = await githubRequest('https://api.github.com/search/repositories?q=rust', {
      fetchImpl: timeoutFetch,
      budgetGuard: freshGuard,
      nowFn: () => now,
    });
    expect(timeoutRes.ok).toBe(false);
    expect(timeoutRes.status).toBe(504);
    expect(timeoutRes.code).toBe('UPSTREAM_TIMEOUT');
    expect(timeoutFetch).toHaveBeenCalledTimes(1);

    // Total deadline budget prevents transient retry from pushing past serverless 10s limit
    let slowNow = 1_700_000_000_000;
    const budgetGuard = createUpstreamBudgetGuard({ restSearchPerMin: 8, nowFn: () => slowNow });
    const slow502Fetch = vi.fn(async () => {
      slowNow += 7100; // Leaves only 900ms under default 8000ms deadline (< 1200ms headroom)
      return new Response('Bad Gateway', { status: 502 });
    });
    const sleepSpy = vi.fn(async () => {});
    const boundedRes = await githubRequest('https://api.github.com/search/repositories?q=svelte', {
      fetchImpl: slow502Fetch,
      budgetGuard,
      sleepFn: sleepSpy,
      nowFn: () => slowNow,
    });
    expect(boundedRes.ok).toBe(false);
    expect(boundedRes.status).toBe(502);
    expect(slow502Fetch).toHaveBeenCalledTimes(1);
    expect(sleepSpy).not.toHaveBeenCalled();

    // Non-abort network exception also respects remaining deadline and skips retry when budget low
    let netNow = 1_700_000_050_000;
    const netGuard = createUpstreamBudgetGuard({ restSearchPerMin: 8, nowFn: () => netNow });
    const slowNetFetch = vi.fn(async () => {
      netNow += 7200;
      throw new TypeError('socket hang up');
    });
    const boundedNetRes = await githubRequest('https://api.github.com/search/repositories?q=solid', {
      fetchImpl: slowNetFetch,
      budgetGuard: netGuard,
      sleepFn: sleepSpy,
      nowFn: () => netNow,
    });
    expect(boundedNetRes.ok).toBe(false);
    expect(boundedNetRes.status).toBe(502);
    expect(boundedNetRes.code).toBe('UPSTREAM_ERROR');
    expect(slowNetFetch).toHaveBeenCalledTimes(1);
  });

  it('parses rate limit headers and avoids blaming token authentication on 401/403', async () => {
    const parsed = parseRateLimitHeaders(
      new Headers({
        'x-ratelimit-limit': '10',
        'x-ratelimit-remaining': '7',
        'x-ratelimit-reset': '1700001000',
        'x-ratelimit-resource': 'search',
        'retry-after': '20',
      })
    );
    expect(parsed).toEqual({
      limit: 10,
      remaining: 7,
      resetEpoch: 1700001000,
      resource: 'search',
      retryAfterSeconds: 20,
    });

    const guard = createUpstreamBudgetGuard();
    const res401 = await githubRequest('https://api.github.com/search/issues?q=is:issue', {
      fetchImpl: vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Requires authentication' }), { status: 401 })
      ),
      budgetGuard: guard,
    });
    expect(res401.ok).toBe(false);
    expect(res401.code).toBe('UPSTREAM_ERROR');
    expect(res401.message.toLowerCase()).not.toContain('token');

    const res403Primary = await githubRequest('https://api.github.com/search/issues?q=is:issue', {
      fetchImpl: vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'API rate limit exceeded for 203.0.113.5' }), {
          status: 403,
          headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 50) },
        })
      ),
      budgetGuard: createUpstreamBudgetGuard(),
    });
    expect(res403Primary.ok).toBe(false);
    expect(res403Primary.status).toBe(429);
    expect(res403Primary.code).toBe('RATE_LIMITED');
    expect(res403Primary.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('aborts an in-flight hanging fetch via internal AbortController when timeout expires and cleans timers', async () => {
    vi.useFakeTimers();
    try {
      const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
      let capturedSignal = null;
      const hangingFetch = vi.fn((_url, init) => {
        capturedSignal = init.signal;
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        });
      });

      const guard = createUpstreamBudgetGuard({ restSearchPerMin: 8, nowFn: () => Date.now() });
      const pending = githubRequest('https://api.github.com/search/repositories?q=hanging', {
        fetchImpl: hangingFetch,
        budgetGuard: guard,
        timeoutMs: 4500,
        totalDeadlineMs: 8000,
        nowFn: () => Date.now(),
      });

      await vi.advanceTimersByTimeAsync(4400);
      expect(capturedSignal?.aborted).toBe(false);

      await vi.advanceTimersByTimeAsync(150);
      const res = await pending;
      expect(capturedSignal?.aborted).toBe(true);
      expect(res.ok).toBe(false);
      expect(res.status).toBe(504);
      expect(res.code).toBe('UPSTREAM_TIMEOUT');
      expect(hangingFetch).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      expect(clearTimeoutSpy).toHaveBeenCalled();

      // Clamped deadline (1800ms < 4500ms timeoutMs) aborts in-flight request at totalDeadlineMs
      let clampedSignal = null;
      const clampedPending = githubRequest('https://api.github.com/search/repositories?q=clamped', {
        fetchImpl: (_url, init) => {
          clampedSignal = init.signal;
          return new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => {
              reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
            });
          });
        },
        budgetGuard: createUpstreamBudgetGuard({ restSearchPerMin: 8, nowFn: () => Date.now() }),
        timeoutMs: 4500,
        totalDeadlineMs: 1800,
        nowFn: () => Date.now(),
      });

      await vi.advanceTimersByTimeAsync(1700);
      expect(clampedSignal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(150);
      const clampedRes = await clampedPending;
      expect(clampedSignal?.aborted).toBe(true);
      expect(clampedRes.status).toBe(504);
      expect(clampedRes.code).toBe('UPSTREAM_TIMEOUT');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops retrying once total deadline expires after retry/backoff and starts no additional attempt', async () => {
    vi.useFakeTimers();
    try {
      // Case A: Backoff starts with headroom (>= 1200ms), sleep overruns total 8s deadline -> loop top returns without starting attempt 1
      let clockMs = 1_700_000_000_000;
      const overrunFetch = vi.fn(async () => {
        clockMs += 6400;
        return new Response('Bad Gateway', { status: 502 });
      });
      const overrunSleep = vi.fn(async (ms) => {
        clockMs += ms + 1400; // Crosses 8000ms deadline during backoff
      });

      const overrunRes = await githubRequest('https://api.github.com/search/repositories?q=overrun', {
        fetchImpl: overrunFetch,
        budgetGuard: createUpstreamBudgetGuard({ restSearchPerMin: 8, nowFn: () => clockMs }),
        timeoutMs: 4500,
        totalDeadlineMs: 8000,
        sleepFn: overrunSleep,
        randomFn: () => 0, // deterministic 250ms backoff
        nowFn: () => clockMs,
      });

      expect(overrunSleep).toHaveBeenCalledTimes(1);
      expect(overrunSleep).toHaveBeenCalledWith(250);
      expect(overrunFetch).toHaveBeenCalledTimes(1); // No attempt 1 started after deadline elapsed
      expect(overrunRes.ok).toBe(false);
      expect(overrunRes.status).toBe(502);
      expect(overrunRes.code).toBe('UPSTREAM_ERROR');

      // Case B: Attempt 0 returns 502 at 6400ms, 250ms backoff runs, attempt 1 hangs -> clamped 1350ms aborts at exactly 8000ms and stops
      let attemptCalls = 0;
      const attempt1Signals = [];
      const boundedFetch = vi.fn((_url, init) => {
        attemptCalls += 1;
        if (attemptCalls === 1) {
          return new Promise((resolve) => {
            setTimeout(() => resolve(new Response('Bad Gateway', { status: 502 })), 6400);
          });
        }
        attempt1Signals.push(init.signal);
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        });
      });

      const boundedPending = githubRequest('https://api.github.com/search/repositories?q=bounded-retry', {
        fetchImpl: boundedFetch,
        budgetGuard: createUpstreamBudgetGuard({ restSearchPerMin: 8, nowFn: () => Date.now() }),
        timeoutMs: 4500,
        totalDeadlineMs: 8000,
        randomFn: () => 0, // 250ms backoff
        nowFn: () => Date.now(),
      });

      await vi.advanceTimersByTimeAsync(6400); // Attempt 0 settles with 502 (1600ms left -> 250ms backoff leaves 1350ms >= 1200ms)
      await vi.advanceTimersByTimeAsync(250); // Backoff finishes, Attempt 1 starts with clamped 1350ms timeout
      expect(boundedFetch).toHaveBeenCalledTimes(2);
      expect(attempt1Signals[0].aborted).toBe(false);

      await vi.advanceTimersByTimeAsync(1349);
      expect(attempt1Signals[0].aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1); // Hits exact 8000ms total deadline

      const boundedRes = await boundedPending;
      expect(attempt1Signals[0].aborted).toBe(true);
      expect(boundedFetch).toHaveBeenCalledTimes(2); // No additional attempt after deadline
      expect(boundedRes.ok).toBe(false);
      expect(boundedRes.status).toBe(504);
      expect(boundedRes.code).toBe('UPSTREAM_TIMEOUT');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Batch 0: Response Helpers, Vercel Routing, & Handler Compatibility', () => {
  it('sets proper Cache-Control / CDN headers and redacts leaked tokens in errors', async () => {
    const repoResp = jsonSuccess({ ok: true, items: [] }, { cacheProfile: 'repos' });
    expect(repoResp.status).toBe(200);
    expect(repoResp.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(repoResp.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(repoResp.headers.get('Cache-Control')).toBe(CACHE_HEADERS.repos['Cache-Control']);
    expect(repoResp.headers.get('Vercel-CDN-Cache-Control')).toBe(
      CACHE_HEADERS.repos['Vercel-CDN-Cache-Control']
    );

    const errResp = jsonError({
      status: 503,
      code: 'UPSTREAM_AUTH_ERROR',
      message: 'Auth failed with Bearer github_pat_1234567890_secret and ghp_abcdefghijklmnopqrstuvwxyz1234567890',
      retryAfterSeconds: 30,
    });
    expect(errResp.status).toBe(503);
    expect(errResp.headers.get('Cache-Control')).toBe('private, no-store');
    expect(errResp.headers.get('Vercel-CDN-Cache-Control')).toBe('no-store');
    expect(errResp.headers.get('Retry-After')).toBe('30');
    const body = await errResp.json();
    expect(body.ok).toBe(false);
    expect(body.error.message).not.toContain('github_pat_');
    expect(body.error.message).not.toContain('ghp_');
    expect(redactSensitiveText('Bearer secret_tok_123')).toBe('[REDACTED]');

    const notAllowed = methodNotAllowed();
    expect(notAllowed.status).toBe(405);
    expect(notAllowed.headers.get('Allow')).toBe('GET');
  });

  it('excludes /api/* from vercel.json SPA rewrites while preserving SPA routes and helper isolation', async () => {
    const vercelConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../vercel.json'), 'utf-8'));
    expect(Array.isArray(vercelConfig.rewrites)).toBe(true);
    const spaRewrite = vercelConfig.rewrites.find((r) => r.destination === '/index.html');
    expect(spaRewrite).toBeDefined();

    const rewriteRegex = new RegExp(`^${spaRewrite.source}$`);

    // API & static assets MUST NOT match the SPA rewrite to /index.html
    expect(rewriteRegex.test('/api/hub/repos')).toBe(false);
    expect(rewriteRegex.test('/api/hub/issues')).toBe(false);
    expect(rewriteRegex.test('/api/_lib/cache.js')).toBe(false);
    expect(rewriteRegex.test('/api/unknown')).toBe(false);
    expect(rewriteRegex.test('/api')).toBe(false);
    expect(rewriteRegex.test('/assets/index-123.js')).toBe(false);
    expect(rewriteRegex.test('/robots.txt')).toBe(false);
    expect(rewriteRegex.test('/sitemap.xml')).toBe(false);

    // SPA routes MUST match /index.html rewrite
    expect(rewriteRegex.test('/')).toBe(true);
    expect(rewriteRegex.test('/hub')).toBe(true);
    expect(rewriteRegex.test('/hub/repos')).toBe(true);
    expect(rewriteRegex.test('/hub/issues')).toBe(true);
    expect(rewriteRegex.test('/api-docs')).toBe(true);

    // Helper modules reside strictly under api/_lib/ and export no Vercel HTTP handlers
    const libDir = path.resolve(__dirname, '../api/_lib');
    const libFiles = fs.readdirSync(libDir).filter((f) => f.endsWith('.js'));
    expect(libFiles.sort()).toEqual([
      'analyze-cache.js',
      'analyze-github.js',
      'analyze-service.js',
      'cache.js',
      'github.js',
      'rate-limit.js',
      'response.js',
      'validation.js',
    ]);

    const analyzeCacheMod = await import('../api/_lib/analyze-cache.js');
    const analyzeGithubMod = await import('../api/_lib/analyze-github.js');
    const analyzeServiceMod = await import('../api/_lib/analyze-service.js');

    for (const mod of [
      validationMod,
      cacheMod,
      rateLimitMod,
      githubMod,
      responseMod,
      analyzeCacheMod,
      analyzeGithubMod,
      analyzeServiceMod,
    ]) {
      expect(mod.default).toBeUndefined();
      expect(mod.GET).toBeUndefined();
      expect(mod.POST).toBeUndefined();
    }

    // Batch 1 endpoints reside under api/hub/ and export GET handlers only
    const hubDir = path.resolve(__dirname, '../api/hub');
    const hubFiles = fs.readdirSync(hubDir).filter((f) => f.endsWith('.js')).sort();
    expect(hubFiles).toEqual(['issues.js', 'repos.js']);
  });
});
