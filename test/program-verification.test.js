import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  VERIFICATION_STATUS,
  classifyLiveSearchRepo,
  deduplicateProgramRepos,
  enforceStrictRepoStatus,
  normalizeGitHubRepoUrl,
  validateProgramRepoRecord,
} from '../src/hub/program-verification.js';
import { getProgramPreset } from '../src/hub/programs-catalog.js';
import {
  PROGRAM_DIRECTORIES,
  ensureProgramDirectoriesLoaded,
  filterProgramDirectory,
  getDirectoryForProgram,
} from '../src/hub/programs-directories.js';
import { createHubApiClient } from '../src/hub/hub-api.js';
import { mountHubProgramsSection } from '../src/hub/hub-programs-view.js';
import { unmountHub } from '../src/hub/hub-router.js';

function makeJsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Batch 1 — Strict Official Program Data & Repository Verification', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    unmountHub();
    document.body.innerHTML = '';
  });

  it('enforces official vs organization vs community classification and preserves all 7 required fields across official directories', async () => {
    await ensureProgramDirectoriesLoaded();
    const gsoc2026 = getDirectoryForProgram('gsoc-2026');
    const gssoc2026 = getDirectoryForProgram('gssoc-2026');

    const { matchingRepos: gsocRepos, countsByStatus: gsocCounts } = filterProgramDirectory(gsoc2026);
    expect(gsocCounts[VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING]).toBeGreaterThanOrEqual(250);
    expect(gsocCounts[VERIFICATION_STATUS.ORGANIZATION_REPOSITORY]).toBeGreaterThanOrEqual(4);
    expect(gsocCounts[VERIFICATION_STATUS.COMMUNITY_DISCOVERY]).toBe(0);

    // Explicit source_code / archived project repos are OFFICIALLY_PARTICIPATING
    const rustCore = gsocRepos.find((r) => r.fullName === 'rust-lang/rust');
    expect(rustCore).toMatchObject({
      programName: 'Google Summer of Code',
      programYear: 2026,
      organizationName: 'The Rust Foundation',
      repositoryUrl: 'https://github.com/rust-lang/rust',
      officialSourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/the-rust-foundation',
      verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
    });
    expect(rustCore.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // Unconfirmed org-level repos remain strictly ORGANIZATION_REPOSITORY (never promoted without project evidence)
    for (const orgRepoSlug of [
      'rust-lang/cargo',
      'python/cpython',
      'OWASP/CheatSheetSeries',
      'kubeflow/kubeflow',
    ]) {
      const rec = gsocRepos.find((r) => r.fullName === orgRepoSlug);
      expect(rec, `Expected ${orgRepoSlug} in GSoC 2026 directory`).toBeDefined();
      expect(rec.verificationStatus).toBe(VERIFICATION_STATUS.ORGANIZATION_REPOSITORY);
      expect(rec.officialSourceUrl).toMatch(/^https:\/\/summerofcode\.withgoogle\.com\//);
      expect(rec.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }

    // apache/airflow was upgraded ONLY via official Apache GSoC 2026 ideas evidence
    const airflow = gsocRepos.find((r) => r.fullName === 'apache/airflow');
    expect(airflow).toBeDefined();
    expect(airflow.verificationStatus).toBe(VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING);
    expect(airflow.officialSourceUrl).toBe('https://s.apache.org/gsoc2026ideas');

    // GSSoC 2026 official directory includes all 423 verified projects with all 7 required fields
    const { matchingRepos: gssocRepos, countsByStatus: gssocCounts } = filterProgramDirectory(gssoc2026);
    expect(gssocRepos.length).toBe(423);
    expect(gssocCounts[VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING]).toBe(423);
    for (const rec of gssocRepos.slice(0, 20)) {
      expect(rec.programName).toBe('GirlScript Summer of Code');
      expect(rec.programYear).toBe(2026);
      expect(rec.organizationName.length).toBeGreaterThan(0);
      expect(rec.repositoryUrl).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+$/);
      expect(rec.officialSourceUrl).toBe('https://gssoc.girlscript.org/projects');
      expect(rec.verificationStatus).toBe(VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING);
      expect(rec.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('rejects incorrect program-year associations and prevents 2026 repositories from leaking into 2027', () => {
    const stale2026Claim = validateProgramRepoRecord(
      {
        programName: 'Google Summer of Code',
        programYear: 2026,
        organizationName: 'The Rust Foundation',
        repositoryUrl: 'https://github.com/rust-lang/rust',
        officialSourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/the-rust-foundation',
        verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
        lastVerified: '2026-12-14',
      },
      { expectedProgramName: 'Google Summer of Code', expectedProgramYear: 2027 }
    );
    expect(stale2026Claim.ok).toBe(false);
    expect(stale2026Claim.reason).toBe('PROGRAM_YEAR_MISMATCH');

    expect(
      enforceStrictRepoStatus(
        {
          programName: 'GirlScript Summer of Code',
          programYear: 2026,
          organizationName: 'Maintainer',
          repositoryUrl: 'https://github.com/SourabhX16/astrodex',
          officialSourceUrl: 'https://gssoc.girlscript.org/projects',
          verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
          lastVerified: '2026-12-14',
        },
        { expectedProgramName: 'GirlScript Summer of Code', expectedProgramYear: 2027 }
      )
    ).toBeNull();

    // Synthetic 2027 directory containing an accidentally leaked 2026 repo drops it automatically
    const leaky2027Dir = {
      programId: 'gsoc-2027',
      programName: 'Google Summer of Code',
      cohort: '2027',
      cohortYear: 2027,
      organizations: [
        {
          id: 'rust',
          name: 'The Rust Foundation',
          cohort: '2026',
          sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/the-rust-foundation',
          representativeRepos: [
            {
              programName: 'Google Summer of Code',
              programYear: 2026,
              organizationName: 'The Rust Foundation',
              repositoryUrl: 'https://github.com/rust-lang/rust',
              officialSourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/the-rust-foundation',
              verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
              lastVerified: '2026-12-14',
            },
          ],
        },
      ],
    };
    expect(filterProgramDirectory(leaky2027Dir).matchingRepos).toEqual([]);

    // Official 2027 directories must remain strictly empty until published
    expect(PROGRAM_DIRECTORIES['gsoc-2027'].organizations).toEqual([]);
    expect(PROGRAM_DIRECTORIES['gssoc-2027'].organizations).toEqual([]);
  });

  it('rejects or downgrades records with missing or unsafe official source URLs', () => {
    for (const badSource of ['', null, undefined, 'javascript:alert(1)', 'ftp://example.com/list']) {
      const validation = validateProgramRepoRecord({
        programName: 'Google Summer of Code',
        programYear: 2026,
        organizationName: 'MDAnalysis',
        repositoryUrl: 'https://github.com/MDAnalysis/mdanalysis',
        officialSourceUrl: badSource,
        verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
        lastVerified: '2026-12-14',
      });
      expect(validation.ok).toBe(false);
      expect(validation.reason).toBe('MISSING_OFFICIAL_SOURCE_URL');

      const sanitized = enforceStrictRepoStatus({
        programName: 'Google Summer of Code',
        programYear: 2026,
        organizationName: 'MDAnalysis',
        repositoryUrl: 'https://github.com/MDAnalysis/mdanalysis',
        officialSourceUrl: badSource,
        verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
        lastVerified: '2026-12-14',
      });
      expect(sanitized.verificationStatus).toBe(VERIFICATION_STATUS.COMMUNITY_DISCOVERY);
      expect(sanitized.officialSourceUrl).toBeNull();
    }
  });

  it('rejects or downgrades records with missing or malformed verification timestamps', () => {
    for (const badTs of ['', null, undefined, 'not-a-date', '2026/12/14', '2010-01-01']) {
      const validation = validateProgramRepoRecord({
        programName: 'GirlScript Summer of Code',
        programYear: 2026,
        organizationName: 'Maintainer',
        repositoryUrl: 'https://github.com/SourabhX16/astrodex',
        officialSourceUrl: 'https://gssoc.girlscript.org/projects',
        verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
        lastVerified: badTs,
      });
      expect(validation.ok).toBe(false);
      expect(validation.reason).toBe('MISSING_VERIFICATION_TIMESTAMP');

      const sanitized = enforceStrictRepoStatus({
        programName: 'GirlScript Summer of Code',
        programYear: 2026,
        organizationName: 'Maintainer',
        repositoryUrl: 'https://github.com/SourabhX16/astrodex',
        officialSourceUrl: 'https://gssoc.girlscript.org/projects',
        verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
        lastVerified: badTs,
      });
      expect(sanitized.verificationStatus).toBe(VERIFICATION_STATUS.COMMUNITY_DISCOVERY);
    }
  });

  it('deduplicates duplicate repository records across casing, .git suffix, and trailing slashes', async () => {
    await ensureProgramDirectoriesLoaded();
    const parsedA = normalizeGitHubRepoUrl('https://github.com/rust-lang/rust.git/');
    const parsedB = normalizeGitHubRepoUrl('https://www.github.com/Rust-Lang/rust');
    expect(parsedA.repositoryUrl).toBe('https://github.com/rust-lang/rust');
    expect(parsedB.repositoryUrl).toBe('https://github.com/Rust-Lang/rust');

    const deduped = deduplicateProgramRepos([
      {
        programName: 'Google Summer of Code',
        programYear: 2026,
        organizationName: 'The Rust Foundation',
        repositoryUrl: 'https://github.com/rust-lang/rust.git/',
        officialSourceUrl: null,
        verificationStatus: VERIFICATION_STATUS.COMMUNITY_DISCOVERY,
        lastVerified: '2026-12-10',
      },
      {
        programName: 'Google Summer of Code',
        programYear: 2026,
        organizationName: 'The Rust Foundation',
        repositoryUrl: 'https://github.com/Rust-Lang/rust',
        officialSourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/the-rust-foundation',
        verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
        lastVerified: '2026-12-14',
      },
      {
        programName: 'Google Summer of Code',
        programYear: 2026,
        organizationName: 'The Rust Foundation',
        repositoryUrl: 'https://github.com/rust-lang/rust',
        officialSourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/the-rust-foundation',
        verificationStatus: VERIFICATION_STATUS.ORGANIZATION_REPOSITORY,
        lastVerified: '2026-12-12',
      },
    ]);

    expect(deduped).toHaveLength(1);
    expect(deduped[0].verificationStatus).toBe(VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING);
    expect(deduped[0].lastVerified).toBe('2026-12-14');

    // Also verifies zero duplicates in real official directories
    const gsocRepos = filterProgramDirectory(PROGRAM_DIRECTORIES['gsoc-2026']).matchingRepos;
    const gsocSet = new Set(gsocRepos.map((r) => r.fullName.toLowerCase()));
    expect(gsocSet.size).toBe(gsocRepos.length);

    const gssocRepos = filterProgramDirectory(PROGRAM_DIRECTORIES['gssoc-2026']).matchingRepos;
    const gssocSet = new Set(gssocRepos.map((r) => r.fullName.toLowerCase()));
    expect(gssocSet.size).toBe(gssocRepos.length);
  });

  it('never converts unverified GitHub search results into official participation claims across 2027 and 2026', async () => {
    await ensureProgramDirectoriesLoaded();
    const gsoc2027 = getProgramPreset('gsoc-2027');
    const gsoc2027Dir = getDirectoryForProgram('gsoc-2027');
    const gsoc2026 = getProgramPreset('gsoc-2026');
    const gsoc2026Dir = getDirectoryForProgram('gsoc-2026');

    // Even if GitHub search returns rust-lang/rust (a 2026 participant) while viewing GSoC 2027,
    // it MUST be classified strictly as COMMUNITY_DISCOVERY for 2027.
    const classifiedFor2027 = classifyLiveSearchRepo(
      { fullName: 'rust-lang/rust', owner: 'rust-lang', htmlUrl: 'https://github.com/rust-lang/rust' },
      { program: gsoc2027, directory: gsoc2027Dir, searchedAt: '2026-12-14T12:00:00Z' }
    );
    expect(classifiedFor2027.verificationStatus).toBe(VERIFICATION_STATUS.COMMUNITY_DISCOVERY);
    expect(classifiedFor2027.programYear).toBe(2027);
    expect(classifiedFor2027.officialSourceUrl).toBeNull();

    // Under GSoC 2026:
    // - rust-lang/rust matches official 2026 directory -> OFFICIALLY_PARTICIPATING
    // - apache/spark matches official 2026 org apache without repo-level confirmation -> ORGANIZATION_REPOSITORY
    // - random-user/gsoc-prep matches keyword only -> COMMUNITY_DISCOVERY
    const cOfficial = classifyLiveSearchRepo(
      { fullName: 'rust-lang/rust', owner: 'rust-lang', htmlUrl: 'https://github.com/rust-lang/rust' },
      { program: gsoc2026, directory: gsoc2026Dir, searchedAt: '2026-12-14T12:00:00Z' }
    );
    expect(cOfficial.verificationStatus).toBe(VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING);

    const cOrg = classifyLiveSearchRepo(
      { fullName: 'apache/spark', owner: 'apache', htmlUrl: 'https://github.com/apache/spark' },
      { program: gsoc2026, directory: gsoc2026Dir, searchedAt: '2026-12-14T12:00:00Z' }
    );
    expect(cOrg.verificationStatus).toBe(VERIFICATION_STATUS.ORGANIZATION_REPOSITORY);

    const cCommunity = classifyLiveSearchRepo(
      { fullName: 'random-user/gsoc-prep', owner: 'random-user', htmlUrl: 'https://github.com/random-user/gsoc-prep' },
      { program: gsoc2026, directory: gsoc2026Dir, searchedAt: '2026-12-14T12:00:00Z' }
    );
    expect(cCommunity.verificationStatus).toBe(VERIFICATION_STATUS.COMMUNITY_DISCOVERY);
    expect(cCommunity.officialSourceUrl).toBeNull();

    // End-to-end UI check on /hub/programs for GSoC 2027 live search
    const fetchMock = vi.fn(async () =>
      makeJsonResponse({
        ok: true,
        items: [
          {
            fullName: 'random-user/gsoc-2027-guide',
            owner: 'random-user',
            name: 'gsoc-2027-guide',
            description: 'Community prep guide tagged gsoc',
            htmlUrl: 'https://github.com/random-user/gsoc-2027-guide',
            primaryLanguage: 'Markdown',
            stargazersCount: 95,
            forksCount: 12,
            openIssuesAndPrsCount: 2,
            hasIssues: true,
            signals: { cadence: 'ACTIVE', hasBeginnerIssueFilterMatch: false },
          },
        ],
        meta: { page: 1, perPage: 10, totalCount: 1, cappedTotalCount: 1, incompleteResults: false },
      })
    );

    const host = document.createElement('div');
    const unmount = mountHubProgramsSection(host, {
      hubClient: createHubApiClient({ fetchImpl: fetchMock }),
      search: '?program=gsoc-2027',
      nowFn: () => Date.UTC(2026, 11, 14, 12, 0, 0),
    });

    // Upcoming 2027 shows zero participating repos & clear upcoming status
    expect(host.textContent).toContain('Current / Upcoming');
    expect(host.textContent).toContain('2027 mentoring organizations are not published yet');

    // Click live search -> renders COMMUNITY_DISCOVERY, never OFFICIALLY_PARTICIPATING
    host.querySelector('#btn-programs-live-search').click();
    await vi.waitFor(() => {
      expect(host.textContent).toContain('random-user/gsoc-2027-guide');
    });
    const liveRegion = host.querySelector('#programs-live-repos');
    expect(liveRegion.textContent).toContain('Community match (unverified)');
    expect(liveRegion.textContent).not.toContain('Official participant');

    unmount();
  });

  it('distinguishes historical 2026 cohorts from upcoming/unannounced 2027 programs and supports verification tier filtering', async () => {
    const fetchMock = vi.fn();
    const host = document.createElement('div');
    const unmount = mountHubProgramsSection(host, {
      hubClient: createHubApiClient({ fetchImpl: fetchMock }),
      search: '?program=gssoc-2027',
      nowFn: () => Date.UTC(2026, 11, 14, 12, 0, 0),
    });

    // GSSoC 2027 is unannounced and offers archive switch to GSSoC 2026
    expect(host.textContent).toContain('Dates not announced');
    expect(host.textContent).toContain('2027 participating projects are not announced yet');
    const gssocArchiveBtn = host.querySelector('[data-switch-program-id="gssoc-2026"]');
    expect(gssocArchiveBtn).not.toBeNull();
    gssocArchiveBtn.click();

    // GSSoC 2026 is clearly marked as historical 2026 and renders verified GSSoC 2026 repos
    await vi.waitFor(() => {
      expect(host.textContent).toContain('Program Repository Directory (423)');
    });
    expect(host.textContent).toContain('Archive list · Verified 2026');
    expect(host.textContent).toContain('Official participant: 423');

    // Return to directory list, open GSoC 2026, and filter strictly by ORGANIZATION_REPOSITORY
    host.querySelector('#btn-programs-back').click();
    host.querySelector('[data-program-id="gsoc-2026"]').click();
    expect(host.textContent).toContain('Archive list · Verified 2026');
    const verSelect = host.querySelector('#programs-filter-verification');
    verSelect.value = VERIFICATION_STATUS.ORGANIZATION_REPOSITORY;
    verSelect.dispatchEvent(new Event('change'));
    expect(host.textContent).toContain('rust-lang/cargo');
    expect(host.textContent).not.toContain('MDAnalysis/mdanalysis');

    expect(fetchMock).not.toHaveBeenCalled();
    unmount();
  });
});
