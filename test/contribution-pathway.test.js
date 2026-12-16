// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BEGINNER_SUITABILITY,
  applyInspectedRepoAssessment,
  createBeginnerPinStore,
  evaluateBeginnerIssue,
  evaluateProgramOrgSuitability,
  extractIssueBodyEvidence,
} from '../src/hub/beginner-discovery.js';
import {
  BEFORE_START_STATUS,
  CONTRIBUTION_CHECKLIST_STAGES,
  CONTRIBUTION_READINESS,
  PATHWAY_BACKUP_KEY,
  PATHWAY_SCHEMA_VERSION,
  PATHWAY_STORAGE_KEY,
  buildGuidedContributionPathway,
  computePathwayIssueFingerprint,
  createContributionPathwayStore,
} from '../src/hub/contribution-pathway.js';
import { mountHubBeginnerView } from '../src/hub/hub-beginner-view.js';
import { mountHubShell } from '../src/hub/hub-shell.js';
import { parseHubRoute, unmountHub } from '../src/hub/hub-router.js';
import { createHubApiClient } from '../src/hub/hub-api.js';
import {
  ensureProgramDirectoriesLoaded,
} from '../src/hub/programs-directories.js';
import {
  SKILL_MATCH_STATUS,
  SKILL_PROFILE_STORAGE_KEY,
  createEmptySkillProfile,
  createStudentSkillProfileStore,
  normalizeSkillProfile,
} from '../src/hub/skill-matching.js';

const NOW_MS = Date.parse('2026-12-15T12:00:00Z');

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
  };
}

function makeRichRepoAnalysis(overrides = {}) {
  return {
    owner: 'pyorg',
    repo: 'starter',
    fetchedAt: NOW_MS,
    metadata: {
      full_name: 'pyorg/starter',
      archived: false,
      disabled: false,
      default_branch: 'main',
      language: 'Python',
      stargazers_count: 250,
      open_issues_count: 10,
      pushed_at: '2026-12-10T00:00:00Z',
      ...(overrides.metadata || {}),
    },
    languages: overrides.languages || { Python: 12000 },
    treeEntries: overrides.treeEntries || [
      { path: 'README.md', type: 'blob' },
      { path: 'CONTRIBUTING.md', type: 'blob' },
      { path: 'tests/test_app.py', type: 'blob' },
      { path: '.github/workflows/ci.yml', type: 'blob' },
      { path: 'pyproject.toml', type: 'blob' },
      { path: 'src/app.py', type: 'blob' },
    ],
    readmeText:
      overrides.readmeText ??
      '# Starter App\n\nWelcome to Starter App, an extensible toolkit written in Python for building clean configuration pipelines and beginner-friendly developer utilities.\n\n## Getting Started\nClone the repository and review CONTRIBUTING.md before making changes.\n\n## Local Setup\nCreate a virtual environment and run `pip install -e .` to install project dependencies.\n\n## Testing\nRun `pytest` to execute the unit and regression test suite.\n\n## Contributing\nSee CONTRIBUTING.md for workflow details.\n',
    files:
      overrides.files ?? {
        contributing: {
          name: 'CONTRIBUTING.md',
          content: '# Contributing\nRun `pip install -e .` and `pytest`. Good first issues welcome.\n',
        },
      },
    setupGuides: overrides.setupGuides || [
      { category: 'install', title: 'Install package', command: 'pip install -e .', confidence: 'Repository-confirmed' },
      { category: 'test', title: 'Run unit tests', command: 'pytest', confidence: 'Repository-confirmed' },
    ],
    depData: overrides.depData || {
      hasManifest: true,
      ecosystem: 'python',
      manifestType: 'pyproject.toml',
      prodCount: 1,
      allDependencies: [],
    },
    envData: overrides.envData || { entries: [], totalCount: 0, secretCount: 0 },
  };
}

