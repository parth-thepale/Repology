import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createHubApiClient } from '../src/hub/hub-api.js';
import { mountHubRoute, parseHubRoute, unmountHub } from '../src/hub/hub-router.js';
import { mountHubProgramsSection } from '../src/hub/hub-programs-view.js';
import {
  FRESHNESS_STATES,
  SOURCE_ACCESS_POLICY,
  generateSnapshotsModuleSource,
  runProgramSnapshotRefresh,
} from '../src/hub/program-ingestion.js';
import {
  VERIFICATION_STATUS,
  validateProgramRepoRecord,
} from '../src/hub/program-verification.js';
import { PROGRAM_PRESETS, getProgramPreset } from '../src/hub/programs-catalog.js';
import { CNCF_LFX_2026_PROJECTS } from '../src/hub/programs-official-snapshots.js';
import {
  PROGRAM_DIRECTORIES,
  computeProgramStatus,
  ensureProgramDirectoriesLoaded,
  evaluateDirectoryFreshness,
  filterAndSortProgramRepositories,
  filterProgramsByYearAndStatus,
  getAllProgramRepositories,
  getDirectoryForProgram,
} from '../src/hub/programs-directories.js';

describe('Batch 2C — Competition Coverage, Verification & Detail Views', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    unmountHub();
    document.body.innerHTML = '';
  });

  it('validates metadata, official HTTPS provenance, short descriptions, and application steps for every catalog program', () => {
    expect(PROGRAM_PRESETS.length).toBe(14);
    for (const p of PROGRAM_PRESETS) {
      expect(p.id).toBeTruthy();
      expect(p.name).toBeTruthy();
      expect(p.organizer).toBeTruthy();
      expect(p.officialUrl).toMatch(/^https:\/\//);
      expect(p.shortDescription).toBeTruthy();
      expect(Array.isArray(p.applicationProcess) && p.applicationProcess.length > 0).toBe(true);
      expect(Array.isArray(p.sourceUrls) && p.sourceUrls.length > 0).toBe(true);
      for (const s of p.sourceUrls) {
        expect(s).toMatch(/^https:\/\//);
      }
      expect(p.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('enforces OPEN, UPCOMING, ANNOUNCED, CLOSED, and UNCONFIRMED status mapping accurately on Dec 14, 2026', () => {
    const dec14 = Date.UTC(2026, 11, 14, 12, 0, 0);
    const dec15 = Date.UTC(2026, 11, 15, 12, 0, 0);

    expect(computeProgramStatus(getProgramPreset('mlh-fellowship-2027'), dec14).competitionStatus).toBe('OPEN');
    expect(computeProgramStatus(getProgramPreset('season-of-kde-2027'), dec14).competitionStatus).toBe('UPCOMING');
    expect(computeProgramStatus(getProgramPreset('season-of-kde-2027'), dec15).competitionStatus).toBe('OPEN');
    expect(computeProgramStatus(getProgramPreset('gsoc-2027'), dec14).competitionStatus).toBe('UPCOMING');
    expect(computeProgramStatus(getProgramPreset('cncf-lfx-2027'), dec14).competitionStatus).toBe('UPCOMING');
    expect(computeProgramStatus(getProgramPreset('foss-hack-2027'), dec14).competitionStatus).toBe('UPCOMING');
    expect(computeProgramStatus(getProgramPreset('lfx-mentorship'), dec14).competitionStatus).toBe('ANNOUNCED');
    expect(computeProgramStatus(getProgramPreset('season-of-commits-2026'), dec14).competitionStatus).toBe('ANNOUNCED');
    expect(computeProgramStatus(getProgramPreset('gssoc-2027'), dec14).competitionStatus).toBe('UNCONFIRMED');
    expect(computeProgramStatus(getProgramPreset('outreachy'), dec14).competitionStatus).toBe('CLOSED');
    expect(computeProgramStatus(getProgramPreset('cncf-lfx-2026'), dec14).competitionStatus).toBe('CLOSED');
    expect(computeProgramStatus(getProgramPreset('foss-hack-2026'), dec14).competitionStatus).toBe('CLOSED');
    expect(computeProgramStatus(getProgramPreset('gsoc-2026'), dec14).competitionStatus).toBe('CLOSED');
    expect(computeProgramStatus(getProgramPreset('gssoc-2026'), dec14).competitionStatus).toBe('CLOSED');
    expect(computeProgramStatus(getProgramPreset('hacktoberfest'), dec14).competitionStatus).toBe('CLOSED');

    expect(
      filterProgramsByYearAndStatus(PROGRAM_PRESETS, { status: 'open', nowMs: dec14 }).map((p) => p.id)
    ).toEqual(['mlh-fellowship-2027']);
    expect(
      filterProgramsByYearAndStatus(PROGRAM_PRESETS, { status: 'unconfirmed', nowMs: dec14 }).map((p) => p.id)
    ).toEqual(['gssoc-2027']);
  });

  it('keeps 2026 verified CNCF LFX (66) and FOSS Hack (12) snapshots strictly isolated from 2027 and validates every repo record', async () => {
    await ensureProgramDirectoriesLoaded();
    const allRepos = getAllProgramRepositories();

    const cncf2026Repos = filterAndSortProgramRepositories(allRepos, { program: 'cncf-lfx', year: 2026 });
    const cncf2027Repos = filterAndSortProgramRepositories(allRepos, { program: 'cncf-lfx', year: 2027 });
    expect(cncf2026Repos.totalCount).toBe(66);
    expect(cncf2026Repos.countsByStatus[VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING]).toBe(66);
    expect(cncf2027Repos.totalCount).toBe(0);

    const fossHack2026Repos = filterAndSortProgramRepositories(allRepos, { program: 'foss-hack', year: 2026 });
    const fossHack2027Repos = filterAndSortProgramRepositories(allRepos, { program: 'foss-hack', year: 2027 });
    expect(fossHack2026Repos.totalCount).toBe(12);
    expect(fossHack2026Repos.countsByStatus[VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING]).toBe(12);
    expect(fossHack2027Repos.totalCount).toBe(0);

    for (const r of [...cncf2026Repos.items, ...fossHack2026Repos.items]) {
      expect(r.officialSourceUrl).toMatch(/^https:\/\//);
      expect(r.evidenceNote).toBeTruthy();
      expect(
        validateProgramRepoRecord(r, {
          expectedProgramName: r.programName,
          expectedProgramYear: 2026,
        }).ok
      ).toBe(true);
    }

    // Programs without public GitHub repository directories never fabricate entries
    for (const emptyId of ['mlh-fellowship-2027', 'season-of-kde-2027', 'lfx-mentorship', 'season-of-commits-2026']) {
      expect(getDirectoryForProgram(emptyId).directoryAvailable).toBe(false);
      expect(getDirectoryForProgram(emptyId).organizations).toEqual([]);
    }
  });

  it('respects FOSS United robots.txt policy and preserves CNCF/FOSS Hack snapshots on failed GSoC refreshes', async () => {
    expect(SOURCE_ACCESS_POLICY.fossHack.automatedAllowed).toBe(false);
    expect(SOURCE_ACCESS_POLICY.fossHack.blockedReason).toBe('ROBOTS_DISALLOW_API');
    expect(SOURCE_ACCESS_POLICY.cncfLfx.automatedAllowed).toBe(true);

    const dec14 = Date.UTC(2026, 11, 14, 16, 0, 0);
    expect(
      evaluateDirectoryFreshness(PROGRAM_DIRECTORIES['cncf-lfx-2027'], computeProgramStatus(getProgramPreset('cncf-lfx-2027'), dec14), dec14).freshnessState
    ).toBe(FRESHNESS_STATES.NOT_YET_PUBLISHED);
    expect(
      evaluateDirectoryFreshness(PROGRAM_DIRECTORIES['foss-hack-2027'], computeProgramStatus(getProgramPreset('foss-hack-2027'), dec14), dec14).freshnessState
    ).toBe(FRESHNESS_STATES.NOT_YET_PUBLISHED);
    expect(
      evaluateDirectoryFreshness(PROGRAM_DIRECTORIES['foss-hack-2026'], computeProgramStatus(getProgramPreset('foss-hack-2026'), dec14), dec14).freshnessState
    ).toBe(FRESHNESS_STATES.MANUAL_SNAPSHOT);
    expect(
      evaluateDirectoryFreshness(PROGRAM_DIRECTORIES['mlh-fellowship-2027'], computeProgramStatus(getProgramPreset('mlh-fellowship-2027'), dec14), dec14).freshnessState
    ).toBe(FRESHNESS_STATES.SOURCE_UNAVAILABLE);

    const existingCncf = [{ fullName: 'kubernetes/kubernetes', org: 'Kubernetes' }];
    const existingFossHack = [{ fullName: 'hoppscotch/hoppscotch', org: 'Hoppscotch' }];
    const report = await runProgramSnapshotRefresh({
      currentSnapshots: {
        OFFICIAL_SNAPSHOT_VERIFIED_DATE: '2026-12-14',
        GSOC_2026_OFFICIAL_ORGS: [],
        GSOC_2027_OFFICIAL_ORGS: [],
        GSSOC_2026_OFFICIAL_PROJECTS: [],
        GSSOC_2027_OFFICIAL_PROJECTS: [],
        CNCF_LFX_2026_PROJECTS: existingCncf,
        CNCF_LFX_2027_PROJECTS: [],
        FOSS_HACK_2026_PARTNER_PROJECTS: existingFossHack,
        FOSS_HACK_2027_PARTNER_PROJECTS: [],
      },
      currentFreshness: { schemaVersion: 1, programs: {} },
      program: 'gsoc',
      year: '2026',
      fetchImpl: vi.fn(async () => new Response('{}', { status: 503 })),
      nowFn: () => dec14,
    });

    expect(report.ok).toBe(false);
    expect(report.nextSnapshots.cncfLfx2026).toEqual(existingCncf);
    expect(report.nextSnapshots.fossHack2026).toEqual(existingFossHack);
    const emitted = generateSnapshotsModuleSource(report.nextSnapshots);
    expect(emitted).toContain('CNCF_LFX_2026_PROJECTS');
    expect(emitted).toContain('kubernetes/kubernetes');
    expect(emitted).toContain('FOSS_HACK_2026_PARTNER_PROJECTS');
    expect(emitted).toContain('hoppscotch/hoppscotch');
  });

  it('renders minimal competition cards on /hub/programs and dedicated detail views with conditional repository explorer links', async () => {
    const fetchMock = vi.fn();
    const host = document.createElement('div');
    const unmount = mountHubProgramsSection(host, {
      hubClient: createHubApiClient({ fetchImpl: fetchMock }),
      nowFn: () => Date.UTC(2026, 11, 14, 12, 0, 0),
    });

    // Zero network requests on directory boot
    expect(fetchMock).not.toHaveBeenCalled();

    // Minimal cards grid rendered without inline detail dump
    const cards = host.querySelectorAll('[data-program-card]');
    expect(cards.length).toBe(14);
    expect(host.querySelector('[data-program-overview]')).toBeNull();

    const mlhCard = host.querySelector('[data-program-card="mlh-fellowship-2027"]');
    expect(mlhCard.textContent).toContain('MLH Fellowship (Spring 2027)');
    expect(mlhCard.textContent).toContain('OPEN');
    expect(mlhCard.textContent).toContain('Spring 2027 Batch');
    expect(mlhCard.textContent).toContain('VIEW DETAILS →');
    // Minimal card excludes eligibility/process/source dump
    expect(mlhCard.textContent).not.toContain('ELIGIBILITY INFORMATION');
    expect(mlhCard.textContent).not.toContain('APPLICATION PROCESS');

    // Open MLH detail view -> has full sections, NO fake EXPLORE ALL REPOSITORIES link
    mlhCard.querySelector('[data-program-id="mlh-fellowship-2027"]').click();
    expect(host.querySelector('[data-program-overview="mlh-fellowship-2027"]')).not.toBeNull();
    expect(host.textContent).toContain('APPLICATION PROCESS');
    expect(host.textContent).toContain('Jan 4, 2027');
    expect(host.textContent).toContain('Global Hack Week');
    expect(host.querySelector('#btn-explore-all-repositories')).toBeNull();

    // Return to cards list and open CNCF LFX 2026 -> has EXPLORE ALL REPOSITORIES link to /hub/programs/repositories
    host.querySelector('#btn-programs-back').click();
    expect(host.querySelectorAll('[data-program-card]').length).toBe(14);
    host.querySelector('[data-program-id="cncf-lfx-2026"]').click();
    await vi.waitFor(() => {
      expect(host.textContent).toContain('PROGRAM REPOSITORY DIRECTORY (66)');
    });
    expect(host.querySelector('#btn-explore-all-repositories')?.getAttribute('href')).toBe(
      '/hub/programs/repositories?program=cncf-lfx&year=2026'
    );
    expect(host.querySelectorAll('a[href^="https://"]').length).toBeGreaterThan(0);
    for (const ext of host.querySelectorAll('a[target="_blank"]')) {
      expect(ext.getAttribute('rel')).toBe('noopener noreferrer');
    }
    unmount();

    // Direct Repository Explorer route for FOSS Hack 2026 shows 12 verified repos & Core Analyzer handoff URL
    const repoHost = document.createElement('div');
    mountHubRoute(repoHost, parseHubRoute('/hub/programs/repositories'), {
      search: '?program=foss-hack&year=2026',
      hubClient: createHubApiClient({ fetchImpl: fetchMock }),
    });
    await vi.waitFor(() => {
      expect(repoHost.textContent).toContain('12 MATCHING REPOSITORIES');
    });
    expect(repoHost.textContent).toContain('hoppscotch/hoppscotch');
    expect(repoHost.textContent).toContain('MANUALLY_MAINTAINED_SNAPSHOT');
    expect(repoHost.querySelector('.hub-card-actions a')?.getAttribute('href')).toMatch(
      /^\/\?repo=https%3A%2F%2Fgithub\.com%2F/
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Batch 2D: keeps all 66 CNCF LFX 2026 descriptions free of truncation, leading punctuation, and markdown noise', () => {
    expect(CNCF_LFX_2026_PROJECTS.length).toBe(66);
    for (const p of CNCF_LFX_2026_PROJECTS) {
      const d = p.description || '';
      expect(d.length, `${p.fullName} too short`).toBeGreaterThanOrEqual(35);
      expect(d, `${p.fullName} leading noise`).not.toMatch(/^[:#\-\s*]/);
      expect(d, `${p.fullName} label prefix`).not.toMatch(/^(Description:|# Description:|-\s*Description:|Background\s|Overview:|Summary:)/i);
      expect(d, `${p.fullName} markdown emphasis`).not.toMatch(/\*[^*]+\*/);
      expect(d, `${p.fullName} raw url`).not.toMatch(/https?:\/\//);
      expect(d, `${p.fullName} trailing ellipsis`).not.toMatch(/(?:…|\.\.\.)$/);
      expect(d, `${p.fullName} missing terminal punctuation`).toMatch(/[.!?)]$/);
    }

    const kmesh = CNCF_LFX_2026_PROJECTS.find((p) => p.fullName === 'kmesh-net/kmesh');
    const kgatewayDev = CNCF_LFX_2026_PROJECTS.find((p) => p.fullName === 'kgateway-dev/kgateway.dev');
    const kubeflowSdk = CNCF_LFX_2026_PROJECTS.find((p) => p.fullName === 'kubeflow/sdk');
    expect(kmesh?.description).toMatch(/^Build a Model Context Protocol \(MCP\) server/);
    expect(kgatewayDev?.description).toMatch(/JWT validation scenarios/);
    expect(kubeflowSdk?.description).toContain('connect()');
  });

  it('Batch 2D: renders program-aware empty states for external hosts, non-directory programs, and filtered verified directories', async () => {
    const fetchMock = vi.fn();
    const host = document.createElement('div');
    const unmount = mountHubProgramsSection(host, {
      hubClient: createHubApiClient({ fetchImpl: fetchMock }),
      nowFn: () => Date.UTC(2026, 11, 14, 12, 0, 0),
    });

    // Season of KDE 2027: hosted on invent.kde.org (GitLab), never suggests Hacktoberfest search
    host.querySelector('[data-program-id="season-of-kde-2027"]').click();
    const sokText = host.textContent;
    expect(sokText).toContain('[EXTERNAL_HOST // NON_GITHUB]');
    expect(sokText).toContain('HOSTED OUTSIDE GITHUB — NO GITHUB ROSTER');
    expect(sokText).toContain('invent.kde.org');
    expect(sokText).not.toContain('SEARCH_HACKTOBERFEST_TOPIC_REPOS');
    expect(host.querySelector('#btn-explore-all-repositories')).toBeNull();
    const ideasLink = Array.from(host.querySelectorAll('a')).find((a) =>
      a.textContent.includes('VIEW_OFFICIAL_IDEAS')
    );
    expect(ideasLink?.getAttribute('href')).toBe('https://community.kde.org/MentorshipPrograms/2027');
    expect(ideasLink?.getAttribute('rel')).toBe('noopener noreferrer');

    // MLH Fellowship 2027: no public directory, never suggests Hacktoberfest search
    host.querySelector('#btn-programs-back').click();
    host.querySelector('[data-program-id="mlh-fellowship-2027"]').click();
    const mlhText = host.textContent;
    expect(mlhText).toContain('NO VERIFIED REPOSITORY LISTING AVAILABLE');
    expect(mlhText).toContain('partner engineering pods');
    expect(mlhText).toContain('COMMUNITY_DISCOVERY');
    expect(mlhText).not.toContain('SEARCH_HACKTOBERFEST_TOPIC_REPOS');
    expect(host.querySelector('#btn-explore-all-repositories')).toBeNull();

    // Verified directory filtered to zero matches (CNCF LFX 2026): no unrelated Debian/salsa hint, links to explorer
    host.querySelector('#btn-programs-back').click();
    host.querySelector('[data-program-id="cncf-lfx-2026"]').click();
    await vi.waitFor(() => {
      expect(host.textContent).toContain('PROGRAM REPOSITORY DIRECTORY (66)');
    });
    const searchInput = host.querySelector('#programs-local-search-input') || host.querySelector('input[type="search"]');
    searchInput.value = 'zzzz-no-such-cncf-repo';
    searchInput.dispatchEvent(new Event('input'));
    const emptyPanel = host.querySelector('.hub-state-panel');
    expect(emptyPanel?.textContent).toContain('[NO_MATCHING_DIRECTORY_REPOS]');
    expect(emptyPanel?.textContent).not.toContain('salsa.debian.org');
    expect(emptyPanel?.textContent).not.toContain('SEARCH_HACKTOBERFEST_TOPIC_REPOS');
    const emptyExploreLink = Array.from(emptyPanel?.querySelectorAll('a') || []).find((a) =>
      a.textContent.includes('EXPLORE_ALL_REPOSITORIES')
    );
    expect(emptyExploreLink?.getAttribute('href')).toBe('/hub/programs/repositories?program=cncf-lfx&year=2026');

    expect(fetchMock).not.toHaveBeenCalled();
    unmount();
  });
});
