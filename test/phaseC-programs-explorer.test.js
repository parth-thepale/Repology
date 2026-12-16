import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PROGRAM_PRESETS, getProgramPreset, PROGRAMS_CATALOG_LAST_UPDATED } from '../src/hub/programs-catalog.js';
import {
  PROGRAM_DIRECTORIES,
  computeProgramStatus,
  ensureProgramDirectoriesLoaded,
  evaluateDirectoryFreshness,
  filterProgramDirectory,
  getDirectoryForProgram,
} from '../src/hub/programs-directories.js';
import { createHubApiClient } from '../src/hub/hub-api.js';
import { parseHubRoute, mountHubRoute, unmountHub } from '../src/hub/hub-router.js';
import { mountHubProgramsSection } from '../src/hub/hub-programs-view.js';
import { clearApiCache, clearEphemeralToken } from '../src/services/github-api.js';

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

describe('Phase C — Open Source Programs Explorer', () => {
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
    vi.useRealTimers();
  });

  it('maintains separate versioned metadata & directories and distinguishes GSoC from GSSoC honestly', async () => {
    await ensureProgramDirectoriesLoaded();
    const ids = PROGRAM_PRESETS.map((p) => p.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'gsoc-2027',
        'gssoc-2027',
        'gsoc-2026',
        'gssoc-2026',
        'hacktoberfest',
        'outreachy',
        'mlh-fellowship-2027',
        'season-of-kde-2027',
        'cncf-lfx-2027',
        'foss-hack-2027',
        'lfx-mentorship',
        'season-of-commits-2026',
        'cncf-lfx-2026',
        'foss-hack-2026',
      ])
    );
    expect(PROGRAMS_CATALOG_LAST_UPDATED).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const gsoc2027 = getProgramPreset('gsoc-2027');
    expect(gsoc2027.distinctProgramWarning).toContain('GirlScript Summer of Code (GSSoC)');
    expect(gsoc2027.distinctProgramWarning).toContain('separate');
    expect(gsoc2027.sourceUrls).toContain('https://summerofcode.withgoogle.com/');
    expect(gsoc2027.lastUpdated).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const gsoc2026Dir = getDirectoryForProgram('gsoc-2026');
    expect(gsoc2026Dir.cohort).toBe('2026');
    expect(gsoc2026Dir.totalKnownOrgs).toBe(184);
    expect(gsoc2026Dir.organizations.length).toBe(184);

    const gssoc2026Dir = getDirectoryForProgram('gssoc-2026');
    expect(gssoc2026Dir.cohort).toBe('2026');
    expect(gssoc2026Dir.totalKnownOrgs).toBe(423);
    expect(gssoc2026Dir.organizations.length).toBeGreaterThan(0);

    const hackDir = PROGRAM_DIRECTORIES.hacktoberfest;
    expect(hackDir.directoryAvailable).toBe(false);
    expect(hackDir.organizations).toEqual([]);
  });

  it('computes deterministic upcoming, applications-open, active, completed, and unavailable/outdated program states', () => {
    const gsoc = getProgramPreset('gsoc-2026');
    const outreachy = getProgramPreset('outreachy');
    const hacktoberfest = getProgramPreset('hacktoberfest');

    // Upcoming
    expect(computeProgramStatus(gsoc, Date.UTC(2026, 0, 5)).state).toBe('upcoming');
    expect(computeProgramStatus(hacktoberfest, Date.UTC(2026, 8, 15)).state).toBe('upcoming');
    expect(computeProgramStatus(outreachy, Date.UTC(2026, 6, 1)).state).toBe('upcoming');

    // Applications open & Active
    expect(computeProgramStatus(gsoc, Date.UTC(2026, 0, 25)).state).toBe('applications-open');
    expect(computeProgramStatus(gsoc, Date.UTC(2026, 5, 15)).state).toBe('active');
    expect(computeProgramStatus(hacktoberfest, Date.UTC(2026, 9, 15)).state).toBe('active');
    // Dec 8, 2026 -> Outreachy Dec 2026 internship cohort is active (apps closed Nov 9)
    const outreachyDec8 = computeProgramStatus(outreachy, Date.UTC(2026, 11, 8));
    expect(outreachyDec8.state).toBe('active');
    expect(outreachyDec8.label).toContain('APPS CLOSED');

    // Completed
    const gsocDec8 = computeProgramStatus(gsoc, Date.UTC(2026, 11, 8));
    expect(gsocDec8.state).toBe('completed');
    expect(gsocDec8.isOutdated).toBe(true);
    expect(gsocDec8.isNextEditionUnavailable).toBe(true);

    const hackDec8 = computeProgramStatus(hacktoberfest, Date.UTC(2026, 11, 8));
    expect(hackDec8.state).toBe('completed');

    expect(computeProgramStatus(outreachy, Date.UTC(2027, 3, 1)).state).toBe('completed');

    // Unavailable / missing dates never fabricate timelines
    const unavailable = computeProgramStatus({ name: 'Future Cohort', edition: {}, lastUpdated: '2025-01-01' }, Date.UTC(2026, 11, 8));
    expect(unavailable.state).toBe('unavailable');
    expect(unavailable.isOutdated).toBe(true);

    // Directory staleness detection
    const staleDir = evaluateDirectoryFreshness({ directoryAvailable: true, organizations: [{}], lastUpdated: '2025-01-01' }, gsocDec8, Date.UTC(2026, 11, 8));
    expect(staleDir.isOutdated).toBe(true);
  });

  it('integrates above /hub with zero API calls, filters org/language/beginner cleanly, and handles empty states', async () => {
    const fetchMock = vi.fn();
    const client = createHubApiClient({ fetchImpl: fetchMock });
    const container = document.createElement('div');
    const inspectSpy = vi.fn();
    const navHubSpy = vi.fn();

    mountHubRoute(container, parseHubRoute('/hub'), {
      hubClient: client,
      onNavigateHub: navHubSpy,
      onNavigateCore: vi.fn(),
      onInspectRepo: inspectSpy,
    });

    // Zero network requests triggered on /hub boot
    expect(fetchMock).not.toHaveBeenCalled();

    // Hub discovery directories appear first, with Programs Explorer integrated below presets & preview
    const hubSections = Array.from(container.querySelectorAll('.hub-shell section.hub-section-block'));
    expect(hubSections.some((s) => s.getAttribute('aria-label') === 'Open Source Programs Explorer')).toBe(true);
    expect(hubSections[0].getAttribute('aria-label')).toBe('Hub directories');

    // Minimal competition cards appear on /hub above the existing Hub directories
    expect(container.querySelector('[data-program-card="gsoc-2027"]')).not.toBeNull();
    expect(container.querySelector('[data-program-card="mlh-fellowship-2027"]')).not.toBeNull();
    expect(container.querySelector('[data-program-card="outreachy"]')).not.toBeNull();
    container.querySelector('[data-program-id="gsoc-2027"]').click();
    expect(navHubSpy).toHaveBeenCalledWith('/hub/programs?program=gsoc-2027');

    // Mount /hub/programs directly for detail view, archive switching, and org/language filters
    mountHubRoute(container, parseHubRoute('/hub/programs'), {
      hubClient: client,
      search: '?program=gsoc-2027',
      onNavigateHub: navHubSpy,
      onNavigateCore: vi.fn(),
      onInspectRepo: inspectSpy,
    });
    await vi.waitFor(() => {
      expect(container.querySelector('[data-program-overview="gsoc-2027"]')).not.toBeNull();
    });
    expect(container.textContent).toContain('Google Summer of Code 2027');
    expect(container.textContent).toContain('GirlScript Summer of Code (GSSoC)');
    expect(container.querySelector('a[href^="https://summerofcode.withgoogle.com"]')).not.toBeNull();

    // Switch to 2026 GSoC archive directory to inspect verified 2026 mentoring orgs
    const archiveSwitchBtn = container.querySelector('[data-switch-program-id="gsoc-2026"]');
    expect(archiveSwitchBtn).not.toBeNull();
    archiveSwitchBtn.click();
    expect(container.querySelector('a[href="https://summerofcode.withgoogle.com/programs/2026/organizations"]')).not.toBeNull();
    expect(container.querySelector('#btn-explore-all-repositories')?.getAttribute('href')).toBe(
      '/hub/programs/repositories?program=gsoc&year=2026'
    );

    // Filter GSoC 2026 directory by The Rust Foundation org + Rust language
    await vi.waitFor(() => {
      expect(container.querySelector('[data-org-id="the-rust-foundation"]')).not.toBeNull();
    });
    const rustOrgBtn = container.querySelector('[data-org-id="the-rust-foundation"]');
    expect(rustOrgBtn).not.toBeNull();
    rustOrgBtn.click();
    expect(container.textContent).toContain('rust-lang/rust');
    expect(container.textContent).toContain('OFFICIALLY_PARTICIPATING');
    expect(container.textContent).toContain('rust-lang/cargo');
    expect(container.textContent).toContain('ORGANIZATION_REPOSITORY');
    expect(container.textContent).not.toContain('python/cpython');

    // Language mismatch produces honest empty state + Reset Filters recovery
    const langSelect = container.querySelector('#programs-filter-language');
    langSelect.value = 'Python';
    langSelect.dispatchEvent(new Event('change'));
    expect(container.textContent).toContain('No saved repositories match your filters');

    // Return to competition cards and open Hacktoberfest (zero API calls, no centralized org roster)
    container.querySelector('#btn-programs-back').click();
    container.querySelector('[data-program-id="hacktoberfest"]').click();
    expect(container.textContent).toContain('No central organization repository roster');
    expect(container.querySelector('#btn-programs-live-search').textContent).toContain('Search "hacktoberfest" Topic Repos');

    // Return and open Outreachy -> shows Dec 2026 cohort + Debian salsa note + Bioconductor repo
    container.querySelector('#btn-programs-back').click();
    container.querySelector('[data-program-id="outreachy"]').click();
    expect(container.textContent).toContain('Bioconductor/BiocManager');
    container.querySelector('[data-org-id="debian"]').click();
    expect(container.textContent).toContain('salsa.debian.org');

    // Inspect button triggers Core inspection callback cleanly
    container.querySelector('#btn-programs-reset').click();
    const inspectBtn = Array.from(container.querySelectorAll('#programs-curated-repos button')).find((b) =>
      b.textContent.includes('Analyze Repo')
    );
    expect(inspectBtn).not.toBeNull();
    inspectBtn.click();
    expect(inspectSpy).toHaveBeenCalledTimes(1);

    // Entire interaction above required zero network requests
    expect(fetchMock).not.toHaveBeenCalled();

    // Unit filter helper sanity
    const filteredPy = filterProgramDirectory(PROGRAM_DIRECTORIES['gsoc-2026'], { language: 'Python', beginnerOnly: true });
    expect(filteredPy.matchingRepos.every((r) => r.language === 'Python' && r.beginnerFriendlyHint)).toBe(true);
  });

  it('handles live Hub repository search loading, error, empty, and non-misleading participation badges', async () => {
    let nowMs = Date.UTC(2026, 11, 8, 12, 0, 0);
    let callCount = 0;
    const fetchMock = vi.fn(async (url) => {
      callCount += 1;
      const u = String(url);
      if (callCount === 1) {
        return makeJsonResponse(
          { ok: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'Search overloaded', retryAfterSeconds: 15, degraded: true } },
          503,
          { 'retry-after': '15' }
        );
      }
      expect(u).toContain('/api/hub/repos');
      expect(u).toContain('topic=hacktoberfest');
      return makeJsonResponse({
        ok: true,
        items: [
          {
            fullName: 'community/starter-app',
            owner: 'community',
            name: 'starter-app',
            description: 'Beginner web utility',
            htmlUrl: 'https://github.com/community/starter-app',
            primaryLanguage: 'TypeScript',
            stargazersCount: 210,
            forksCount: 30,
            openIssuesAndPrsCount: 8,
            hasIssues: true,
            isArchived: false,
            isFork: false,
            signals: { cadence: 'ACTIVE', hasBeginnerIssueFilterMatch: true },
          },
        ],
        stale: false,
        degraded: false,
        meta: { page: 1, perPage: 10, totalCount: 1, cappedTotalCount: 1, incompleteResults: false },
      });
    });

    const client = createHubApiClient({ fetchImpl: fetchMock, nowFn: () => nowMs });
    const host = document.createElement('div');
    const unmount = mountHubProgramsSection(host, {
      hubClient: client,
      search: '?program=hacktoberfest&language=TypeScript&beginnerFriendly=true',
      mode: 'full',
      nowFn: () => nowMs,
    });

    // Starts in zero-fetch idle state
    expect(fetchMock).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Optional live search');

    // Click live search -> triggers 503 cooldown error state
    host.querySelector('#btn-programs-live-search').click();
    await vi.waitFor(() => {
      expect(host.querySelector('#programs-live-repos [role="alert"]')).not.toBeNull();
    });
    expect(host.textContent).toContain('Search overloaded');

    // Advance past 15s cooldown and retry via RETRY_SEARCH -> renders honest topic-match card
    nowMs += 16_000;
    const retryBtn = Array.from(host.querySelectorAll('#programs-live-repos button')).find((b) =>
      b.textContent.includes('Retry Search')
    );
    expect(retryBtn).not.toBeNull();
    retryBtn.click();
    await vi.waitFor(() => {
      expect(host.textContent).toContain('community/starter-app');
    });
    expect(host.textContent).toContain('Community match (unverified)');
    expect(host.textContent).toContain('Topic-tagged repositories (unverified)');

    unmount();
  });

  it('mounts /hub/programs route via main.js with zero API calls and preserves ESC navigation to /hub', async () => {
    document.head.innerHTML = '<link rel="canonical" href="https://repology.vercel.app/" />';
    document.body.innerHTML = buildAppShellMarkup();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(makeJsonResponse({}, 404));
    window.history.replaceState({}, '', '/hub/programs?program=outreachy&language=Python');

    vi.resetModules();
    await import('../src/main.js');
    await Promise.resolve();

    const shell = document.querySelector('[data-hub-shell="true"]');
    expect(shell).not.toBeNull();
    expect(shell.getAttribute('data-hub-subroute')).toBe('programs');
    expect(document.title).toBe('Programs - Open Source Hub | Repology');
    expect(document.querySelector('link[rel="canonical"]').getAttribute('href')).toBe(
      'https://repology.vercel.app/hub/programs'
    );
    expect(document.getElementById('overview-beginner-score-slot')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    // URL query selected Outreachy + Python cleanly & offers EXPLORE ALL REPOSITORIES
    expect(document.querySelector('[data-program-overview="outreachy"]')).not.toBeNull();
    expect(document.getElementById('btn-programs-back')).not.toBeNull();
    expect(document.getElementById('programs-filter-language').value).toBe('Python');
    expect(document.getElementById('app').textContent).toContain('Bioconductor/BiocManager');
    expect(document.getElementById('btn-explore-all-repositories')?.getAttribute('href')).toBe(
      '/hub/programs/repositories?program=outreachy&year=2026'
    );

    // Pressing ESC on /hub/programs returns to /hub Discover cleanly
    document.getElementById('header-btn-esc').click();
    expect(window.location.pathname).toBe('/hub');
    expect(document.querySelector('[data-hub-shell="true"]').getAttribute('data-hub-subroute')).toBe('discover');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
