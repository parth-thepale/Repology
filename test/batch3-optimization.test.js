import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  githubFetch,
  clearApiCache,
  clearEphemeralToken,
  setEphemeralToken,
  recordRateLimitHeaders,
  sessionRateLimit,
} from '../src/services/github-api.js';
import { analyzeRepository } from '../src/services/repository-service.js';
import { renderResults } from '../src/ui/render-results.js';
import { withAnalyzeApiBridge } from './helpers/mock-analyze-api.js';

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Batch 3: API Request Optimization, Shared Deduplication & LRU Cache', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clearApiCache();
    clearEphemeralToken();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    if (typeof globalThis.__repologyMainCleanup === 'function') {
      globalThis.__repologyMainCleanup();
    }
    document.body.innerHTML = '';
    localStorage.clear();
    sessionStorage.clear();
    clearApiCache();
    clearEphemeralToken();
    vi.restoreAllMocks();
  });

  it('shares concurrent authenticated requests carrying independent AbortSignals without cancelling active peers', async () => {
    setEphemeralToken('tok_shared_dedup_1');
    const deferred = createDeferred();
    let sharedFetchSignalAborted = false;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementationOnce((_url, init = {}) => {
      init.signal?.addEventListener('abort', () => {
        sharedFetchSignalAborted = true;
      });
      return deferred.promise;
    });

    const ac1 = new AbortController();
    const ac2 = new AbortController();

    const p1 = githubFetch('/repos/acme/shared-abort-safe', { signal: ac1.signal });
    const p2 = githubFetch('/repos/acme/shared-abort-safe', { signal: ac2.signal });

    // Only ONE network fetch is issued despite two distinct AbortSignals
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Caller 1 aborts; shared network request must stay alive for Caller 2
    ac1.abort();
    const res1 = await p1;
    expect(res1.ok).toBe(false);
    expect(res1.error.message).toContain('cancelled');
    expect(sharedFetchSignalAborted).toBe(false);

    // Network settles cleanly for Caller 2
    deferred.resolve(
      new Response(JSON.stringify({ id: 77, full_name: 'acme/shared-abort-safe', private: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    const res2 = await p2;
    expect(res2.ok).toBe(true);
    expect(res2.data.id).toBe(77);

    // Next call hits cache rather than re-fetching
    const res3 = await githubFetch('/repos/acme/shared-abort-safe');
    expect(res3.ok).toBe(true);
    expect(res3.isCacheHit).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('aborts the shared network fetch once ALL independent callers abort and cleanly allows retries', async () => {
    setEphemeralToken('tok_shared_all_abort_1');
    let abortedFirst = false;
    let callCount = 0;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init = {}) => {
      callCount += 1;
      if (callCount === 1) {
        init.signal?.addEventListener('abort', () => {
          abortedFirst = true;
        });
        return new Promise(() => {});
      }
      return Promise.resolve(
        new Response(JSON.stringify({ id: 88, full_name: 'acme/all-aborted', private: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    });

    const ac1 = new AbortController();
    const ac2 = new AbortController();

    const p1 = githubFetch('/repos/acme/all-aborted', { signal: ac1.signal });
    const p2 = githubFetch('/repos/acme/all-aborted', { signal: ac2.signal });

    ac1.abort();
    expect(abortedFirst).toBe(false);

    ac2.abort();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(abortedFirst).toBe(true);
    expect(r1.ok).toBe(false);
    expect(r2.ok).toBe(false);

    const retry = await githubFetch('/repos/acme/all-aborted');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(retry.ok).toBe(true);
    expect(retry.data.id).toBe(88);
  });

  it('evicts in-memory cache using bounded LRU order rather than FIFO insertion order', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const m = String(url).match(/item-(\d+)/);
      const idx = m ? Number(m[1]) : 0;
      return Promise.resolve(
        new Response(JSON.stringify({ id: idx, private: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    });

    // Populate 40 entries (CACHE_MAX_ENTRIES)
    for (let i = 0; i < 40; i += 1) {
      await githubFetch(`/repos/org/item-${i}`, { bypassCache: false });
    }
    expect(fetchSpy).toHaveBeenCalledTimes(40);

    // Clear localStorage copy to test pure in-memory LRU eviction
    localStorage.clear();

    // Access item-0 so it becomes Most Recently Used; item-1 is now Least Recently Used
    const hit0 = await githubFetch('/repos/org/item-0');
    expect(hit0.isCacheHit).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(40);

    // Inserting item-40 must evict item-1 (LRU), keeping item-0 cached
    await githubFetch('/repos/org/item-40');
    expect(fetchSpy).toHaveBeenCalledTimes(41);

    const check0 = await githubFetch('/repos/org/item-0');
    expect(check0.isCacheHit).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(41);

    const check1 = await githubFetch('/repos/org/item-1');
    expect(check1.isCacheHit).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(42);
  });

  it('enforces persistence eligibility rules: skips raw text, /rate_limit, /issues, truncated/oversized trees, errors, and auth responses', async () => {
    const hugeTree = Array.from({ length: 505 }, (_, i) => ({ path: `src/f-${i}.js`, type: 'blob' }));

    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const u = String(url);
      if (u.endsWith('/rate_limit')) {
        return Promise.resolve(new Response(JSON.stringify({ resources: { core: { remaining: 59, limit: 60, reset: 1999999999 } } }), { status: 200 }));
      }
      if (u.includes('/issues')) {
        return Promise.resolve(new Response(JSON.stringify([{ number: 1, title: 'Issue' }]), { status: 200 }));
      }
      if (u.includes('/git/trees/truncated')) {
        return Promise.resolve(new Response(JSON.stringify({ tree: [{ path: 'a.js', type: 'blob' }], truncated: true }), { status: 200 }));
      }
      if (u.includes('/git/trees/huge')) {
        return Promise.resolve(new Response(JSON.stringify({ tree: hugeTree, truncated: false }), { status: 200 }));
      }
      if (u.includes('/readme')) {
        return Promise.resolve(new Response('# Raw Readme', { status: 200 }));
      }
      if (u.includes('/not-found')) {
        return Promise.resolve(new Response('{}', { status: 404 }));
      }
      return Promise.resolve(new Response(JSON.stringify({ full_name: 'org/public-meta', private: false }), { status: 200 }));
    });

    await githubFetch('/rate_limit', { bypassCache: true });
    await githubFetch('/repos/org/r/issues?state=open');
    await githubFetch('/repos/org/r/git/trees/truncated?recursive=1');
    await githubFetch('/repos/org/r/git/trees/huge?recursive=1');
    await githubFetch('/repos/org/r/readme', { asRawText: true });
    await githubFetch('/repos/org/not-found');
    await githubFetch('/repos/org/public-meta');

    setEphemeralToken('tok_no_persist_1');
    await githubFetch('/repos/org/auth-only-repo');

    const keys = Object.keys(localStorage).filter((k) => k.startsWith('repology_cache_v2_'));
    expect(keys).toEqual(['repology_cache_v2_https://api.github.com/repos/org/public-meta:json']);
  });

  it('eliminates redundant root /contents calls in analyzeRepository and strips unused calls in Compare mode', async () => {
    const calledUrls = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(withAnalyzeApiBridge((url) => {
      const u = String(url);
      calledUrls.push(u);
      if (u.endsWith('/repos/org/full-opt')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              name: 'full-opt',
              full_name: 'org/full-opt',
              owner: { login: 'org' },
              private: false,
              default_branch: 'main',
              size: 100,
              stargazers_count: 50,
              forks_count: 5,
              open_issues_count: 2,
              pushed_at: new Date().toISOString(),
            }),
            { status: 200 }
          )
        );
      }
      if (u.includes('/git/trees/main')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              truncated: false,
              tree: [
                { path: 'README.md', type: 'blob', size: 30 },
                { path: 'package.json', type: 'blob', size: 120 },
                { path: 'src', type: 'tree' },
                { path: 'src/index.js', type: 'blob', size: 40 },
              ],
            }),
            { status: 200 }
          )
        );
      }
      if (u.includes('/contents/package.json')) {
        return Promise.resolve(new Response(JSON.stringify({ name: 'full-opt', scripts: { dev: 'vite' }, dependencies: { vite: '^6.0.0' } }), { status: 200 }));
      }
      if (u.includes('/contents?ref=main')) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              { name: 'README.md', path: 'README.md', type: 'file', size: 30 },
              { name: 'package.json', path: 'package.json', type: 'file', size: 120 },
            ]),
            { status: 200 }
          )
        );
      }
      if (u.includes('/readme')) {
        return Promise.resolve(new Response('# Full Opt', { status: 200 }));
      }
      if (u.includes('/languages')) {
        return Promise.resolve(new Response(JSON.stringify({ JavaScript: 100 }), { status: 200 }));
      }
      if (u.includes('/repos/org/compare-a') || u.includes('/repos/org/compare-b')) {
        const repoName = u.includes('compare-a') ? 'compare-a' : 'compare-b';
        return Promise.resolve(
          new Response(
            JSON.stringify({
              name: repoName,
              full_name: `org/${repoName}`,
              owner: { login: 'org' },
              private: false,
              default_branch: 'main',
              size: 120,
              stargazers_count: 100,
              forks_count: 10,
              open_issues_count: 3,
              pushed_at: new Date().toISOString(),
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    }));

    // 1. Full mode uses recursive tree root resolution and skips redundant root /contents call
    const fullRes = await analyzeRepository('org', 'full-opt');
    expect(fullRes.ok).toBe(true);
    expect(fullRes.data.detection.manifests).toContain('package.json');
    expect(calledUrls.some((u) => u.includes('/repos/org/full-opt/contents?ref=main'))).toBe(false);

    // 2. Compare mode skips /languages, /git/trees, CI workflow, and entry-point source fetches
    calledUrls.length = 0;
    const compareRes = await analyzeRepository('org', 'compare-a', undefined, { mode: 'compare' });
    expect(compareRes.ok).toBe(true);
    expect(compareRes.data.depData.prodCount).toBe(1);
    expect(calledUrls.some((u) => u.includes('/languages'))).toBe(false);
    expect(calledUrls.some((u) => u.includes('/git/trees/'))).toBe(false);
    expect(calledUrls.some((u) => u.includes('/src/index.js'))).toBe(false);
  });

  it('applies quota guards to Stage 4 package.json and Stage 5 .env requests and bounds burst concurrency', async () => {
    const calledEndpoints = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(withAnalyzeApiBridge((url) => {
      const u = String(url);
      calledEndpoints.push(u);
      if (u.endsWith('/repos/org/low-quota')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              name: 'low-quota',
              full_name: 'org/low-quota',
              owner: { login: 'org' },
              private: false,
              default_branch: 'main',
              size: 50,
              pushed_at: new Date().toISOString(),
            }),
            {
              status: 200,
              headers: {
                'content-type': 'application/json',
                'x-ratelimit-remaining': '2',
                'x-ratelimit-limit': '60',
                'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3000),
              },
            }
          )
        );
      }
      if (u.includes('/git/trees/main')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              truncated: false,
              tree: [
                { path: 'package.json', type: 'blob', size: 100 },
                { path: '.env.example', type: 'blob', size: 50 },
              ],
            }),
            { status: 200 }
          )
        );
      }
      if (u.includes('/readme')) {
        return Promise.resolve(new Response('# App', { status: 200 }));
      }
      if (u.includes('/languages')) {
        return Promise.resolve(new Response('{}', { status: 200 }));
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    }));

    // remaining=2 triggers Stage 4 package.json (<=2) and Stage 5 .env (<=4) quota guards
    const lowRes = await analyzeRepository('org', 'low-quota');
    expect(lowRes.ok).toBe(true);
    expect(calledEndpoints.some((u) => u.includes('package.json'))).toBe(false);
    expect(calledEndpoints.some((u) => u.includes('.env.example'))).toBe(false);
    expect(lowRes.data.manifestSkippedReason).toContain('Skipped package.json');
    expect(lowRes.data.envSkippedReason).toContain('Skipped .env.example');

    // Concurrency cap bounds concurrent in-flight non-/rate_limit fetches to <= 4
    vi.restoreAllMocks();
    clearApiCache();
    clearEphemeralToken();
    let currentInFlight = 0;
    let peakInFlight = 0;
    let startedCount = 0;
    const resolvers = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise((resolve) => {
          startedCount += 1;
          currentInFlight += 1;
          peakInFlight = Math.max(peakInFlight, currentInFlight);
          resolvers.push(() => {
            currentInFlight -= 1;
            resolve(new Response(JSON.stringify({ ok: true, private: false }), { status: 200 }));
          });
        })
    );

    const batch = Array.from({ length: 7 }, (_, i) => githubFetch(`/repos/org/conc-${i}`));
    await vi.waitFor(() => {
      expect(resolvers.length).toBe(4);
    });
    expect(peakInFlight).toBeLessThanOrEqual(4);

    await vi.waitFor(() => {
      while (resolvers.length > 0) {
        resolvers.shift()();
      }
      expect(startedCount).toBe(7);
    });
    await Promise.all(batch);
    expect(peakInFlight).toBeLessThanOrEqual(4);
    expect(sessionRateLimit.remaining).toBeNull();
  });

  it('allows retrying failed Issues requests in renderContribute and renderResults without permanently locking them out', async () => {
    let attempt = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/issues')) {
        attempt += 1;
        if (attempt === 1) {
          return Promise.resolve(new Response('Service Unavailable', { status: 503 }));
        }
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                number: 42,
                title: 'Fix retryable issues state',
                comments: 2,
                html_url: 'https://github.com/acme/demo/issues/42',
              },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const container = document.createElement('div');
    renderResults(container, {
      data: {
        owner: 'acme',
        repo: 'demo',
        defaultBranch: 'main',
        metadata: { has_issues: true, open_issues_count: 5, stargazers_count: 10, forks_count: 1 },
        detection: { manifests: [], lockfiles: [], ecosystems: [], rootFiles: [] },
        setupGuides: [],
        contents: [],
        treeEntries: [],
        languages: {},
        pulse: { status: 'nominal', label: 'ACTIVE', diffDays: 1, color: '#10B981' },
        explainer: { projectType: { label: 'Library' }, overviewExplanation: 'Test' },
        envData: { hasEnvFile: false, entries: [], secretCount: 0, totalCount: 0 },
        depData: { hasManifest: false, prodCount: 0, devCount: 0 },
      },
      onChangeRepo: () => {},
    });

    // First attempt via Contribute tab fails 503
    container.querySelector('#tab-contribute').click();
    await vi.waitFor(() => {
      expect(container.querySelector('#btn-retry-issues')).not.toBeNull();
    });
    expect(attempt).toBe(1);
    expect(container.querySelector('#roadmap-btn-scan-issues').style.display).not.toBe('none');

    // Retry via RETRY_ISSUES button succeeds on second attempt and locks out duplicate re-fetches once loaded
    container.querySelector('#btn-retry-issues').click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain('#42 Fix retryable issues state');
    });
    expect(attempt).toBe(2);

    // Subsequent tab activation must not re-fetch once succeeded
    container.querySelector('#tab-overview').click();
    container.querySelector('#tab-contribute').click();
    await Promise.resolve();
    expect(attempt).toBe(2);
  });
});
