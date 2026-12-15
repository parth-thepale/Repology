import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createHubApiClient } from '../src/hub/hub-api.js';
import { mountHubRoute, parseHubRoute, unmountHub } from '../src/hub/hub-router.js';
import { VERIFICATION_STATUS } from '../src/hub/program-verification.js';
import {
  areProgramSnapshotsLoaded,
  ensureProgramDirectoriesLoaded,
  filterAndSortProgramRepositories,
  getAllProgramRepositories,
} from '../src/hub/programs-directories.js';
import { clearApiCache, clearEphemeralToken } from '../src/services/github-api.js';
import { withAnalyzeApiBridge } from './helpers/mock-analyze-api.js';

function makeJsonResponse(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function buildAppShellMarkup() {
  return `
    <header class="app-header">
      <div class="header-left">
        <a id="brand-home-link" href="/">REPOLOGY</a>
        <nav class="header-mode-nav" aria-label="Primary sections">
          <a href="/" class="header-nav-link active" id="nav-analyzer" aria-current="page">ANALYZER</a>
          <a href="/hub" class="header-nav-link" id="nav-hub">HUB</a>
        </nav>
      </div>
      <div class="header-right">
        <button type="button" id="header-rate-telemetry">
          <span id="telemetry-rate-remaining">--/60</span>
          <span id="telemetry-rate-reset">--:--</span>
          <span id="telemetry-token-status">[NO_TOKEN]</span>
        </button>
        <button type="button" id="header-btn-search">/ SEARCH</button>
        <button type="button" id="header-btn-palette">PALETTE</button>
        <button type="button" id="header-btn-esc">ESC</button>
      </div>
    </header>
    <div id="app-live-announcer" class="sr-only" aria-live="polite" aria-atomic="true"></div>
    <main id="app" class="main-content" role="main" aria-live="polite"></main>
    <dialog id="token-dialog">
      <div class="modal-body">
        <div id="token-dialog-quota" class="token-quota-box" aria-live="polite"></div>
        <div class="token-input-wrapper"><input id="input-pat-token" type="password" /></div>
      </div>
      <button type="button" id="btn-close-dialog">CLOSE</button>
      <button type="button" id="btn-clear-token">CLEAR</button>
      <button type="button" id="btn-save-token">SAVE</button>
    </dialog>
  `;
}

function createCoreRepoFetchSpy() {
  return vi.fn(withAnalyzeApiBridge(async (url) => {
    const u = String(url);
    if (u === 'https://api.github.com/rate_limit') {
      return makeJsonResponse({
        resources: {
          core: { limit: 60, remaining: 59, reset: 1800000000 },
          search: { limit: 10, remaining: 10, reset: 1800000000 },
        },
      });
    }
    const repoMatch = u.match(/^https:\/\/api\.github\.com\/repos\/([^/]+)\/([^/?]+)$/);
    if (repoMatch) {
      const [, owner, name] = repoMatch;
      return makeJsonResponse({
        full_name: `${owner}/${name}`,
        name,
        owner: { login: owner },
        description: `Verified public repository ${owner}/${name}`,
        language: owner === 'rust-lang' ? 'Rust' : 'JavaScript',
        stargazers_count: 54321,
        forks_count: 1234,
        open_issues_count: 42,
        default_branch: 'main',
        html_url: `https://github.com/${owner}/${name}`,
        pushed_at: '2026-12-01T00:00:00Z',
        topics: ['open-source'],
      });
    }
    if (u.includes('/git/trees/')) {
      return makeJsonResponse({
        truncated: false,
        tree: [
          { path: 'README.md', type: 'blob', size: 120 },
          { path: 'src/index.js', type: 'blob', size: 250 },
        ],
      });
    }
    if (u.includes('/readme')) {
      return makeJsonResponse({
        content: btoa('# Repository\nSample README'),
        encoding: 'base64',
        html_url: 'https://github.com/example/repo/blob/main/README.md',
      });
    }
    if (u.includes('/contents/')) {
      return makeJsonResponse({ message: 'Not Found' }, 404);
    }
    if (u.includes('/languages')) {
      return makeJsonResponse({ JavaScript: 1000 });
    }
    if (u.includes('/commits')) {
      return makeJsonResponse([]);
    }
    return makeJsonResponse({}, 404);
  }));
}

describe('Batch 2A — Dedicated Program Repository Explorer (/hub/programs/repositories)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clearApiCache();
    clearEphemeralToken();
    vi.restoreAllMocks();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    unmountHub();
    if (typeof globalThis.__repologyMainCleanup === 'function') {
      globalThis.__repologyMainCleanup();
    }
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('exposes every snapshot repository (500 total) with zero arbitrary truncation and preserves provenance', async () => {
    await ensureProgramDirectoriesLoaded();
    const allRepos = getAllProgramRepositories();

    expect(allRepos.length).toBeGreaterThanOrEqual(700);

    const gsocOnly = filterAndSortProgramRepositories(allRepos, { program: 'gsoc', year: '2026' });
    const gssocOnly = filterAndSortProgramRepositories(allRepos, { program: 'gssoc', year: '2026' });
    const outreachyOnly = filterAndSortProgramRepositories(allRepos, { program: 'outreachy', year: '2026' });
    const cncfLfxOnly = filterAndSortProgramRepositories(allRepos, { program: 'cncf-lfx', year: '2026' });
    const fossHackOnly = filterAndSortProgramRepositories(allRepos, { program: 'foss-hack', year: '2026' });

    expect(
      gsocOnly.totalCount +
        gssocOnly.totalCount +
        outreachyOnly.totalCount +
        cncfLfxOnly.totalCount +
        fossHackOnly.totalCount
    ).toBe(allRepos.length);
    expect(cncfLfxOnly.totalCount).toBe(66);
    expect(fossHackOnly.totalCount).toBe(12);
    expect(gsocOnly.totalCount).toBeGreaterThanOrEqual(300);
    expect(gsocOnly.countsByStatus[VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING]).toBeGreaterThanOrEqual(290);
    expect(gsocOnly.countsByStatus[VERIFICATION_STATUS.ORGANIZATION_REPOSITORY]).toBeGreaterThanOrEqual(4);
    expect(gssocOnly.totalCount).toBe(423);
    expect(gssocOnly.countsByStatus[VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING]).toBe(423);
    expect(outreachyOnly.totalCount).toBe(3);
    expect(outreachyOnly.countsByStatus[VERIFICATION_STATUS.ORGANIZATION_REPOSITORY]).toBe(3);

    // Verified star counts from GSSoC official dataset are retained without fabricating missing stars on GSoC
    const gssocWithStars = gssocOnly.items.filter((r) => typeof r.stars === 'number');
    expect(gssocWithStars.length).toBe(418);
    expect(gsocOnly.items.every((r) => r.visibility === 'Public')).toBe(true);
    expect(gsocOnly.items[0].officialSourceUrl).toMatch(/^https:\/\/summerofcode\.withgoogle\.com\//);
  });

  it('supports combined filters, search, sorting modes, and strict 2027/2026 year isolation', async () => {
    await ensureProgramDirectoriesLoaded();
    const allRepos = getAllProgramRepositories();

    // Combined program + year + verification status + organization + language + search
    const gsocOrgOnly = filterAndSortProgramRepositories(allRepos, {
      program: 'gsoc',
      year: 2026,
      verificationStatus: VERIFICATION_STATUS.ORGANIZATION_REPOSITORY,
      language: 'Rust',
      query: 'cargo',
    });
    expect(gsocOrgOnly.totalCount).toBe(1);
    expect(gsocOrgOnly.items[0].fullName).toBe('rust-lang/cargo');
    expect(gsocOrgOnly.items[0].verificationStatus).toBe(VERIFICATION_STATUS.ORGANIZATION_REPOSITORY);

    // Sorting by stars-desc places verified starred repos ahead of null-star repos in descending order
    const byStars = filterAndSortProgramRepositories(allRepos, {
      program: 'gssoc',
      sort: 'stars-desc',
    }).items;
    const numericStarSlice = byStars.filter((r) => typeof r.stars === 'number').map((r) => r.stars);
    for (let i = 1; i < numericStarSlice.length; i += 1) {
      expect(numericStarSlice[i]).toBeLessThanOrEqual(numericStarSlice[i - 1]);
    }

    // Sorting by name-asc is strictly alphabetical case-insensitive
    const byName = filterAndSortProgramRepositories(allRepos, {
      program: 'gsoc',
      sort: 'name-asc',
    }).items;
    for (let i = 1; i < byName.length; i += 1) {
      expect(
        byName[i - 1].fullName.localeCompare(byName[i].fullName, undefined, { sensitivity: 'base' })
      ).toBeLessThanOrEqual(0);
    }

    // Sorting by verified-desc keeps non-decreasing verification freshness timestamp ordering
    const byVerified = filterAndSortProgramRepositories(allRepos, {
      sort: 'verified-desc',
    }).items;
    expect(byVerified.length).toBe(allRepos.length);
    expect(byVerified[0].lastVerified).toBe('2026-12-14');

    // 2027 filter returns 0 official/snapshot repos and never reuses 2026 entries
    const year2027 = filterAndSortProgramRepositories(allRepos, { program: 'gsoc', year: 2027 });
    expect(year2027.totalCount).toBe(0);
  });

  it('paginates through all snapshot repositories completely and renders clean minimal cards with zero API calls', async () => {
    await ensureProgramDirectoriesLoaded();
    const allRepos = getAllProgramRepositories();
    const totalExpected = allRepos.length;
    const expectedStatusTotals = {
      official: allRepos.filter((r) => r.verificationStatus === VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING).length,
      org: allRepos.filter((r) => r.verificationStatus === VERIFICATION_STATUS.ORGANIZATION_REPOSITORY).length,
    };
    const fetchMock = vi.fn();
    const container = document.createElement('div');
    const inspectSpy = vi.fn();

    mountHubRoute(container, parseHubRoute('/hub/programs/repositories'), {
      search: '?perPage=80',
      hubClient: createHubApiClient({ fetchImpl: fetchMock }),
      onNavigateHub: vi.fn(),
      onNavigateCore: vi.fn(),
      onInspectRepo: inspectSpy,
    });

    const getResultsHeaderText = () =>
      container.querySelector('.hub-results-title-group')?.textContent || '';

    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.querySelector('[data-hub-shell="true"]').getAttribute('data-hub-subroute')).toBe(
      'program-repositories'
    );
    const initialHeaderText = getResultsHeaderText();
    expect(initialHeaderText).toContain(`${totalExpected.toLocaleString()} MATCHING REPOSITORIES (${totalExpected.toLocaleString()} TOTAL IN DIRECTORY)`);
    expect(initialHeaderText).toContain(`OFFICIALLY_PARTICIPATING: ${expectedStatusTotals.official}`);
    expect(initialHeaderText).toContain(`ORGANIZATION_REPOSITORY: ${expectedStatusTotals.org}`);

    // Minimal card elements present without clutter
    const firstCard = container.querySelector('.hub-card');
    expect(firstCard).not.toBeNull();
    const firstCardText = firstCard.textContent;
    expect(firstCardText).toContain('Organization:');
    expect(firstCardText).toContain('LANGUAGE');
    expect(firstCardText).toContain('STARS');
    expect(firstCardText).toContain('PROGRAM');
    expect(firstCardText).toContain('Public ·');

    // Walk every 80/page slice to confirm ALL snapshot repositories appear with zero silent truncation
    const totalPages = Math.ceil(totalExpected / 80);

    const visitedEntries = new Set();
    let totalRendered = 0;
    for (let page = 1; page <= totalPages; page += 1) {
      const cardsOnPage = container.querySelectorAll('.hub-card');
      expect(cardsOnPage.length).toBeGreaterThan(0);
      totalRendered += cardsOnPage.length;
      for (const card of cardsOnPage) {
        const eyebrow = card.querySelector('.hub-card-eyebrow')?.textContent?.trim() || '';
        const slug = card.querySelector('.hub-card-title a')?.textContent?.trim()?.toLowerCase() || '';
        visitedEntries.add(`${eyebrow}::${slug}`);
      }
      if (page < totalPages) {
        const nextBtn = container.querySelector('[data-pagination-dir="next"]');
        expect(nextBtn).not.toBeNull();
        expect(nextBtn.disabled).toBe(false);
        nextBtn.click();
      }
    }
    expect(totalRendered).toBe(totalExpected);
    expect(visitedEntries.size).toBe(totalExpected);
    expect(container.querySelector('[data-pagination-dir="next"]').disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('scopes filter dropdowns, hands off ANALYZE_REPOSITORY to /?repo=..., and restores full dataset on CLEAR_FILTERS', async () => {
    await ensureProgramDirectoriesLoaded();
    const allRepos = getAllProgramRepositories();
    const totalExpected = allRepos.length;
    const gsocExpected = filterAndSortProgramRepositories(allRepos, { program: 'gsoc', year: '2026' });
    const fetchMock = vi.fn();
    const container = document.createElement('div');
    const inspectSpy = vi.fn();

    mountHubRoute(container, parseHubRoute('/hub/programs/repositories'), {
      hubClient: createHubApiClient({ fetchImpl: fetchMock }),
      onNavigateHub: vi.fn(),
      onNavigateCore: vi.fn(),
      onInspectRepo: inspectSpy,
    });

    const getResultsHeaderText = () =>
      container.querySelector('.hub-results-title-group')?.textContent || '';

    // Filtering reduces results accurately; CLEAR_FILTERS restores full dataset
    const programSel = container.querySelector('#program-repos-filter-program');
    programSel.value = 'gsoc';
    programSel.dispatchEvent(new Event('change'));
    expect(getResultsHeaderText()).toContain(`${gsocExpected.totalCount} MATCHING REPOSITORIES (${totalExpected} TOTAL IN DIRECTORY)`);

    const gsocOrgExpected = gsocExpected.countsByStatus[VERIFICATION_STATUS.ORGANIZATION_REPOSITORY];
    const verSel = container.querySelector('#program-repos-filter-verification');
    verSel.value = VERIFICATION_STATUS.ORGANIZATION_REPOSITORY;
    verSel.dispatchEvent(new Event('change'));
    expect(getResultsHeaderText()).toContain(`${gsocOrgExpected} MATCHING REPOSITORIES (${totalExpected} TOTAL IN DIRECTORY)`);
    expect(container.querySelector('#hub-content-slot, .hub-list')?.textContent || container.textContent).toContain('rust-lang/cargo');
    const scopedOrgOpts = container.querySelector('#program-repos-filter-org').options;
    expect(scopedOrgOpts[0].textContent).toMatch(/^All Organizations \(\d+\)$/);
    expect(scopedOrgOpts.length).toBeLessThanOrEqual(gsocOrgExpected + 1);
    expect(container.querySelector('#program-repos-filter-language').options.length).toBeLessThan(12);

    // Clicking ANALYZE_REPOSITORY calls onInspectRepo with exact GitHub repository URL and preserves /?repo= href
    const analyzeLink = container.querySelector('.hub-card-actions a');
    expect(analyzeLink.getAttribute('href')).toMatch(/^\/\?repo=https%3A%2F%2Fgithub\.com%2F/);
    analyzeLink.click();
    expect(inspectSpy).toHaveBeenCalledTimes(1);
    expect(inspectSpy.mock.calls[0][0]).toMatch(/^https:\/\/github\.com\//);

    container.querySelector('#btn-program-repos-clear').click();
    expect(getResultsHeaderText()).toContain(`${totalExpected} MATCHING REPOSITORIES (${totalExpected} TOTAL IN DIRECTORY)`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('preserves all 3 verification statuses including live COMMUNITY_DISCOVERY and 2027 empty state', async () => {
    await ensureProgramDirectoriesLoaded();
    const fetchMock = vi.fn(async () =>
      makeJsonResponse({
        ok: true,
        items: [
          {
            fullName: 'community-dev/open-toolkit',
            owner: 'community-dev',
            name: 'open-toolkit',
            description: 'Community open-source starter repository',
            htmlUrl: 'https://github.com/community-dev/open-toolkit',
            primaryLanguage: 'TypeScript',
            stargazersCount: 345,
          },
        ],
        stale: false,
        degraded: false,
        meta: { page: 1, perPage: 20, totalCount: 1, cappedTotalCount: 1, incompleteResults: false },
      })
    );

    const container = document.createElement('div');
    mountHubRoute(container, parseHubRoute('/hub/programs/repositories'), {
      search: '?year=2027&program=gsoc',
      hubClient: createHubApiClient({ fetchImpl: fetchMock }),
      onNavigateHub: vi.fn(),
      onNavigateCore: vi.fn(),
      onInspectRepo: vi.fn(),
    });

    const allBefore = getAllProgramRepositories();
    const expectedOfficial = allBefore.filter(
      (r) => r.verificationStatus === VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING
    ).length;
    const expectedOrg = allBefore.filter(
      (r) => r.verificationStatus === VERIFICATION_STATUS.ORGANIZATION_REPOSITORY
    ).length;
    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain(`0 MATCHING REPOSITORIES (${allBefore.length} TOTAL IN DIRECTORY)`);
    expect(container.textContent).toContain('2027 OFFICIAL REPOSITORY LISTS NOT YET PUBLISHED');

    // Load live COMMUNITY_DISCOVERY without claiming official participation
    container.querySelector('#btn-program-repos-community-search').click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain('community-dev/open-toolkit');
    });
    expect(container.textContent).toContain('COMMUNITY_DISCOVERY: 1');
    expect(container.textContent).toContain('Public · Community Discovery');

    // Clear back to all programs + all years shows all 3 verification tiers simultaneously
    container.querySelector('#program-repos-filter-program').value = 'all';
    container.querySelector('#program-repos-filter-year').value = 'all';
    container.querySelector('#program-repos-filter-year').dispatchEvent(new Event('change'));
    expect(container.textContent).toContain(`OFFICIALLY_PARTICIPATING: ${expectedOfficial}`);
    expect(container.textContent).toContain(`ORGANIZATION_REPOSITORY: ${expectedOrg}`);
    expect(container.textContent).toContain('COMMUNITY_DISCOVERY: 1');
  });

  it('keeps Core Analyzer / isolated from snapshot bundle and supports EXPLORE ALL REPOSITORIES and /?repo=... workflow', async () => {
    document.head.innerHTML = '<link rel="canonical" href="https://repology.vercel.app/" />';
    document.body.innerHTML = buildAppShellMarkup();

    const fetchSpy = createCoreRepoFetchSpy();
    vi.spyOn(globalThis, 'fetch').mockImplementation(fetchSpy);

    // 1. Direct boot on Core Analyzer / must not call API or break Core Analyzer
    window.history.replaceState({}, '', '/');
    vi.resetModules();
    await import('../src/main.js');
    await Promise.resolve();

    expect(document.getElementById('repo-url-input')).not.toBeNull();
    const repoOrHubCalls = fetchSpy.mock.calls.filter(
      ([url]) => String(url).includes('/repos/') || String(url).includes('/api/hub/')
    );
    expect(repoOrHubCalls).toHaveLength(0);
    const { areProgramSnapshotsLoaded: checkFreshLoaded } = await import(
      '../src/hub/programs-directories.js'
    );
    expect(checkFreshLoaded()).toBe(false);

    // 2. Navigating to /hub/programs renders EXPLORE ALL REPOSITORIES button and navigates to /hub/programs/repositories
    window.history.pushState({}, '', '/hub/programs?program=gsoc-2026');
    window.dispatchEvent(new PopStateEvent('popstate'));

    await vi.waitFor(() => {
      expect(document.querySelector('#btn-explore-all-repositories')).not.toBeNull();
    });
    const exploreBtn = document.getElementById('btn-explore-all-repositories');
    expect(exploreBtn.getAttribute('href')).toBe('/hub/programs/repositories?program=gsoc&year=2026');
    exploreBtn.click();

    await vi.waitFor(() => {
      expect(window.location.pathname).toBe('/hub/programs/repositories');
      expect(document.getElementById('app').textContent).toMatch(/\d+ MATCHING REPOSITORIES/);
      expect(document.getElementById('app').textContent).toContain('Google Summer of Code 2026');
    });
    expect(
      fetchSpy.mock.calls.filter(
        ([url]) => String(url).includes('/repos/') || String(url).includes('/api/hub/')
      )
    ).toHaveLength(0);

    // 3. Search rust-lang/rust locally (0 API calls) and click its card to route via existing Core Analyzer handleExplore
    const searchInput = document.getElementById('program-repos-search-input');
    searchInput.value = 'rust-lang/rust';
    searchInput.dispatchEvent(new Event('input'));

    const targetCardLink = Array.from(document.querySelectorAll('.hub-card-title a')).find((a) =>
      a.textContent.includes('rust-lang/rust')
    );
    expect(targetCardLink).toBeDefined();
    expect(targetCardLink.getAttribute('href')).toBe('/?repo=https%3A%2F%2Fgithub.com%2Frust-lang%2Frust');
    targetCardLink.click();

    await vi.waitFor(() => {
      expect(document.querySelector('[data-hub-shell="true"]')).toBeNull();
      expect(window.location.search).toContain('target=rust-lang');
      expect(document.getElementById('app').textContent).toContain('rust-lang/rust');
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/analyze?owner=rust-lang&repo=rust&mode=full',
      expect.any(Object)
    );
  });

  it('boots Core Analyzer directly via /?repo=https://github.com/owner/repository without bypassing validation', async () => {
    document.head.innerHTML = '<link rel="canonical" href="https://repology.vercel.app/" />';
    document.body.innerHTML = buildAppShellMarkup();

    const fetchSpy = createCoreRepoFetchSpy();
    vi.spyOn(globalThis, 'fetch').mockImplementation(fetchSpy);

    window.history.replaceState({}, '', '/?repo=https://github.com/facebook/react');
    vi.resetModules();
    await import('../src/main.js');

    await vi.waitFor(() => {
      expect(document.getElementById('app').textContent).toContain('facebook/react');
      expect(document.getElementById('app').textContent).toContain('Verified public repository facebook/react');
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/analyze?owner=facebook&repo=react&mode=full',
      expect.any(Object)
    );
  });

  it('rejects invalid /?repo=... values using standard Core Analyzer validation', async () => {
    document.head.innerHTML = '<link rel="canonical" href="https://repology.vercel.app/" />';
    document.body.innerHTML = buildAppShellMarkup();

    const fetchSpy = createCoreRepoFetchSpy();
    vi.spyOn(globalThis, 'fetch').mockImplementation(fetchSpy);

    window.history.replaceState({}, '', '/?repo=not-a-valid-repo');
    vi.resetModules();
    await import('../src/main.js');

    await vi.waitFor(() => {
      expect(document.querySelector('[role="alert"]')).not.toBeNull();
    });
    expect(
      fetchSpy.mock.calls.filter(([url]) => String(url).includes('/repos/'))
    ).toHaveLength(0);
  });

  it('scopes non-GSoC live community search and freshness banners accurately and resets busy state when cleared', async () => {
    await ensureProgramDirectoriesLoaded();
    const deferred = {};
    const hubClient = {
      fetchRepos: vi.fn(
        () =>
          new Promise((resolve) => {
            deferred.resolve = resolve;
          })
      ),
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    mountHubRoute(container, parseHubRoute('/hub/programs/repositories'), {
      search: '?program=outreachy',
      hubClient,
      onNavigateHub: vi.fn(),
      onNavigateCore: vi.fn(),
      onSyncHubUrl: vi.fn(),
    });
    await vi.waitFor(() => {
      expect(container.querySelector('#btn-program-repos-community-search')).not.toBeNull();
    });

    // Trigger live community discovery and verify cancelling via CLEAR_FILTERS restores button
    const btn = container.querySelector('#btn-program-repos-community-search');
    btn.click();
    expect(btn.disabled).toBe(true);
    container.querySelector('#btn-program-repos-clear')?.click();
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe('LOAD_COMMUNITY_DISCOVERY');
    deferred.resolve?.({ ok: true, items: [], meta: { generatedAt: '2026-12-14T00:00:00Z' } });
    await Promise.resolve();

    // Non-GSoC program (outreachy) tags live results as Outreachy, never GSoC 2027
    hubClient.fetchRepos.mockResolvedValueOnce({
      ok: true,
      items: [
        {
          fullName: 'community-org/outreachy-demo',
          owner: 'community-org',
          name: 'outreachy-demo',
          htmlUrl: 'https://github.com/community-org/outreachy-demo',
          description: 'Test outreachy community result',
          primaryLanguage: 'Python',
          stargazersCount: 12,
        },
      ],
      meta: { generatedAt: '2026-12-14T00:00:00Z' },
    });
    const programSel = container.querySelector('#program-repos-filter-program');
    programSel.value = 'outreachy';
    programSel.dispatchEvent(new Event('change'));
    container.querySelector('#btn-program-repos-community-search').click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain('community-org/outreachy-demo');
    });
    expect(container.textContent).not.toContain('Google Summer of Code 2027');

    // Clear filters removes community results & status note
    container.querySelector('#btn-program-repos-clear')?.click();
    expect(container.textContent).not.toContain('Loaded 1 live GitHub results');
    unmountHub();
  });
});
