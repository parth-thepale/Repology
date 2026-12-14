import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { runCli } from '../scripts/refresh-programs.mjs';
import { createHubApiClient } from '../src/hub/hub-api.js';
import { mountHubRoute, parseHubRoute, unmountHub } from '../src/hub/hub-router.js';
import {
  FRESHNESS_STATES,
  SOURCE_ACCESS_POLICY,
  checkRemoteAccessPermission,
  computeSnapshotDiff,
  extractGitHubReposFromIdeasHtml,
  fetchBoundedResource,
  formatChangeSummaryMarkdown,
  generateSnapshotsModuleSource,
  hydrateGSoCOrgFromIdeasPage,
  importGSSoCManualSnapshot,
  ingestGSoCYear,
  isUrlAllowedByRobots,
  parseRobotsTxt,
  runProgramSnapshotRefresh,
  validateSafeFetchUrl,
} from '../src/hub/program-ingestion.js';
import { buildGithubFileUrl } from '../src/core/formatters.js';
import { redactSensitiveText } from '../api/_lib/response.js';
import { VERIFICATION_STATUS } from '../src/hub/program-verification.js';
import {
  PROGRAM_DIRECTORIES,
  computeProgramStatus,
  evaluateDirectoryFreshness,
} from '../src/hub/programs-directories.js';

