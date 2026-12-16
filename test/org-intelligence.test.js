// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildOrganisationReadinessProfile,
  evaluateOrgDocumentation,
  evaluateOrgMentorship,
  extractCommunityChannels,
} from '../src/hub/org-intelligence.js';
import {
  buildGSoCGSSoCSuitabilityEntries,
  evaluateProgramOrgSuitability,
} from '../src/hub/beginner-discovery.js';
import {
  ensureProgramDirectoriesLoaded,
  getDirectoryForProgram,
} from '../src/hub/programs-directories.js';
import { mountHubBeginnerView } from '../src/hub/hub-beginner-view.js';
import { mountHubShell } from '../src/hub/hub-shell.js';
import { getHubRouteTabs, parseHubRoute, unmountHub } from '../src/hub/hub-router.js';
import { createHubApiClient } from '../src/hub/hub-api.js';

const NOW_MS = Date.parse('2026-12-15T12:00:00Z');

function makeOrgEntry(overrides = {}) {
  return {
    id: overrides.id || 'gsoc-2026:acme',
    orgId: overrides.orgId || 'acme',
    programKey: overrides.programKey || 'gsoc',
    programLabel: overrides.programLabel || 'GSoC 2026',
    year: overrides.year ?? 2026,
    name: overrides.name || 'Acme OSS',
    summary: overrides.summary || 'Beginner-friendly web developer toolkit for students.',
    primaryRepoFullName:
      overrides.primaryRepoFullName !== undefined ? overrides.primaryRepoFullName : 'acme/toolkit',
    representativeRepos: overrides.representativeRepos || [
      {
        fullName: 'acme/toolkit',
        language: 'Python',
        beginnerFriendlyHint: true,
        verificationStatus: 'OFFICIALLY_PARTICIPATING',
        officialSourceUrl: 'https://summerofcode.withgoogle.com/archive/2026/projects/123',
      },
    ],
    languages: overrides.languages || ['Python'],
    difficulty: overrides.difficulty || 'Easy',
    difficultyScore: overrides.difficultyScore ?? 2,
    difficultyReasons: overrides.difficultyReasons || ['Uses beginner-accessible languages (Python).'],
    verifiedProjectCount:
      overrides.verifiedProjectCount !== undefined ? overrides.verifiedProjectCount : 6,
    intakeBand: overrides.intakeBand || '5+',
    isHighIntake: overrides.isHighIntake ?? true,
    intakeLabel: overrides.intakeLabel || 'Unavailable',
    intakeDetail: overrides.intakeDetail || 'Reliable student intake data is unavailable in this snapshot.',
    archivedProjectsLabel: overrides.archivedProjectsLabel || '6 archived projects (2026)',
    hasActualIntake: overrides.hasActualIntake ?? false,
    hasMentorshipLink: overrides.hasMentorshipLink ?? true,
    hasGithubIdeas: overrides.hasGithubIdeas ?? true,
    hasBeginnerFlag: overrides.hasBeginnerFlag ?? true,
    mentorshipStatus: overrides.mentorshipStatus || 'Ideas list published',
    mentorshipDetail: overrides.mentorshipDetail || 'Mentor response time not measured.',
    hasSummary: overrides.hasSummary ?? true,
    docsClarityStatus: overrides.docsClarityStatus || 'GitHub ideas docs linked',
    docsClarityDetail: overrides.docsClarityDetail || 'README not bulk-checked.',
    beginnerOpportunityLabel: overrides.beginnerOpportunityLabel || '1 linked repo',
    officialUrl: overrides.officialUrl !== undefined ? overrides.officialUrl : 'https://acme.org/',
    sourceUrl:
      overrides.sourceUrl !== undefined
        ? overrides.sourceUrl
        : 'https://summerofcode.withgoogle.com/programs/2026/organizations/acme',
    ideasUrl:
      overrides.ideasUrl !== undefined
        ? overrides.ideasUrl
        : 'https://github.com/acme/toolkit/wiki/GSoC-2026-Ideas',
    lastVerified: '2026-12-14',
    isHistorical: true,
    ...(overrides.verifiedMentors ? { verifiedMentors: overrides.verifiedMentors } : {}),
  };
}