function makeActionableIssue(overrides = {}) {
  const repoFullName = overrides.repoFullName || 'pyorg/starter';
  const body =
    overrides.body !== undefined
      ? overrides.body
      : 'Expected behavior: add a Python pytest regression unit test for `src/app.py` loader edge cases and verify CI passes.';
  return {
    id: overrides.id || `${repoFullName}#11`,
    number: overrides.number ?? 11,
    title: overrides.title || 'Add pytest unit test in src/app.py',
    htmlUrl: overrides.htmlUrl || `https://github.com/${repoFullName}/issues/11`,
    state: overrides.state || 'OPEN',
    stateReason: overrides.stateReason || null,
    isUnassigned: overrides.isUnassigned ?? true,
    isDraft: overrides.isDraft ?? false,
    isLocked: overrides.isLocked ?? false,
    commentsCount: overrides.commentsCount ?? 1,
    createdAt: overrides.createdAt || '2026-12-01T00:00:00Z',
    updatedAt: overrides.updatedAt || '2026-12-14T00:00:00Z',
    labels: overrides.labels || [{ name: 'good first issue' }],
    descriptionEvidence:
      overrides.descriptionEvidence !== undefined ? overrides.descriptionEvidence : extractIssueBodyEvidence(body),
    repository: {
      fullName: repoFullName,
      primaryLanguage: overrides.primaryLanguage || 'Python',
      isArchived: overrides.isArchived ?? false,
      ...(overrides.repository || {}),
    },
  };
}

function makeStudentProfile(overrides = {}) {
  const { profile } = normalizeSkillProfile({
    ...createEmptySkillProfile(),
    experienceLevel: overrides.experienceLevel || 'intermediate',
    languages: {
      known: ['Python'],
      familiar: [],
      learning: [],
      ...(overrides.languages || {}),
    },
    frameworks: {
      known: ['Git'],
      familiar: [],
      learning: [],
      ...(overrides.frameworks || {}),
    },
    interests: {
      known: ['Backend', 'Testing'],
      familiar: [],
      learning: [],
      ...(overrides.interests || {}),
    },
  });
  return profile;
}