function makeJsonResponse(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function makeTextResponse(body, status = 200, contentType = 'text/html; charset=utf-8', headers = {}) {
  return new Response(body, {
    status,
    headers: { 'content-type': contentType, ...headers },
  });
}

describe('Batch 2B — Automated Official Program Data Pipeline & Freshness', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    unmountHub();
    document.body.innerHTML = '';
  });

  it('ingests GSoC official program, org, and archive project endpoints with strict validation and year isolation', async () => {
    const fixedNow = Date.UTC(2026, 11, 14, 15, 0, 0);
    const fetchMock = vi.fn(async (url) => {
      const u = String(url);
      if (u === 'https://summerofcode.withgoogle.com/api/program/2026/') {
        return makeJsonResponse({
          slug: '2026',
          phase: 'program_archived',
          milestones: [{ name: 'org_announce_public', datetime: '2026-02-19T18:00:00Z' }],
        });
      }
      if (u === 'https://summerofcode.withgoogle.com/api/program/2026/organizations/') {
        return makeJsonResponse([
          {
            slug: 'rust-org',
            name: 'The Rust Foundation',
            website_url: 'https://www.rust-lang.org',
            source_code: 'https://github.com/rust-lang/rust',
            ideas_link: 'https://github.com/rust-lang/google-summer-of-code',
            tagline: 'A language empowering everyone',
            tech_tags: ['rust', 'systems'],
          },
          {
            slug: 'apache-org',
            name: 'Apache Software Foundation',
            website_url: 'https://apache.org',
            source_code: 'https://github.com/apache', // org-only URL -> must NOT promote directly to OFFICIALLY_PARTICIPATING
            ideas_link: 'https://s.apache.org/gsoc2026ideas',
            tagline: 'Apache Software Foundation',
            tech_tags: ['java', 'python'],
          },
        ]);
      }
      if (u === 'https://summerofcode.withgoogle.com/api/archive/programs/2026/organizations/') {
        return makeJsonResponse([
          { slug: 'rust-org', name: 'The Rust Foundation', ideas_list_url: 'https://github.com/rust-lang/google-summer-of-code' },
          { slug: 'apache-org', name: 'Apache Software Foundation', ideas_list_url: 'https://s.apache.org/gsoc2026ideas' },
        ]);
      }
      if (u === 'https://summerofcode.withgoogle.com/api/archive/programs/2026/projects/') {
        return makeJsonResponse([
          {
            id: 'proj1',
            title: 'Apache Mahout Qumat Pipeline',
            organization_slug: 'apache-org',
            program_slug: '2026',
            project_code_url: 'https://github.com/apache/mahout/pull/42',
            tech_tags: ['python'],
          },
          {
            id: 'proj-wrong-year',
            title: 'Wrong Year Project',
            organization_slug: 'apache-org',
            program_slug: '2025', // must be excluded from 2026 due to year isolation
            project_code_url: 'https://github.com/apache/spark',
            tech_tags: ['scala'],
          },
          {
            id: 'proj-bad-url',
            title: 'Invalid Url Project',
            organization_slug: 'apache-org',
            program_slug: '2026',
            project_code_url: 'javascript:alert(1)',
            tech_tags: ['python'],
          },
        ]);
      }
      return makeJsonResponse({}, 404);
    });

    const result = await ingestGSoCYear({
      year: 2026,
      fetchImpl: fetchMock,
      nowFn: () => fixedNow,
    });

    expect(result.ok).toBe(true);
    expect(result.organizations).toHaveLength(2);

    const rustOrg = result.organizations.find((o) => o.id === 'rust-org');
    expect(rustOrg.confirmedRepos.map((r) => r.fullName)).toEqual(['rust-lang/rust']);
    expect(rustOrg.languages).toEqual(['Rust']);

    const apacheOrg = result.organizations.find((o) => o.id === 'apache-org');
    expect(apacheOrg.githubOrg).toBe('apache');
    expect(apacheOrg.confirmedRepos.map((r) => r.fullName)).toEqual(['apache/mahout']);
    expect(apacheOrg.confirmedRepos[0].officialSourceUrl).toBe(
      'https://summerofcode.withgoogle.com/archive/2026/projects/proj1'
    );
    expect(result.freshness.freshnessState).toBe(FRESHNESS_STATES.FRESH);
    expect(result.freshness.lastVerified).toBe('2026-12-14');
  });

  it('handles GSoC 2027 unpublished empty list as NOT_YET_PUBLISHED while treating genuine failures as SOURCE_UNAVAILABLE/REFRESH_FAILED', async () => {
    const fixedNow = Date.UTC(2026, 11, 14, 15, 0, 0);

    const fetchUpcoming2027 = vi.fn(async (url) => {
      if (String(url).endsWith('/api/program/2027/')) {
        return makeJsonResponse({
          slug: '2027',
          phase: 'program_announce',
          milestones: [{ name: 'org_announce_public', datetime: '2027-02-18T18:00:00Z' }],
        });
      }
      if (String(url).endsWith('/api/program/2027/organizations/')) {
        return makeJsonResponse([]);
      }
      return makeJsonResponse({}, 404);
    });

    const res2027 = await ingestGSoCYear({
      year: 2027,
      fetchImpl: fetchUpcoming2027,
      existingOrgs: [],
      nowFn: () => fixedNow,
    });
    expect(res2027.ok).toBe(true);
    expect(res2027.organizations).toEqual([]);
    expect(res2027.freshness.freshnessState).toBe(FRESHNESS_STATES.NOT_YET_PUBLISHED);
    expect(res2027.freshness.lastSourceFetch).toBe('2026-12-14T15:00:00.000Z');
    expect(res2027.freshness.lastSnapshotRefresh).toBeNull();
    expect(res2027.freshness.lastRefreshError).toBeNull();
    expect(res2027.freshness.statusNote).toContain('2027-02-18');
    expect(res2027.freshness.statusNote).toContain('program_announce');

    // 304 Not Modified on an empty upcoming year stays NOT_YET_PUBLISHED instead of flipping to FRESH
    const res2027NotModified = await ingestGSoCYear({
      year: 2027,
      fetchImpl: vi.fn(async (url) => {
        if (String(url).endsWith('/api/program/2027/')) {
          return makeJsonResponse({
            slug: '2027',
            phase: 'program_announce',
            milestones: [{ name: 'org_announce_public', datetime: '2027-02-18T18:00:00Z' }],
          });
        }
        return new Response(null, { status: 304 });
      }),
      existingOrgs: [],
      existingMeta: { lastVerified: '2026-12-14', lastSourceFetch: '2026-12-14T15:00:00.000Z' },
      nowFn: () => fixedNow + 3_600_000,
    });
    expect(res2027NotModified.ok).toBe(true);
    expect(res2027NotModified.organizations).toEqual([]);
    expect(res2027NotModified.freshness.freshnessState).toBe(FRESHNESS_STATES.NOT_YET_PUBLISHED);

    // Genuine HTTP 503 failure with no 2027 snapshot -> SOURCE_UNAVAILABLE, preserves prior lastSourceFetch
    const res2027Outage = await ingestGSoCYear({
      year: 2027,
      fetchImpl: vi.fn(async (url) => {
        if (String(url).endsWith('/api/program/2027/')) {
          return makeJsonResponse({
            slug: '2027',
            phase: 'program_announce',
            milestones: [{ name: 'org_announce_public', datetime: '2027-02-18T18:00:00Z' }],
          });
        }
        return makeJsonResponse({ error: 'service unavailable' }, 503);
      }),
      existingOrgs: [],
      existingMeta: {
        lastVerified: '2026-12-14',
        lastSourceFetch: '2026-12-14T15:00:00.000Z',
        freshnessState: FRESHNESS_STATES.NOT_YET_PUBLISHED,
      },
      nowFn: () => fixedNow + 7_200_000,
    });
    expect(res2027Outage.ok).toBe(false);
    expect(res2027Outage.organizations).toEqual([]);
    expect(res2027Outage.freshness.freshnessState).toBe(FRESHNESS_STATES.SOURCE_UNAVAILABLE);
    expect(res2027Outage.freshness.lastSourceFetch).toBe('2026-12-14T15:00:00.000Z');
    expect(res2027Outage.freshness.lastRefreshError).toContain('503');

    // Empty [] AFTER official 2027 org announcement date (Feb 18, 2027) fails closed as SOURCE_UNAVAILABLE
    const res2027PostDeadlineEmpty = await ingestGSoCYear({
      year: 2027,
      fetchImpl: fetchUpcoming2027,
      existingOrgs: [],
      existingMeta: { lastVerified: '2026-12-14', lastSourceFetch: '2026-12-14T15:00:00.000Z' },
      nowFn: () => Date.UTC(2027, 1, 20, 12, 0, 0),
    });
    expect(res2027PostDeadlineEmpty.ok).toBe(false);
    expect(res2027PostDeadlineEmpty.failedSources[0].reason).toBe('UNEXPECTED_EMPTY_DIRECTORY');
    expect(res2027PostDeadlineEmpty.freshness.freshnessState).toBe(FRESHNESS_STATES.SOURCE_UNAVAILABLE);

    // Combined 2026 + 2027 refresh preserves zero 2027 repos (never leaks 2026 participants into 2027)
    const combinedRefresh = await runProgramSnapshotRefresh({
      currentSnapshots: {
        OFFICIAL_SNAPSHOT_VERIFIED_DATE: '2026-12-14',
        GSOC_2026_OFFICIAL_ORGS: [],
        GSOC_2027_OFFICIAL_ORGS: [],
        GSSOC_2026_OFFICIAL_PROJECTS: [],
        GSSOC_2027_OFFICIAL_PROJECTS: [],
      },
      currentFreshness: { schemaVersion: 1, programs: {} },
      program: 'gsoc',
      year: 'all',
      fetchImpl: vi.fn(async (url) => {
        const u = String(url);
        if (u.endsWith('/api/program/2026/')) {
          return makeJsonResponse({ slug: '2026', phase: 'program_archived', milestones: [] });
        }
        if (u.endsWith('/api/program/2026/organizations/')) {
          return makeJsonResponse([
            {
              slug: 'rust',
              name: 'Rust Foundation',
              website_url: 'https://rust-lang.org',
              source_code: 'https://github.com/rust-lang/rust',
              tagline: 'Systems language',
              tech_tags: ['rust'],
            },
          ]);
        }
        if (u.endsWith('/api/program/2027/')) {
          return makeJsonResponse({
            slug: '2027',
            phase: 'program_announce',
            milestones: [{ name: 'org_announce_public', datetime: '2027-02-18T18:00:00Z' }],
          });
        }
        if (u.endsWith('/api/program/2027/organizations/')) {
          return makeJsonResponse([]);
        }
        return makeJsonResponse({}, 404);
      }),
      nowFn: () => fixedNow,
    });
    expect(combinedRefresh.ok).toBe(true);
    expect(combinedRefresh.nextSnapshots.gsoc2026).toHaveLength(1);
    expect(combinedRefresh.nextSnapshots.gsoc2027).toEqual([]);
    expect(combinedRefresh.nextFreshness.programs['gsoc-2027'].freshnessState).toBe(
      FRESHNESS_STATES.NOT_YET_PUBLISHED
    );
    expect(combinedRefresh.nextFreshness.programs['gsoc-2027'].lastSourceFetch).toBe(
      '2026-12-14T15:00:00.000Z'
    );

    // Unexpected empty [] for archived 2026 with existing verified orgs -> MUST fail closed and preserve snapshot!
    const existing2026 = [{ id: 'rust-org', name: 'The Rust Foundation', confirmedRepos: [{ fullName: 'rust-lang/rust' }] }];
    const fetchBroken2026 = vi.fn(async (url) => {
      if (String(url).endsWith('/api/program/2026/')) {
        return makeJsonResponse({
          slug: '2026',
          phase: 'program_archived',
          milestones: [{ name: 'org_announce_public', datetime: '2026-02-19T18:00:00Z' }],
        });
      }
      if (String(url).endsWith('/api/program/2026/organizations/')) {
        return makeJsonResponse([]);
      }
      return makeJsonResponse({}, 404);
    });

    const res2026Broken = await ingestGSoCYear({
      year: 2026,
      fetchImpl: fetchBroken2026,
      existingOrgs: existing2026,
      existingMeta: { lastVerified: '2026-12-10', lastSnapshotRefresh: '2026-12-10T00:00:00Z' },
      nowFn: () => fixedNow,
    });
    expect(res2026Broken.ok).toBe(false);
    expect(res2026Broken.organizations).toEqual(existing2026);
    expect(res2026Broken.failedSources[0].reason).toBe('UNEXPECTED_EMPTY_DIRECTORY');
    expect(res2026Broken.freshness.freshnessState).toBe(FRESHNESS_STATES.REFRESH_FAILED);
    // Verification date is NEVER overwritten with today on failed fetch
    expect(res2026Broken.freshness.lastVerified).toBe('2026-12-10');
  });

  it('rejects malformed/invalid payloads and suppresses repo removals during partial archive failures', async () => {
    const fixedNow = Date.UTC(2026, 11, 14, 15, 0, 0);
    const prevOrgs = [
      {
        id: 'django',
        name: 'Django',
        githubOrg: 'django',
        officialUrl: 'https://www.djangoproject.com',
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/django',
        confirmedRepos: [
          {
            fullName: 'django/django',
            officialSourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/django',
          },
          {
            fullName: 'django/code.djangoproject.com',
            officialSourceUrl: 'https://summerofcode.withgoogle.com/archive/2026/projects/old1',
          },
        ],
        orgRepos: [],
      },
    ];

    // Malformed non-JSON HTML error page
    const malformedFetch = vi.fn(async () => makeTextResponse('<html>502 Bad Gateway</html>', 200));
    const malformedRes = await ingestGSoCYear({
      year: 2026,
      fetchImpl: malformedFetch,
      existingOrgs: prevOrgs,
      existingMeta: { lastVerified: '2026-12-08' },
      nowFn: () => fixedNow,
    });
    expect(malformedRes.ok).toBe(false);
    expect(malformedRes.organizations).toEqual(prevOrgs);

    // Partial failure: orgs endpoint returns 200 while archive/projects returns 503
    const partialFetch = vi.fn(async (url) => {
      const u = String(url);
      if (u.endsWith('/api/program/2026/')) {
        return makeJsonResponse({ slug: '2026', phase: 'program_archived', milestones: [] });
      }
      if (u.endsWith('/api/program/2026/organizations/')) {
        return makeJsonResponse([
          {
            slug: 'django',
            name: 'Django',
            website_url: 'https://www.djangoproject.com',
            source_code: 'https://github.com/django/django',
            tagline: 'Web framework',
            tech_tags: ['python'],
          },
        ]);
      }
      if (u.endsWith('/api/archive/programs/2026/organizations/')) {
        return makeJsonResponse([], 404);
      }
      return makeJsonResponse({ error: 'temporary failure' }, 503);
    });

    const partialRes = await ingestGSoCYear({
      year: 2026,
      fetchImpl: partialFetch,
      existingOrgs: prevOrgs,
      existingMeta: { lastVerified: '2026-12-08' },
      nowFn: () => fixedNow,
    });
    expect(partialRes.ok).toBe(true);
    expect(partialRes.abortedRemovalDueToFailure).toBe(true);
    expect(partialRes.failedSources.some((s) => s.sourceId === 'gsoc-archive-projects')).toBe(true);
    // Preserves previously archive-confirmed repo rather than dropping it during partial outage
    expect(partialRes.organizations[0].confirmedRepos.map((r) => r.fullName)).toContain(
      'django/code.djangoproject.com'
    );
  });

  it('respects gssoc.girlscript.org robots.txt disallow rule and supports validated manual GSSoC imports', () => {
    expect(SOURCE_ACCESS_POLICY.gssoc.automatedAllowed).toBe(false);
    expect(SOURCE_ACCESS_POLICY.gssoc.blockedReason).toBe('ROBOTS_DISALLOW_API');

    const rules = parseRobotsTxt(`
User-Agent: *
Allow: /
Disallow: /api/
Disallow: /private/
    `);
    expect(isUrlAllowedByRobots('https://gssoc.girlscript.org/projects', rules)).toBe(true);
    expect(isUrlAllowedByRobots('https://gssoc.girlscript.org/api/projects', rules)).toBe(false);

    // SSRF / internal host protection
    expect(validateSafeFetchUrl('http://127.0.0.1:3000/secret').ok).toBe(false);
    expect(validateSafeFetchUrl('https://user:pass@example.org/file').ok).toBe(false);
    expect(validateSafeFetchUrl('https://gssoc.girlscript.org/projects').ok).toBe(true);

    // Valid + invalid + duplicate entries in manual GSSoC JSON import
    const imported = importGSSoCManualSnapshot(
      [
        {
          title: 'Project Alpha',
          admin_name: 'Maintainer One',
          project_link: 'https://github.com/Maintainer-One/Project-Alpha/',
          tech_stack: ['typescript'],
          gh: { stars: 42 },
          created_at: '2026-04-15T10:00:00Z',
        },
        {
          title: 'Project Alpha Duplicate',
          admin_name: 'Maintainer One',
          project_link: 'https://github.com/maintainer-one/project-alpha.git',
          tech_stack: ['TypeScript'],
          gh: { stars: 42 },
        },
        {
          title: 'Non GitHub Entry',
          admin_name: 'Bad Admin',
          project_link: 'https://gitlab.com/someone/proj',
        },
      ],
      { year: 2026, verifiedDate: '2026-12-14' }
    );

    expect(imported.ok).toBe(true);
    expect(imported.projects).toHaveLength(1);
    expect(imported.projects[0]).toMatchObject({
      fullName: 'Maintainer-One/Project-Alpha',
      stars: 42,
      language: 'TypeScript',
      appliedAt: '2026-04-15',
    });
    expect(imported.manualReviewRecords).toHaveLength(1);

    // Missing provenance / malformed verification timestamp fails closed
    expect(importGSSoCManualSnapshot([], { year: 2026, verifiedDate: '2026-12-14' }).ok).toBe(false);
    expect(
      importGSSoCManualSnapshot(
        [{ title: 'X', project_link: 'https://github.com/a/b' }],
        { year: 2026, officialSourceUrl: 'javascript:alert(1)', verifiedDate: '2026-12-14' }
      ).ok
    ).toBe(false);
  });

  it('conservatively hydrates GSoC ideas pages without upgrading boilerplate or unrelated links to OFFICIALLY_PARTICIPATING', async () => {
    const sampleHtml = `
      <html><body>
      <section>
        <p>Check out our <a href="https://myorg.example.org/docs">documentation</a> and <a href="https://github.com/myorg/brand-assets">Press Kit</a>.</p>
      </section>
      <section>
        <h2>GSoC 2026 Project Ideas</h2>
        <p>Project Idea: Build distributed tracer in <a href="https://github.com/myorg/tracer-core">myorg/tracer-core</a>. Mentors: Alice. Expected Outcome: Trace exporter.</p>
        <p>Collaboration with third-party tool <a href="https://github.com/otherorg/helper-lib">helper-lib</a> on GSoC 2026 project.</p>
      </section>
      </body></html>
    `;

    const extracted = extractGitHubReposFromIdeasHtml(sampleHtml, {
      ideasUrl: 'https://myorg.example.org/gsoc/ideas',
      organizationName: 'MyOrg',
      githubOrg: 'myorg',
      programName: 'Google Summer of Code',
      programYear: 2026,
      lastVerified: '2026-12-14',
    });

    expect(extracted.confirmedRepos).toHaveLength(1);
    expect(extracted.confirmedRepos[0]).toMatchObject({
      fullName: 'myorg/tracer-core',
      verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
      officialSourceUrl: 'https://myorg.example.org/gsoc/ideas',
      lastVerified: '2026-12-14',
    });
    // Org repo without GSoC project evidence stays ORGANIZATION_REPOSITORY, never promoted
    expect(extracted.orgRepos.map((r) => r.fullName)).toEqual(['myorg/brand-assets']);
    // Third-party link goes to manualReviewRecords instead of being promoted
    expect(extracted.manualReviewRecords).toHaveLength(1);
    expect(extracted.manualReviewRecords[0].repositoryUrl).toBe('https://github.com/otherorg/helper-lib');

    // Respects target site robots.txt Disallow: /gsoc/
    const blockedFetch = vi.fn(async (url) => {
      if (String(url) === 'https://blocked.example.org/robots.txt') {
        return makeTextResponse('User-agent: *\nDisallow: /gsoc/', 200, 'text/plain');
      }
      throw new Error('Should not fetch disallowed ideas page');
    });

    const blockedRes = await hydrateGSoCOrgFromIdeasPage(
      { name: 'BlockedOrg', githubOrg: 'blockedorg', ideasUrl: 'https://blocked.example.org/gsoc/ideas' },
      { year: 2026, verifiedDate: '2026-12-14', fetchImpl: blockedFetch }
    );
    expect(blockedRes.ok).toBe(false);
    expect(blockedRes.errorCode).toBe('ROBOTS_DISALLOWED');
    expect(blockedFetch).toHaveBeenCalledTimes(1);
  });

  it('detects structured snapshot diffs, handles removals only on complete fetches, and generates change markdown', () => {
    const diffComplete = computeSnapshotDiff({
      programId: 'gsoc-2026',
      prevRepos: [
        {
          fullName: 'org/keep',
          repositoryUrl: 'https://github.com/org/keep',
          organizationName: 'Org',
          verificationStatus: VERIFICATION_STATUS.ORGANIZATION_REPOSITORY,
          officialSourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/org',
        },
        {
          fullName: 'org/removed',
          repositoryUrl: 'https://github.com/org/removed',
          organizationName: 'Org',
          verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
        },
      ],
      nextRepos: [
        {
          fullName: 'org/keep',
          repositoryUrl: 'https://github.com/org/keep',
          organizationName: 'Org',
          verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
          officialSourceUrl: 'https://summerofcode.withgoogle.com/archive/2026/projects/p1',
        },
        {
          fullName: 'org/new-repo',
          repositoryUrl: 'https://github.com/org/new-repo',
          organizationName: 'Org',
          verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
        },
      ],
      prevOrgs: [{ id: 'org', name: 'Org', officialUrl: 'https://org.dev', ideasUrl: null, summary: 'Old' }],
      nextOrgs: [{ id: 'org', name: 'Org', officialUrl: 'https://org.dev/', ideasUrl: null, summary: 'Old' }],
      fetchSucceeded: true,
    });

    expect(diffComplete.hasChanges).toBe(true);
    expect(diffComplete.addedRepos.map((r) => r.fullName)).toEqual(['org/new-repo']);
    expect(diffComplete.removedRepos.map((r) => r.fullName)).toEqual(['org/removed']);
    expect(diffComplete.changedVerificationStatuses).toHaveLength(1);
    expect(diffComplete.updatedSourceUrls).toHaveLength(1);
    // Trailing slash on officialUrl alone must not create false org metadata diff
    expect(diffComplete.changedOrganizations).toEqual([]);

    // Partial / failed fetch suppresses removals cleanly
    const diffIncomplete = computeSnapshotDiff({
      programId: 'gsoc-2026',
      prevRepos: [{ fullName: 'org/removed', repositoryUrl: 'https://github.com/org/removed', organizationName: 'Org' }],
      nextRepos: [],
      fetchSucceeded: false,
    });
    expect(diffIncomplete.removalSuppressedDueToFailure).toBe(true);
    expect(diffIncomplete.removedRepos).toEqual([]);

    const md = formatChangeSummaryMarkdown({ ok: true, dryRun: true, hadAnyValidDataChange: true, diffs: [diffComplete] });
    expect(md).toContain('Added repositories: 1');
    expect(md).toContain('Removed repositories: 1');
    expect(md).toContain('`org/new-repo`');
  });

  it('supports CLI dry-run, atomic temp-file writes, and failure preservation without modifying files on errors', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repology-b2b-'));
    try {
      const snapPath = path.join(tmpDir, 'snapshots.js');
      const freshPath = path.join(tmpDir, 'freshness.json');
      const reportPath = path.join(tmpDir, 'report.md');

      const initialOrgs = [
        {
          id: 'boa',
          name: 'Boa',
          githubOrg: 'boa-dev',
          officialUrl: 'https://boajs.dev',
          sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/boa',
          ideasUrl: 'https://boajs.dev/roadmap',
          summary: 'Old summary',
          languages: ['Rust'],
          confirmedRepos: [{ fullName: 'boa-dev/boa', officialSourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/boa' }],
          orgRepos: [],
        },
      ];
      const initialSnapshotObj = {
        OFFICIAL_SNAPSHOT_VERIFIED_DATE: '2026-12-10',
        GSOC_2026_OFFICIAL_ORGS: initialOrgs,
        GSOC_2027_OFFICIAL_ORGS: [],
        GSSOC_2026_OFFICIAL_PROJECTS: [],
        GSSOC_2027_OFFICIAL_PROJECTS: [],
      };
      const initialSnapContent = generateSnapshotsModuleSource({
        verifiedDate: '2026-12-10',
        gsoc2026: initialOrgs,
        gssoc2026: [],
      });
      fs.writeFileSync(snapPath, initialSnapContent, 'utf8');
      fs.writeFileSync(
        freshPath,
        JSON.stringify({
          schemaVersion: 1,
          programs: {
            'gsoc-2026': { programId: 'gsoc-2026', lastVerified: '2026-12-10', freshnessState: 'fresh' },
          },
        }),
        'utf8'
      );

      const liveFetchMock = vi.fn(async (url) => {
        const u = String(url);
        if (u.endsWith('/api/program/2026/')) {
          return makeJsonResponse({ slug: '2026', phase: 'program_archived', milestones: [] });
        }
        if (u.endsWith('/api/program/2026/organizations/')) {
          return makeJsonResponse([
            {
              slug: 'boa',
              name: 'Boa',
              website_url: 'https://boajs.dev',
              source_code: 'https://github.com/boa-dev/boa',
              ideas_link: 'https://boajs.dev/roadmap',
              tagline: 'Updated JS engine summary',
              tech_tags: ['rust'],
            },
          ]);
        }
        if (u.endsWith('/api/archive/programs/2026/organizations/')) {
          return makeJsonResponse([], 404);
        }
        if (u.endsWith('/api/archive/programs/2026/projects/')) {
          return makeJsonResponse([
            {
              id: 'p-new',
              title: 'Boa Parser Upgrade',
              organization_slug: 'boa',
              program_slug: '2026',
              project_code_url: 'https://github.com/boa-dev/boa-parser',
            },
          ]);
        }
        return makeJsonResponse({}, 404);
      });

      // 1. Dry-run leaves disk completely untouched
      const dryCode = await runCli(
        ['--dry-run', '--program', 'gsoc', '--year', '2026', '--report-file', reportPath],
        {
          currentSnapshots: initialSnapshotObj,
          snapshotsPath: snapPath,
          freshnessPath: freshPath,
          fetchImpl: liveFetchMock,
        }
      );
      expect(dryCode).toBe(0);
      expect(fs.readFileSync(snapPath, 'utf8')).toBe(initialSnapContent);
      expect(fs.existsSync(reportPath)).toBe(true);
      expect(fs.readFileSync(reportPath, 'utf8')).toContain('boa-dev/boa-parser');

      // 2. Failing upstream preserves previous snapshots cleanly
      const failCode = await runCli(
        ['--program', 'gsoc', '--year', '2026'],
        {
          currentSnapshots: initialSnapshotObj,
          snapshotsPath: snapPath,
          freshnessPath: freshPath,
          fetchImpl: vi.fn(async () => makeJsonResponse({ error: 'down' }, 503)),
        }
      );
      expect(failCode).toBe(1);
      expect(fs.readFileSync(snapPath, 'utf8')).toBe(initialSnapContent);
      const savedFreshAfterFail = JSON.parse(fs.readFileSync(freshPath, 'utf8'));
      expect(savedFreshAfterFail.programs['gsoc-2026'].freshnessState).toBe('refresh-failed');
      expect(savedFreshAfterFail.programs['gsoc-2026'].lastVerified).toBe('2026-12-10');

      // 3. Successful non-dry run atomically updates snapshot file with valid ESM syntax
      const okCode = await runCli(
        ['--program', 'gsoc', '--year', '2026'],
        {
          currentSnapshots: initialSnapshotObj,
          snapshotsPath: snapPath,
          freshnessPath: freshPath,
          fetchImpl: liveFetchMock,
          nowFn: () => Date.UTC(2026, 11, 14, 16, 0, 0),
        }
      );
      expect(okCode).toBe(0);
      const updatedSnap = fs.readFileSync(snapPath, 'utf8');
      expect(updatedSnap).toContain('boa-dev/boa-parser');
      expect(updatedSnap).toContain('2026-12-14');
      execFileSync(process.execPath, ['--check', snapPath]);

      // 3b. Repeated identical run on a later day sets shouldWriteSnapshots=false & shouldWriteFreshness=false (no empty PRs)
      const savedFreshAfterOk = JSON.parse(fs.readFileSync(freshPath, 'utf8'));
      const repeatReport = await runProgramSnapshotRefresh({
        currentSnapshots: {
          OFFICIAL_SNAPSHOT_VERIFIED_DATE: '2026-12-14',
          GSOC_2026_OFFICIAL_ORGS: [
            {
              id: 'boa',
              name: 'Boa',
              githubOrg: 'boa-dev',
              officialUrl: 'https://boajs.dev',
              sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/boa',
              ideasUrl: 'https://boajs.dev/roadmap',
              summary: 'Updated JS engine summary',
              languages: ['Rust'],
              confirmedRepos: [
                {
                  fullName: 'boa-dev/boa',
                  officialSourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/boa',
                },
                {
                  fullName: 'boa-dev/boa-parser',
                  officialSourceUrl: 'https://summerofcode.withgoogle.com/archive/2026/projects/p-new',
                },
              ],
              orgRepos: [],
            },
          ],
          GSOC_2027_OFFICIAL_ORGS: [],
          GSSOC_2026_OFFICIAL_PROJECTS: [],
          GSSOC_2027_OFFICIAL_PROJECTS: [],
        },
        currentFreshness: savedFreshAfterOk,
        program: 'gsoc',
        year: '2026',
        dryRun: false,
        fetchImpl: liveFetchMock,
        nowFn: () => Date.UTC(2026, 11, 15, 3, 17, 0),
      });
      expect(repeatReport.hadAnyValidDataChange).toBe(false);
      expect(repeatReport.shouldWriteSnapshots).toBe(false);
      expect(repeatReport.shouldWriteFreshness).toBe(false);

      // 4. Documented manual GSSoC import CLI updates GSSoC snapshot atomically without network calls
      const gssocImportFile = path.join(tmpDir, 'gssoc-2026-export.json');
      fs.writeFileSync(
        gssocImportFile,
        JSON.stringify([
          {
            title: 'Manual Imported App',
            admin_name: 'Community Maintainer',
            project_link: 'https://github.com/community-maintainer/manual-app',
            tech_stack: ['JavaScript'],
            gh: { stars: 19 },
          },
        ]),
        'utf8'
      );
      const manualFetchSpy = vi.fn();
      const gssocOk = await runCli(
        ['--program', 'gssoc', '--year', '2026', '--import-gssoc', gssocImportFile],
        {
          currentSnapshots: initialSnapshotObj,
          snapshotsPath: snapPath,
          freshnessPath: freshPath,
          fetchImpl: manualFetchSpy,
          nowFn: () => Date.UTC(2026, 11, 14, 16, 30, 0),
        }
      );
      expect(gssocOk).toBe(0);
      expect(manualFetchSpy).not.toHaveBeenCalled();
      expect(fs.readFileSync(snapPath, 'utf8')).toContain('community-maintainer/manual-app');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('distinguishes all six freshness states accurately without fabricating current date as verification date', async () => {
    const nowDec14 = Date.UTC(2026, 11, 14, 15, 0, 0);
    const activeDir = { programId: 'gsoc-2026', cohort: '2026', directoryAvailable: true, organizations: [{}], lastVerified: '2026-12-14' };
    const status = computeProgramStatus({ name: 'Test', edition: { label: '2026', startDate: '2026-01-01T00:00:00Z', endDate: '2026-12-31T00:00:00Z' }, lastUpdated: '2026-12-14' }, nowDec14);

    expect(
      evaluateDirectoryFreshness(activeDir, status, nowDec14, {
        freshnessState: 'fresh',
        ingestionMode: 'automated',
        lastSourceFetch: '2026-12-14T15:00:00Z',
        lastSnapshotRefresh: '2026-12-14T15:00:00Z',
        lastVerified: '2026-12-14',
      }).freshnessState
    ).toBe(FRESHNESS_STATES.FRESH);

    expect(
      evaluateDirectoryFreshness(activeDir, status, nowDec14, {
        freshnessState: 'refresh-failed',
        ingestionMode: 'automated',
        lastRefreshError: 'HTTP 503',
        lastVerified: '2026-06-01',
      })
    ).toMatchObject({
      freshnessState: FRESHNESS_STATES.REFRESH_FAILED,
      lastVerified: '2026-06-01', // Never fabricated as 2026-12-14!
    });

    expect(
      evaluateDirectoryFreshness(PROGRAM_DIRECTORIES['gssoc-2026'], status, nowDec14).freshnessState
    ).toBe(FRESHNESS_STATES.MANUAL_SNAPSHOT);

    // GSoC 2027 fetched HTTP 200 with unpublished [] before Feb 18, 2027 -> NOT_YET_PUBLISHED + preserves lastSourceFetch
    expect(
      evaluateDirectoryFreshness(PROGRAM_DIRECTORIES['gsoc-2027'], status, nowDec14)
    ).toMatchObject({
      freshnessState: FRESHNESS_STATES.NOT_YET_PUBLISHED,
      freshnessLabel: 'NOT_YET_PUBLISHED',
      freshnessTone: 'info',
      lastSourceFetch: '2026-12-14T15:35:11.982Z',
      lastSnapshotRefresh: null,
    });

    // Genuine unavailability / outage or post-publication missing list stays SOURCE_UNAVAILABLE
    expect(
      evaluateDirectoryFreshness(PROGRAM_DIRECTORIES['gssoc-2027'], status, nowDec14).freshnessState
    ).toBe(FRESHNESS_STATES.SOURCE_UNAVAILABLE);
    expect(
      evaluateDirectoryFreshness(PROGRAM_DIRECTORIES['hacktoberfest'], status, nowDec14).freshnessState
    ).toBe(FRESHNESS_STATES.SOURCE_UNAVAILABLE);
    expect(
      evaluateDirectoryFreshness(PROGRAM_DIRECTORIES['gsoc-2027'], status, nowDec14, {
        freshnessState: 'source-unavailable',
        lastRefreshError: 'HTTP 503',
      }).freshnessState
    ).toBe(FRESHNESS_STATES.SOURCE_UNAVAILABLE);
    expect(
      evaluateDirectoryFreshness(PROGRAM_DIRECTORIES['gsoc-2027'], status, Date.UTC(2027, 1, 20, 12, 0, 0)).freshnessState
    ).toBe(FRESHNESS_STATES.SOURCE_UNAVAILABLE);

    expect(
      evaluateDirectoryFreshness(
        { programId: 'old', cohort: '2025', directoryAvailable: true, organizations: [{}], lastVerified: '2025-01-01' },
        status,
        nowDec14,
        { ingestionMode: 'automated', lastVerified: '2025-01-01' }
      ).freshnessState
    ).toBe(FRESHNESS_STATES.STALE);

    // UI integration renders real timestamps and manual-snapshot warning honestly
    const container = document.createElement('div');
    mountHubRoute(container, parseHubRoute('/hub/programs/repositories'), {
      search: '?program=gssoc&year=2026',
      hubClient: createHubApiClient({ fetchImpl: vi.fn() }),
    });
    await vi.waitFor(() => {
      expect(container.textContent).toContain('MANUALLY_MAINTAINED_SNAPSHOT');
    });
    expect(container.textContent).toContain('Last Verified: 2026-12-14');
    unmountHub();

    // Repository Explorer for GSoC 2027 renders NOT_YET_PUBLISHED, preserved Last Source Fetch, and 0 matching repos
    const repos2027Host = document.createElement('div');
    mountHubRoute(repos2027Host, parseHubRoute('/hub/programs/repositories'), {
      search: '?program=gsoc&year=2027',
      nowFn: () => nowDec14,
      hubClient: createHubApiClient({ fetchImpl: vi.fn() }),
    });
    await vi.waitFor(() => {
      expect(repos2027Host.textContent).toContain('2027 OFFICIAL REPOSITORY LISTS NOT YET PUBLISHED');
    });
    expect(repos2027Host.textContent).toContain('Status: NOT_YET_PUBLISHED');
    expect(repos2027Host.textContent).toContain('Last Snapshot Refresh: Not yet published');
    expect(repos2027Host.textContent).toContain('Upcoming Roster Publish Date: 2027-02-18');
    expect(repos2027Host.textContent).toContain('0 MATCHING REPOSITORIES');
    expect(repos2027Host.textContent).not.toContain('SOURCE_UNAVAILABLE');
    unmountHub();

    // Programs Explorer for GSoC 2027 displays clear upcoming/unpublished status + Last Source Fetch
    const programs2027Host = document.createElement('div');
    mountHubRoute(programs2027Host, parseHubRoute('/hub/programs'), {
      search: '?program=gsoc-2027',
      nowFn: () => nowDec14,
      hubClient: createHubApiClient({ fetchImpl: vi.fn() }),
    });
    await vi.waitFor(() => {
      expect(programs2027Host.textContent).toContain('NOT_YET_PUBLISHED');
    });
    expect(programs2027Host.textContent).toContain('UPCOMING // ORGS_PUBLISH_2027-02-18');
    expect(programs2027Host.textContent).toContain('Last Snapshot Refresh: Not yet published');
    expect(programs2027Host.textContent).toContain('phase: program_announce');
    expect(programs2027Host.textContent).not.toContain('SOURCE_UNAVAILABLE');
  });

  it('configures scheduled GitHub Actions workflow safely with least privilege, PR creation, and no auto-merge or deploy', () => {
    const wfPath = path.resolve(process.cwd(), '.github/workflows/refresh-programs.yml');
    expect(fs.existsSync(wfPath)).toBe(true);
    const yaml = fs.readFileSync(wfPath, 'utf8');

    expect(yaml).toContain('schedule:');
    expect(yaml).toContain('cron:');
    expect(yaml).toContain('workflow_dispatch:');
    expect(yaml).toContain('permissions:');
    expect(yaml).toContain('contents: read');
    expect(yaml).toContain('pull-requests: write');
    expect(yaml).toContain('npm run programs:refresh');
    expect(yaml).toContain('npm test');
    expect(yaml).toContain('npm run build');
    expect(yaml).toContain('git fetch --depth=1 origin "${BRANCH}"');
    expect(yaml).toContain('--force-with-lease');
    expect(yaml).toContain('gh pr create');
    expect(yaml).not.toContain('gh pr merge');
    expect(yaml).not.toContain('vercel deploy');
    expect(yaml).not.toContain('GH_PAT');
  });

  it('hardens SSRF blocklist, robots.txt parsing/fail-closed behavior, manual redirects, HTTPS ideas hydration, anchors, and token redaction', async () => {
    // Trailing dot, 0.0.0.0/8, and CGNAT 100.64.0.0/10 are rejected
    expect(validateSafeFetchUrl('http://localhost./').ok).toBe(false);
    expect(validateSafeFetchUrl('http://0.1.2.3/').ok).toBe(false);
    expect(validateSafeFetchUrl('http://100.64.0.1/').ok).toBe(false);
    expect(validateSafeFetchUrl('https://[::ffff:127.0.0.1]/').ok).toBe(false);

    // Subsequent User-agent block after blank line must not leak Allow rules into '*'
    const parsedRules = parseRobotsTxt(
      'User-agent: *\nDisallow: /private\n\nUser-agent: Googlebot\nAllow: /private\n'
    );
    expect(isUrlAllowedByRobots('https://example.org/private/ideas', parsedRules)).toBe(false);

    // robots.txt HTTP 503 fails closed; 404 allows per RFC 9309
    const fetch503 = vi.fn(async () => new Response('error', { status: 503 }));
    const denied = await checkRemoteAccessPermission('https://flaky.example.org/ideas', { fetchImpl: fetch503 });
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toBe('ROBOTS_UNAVAILABLE');

    const fetch404 = vi.fn(async () => new Response('', { status: 404 }));
    const allowed404 = await checkRemoteAccessPermission('https://open.example.org/ideas', { fetchImpl: fetch404 });
    expect(allowed404.allowed).toBe(true);

    // Manual redirect blocks SSRF hop BEFORE issuing second fetch
    const requestedUrls = [];
    const redirectFetch = vi.fn(async (url) => {
      requestedUrls.push(String(url));
      return new Response('', {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      });
    });
    const redirRes = await fetchBoundedResource('https://safe.example.org/ideas', {
      fetchImpl: redirectFetch,
      requireHttps: true,
    });
    expect(redirRes.ok).toBe(false);
    expect(redirRes.errorCode).toBe('UNSAFE_REDIRECT');
    expect(requestedUrls).toEqual(['https://safe.example.org/ideas']);

    // Ideas hydration enforces HTTPS
    const httpOrgRes = await hydrateGSoCOrgFromIdeasPage(
      { name: 'Plain', ideasUrl: 'http://plain.example.org/ideas' },
      { year: 2026, verifiedDate: '2026-12-14', fetchImpl: redirectFetch }
    );
    expect(httpOrgRes.ok).toBe(false);
    expect(httpOrgRes.errorCode).toBe('HTTPS_REQUIRED');

    // Fragment anchor encoding and expanded token redaction prefixes
    expect(buildGithubFileUrl('a', 'b', 'main', 'README.md', 'foo" onclick="alert(1)')).toBe(
      'https://github.com/a/b/blob/main/README.md#foo%22%20onclick%3D%22alert(1)'
    );
    expect(redactSensitiveText('gho_abc123 ghu_def456 ghs_ghi789 ghr_jkl012')).toBe(
      '[REDACTED] [REDACTED] [REDACTED] [REDACTED]'
    );
  });
});