function makeCompleteAnalysisData(overrides = {}) {
  return {
    owner: 'acme',
    repo: 'toolkit',
    defaultBranch: 'main',
    metadata: { pushed_at: '2026-12-01T00:00:00Z' },
    treeTruncated: false,
    treeError: null,
    contentsError: null,
    manifestError: null,
    readmeError: null,
    ciWorkflowPath: '.github/workflows/ci.yml',
    envData: { hasEnvFile: true, fileName: '.env.example' },
    setupGuides: [
      { category: 'install', command: 'pip install -r requirements.txt' },
      { category: 'test', command: 'pytest' },
    ],
    treeEntries: [
      { path: 'README.md' },
      { path: 'CONTRIBUTING.md' },
      { path: 'CODE_OF_CONDUCT.md' },
      { path: 'docs/getting-started.md' },
      { path: '.github/PULL_REQUEST_TEMPLATE.md' },
      { path: '.github/ISSUE_TEMPLATE/bug.yml' },
      { path: '.github/workflows/ci.yml' },
      { path: '.env.example' },
    ],
    readmeText: [
      '# Acme Toolkit',
      'A complete open source Python toolkit built for first-time contributors and college students exploring open source software.',
      '## Getting Started',
      'Fork the repository and join our community at https://discord.gg/acmedev or ask questions on https://forum.acme.org/c/gsoc.',
      '## Installation',
      'Run `pip install -r requirements.txt` and copy `.env.example` to `.env` before starting the local server.',
      '## Testing',
      'Run `pytest` to verify all unit tests pass before opening your pull request.',
    ].join('\n\n'),
    fetchedAt: NOW_MS,
    ...overrides,
  };
}

function mountTestShell() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  return mountHubShell(host, parseHubRoute('/hub/programs/beginner'), {
    tabs: getHubRouteTabs(),
    eyebrow: 'Open Source Hub',
    badges: [],
  });
}