describe('Product Enhancement Phase 2 — Readiness Logic', () => {
  it('1. marks a fully verified actionable issue with verified setup and compatible skills as Ready to Start', () => {
    const analysis = makeRichRepoAnalysis();
    const issueEval = evaluateBeginnerIssue(makeActionableIssue(), null, { repoAnalysis: analysis, nowMs: NOW_MS });
    const profile = makeStudentProfile();

    const pathway = buildGuidedContributionPathway({
      issueEval,
      repoAnalysis: analysis,
      skillProfile: profile,
      rawIssueBody: 'Expected behavior: add a Python pytest regression unit test for `src/app.py` loader.',
    });

    expect(pathway.readiness.status).toBe(CONTRIBUTION_READINESS.READY);
    expect(pathway.environmentPrep.hasVerifiedSetup).toBe(true);
    expect(pathway.environmentPrep.setupItems.some((s) => s.command === 'pip install -e .' && s.provenance === 'verified')).toBe(true);
    expect(pathway.beforeYouStart.every((i) => i.verifiedStatus === BEFORE_START_STATUS.VERIFIED)).toBe(true);
    expect(pathway.understandCodebase.referencedFiles).toContain('src/app.py');
    expect(pathway.understandCodebase.discoveredNote).toContain('not identified as the issue fix location');
    expect(pathway.understandIssue.terminologyNotes.some((n) => n.term === 'Unit / Regression Test')).toBe(true);
    expect(pathway.checklist).toHaveLength(10);
  });

  it('2. prevents Ready to Start and shows exact notice when setup documentation is missing', () => {
    const noSetupAnalysis = makeRichRepoAnalysis({
      readmeText: '# Minimal Repo\nNo commands listed.',
      setupGuides: [],
      files: {},
      treeEntries: [{ path: 'README.md', type: 'blob' }, { path: 'src/app.py', type: 'blob' }],
      depData: { hasManifest: false, allDependencies: [] },
    });
    const issueEval = evaluateBeginnerIssue(makeActionableIssue(), null, { repoAnalysis: noSetupAnalysis, nowMs: NOW_MS });
    const profile = makeStudentProfile();

    const pathway = buildGuidedContributionPathway({
      issueEval,
      repoAnalysis: noSetupAnalysis,
      skillProfile: profile,
    });

    expect(pathway.environmentPrep.hasVerifiedSetup).toBe(false);
    expect(pathway.environmentPrep.missingSetupNotice).toBe('Setup instructions could not be verified.');
    expect(pathway.readiness.status).toBe(CONTRIBUTION_READINESS.PREPARATION_NEEDED);
    expect(pathway.readiness.status).not.toBe(CONTRIBUTION_READINESS.READY);
  });

  it('3. marks Preparation Needed when student prerequisites or profile are missing', () => {
    const analysis = makeRichRepoAnalysis();
    const issueEval = evaluateBeginnerIssue(makeActionableIssue(), null, { repoAnalysis: analysis, nowMs: NOW_MS });

    // No profile configured
    const noProfilePathway = buildGuidedContributionPathway({
      issueEval,
      repoAnalysis: analysis,
      skillProfile: null,
    });
    expect(noProfilePathway.readiness.status).toBe(CONTRIBUTION_READINESS.PREPARATION_NEEDED);
    expect(noProfilePathway.beforeYouStart.find((i) => i.id === 'git-workflow').verifiedStatus).toBe(BEFORE_START_STATUS.NEEDS_ATTENTION);

    // Profile missing Python and Git
    const mismatchProfile = makeStudentProfile({
      languages: { known: ['JavaScript'], familiar: [], learning: ['Python'] },
      frameworks: { known: [], familiar: [], learning: ['Git'] },
    });
    const gapPathway = buildGuidedContributionPathway({
      issueEval,
      repoAnalysis: analysis,
      skillProfile: mismatchProfile,
    });
    expect(gapPathway.readiness.status).toBe(CONTRIBUTION_READINESS.PREPARATION_NEEDED);
    expect(gapPathway.readiness.outstandingItems.some((o) => /Python|Git/i.test(o))).toBe(true);
  });

  it('4. marks Insufficient Information when issue requirements are unknown/unavailable', () => {
    const analysis = makeRichRepoAnalysis();
    const unknownIssue = evaluateBeginnerIssue(
      makeActionableIssue({ descriptionEvidence: extractIssueBodyEvidence('') }),
      null,
      { repoAnalysis: analysis, nowMs: NOW_MS }
    );
    const pathway = buildGuidedContributionPathway({
      issueEval: unknownIssue,
      repoAnalysis: analysis,
      skillProfile: makeStudentProfile(),
    });

    expect(pathway.readiness.status).toBe(CONTRIBUTION_READINESS.INSUFFICIENT_INFO);
    expect(pathway.beforeYouStart.find((i) => i.id === 'issue-prerequisites').verifiedStatus).toBe(BEFORE_START_STATUS.UNKNOWN);
    expect(pathway.beforeYouStart.find((i) => i.id === 'knowledge-gaps').verifiedStatus).toBe(BEFORE_START_STATUS.UNKNOWN);
  });

  it('5. marks Preparation Needed for a Hard issue paired with a Beginner profile even when languages match', () => {
    const analysis = makeRichRepoAnalysis();
    const hardRaw = makeActionableIssue({
      title: 'Refactor distributed scheduler concurrency state machine across 6 modules',
      labels: [{ name: 'architecture' }],
      body: 'Complex multi-file refactor updating src/a.py, src/b.py, src/c.py, src/d.py with race-condition handling, migrations, backward compatibility, and security tests.',
    });
    const hardEval = evaluateBeginnerIssue(hardRaw, null, { repoAnalysis: analysis, nowMs: NOW_MS });
    expect(hardEval.difficulty).toBe('Hard');

    const beginnerProfile = makeStudentProfile({ experienceLevel: 'beginner' });
    const pathway = buildGuidedContributionPathway({
      issueEval: hardEval,
      repoAnalysis: analysis,
      skillProfile: beginnerProfile,
    });

    expect(pathway.readiness.status).toBe(CONTRIBUTION_READINESS.PREPARATION_NEEDED);
    expect(pathway.beforeYouStart.find((i) => i.id === 'issue-prerequisites').verifiedStatus).toBe(BEFORE_START_STATUS.NEEDS_ATTENTION);
    expect(pathway.readiness.evidence.some((e) => /Hard.*Beginner/i.test(e))).toBe(true);
  });

  it('6. never lets Strong skill match override insufficient setup evidence', () => {
    const issueEval = evaluateBeginnerIssue(makeActionableIssue(), null, { nowMs: NOW_MS });
    const profile = makeStudentProfile();

    // No repoAnalysis inspected yet -> Strong match possible on Python task, yet Readiness MUST remain Insufficient Information
    const pathway = buildGuidedContributionPathway({
      issueEval,
      repoAnalysis: null,
      skillProfile: profile,
    });

    expect(pathway.understandIssue.skillCompatibility.classification).toBe(SKILL_MATCH_STATUS.STRONG);
    expect(pathway.readiness.status).toBe(CONTRIBUTION_READINESS.INSUFFICIENT_INFO);
    expect(pathway.environmentPrep.missingSetupNotice).toBe('Setup instructions could not be verified.');
    expect(pathway.readiness.verificationLimits.some((v) => /Strong skill match/i.test(v))).toBe(true);
  });

  it('7. always marks non-actionable issues Not Actionable even with Strong match and completed personal checklist', () => {
    const analysis = makeRichRepoAnalysis();
    const assignedRaw = makeActionableIssue({ isUnassigned: false, state: 'OPEN' });
    const assignedEval = evaluateBeginnerIssue(assignedRaw, null, { repoAnalysis: analysis, nowMs: NOW_MS });

    const allCompletedProgress = {
      issueId: assignedEval.id,
      completedSteps: CONTRIBUTION_CHECKLIST_STAGES.map((s) => s.id),
      completedBeforeStart: ['lang-check', 'framework-check', 'git-workflow', 'issue-prerequisites', 'docs-availability', 'setup-readiness', 'testing-readiness', 'knowledge-gaps'],
      issueFingerprint: computePathwayIssueFingerprint(assignedEval, null, analysis),
    };

    const pathway = buildGuidedContributionPathway({
      issueEval: assignedEval,
      repoAnalysis: analysis,
      skillProfile: makeStudentProfile(),
      issueProgress: allCompletedProgress,
    });

    expect(pathway.readiness.status).toBe(CONTRIBUTION_READINESS.NOT_ACTIONABLE);
    expect(pathway.beforeYouStart.find((i) => i.id === 'issue-prerequisites').verifiedStatus).toBe(BEFORE_START_STATUS.NEEDS_ATTENTION);
    expect(pathway.completedStepsCount).toBe(10);
  });

  it('8. always marks archived repositories Not Actionable', () => {
    const archivedAnalysis = makeRichRepoAnalysis({
      metadata: { full_name: 'pyorg/starter', archived: true },
    });
    const issueEval = evaluateBeginnerIssue(
      makeActionableIssue({ isArchived: true }),
      null,
      { repoAnalysis: archivedAnalysis, nowMs: NOW_MS }
    );
    const pathway = buildGuidedContributionPathway({
      issueEval,
      repoAnalysis: archivedAnalysis,
      skillProfile: makeStudentProfile(),
    });

    expect(pathway.readiness.status).toBe(CONTRIBUTION_READINESS.NOT_ACTIONABLE);
    expect(pathway.readiness.evidence.some((e) => /archived/i.test(e))).toBe(true);
  });

  it('9. blocks Ready to Start on stale issues with maintainer confirmation guidance', () => {
    const analysis = makeRichRepoAnalysis();
    const staleRaw = makeActionableIssue({
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-03-01T00:00:00Z',
    });
    const staleEval = evaluateBeginnerIssue(staleRaw, null, { repoAnalysis: analysis, nowMs: NOW_MS });
    const pathway = buildGuidedContributionPathway({
      issueEval: staleEval,
      repoAnalysis: analysis,
      skillProfile: makeStudentProfile(),
    });

    expect(pathway.readiness.status).toBe(CONTRIBUTION_READINESS.PREPARATION_NEEDED);
    expect(pathway.readiness.outstandingItems.some((o) => /still needed|maintainer/i.test(o))).toBe(true);
  });

  it('10. classifies verified duplicate issues Not Actionable and likely/related issues Preparation Needed', () => {
    const analysis = makeRichRepoAnalysis();
    const dupRaw = makeActionableIssue({
      labels: [{ name: 'good first issue' }, { name: 'duplicate' }],
      body: 'Duplicate of #99. Please follow up there.',
    });
    const dupEval = evaluateBeginnerIssue(dupRaw, null, { repoAnalysis: analysis, nowMs: NOW_MS });
    const dupPathway = buildGuidedContributionPathway({
      issueEval: dupEval,
      repoAnalysis: analysis,
      skillProfile: makeStudentProfile(),
    });
    expect(dupPathway.readiness.status).toBe(CONTRIBUTION_READINESS.NOT_ACTIONABLE);

    const relatedRaw = makeActionableIssue({
      body: 'Expected behavior: add pytest unit test for src/app.py loader. Related to #45 for parser validation.',
    });
    const relatedEval = evaluateBeginnerIssue(relatedRaw, null, { repoAnalysis: analysis, nowMs: NOW_MS });
    const relPathway = buildGuidedContributionPathway({
      issueEval: relatedEval,
      repoAnalysis: analysis,
      skillProfile: makeStudentProfile(),
    });
    expect(relPathway.readiness.status).toBe(CONTRIBUTION_READINESS.PREPARATION_NEEDED);
    expect(relPathway.readiness.outstandingItems.some((o) => /#45/i.test(o))).toBe(true);
  });

  it('11. keeps historical organization status explicitly labeled as historical (not current participation)', () => {
    const analysis = makeRichRepoAnalysis();
    const orgEntry = evaluateProgramOrgSuitability(
      {
        id: 'py-hist',
        name: 'Py Hist Org',
        summary: 'Historical GSoC org',
        languages: ['Python'],
        representativeRepos: [{ fullName: 'pyorg/starter', language: 'Python' }],
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/py-hist',
      },
      { programKey: 'gsoc', year: 2026, currentYear: 2027 }
    );
    const inspectedOrg = applyInspectedRepoAssessment(orgEntry, { analysisData: analysis, nowMs: NOW_MS });
    const issueEval = evaluateBeginnerIssue(makeActionableIssue(), null, { repoAnalysis: analysis, nowMs: NOW_MS });

    const pathway = buildGuidedContributionPathway({
      issueEval,
      orgEntry: inspectedOrg,
      repoAnalysis: analysis,
      skillProfile: makeStudentProfile(),
    });

    expect(pathway.understandIssue.seasonStatus.isHistorical).toBe(true);
    expect(pathway.understandIssue.seasonStatus.statusLabel).toMatch(/historical/i);
    expect(pathway.readiness.verificationLimits.some((v) => /historical/i.test(v))).toBe(true);
  });

  it('12. preserves strict GSoC vs GSSoC program isolation inside Pathway context', () => {
    const analysis = makeRichRepoAnalysis();
    const gssocOrg = evaluateProgramOrgSuitability(
      {
        id: 'gssoc-org',
        name: 'GirlScript Python Hub',
        summary: 'GSSoC project',
        languages: ['Python'],
        sourceUrl: 'https://gssoc.girlscript.tech/',
        representativeRepos: [{ fullName: 'pyorg/starter', language: 'Python' }],
      },
      { programKey: 'gssoc', year: 2026, currentYear: 2027 }
    );
    const issueEval = evaluateBeginnerIssue(
      makeActionableIssue({ programLabel: 'GSSoC 2026' }),
      null,
      { repoAnalysis: analysis, nowMs: NOW_MS }
    );

    const pathway = buildGuidedContributionPathway({
      issueEval,
      orgEntry: gssocOrg,
      repoAnalysis: analysis,
      skillProfile: makeStudentProfile(),
    });

    expect(pathway.understandIssue.programLabel).toContain('GSSoC');
    expect(pathway.understandIssue.seasonStatus.program).toBe('gssoc');
    expect(pathway.understandIssue.seasonStatus.detail).not.toMatch(/\bGSoC\b/);
  });
});

describe('Product Enhancement Phase 2 — Checklist Persistence', () => {
  it('13. creates, saves, reloads, undoes, clears, and restores checklist progress cleanly separate from Skill Profile', () => {
    const mem = makeMemoryStorage();
    const skillStore = createStudentSkillProfileStore({ storage: mem, nowFn: () => NOW_MS });
    skillStore.save(makeStudentProfile());

    const storeA = createContributionPathwayStore({ storage: mem, nowFn: () => NOW_MS });
    const s1 = storeA.toggleStep('pyorg/starter#11', 'understand-issue', { issueFingerprint: 'fp1' });
    expect(s1.ok).toBe(true);
    const s2 = storeA.toggleStep('pyorg/starter#11', 'run-tests', { issueFingerprint: 'fp1' });
    expect(s2.progress.completedSteps).toEqual(['understand-issue', 'run-tests']);

    // Undo one step
    const undone = storeA.toggleStep('pyorg/starter#11', 'run-tests', { completed: false });
    expect(undone.progress.completedSteps).toEqual(['understand-issue']);

    // Simulate reload with a fresh store instance
    const storeB = createContributionPathwayStore({ storage: mem, nowFn: () => NOW_MS + 1000 });
    const reloaded = storeB.getIssueProgress('PYORG/starter#11');
    expect(reloaded.ok).toBe(true);
    expect(reloaded.progress.completedSteps).toEqual(['understand-issue']);

    // Clear and restore checklist without disturbing Student Skill Profile
    expect(storeB.clearIssue('pyorg/starter#11').ok).toBe(true);
    expect(storeB.getIssueProgress('pyorg/starter#11').progress).toBeNull();
    expect(skillStore.load().profile.languages.known).toContain('Python');

    const restored = storeB.restoreIssue('pyorg/starter#11');
    expect(restored.ok).toBe(true);
    expect(restored.progress.completedSteps).toEqual(['understand-issue']);
    expect(mem.getItem(SKILL_PROFILE_STORAGE_KEY)).not.toBeNull();
    expect(mem.getItem(PATHWAY_STORAGE_KEY)).toContain(`"schemaVersion":${PATHWAY_SCHEMA_VERSION}`);
    expect(mem.getItem(PATHWAY_BACKUP_KEY)).toContain('understand-issue');
  });

  it('14. isolates different issue IDs cleanly', () => {
    const mem = makeMemoryStorage();
    const store = createContributionPathwayStore({ storage: mem, nowFn: () => NOW_MS });
    store.toggleStep('pyorg/starter#11', 'understand-issue');
    store.toggleStep('pyorg/starter#22', 'prepare-pr');

    expect(store.getIssueProgress('pyorg/starter#11').progress.completedSteps).toEqual(['understand-issue']);
    expect(store.getIssueProgress('pyorg/starter#22').progress.completedSteps).toEqual(['prepare-pr']);

    store.clearIssue('pyorg/starter#11');
    expect(store.getIssueProgress('pyorg/starter#11').progress).toBeNull();
    expect(store.getIssueProgress('pyorg/starter#22').progress.completedSteps).toEqual(['prepare-pr']);
  });

  it('15. handles malformed JSON, unsupported schema versions, and unavailable storage safely', () => {
    const mem = makeMemoryStorage();
    mem.setItem(PATHWAY_STORAGE_KEY, '{not valid json!!!');
    const badJsonStore = createContributionPathwayStore({ storage: mem });
    const badRes = badJsonStore.loadAll();
    expect(badRes.ok).toBe(true);
    expect(badRes.corrupted).toBe(true);
    expect(badRes.warning).toMatch(/malformed/i);

    mem.setItem(PATHWAY_STORAGE_KEY, JSON.stringify({ schemaVersion: 99, issues: {} }));
    const oldVerRes = badJsonStore.loadAll();
    expect(oldVerRes.ok).toBe(true);
    expect(oldVerRes.unsupportedVersion).toBe(true);
    expect(oldVerRes.warning).toMatch(/unsupported schema/i);

    const brokenStorage = {
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
      removeItem() {
        throw new Error('Blocked');
      },
    };
    const brokenStore = createContributionPathwayStore({ storage: brokenStorage });
    expect(brokenStore.loadAll().ok).toBe(false);
    expect(brokenStore.toggleStep('pyorg/starter#11', 'understand-issue').ok).toBe(false);
  });

  it('16. detects changed issue state and recomputes readiness cleanly without trusting stale progress', () => {
    const analysis = makeRichRepoAnalysis();
    const openEval = evaluateBeginnerIssue(makeActionableIssue(), null, { repoAnalysis: analysis, nowMs: NOW_MS });
    const oldFp = computePathwayIssueFingerprint(openEval, null, analysis);
    const savedProgress = {
      issueId: openEval.id,
      completedSteps: ['understand-issue', 'prepare-environment'],
      completedBeforeStart: ['lang-check'],
      issueFingerprint: oldFp,
    };

    // Issue transitions from OPEN -> CLOSED mid-workflow
    const closedEval = evaluateBeginnerIssue(
      makeActionableIssue({ state: 'CLOSED' }),
      null,
      { repoAnalysis: analysis, nowMs: NOW_MS }
    );
    const pathway = buildGuidedContributionPathway({
      issueEval: closedEval,
      repoAnalysis: analysis,
      skillProfile: makeStudentProfile(),
      issueProgress: savedProgress,
    });

    expect(pathway.stateChangedSinceProgress).toBe(true);
    expect(pathway.readiness.status).toBe(CONTRIBUTION_READINESS.NOT_ACTIONABLE);
    expect(pathway.readiness.verificationLimits.some((l) => /earlier issue or repository snapshot/i.test(l))).toBe(true);
  });
});

describe('Product Enhancement Phase 2 — UI Integration inside Beginner Discovery', () => {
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

  it('17. opens Pathway from Issue card, Org Profile, Skill Match breakdown, and Pinned issue with persisted checklist across reload and 0 extra API calls', async () => {
    const dirs = {
      'gsoc-2026': {
        program: 'GSoC',
        year: 2026,
        organizations: [
          {
            id: 'py-starter',
            name: 'Py Starter Org',
            summary: 'Python testing framework.',
            languages: ['Python'],
            representativeRepos: [{ fullName: 'pyorg/starter', language: 'Python', beginnerFriendlyHint: true }],
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/py-starter',
          },
        ],
      },
      'gssoc-2026': { program: 'GSSoC', year: 2026, organizations: [] },
    };

    const cachedPyAnalysis = makeRichRepoAnalysis();
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          source: 'github-rest-search',
          meta: { repo: 'pyorg/starter', totalFetched: 1, rateLimitRemaining: 58, generatedAt: '2026-12-15T12:00:00Z' },
          items: [
            makeActionableIssue({
              descriptionEvidence: extractIssueBodyEvidence(
                'Expected behavior: add a Python pytest regression unit test in src/app.py.'
              ),
            }),
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const mountView = (extra = {}) => {
      const host = document.createElement('div');
      document.body.replaceChildren(host);
      const shell = mountHubShell(host, {
        route: parseHubRoute(extra.routeUrl || '/hub/programs/beginner'),
        title: 'Beginner Discovery',
        eyebrow: 'Open Source Hub',
        badges: [],
      });
      mountHubBeginnerView(shell, {
        getDirectory: (id) => dirs[id] || { organizations: [] },
        getFreshnessMeta: () => ({ freshnessState: 'fresh', lastVerified: '2026-12-14' }),
        getCachedRepoAnalysis: (o, r) =>
          o === 'pyorg' && r === 'starter' ? { ...cachedPyAnalysis, isCacheHit: true } : null,
        hubClient: createHubApiClient({ fetchImpl: fetchMock, nowFn: () => NOW_MS }),
        nowFn: () => NOW_MS,
        ...extra,
      });
      return shell;
    };

    // Configure Skill Profile so Skill Match Breakdown appears on Issue cards
    createStudentSkillProfileStore({ nowFn: () => NOW_MS }).save(makeStudentProfile());

    let shell = mountView();
    // Fetch Beginner Issues (exactly 1 API request)
    shell.root.querySelector('[data-beginner-tab="issues"]').click();
    shell.root.querySelector('#beginner-issue-repo').value = 'pyorg/starter';
    shell.root.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(shell.root.querySelectorAll('[data-evaluated-issue-id]').length).toBe(1);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Pin issue so we can also verify opening Pathway from Pinned tab + after reload
    shell.root.querySelector('[data-evaluated-issue-id="pyorg/starter#11"] button[aria-pressed]')?.click();

    // Open Pathway from Beginner Issue card (0 extra API calls!)
    shell.root.querySelector('[data-prepare-issue-id="pyorg/starter#11"]').click();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(shell.root.querySelector('[data-pathway-issue-id="pyorg/starter#11"]')).not.toBeNull();
    expect(shell.root.querySelector('[data-readiness-status]').dataset.readinessStatus).toBe(CONTRIBUTION_READINESS.READY);
    expect(shell.root.textContent).toContain('Strong Match');
    expect(shell.root.textContent).toContain('pip install -e .');
    expect(shell.root.textContent).toContain('CONTRIBUTING.md');

    // Toggle two checklist stages
    const cb1 = shell.root.querySelector('input[data-pathway-stage-id="understand-issue"]');
    cb1.checked = true;
    cb1.dispatchEvent(new Event('change'));
    const cb2 = shell.root.querySelector('input[data-pathway-stage-id="review-guidelines"]');
    cb2.checked = true;
    cb2.dispatchEvent(new Event('change'));
    expect(shell.root.querySelector('[data-pathway-progress-count]').textContent).toContain('2 of 10');

    // Verify Skill Match Breakdown button also opens Pathway cleanly
    shell.root.querySelector('[data-pathway-back="true"]').click();
    shell.root.querySelector('[data-skill-prepare-issue-id="pyorg/starter#11"]').click();
    expect(shell.root.querySelector('[data-pathway-issue-id="pyorg/starter#11"]')).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Verify Org Profile exposes cached Starter Issue Pathways
    shell.root.querySelector('[data-beginner-tab="orgs"]').click();
    shell.root.querySelector('[data-view-profile-id="gsoc-2026:py-starter"]').click();
    expect(shell.root.querySelector('[data-org-prepare-issue-id="pyorg/starter#11"]')).not.toBeNull();
    shell.root.querySelector('[data-org-prepare-issue-id="pyorg/starter#11"]').click();
    expect(shell.root.querySelector('[data-pathway-issue-id="pyorg/starter#11"]')).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Simulate browser reload -> open Pinned tab -> open Pathway -> checklist progress restored cleanly with 0 API calls!
    unmountHub();
    shell = mountView({ routeUrl: '/hub/programs/beginner?tab=pinned', search: '?tab=pinned' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    shell.root.querySelector('[data-prepare-issue-id="pyorg/starter#11"]').click();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(shell.root.querySelector('[data-pathway-progress-count]').textContent).toContain('2 of 10');
    expect(shell.root.querySelector('input[data-pathway-stage-id="understand-issue"]').checked).toBe(true);
    expect(shell.root.querySelector('input[data-pathway-stage-id="review-guidelines"]').checked).toBe(true);

    // Clear & Restore checklist buttons work inside live Pathway UI without touching Skill Profile
    shell.root.querySelector('#btn-pathway-clear-checklist').click();
    expect(shell.root.querySelector('[data-pathway-progress-count]').textContent).toContain('0 of 10');
    shell.root.querySelector('#btn-pathway-restore-checklist').click();
    expect(shell.root.querySelector('[data-pathway-progress-count]').textContent).toContain('2 of 10');
    expect(createStudentSkillProfileStore({ nowFn: () => NOW_MS }).load().profile.languages.known).toContain('Python');
  });

  it('18. handles direct URL reload, displays unverified setup notice when uninspected, and invalidates stale readiness on live issue change', async () => {
    createStudentSkillProfileStore({ nowFn: () => NOW_MS }).save(makeStudentProfile());
    const store = createContributionPathwayStore({ nowFn: () => NOW_MS });
    store.toggleStep('pyorg/starter#11', 'understand-issue', {
      issueFingerprint: 'OPEN|actionable|Actionable|unassigned|active|None detected|Fresh|Easy|present|Easy',
    });

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          source: 'github-rest-search',
          meta: { repo: 'pyorg/starter', totalFetched: 1, rateLimitRemaining: 50, generatedAt: '2026-12-15T12:10:00Z' },
          items: [
            makeActionableIssue({
              state: 'CLOSED',
              descriptionEvidence: extractIssueBodyEvidence(
                'Expected behavior: add a Python pytest regression unit test in src/app.py.'
              ),
            }),
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const host = document.createElement('div');
    document.body.replaceChildren(host);
    const shell = mountHubShell(host, {
      route: parseHubRoute('/hub/programs/beginner?tab=issues&issue=pyorg%2Fstarter%2311'),
      title: 'Beginner Discovery',
      eyebrow: 'Open Source Hub',
      badges: [],
    });
    mountHubBeginnerView(shell, {
      search: '?tab=issues&issue=pyorg%2Fstarter%2311',
      getDirectory: () => ({ organizations: [] }),
      getFreshnessMeta: () => ({ freshnessState: 'fresh', lastVerified: '2026-12-14' }),
      getCachedRepoAnalysis: () => null,
      hubClient: createHubApiClient({ fetchImpl: fetchMock, nowFn: () => NOW_MS }),
      nowFn: () => NOW_MS,
    });

    // Zero API calls on direct URL mount; checklist restored; Setup unverified explicitly shown
    expect(fetchMock).not.toHaveBeenCalled();
    expect(shell.root.querySelector('[data-pathway-issue-id="pyorg/starter#11"]')).not.toBeNull();
    expect(shell.root.querySelector('[data-unverified-setup-notice="true"]').textContent).toContain(
      'Setup instructions could not be verified.'
    );
    expect(shell.root.querySelector('input[data-pathway-stage-id="understand-issue"]').checked).toBe(true);
    expect(shell.root.querySelector('[data-readiness-status]').dataset.readinessStatus).toBe(
      CONTRIBUTION_READINESS.INSUFFICIENT_INFO
    );

    // Explicit revalidation discovers issue was CLOSED -> state-changed warning shown & Readiness drops to Not Actionable
    shell.root.querySelector('#btn-pathway-revalidate-issue').click();
    await vi.waitFor(() => {
      expect(shell.root.querySelector('[data-readiness-status]').dataset.readinessStatus).toBe(
        CONTRIBUTION_READINESS.NOT_ACTIONABLE
      );
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(shell.root.querySelector('[data-pathway-state-changed="true"]')).not.toBeNull();
    expect(shell.root.querySelector('input[data-pathway-stage-id="understand-issue"]').checked).toBe(true);
  });
});
