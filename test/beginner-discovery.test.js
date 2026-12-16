// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASSESSMENT_CONFIDENCE,
  BEGINNER_SUITABILITY,
  INTAKE_STATUS,
  ISSUE_DUPLICATE_STATUS,
  ISSUE_FRESHNESS,
  ISSUE_FRESHNESS_THRESHOLDS,
  MAX_BEGINNER_PINS,
  ORG_DIFFICULTY_LEVELS,
  SEASON_STATUS,
  applyInspectedRepoAssessment,
  buildGSoCGSSoCSuitabilityEntries,
  classifySeasonStatus,
  createBeginnerPinStore,
  evaluateBeginnerIssue,
  evaluateBeginnerIssueBatch,
  evaluateIssueFreshness,
  evaluateOrganizationAssessment,
  evaluateProgramOrgSuitability,
  extractIssueBodyEvidence,
  filterEvaluatedIssues,
  filterSuitabilityEntries,
  getBeginnerSeasonSummary,
} from '../src/hub/beginner-discovery.js';
import { mountHubBeginnerView } from '../src/hub/hub-beginner-view.js';
import {
  ensureProgramDirectoriesLoaded,
  getDirectoryForProgram,
  getProgramFreshnessMeta,
} from '../src/hub/programs-directories.js';
import { getHubRouteTabs, mountHubRoute, parseHubRoute, unmountHub } from '../src/hub/hub-router.js';
import { mountHubShell } from '../src/hub/hub-shell.js';
import { createHubApiClient } from '../src/hub/hub-api.js';

function makeMemoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => {
      data.set(k, String(v));
    },
    removeItem: (k) => {
      data.delete(k);
    },
    clear: () => data.clear(),
  };
}

function makeIssue(overrides = {}) {
  return {
    id: overrides.id || 'acme/app#42',
    number: overrides.number ?? 42,
    title: overrides.title || 'Fix typo in README installation section',
    htmlUrl: overrides.htmlUrl || 'https://github.com/acme/app/issues/42',
    state: 'OPEN',
    isUnassigned: overrides.isUnassigned ?? true,
    commentsCount: overrides.commentsCount ?? 1,
    updatedAt: '2026-12-10T00:00:00Z',
    labels: overrides.labels || [],
    repository: {
      fullName: overrides.repoFullName || 'acme/app',
      primaryLanguage: overrides.language || null,
    },
  };
}