describe('Feature 3 — Organisation Mentorship & Documentation Intelligence', () => {
  beforeEach(async () => {
    unmountHub();
    document.body.innerHTML = '';
    window.localStorage?.clear();
    await ensureProgramDirectoriesLoaded();
  });

  it('1. flags missing README and CONTRIBUTING.md accurately as missing (not unavailable)', () => {
    const res = evaluateOrgDocumentation(
      makeCompleteAnalysisData({
        readmeText: '',
        readmeError: { kind: 'not-found', status: 404, message: 'Not Found' },
        treeEntries: [{ path: 'src/index.py' }],
        setupGuides: [],
        envData: { hasEnvFile: false },
        ciWorkflowPath: null,
      }),
      { nowMs: NOW_MS }
    );
    const readme = res.checks.find((c) => c.id === 'readme');
    const contrib = res.checks.find((c) => c.id === 'contributing');
    expect(readme.status).toBe('missing');
    expect(readme.provenance).toBe('verified');
    expect(contrib.status).toBe('missing');
    expect(contrib.provenance).toBe('verified');
    expect(res.classification).toBe('Difficult to Get Started');
  });

  it('2. distinguishes complete Beginner Friendly docs from Partially Documented and Insufficient Information', () => {
    const full = evaluateOrgDocumentation(makeCompleteAnalysisData(), { nowMs: NOW_MS });
    expect(full.classification).toBe('Beginner Friendly');
    expect(full.tone).toBe('nominal');
    expect(full.ratio).toBeGreaterThanOrEqual(0.72);

    const partial = evaluateOrgDocumentation(
      makeCompleteAnalysisData({
        treeEntries: [{ path: 'README.md' }, { path: 'src/app.py' }],
        setupGuides: [],
        envData: { hasEnvFile: false },
        ciWorkflowPath: null,
      }),
      { nowMs: NOW_MS }
    );
    expect(partial.classification).toBe('Partially Documented');
    expect(partial.tone).toBe('warning');

    const insufficient = evaluateOrgDocumentation(null, { nowMs: NOW_MS });
    expect(insufficient.classification).toBe('Insufficient Information');
    expect(insufficient.evaluatedCount).toBe(0);
    expect(insufficient.checks.every((c) => c.provenance === 'unavailable')).toBe(true);
  });

  it('3. flags missing setup and testing instructions accurately while treating CI-only as partial', () => {
    const noSetupOrTest = evaluateOrgDocumentation(
      makeCompleteAnalysisData({
        readmeText: '# Short Project\n\nJust a short description with no installation or testing steps at all in this README text.',
        setupGuides: [],
        envData: { hasEnvFile: false },
        ciWorkflowPath: null,
      }),
      { nowMs: NOW_MS }
    );
    expect(noSetupOrTest.checks.find((c) => c.id === 'setupClarity').status).toBe('missing');
    expect(noSetupOrTest.checks.find((c) => c.id === 'testing').status).toBe('missing');

    const ciOnly = evaluateOrgDocumentation(
      makeCompleteAnalysisData({
        readmeText: '# Short Project\n\nNo local testing guide provided.',
        setupGuides: [],
        envData: { hasEnvFile: false },
        ciWorkflowPath: '.github/workflows/test.yml',
      }),
      { nowMs: NOW_MS }
    );
    expect(ciOnly.checks.find((c) => c.id === 'testing').status).toBe('partial');
    expect(ciOnly.checks.find((c) => c.id === 'testing').provenance).toBe('estimate');
  });

  it('4. reports missing mentor information honestly without inventing names or friendliness', () => {
    const org = makeOrgEntry({ ideasUrl: '', sourceUrl: '', officialUrl: '' });
    const mentor = evaluateOrgMentorship(org, null, null);
    expect(mentor.status).toBe('unavailable');
    expect(mentor.namedMentors).toEqual([]);
    expect(mentor.mentorsNote).toContain('not published in this snapshot');
    expect(mentor.responsiveness.status).toBe('unavailable');
    expect(mentor.responsiveness.detail).not.toMatch(/is friendly|is responsive/i);
  });

  it('5. separates verified mentors (HTTPS profile + source) from unverified mentor entries', () => {
    const org = makeOrgEntry({
      verifiedMentors: [
        {
          name: 'Ada Lovelace',
          profileUrl: 'https://github.com/adalovelace',
          sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/acme',
        },
        {
          name: 'Unverified Name',
          profileUrl: 'javascript:alert(1)',
          sourceUrl: 'https://acme.org/team',
        },
        {
          name: 'Missing Source',
          profileUrl: 'https://github.com/someone',
          sourceUrl: '',
        },
      ],
    });
    const mentor = evaluateOrgMentorship(org, null, null);
    expect(mentor.status).toBe('available');
    expect(mentor.namedMentors.map((m) => m.name)).toEqual(['Ada Lovelace']);
    expect(mentor.unverifiedMentorCount).toBe(2);
    expect(mentor.mentorsNote).toContain('2 unverified record(s) excluded');
  });

  it('6. handles missing student intake data honestly for GSSoC 2026 and unarchived GSoC orgs', () => {
    const entries = buildGSoCGSSoCSuitabilityEntries({ getDirectory: getDirectoryForProgram, year: 2026 });
    const gssocSample = entries.find((e) => e.programKey === 'gssoc');
    const gssocMentor = evaluateOrgMentorship(gssocSample, null, null);
    expect(gssocMentor.participation.summary).toContain('student intake count is unavailable');

    const gsocNoArchive = makeOrgEntry({ verifiedProjectCount: null, intakeBand: 'unavailable', isHighIntake: false });
    const gsocMentor = evaluateOrgMentorship(gsocNoArchive, null, null);
    expect(gsocMentor.participation.status).toBe('unavailable');
    expect(gsocMentor.participation.summary).toContain('total student intake unavailable');
  });

  it('7. distinguishes verified facts, estimates, and unavailable values explicitly', () => {
    const data = makeCompleteAnalysisData({
      metadata: { pushed_at: '2024-01-01T00:00:00Z' },
    });
    const profile = buildOrganisationReadinessProfile(makeOrgEntry(), {
      analysisData: data,
      issuesSample: [
        { isUnassigned: true, commentsCount: 2, updatedAt: '2026-12-10T00:00:00Z' },
        { isUnassigned: false, commentsCount: 4, updatedAt: '2026-12-12T00:00:00Z' },
      ],
      nowMs: NOW_MS,
    });
    expect(profile.documentation.checks.find((c) => c.id === 'contributing').provenance).toBe('verified');
    expect(profile.documentation.checks.find((c) => c.id === 'freshness').provenance).toBe('estimate');
    expect(profile.documentation.checks.find((c) => c.id === 'freshness').status).toBe('missing');
    expect(profile.mentorship.responsiveness.provenance).toBe('verified');
    expect(profile.mentorship.responsiveness.detail).toContain('does not measure mentor friendliness');
  });

  it('8. handles invalid URLs, truncated trees, and non-404 API errors cleanly', () => {
    const channels = extractCommunityChannels({
      orgEntry: makeOrgEntry({
        officialUrl: 'http://discord.gg/insecure',
        ideasUrl: 'https://forum.acme.org/gsoc',
      }),
      readmeText: 'Chat: https://discord.gg/acmedev and bad: javascript:evil() and https://discord.gg/acmedev',
    });
    expect(channels.length).toBe(2);
    expect(channels.every((c) => c.url.startsWith('https://'))).toBe(true);

    const errored = evaluateOrgDocumentation(
      makeCompleteAnalysisData({
        readmeText: '',
        readmeError: { kind: 'rate-limit', status: 403, message: 'Rate limit exceeded' },
        treeTruncated: true,
        treeEntries: [],
        contentsError: { kind: 'server', status: 503, message: 'Down' },
        manifestError: { kind: 'server', status: 503, message: 'Down' },
        setupGuides: [],
        envData: { hasEnvFile: false },
        ciWorkflowPath: null,
      }),
      { nowMs: NOW_MS }
    );
    expect(errored.classification).toBe('Insufficient Information');
    expect(errored.checks.find((c) => c.id === 'readme').status).toBe('unavailable');
    expect(errored.checks.find((c) => c.id === 'contributing').status).toBe('unavailable');
  });

  it('9. produces deterministic documentation results across repeated runs', () => {
    const data = makeCompleteAnalysisData();
    const first = evaluateOrgDocumentation(data, { nowMs: NOW_MS });
    const second = evaluateOrgDocumentation(data, { nowMs: NOW_MS });
    expect(first).toEqual(second);
  });

  it('10. enforces GSoC/GSSoC-only scope and rejects unrelated competitions', () => {
    expect(evaluateProgramOrgSuitability({ id: 'k8s', name: 'Kubernetes' }, { programKey: 'cncf-lfx' })).toBeNull();
    expect(evaluateOrgMentorship({ programKey: 'hacktoberfest', name: 'Other' })).toBeNull();
    expect(buildOrganisationReadinessProfile({ programKey: 'outreachy', name: 'Outreachy Org' })).toBeNull();
  });

  it('11 & 12. issues zero GitHub requests during ordinary rendering/profile open and avoids N+1 on explicit inspection', async () => {
    const fetchMock = vi.fn();
    const analyzeSpy = vi.fn().mockResolvedValue({ ok: true, data: makeCompleteAnalysisData() });
    const shell = mountTestShell();

    mountHubBeginnerView(shell, {
      hubClient: createHubApiClient({ fetchImpl: fetchMock }),
      analyzeRepo: analyzeSpy,
      nowFn: () => NOW_MS,
    });

    // Zero network requests on org list render
    expect(fetchMock).not.toHaveBeenCalled();
    expect(analyzeSpy).not.toHaveBeenCalled();

    // Open profile -> still 0 requests!
    const profileBtn = shell.root.querySelector('[data-view-profile-id]');
    expect(profileBtn).not.toBeNull();
    profileBtn.click();
    expect(shell.root.querySelector('[data-org-profile-id]')).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(analyzeSpy).not.toHaveBeenCalled();
    expect(shell.root.textContent).toContain('Insufficient Information');

    // Explicit click on Inspect Repository Docs -> exactly 1 single call (no N+1)
    shell.root.querySelector('#btn-profile-inspect-docs').click();
    await vi.waitFor(() => {
      expect(shell.root.textContent).toContain('Beginner Friendly');
    });
    expect(analyzeSpy).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(shell.root.textContent).toContain('Discord');

    // Leaving and re-opening profile reuses cached analysis (0 extra calls!)
    shell.root.querySelector('#btn-beginner-profile-back').click();
    shell.root.querySelector('[data-view-profile-id]').click();
    expect(shell.root.textContent).toContain('Beginner Friendly');
    expect(analyzeSpy).toHaveBeenCalledTimes(1);
  });

  it('13. renders loading, error, and empty states cleanly on organisation profiles', async () => {
    let rejectDeferred;
    const analyzeSpy = vi.fn(
      () =>
        new Promise((resolve) => {
          rejectDeferred = resolve;
        })
    );
    const shell = mountTestShell();

    // Unknown ?org= shows honest empty/not-found state
    mountHubBeginnerView(shell, {
      search: '?org=nonexistent-org-xyz',
      analyzeRepo: analyzeSpy,
      nowFn: () => NOW_MS,
    });
    expect(shell.root.textContent).toContain('GSoC or GSSoC organisation not found');

    // Navigate back via empty state action -> open real org -> trigger loading then error state
    shell.root.querySelector('.hub-state-panel button').click();
    shell.root.querySelector('[data-view-profile-id]').click();
    shell.root.querySelector('#btn-profile-inspect-docs').click();
    expect(shell.root.textContent).toContain('Inspecting repository docs');

    rejectDeferred({ ok: false, error: { status: 503, code: 'UPSTREAM_ERROR', message: 'GitHub API unavailable' } });
    await vi.waitFor(() => {
      expect(shell.root.textContent).toContain('GitHub API unavailable');
    });
  });

  it('14. preserves Feature 2 filters, tabs, and 2027 isolation alongside profile navigation', () => {
    const shell = mountTestShell();
    mountHubBeginnerView(shell, { nowFn: () => NOW_MS });

    // Feature 2 filter still works cleanly (no snapshot-only Easy)
    const diffSel = shell.root.querySelector('#beginner-filter-difficulty');
    diffSel.value = 'medium';
    diffSel.dispatchEvent(new Event('change'));
    expect(shell.root.textContent).toContain('Medium (historical 2026 estimate)');
    diffSel.value = 'insufficient';
    diffSel.dispatchEvent(new Event('change'));
    expect(shell.root.querySelector('#beginner-orgs-results')).toBeTruthy();

    const yearSel = shell.root.querySelector('#beginner-filter-year');
    yearSel.value = '2027';
    yearSel.dispatchEvent(new Event('change'));
    expect(shell.root.textContent).toContain('2027 GSoC and GSSoC lists are not published yet');

    // Tabs still switch cleanly
    shell.root.querySelector('[data-beginner-tab="issues"]').click();
    expect(shell.root.querySelector('#beginner-issue-repo')).not.toBeNull();
    shell.root.querySelector('[data-beginner-tab="pinned"]').click();
    expect(shell.root.textContent).toContain('No pinned GSoC or GSSoC picks yet');
  });

  it('15. distinguishes README file existence from usable setup instructions', () => {
    const fluffReadme = [
      '# Project Overview',
      'This open source platform provides extensible plugins, high throughput, and community extensions for many workflows across teams.',
      '## Features',
      'Supports modular plugins, clean telemetry dashboards, extensible exports, and community governance.',
      '## Architecture',
      'Built around a clean event bus with decoupled adapters and lightweight plugins.',
      '## License',
      'MIT License — see LICENSE file for complete terms.',
    ].join('\n\n');

    const res = evaluateOrgDocumentation(
      makeCompleteAnalysisData({
        readmeText: fluffReadme,
        setupGuides: [],
        envData: { hasEnvFile: false },
        ciWorkflowPath: null,
        treeEntries: [{ path: 'README.md' }, { path: 'CONTRIBUTING.md' }, { path: 'LICENSE' }],
      }),
      { nowMs: NOW_MS }
    );

    expect(res.documentationStages.fileExists.met).toBe(true);
    expect(res.documentationStages.usefulInstructionsExist.met).toBe(false);
    expect(res.checks.find((c) => c.id === 'readme').status).toBe('partial');
    expect(res.classification).not.toBe('Beginner Friendly');
    expect(res.setupReadiness.classification).toBe('Hard');
    expect(res.setupReadiness.missingOrAmbiguousSteps.some((s) => /no usable installation|installation command/i.test(s))).toBe(true);
  });

  it('16. classifies detailed README with manifest-backed install and test instructions as Easy setup readiness', () => {
    const detailed = evaluateOrgDocumentation(
      makeCompleteAnalysisData({
        setupGuides: [
          { category: 'install', command: 'pip install -r requirements.txt', confidence: 'Repository-confirmed' },
          { category: 'test', command: 'pytest', confidence: 'Repository-confirmed' },
        ],
        readmeText: [
          '# Acme Toolkit',
          'A complete open source Python toolkit built for first-time contributors exploring open source software.',
          'Documentation portal: https://docs.acme.org/getting-started',
          '## Getting Started',
          'Fork the repository and install Python 3.11+ before starting.',
          '## Installation',
          'Run `pip install -r requirements.txt` and copy `.env.example` to `.env`.',
          '## Testing',
          'Run `pytest` to verify all unit tests pass locally.',
        ].join('\n\n'),
      }),
      { nowMs: NOW_MS }
    );

    expect(detailed.classification).toBe('Beginner Friendly');
    expect(detailed.documentationStages.fileExists.met).toBe(true);
    expect(detailed.documentationStages.usefulInstructionsExist.met).toBe(true);
    expect(detailed.documentationStages.sufficientlySpecific.met).toBe(true);
    expect(detailed.documentationStages.setupStepsVerifiable.met).toBe(true);
    expect(detailed.documentationStages.beginnerContributionGuidanceExists.met).toBe(true);
    expect(detailed.setupReadiness.classification).toBe('Easy');
    expect(detailed.testingReadiness.rating).toBe('Easy');
    expect(detailed.contributionGuidance.rating).toBe('Easy');
    expect(detailed.setupReadiness.toolsAndVersions.items.some((t) => /Python 3\.11\+/.test(t))).toBe(true);
    expect(detailed.discoverableLinks.some((l) => l.url === 'https://docs.acme.org/getting-started')).toBe(true);
  });

  it('17. flags missing CONTRIBUTING.md cleanly across documentation stages, guidance, and setup readiness', () => {
    const res = evaluateOrgDocumentation(
      makeCompleteAnalysisData({
        treeEntries: [
          { path: 'README.md' },
          { path: '.github/workflows/ci.yml' },
          { path: '.env.example' },
        ],
      }),
      { nowMs: NOW_MS }
    );

    expect(res.checks.find((c) => c.id === 'contributing').status).toBe('missing');
    expect(res.documentationStages.beginnerContributionGuidanceExists.met).toBe(false);
    expect(res.contributionGuidance.rating).toBe('Hard');
    expect(res.setupReadiness.classification).toBe('Medium');
    expect(res.missingDocumentation.some((m) => m.id === 'contributing')).toBe(true);
  });

  it('18. detects incomplete or ambiguous setup instructions such as conflicting lockfiles and README-only commands', () => {
    const conflicting = evaluateOrgDocumentation(
      makeCompleteAnalysisData({
        setupGuides: [
          {
            title: 'Ambiguous Package Manager (Conflicting Lockfiles)',
            confidence: 'Not verified',
            evidence: 'package-lock.json, yarn.lock',
            note: 'Multiple package manager lockfiles were found.',
            isWarning: true,
          },
          { category: 'install', command: 'npm install', confidence: 'Suggested' },
          { category: 'test', command: 'npm test', confidence: 'Repository-confirmed' },
        ],
      }),
      { nowMs: NOW_MS }
    );

    expect(conflicting.documentationStages.setupStepsVerifiable.met).toBe(false);
    expect(conflicting.setupReadiness.classification).not.toBe('Easy');
    expect(conflicting.setupReadiness.missingOrAmbiguousSteps.some((s) => /Conflicting package-manager lockfiles/i.test(s))).toBe(true);

    const readmeOnly = evaluateOrgDocumentation(
      makeCompleteAnalysisData({
        setupGuides: [
          { title: 'README Documented Command', category: 'install', command: 'make dev', confidence: 'Not verified' },
        ],
        ciWorkflowPath: null,
        depData: { hasManifest: false },
      }),
      { nowMs: NOW_MS }
    );

    expect(readmeOnly.documentationStages.setupStepsVerifiable.met).toBe(false);
    expect(readmeOnly.setupReadiness.classification).toBe('Medium');
  });

  it('19. evaluates environment variables and external database/service dependencies accurately', () => {
    const heavyEnvAndDb = evaluateOrgDocumentation(
      makeCompleteAnalysisData({
        treeEntries: [
          { path: 'README.md' },
          { path: 'CONTRIBUTING.md' },
          { path: 'docker-compose.yml' },
          { path: '.env.example' },
          { path: '.github/PULL_REQUEST_TEMPLATE.md' },
          { path: '.github/ISSUE_TEMPLATE/bug.yml' },
        ],
        envData: {
          hasEnvFile: true,
          fileName: '.env.example',
          totalCount: 5,
          secretCount: 3,
          entries: [
            { key: 'DATABASE_URL', value: 'postgres://localhost/app', required: true, type: { typeId: 'url', isSecret: false } },
            { key: 'REDIS_URL', value: 'redis://localhost:6379', required: true, type: { typeId: 'url', isSecret: false } },
            { key: 'JWT_SECRET', value: '', required: true, type: { typeId: 'secret', isSecret: true } },
            { key: 'API_KEY', value: '', required: true, type: { typeId: 'secret', isSecret: true } },
            { key: 'SESSION_SECRET', value: '', required: true, type: { typeId: 'secret', isSecret: true } },
          ],
        },
        depData: {
          hasManifest: true,
          manifestType: 'package.json',
          allDependencies: [{ name: 'pg' }, { name: 'ioredis' }],
        },
      }),
      { nowMs: NOW_MS }
    );

    expect(heavyEnvAndDb.setupReadiness.externalServices.items.some((s) => /PostgreSQL/.test(s))).toBe(true);
    expect(heavyEnvAndDb.setupReadiness.externalServices.items.some((s) => /Redis/.test(s))).toBe(true);
    expect(heavyEnvAndDb.setupReadiness.externalServices.items.some((s) => /Docker/.test(s))).toBe(true);
    expect(heavyEnvAndDb.setupReadiness.configComplexity.level).toBe('High');
    expect(heavyEnvAndDb.setupReadiness.envRequirements.secretCount).toBe(3);
    expect(heavyEnvAndDb.setupReadiness.classification).not.toBe('Easy');

    // Referenced env vars without .env.example template
    const missingEnvTemplate = evaluateOrgDocumentation(
      makeCompleteAnalysisData({
        readmeText: `${makeCompleteAnalysisData().readmeText}\n\nCopy .env and set DATABASE_URL and AUTH_SECRET before booting.`,
        envData: { hasEnvFile: false, fileName: '', entries: [], secretCount: 0, totalCount: 0 },
      }),
      { nowMs: NOW_MS }
    );
    expect(missingEnvTemplate.setupReadiness.envRequirements.status).toBe('ambiguous');
    expect(missingEnvTemplate.setupReadiness.envRequirements.provenance).toBe('estimate');
    expect(missingEnvTemplate.setupReadiness.classification).not.toBe('Easy');
  });

  it('20. separates missing local testing instructions from CI-only estimation', () => {
    const noTests = evaluateOrgDocumentation(
      makeCompleteAnalysisData({
        readmeText: [
          '# App Repo',
          'Open source project built for contributors.',
          '## Getting Started',
          'Read docs to get started locally.',
          '## Installation',
          'Run `pip install -r requirements.txt` to install packages.',
        ].join('\n\n'),
        setupGuides: [{ category: 'install', command: 'pip install -r requirements.txt' }],
        ciWorkflowPath: null,
      }),
      { nowMs: NOW_MS }
    );

    expect(noTests.checks.find((c) => c.id === 'testing').status).toBe('missing');
    expect(noTests.testingReadiness.rating).toBe('Hard');
    expect(noTests.setupReadiness.classification).toBe('Medium');
    expect(noTests.missingDocumentation.some((m) => m.id === 'testing')).toBe(true);
  });

  it('21. handles truncated trees, API errors, and malformed documentation inputs without crashing or guessing', () => {
    const truncated = evaluateOrgDocumentation(
      makeCompleteAnalysisData({
        treeTruncated: true,
        treeEntries: [{ path: 'README.md' }],
      }),
      { nowMs: NOW_MS }
    );
    expect(truncated.checks.find((c) => c.id === 'contributing').status).toBe('unavailable');
    expect(truncated.setupReadiness.classification).not.toBe('Easy');
    expect(truncated.setupReadiness.missingOrAmbiguousSteps.some((s) => /truncated/i.test(s))).toBe(true);

    const malformed = evaluateOrgDocumentation(
      {
        owner: 'acme',
        repo: 'broken',
        readmeText: 12345,
        setupGuides: [null, { invalid: true }],
        envData: null,
        depData: 'corrupt',
        treeEntries: [null, { path: 42 }],
        readmeError: { kind: 'server', status: 503, message: 'Bad Gateway' },
        treeError: { kind: 'server', status: 503, message: 'Bad Gateway' },
        manifestError: { kind: 'server', status: 503, message: 'Bad Gateway' },
      },
      { nowMs: NOW_MS }
    );
    expect(malformed.classification).toBe('Insufficient Information');
    expect(malformed.setupReadiness.classification).toBe('Insufficient Information');
    expect(malformed.setupReadiness.provenance).toBe('unavailable');
  });

  it('22. distinguishes Verified, Estimated, and Unavailable evidence and renders compact Batch 5 profile UI', async () => {
    const data = makeCompleteAnalysisData({
      metadata: { pushed_at: '2026-12-01T00:00:00Z' },
      setupGuides: [
        { category: 'install', command: 'pip install -r requirements.txt', confidence: 'Repository-confirmed' },
        { category: 'test', command: 'pytest', confidence: 'Repository-confirmed' },
      ],
    });
    const evalA = evaluateOrgDocumentation(data, { nowMs: NOW_MS });
    const evalB = evaluateOrgDocumentation(data, { nowMs: NOW_MS });
    expect(evalA).toEqual(evalB);
    expect(evalA.evidence.verified.length).toBeGreaterThan(0);
    expect(evalA.evidence.estimated.length).toBeGreaterThan(0);
    expect(evalA.setupReadiness.confidenceNote).toContain('without running repository scripts');

    const analyzeSpy = vi.fn().mockResolvedValue({ ok: true, data });
    const shell = mountTestShell();
    mountHubBeginnerView(shell, {
      hubClient: createHubApiClient({ fetchImpl: vi.fn() }),
      analyzeRepo: analyzeSpy,
      nowFn: () => NOW_MS,
    });

    shell.root.querySelector('[data-view-profile-id]').click();
    shell.root.querySelector('#btn-profile-inspect-docs').click();
    await vi.waitFor(() => {
      expect(shell.root.querySelector('[data-doc-verification="true"][open]')).toBeTruthy();
    });

    const profileText = shell.root.textContent;
    for (const label of [
      'Documentation quality',
      'Setup readiness',
      'Testing readiness',
      'Contribution guidance',
      'Missing documentation & setup obstacles',
      'Evidence and provenance',
      'Static setup & prerequisite signals',
    ]) {
      expect(profileText).toContain(label);
    }
    expect(analyzeSpy).toHaveBeenCalledTimes(1);
  });

  it('23. Batch 8: reuses unchanged doc-signal cache cleanly, invalidates when mutated, and scopes profile docs to contributing repos', () => {
    const mutableAnalysis = makeCompleteAnalysisData({
      readmeText: '# Minimal\nNo steps.',
      treeEntries: [{ path: 'README.md', type: 'blob' }],
      setupGuides: [],
    });
    const first = evaluateOrgDocumentation(mutableAnalysis, { nowMs: NOW_MS });
    const repeated = evaluateOrgDocumentation(mutableAnalysis, { nowMs: NOW_MS });
    expect(first).toEqual(repeated);
    expect(first.classification).not.toBe('Beginner Friendly');

    // Mutate same analysisData reference -> signature detects mutation & invalidates cached signals
    const upgraded = makeCompleteAnalysisData();
    mutableAnalysis.readmeText = upgraded.readmeText;
    mutableAnalysis.treeEntries = upgraded.treeEntries;
    mutableAnalysis.setupGuides = upgraded.setupGuides;
    mutableAnalysis.ciWorkflowPath = upgraded.ciWorkflowPath;
    const afterMutation = evaluateOrgDocumentation(mutableAnalysis, { nowMs: NOW_MS });
    expect(afterMutation.classification).toBe('Beginner Friendly');
    expect(afterMutation.checks.find((c) => c.id === 'contributing').status).toBe('pass');

    // Multi-repo readiness profile records docSourceRepo / docSourceRole cleanly without conflating primary vs secondary
    const profileSecondaryOnly = buildOrganisationReadinessProfile(makeOrgEntry(), {
      inspectedRepos: [{ fullName: 'acme/docs-addon', role: 'secondary', analysisData: upgraded }],
      nowMs: NOW_MS,
    });
    expect(profileSecondaryOnly.docSourceRepo).toBe('acme/docs-addon');
    expect(profileSecondaryOnly.docSourceRole).toBe('secondary');
    expect(profileSecondaryOnly.inspectedReposCount).toBe(1);
  });
});