function makeJsonResponse(body, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('Feature 2 — GSoC & GSSoC Beginner-First Discovery', () => {
  beforeEach(async () => {
    unmountHub();
    document.body.innerHTML = '';
    window.localStorage?.clear();
    await ensureProgramDirectoriesLoaded();
  });

  it('evaluates real GSoC/GSSoC 2026 snapshots honestly without inventing intake or mentor ratings', () => {
    const entries2026 = buildGSoCGSSoCSuitabilityEntries({
      getDirectory: getDirectoryForProgram,
      year: 2026,
    });
    const gsocEntries = entries2026.filter((e) => e.programKey === 'gsoc');
    const gssocEntries = entries2026.filter((e) => e.programKey === 'gssoc');

    expect(gsocEntries.length).toBe(184);
    expect(gssocEntries.length).toBeGreaterThan(300);

    // Archived GSoC project records (5+ with repo links) stay strictly separate from student intake
    const fivePlusArchived = gsocEntries.filter((e) => e.hasFivePlusArchivedProjects);
    expect(fivePlusArchived.length).toBe(11);
    for (const org of fivePlusArchived) {
      expect(org.verifiedProjectCount).toBeGreaterThanOrEqual(5);
      expect(org.archivedProjectsLabel).toContain('archived projects (2026)');
      expect(org.archivedProjectsLabel).not.toContain('5–10+ tier');
      expect(org.intake.archivedProjectCount.status).toBe(INTAKE_STATUS.HISTORICAL);
      expect(org.intake.acceptedStudentSlots.value).toBeNull();
      expect(org.intake.acceptedStudents.value).toBeNull();
      expect(org.intake.availability.value).toBe(INTAKE_STATUS.UNAVAILABLE);
      expect(org.hasActualIntake).toBe(false);
      expect(org.mentorshipDetail).toContain('not measured');
      expect(org.docsClarityDetail).toContain('not checked in bulk');
      expect(['Easy', 'Medium', 'Hard', 'Insufficient Information']).toContain(org.difficulty);
      expect(org.difficultyReasons.length).toBeGreaterThan(0);
    }

    // GSSoC never fabricates student intake numbers or archived project counts
    for (const org of gssocEntries) {
      expect(org.verifiedProjectCount).toBeNull();
      expect(org.intakeBand).toBe('unavailable');
      expect(org.isHighIntake).toBe(false);
      expect(org.hasActualIntake).toBe(false);
      expect(org.intake.acceptedStudentSlots.status).toBe(INTAKE_STATUS.NOT_PUBLISHED);
      expect(org.intake.acceptedStudents.status).toBe(INTAKE_STATUS.NOT_PUBLISHED);
      expect(org.intake.archivedProjectCount.status).toBe(INTAKE_STATUS.UNAVAILABLE);
      expect(org.intake.availability.status).toBe(INTAKE_STATUS.NOT_PUBLISHED);
      expect(org.intakeLabel).toBe('Not published');
      expect(org.intakeDetail).toContain('GSSoC 2026');
    }

    // Strict 2027 isolation: never reuses 2026 orgs
    const entries2027 = buildGSoCGSSoCSuitabilityEntries({
      getDirectory: getDirectoryForProgram,
      year: 2027,
    });
    expect(entries2027).toEqual([]);
  });

  it('filters suitability entries by program, Easy/Medium difficulty, language, intake, mentorship, and query', () => {
    const entries = buildGSoCGSSoCSuitabilityEntries({
      getDirectory: getDirectoryForProgram,
      year: 2026,
    });

    const gsocHighPython = filterSuitabilityEntries(entries, {
      program: 'gsoc',
      intake: '5+',
      language: 'Python',
    });
    expect(gsocHighPython.length).toBeGreaterThan(0);
    expect(gsocHighPython.every((e) => e.programKey === 'gsoc' && e.isHighIntake)).toBe(true);

    const easyMed = filterSuitabilityEntries(entries, {
      difficulty: 'easy-medium',
      mentorship: 'has-ideas',
    });
    expect(easyMed.length).toBeGreaterThan(0);
    expect(
      easyMed.every(
        (e) => (e.difficulty === 'Easy' || e.difficulty === 'Medium') && e.hasMentorshipLink
      )
    ).toBe(true);

    const gssocFlagged = filterSuitabilityEntries(entries, {
      program: 'gssoc',
      mentorship: 'beginner-flag',
      intake: 'unavailable',
    });
    expect(gssocFlagged.length).toBeGreaterThan(100);
    expect(gssocFlagged.every((e) => e.programKey === 'gssoc' && e.hasBeginnerFlag)).toBe(true);

    const searched = filterSuitabilityEntries(entries, { q: 'django' });
    expect(searched.some((e) => /django/i.test(e.name))).toBe(true);
  });

  it('classifies open GitHub issues deterministically and separates official labels from Repology picks', () => {
    // 1. Official GFI + small docs fix -> Easy, both
    const easyBoth = evaluateBeginnerIssue(
      makeIssue({
        title: 'Fix broken link in docs/setup.md',
        labels: [{ name: 'good first issue' }, { name: 'documentation' }],
        commentsCount: 1,
      }),
      { language: 'Python', beginnerFriendlyHint: true, programLabel: 'GSoC 2026' }
    );
    expect(easyBoth.difficultyScore).toBeLessThanOrEqual(3);
    expect(easyBoth.difficulty).toBe('Easy');
    expect(easyBoth.hasOfficialGoodFirstIssueLabel).toBe(true);
    expect(easyBoth.isRepologyRecommended).toBe(true);
    expect(easyBoth.recommendationSource).toBe('both');
    expect(easyBoth.estimatedEffort).toMatch(/^Estimate:/);
    expect(easyBoth.fileCountNote).toContain('unavailable in GitHub REST issue search');
    expect(easyBoth.requiredSkills.some((s) => /Markdown/i.test(s))).toBe(true);

    // 2. Unlabeled small docs/typo fix -> Repology-only recommendation
    const repologyOnly = evaluateBeginnerIssue(
      makeIssue({
        id: 'acme/app#43',
        number: 43,
        title: 'Fix spelling typo in README installation guide',
        labels: [],
        commentsCount: 0,
      })
    );
    expect(repologyOnly.hasOfficialGoodFirstIssueLabel).toBe(false);
    expect(repologyOnly.isRepologyRecommended).toBe(true);
    expect(repologyOnly.recommendationSource).toBe('repology-only');

    // 3. Official GFI label on complex systems refactor -> official-only, NOT blindly recommended
    const hardOfficial = evaluateBeginnerIssue(
      makeIssue({
        id: 'acme/app#44',
        number: 44,
        title: 'Refactor compiler concurrency race condition and memory leak',
        labels: [{ name: 'good first issue' }],
        commentsCount: 14,
      }),
      { language: 'Rust' }
    );
    expect(hardOfficial.hasOfficialGoodFirstIssueLabel).toBe(true);
    expect(hardOfficial.difficulty).toBe('Hard');
    expect(hardOfficial.difficultyScore).toBeGreaterThanOrEqual(7);
    expect(hardOfficial.difficultyScore).toBeLessThanOrEqual(10);
    expect(hardOfficial.isRepologyRecommended).toBe(false);
    expect(hardOfficial.recommendationSource).toBe('official-only');

    // 4. Assigned blocker issue -> not recommended
    const assignedBlocker = evaluateBeginnerIssue(
      makeIssue({
        id: 'acme/app#45',
        number: 45,
        title: 'Update tooltip label',
        labels: [{ name: 'blocked' }],
        isUnassigned: false,
      })
    );
    expect(assignedBlocker.isRepologyRecommended).toBe(false);

    // Client-side filter checks (GFI label no longer lowers difficulty score, so 0-comment #43 ranks before 1-comment #42)
    const all = [easyBoth, repologyOnly, hardOfficial, assignedBlocker];
    expect(filterEvaluatedIssues(all, { source: 'recommended' }).map((i) => i.number)).toEqual([43, 42]);
    expect(filterEvaluatedIssues(all, { source: 'official' }).map((i) => i.number)).toEqual([42, 44]);
    expect(filterEvaluatedIssues(all, { source: 'repology-only' }).map((i) => i.number)).toEqual([43]);
    expect(filterEvaluatedIssues(all, { difficulty: 'easy-medium' }).every((i) => i.difficulty !== 'Hard')).toBe(true);
  });

  it('persists pins locally without a DB, enforces cap, and reports blocked storage honestly', () => {
    const store = createBeginnerPinStore({ storage: makeMemoryStorage() });
    const pinA = {
      kind: 'issue',
      id: 'acme/app#1',
      title: '#1 Fix typo',
      programLabel: 'GSoC 2026',
      repoFullName: 'acme/app',
      difficulty: 'Easy',
      difficultyScore: 1,
      url: 'https://github.com/acme/app/issues/1',
    };

    const addRes = store.toggle(pinA);
    expect(addRes.ok).toBe(true);
    expect(addRes.pinned).toBe(true);
    expect(store.isPinned('acme/app#1')).toBe(true);

    const rmRes = store.toggle(pinA);
    expect(rmRes.ok).toBe(true);
    expect(rmRes.pinned).toBe(false);
    expect(store.list().items).toHaveLength(0);

    for (let i = 0; i < MAX_BEGINNER_PINS + 5; i += 1) {
      store.toggle({ ...pinA, id: `acme/app#${i}`, title: `#${i} item` });
    }
    expect(store.list().items.length).toBe(MAX_BEGINNER_PINS);

    // Blocked storage must fail honestly without throwing
    const blockedStorage = {
      getItem: () => {
        throw new DOMException('Blocked', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('Blocked', 'SecurityError');
      },
    };
    const blockedStore = createBeginnerPinStore({ storage: blockedStorage });
    const failRes = blockedStore.toggle(pinA);
    expect(failRes.ok).toBe(false);
    expect(failRes.error).toContain('blocked');
  });

  it('mounts /hub/programs/beginner with 0 auto-fetches, 1 REST call per explicit issue search, 429 handling, and strict program scoping', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      makeJsonResponse({
        ok: true,
        source: 'github-rest-search',
        meta: { perPage: 25, totalCount: 1, generatedAt: '2026-12-15T10:00:00Z' },
        items: [
          {
            id: 'django/django#101',
            number: 101,
            title: 'Fix typo in docs/intro/tutorial01.txt',
            htmlUrl: 'https://github.com/django/django/issues/101',
            state: 'OPEN',
            isUnassigned: true,
            commentsCount: 0,
            updatedAt: '2026-12-14T00:00:00Z',
            labels: [{ name: 'good first issue' }, { name: 'documentation' }],
            repository: { fullName: 'django/django', primaryLanguage: null },
          },
        ],
      })
    );

    const inspectSpy = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const pinStore = createBeginnerPinStore({ storage: makeMemoryStorage() });

    // Direct route boot -> 0 API calls
    mountHubRoute(container, parseHubRoute('/hub/programs/beginner'), {
      hubClient: createHubApiClient({ fetchImpl: fetchMock }),
      onInspectRepo: inspectSpy,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain('11');
    expect(container.textContent).toContain('GSoC & GSSoC only');

    // Switch season to 2027 -> strict empty state, zero 2026 leakage
    const yearSel = container.querySelector('#beginner-filter-year');
    yearSel.value = '2027';
    yearSel.dispatchEvent(new Event('change'));
    expect(container.textContent).toContain('2027 GSoC and GSSoC lists are not published yet');

    // Switch back to 2026 & trigger 1 explicit issue search
    yearSel.value = '2026';
    yearSel.dispatchEvent(new Event('change'));
    container.querySelector('[data-beginner-tab="issues"]').click();
    expect(fetchMock).not.toHaveBeenCalled();

    const repoInput = container.querySelector('#beginner-issue-repo');
    repoInput.value = 'django/django';
    container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => {
      expect(container.textContent).toContain('#101 Fix typo in docs/intro/tutorial01.txt');
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Official "good first issue" + Repology pick');
    expect(container.textContent).toContain('Estimate:');

    // Pin issue & inspect Pinned tab
    const pinBtn = container.querySelector('[data-evaluated-issue-id="django/django#101"] button[aria-pressed]');
    pinBtn.click();
    expect(pinBtn.textContent).toBe('Pinned');
    container.querySelector('[data-beginner-tab="pinned"]').click();
    expect(container.textContent).toContain('Pinned (1)');
    expect(container.textContent).toContain('#101 Fix typo in docs/intro/tutorial01.txt');

    // Check rate-limit 429 cooldown rendering cleanly
    fetchMock.mockResolvedValueOnce(
      makeJsonResponse(
        { ok: false, error: { code: 'RATE_LIMITED', message: 'Quota hit', retryAfterSeconds: 45 } },
        { status: 429, headers: { 'Retry-After': '45' } }
      )
    );
    container.querySelector('[data-beginner-tab="issues"]').click();
    container.querySelector('#beginner-issue-repo').value = 'apache/airflow';
    container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(container.textContent).toMatch(/45s|RATE LIMITED/i);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(pinStore.list().items.length).toBe(0); // Isolated test store

    // Verify /hub/programs shows Beginner-First link only on GSoC/GSSoC 2026 detail views (not CNCF LFX)
    unmountHub();
    mountHubRoute(container, parseHubRoute('/hub/programs'), {
      hubClient: createHubApiClient({ fetchImpl: fetchMock }),
    });
    expect(container.querySelector('#btn-open-beginner-discovery')?.getAttribute('href')).toBe(
      '/hub/programs/beginner'
    );
    container.querySelector('[data-program-id="cncf-lfx-2026"]').click();
    expect(container.querySelector('#btn-program-beginner-guide')).toBeNull();
    container.querySelector('#btn-programs-back').click();
    container.querySelector('[data-program-id="gsoc-2026"]').click();
    expect(container.querySelector('#btn-program-beginner-guide')?.getAttribute('href')).toBe(
      '/hub/programs/beginner?program=gsoc'
    );
  });
});

describe('Reliability Fix Batch 1 — Beginner Issue Assessment Accuracy', () => {
  const RICH_REPO_ANALYSIS = {
    owner: 'django',
    repo: 'django',
    defaultBranch: 'main',
    metadata: { language: 'Python', archived: false },
    languages: { Python: 50000, HTML: 4000 },
    treeTruncated: false,
    ciWorkflowPath: '.github/workflows/tests.yml',
    setupGuides: [{ category: 'test', command: 'pytest' }],
    treeEntries: [
      { path: 'README.md' },
      { path: 'CONTRIBUTING.md' },
      { path: 'docs/setup.md' },
      { path: 'docs/security.md' },
      { path: 'src/auth/middleware.py' },
      { path: 'tests/test_docs.py' },
    ],
  };

  beforeEach(async () => {
    unmountHub();
    document.body.innerHTML = '';
    window.localStorage?.clear();
    await ensureProgramDirectoriesLoaded();
  });

  it('overrides misleading easy titles when the issue body reveals substantial complexity', () => {
    const misleading = evaluateBeginnerIssue(
      makeIssue({
        id: 'acme/app#201',
        number: 201,
        title: 'Quick tweak to README and login helper',
        labels: [{ name: 'good first issue' }],
        commentsCount: 1,
      }),
      { language: 'Python', beginnerFriendlyHint: true },
      { repoAnalysis: RICH_REPO_ANALYSIS }
    );
    expect(misleading.confidence).toBe(ASSESSMENT_CONFIDENCE.INSUFFICIENT);
    expect(misleading.isRepologyRecommended).toBe(false);

    const misleadingWithComplexBody = evaluateBeginnerIssue(
      {
        ...makeIssue({
          id: 'acme/app#202',
          number: 202,
          title: 'Fix small typo / quick fix in auth',
          labels: [{ name: 'good first issue' }],
          commentsCount: 0,
        }),
        body: [
          'While updating the message we also need to refactor the OAuth authentication middleware across 8 files in src/auth/.',
          'This includes a database schema migration, fixing a concurrency race condition during token rotation, and maintaining backwards compatibility.',
          'Add integration tests and verify performance benchmarks.',
        ].join('\n\n'),
      },
      { language: 'Python', beginnerFriendlyHint: true },
      { repoAnalysis: RICH_REPO_ANALYSIS }
    );

    expect(misleadingWithComplexBody.hasOfficialGoodFirstIssueLabel).toBe(true);
    expect(misleadingWithComplexBody.difficulty).toBe('Hard');
    expect(misleadingWithComplexBody.difficultyScore).toBeGreaterThanOrEqual(7);
    expect(misleadingWithComplexBody.beginnerSuitability).toBe(BEGINNER_SUITABILITY.NOT_SUITABLE);
    expect(misleadingWithComplexBody.isRepologyRecommended).toBe(false);
    expect(misleadingWithComplexBody.recommendationSource).toBe('official-only');
    expect(misleadingWithComplexBody.technicalComplexity.signals).toEqual(
      expect.arrayContaining(['Architecture / refactor', 'Security / auth', 'Concurrency / async', 'Database / schema migration'])
    );
    expect(misleadingWithComplexBody.testingRequirements.level).toBe('integration-or-e2e');
    expect(misleadingWithComplexBody.taskScope.level).toBe('large');
  });

  it('never recommends an issue solely for having a good first issue label or complex labeled issues', () => {
    const labelOnlyVague = evaluateBeginnerIssue(
      {
        ...makeIssue({
          id: 'acme/app#203',
          number: 203,
          title: 'Improve caching behavior',
          labels: [{ name: 'good first issue' }, { name: 'easy' }],
          commentsCount: 0,
        }),
        body: null,
      },
      { language: 'TypeScript', beginnerFriendlyHint: true }
    );
    expect(labelOnlyVague.hasOfficialGoodFirstIssueLabel).toBe(true);
    expect(labelOnlyVague.officialGoodFirstIssueLabels).toEqual(['good first issue']);
    expect(labelOnlyVague.maintainerBeginnerLabels).toEqual(['easy']);
    expect(labelOnlyVague.confidence).toBe(ASSESSMENT_CONFIDENCE.INSUFFICIENT);
    expect(labelOnlyVague.difficulty).toBe('Unknown');
    expect(labelOnlyVague.difficultyScore).toBeNull();
    expect(labelOnlyVague.isRepologyRecommended).toBe(false);
    expect(labelOnlyVague.beginnerSuitability).toBe(BEGINNER_SUITABILITY.REVIEW_NEEDED);
    expect(labelOnlyVague.recommendationSource).toBe('official-only');

    const complexLabeled = evaluateBeginnerIssue(
      {
        ...makeIssue({
          id: 'acme/app#204',
          number: 204,
          title: 'Update session handler',
          labels: [{ name: 'good first issue' }],
          commentsCount: 2,
        }),
        body: 'Needs a full rewrite of the security access control model and backward compatibility across multiple modules. Blocked by #88.',
      },
      { language: 'Go' }
    );
    expect(complexLabeled.hasOfficialGoodFirstIssueLabel).toBe(true);
    expect(complexLabeled.isActionable).toBe(false);
    expect(complexLabeled.difficulty).not.toBe('Easy');
    expect(complexLabeled.difficultyScore).toBeGreaterThanOrEqual(7);
    expect(complexLabeled.beginnerSuitability).toBe(BEGINNER_SUITABILITY.NOT_SUITABLE);
    expect(complexLabeled.isRepologyRecommended).toBe(false);
    expect(complexLabeled.dependencies.status).toBe('blocked');
    expect(complexLabeled.dependencies.refs).toContain('#88');
  });

  it('discloses missing issue bodies and missing repository context honestly without false positives on doc filenames', () => {
    const missingBody = evaluateBeginnerIssue(
      makeIssue({
        id: 'acme/app#205',
        number: 205,
        title: 'Fix broken link in docs/setup.md',
        labels: [{ name: 'documentation' }],
      }),
      { language: 'Python' }
    );
    expect(missingBody.bodyStatus).toBe('unavailable');
    expect(missingBody.repoContextStatus).toBe('partial');
    expect(missingBody.confidence).toBe(ASSESSMENT_CONFIDENCE.ESTIMATED);
    expect(missingBody.evidenceLimitations.some((l) => /description was unavailable/i.test(l))).toBe(true);
    expect(missingBody.evidenceLimitations.some((l) => /repository context/i.test(l))).toBe(true);

    const emptyBodyMissingRepo = evaluateBeginnerIssue(
      {
        ...makeIssue({
          id: 'acme/app#206',
          number: 206,
          title: 'Update handler validation',
          labels: [{ name: 'good first issue' }],
        }),
        body: '   ',
      },
      null
    );
    expect(emptyBodyMissingRepo.bodyStatus).toBe('empty');
    expect(emptyBodyMissingRepo.repoContextStatus).toBe('missing');
    expect(emptyBodyMissingRepo.confidence).toBe(ASSESSMENT_CONFIDENCE.INSUFFICIENT);
    expect(emptyBodyMissingRepo.evidenceLimitations.some((l) => /empty or missing description/i.test(l))).toBe(true);
    expect(emptyBodyMissingRepo.evidenceLimitations.some((l) => /repository context.*unavailable/i.test(l))).toBe(true);

    // Mentioning `docs/security.md` in a typo fix must NOT falsely trigger Security/auth complexity
    const docSecurityTypo = evaluateBeginnerIssue(
      {
        ...makeIssue({
          id: 'acme/app#207',
          number: 207,
          title: 'Fix typo in docs/security.md',
          labels: [{ name: 'documentation' }],
        }),
        body: 'In docs/security.md line 14, change "recieve" to "receive". Run markdownlint check to verify.',
      },
      { language: 'Python' },
      { repoAnalysis: RICH_REPO_ANALYSIS }
    );
    expect(docSecurityTypo.technicalComplexity.signals).toEqual([]);
    expect(docSecurityTypo.difficulty).toBe('Easy');
    expect(docSecurityTypo.confidence).toBe(ASSESSMENT_CONFIDENCE.VERIFIED);
    expect(docSecurityTypo.beginnerSuitability).toBe(BEGINNER_SUITABILITY.SUITABLE);
    expect(docSecurityTypo.isRepologyRecommended).toBe(true);
    expect(docSecurityTypo.taskScope.matchedFilesInRepo).toContain('docs/security.md');
  });

  it('distinguishes Verified vs Estimated vs Insufficient Information assessments and filters cleanly', () => {
    const verified = evaluateBeginnerIssue(
      {
        ...makeIssue({
          id: 'django/django#301',
          number: 301,
          title: 'Fix broken link in docs/setup.md',
          labels: [{ name: 'good first issue' }, { name: 'documentation' }],
          commentsCount: 0,
        }),
        body: 'Expected behavior: docs/setup.md should link to the updated guide URL instead of returning 404. Run link check / markdownlint to verify.',
      },
      { language: 'Python', beginnerFriendlyHint: true },
      { repoAnalysis: RICH_REPO_ANALYSIS }
    );
    expect(verified.confidence).toBe(ASSESSMENT_CONFIDENCE.VERIFIED);
    expect(verified.repoContextStatus).toBe('rich');
    expect(verified.bodyStatus).toBe('present');
    expect(verified.difficulty).toBe('Easy');
    expect(verified.taskScope.matchedFilesInRepo).toContain('docs/setup.md');

    const estimatedNoRepo = evaluateBeginnerIssue(
      {
        ...makeIssue({
          id: 'django/django#302',
          number: 302,
          title: 'Fix broken link in docs/setup.md',
          labels: [{ name: 'documentation' }],
        }),
        body: 'Expected behavior: docs/setup.md should point to the new page instead of returning 404. Run markdownlint to verify.',
      },
      null
    );
    expect(estimatedNoRepo.confidence).toBe(ASSESSMENT_CONFIDENCE.ESTIMATED);
    expect(estimatedNoRepo.repoContextStatus).toBe('missing');

    const insufficientExternalRef = evaluateBeginnerIssue(
      {
        ...makeIssue({
          id: 'django/django#303',
          number: 303,
          title: 'Improve sidebar layout',
          labels: [{ name: 'good first issue' }],
        }),
        body: 'See Discord thread for details.',
      },
      null
    );
    expect(insufficientExternalRef.confidence).toBe(ASSESSMENT_CONFIDENCE.INSUFFICIENT);
    expect(insufficientExternalRef.difficulty).toBe('Unknown');
    expect(insufficientExternalRef.isRepologyRecommended).toBe(false);

    const all = [insufficientExternalRef, estimatedNoRepo, verified];
    expect(filterEvaluatedIssues(all, { confidence: 'verified' }).map((i) => i.number)).toEqual([301]);
    expect(filterEvaluatedIssues(all, { confidence: 'estimated' }).map((i) => i.number)).toEqual([302]);
    expect(filterEvaluatedIssues(all, { confidence: 'insufficient' }).map((i) => i.number)).toEqual([303]);
    expect(filterEvaluatedIssues(all, { difficulty: 'unknown' }).map((i) => i.number)).toEqual([303]);
    expect(filterEvaluatedIssues(all, { difficulty: 'easy-medium' }).map((i) => i.number)).toEqual([301, 302]);
  });

  it('marks closed, assigned, archived-repo, and blocked issues as not actionable and not suitable', () => {
    const closed = evaluateBeginnerIssue({
      ...makeIssue({
        id: 'acme/app#401',
        number: 401,
        title: 'Fix typo in README installation guide',
        labels: [{ name: 'good first issue' }],
      }),
      state: 'CLOSED',
      stateReason: 'completed',
      body: 'Change recieve to receive in README.md and run prettier check.',
    });
    expect(closed.state).toBe('CLOSED');
    expect(closed.isActionable).toBe(false);
    expect(closed.actionabilityReason).toContain('closed');
    expect(closed.beginnerSuitability).toBe(BEGINNER_SUITABILITY.NOT_SUITABLE);
    expect(closed.isRepologyRecommended).toBe(false);

    const assignedViaArray = evaluateBeginnerIssue({
      ...makeIssue({
        id: 'acme/app#402',
        number: 402,
        title: 'Fix typo in README installation guide',
        labels: [{ name: 'good first issue' }],
      }),
      isUnassigned: true,
      assignees: [{ login: 'octocat' }],
      body: 'Change recieve to receive in README.md.',
    });
    expect(assignedViaArray.isUnassigned).toBe(false);
    expect(assignedViaArray.isActionable).toBe(false);
    expect(assignedViaArray.beginnerSuitability).toBe(BEGINNER_SUITABILITY.NOT_SUITABLE);
    expect(assignedViaArray.isRepologyRecommended).toBe(false);

    const archived = evaluateBeginnerIssue(
      {
        ...makeIssue({
          id: 'acme/app#403',
          number: 403,
          title: 'Fix typo in README installation guide',
        }),
        body: 'Update typo in README.md.',
      },
      null,
      { repoAnalysis: { ...RICH_REPO_ANALYSIS, metadata: { language: 'Python', archived: true } } }
    );
    expect(archived.isActionable).toBe(false);
    expect(archived.actionabilityReason).toContain('archived');
    expect(archived.isRepologyRecommended).toBe(false);

    // Raw body evidence extraction handles undefined, null, empty, and rich bodies safely
    expect(extractIssueBodyEvidence(undefined).status).toBe('unavailable');
    expect(extractIssueBodyEvidence(null).status).toBe('empty');
    expect(extractIssueBodyEvidence('<!-- template -->\n_No response_').status).toBe('empty');
  });

  it('uses cached repo context, revalidates state with 1 request (no N+1), persists confidence on pins, and handles stale/429 honestly', async () => {
    const fetchMock = vi
      .fn()
      // 1st explicit search: returns 1 verified doc issue, 1 verified Hard misleading issue, and 1 insufficient-info issue
      .mockResolvedValueOnce(
        makeJsonResponse({
          ok: true,
          source: 'github-rest-search',
          meta: { perPage: 25, totalCount: 3, generatedAt: '2026-12-15T10:00:00Z', cache: 'MISS' },
          items: [
            {
              id: 'django/django#501',
              number: 501,
              title: 'Fix broken link in docs/setup.md',
              htmlUrl: 'https://github.com/django/django/issues/501',
              state: 'OPEN',
              isUnassigned: true,
              commentsCount: 0,
              updatedAt: '2026-12-14T00:00:00Z',
              labels: [{ name: 'good first issue' }, { name: 'documentation' }],
              descriptionEvidence: extractIssueBodyEvidence(
                'Expected behavior: update docs/setup.md broken 404 link to point to the current install page. Run markdownlint to verify.'
              ),
              repository: { fullName: 'django/django', primaryLanguage: null },
            },
            {
              id: 'django/django#502',
              number: 502,
              title: 'Quick tweak to auth middleware',
              htmlUrl: 'https://github.com/django/django/issues/502',
              state: 'OPEN',
              isUnassigned: true,
              commentsCount: 1,
              updatedAt: '2026-12-14T00:00:00Z',
              labels: [{ name: 'good first issue' }],
              descriptionEvidence: extractIssueBodyEvidence(
                'Refactor authentication token rotation across 6 files, add database schema migration, and add integration tests.'
              ),
              repository: { fullName: 'django/django', primaryLanguage: null },
            },
            {
              id: 'django/django#503',
              number: 503,
              title: 'Improve caching layer',
              htmlUrl: 'https://github.com/django/django/issues/503',
              state: 'OPEN',
              isUnassigned: true,
              commentsCount: 0,
              updatedAt: '2026-12-14T00:00:00Z',
              labels: [{ name: 'good first issue' }],
              descriptionEvidence: extractIssueBodyEvidence(null),
              repository: { fullName: 'django/django', primaryLanguage: null },
            },
          ],
        })
      )
      // 2nd explicit call (Revalidate in Issues from Pinned tab): issue #501 is now assigned & #502 absent
      .mockResolvedValueOnce(
        makeJsonResponse({
          ok: true,
          source: 'github-rest-search',
          meta: { perPage: 25, totalCount: 1, generatedAt: '2026-12-15T10:05:00Z', cache: 'MISS' },
          items: [
            {
              id: 'django/django#501',
              number: 501,
              title: 'Fix broken link in docs/setup.md',
              htmlUrl: 'https://github.com/django/django/issues/501',
              state: 'OPEN',
              isUnassigned: false,
              commentsCount: 2,
              updatedAt: '2026-12-15T10:04:00Z',
              labels: [{ name: 'good first issue' }, { name: 'documentation' }],
              descriptionEvidence: extractIssueBodyEvidence(
                'Expected behavior: update docs/setup.md broken 404 link to point to the current install page. Run markdownlint to verify.'
              ),
              repository: { fullName: 'django/django', primaryLanguage: null },
            },
          ],
        })
      )
      // 3rd call (Revalidate state button hits 429 cooldown)
      .mockResolvedValueOnce(
        makeJsonResponse(
          { ok: false, error: { code: 'RATE_LIMITED', message: 'Quota hit', retryAfterSeconds: 60 } },
          { status: 429, headers: { 'Retry-After': '60' } }
        )
      );

    const getCachedRepoAnalysis = vi.fn((owner, repo) =>
      owner.toLowerCase() === 'django' && repo.toLowerCase() === 'django' ? RICH_REPO_ANALYSIS : null
    );
    const pinStore = createBeginnerPinStore({ storage: makeMemoryStorage() });
    const container = document.createElement('div');
    document.body.appendChild(container);

    mountHubRoute(container, parseHubRoute('/hub/programs/beginner'), {
      hubClient: createHubApiClient({ fetchImpl: fetchMock }),
      getCachedRepoAnalysis,
    });
    // Zero network requests on mount
    expect(fetchMock).not.toHaveBeenCalled();

    container.querySelector('[data-beginner-tab="issues"]').click();
    container.querySelector('#beginner-issue-repo').value = 'django/django';
    container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => {
      expect(container.textContent).toContain('#501 Fix broken link in docs/setup.md');
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getCachedRepoAnalysis).toHaveBeenCalled();

    // #501 is Verified & Suitable; #502 is Verified Hard & Not Suitable despite GFI label; #503 is Insufficient Info
    const card501 = container.querySelector('[data-evaluated-issue-id="django/django#501"]');
    const card502 = container.querySelector('[data-evaluated-issue-id="django/django#502"]');
    const card503 = container.querySelector('[data-evaluated-issue-id="django/django#503"]');
    expect(card501.textContent).toContain('Confidence: Verified');
    expect(card501.textContent).toContain('Repology: Suitable');
    expect(card501.textContent).toContain('GitHub label: good first issue');
    expect(card502.textContent).toContain('Confidence: Verified');
    expect(card502.textContent).toContain('Repology: Not Suitable');
    expect(card502.textContent).toContain('Hard');
    expect(card502.textContent).not.toContain('Easy');
    expect(card503.textContent).toContain('Confidence: Insufficient Information');
    expect(card503.textContent).toContain('Difficulty: Unknown');

    // Confidence filter narrows client-side with 0 extra requests (#501 & #502 verified, #503 hidden)
    const confSel = container.querySelector('#beginner-issue-confidence');
    confSel.value = 'verified';
    confSel.dispatchEvent(new Event('change'));
    expect(container.querySelector('[data-evaluated-issue-id="django/django#501"]')).not.toBeNull();
    expect(container.querySelector('[data-evaluated-issue-id="django/django#502"]')).not.toBeNull();
    expect(container.querySelector('[data-evaluated-issue-id="django/django#503"]')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Recommendation filter keeps only #501 (not #502 Hard or #503 Insufficient Info)
    const srcSel = container.querySelector('#beginner-issue-source');
    srcSel.value = 'recommended';
    srcSel.dispatchEvent(new Event('change'));
    expect(container.querySelector('[data-evaluated-issue-id="django/django#501"]')).not.toBeNull();
    expect(container.querySelector('[data-evaluated-issue-id="django/django#502"]')).toBeNull();
    expect(container.querySelector('[data-evaluated-issue-id="django/django#503"]')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Pin #501 and verify Pin stores confidence & suitability
    card501.querySelector('button[aria-pressed]').click();
    container.querySelector('[data-beginner-tab="pinned"]').click();
    expect(container.textContent).toContain('Confidence: Verified');
    expect(container.textContent).toContain('Repology: Suitable');

    // Revalidate in Issues from Pinned tab -> exactly 1 fresh request, updates #501 to Assigned
    const revalBtn = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Revalidate in Issues');
    revalBtn.click();
    await vi.waitFor(() => {
      expect(container.querySelector('[data-evaluated-issue-id="django/django#501"]')?.textContent).toContain('Assigned');
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-evaluated-issue-id="django/django#501"]').textContent).toContain('Not Suitable');

    container.querySelector('[data-beginner-tab="pinned"]').click();
    expect(container.textContent).toContain('Assigned on latest check');

    // Revalidate button hitting 429 cooldown does NOT auto-retry
    container.querySelector('[data-beginner-tab="issues"]').click();
    container.querySelector('#btn-beginner-revalidate-issues').click();
    await vi.waitFor(() => {
      expect(container.textContent).toMatch(/60s|RATE LIMITED/i);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Ensure test pinStore remained isolated from window.localStorage
    expect(pinStore.list().items).toHaveLength(0);
  });
});

describe('Reliability Fix Batch 2 — GSoC / GSSoC Student Intake Accuracy', () => {
  beforeEach(async () => {
    unmountHub();
    document.body.innerHTML = '';
    window.localStorage?.clear();
    await ensureProgramDirectoriesLoaded();
  });

  function makeSyntheticOrg(overrides = {}) {
    return {
      id: overrides.id || 'acme-org',
      name: overrides.name || 'Acme Org',
      summary: overrides.summary || 'Beginner-friendly Python web toolkit.',
      languages: overrides.languages || ['Python'],
      officialUrl: overrides.officialUrl || 'https://acme.org/',
      sourceUrl:
        overrides.sourceUrl ||
        'https://summerofcode.withgoogle.com/programs/2027/organizations/acme-org',
      ideasUrl: overrides.ideasUrl || 'https://github.com/acme/toolkit/wiki/Ideas',
      lastVerified: '2027-03-01',
      representativeRepos: overrides.representativeRepos || [
        {
          fullName: 'acme/toolkit',
          language: 'Python',
          beginnerFriendlyHint: true,
          verificationStatus: 'OFFICIALLY_PARTICIPATING',
          officialSourceUrl: 'https://summerofcode.withgoogle.com/archive/2027/projects/proj1',
        },
        {
          fullName: 'acme/docs',
          language: 'Python',
          beginnerFriendlyHint: false,
          verificationStatus: 'OFFICIALLY_PARTICIPATING',
          officialSourceUrl: 'https://summerofcode.withgoogle.com/archive/2027/projects/proj2',
        },
      ],
      ...(overrides.officialIntake ? { officialIntake: overrides.officialIntake } : {}),
    };
  }

  it('1–3. keeps verified student slots, accepted students, and archived projects strictly separate', () => {
    const entry = evaluateProgramOrgSuitability(
      makeSyntheticOrg({
        officialIntake: {
          acceptedStudentSlots: {
            count: 10,
            year: 2027,
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2027/organizations/acme-org',
            sourceLabel: 'Official GSoC 2027 slots announcement',
          },
          acceptedStudents: {
            count: 8,
            year: 2027,
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2027/organizations/acme-org',
            sourceLabel: 'Official GSoC 2027 accepted contributors list',
          },
        },
      }),
      { programKey: 'gsoc', year: 2027, currentYear: 2027 }
    );

    expect(entry.intake.acceptedStudentSlots.value).toBe(10);
    expect(entry.intake.acceptedStudentSlots.status).toBe(INTAKE_STATUS.VERIFIED);
    expect(entry.intake.acceptedStudentSlots.year).toBe(2027);
    expect(entry.intake.acceptedStudents.value).toBe(8);
    expect(entry.intake.acceptedStudents.status).toBe(INTAKE_STATUS.VERIFIED);
    expect(entry.intake.acceptedStudents.displayValue).toBe('8 students (2027)');
    // Archived project count stays 2 — never merged with slots (10) or accepted students (8)
    expect(entry.intake.archivedProjectCount.value).toBe(2);
    expect(entry.intake.archivedProjectCount.detail).toContain('NOT an accepted student count');
    expect(entry.intake.historicalParticipation.year).toBe(2027);
    expect(entry.intake.availability.status).toBe(INTAKE_STATUS.VERIFIED);
    expect(entry.intake.availability.displayValue).toBe('Verified slots & accepted students');
    expect(entry.hasActualIntake).toBe(true);
  });

  it('4–6. distinguishes HISTORICAL, UNAVAILABLE, NOT_PUBLISHED, and clearly explained ESTIMATED statuses', () => {
    const historicalPriorYear = evaluateProgramOrgSuitability(
      makeSyntheticOrg({
        officialIntake: {
          acceptedStudents: {
            count: 6,
            year: 2026,
            sourceUrl: 'https://opensource.googleblog.com/2026/gsoc-stats',
            sourceLabel: 'Google Open Source Blog 2026',
          },
          acceptedStudentSlots: {
            status: 'NOT_PUBLISHED',
            year: 2027,
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2027/organizations/acme-org',
            sourceLabel: 'GSoC 2027 directory',
          },
        },
      }),
      { programKey: 'gsoc', year: 2027, currentYear: 2027 }
    );
    expect(historicalPriorYear.intake.acceptedStudents.status).toBe(INTAKE_STATUS.HISTORICAL);
    expect(historicalPriorYear.intake.acceptedStudents.year).toBe(2026);
    expect(historicalPriorYear.intake.acceptedStudents.displayValue).toContain('from 2026 · prior season');
    expect(historicalPriorYear.intake.acceptedStudentSlots.status).toBe(INTAKE_STATUS.NOT_PUBLISHED);
    expect(historicalPriorYear.intake.acceptedStudentSlots.value).toBeNull();
    expect(historicalPriorYear.intake.availability.displayValue).toContain('accepted students only');

    const estimateOnly = evaluateProgramOrgSuitability(
      makeSyntheticOrg({
        officialIntake: {
          acceptedStudents: {
            status: 'ESTIMATED',
            count: 5,
            year: 2027,
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2027/organizations/acme-org',
            sourceLabel: 'GSoC 2027 org note',
            detail: 'Based on published mentor capacity range.',
          },
        },
      }),
      { programKey: 'gsoc', year: 2027, currentYear: 2027 }
    );
    expect(estimateOnly.intake.acceptedStudents.status).toBe(INTAKE_STATUS.ESTIMATED);
    expect(estimateOnly.intake.acceptedStudents.displayValue).toContain('Estimate: ~5');
    expect(estimateOnly.intake.acceptedStudents.displayValue).toContain('not actual intake');
    expect(estimateOnly.hasActualIntake).toBe(false);
    expect(estimateOnly.intake.availability.status).toBe(INTAKE_STATUS.ESTIMATED);

    const missingIntake = evaluateProgramOrgSuitability(
      makeSyntheticOrg({ representativeRepos: [] }),
      { programKey: 'gsoc', year: 2027, currentYear: 2027 }
    );
    expect(missingIntake.intake.acceptedStudentSlots.status).toBe(INTAKE_STATUS.NOT_PUBLISHED);
    expect(missingIntake.intake.acceptedStudents.status).toBe(INTAKE_STATUS.UNAVAILABLE);
    expect(missingIntake.intake.archivedProjectCount.status).toBe(INTAKE_STATUS.UNAVAILABLE);
    expect(missingIntake.intake.availability.status).toBe(INTAKE_STATUS.UNAVAILABLE);
  });

  it('7–9. rejects unverified third-party claims, enforces strict year separation, and isolates GSoC from GSSoC', () => {
    const rejected = evaluateProgramOrgSuitability(
      makeSyntheticOrg({
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/acme-org',
        representativeRepos: [
          // 2025 archive link must NOT be counted in 2026 archived projects!
          {
            fullName: 'acme/old-2025',
            verificationStatus: 'OFFICIALLY_PARTICIPATING',
            officialSourceUrl: 'https://summerofcode.withgoogle.com/archive/2025/projects/old1',
          },
          {
            fullName: 'acme/current-2026',
            verificationStatus: 'OFFICIALLY_PARTICIPATING',
            officialSourceUrl: 'https://summerofcode.withgoogle.com/archive/2026/projects/cur1',
          },
        ],
        officialIntake: {
          acceptedStudentSlots: {
            count: 25,
            year: 2026,
            sourceUrl: 'https://medium.com/@random/gsoc-slots-rumor',
          },
          acceptedStudents: {
            count: 15,
            year: 2027, // Future season leakage -> rejected
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2027/organizations/acme-org',
          },
        },
      }),
      { programKey: 'gsoc', year: 2026, currentYear: 2027 }
    );

    expect(rejected.intake.acceptedStudentSlots.value).toBeNull();
    expect(rejected.intake.acceptedStudents.value).toBeNull();
    expect(rejected.intake.rejectedClaims).toHaveLength(2);
    expect(rejected.intake.rejectedClaims[0].reason).toContain('third-party');
    expect(rejected.intake.rejectedClaims[1].reason).toContain('year mismatch');
    expect(rejected.intake.archivedProjectCount.value).toBe(1); // Only 2026 counted, not 2025
    expect(rejected.intake.availability.detail).toContain('excluded');

    // Cross-program host isolation: Google GSoC host rejected on GSSoC record & vice versa
    const gssocCrossHost = evaluateProgramOrgSuitability(
      makeSyntheticOrg({
        sourceUrl: 'https://gssoc.girlscript.org/projects',
        officialIntake: {
          acceptedStudents: {
            count: 50,
            year: 2026,
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/acme-org',
          },
        },
      }),
      { programKey: 'gssoc', year: 2026, currentYear: 2027 }
    );
    expect(gssocCrossHost.intake.acceptedStudents.value).toBeNull();
    expect(gssocCrossHost.intake.rejectedClaims).toHaveLength(1);
    expect(gssocCrossHost.intake.archivedProjectCount.status).toBe(INTAKE_STATUS.UNAVAILABLE);
  });

  it('10–13. confirms zero fabricated counts across all real snapshots and renders separated UI fields cleanly', () => {
    const entries = buildGSoCGSSoCSuitabilityEntries({
      getDirectory: getDirectoryForProgram,
      year: 2026,
    });
    expect(entries.length).toBeGreaterThan(500);

    for (const entry of entries) {
      expect(entry.intake.acceptedStudentSlots.value).toBeNull();
      expect(entry.intake.acceptedStudents.value).toBeNull();
      expect(entry.intake.acceptedStudentSlots.status).not.toBe(INTAKE_STATUS.ESTIMATED);
      expect(entry.intake.acceptedStudents.status).not.toBe(INTAKE_STATUS.ESTIMATED);
      expect(entry.hasActualIntake).toBe(false);
      // Every one of the 5 fields carries label, status, year, sourceUrl, and detail
      for (const field of [
        entry.intake.acceptedStudentSlots,
        entry.intake.acceptedStudents,
        entry.intake.archivedProjectCount,
        entry.intake.historicalParticipation,
        entry.intake.availability,
      ]) {
        expect(field.label).toBeTruthy();
        expect(Object.values(INTAKE_STATUS)).toContain(field.status);
        expect(field.year).toBe(2026);
        expect(field.sourceUrl).toMatch(/^https:\/\//);
        expect(field.detail).toBeTruthy();
      }
    }

    // Verified-intake filter returns 0 real snapshots honestly (zero fabricated counts)
    expect(filterSuitabilityEntries(entries, { intake: 'verified-intake' })).toHaveLength(0);
    // Existing archived-project & difficulty filters still work
    expect(filterSuitabilityEntries(entries, { program: 'gsoc', intake: '5+' }).length).toBe(11);
    expect(filterSuitabilityEntries(entries, { difficulty: 'easy', program: 'gsoc' }).every((e) => e.difficulty === 'Easy')).toBe(true);

    // UI card and profile separate archived projects from student intake with zero "5–10+ tier" wording
    const container = document.createElement('div');
    document.body.appendChild(container);
    mountHubRoute(container, parseHubRoute('/hub/programs/beginner'), {
      search: '?program=gsoc&intake=5%2B',
      hubClient: createHubApiClient({ fetchImpl: vi.fn() }),
    });
    expect(container.textContent).not.toContain('5–10+ tier');
    expect(container.textContent).not.toContain('5–10+ projects');
    expect(container.textContent).toContain('5+ archived projects: 11');
    expect(container.textContent).toContain('Actual student intake available: 0');
    expect(container.textContent).toContain('Verified accepted student slots');
    expect(container.textContent).toContain('Verified accepted students');
    expect(container.textContent).toContain('Archived project count');
    expect(container.textContent).toContain('Historical participation');
    expect(container.textContent).toContain('Intake information availability');

    // Profile view separates all 4 intake boxes + expandable breakdown
    container.querySelector('[data-view-profile-id]').click();
    expect(container.textContent).toContain('Accepted student slots');
    expect(container.textContent).toContain('Accepted students');
    expect(container.textContent).toContain('Archived projects');
    expect(container.textContent).toContain('Historical participation');
    expect(container.textContent).not.toContain('5–10+ tier');
  });
});

describe('Reliability Fix Batch 3 — Competition Season & Historical Data Accuracy', () => {
  beforeEach(async () => {
    unmountHub();
    document.body.innerHTML = '';
    window.localStorage?.clear();
    await ensureProgramDirectoriesLoaded();
  });

  it('1–2. strictly isolates GSoC 2026 vs 2027 and GSSoC 2026 vs 2027 with zero historical leakage', () => {
    const entries2026 = buildGSoCGSSoCSuitabilityEntries({
      getDirectory: getDirectoryForProgram,
      getFreshnessMeta: getProgramFreshnessMeta,
      year: 2026,
      currentYear: 2027,
    });
    const gsoc2026 = entries2026.filter((e) => e.programKey === 'gsoc');
    const gssoc2026 = entries2026.filter((e) => e.programKey === 'gssoc');
    expect(gsoc2026.length).toBe(184);
    expect(gssoc2026.length).toBe(420);

    // Zero 2026 entries leak into 2027
    const entries2027 = buildGSoCGSSoCSuitabilityEntries({
      getDirectory: getDirectoryForProgram,
      getFreshnessMeta: getProgramFreshnessMeta,
      year: 2027,
      currentYear: 2027,
    });
    expect(entries2027).toEqual([]);

    const summary2027 = getBeginnerSeasonSummary({
      program: 'all',
      year: 2027,
      currentYear: 2027,
      getDirectory: getDirectoryForProgram,
      getFreshnessMeta: getProgramFreshnessMeta,
    });
    expect(summary2027.find((s) => s.programKey === 'gsoc')?.status).toBe(SEASON_STATUS.ANNOUNCED);
    expect(summary2027.find((s) => s.programKey === 'gssoc')?.status).toBe(SEASON_STATUS.NOT_PUBLISHED);
  });

  it('3–6. classifies CURRENT, HISTORICAL, ANNOUNCED, NOT_PUBLISHED, UNAVAILABLE, and SOURCE_ERROR states cleanly', () => {
    expect(
      classifySeasonStatus({
        directory: {
          directoryAvailable: true,
          expectedPublicationDate: null,
          officialDirectoryUrl: 'https://summerofcode.withgoogle.com/programs/2027/organizations',
          lastVerified: '2027-02-20',
          organizations: [{ id: 'a' }],
        },
        freshnessMeta: { freshnessState: 'fresh', lastVerified: '2027-02-20' },
        programKey: 'gsoc',
        year: 2027,
        currentYear: 2027,
      }).status
    ).toBe(SEASON_STATUS.CURRENT);

    expect(
      classifySeasonStatus({
        directory: getDirectoryForProgram('gsoc-2026'),
        freshnessMeta: getProgramFreshnessMeta('gsoc-2026'),
        programKey: 'gsoc',
        year: 2026,
        currentYear: 2027,
      }).status
    ).toBe(SEASON_STATUS.HISTORICAL);

    expect(
      classifySeasonStatus({
        directory: getDirectoryForProgram('gsoc-2027'),
        freshnessMeta: getProgramFreshnessMeta('gsoc-2027'),
        programKey: 'gsoc',
        year: 2027,
        currentYear: 2027,
      }).status
    ).toBe(SEASON_STATUS.ANNOUNCED);

    expect(
      classifySeasonStatus({
        directory: getDirectoryForProgram('gssoc-2027'),
        freshnessMeta: getProgramFreshnessMeta('gssoc-2027'),
        programKey: 'gssoc',
        year: 2027,
        currentYear: 2027,
      }).status
    ).toBe(SEASON_STATUS.NOT_PUBLISHED);

    expect(
      classifySeasonStatus({
        directory: null,
        freshnessMeta: null,
        programKey: 'gsoc',
        year: 2027,
        currentYear: 2027,
      }).status
    ).toBe(SEASON_STATUS.UNAVAILABLE);

    expect(
      classifySeasonStatus({
        directory: getDirectoryForProgram('gsoc-2027'),
        freshnessMeta: { freshnessState: 'refresh-failed', lastRefreshError: 'HTTP 503' },
        programKey: 'gsoc',
        year: 2027,
        currentYear: 2027,
      }).status
    ).toBe(SEASON_STATUS.SOURCE_ERROR);

    // Invalid directory organizations payload also triggers SOURCE_ERROR
    expect(
      classifySeasonStatus({
        directory: { directoryAvailable: true, organizations: 'invalid' },
        freshnessMeta: null,
        programKey: 'gsoc',
        year: 2027,
        currentYear: 2027,
      }).status
    ).toBe(SEASON_STATUS.SOURCE_ERROR);
  });

  it('7–10. enforces historical beginner labels, dated mentorship, historical project counts, and current-season safeguards', () => {
    const entries2026 = buildGSoCGSSoCSuitabilityEntries({
      getDirectory: getDirectoryForProgram,
      getFreshnessMeta: getProgramFreshnessMeta,
      year: 2026,
      currentYear: 2027,
    });
    const gssocFlagged = entries2026.find((e) => e.programKey === 'gssoc' && e.hasBeginnerFlag);
    expect(gssocFlagged).toBeDefined();
    expect(gssocFlagged.seasonStatus).toBe(SEASON_STATUS.HISTORICAL);
    expect(gssocFlagged.isCurrentRecommendation).toBe(false);
    expect(gssocFlagged.recommendationStatus).toBe('HISTORICAL_ONLY');
    expect(gssocFlagged.beginnerLabelScope).toBe('historical');
    expect(gssocFlagged.currentSeasonBeginnerEligible).toBe(false);
    expect(gssocFlagged.difficultyStatus).toBe('ESTIMATED_HISTORICAL');
    expect(gssocFlagged.difficultyBasisLabel).toContain('historical 2026 estimate');
    expect(gssocFlagged.mentorshipYear).toBe(2026);
    expect(gssocFlagged.mentorshipDetail).toContain('Historical 2026 label');
    expect(gssocFlagged.currentSeasonMentorshipStatus).toContain('Not verified for 2027');
    expect(gssocFlagged.currentSeasonBeginnerIssuesStatus).toContain('Not verified for 2027');

    // GSoC 2026 archived project count stays attached to 2026, never current 2027
    const gsocArchived = entries2026.find((e) => e.programKey === 'gsoc' && e.hasFivePlusArchivedProjects);
    expect(gsocArchived.seasonStatus).toBe(SEASON_STATUS.HISTORICAL);
    expect(gsocArchived.isCurrentRecommendation).toBe(false);
    expect(gsocArchived.intake.archivedProjectCount.year).toBe(2026);
    expect(gsocArchived.intake.archivedProjectCount.status).toBe(INTAKE_STATUS.HISTORICAL);
    expect(gsocArchived.historicalParticipationYears).toEqual([2026]);

    // Missing official source or source error on an org blocks CURRENT recommendation even for active year
    const unsourcedActive = evaluateProgramOrgSuitability(
      {
        id: 'rogue',
        name: 'Rogue Org',
        sourceUrl: 'https://thirdparty.example.com/rogue',
        languages: ['Python'],
        representativeRepos: [],
      },
      { programKey: 'gsoc', year: 2027, currentYear: 2027 }
    );
    expect(unsourcedActive.seasonStatus).toBe(SEASON_STATUS.UNAVAILABLE);
    expect(unsourcedActive.isCurrentRecommendation).toBe(false);
    expect(unsourcedActive.recommendationStatus).toBe('UNAVAILABLE');

    const erroredActive = evaluateProgramOrgSuitability(
      {
        id: 'err',
        name: 'Errored Org',
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2027/organizations/err',
        languages: ['Python'],
        representativeRepos: [],
      },
      {
        programKey: 'gsoc',
        year: 2027,
        currentYear: 2027,
        freshnessMeta: { freshnessState: 'refresh-failed', lastRefreshError: 'HTTP 502' },
      }
    );
    expect(erroredActive.seasonStatus).toBe(SEASON_STATUS.SOURCE_ERROR);
    expect(erroredActive.isCurrentRecommendation).toBe(false);

    // Org intelligence dates historical mentorship clearly
    const shell = document.createElement('div');
    document.body.appendChild(shell);
    mountHubRoute(shell, parseHubRoute('/hub/programs/beginner'), {
      hubClient: createHubApiClient({ fetchImpl: vi.fn() }),
    });
    expect(shell.textContent).toContain('HISTORICAL (2026)');
    expect(shell.textContent).not.toContain('CURRENT (2026)');
    expect(shell.textContent).toContain('historical 2026 estimate');

    shell.querySelector('[data-view-profile-id]').click();
    expect(shell.textContent).toContain('Competition year');
    expect(shell.textContent).toContain('Participation status');
    expect(shell.textContent).toContain('Historical participation years');
    expect(shell.textContent).toContain('Latest verified source date');
    expect(shell.textContent).toContain('Current beginner issues');
    expect(shell.textContent).toContain('Current mentorship');
    expect(shell.textContent).toContain('Not a current 2027 recommendation');

    // Switching season to 2027 renders ANNOUNCED / NOT_PUBLISHED without fabricating 2027 orgs
    shell.querySelector('#btn-beginner-profile-back').click();
    const yearSel = shell.querySelector('#beginner-filter-year');
    yearSel.value = '2027';
    yearSel.dispatchEvent(new Event('change'));
    expect(shell.textContent).toContain('ANNOUNCED');
    expect(shell.textContent).toContain('NOT_PUBLISHED');
    expect(shell.textContent).toContain('2027 GSoC and GSSoC lists are not published yet');
  });
});

function makeBatch4Org(overrides = {}) {
  return {
    id: overrides.id || 'gsoc-2026:sample-org',
    orgId: overrides.orgId || 'sample-org',
    programKey: overrides.programKey || 'gsoc',
    programLabel: overrides.programLabel || 'GSoC 2026',
    year: overrides.year ?? 2026,
    currentSeasonYear: overrides.currentSeasonYear ?? 2026,
    seasonStatus: overrides.seasonStatus || SEASON_STATUS.CURRENT,
    name: overrides.name || 'Sample Open Source Org',
    summary: overrides.summary || 'Developer tooling and web utilities for contributors.',
    languages: overrides.languages ?? ['Python'],
    primaryRepoFullName: overrides.primaryRepoFullName !== undefined ? overrides.primaryRepoFullName : 'sample/toolkit',
    githubOrg: overrides.githubOrg !== undefined ? overrides.githubOrg : 'sample',
    ideasUrl: overrides.ideasUrl !== undefined ? overrides.ideasUrl : 'https://github.com/sample/toolkit/wiki/Ideas',
    hasMentorshipLink: overrides.hasMentorshipLink ?? true,
    hasGithubIdeas: overrides.hasGithubIdeas ?? true,
    hasBeginnerFlag: overrides.hasBeginnerFlag ?? false,
    hasSummary: overrides.hasSummary ?? true,
  };
}

function makeBatch4RepoAnalysis(overrides = {}) {
  const smallFiles = Array.from({ length: overrides.fileCount ?? 24 }, (_, idx) => ({
    path: `src/module_${idx}.py`,
  }));
  const treeEntries = overrides.treeEntries || [
    { path: 'README.md' },
    ...(overrides.includeContributing === false ? [] : [{ path: 'CONTRIBUTING.md' }]),
    { path: 'CODE_OF_CONDUCT.md' },
    { path: '.github/PULL_REQUEST_TEMPLATE.md' },
    { path: '.github/ISSUE_TEMPLATE/bug.yml' },
    { path: '.github/workflows/ci.yml' },
    { path: '.env.example' },
    ...smallFiles,
  ];
  return {
    owner: 'sample',
    repo: 'toolkit',
    defaultBranch: 'main',
    metadata: { pushed_at: '2026-12-05T00:00:00Z' },
    treeTruncated: overrides.treeTruncated ?? false,
    treeError: overrides.treeError ?? null,
    contentsError: overrides.contentsError ?? null,
    manifestError: overrides.manifestError ?? null,
    readmeError: overrides.readmeError ?? null,
    ciWorkflowPath: overrides.ciWorkflowPath !== undefined ? overrides.ciWorkflowPath : '.github/workflows/ci.yml',
    envData: overrides.envData !== undefined ? overrides.envData : { hasEnvFile: true, fileName: '.env.example' },
    depData: overrides.depData !== undefined ? overrides.depData : { prodCount: 4 },
    setupGuides: overrides.setupGuides ?? [
      { category: 'install', command: 'pip install -r requirements.txt' },
      { category: 'test', command: 'pytest' },
    ],
    treeEntries,
    readmeText:
      overrides.readmeText !== undefined
        ? overrides.readmeText
        : [
            '# Sample Toolkit',
            'Helpful open source toolkit built for new contributors, maintainers, and students looking to make reliable first pull requests cleanly.',
            '## Getting Started',
            'Fork this repository, clone it locally, read CONTRIBUTING.md carefully, and follow the step-by-step development environment instructions below.',
            '## Installation',
            'Run `pip install -r requirements.txt` and copy `.env.example` to `.env` before running any local tooling or documentation previews.',
            '## Testing',
            'Run `pytest` to verify the complete unit and integration test suite passes locally before submitting a pull request for review.',
          ].join('\n\n'),
    fetchedAt: Date.parse('2026-12-10T00:00:00Z'),
  };
}

function makeSimpleDocIssue(number = 701) {
  return makeIssue({
    number,
    title: 'Fix typo in docs/getting-started.md installation command',
    body: [
      'The installation section in `docs/getting-started.md` still references an old flag name.',
      'Please update step 2 in docs/getting-started.md and check markdown formatting.',
      'Expected outcome: copy-pasting the command works for new contributors.',
    ].join('\n\n'),
    labels: [{ name: 'good first issue' }, { name: 'documentation' }],
    commentsCount: 0,
  });
}

describe('Reliability Batch 4 — Organisation Difficulty & Beginner Suitability Accuracy', () => {
  beforeEach(async () => {
    unmountHub();
    document.body.innerHTML = '';
    window.localStorage?.clear();
    await ensureProgramDirectoriesLoaded();
  });

  it('1. never rates an easy-language repository with a complex/large codebase or snapshot-only Python/JS as Easy', () => {
    const complexPyOrg = makeBatch4Org({
      languages: ['Python', 'JavaScript'],
      summary: 'Feature-rich web dashboard and modular plugin ecosystem for teams.',
      hasBeginnerFlag: true,
    });
    const complexAnalysis = makeBatch4RepoAnalysis({
      fileCount: 460,
      treeTruncated: true,
      depData: { prodCount: 42 },
    });
    const assessedComplex = evaluateOrganizationAssessment(complexPyOrg, {
      analysisData: complexAnalysis,
    });

    expect(assessedComplex.dimensions.technologyDifficulty.rating).toBe(ORG_DIFFICULTY_LEVELS.EASY);
    expect(assessedComplex.dimensions.codebaseComplexity.rating).toBe(ORG_DIFFICULTY_LEVELS.HARD);
    expect(assessedComplex.difficulty).not.toBe(ORG_DIFFICULTY_LEVELS.EASY);
    expect(assessedComplex.explanation.challenges.some((c) => /large|complex/i.test(c))).toBe(true);

    // Snapshot-only Python org without inspected docs/issues must NEVER become Easy
    const snapshotOnly = evaluateOrganizationAssessment(
      makeBatch4Org({ languages: ['Python'], hasBeginnerFlag: true })
    );
    expect(snapshotOnly.difficulty).not.toBe(ORG_DIFFICULTY_LEVELS.EASY);
    expect(snapshotOnly.difficulty).toBe(ORG_DIFFICULTY_LEVELS.MEDIUM);
    expect(snapshotOnly.dimensions.documentationReadiness.rating).toBe(ORG_DIFFICULTY_LEVELS.INSUFFICIENT);
    expect(snapshotOnly.dimensions.beginnerIssueAvailability.rating).toBe(ORG_DIFFICULTY_LEVELS.INSUFFICIENT);
  });

  it('2. recognizes simple documentation contribution paths inside systems-language repositories', () => {
    const rustOrg = makeBatch4Org({
      name: 'Systems Core',
      languages: ['Rust', 'C++'],
      summary: 'Systems runtime in Rust and C++ with structured contributor guides.',
    });
    const rustAnalysis = makeBatch4RepoAnalysis({
      fileCount: 30,
      setupGuides: [
        { category: 'install', command: 'cargo build' },
        { category: 'test', command: 'cargo test' },
      ],
    });
    const assessedWithDocsTask = evaluateOrganizationAssessment(rustOrg, {
      analysisData: rustAnalysis,
      issuesSample: [makeSimpleDocIssue(711)],
    });

    expect(assessedWithDocsTask.dimensions.technologyDifficulty.rating).toBe(ORG_DIFFICULTY_LEVELS.HARD);
    expect(assessedWithDocsTask.dimensions.beginnerIssueAvailability.rating).toBe(ORG_DIFFICULTY_LEVELS.EASY);
    expect(assessedWithDocsTask.dimensions.contributionDifficulty.rating).toBe(ORG_DIFFICULTY_LEVELS.EASY);
    expect(assessedWithDocsTask.difficulty).toBe(ORG_DIFFICULTY_LEVELS.MEDIUM);
    expect(assessedWithDocsTask.explanation.why).toContain('simple documentation tasks');

    // Without simple doc tasks, pure systems stack stays Hard
    const assessedNoDocsTask = evaluateOrganizationAssessment(rustOrg, { analysisData: rustAnalysis });
    expect(assessedNoDocsTask.difficulty).toBe(ORG_DIFFICULTY_LEVELS.HARD);
  });

  it('3. differentiates small vs large repositories cleanly with identical docs and languages', () => {
    const org = makeBatch4Org({ languages: ['Python'] });
    const issue = makeSimpleDocIssue(721);

    const smallRepo = evaluateOrganizationAssessment(org, {
      analysisData: makeBatch4RepoAnalysis({ fileCount: 18, depData: { prodCount: 3 } }),
      issuesSample: [issue],
    });
    const largeRepo = evaluateOrganizationAssessment(org, {
      analysisData: makeBatch4RepoAnalysis({ fileCount: 520, treeTruncated: true, depData: { prodCount: 48 } }),
      issuesSample: [],
    });

    expect(smallRepo.dimensions.codebaseComplexity.rating).toBe(ORG_DIFFICULTY_LEVELS.EASY);
    expect(smallRepo.difficulty).toBe(ORG_DIFFICULTY_LEVELS.EASY);
    expect(largeRepo.dimensions.codebaseComplexity.rating).toBe(ORG_DIFFICULTY_LEVELS.HARD);
    expect(largeRepo.difficulty).not.toBe(ORG_DIFFICULTY_LEVELS.EASY);
  });

  it('4. evaluates beginner issue availability independently and never trusts historical starter tags alone', () => {
    const orgWithFlag = makeBatch4Org({ hasBeginnerFlag: true });
    const unsampled = evaluateOrganizationAssessment(orgWithFlag, {
      analysisData: makeBatch4RepoAnalysis({ fileCount: 20 }),
      issuesSample: null,
    });
    expect(unsampled.dimensions.beginnerIssueAvailability.rating).toBe(ORG_DIFFICULTY_LEVELS.INSUFFICIENT);
    expect(unsampled.dimensions.beginnerIssueAvailability.provenance).toBe('unavailable');

    const blockedAllClosed = evaluateOrganizationAssessment(orgWithFlag, {
      analysisData: makeBatch4RepoAnalysis({ fileCount: 20 }),
      issuesSample: [
        {
          ...makeIssue({ number: 731, title: 'Update docs', commentsCount: 0 }),
          state: 'CLOSED',
          body: 'Detailed docs update with clear file target and expected output.',
        },
      ],
    });
    expect(blockedAllClosed.dimensions.beginnerIssueAvailability.rating).toBe(ORG_DIFFICULTY_LEVELS.HARD);
    expect(blockedAllClosed.difficulty).not.toBe(ORG_DIFFICULTY_LEVELS.EASY);

    const twoEasy = evaluateOrganizationAssessment(orgWithFlag, {
      analysisData: makeBatch4RepoAnalysis({ fileCount: 20 }),
      issuesSample: [makeSimpleDocIssue(732), makeSimpleDocIssue(733)],
    });
    expect(twoEasy.dimensions.beginnerIssueAvailability.rating).toBe(ORG_DIFFICULTY_LEVELS.EASY);
    expect(twoEasy.dimensions.beginnerIssueAvailability.provenance).toBe('verified');
    expect(twoEasy.difficulty).toBe(ORG_DIFFICULTY_LEVELS.EASY);
  });

  it('5. marks missing onboarding documentation clearly and downgrades overall suitability to Hard', () => {
    const org = makeBatch4Org({ languages: ['Python'] });
    const missingDocs = makeBatch4RepoAnalysis({
      fileCount: 25,
      includeContributing: false,
      ciWorkflowPath: null,
      envData: { hasEnvFile: false, fileName: null },
      setupGuides: [],
      treeEntries: [{ path: 'app.py' }, { path: 'utils.py' }],
      readmeText: '',
    });

    const assessed = evaluateOrganizationAssessment(org, {
      analysisData: missingDocs,
      issuesSample: [makeSimpleDocIssue(741)],
    });

    expect(assessed.dimensions.documentationReadiness.rating).toBe(ORG_DIFFICULTY_LEVELS.HARD);
    expect(assessed.dimensions.contributionDifficulty.rating).toBe(ORG_DIFFICULTY_LEVELS.HARD);
    expect(assessed.difficulty).toBe(ORG_DIFFICULTY_LEVELS.HARD);
    expect(assessed.explanation.why).toContain('missing key onboarding documentation');
  });

  it('6. prevents Easy classification and warns when CONTRIBUTING.md is missing despite a good README', () => {
    const org = makeBatch4Org({ languages: ['Python'] });
    const noContribAnalysis = makeBatch4RepoAnalysis({
      fileCount: 22,
      includeContributing: false,
    });

    const assessed = evaluateOrganizationAssessment(org, {
      analysisData: noContribAnalysis,
      issuesSample: [makeSimpleDocIssue(751)],
    });

    expect(assessed.dimensions.documentationReadiness.rating).toBe(ORG_DIFFICULTY_LEVELS.MEDIUM);
    expect(assessed.dimensions.contributionDifficulty.rating).toBe(ORG_DIFFICULTY_LEVELS.HARD);
    expect(assessed.difficulty).not.toBe(ORG_DIFFICULTY_LEVELS.EASY);
    expect(assessed.explanation.challenges.some((c) => c.includes('CONTRIBUTING.md'))).toBe(true);
  });

  it('7. keeps historical 2026 evidence dated and never promotes historical Easy into current-season suitability', () => {
    const historicalEntry = evaluateProgramOrgSuitability(
      {
        id: 'hist-py',
        name: 'Historical Python Org',
        summary: 'Beginner-friendly documentation tooling and Python web utilities.',
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/hist-py',
        languages: ['Python'],
        representativeRepos: [
          {
            fullName: 'hist/py',
            language: 'Python',
            beginnerFriendlyHint: true,
            verificationStatus: 'OFFICIALLY_PARTICIPATING',
          },
        ],
      },
      {
        programKey: 'gsoc',
        year: 2026,
        currentYear: 2027,
        analysisData: makeBatch4RepoAnalysis({ fileCount: 16 }),
        issuesSample: [makeSimpleDocIssue(761)],
      }
    );

    expect(historicalEntry.difficulty).toBe(ORG_DIFFICULTY_LEVELS.EASY);
    expect(historicalEntry.currentSeasonSuitability).toBe(ORG_DIFFICULTY_LEVELS.INSUFFICIENT);
    expect(historicalEntry.assessment.dimensions.overallSuitability.provenance).toBe('historical');
    expect(historicalEntry.difficultyBasisLabel).toBe('Easy (historical 2026 estimate)');

    // Snapshot-only historical org never gets Easy
    const historicalSnapshotOnly = evaluateProgramOrgSuitability(
      {
        id: 'hist-snap',
        name: 'Historical Snap Only',
        summary: 'Python web starter toolkit.',
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/hist-snap',
        languages: ['Python'],
        representativeRepos: [{ fullName: 'hist/snap', beginnerFriendlyHint: true }],
      },
      { programKey: 'gsoc', year: 2026, currentYear: 2027 }
    );
    expect(historicalSnapshotOnly.difficulty).toBe(ORG_DIFFICULTY_LEVELS.MEDIUM);
    expect(historicalSnapshotOnly.currentSeasonSuitability).toBe(ORG_DIFFICULTY_LEVELS.INSUFFICIENT);
  });

  it('8. classifies insufficient evidence as Insufficient Information and supports filtering cleanly', () => {
    const sparseEntry = evaluateProgramOrgSuitability(
      {
        id: 'sparse-org',
        name: 'Sparse Metadata Org',
        summary: '',
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/sparse-org',
        languages: [],
        representativeRepos: [],
      },
      { programKey: 'gsoc', year: 2026, currentYear: 2026 }
    );

    expect(sparseEntry.difficulty).toBe(ORG_DIFFICULTY_LEVELS.INSUFFICIENT);
    expect(sparseEntry.difficultyScore).toBeNull();
    expect(sparseEntry.assessment.provenance).toBe('unavailable');
    expect(sparseEntry.assessment.explanation.unavailable.length).toBeGreaterThanOrEqual(3);

    const medEntry = evaluateProgramOrgSuitability(
      {
        id: 'med-org',
        name: 'Medium Org',
        summary: 'Python developer toolkit.',
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/med-org',
        languages: ['Python'],
        representativeRepos: [{ fullName: 'med/org', language: 'Python' }],
      },
      { programKey: 'gsoc', year: 2026, currentYear: 2026 }
    );

    const insufficientOnly = filterSuitabilityEntries([sparseEntry, medEntry], { difficulty: 'insufficient' });
    expect(insufficientOnly.map((e) => e.orgId)).toEqual(['sparse-org']);

    const easyMedOnly = filterSuitabilityEntries([sparseEntry, medEntry], { difficulty: 'easy-medium' });
    expect(easyMedOnly.map((e) => e.orgId)).toEqual(['med-org']);
  });

  it('9. produces completely deterministic difficulty and 6-dimension assessments across repeated runs', () => {
    const org = makeBatch4Org({ languages: ['TypeScript', 'Python'] });
    const repo = makeBatch4RepoAnalysis({ fileCount: 95 });
    const issues = [makeSimpleDocIssue(771)];
    const fixedNow = Date.parse('2026-12-15T00:00:00Z');

    const run1 = evaluateOrganizationAssessment(org, { analysisData: repo, issuesSample: issues, nowMs: fixedNow });
    const run2 = evaluateOrganizationAssessment(org, { analysisData: repo, issuesSample: issues, nowMs: fixedNow });
    expect(run1).toEqual(run2);
    expect(Object.keys(run1.dimensions)).toEqual([
      'technologyDifficulty',
      'codebaseComplexity',
      'contributionDifficulty',
      'documentationReadiness',
      'beginnerIssueAvailability',
      'overallSuitability',
    ]);
  });

  it('10. enforces strict GSoC and GSSoC scope isolation in organization difficulty assessment', () => {
    const outsideAssessment = evaluateOrganizationAssessment({
      programKey: 'lfx',
      name: 'CNCF Project',
      languages: ['Go'],
    });
    expect(outsideAssessment).toBeNull();

    const outsideEntry = evaluateProgramOrgSuitability(
      { id: 'cncf', name: 'CNCF', languages: ['Go'], representativeRepos: [] },
      { programKey: 'mlh', year: 2026 }
    );
    expect(outsideEntry).toBeNull();
  });

  it('11. renders 6 independent dimensions, full explanation, and live doc-check updates in Beginner View with zero N+1 calls', async () => {
    const analyzeRepoMock = vi.fn().mockResolvedValue({
      ok: true,
      data: makeBatch4RepoAnalysis({ fileCount: 16 }),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shell = mountHubShell(host, parseHubRoute('/hub/programs/beginner'), {
      tabs: getHubRouteTabs(),
      eyebrow: 'Open Source Hub',
      badges: [],
    });

    mountHubBeginnerView(shell, {
      initialSearch: '',
      analyzeRepo: analyzeRepoMock,
      hubClient: createHubApiClient({ fetchImpl: vi.fn() }),
      nowFn: () => Date.parse('2026-12-15T00:00:00Z'),
    });

    // Zero API calls on initial org browsing and filtering
    expect(analyzeRepoMock).not.toHaveBeenCalled();

    // Insufficient Information filter is wired and works without errors
    const diffSel = host.querySelector('#beginner-filter-difficulty');
    expect([...diffSel.options].some((o) => o.value === 'insufficient')).toBe(true);
    diffSel.value = 'insufficient';
    diffSel.dispatchEvent(new Event('change'));
    expect(host.querySelector('#beginner-orgs-results').textContent).toContain('0 API calls');
    diffSel.value = 'all';
    diffSel.dispatchEvent(new Event('change'));

    // Open an org profile for a repo-linked entry
    const cardWithRepo = [...host.querySelectorAll('.hub-beginner-card')].find((c) =>
      c.textContent.includes('Find Beginner Issues')
    );
    expect(cardWithRepo).toBeTruthy();
    cardWithRepo.querySelector('[data-view-profile-id]').click();

    const profileEl = host.querySelector('[data-org-profile-id]');
    expect(profileEl).toBeTruthy();
    for (const label of [
      'Technology difficulty',
      'Codebase complexity',
      'Contribution difficulty',
      'Documentation readiness',
      'Beginner issue availability',
      'Overall beginner suitability',
      'Current-season suitability',
      'Evidence that influenced this assessment',
      'Skills a beginner should know',
      'What might make contribution difficult',
      'Unavailable information',
    ]) {
      expect(profileEl.textContent).toContain(label);
    }

    // Explicit Inspect Repository Docs triggers exactly 1 analyzeRepo call and updates assessment
    host.querySelector('#btn-profile-inspect-docs').click();
    await vi.waitFor(() => {
      expect(analyzeRepoMock).toHaveBeenCalledTimes(1);
      expect(host.querySelector('#btn-profile-inspect-docs').textContent).toContain('Re-check Repository Docs');
    });
    expect(host.textContent).toContain('Beginner Friendly docs');
  });

  it('12. preserves Batch 2 student intake separation inside organization entries and profiles', () => {
    const entry = evaluateProgramOrgSuitability(
      {
        id: 'django-b4',
        name: 'Django Software Foundation',
        summary: 'Web framework.',
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/django',
        languages: ['Python'],
        verifiedProjectCount: 5,
        representativeRepos: Array.from({ length: 5 }, (_, idx) => ({
          fullName: `django/proj-${idx + 1}`,
          language: 'Python',
          verificationStatus: 'OFFICIALLY_PARTICIPATING',
          officialSourceUrl: `https://summerofcode.withgoogle.com/archive/2026/projects/p${idx + 1}`,
        })),
      },
      { programKey: 'gsoc', year: 2026, currentYear: 2027 }
    );
    expect(entry.intake.archivedProjectCount.value).toBe(5);
    expect(entry.intake.archivedProjectCount.status).toBe(INTAKE_STATUS.HISTORICAL);
    expect(entry.intake.acceptedStudentSlots.value).toBeNull();
    expect(entry.intake.acceptedStudents.value).toBeNull();
    expect(entry.intake.availability.value).toBe(INTAKE_STATUS.UNAVAILABLE);
    expect(entry.difficulty).not.toBe(ORG_DIFFICULTY_LEVELS.EASY);
  });

  it('13. preserves Batch 3 season isolation safeguards alongside Batch 4 difficulty ratings', () => {
    const entries2026 = buildGSoCGSSoCSuitabilityEntries({
      getDirectory: getDirectoryForProgram,
      getFreshnessMeta: getProgramFreshnessMeta,
      year: 2026,
      currentYear: 2027,
    });
    expect(entries2026.length).toBeGreaterThan(500);
    // Zero 2026 snapshot entries may automatically receive CURRENT status or snapshot-only Easy suitability
    expect(entries2026.every((e) => e.seasonStatus === SEASON_STATUS.HISTORICAL)).toBe(true);
    expect(entries2026.every((e) => e.currentSeasonSuitability === ORG_DIFFICULTY_LEVELS.INSUFFICIENT)).toBe(true);
    expect(entries2026.some((e) => e.difficulty === ORG_DIFFICULTY_LEVELS.EASY)).toBe(false);

    const summary2027 = getBeginnerSeasonSummary({
      program: 'all',
      year: 2027,
      currentYear: 2027,
      getDirectory: getDirectoryForProgram,
      getFreshnessMeta: getProgramFreshnessMeta,
    });
    expect(summary2027.map((s) => s.status)).toEqual([SEASON_STATUS.ANNOUNCED, SEASON_STATUS.NOT_PUBLISHED]);
  });
});

describe('Reliability Batch 5 — Setup Verification & Dynamic Difficulty Filtering', () => {
  beforeEach(async () => {
    unmountHub();
    document.body.innerHTML = '';
    window.localStorage?.clear();
    await ensureProgramDirectoriesLoaded();
  });

  it('upgrades an Insufficient Information organization to Easy via applyInspectedRepoAssessment without mutating uninspected orgs', () => {
    const sparseEntry = evaluateProgramOrgSuitability(
      {
        id: 'sparse-starter',
        name: 'Sparse Starter Org',
        summary: 'Beginner toolkit for web contributors.',
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/sparse-starter',
        languages: [],
        representativeRepos: [{ fullName: 'sparse/starter', language: null }],
      },
      { programKey: 'gsoc', year: 2026, currentYear: 2026 }
    );
    expect(sparseEntry.difficulty).toBe(ORG_DIFFICULTY_LEVELS.INSUFFICIENT);

    // Uninspected call returns exact entry reference
    expect(applyInspectedRepoAssessment(sparseEntry, {})).toBe(sparseEntry);

    const upgraded = applyInspectedRepoAssessment(sparseEntry, {
      analysisData: {
        ...makeBatch4RepoAnalysis({ fileCount: 18 }),
        metadata: { language: 'Python', pushed_at: '2026-12-05T00:00:00Z' },
      },
      nowMs: Date.parse('2026-12-15T00:00:00Z'),
    });
    expect(upgraded.difficulty).toBe(ORG_DIFFICULTY_LEVELS.EASY);
    expect(upgraded.difficultyBasisLabel).toBe('Easy (verified)');
    expect(upgraded.currentSeasonSuitability).toBe(ORG_DIFFICULTY_LEVELS.EASY);
  });

  it('blocks Easy organization classification when README lacks usable setup steps or setup readiness is Hard', () => {
    const org = makeBatch4Org({ languages: ['Python'] });
    const fluffAnalysis = makeBatch4RepoAnalysis({
      fileCount: 16,
      setupGuides: [],
      envData: { hasEnvFile: false },
      ciWorkflowPath: null,
      readmeText: [
        '# Sample Project Overview',
        'A rich community project built with modern tooling for researchers and teams across multiple disciplines.',
        '## Architecture',
        'Uses decoupled modules and pluggable backends cleanly.',
        '## License',
        'Apache 2.0 License applies to all contributions in this repository.',
      ].join('\n\n'),
    });

    const assessed = evaluateOrganizationAssessment(org, {
      analysisData: fluffAnalysis,
      issuesSample: [makeSimpleDocIssue(801)],
    });
    expect(assessed.difficulty).not.toBe(ORG_DIFFICULTY_LEVELS.EASY);
    expect(assessed.explanation.challenges.some((c) => /installation|setup/i.test(c))).toBe(true);
  });

  it('updates difficulty filters and summary counts dynamically after Inspect Repository Docs (Insufficient Info -> Easy) with 0 extra API calls', async () => {
    const customDirectories = {
      'gsoc-2026': {
        program: 'GSoC',
        year: 2026,
        organizations: [
          {
            id: 'sparse-starter',
            name: 'Sparse Starter Org',
            summary: '',
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/sparse-starter',
            languages: [],
            representativeRepos: [{ fullName: 'sparse/starter' }],
          },
          {
            id: 'med-org',
            name: 'Medium Python Org',
            summary: 'Web developer utilities in Python.',
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/med-org',
            languages: ['Python'],
            representativeRepos: [{ fullName: 'med/org', language: 'Python' }],
          },
        ],
      },
      'gssoc-2026': { program: 'GSSoC', year: 2026, organizations: [] },
      'gsoc-2027': { program: 'GSoC', year: 2027, organizations: [] },
      'gssoc-2027': { program: 'GSSoC', year: 2027, organizations: [] },
    };

    const analyzeRepoMock = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        ...makeBatch4RepoAnalysis({ fileCount: 18 }),
        owner: 'sparse',
        repo: 'starter',
        metadata: { language: 'Python', pushed_at: '2026-12-05T00:00:00Z' },
        setupGuides: [
          { category: 'install', command: 'pip install -r requirements.txt', confidence: 'Repository-confirmed' },
          { category: 'test', command: 'pytest', confidence: 'Repository-confirmed' },
        ],
      },
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const shell = mountHubShell(host, parseHubRoute('/hub/programs/beginner'), {
      tabs: getHubRouteTabs(),
      eyebrow: 'Open Source Hub',
      badges: [],
    });

    mountHubBeginnerView(shell, {
      getDirectory: (programId) => customDirectories[programId] || { organizations: [] },
      getFreshnessMeta: () => ({ freshnessState: 'fresh', lastVerified: '2026-12-14' }),
      analyzeRepo: analyzeRepoMock,
      hubClient: createHubApiClient({ fetchImpl: vi.fn() }),
      nowFn: () => Date.parse('2026-12-15T00:00:00Z'),
    });

    // Initial counts & filters before inspection
    const resultsEl = () => shell.root.querySelector('#beginner-orgs-results');
    expect(resultsEl().textContent).toContain('Easy: 0');
    expect(resultsEl().textContent).toContain('Insufficient info: 1');

    const diffSel = shell.root.querySelector('#beginner-filter-difficulty');
    diffSel.value = 'insufficient';
    diffSel.dispatchEvent(new Event('change'));
    expect(resultsEl().textContent).toContain('Sparse Starter Org');

    diffSel.value = 'easy';
    diffSel.dispatchEvent(new Event('change'));
    expect(resultsEl().textContent).toContain('No GSoC/GSSoC organizations match these filters');

    diffSel.value = 'all';
    diffSel.dispatchEvent(new Event('change'));

    // Open profile & run explicit inspection (1 single call)
    shell.root.querySelector('[data-view-profile-id="gsoc-2026:sparse-starter"]').click();
    expect(analyzeRepoMock).not.toHaveBeenCalled();
    shell.root.querySelector('#btn-profile-inspect-docs').click();
    await vi.waitFor(() => {
      expect(analyzeRepoMock).toHaveBeenCalledTimes(1);
      expect(shell.root.querySelector('[data-doc-verification="true"][open]')).toBeTruthy();
    });
    expect(shell.root.textContent).toContain('Setup readiness');
    expect(shell.root.textContent).toContain('Easy');

    // Back to Organizations: summary counts and filters MUST reflect Easy (not stale snapshot Insufficient Information!)
    shell.root.querySelector('#btn-beginner-profile-back').click();
    expect(resultsEl().textContent).toContain('Easy: 1');
    expect(resultsEl().textContent).toContain('Insufficient info: 0');

    const diffAfter = shell.root.querySelector('#beginner-filter-difficulty');
    diffAfter.value = 'easy';
    diffAfter.dispatchEvent(new Event('change'));
    expect(resultsEl().textContent).toContain('1 matching organization');
    expect(resultsEl().textContent).toContain('Sparse Starter Org');
    expect(resultsEl().textContent).toContain('Easy (historical 2026 estimate)');

    diffAfter.value = 'insufficient';
    diffAfter.dispatchEvent(new Event('change'));
    expect(resultsEl().textContent).toContain('No GSoC/GSSoC organizations match these filters');
    expect(analyzeRepoMock).toHaveBeenCalledTimes(1);
  });

  it('reuses cached repository analysis via getCachedRepoAnalysis for dynamic counts with 0 API calls and preserves historical 2026 isolation', () => {
    const customDirectories = {
      'gsoc-2026': {
        program: 'GSoC',
        year: 2026,
        organizations: [
          {
            id: 'cached-org',
            name: 'Cached Starter Org',
            summary: '',
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/cached-org',
            languages: [],
            representativeRepos: [{ fullName: 'cached/org' }],
          },
        ],
      },
      'gssoc-2026': { program: 'GSSoC', year: 2026, organizations: [] },
      'gsoc-2027': { program: 'GSoC', year: 2027, organizations: [] },
      'gssoc-2027': { program: 'GSSoC', year: 2027, organizations: [] },
    };

    const cachedSpy = vi.fn((owner, repo) =>
      owner === 'cached' && repo === 'org'
        ? {
            ...makeBatch4RepoAnalysis({ fileCount: 14 }),
            metadata: { language: 'Python', pushed_at: '2026-12-05T00:00:00Z' },
          }
        : null
    );
    const analyzeMock = vi.fn();

    const host = document.createElement('div');
    document.body.appendChild(host);
    const shell = mountHubShell(host, parseHubRoute('/hub/programs/beginner'), {
      tabs: getHubRouteTabs(),
      eyebrow: 'Open Source Hub',
      badges: [],
    });

    mountHubBeginnerView(shell, {
      currentYear: 2027,
      getDirectory: (programId) => customDirectories[programId] || { organizations: [] },
      getFreshnessMeta: () => ({ freshnessState: 'fresh', lastVerified: '2026-12-14' }),
      getCachedRepoAnalysis: cachedSpy,
      analyzeRepo: analyzeMock,
      nowFn: () => Date.parse('2026-12-15T00:00:00Z'),
    });

    expect(analyzeMock).not.toHaveBeenCalled();
    const results = shell.root.querySelector('#beginner-orgs-results');
    expect(results.textContent).toContain('Easy: 1');
    expect(results.textContent).toContain('Insufficient info: 0');
    expect(results.textContent).toContain('HISTORICAL (2026)');

    // Historical 2026 org retains Insufficient Information for current 2027 suitability even after Easy inspection
    shell.root.querySelector('[data-view-profile-id="gsoc-2026:cached-org"]').click();
    expect(shell.root.textContent).toContain('Not a current 2027 recommendation');
    expect(shell.root.textContent).toContain('Current-season suitability');
  });
});

describe('Reliability Batch 6 — Issue Freshness, Availability & Actionability', () => {
  const FIXED_NOW_MS = Date.parse('2026-12-15T12:00:00Z');

  beforeEach(async () => {
    unmountHub();
    document.body.innerHTML = '';
    window.localStorage?.clear();
    await ensureProgramDirectoriesLoaded();
  });

  it('1–2. classifies Fresh, Aging, Stale, and Unknown timestamps and never confuses creation date with updatedAt', () => {
    expect(ISSUE_FRESHNESS_THRESHOLDS).toEqual({ FRESH_MAX_DAYS: 30, AGING_MAX_DAYS: 90 });

    // Old creation date, recently updated -> Fresh
    const fresh = evaluateIssueFreshness(
      { createdAt: '2025-01-01T00:00:00Z', updatedAt: '2026-12-05T12:00:00Z' },
      { nowMs: FIXED_NOW_MS }
    );
    expect(fresh.status).toBe(ISSUE_FRESHNESS.FRESH);
    expect(fresh.ageDays).toBe(10);
    expect(fresh.lastUpdatedDateStr).toBe('2026-12-05');
    expect(fresh.explanation).toContain('2026-12-05');

    // 45 days since update -> Aging
    const aging = evaluateIssueFreshness(
      { updatedAt: '2026-10-31T12:00:00Z' },
      { nowMs: FIXED_NOW_MS }
    );
    expect(aging.status).toBe(ISSUE_FRESHNESS.AGING);
    expect(aging.ageDays).toBe(45);

    // 140 days since update -> Stale
    const stale = evaluateIssueFreshness(
      { updatedAt: '2026-07-28T12:00:00Z' },
      { nowMs: FIXED_NOW_MS }
    );
    expect(stale.status).toBe(ISSUE_FRESHNESS.STALE);
    expect(stale.ageDays).toBeGreaterThan(90);

    // Brand new creation date, missing updatedAt -> MUST remain Unknown
    const createdOnly = evaluateIssueFreshness(
      { createdAt: '2026-12-14T12:00:00Z', updatedAt: null },
      { nowMs: FIXED_NOW_MS }
    );
    expect(createdOnly.status).toBe(ISSUE_FRESHNESS.UNKNOWN);
    expect(createdOnly.lastUpdatedAt).toBeNull();
    expect(createdOnly.explanation).toContain('creation date');

    // Malformed updatedAt -> Unknown
    const malformed = evaluateIssueFreshness({ updatedAt: 'not-a-timestamp' }, { nowMs: FIXED_NOW_MS });
    expect(malformed.status).toBe(ISSUE_FRESHNESS.UNKNOWN);
  });

  it('3–7 & 11–12. separates difficulty from eligibility and excludes closed, unknown-state, assigned, draft, locked, blocked, archived, and stale Easy issues', () => {
    const richSmallDoc = {
      title: 'Fix spelling typo in docs/setup.md',
      labels: [{ name: 'good first issue' }, { name: 'documentation' }],
      body: 'Expected behavior: fix typo `recieve` -> `receive` in docs/setup.md and run markdownlint.',
      commentsCount: 0,
      updatedAt: '2026-12-14T00:00:00Z',
    };

    // Stale technically Easy issue stays Easy difficulty, but excluded from active recommendation!
    const staleEasy = evaluateBeginnerIssue(
      {
        ...makeIssue(richSmallDoc),
        body: richSmallDoc.body,
        updatedAt: '2026-06-01T00:00:00Z',
      },
      { language: 'Python' },
      { repoAnalysis: { ...makeBatch4RepoAnalysis({ fileCount: 16 }), metadata: { language: 'Python', archived: false }, treeEntries: [{ path: 'docs/setup.md' }, { path: 'README.md' }] }, nowMs: FIXED_NOW_MS }
    );
    expect(staleEasy.difficulty).toBe('Easy');
    expect(staleEasy.freshness.status).toBe(ISSUE_FRESHNESS.STALE);
    expect(staleEasy.isRepologyRecommended).toBe(false);
    expect(staleEasy.beginnerSuitability).toBe(BEGINNER_SUITABILITY.REVIEW_NEEDED);
    expect(staleEasy.recommendationEligibility.exclusionReasons.some((r) => /Stale/i.test(r))).toBe(true);

    // Unknown state MUST stay UNKNOWN (never silently Open) and cannot be actionable
    const unknownState = evaluateBeginnerIssue(
      {
        ...makeIssue(richSmallDoc),
        state: undefined,
        body: richSmallDoc.body,
      },
      null,
      { nowMs: FIXED_NOW_MS }
    );
    expect(unknownState.state).toBe('UNKNOWN');
    expect(unknownState.availabilityStatus).toBe('Unknown');
    expect(unknownState.isActionable).toBe(false);
    expect(unknownState.isRepologyRecommended).toBe(false);

    // Draft / WIP & Locked issues excluded cleanly
    const draftIssue = evaluateBeginnerIssue(
      { ...makeIssue({ title: '[WIP] Fix typo in docs/setup.md' }), body: richSmallDoc.body, draft: true },
      null,
      { nowMs: FIXED_NOW_MS }
    );
    expect(draftIssue.isDraft).toBe(true);
    expect(draftIssue.availabilityStatus).toBe('Draft / WIP');
    expect(draftIssue.isActionable).toBe(false);

    const lockedIssue = evaluateBeginnerIssue(
      { ...makeIssue(richSmallDoc), body: richSmallDoc.body, locked: true, active_lock_reason: 'resolved' },
      null,
      { nowMs: FIXED_NOW_MS }
    );
    expect(lockedIssue.isLocked).toBe(true);
    expect(lockedIssue.availabilityStatus).toBe('Locked');
    expect(lockedIssue.isActionable).toBe(false);

    // Missing assignee field & malformed API fields stay safe and non-actionable
    const missingAssignee = evaluateBeginnerIssue(
      {
        id: 'acme/app#888',
        number: 888,
        title: 'Fix typo in docs/setup.md',
        htmlUrl: 'https://github.com/acme/app/issues/888',
        state: 'OPEN',
        labels: [null, { name: 'documentation' }],
        commentsCount: 'bad',
        updatedAt: '2026-12-14T00:00:00Z',
        body: 42,
      },
      null,
      { nowMs: FIXED_NOW_MS }
    );
    expect(missingAssignee.assignmentKnown).toBe(false);
    expect(missingAssignee.isActionable).toBe(false);
    expect(missingAssignee.isRepologyRecommended).toBe(false);
  });

  it('8–10. verifies explicit duplicates, marks similar titles safely as Likely Duplicate/Related, and does not misclassify distinct files', () => {
    const rawBatch = [
      {
        ...makeIssue({
          id: 'org/repo#10',
          number: 10,
          htmlUrl: 'https://github.com/org/repo/issues/10',
          title: 'Add keyboard focus outline for navigation dropdown menu',
          repoFullName: 'org/repo',
        }),
        body: 'Expected behavior: navigation dropdown button should preserve visible focus ring in CSS.',
      },
      {
        ...makeIssue({
          id: 'org/repo#11',
          number: 11,
          htmlUrl: 'https://github.com/org/repo/issues/11',
          title: 'Add keyboard focus outline to navigation dropdown menu',
          repoFullName: 'org/repo',
        }),
        body: 'Please verify navigation menu focus outline styles match accessibility guidelines.',
      },
      {
        ...makeIssue({
          id: 'org/repo#12',
          number: 12,
          htmlUrl: 'https://github.com/org/repo/issues/12',
          title: 'Keyboard focus outline broken in header',
          repoFullName: 'org/repo',
        }),
        body: 'Duplicate of https://github.com/org/repo/issues/10 — closing this tracker.',
      },
      {
        ...makeIssue({
          id: 'org/repo#13',
          number: 13,
          htmlUrl: 'https://github.com/org/repo/issues/13',
          title: 'Fix broken link in docs/install.md',
          repoFullName: 'org/repo',
        }),
        body: 'Update dead link in docs/install.md and check markdown formatting.',
      },
      {
        ...makeIssue({
          id: 'org/repo#14',
          number: 14,
          htmlUrl: 'https://github.com/org/repo/issues/14',
          title: 'Fix broken link in docs/testing.md',
          repoFullName: 'org/repo',
        }),
        body: 'Update dead link in docs/testing.md and check markdown formatting. Related to #13.',
      },
    ];

    const evaluated = evaluateBeginnerIssueBatch(rawBatch, null, { nowMs: FIXED_NOW_MS });
    const byNum = Object.fromEntries(evaluated.map((i) => [i.number, i]));

    // #10 and #11 share near-identical wording without explicit duplicate citation -> Likely Duplicate (never verified Duplicate)
    expect(byNum[10].duplicateInfo.status).toBe(ISSUE_DUPLICATE_STATUS.LIKELY_DUPLICATE);
    expect(byNum[10].duplicateInfo.targetNumber).toBe(11);
    expect(byNum[10].duplicateInfo.provenance).toBe('estimate');
    expect(byNum[10].isRepologyRecommended).toBe(false);

    // #12 explicitly cites original #10 URL -> Verified Duplicate & not actionable
    expect(byNum[12].duplicateInfo.status).toBe(ISSUE_DUPLICATE_STATUS.VERIFIED_DUPLICATE);
    expect(byNum[12].duplicateInfo.targetUrl).toBe('https://github.com/org/repo/issues/10');
    expect(byNum[12].duplicateInfo.provenance).toBe('verified');
    expect(byNum[12].isActionable).toBe(false);
    expect(byNum[12].isRepologyRecommended).toBe(false);

    // #13 vs #14 target distinct files (docs/install.md vs docs/testing.md) -> NOT Duplicate / Likely Duplicate
    expect(byNum[13].duplicateInfo.status).not.toBe(ISSUE_DUPLICATE_STATUS.VERIFIED_DUPLICATE);
    expect(byNum[13].duplicateInfo.status).not.toBe(ISSUE_DUPLICATE_STATUS.LIKELY_DUPLICATE);
    expect(byNum[14].duplicateInfo.status).toBe(ISSUE_DUPLICATE_STATUS.RELATED);
    expect(byNum[14].duplicateInfo.targetNumber).toBe(13);
    expect(byNum[14].duplicateInfo.targetUrl).toBe('https://github.com/org/repo/issues/13');
  });

  it('13–15. renders Batch 6 badges, filters, exclusions, cooldown handling, and 1-request limit cleanly in Beginner View', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        makeJsonResponse({
          ok: true,
          source: 'github-rest-search',
          meta: { perPage: 25, totalCount: 3, generatedAt: '2026-12-15T11:55:00Z', cache: 'MISS' },
          items: [
            {
              id: 'django/django#901',
              number: 901,
              title: 'Fix typo in docs/setup.md installation guide',
              htmlUrl: 'https://github.com/django/django/issues/901',
              state: 'OPEN',
              isUnassigned: true,
              commentsCount: 0,
              createdAt: '2025-01-10T00:00:00Z',
              updatedAt: '2026-12-12T00:00:00Z',
              labels: [{ name: 'good first issue' }, { name: 'documentation' }],
              descriptionEvidence: extractIssueBodyEvidence(
                'Expected behavior: fix typo in docs/setup.md and run markdownlint check.'
              ),
              repository: { fullName: 'django/django', primaryLanguage: 'Python' },
            },
            {
              id: 'django/django#902',
              number: 902,
              title: 'Fix typo in docs/testing.md guide',
              htmlUrl: 'https://github.com/django/django/issues/902',
              state: 'OPEN',
              isUnassigned: true,
              commentsCount: 1,
              createdAt: '2026-01-01T00:00:00Z',
              updatedAt: '2026-05-01T00:00:00Z',
              labels: [{ name: 'good first issue' }],
              descriptionEvidence: extractIssueBodyEvidence(
                'Expected behavior: update wording in docs/testing.md and run markdownlint check.'
              ),
              repository: { fullName: 'django/django', primaryLanguage: 'Python' },
            },
            {
              id: 'django/django#903',
              number: 903,
              title: 'Draft broken link tweak',
              htmlUrl: 'https://github.com/django/django/issues/903',
              state: 'UNKNOWN',
              isUnassigned: null,
              isDraft: true,
              commentsCount: 0,
              createdAt: '2026-12-14T00:00:00Z',
              updatedAt: null,
              labels: [{ name: 'documentation' }],
              descriptionEvidence: extractIssueBodyEvidence(
                'Duplicate of https://github.com/django/django/issues/901'
              ),
              repository: { fullName: 'django/django', primaryLanguage: 'Python' },
            },
          ],
        })
      )
      // Rate-limit response on explicit Revalidate click — must NOT automatically retry in a loop
      .mockResolvedValueOnce(
        makeJsonResponse(
          {
            ok: false,
            error: {
              code: 'RATE_LIMITED',
              message: 'GitHub Search API cooldown active.',
              retryAfterSeconds: 60,
            },
          },
          { status: 429, headers: { 'retry-after': '60' } }
        )
      );

    const container = document.createElement('div');
    document.body.appendChild(container);
    mountHubRoute(container, parseHubRoute('/hub/programs/beginner'), {
      hubClient: createHubApiClient({ fetchImpl: fetchMock, nowFn: () => FIXED_NOW_MS }),
    });
    expect(fetchMock).not.toHaveBeenCalled();

    container.querySelector('[data-beginner-tab="issues"]').click();
    container.querySelector('#beginner-issue-repo').value = 'django/django';
    container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => {
      expect(container.textContent).toContain('#901 Fix typo in docs/setup.md installation guide');
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Compact badges & exclusion explanations appear
    const card901 = container.querySelector('[data-evaluated-issue-id="django/django#901"]');
    const card902 = container.querySelector('[data-evaluated-issue-id="django/django#902"]');
    const card903 = container.querySelector('[data-evaluated-issue-id="django/django#903"]');
    expect(card901.textContent).toContain('Fresh');
    expect(card901.textContent).toContain('Updated 12 Dec 2026');
    expect(card901.textContent).toContain('Open');
    expect(card902.textContent).toContain('Stale');
    expect(card902.textContent).toContain('stale — excluded');
    expect(card902.textContent).toContain('Stale activity');
    expect(card903.textContent).toContain('State: Unknown');
    expect(card903.textContent).toContain('Duplicate (#901)');

    // Freshness & actionability filters work purely client-side (0 extra API calls)
    const freshSel = container.querySelector('#beginner-issue-freshness');
    freshSel.value = 'stale';
    freshSel.dispatchEvent(new Event('change'));
    expect(container.querySelector('[data-evaluated-issue-id="django/django#902"]')).not.toBeNull();
    expect(container.querySelector('[data-evaluated-issue-id="django/django#901"]')).toBeNull();

    freshSel.value = 'all';
    freshSel.dispatchEvent(new Event('change'));
    const actSel = container.querySelector('#beginner-issue-actionability');
    actSel.value = 'actionable';
    actSel.dispatchEvent(new Event('change'));
    expect(container.querySelector('[data-evaluated-issue-id="django/django#903"]')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Clicking Revalidate hits 429 once -> renders cooldown banner without spamming retries
    container.querySelector('#btn-beginner-revalidate-issues').click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain('cooldown');
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('Reliability Batch 7 — End-to-End API Integration & Data Integrity', () => {
  const FIXED_NOW_MS = Date.UTC(2026, 11, 15, 12, 0, 0);

  beforeEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  function makeJsonResponse(body, init = {}) {
    return new Response(JSON.stringify(body), {
      status: init.status || 200,
      headers: { 'content-type': 'application/json', ...(init.headers || {}) },
    });
  }

  function makeBaseIssue(overrides = {}) {
    return {
      id: 'acme/app#700',
      number: 700,
      title: 'Fix typo in docs/install.md',
      htmlUrl: 'https://github.com/acme/app/issues/700',
      state: 'OPEN',
      isUnassigned: true,
      commentsCount: 1,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-10T00:00:00Z',
      labels: [{ name: 'good first issue' }, { name: 'documentation' }],
      descriptionEvidence: extractIssueBodyEvidence(
        'Expected behavior: fix typo in docs/install.md setup steps and verify markdown lint.'
      ),
      repository: { fullName: 'acme/app', primaryLanguage: 'Python', isArchived: null },
      ...overrides,
    };
  }

  it('1–2. verifies Core Analyzer archive reuse and preserves explicit unknown archive status when omitted', () => {
    const omittedBoth = evaluateBeginnerIssue(makeBaseIssue(), null, { nowMs: FIXED_NOW_MS });
    expect(omittedBoth.isRepoArchived).toBe(false);
    expect(omittedBoth.repoArchiveStatus).toBe('unknown');
    expect(omittedBoth.repoArchiveProvenance).toBe('unavailable');
    expect(omittedBoth.evidenceLimitations.some((l) => /archive status is unavailable/i.test(l))).toBe(true);

    const verifiedActiveFromCore = evaluateBeginnerIssue(
      makeBaseIssue(),
      null,
      { repoAnalysis: { metadata: { language: 'Python', archived: false }, treeEntries: [{ path: 'README.md' }] }, nowMs: FIXED_NOW_MS }
    );
    expect(verifiedActiveFromCore.repoArchiveStatus).toBe('active');
    expect(verifiedActiveFromCore.repoArchiveProvenance).toBe('verified');
    expect(verifiedActiveFromCore.isRepoArchived).toBe(false);
    expect(verifiedActiveFromCore.evidenceLimitations.some((l) => /archive status is unavailable/i.test(l))).toBe(false);

    const verifiedArchivedFromCore = evaluateBeginnerIssue(
      makeBaseIssue(),
      null,
      { repoAnalysis: { metadata: { language: 'Python', archived: true }, treeEntries: [{ path: 'README.md' }] }, nowMs: FIXED_NOW_MS }
    );
    expect(verifiedArchivedFromCore.repoArchiveStatus).toBe('archived');
    expect(verifiedArchivedFromCore.repoArchiveProvenance).toBe('verified');
    expect(verifiedArchivedFromCore.isRepoArchived).toBe(true);
    expect(verifiedArchivedFromCore.isActionable).toBe(false);
    expect(verifiedArchivedFromCore.availabilityStatus).toBe('Archived Repo');
  });

  it('3–4. guards self/invalid cross-repo duplicate refs, requires explicit URL for cross-repo verified duplicates, and documents search-page scope', () => {
    const selfAndInvalid = evaluateBeginnerIssue(
      makeBaseIssue({
        number: 710,
        htmlUrl: 'https://github.com/acme/app/issues/710',
        descriptionEvidence: extractIssueBodyEvidence(
          'Duplicate of #710 and duplicate of https://github.com/acme/app/pull/701 and duplicate of ../bad#5.'
        ),
      }),
      null,
      { nowMs: FIXED_NOW_MS }
    );
    expect(selfAndInvalid.duplicateInfo.status).toBe(ISSUE_DUPLICATE_STATUS.NONE);
    expect(selfAndInvalid.duplicateInfo.scopeLimitation).toContain('Search-page scope only');

    // Unlinked cross-repo shorthand (no full URL) -> conservative Likely Duplicate without invented URL
    const unlinkedCrossRepo = evaluateBeginnerIssue(
      makeBaseIssue({
        number: 711,
        descriptionEvidence: extractIssueBodyEvidence('Duplicate of other-org/other-repo#88.'),
      }),
      null,
      { nowMs: FIXED_NOW_MS }
    );
    expect(unlinkedCrossRepo.duplicateInfo.status).toBe(ISSUE_DUPLICATE_STATUS.LIKELY_DUPLICATE);
    expect(unlinkedCrossRepo.duplicateInfo.isCrossRepoReference).toBe(true);
    expect(unlinkedCrossRepo.duplicateInfo.hasVerifiedTargetUrl).toBe(false);
    expect(unlinkedCrossRepo.duplicateInfo.targetUrl).toBeNull();
    expect(unlinkedCrossRepo.isRepologyRecommended).toBe(false);

    // Explicit validated cross-repo GitHub URL -> Verified Duplicate + safe URL preserved
    const explicitCrossRepo = evaluateBeginnerIssue(
      makeBaseIssue({
        number: 712,
        descriptionEvidence: extractIssueBodyEvidence(
          'Duplicate of https://github.com/other-org/other-repo/issues/88.'
        ),
      }),
      null,
      { nowMs: FIXED_NOW_MS }
    );
    expect(explicitCrossRepo.duplicateInfo.status).toBe(ISSUE_DUPLICATE_STATUS.VERIFIED_DUPLICATE);
    expect(explicitCrossRepo.duplicateInfo.isCrossRepoReference).toBe(true);
    expect(explicitCrossRepo.duplicateInfo.hasVerifiedTargetUrl).toBe(true);
    expect(explicitCrossRepo.duplicateInfo.targetUrl).toBe('https://github.com/other-org/other-repo/issues/88');
    expect(explicitCrossRepo.isActionable).toBe(false);
  });

  it('5–6. renders partial-response notice, repo archive unknown disclosure, missing comments, and visually distinguishes recommended vs excluded picks in Beginner View', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      makeJsonResponse({
        ok: true,
        source: 'github-rest-search',
        meta: {
          perPage: 25,
          totalCount: 2,
          totalCountKnown: true,
          incompleteResults: true,
          malformedItemCount: 1,
          partialResponse: true,
          cache: 'MISS',
          degraded: true,
          generatedAt: '2026-12-15T11:58:00Z',
        },
        items: [
          makeBaseIssue({
            id: 'django/django#802',
            number: 802,
            title: 'Stale assigned docs task',
            htmlUrl: 'https://github.com/django/django/issues/802',
            isUnassigned: false,
            commentsCount: null,
            updatedAt: '2026-04-01T00:00:00Z',
            repository: { fullName: 'django/django', primaryLanguage: 'Python', isArchived: null },
          }),
          makeBaseIssue({
            id: 'django/django#801',
            number: 801,
            title: 'Fix typo in docs/intro.md',
            htmlUrl: 'https://github.com/django/django/issues/801',
            isUnassigned: true,
            commentsCount: 2,
            updatedAt: '2026-12-12T00:00:00Z',
            descriptionEvidence: extractIssueBodyEvidence(
              'Expected behavior: fix typo in docs/intro.md and verify docs build locally.'
            ),
            repository: { fullName: 'django/django', primaryLanguage: 'Python', isArchived: null },
          }),
        ],
      })
    );

    const container = document.createElement('div');
    document.body.appendChild(container);
    mountHubRoute(container, parseHubRoute('/hub/programs/beginner'), {
      hubClient: createHubApiClient({ fetchImpl: fetchMock, nowFn: () => FIXED_NOW_MS }),
    });

    container.querySelector('[data-beginner-tab="issues"]').click();
    container.querySelector('#beginner-issue-repo').value = 'django/django';
    container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => {
      expect(container.textContent).toContain('#801 Fix typo in docs/intro.md');
    });

    expect(container.textContent).toContain('Partial response notice:');
    expect(container.textContent).toContain('incomplete');
    expect(container.textContent).toContain('Partial API response');
    expect(container.textContent).toContain('Search-page scope only');

    // Recommended actionable card (#801) renders before excluded card (#802) cleanly and stays visually distinct
    const cards = [...container.querySelectorAll('[data-evaluated-issue-id]')];
    expect(cards.map((c) => c.dataset.evaluatedIssueId)).toEqual(['django/django#801', 'django/django#802']);
    expect(cards[0].classList.contains('hub-beginner-card--recommended')).toBe(true);
    expect(cards[1].classList.contains('hub-beginner-card--excluded')).toBe(true);
    expect(cards[0].textContent).toContain('Repo archive: Unknown');
    expect(cards[1].textContent).toContain('Comment count unavailable');
  });
});

describe('Reliability Batch 8 — Cross-Surface Consistency & Cache Integrity', () => {
  const FIXED_NOW_MS = Date.UTC(2026, 11, 15, 12, 0, 0);

  beforeEach(async () => {
    unmountHub();
    document.body.innerHTML = '';
    window.localStorage?.clear();
    await ensureProgramDirectoriesLoaded();
  });

  function makeJsonResponse(body, init = {}) {
    return new Response(JSON.stringify(body), {
      status: init.status || 200,
      headers: { 'content-type': 'application/json', ...(init.headers || {}) },
    });
  }

  function makeCustomDirs() {
    return {
      'gsoc-2026': {
        program: 'GSoC',
        year: 2026,
        organizations: [
          {
            id: 'multi-repo-org',
            name: 'Multi Repo Org',
            githubOrg: 'multi',
            summary: 'Web and CLI developer tools.',
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/multi-repo-org',
            languages: ['Python'],
            representativeRepos: [
              { fullName: 'multi/core', language: 'Python' },
              { fullName: 'multi/docs', language: 'Markdown' },
            ],
          },
          {
            id: 'sparse-org',
            name: 'Sparse Rust Org',
            githubOrg: 'sparse',
            summary: '',
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/sparse-org',
            languages: [],
            representativeRepos: [{ fullName: 'sparse/cli' }],
          },
        ],
      },
      'gssoc-2026': { program: 'GSSoC', year: 2026, organizations: [] },
      'gsoc-2027': { program: 'GSoC', year: 2027, organizations: [] },
      'gssoc-2027': { program: 'GSSoC', year: 2027, organizations: [] },
    };
  }

  it('1–2. enforces secondary vs primary provenance rules and prevents unrelated or secondary-only repos from falsifying Easy', () => {
    const dirs = makeCustomDirs();
    const orgEntry = buildGSoCGSSoCSuitabilityEntries({
      getDirectory: (id) => dirs[id] || { organizations: [] },
      getFreshnessMeta: () => ({ freshnessState: 'fresh', lastVerified: '2026-12-14' }),
    }).find((e) => e.orgId === 'multi-repo-org');

    const easyAnalysis = {
      ...makeBatch4RepoAnalysis({ fileCount: 15 }),
      owner: 'multi',
      repo: 'docs',
      metadata: { language: 'TypeScript', archived: false, pushed_at: '2026-12-10T00:00:00Z' },
      languages: { TypeScript: 4000, python: 1000 },
      setupGuides: [
        { category: 'install', command: 'npm install', confidence: 'Repository-confirmed' },
        { category: 'test', command: 'npm test', confidence: 'Repository-confirmed' },
      ],
    };

    // Unrelated repo has zero effect on the org
    const unrelatedUpdated = applyInspectedRepoAssessment(orgEntry, {
      inspectedRepos: [{ fullName: 'stranger/other', analysisData: easyAnalysis }],
      nowMs: FIXED_NOW_MS,
    });
    expect(unrelatedUpdated).toBe(orgEntry);

    // Secondary-only repo (`multi/docs` Easy) enriches languages & scope explanation but MUST NOT upgrade org to Easy
    const secondaryUpdated = applyInspectedRepoAssessment(orgEntry, {
      inspectedRepos: [{ fullName: 'multi/docs', role: 'secondary', analysisData: easyAnalysis }],
      nowMs: FIXED_NOW_MS,
    });
    expect(secondaryUpdated.difficulty).toBe(ORG_DIFFICULTY_LEVELS.MEDIUM);
    expect(secondaryUpdated.assessment.inspectedRepoScope.mode).toBe('secondary-only');
    expect(secondaryUpdated.assessment.inspectedRepoScope.primaryInspected).toBe(false);
    expect(secondaryUpdated.assessment.inspectedRepoScope.contributingRepos[0].fullName).toBe('multi/docs');
    expect(secondaryUpdated.languages).toContain('TypeScript');
    // Case-insensitive deduplication preserves Python once (no duplicate 'python')
    expect(secondaryUpdated.languages.filter((l) => l.toLowerCase() === 'python')).toHaveLength(1);
    expect(secondaryUpdated.assessment.explanation.challenges.some((c) => /multi\/core.*uninspected/i.test(c))).toBe(true);

    // Primary Easy + Secondary Hard (missing docs / large tree) -> prevents false Easy across multi-repo aggregation
    const primaryEasy = {
      ...makeBatch4RepoAnalysis({ fileCount: 18 }),
      owner: 'multi',
      repo: 'core',
      metadata: { language: 'Python', archived: false, pushed_at: '2026-12-10T00:00:00Z' },
      setupGuides: [{ category: 'install', command: 'pip install -e .', confidence: 'Repository-confirmed' }],
    };
    const secondaryHard = {
      owner: 'multi',
      repo: 'docs',
      metadata: { language: 'C++', archived: false },
      readmeText: '# Sparse',
      readmeError: { kind: 'not-found', status: 404 },
      treeEntries: Array.from({ length: 420 }, (_, i) => ({ path: `src/mod_${i}.cpp`, type: 'blob' })),
      treeTruncated: false,
    };
    const multiAgg = applyInspectedRepoAssessment(orgEntry, {
      inspectedRepos: [
        { fullName: 'multi/core', role: 'primary', analysisData: primaryEasy },
        { fullName: 'multi/docs', role: 'secondary', analysisData: secondaryHard },
      ],
      nowMs: FIXED_NOW_MS,
    });
    expect(multiAgg.difficulty).not.toBe(ORG_DIFFICULTY_LEVELS.EASY);
    expect(multiAgg.assessment.inspectedRepoScope.mode).toBe('multi-repo');
    expect(multiAgg.assessment.inspectedRepoScope.contributingRepos.map((r) => r.fullName)).toEqual([
      'multi/core',
      'multi/docs',
    ]);
  });

  it('3–4. updates language filter dynamically after secondary/primary inspection, preserves valid selected filter, and handles failed checks honestly', async () => {
    const dirs = makeCustomDirs();
    let failNext = true;
    const analyzeSpy = vi.fn(async (owner, repo) => {
      if (failNext) {
        return { ok: false, error: { code: 'UPSTREAM_ERROR', status: 502, message: 'GitHub temporary failure' } };
      }
      if (owner === 'multi' && repo === 'docs') {
        return {
          ok: true,
          data: {
            ...makeBatch4RepoAnalysis({ fileCount: 14 }),
            owner: 'multi',
            repo: 'docs',
            metadata: { language: 'Go', archived: false, pushed_at: '2026-12-10T00:00:00Z' },
            languages: { Go: 6000, python: 500 },
          },
        };
      }
      return {
        ok: true,
        data: {
          ...makeBatch4RepoAnalysis({ fileCount: 16 }),
          owner: 'sparse',
          repo: 'cli',
          metadata: { language: 'Rust', archived: false, pushed_at: '2026-12-10T00:00:00Z' },
          languages: { Rust: 8000 },
          setupGuides: [
            { category: 'install', command: 'cargo build', confidence: 'Repository-confirmed' },
            { category: 'test', command: 'cargo test', confidence: 'Repository-confirmed' },
          ],
        },
      };
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const shell = mountHubShell(host, parseHubRoute('/hub/programs/beginner'), {
      tabs: getHubRouteTabs(),
      eyebrow: 'Open Source Hub',
      badges: [],
    });

    mountHubBeginnerView(shell, {
      getDirectory: (id) => dirs[id] || { organizations: [] },
      getFreshnessMeta: () => ({ freshnessState: 'fresh', lastVerified: '2026-12-14' }),
      analyzeRepo: analyzeSpy,
      hubClient: createHubApiClient({ fetchImpl: vi.fn() }),
      nowFn: () => FIXED_NOW_MS,
    });

    // Initial language options (only Python from snapshot; no Go yet)
    const langSel = () => shell.root.querySelector('#beginner-filter-language');
    expect([...langSel().options].map((o) => o.value)).toEqual(['', 'Python']);

    // Select 'Python' BEFORE inspecting secondary repo -> must remain preserved after inspection!
    langSel().value = 'Python';
    langSel().dispatchEvent(new Event('change'));
    expect(shell.root.querySelector('#beginner-orgs-results').textContent).toContain('Multi Repo Org');

    // Open Multi Repo Org -> Failed inspection preserves honest Insufficient/Medium states without falsifying Verified
    shell.root.querySelector('[data-view-profile-id="gsoc-2026:multi-repo-org"]').click();
    shell.root.querySelector('[data-inspect-linked-repo="multi/docs"]').click();
    await vi.waitFor(() => {
      expect(shell.root.textContent).toContain('GitHub temporary failure');
    });
    expect(shell.root.textContent).not.toContain('Verified active');

    // Succeed inspecting secondary repo `multi/docs` (discovers 'Go')
    failNext = false;
    shell.root.querySelector('[data-inspect-linked-repo="multi/docs"]').click();
    await vi.waitFor(() => {
      expect(shell.root.textContent).toContain('Repository evidence scope');
      expect(shell.root.textContent).toContain('multi/docs');
    });
    // Capped below Easy because multi/core (primary) is uninspected, while per-repo archive status stays independent
    expect(shell.root.textContent).toContain('Medium (historical 2026 estimate)');
    expect(shell.root.textContent).toContain('Archive: Unknown');
    expect(shell.root.textContent).toContain('Verified active');
    expect(shell.root.textContent).toContain('Go');

    // Back to Organizations: 'Go' added without duplicate 'Python', and selected 'Python' filter is STILL active!
    shell.root.querySelector('#btn-beginner-profile-back').click();
    expect([...langSel().options].map((o) => o.value)).toEqual(['', 'Go', 'Python']);
    expect(langSel().value).toBe('Python');
    expect(shell.root.querySelector('#beginner-orgs-results').textContent).toContain('Easy: 0');

    // Selecting newly discovered 'Go' filters directly to Multi Repo Org (0 API calls)
    langSel().value = 'Go';
    langSel().dispatchEvent(new Event('change'));
    expect(shell.root.querySelector('#beginner-orgs-results').textContent).toContain('Multi Repo Org');
    expect(analyzeSpy).toHaveBeenCalledTimes(2);
  });

  it('5–6. invalidates dependent caches on Core reinspection, propagates archive state across issues/org/pins, and preserves zero N+1 requests', async () => {
    const dirs = makeCustomDirs();
    const coreCache = new Map();
    const v1Analysis = {
      owner: 'sparse',
      repo: 'cli',
      metadata: { language: 'JavaScript', archived: false },
      readmeText: '# Sparse\nNo install steps here.',
      treeEntries: Array.from({ length: 450 }, (_, i) => ({ path: `lib/f${i}.js`, type: 'blob' })),
      treeTruncated: false,
      setupGuides: [],
    };
    const v2ArchivedEasyAnalysis = {
      ...makeBatch4RepoAnalysis({ fileCount: 12 }),
      owner: 'sparse',
      repo: 'cli',
      metadata: { language: 'Python', archived: true, pushed_at: '2026-12-12T00:00:00Z' },
      languages: { Python: 5000 },
      setupGuides: [
        { category: 'install', command: 'pip install -e .', confidence: 'Repository-confirmed' },
        { category: 'test', command: 'pytest', confidence: 'Repository-confirmed' },
      ],
    };

    const fetchMock = vi.fn().mockResolvedValueOnce(
      makeJsonResponse({
        ok: true,
        source: 'github-rest-search',
        meta: { perPage: 25, totalCount: 1, generatedAt: '2026-12-15T11:59:00Z', cache: 'MISS' },
        items: [
          {
            id: 'sparse/cli#101',
            number: 101,
            title: 'Fix typo in docs/install.md',
            htmlUrl: 'https://github.com/sparse/cli/issues/101',
            state: 'OPEN',
            isUnassigned: true,
            commentsCount: 1,
            createdAt: '2026-12-01T00:00:00Z',
            updatedAt: '2026-12-12T00:00:00Z',
            labels: [{ name: 'good first issue' }, { name: 'documentation' }],
            descriptionEvidence: extractIssueBodyEvidence(
              'Expected behavior: fix typo in docs/install.md setup steps.'
            ),
            repository: { fullName: 'sparse/cli', primaryLanguage: 'Python', isArchived: null },
          },
        ],
      })
    );

    // Seed v1 Core cache before mount (0 network calls on load)
    coreCache.set('sparse/cli', v1Analysis);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const shell = mountHubShell(host, parseHubRoute('/hub/programs/beginner'), {
      tabs: getHubRouteTabs(),
      eyebrow: 'Open Source Hub',
      badges: [],
    });

    mountHubBeginnerView(shell, {
      getDirectory: (id) => dirs[id] || { organizations: [] },
      getFreshnessMeta: () => ({ freshnessState: 'fresh', lastVerified: '2026-12-14' }),
      getCachedRepoAnalysis: (owner, repo) => coreCache.get(`${owner}/${repo}`.toLowerCase()) || null,
      listCachedRepoAnalyses: () => [...coreCache.values()],
      hubClient: createHubApiClient({ fetchImpl: fetchMock, nowFn: () => FIXED_NOW_MS }),
      nowFn: () => FIXED_NOW_MS,
    });

    // Pin Sparse Rust Org under v1 (Hard due to 450 files + minimal docs)
    const sparseCard = shell.root.querySelector('[data-suitability-id="gsoc-2026:sparse-org"]');
    expect(sparseCard.textContent).toContain('Hard');
    sparseCard.querySelector('button[aria-pressed]')?.click();

    // Fetch Beginner Issues for sparse/cli -> #101 initially uses v1 (archived: false -> Verified active + Recommended)
    shell.root.querySelector('[data-beginner-tab="issues"]').click();
    shell.root.querySelector('#beginner-issue-repo').value = 'sparse/cli';
    shell.root.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(shell.root.textContent).toContain('#101 Fix typo in docs/install.md');
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const card101Before = shell.root.querySelector('[data-evaluated-issue-id="sparse/cli#101"]');
    expect(card101Before.textContent).toContain('Recommended');
    expect(card101Before.textContent).toContain('Verified active (not archived)');

    // Pin #101 while active & recommended
    card101Before.querySelector('button[aria-pressed]').click();

    // Now Core Analyzer reinspects `sparse/cli` with v2 (metadata.archived: true!)
    coreCache.set('sparse/cli', v2ArchivedEasyAnalysis);

    // Zero additional API calls: switch to Pinned -> both Pinned Issue & Pinned Org immediately reflect v2!
    shell.root.querySelector('[data-beginner-tab="pinned"]').click();
    expect(shell.root.textContent).toContain('Repo archived (Excluded)');
    expect(shell.root.textContent).toContain('Repology: Not Suitable');
    expect(shell.root.textContent).toContain('Hard');

    // Return to Beginner Issues -> #101 immediately shows Archived Repo (Excluded), NOT Recommended, still 1 API call total!
    shell.root.querySelector('[data-beginner-tab="issues"]').click();
    const card101After = shell.root.querySelector('[data-evaluated-issue-id="sparse/cli#101"]');
    expect(card101After.textContent).toContain('Archived Repo');
    expect(card101After.classList.contains('hub-beginner-card--excluded')).toBe(true);

    // Return to Orgs -> summary counts & language filter updated from v2 without breaking Multi Repo Org cache
    shell.root.querySelector('[data-beginner-tab="orgs"]').click();
    expect(shell.root.querySelector('#beginner-orgs-results').textContent).toContain('Multi Repo Org');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('Reliability Batch 9 — Live Verification Gaps, Reinspection, Cache Invalidation & UX Consistency', () => {
  const makeBaseIssue = (overrides = {}) => ({
    id: 'acme/app#700',
    number: 700,
    title: 'Fix typo in docs/install.md',
    htmlUrl: 'https://github.com/acme/app/issues/700',
    state: 'OPEN',
    isUnassigned: true,
    commentsCount: 1,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-10T00:00:00Z',
    labels: [{ name: 'good first issue' }, { name: 'documentation' }],
    descriptionEvidence: extractIssueBodyEvidence(
      'Expected behavior: fix typo in docs/install.md setup steps.'
    ),
    repository: { fullName: 'acme/app', primaryLanguage: 'Python', isArchived: null },
    ...overrides,
  });

  beforeEach(async () => {
    unmountHub();
    document.body.innerHTML = '';
    localStorage.clear();
    sessionStorage.clear();
    await ensureProgramDirectoriesLoaded();
  });

  afterEach(() => {
    unmountHub();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('handles Unknown -> Archived transition via mid-session reinspection (forceRefresh), updates pinned metadata across repo switches, and gives accurate Hard reason', async () => {
    const FIXED_NOW_MS = Date.parse('2026-12-15T00:00:00Z');
    const dirs = {
      'gsoc-2026': {
        program: 'GSoC',
        year: 2026,
        organizations: [
          {
            id: 'archive-test-org',
            name: 'Archive Test Org',
            summary: '',
            languages: [],
            representativeRepos: [{ fullName: 'acme/starter' }],
            sourceUrl: 'https://summerofcode.withgoogle.com/archive/2026/organizations/acme',
          },
        ],
      },
      'gsoc-2027': { program: 'GSoC', year: 2027, organizations: [] },
      'gssoc-2026': { program: 'GSSoC', year: 2026, organizations: [] },
      'gssoc-2027': { program: 'GSSoC', year: 2027, organizations: [] },
    };

    const analyzeSpy = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        data: {
          owner: 'acme',
          repo: 'starter',
          fetchedAt: FIXED_NOW_MS,
          metadata: {
            full_name: 'acme/starter',
            archived: false,
            disabled: false,
            default_branch: 'main',
            language: 'Python',
            stargazers_count: 150,
            open_issues_count: 4,
          },
          languages: { Python: 9000 },
          treeEntries: Array.from({ length: 12 }, (_, idx) => ({ path: `src/mod${idx}.py`, type: 'blob' })),
          readmeText: '# Acme Starter\n\n## Setup\nRun `pip install -e .` and `pytest`.\n',
          files: { contributing: null },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          owner: 'acme',
          repo: 'starter',
          fetchedAt: FIXED_NOW_MS + 60000,
          metadata: {
            full_name: 'acme/starter',
            archived: true,
            disabled: false,
            default_branch: 'main',
            language: 'Python',
            stargazers_count: 150,
            open_issues_count: 4,
          },
          languages: { Python: 9000 },
          treeEntries: Array.from({ length: 12 }, (_, idx) => ({ path: `src/mod${idx}.py`, type: 'blob' })),
          readmeText: '# Acme Starter\n\nArchived repository.\n',
          files: { contributing: null },
        },
      });

    const fetchMock = vi.fn(async (url) => {
      const u = String(url);
      if (u.includes('acme%2Fstarter') || u.includes('acme/starter')) {
        return new Response(
          JSON.stringify({
            ok: true,
            source: 'github-rest-search',
            meta: { totalCount: 1, totalCountKnown: true, incompleteResults: false, cache: 'MISS', generatedAt: '2026-12-15T00:00:00Z' },
            items: [
              makeBaseIssue({
                id: 'acme/starter#42',
                number: 42,
                title: 'Add beginner docs example',
                htmlUrl: 'https://github.com/acme/starter/issues/42',
                isUnassigned: true,
                commentsCount: 1,
                createdAt: '2026-12-01T00:00:00Z',
                updatedAt: '2026-12-10T00:00:00Z',
                labels: [{ name: 'good first issue' }],
                descriptionEvidence: extractIssueBodyEvidence('Short beginner docs task for getting started.'),
                repository: { fullName: 'acme/starter', primaryLanguage: 'Python', isArchived: null },
              }),
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          source: 'github-rest-search',
          meta: { totalCount: 1, totalCountKnown: true, incompleteResults: false, cache: 'MISS', generatedAt: '2026-12-15T00:00:00Z' },
          items: [
            makeBaseIssue({
              id: 'acme/other#99',
              number: 99,
              title: 'Unrelated repo issue',
              htmlUrl: 'https://github.com/acme/other/issues/99',
              isUnassigned: true,
              commentsCount: 0,
              createdAt: '2026-12-12T00:00:00Z',
              updatedAt: '2026-12-12T00:00:00Z',
              labels: [{ name: 'good first issue' }],
              descriptionEvidence: extractIssueBodyEvidence('Other repo task.'),
              repository: { fullName: 'acme/other', primaryLanguage: 'Python', isArchived: false },
            }),
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });

    const pinStore = createBeginnerPinStore({ storage: makeMemoryStorage() });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shell = mountHubShell(host, {
      route: parseHubRoute('/hub/programs/beginner'),
      title: 'Beginner Discovery',
      eyebrow: 'Open Source Hub',
      badges: [],
    });

    mountHubBeginnerView(shell, {
      pinStore,
      getDirectory: (id) => dirs[id] || { organizations: [] },
      getFreshnessMeta: () => ({ freshnessState: 'fresh', lastVerified: '2026-12-14' }),
      analyzeRepo: analyzeSpy,
      hubClient: createHubApiClient({ fetchImpl: fetchMock, nowFn: () => FIXED_NOW_MS }),
      nowFn: () => FIXED_NOW_MS,
    });

    // 1. Pin org while still uninspected (Insufficient Information)
    const orgCard = shell.root.querySelector('[data-suitability-id="gsoc-2026:archive-test-org"]');
    expect(orgCard.textContent).toContain('Insufficient Information');
    orgCard.querySelector('button[aria-pressed]').click();

    // 2. Search Issues for acme/starter -> initially Unknown archive status -> pin #42
    shell.root.querySelector('[data-beginner-tab="issues"]').click();
    shell.root.querySelector('#beginner-issue-repo').value = 'acme/starter';
    shell.root.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(shell.root.textContent).toContain('#42 Add beginner docs example');
    });
    const issueCard = shell.root.querySelector('[data-evaluated-issue-id="acme/starter#42"]');
    expect(issueCard.textContent).toContain('Repo archive: Unknown');
    issueCard.querySelector('button[aria-pressed]').click();

    // Switch issue search to acme/other so rawIssueResults no longer holds acme/starter
    shell.root.querySelector('#beginner-issue-repo').value = 'acme/other';
    shell.root.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(shell.root.textContent).toContain('#99 Unrelated repo issue');
    });

    // 3. Open org profile -> initial inspection (active) -> mid-session Re-check (archived + forceRefresh: true!)
    shell.root.querySelector('[data-beginner-tab="orgs"]').click();
    shell.root.querySelector('[data-view-profile-id="gsoc-2026:archive-test-org"]').click();
    shell.root.querySelector('#btn-profile-inspect-docs').click();
    await vi.waitFor(() => {
      expect(analyzeSpy).toHaveBeenCalledTimes(1);
    });
    expect(analyzeSpy.mock.calls[0][3].forceRefresh).toBeUndefined();
    expect(shell.root.textContent).not.toContain('Repo archived on GitHub');

    // Click Re-check Repository Docs -> passes forceRefresh: true and transitions to Archived!
    shell.root.querySelector('#btn-profile-inspect-docs').click();
    await vi.waitFor(() => {
      expect(analyzeSpy).toHaveBeenCalledTimes(2);
    });
    expect(analyzeSpy.mock.calls[1][3].forceRefresh).toBe(true);
    expect(shell.root.textContent).toContain('Repo archived on GitHub');
    expect(shell.root.textContent).toContain('all inspected linked repositories being archived on GitHub');
    expect(shell.root.textContent).not.toContain('systems-level stack or specialized domain prerequisites');

    // Clicking "Organizations & Repos" tab from profile cleanly returns to org list
    shell.root.querySelector('[data-beginner-tab="orgs"]').click();
    expect(shell.root.querySelector('[data-suitability-id="gsoc-2026:archive-test-org"]').textContent).toContain('Repo archived');

    // 4. Switch to Pinned -> both Pinned org & Pinned issue acme/starter#42 reflect Archived!
    shell.root.querySelector('[data-beginner-tab="pinned"]').click();
    expect(shell.root.textContent).toContain('Repo archived (Excluded)');
    expect(shell.root.textContent).toContain('Archived repo on latest check');
    expect(shell.root.textContent).toContain('Repology: Not Suitable');
    expect(shell.root.textContent).toContain('Repo archived');
    expect(shell.root.textContent).toContain('6/10 · Hard');

    const storedPins = pinStore.list().items;
    const savedIssue = storedPins.find((p) => p.id === 'acme/starter#42');
    const savedOrg = storedPins.find((p) => p.id === 'gsoc-2026:archive-test-org');
    expect(savedIssue.repoArchiveStatus).toBe('archived');
    expect(savedIssue.beginnerSuitability).toBe(BEGINNER_SUITABILITY.NOT_SUITABLE);
    expect(savedOrg.difficulty).toBe('Hard');
  });

  it('invalidates cached assessments cleanly when external Core cache mutates with shallow clones or clears, ignoring summary stubs', () => {
    const FIXED_NOW_MS = Date.parse('2026-12-15T00:00:00Z');
    const dirs = {
      'gsoc-2026': {
        program: 'GSoC',
        year: 2026,
        organizations: [
          {
            id: 'cache-lifecycle-org',
            name: 'Cache Lifecycle Org',
            summary: '',
            languages: [],
            representativeRepos: [{ fullName: 'cacheorg/lib' }],
            sourceUrl: 'https://summerofcode.withgoogle.com/archive/2026/organizations/cacheorg',
          },
        ],
      },
      'gsoc-2027': { program: 'GSoC', year: 2027, organizations: [] },
      'gssoc-2026': { program: 'GSSoC', year: 2026, organizations: [] },
      'gssoc-2027': { program: 'GSSoC', year: 2027, organizations: [] },
    };

    const backingStore = new Map();
    backingStore.set('cacheorg/lib', {
      ...makeBatch4RepoAnalysis({ fileCount: 16 }),
      owner: 'cacheorg',
      repo: 'lib',
      fetchedAt: FIXED_NOW_MS,
      metadata: {
        full_name: 'cacheorg/lib',
        archived: false,
        disabled: false,
        default_branch: 'main',
        language: 'Python',
        stargazers_count: 100,
        open_issues_count: 8,
        pushed_at: '2026-12-05T00:00:00Z',
      },
      languages: { Python: 8000 },
      setupGuides: [
        { category: 'install', command: 'pip install -e .', confidence: 'Repository-confirmed' },
        { category: 'test', command: 'pytest', confidence: 'Repository-confirmed' },
      ],
    });

    // Mirror production repository-service.js: getCachedAnalysis clones shallowly and listCachedAnalyses returns summary stubs
    const getCachedRepoAnalysis = (owner, repo) => {
      const entry = backingStore.get(`${owner}/${repo}`.toLowerCase());
      return entry ? { ...entry, isCacheHit: true } : null;
    };
    const listCachedRepoAnalyses = () =>
      [...backingStore.values()].map((entry) => ({
        owner: entry.owner,
        repo: entry.repo,
        fullName: `${entry.owner}/${entry.repo}`,
        fetchedAt: entry.fetchedAt,
        isPartial: false,
        isIncompleteTree: false,
      }));

    const host = document.createElement('div');
    document.body.appendChild(host);
    const shell = mountHubShell(host, {
      route: parseHubRoute('/hub/programs/beginner'),
      title: 'Beginner Discovery',
      eyebrow: 'Open Source Hub',
      badges: [],
    });

    mountHubBeginnerView(shell, {
      getDirectory: (id) => dirs[id] || { organizations: [] },
      getFreshnessMeta: () => ({ freshnessState: 'fresh', lastVerified: '2026-12-14' }),
      getCachedRepoAnalysis,
      listCachedRepoAnalyses,
      hubClient: createHubApiClient({ fetchImpl: vi.fn(), nowFn: () => FIXED_NOW_MS }),
      nowFn: () => FIXED_NOW_MS,
    });

    // Summary stubs do NOT clobber full snapshot -> org is Easy / Beginner Friendly docs
    expect(shell.root.querySelector('#beginner-orgs-results').textContent).toContain('Easy: 1');
    expect(shell.root.querySelector('[data-suitability-id="gsoc-2026:cache-lifecycle-org"]').textContent).toContain(
      'Beginner Friendly docs'
    );

    // Mutate evidence -> missing docs & archived repo -> re-render busts cache immediately
    backingStore.set('cacheorg/lib', {
      owner: 'cacheorg',
      repo: 'lib',
      fetchedAt: FIXED_NOW_MS + 1000,
      metadata: {
        full_name: 'cacheorg/lib',
        archived: true,
        disabled: false,
        default_branch: 'main',
        language: 'Python',
      },
      languages: { Python: 8000 },
      treeEntries: [{ path: 'src/core.py', type: 'blob' }],
      readmeText: '',
      files: { contributing: null },
    });
    shell.root.querySelector('[data-beginner-tab="issues"]').click();
    shell.root.querySelector('[data-beginner-tab="orgs"]').click();
    const updatedCard = shell.root.querySelector('[data-suitability-id="gsoc-2026:cache-lifecycle-org"]');
    expect(updatedCard.textContent).toContain('Hard');
    expect(updatedCard.textContent).toContain('Repo archived');

    // Clear external cache completely -> stale cached assessment must be invalidated back to pre-inspection state!
    backingStore.clear();
    shell.root.querySelector('[data-beginner-tab="issues"]').click();
    shell.root.querySelector('[data-beginner-tab="orgs"]').click();
    const clearedCard = shell.root.querySelector('[data-suitability-id="gsoc-2026:cache-lifecycle-org"]');
    expect(clearedCard.textContent).toContain('Insufficient Information');
    expect(clearedCard.textContent).not.toContain('Repo archived');
    expect(shell.root.querySelector('#beginner-orgs-results').textContent).toContain('Insufficient info: 1');
  });

  it('supports keyboard tab navigation, partial live API notices, dynamic filtered issue counts, and direct ?tab=pinned boot', async () => {
    const FIXED_NOW_MS = Date.parse('2026-12-15T00:00:00Z');
    const pinStore = createBeginnerPinStore({ storage: makeMemoryStorage() });
    pinStore.toggle({
      kind: 'org',
      id: 'gsoc-2026:django',
      title: 'Django Software Foundation',
      programLabel: 'GSoC 2026',
      repoFullName: 'django/django',
      difficulty: 'Medium',
      url: 'https://github.com/django/django',
      note: 'Initial note',
    });

    const partialFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          source: 'github-rest-search',
          meta: {
            perPage: 25,
            totalCount: null,
            totalCountKnown: false,
            incompleteResults: true,
            malformedItemCount: 1,
            partialResponse: true,
            cache: 'MISS',
            degraded: true,
            generatedAt: '2026-12-15T00:00:00Z',
          },
          items: [
            makeBaseIssue({
              id: 'django/django#777',
              number: 777,
              title: 'Clarify quickstart install step',
              htmlUrl: 'https://github.com/django/django/issues/777',
              isUnassigned: true,
              commentsCount: 0,
              createdAt: '2026-12-12T00:00:00Z',
              updatedAt: '2026-12-13T00:00:00Z',
              labels: [{ name: 'good first issue' }],
              descriptionEvidence: extractIssueBodyEvidence('Fix typo in docs/intro/install.txt.'),
              repository: { fullName: 'django/django', primaryLanguage: 'Python', isArchived: null },
            }),
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const host = document.createElement('div');
    document.body.appendChild(host);
    const shell = mountHubShell(host, {
      route: parseHubRoute('/hub/programs/beginner'),
      title: 'Beginner Discovery',
      eyebrow: 'Open Source Hub',
      badges: [],
    });

    mountHubBeginnerView(shell, {
      pinStore,
      search: '?tab=pinned',
      hubClient: createHubApiClient({ fetchImpl: partialFetch, nowFn: () => FIXED_NOW_MS }),
      nowFn: () => FIXED_NOW_MS,
    });

    // Direct ?tab=pinned boot loads snapshots and shows live org details
    const pinnedTab = shell.root.querySelector('[data-beginner-tab="pinned"]');
    expect(pinnedTab.getAttribute('aria-selected')).toBe('true');
    expect(shell.root.querySelector('#beginner-tabpanel').getAttribute('role')).toBe('tabpanel');
    expect(shell.root.textContent).toContain('Django Software Foundation');

    // Keyboard navigation: ArrowLeft -> Beginner Issues tab with preserved focus
    pinnedTab.focus();
    pinnedTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    const issuesTab = shell.root.querySelector('[data-beginner-tab="issues"]');
    expect(issuesTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(issuesTab);

    // Home -> Organizations tab, ArrowRight -> Beginner Issues
    issuesTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(shell.root.querySelector('[data-beginner-tab="orgs"]').getAttribute('aria-selected')).toBe('true');
    shell.root.querySelector('[data-beginner-tab="orgs"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(shell.root.querySelector('[data-beginner-tab="issues"]').getAttribute('aria-selected')).toBe('true');

    // Submit issue search returning partial API response (incompleteResults + malformed item + missing total_count)
    shell.root.querySelector('#beginner-issue-repo').value = 'django/django';
    shell.root.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(shell.root.textContent).toContain('#777 Clarify quickstart install step');
    });

    const results = shell.root.querySelector('#beginner-issues-results');
    expect(results.textContent).toContain('Partial API response');
    expect(results.textContent).toContain('Partial response notice:');
    expect(results.textContent).toContain('1 of 1 issues shown');
    expect(results.textContent).toContain('Official GFI: 1');

    // Filter down to hard (matches 0) -> summary counts must dynamically update to 0 and offer Reset local filters button
    const diffSel = shell.root.querySelector('#beginner-issue-difficulty');
    diffSel.value = 'hard';
    diffSel.dispatchEvent(new Event('change'));
    expect(results.textContent).toContain('0 of 1 issues shown');
    expect(results.textContent).toContain('Official GFI: 0');
    expect(results.textContent).toContain('No issues match these local filters');

    const resetLocalBtn = Array.from(results.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Reset local filters')
    );
    expect(resetLocalBtn).toBeTruthy();
    resetLocalBtn.click();
    expect(shell.root.querySelector('#beginner-issues-results').textContent).toContain('1 of 1 issues shown');
    expect(partialFetch).toHaveBeenCalledTimes(1);
  });
});
