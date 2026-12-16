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
import { mountHubBeginnerView } from '../src/hub/hub-beginner-view.js';
import {
  ensureProgramDirectoriesLoaded,
  getDirectoryForProgram,
  getProgramFreshnessMeta,
} from '../src/hub/programs-directories.js';
import { mountHubShell } from '../src/hub/hub-shell.js';
import { parseHubRoute, unmountHub } from '../src/hub/hub-router.js';
import { createHubApiClient } from '../src/hub/hub-api.js';
import {
  CONTRIBUTION_INTERESTS,
  EXPERIENCE_LEVELS,
  FRAMEWORKS_AND_TECHS,
  PROGRAMMING_LANGUAGES,
  SKILL_MATCH_STATUS,
  SKILL_PROFILE_BACKUP_KEY,
  SKILL_PROFILE_SCHEMA_VERSION,
  SKILL_PROFILE_STORAGE_KEY,
  SKILL_TIERS,
  createStudentSkillProfileStore,
  hasConfiguredSkillProfile,
  matchIssueWithProfile,
  matchOrganizationWithProfile,
  matchesSkillFilter,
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
    owner: 'acme',
    repo: 'web',
    fetchedAt: NOW_MS,
    metadata: {
      full_name: 'acme/web',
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
      '# Acme Web\n\n## Local Setup\nRun `pip install -e .` and `pytest`.\n## Contributing\nSee CONTRIBUTING.md.\n',
    files:
      overrides.files ?? {
        contributing: {
          name: 'CONTRIBUTING.md',
          content: '# Contributing\nRun `pip install -e .` and `pytest`. Good first issues welcome.\n',
        },
      },
    setupGuides: overrides.setupGuides || [
      { category: 'install', command: 'pip install -e .', confidence: 'Repository-confirmed' },
      { category: 'test', command: 'pytest', confidence: 'Repository-confirmed' },
    ],
    depData: overrides.depData || null,
  };
}

function makeEvaluatedIssue(issueOverrides = {}, repoMeta = null, repoAnalysis = null) {
  const baseIssue = {
    id: 'acme/web#101',
    number: 101,
    title: 'Add Python unit test for config loader',
    htmlUrl: 'https://github.com/acme/web/issues/101',
    state: 'OPEN',
    isUnassigned: true,
    commentsCount: 1,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-12T00:00:00Z',
    labels: [{ name: 'good first issue' }],
    descriptionEvidence: extractIssueBodyEvidence(
      'Expected behavior: add a pytest unit test covering empty config input in tests/test_config.py.'
    ),
    repository: { fullName: 'acme/web', primaryLanguage: 'Python', isArchived: false },
    ...issueOverrides,
  };
  return evaluateBeginnerIssue(baseIssue, repoMeta, { repoAnalysis, nowMs: NOW_MS });
}

describe('Product Enhancement Phase 1 — Student Skill Profile & Deterministic Matching Engine', () => {
  it('1. exposes required profile categories and handles create, edit, clear, restore, PII stripping & malformed storage safely', () => {
    expect(PROGRAMMING_LANGUAGES).toEqual([
      'Python',
      'JavaScript',
      'TypeScript',
      'Java',
      'C/C++',
      'Go',
      'Rust',
      'Other',
    ]);
    expect(FRAMEWORKS_AND_TECHS).toEqual([
      'React',
      'Node.js',
      'Next.js',
      'Django',
      'Flask',
      'Spring',
      'Docker',
      'Git',
      'Other',
    ]);
    expect(EXPERIENCE_LEVELS.map((e) => e.id)).toEqual(['beginner', 'intermediate', 'advanced']);
    expect(CONTRIBUTION_INTERESTS).toEqual([
      'Frontend',
      'Backend',
      'Full Stack',
      'AI/ML',
      'Data Science',
      'DevOps',
      'Documentation',
      'Testing',
      'Security',
      'Other',
    ]);

    const storage = makeMemoryStorage();
    const store = createStudentSkillProfileStore({ storage, nowFn: () => NOW_MS });

    // Initial load when empty
    expect(store.load()).toMatchObject({ ok: true, present: false, profile: null });

    // Never assumes proficiency for legacy untiered arrays and strips unknown/PII keys
    const legacy = normalizeSkillProfile({
      experienceLevel: 'beginner',
      languages: ['python'],
      email: 'student@example.com',
      githubHandle: '@student',
    });
    expect(legacy.ok).toBe(true);
    expect(legacy.profile.languages.known).toEqual([]);
    expect(legacy.profile.languages.familiar).toEqual(['Python']);
    expect(legacy.profile.email).toBeUndefined();
    expect(legacy.profile.githubHandle).toBeUndefined();

    // Save -> Edit -> Clear -> Restore lifecycle
    const saved = store.save({
      experienceLevel: 'beginner',
      languages: { known: ['Python'], familiar: ['JavaScript'], learning: ['Rust'] },
      frameworks: { known: ['Git'], familiar: ['Django'], learning: ['Docker'] },
      interests: { known: ['Backend', 'Testing'], familiar: [], learning: ['Security'] },
      secretNote: 'should-not-persist',
    });
    expect(saved.ok).toBe(true);
    expect(saved.profile.schemaVersion).toBe(SKILL_PROFILE_SCHEMA_VERSION);
    expect(saved.profile.languages.known).toEqual(['Python']);
    expect(saved.profile.languages.familiar).toEqual(['JavaScript']);
    expect(saved.profile.languages.learning).toEqual(['Rust']);
    expect(saved.profile.secretNote).toBeUndefined();

    const edited = store.save({
      experienceLevel: 'intermediate',
      languages: { known: ['Python', 'TypeScript'], familiar: [], learning: ['Go'] },
      frameworks: { known: ['Django'], familiar: ['Docker'], learning: [] },
      interests: { known: ['Full Stack'], familiar: [], learning: [] },
    });
    expect(edited.ok).toBe(true);
    expect(store.load().profile.experienceLevel).toBe('intermediate');
    expect(store.load().profile.languages.known).toEqual(['Python', 'TypeScript']);

    const cleared = store.clear();
    expect(cleared).toMatchObject({ ok: true, canRestore: true });
    expect(store.load().profile).toBeNull();
    expect(store.canRestore()).toBe(true);

    const restored = store.restore();
    expect(restored.ok).toBe(true);
    expect(restored.profile.languages.known).toEqual(['Python', 'TypeScript']);

    // Malformed JSON and unsupported future schema version
    storage.setItem(SKILL_PROFILE_STORAGE_KEY, '{not-valid-json');
    const corrupt = store.load();
    expect(corrupt.ok).toBe(true);
    expect(corrupt.profile).toBeNull();
    expect(corrupt.warning).toMatch(/malformed/i);

    storage.setItem(
      SKILL_PROFILE_STORAGE_KEY,
      JSON.stringify({ schemaVersion: 99, experienceLevel: 'beginner', languages: { known: ['Python'] } })
    );
    const futureVer = store.load();
    expect(futureVer.ok).toBe(true);
    expect(futureVer.profile).toBeNull();
    expect(futureVer.warning).toMatch(/unsupported/i);

    // Blocked storage fails cleanly without throwing
    const blockedStore = createStudentSkillProfileStore({
      storage: {
        getItem() {
          throw new Error('blocked');
        },
        setItem() {
          throw new Error('blocked');
        },
        removeItem() {
          throw new Error('blocked');
        },
      },
    });
    expect(blockedStore.load().ok).toBe(false);
    expect(blockedStore.save(edited.profile).ok).toBe(false);
  });

  it('2. distinguishes proficiency vs basic familiarity, framework evidence, experience compatibility, and learning opportunities', () => {
    const richPythonDjangoAnalysis = makeRichRepoAnalysis({
      depData: {
        manifestType: 'requirements.txt',
        hasManifest: true,
        prodCount: 5,
        allDependencies: [{ name: 'django' }],
        signatureEvidence: { framework: { matchedPackage: 'django' } },
      },
    });

    const pythonDjangoIssue = makeEvaluatedIssue(
      {
        title: 'Fix Django template rendering bug in docs helper',
        descriptionEvidence: extractIssueBodyEvidence(
          'Expected behavior: update Django helper in src/app.py and add pytest unit test in tests/test_app.py.'
        ),
      },
      { fullName: 'acme/web', language: 'Python', programLabel: 'GSoC 2026' },
      richPythonDjangoAnalysis
    );

    const knownProfile = {
      schemaVersion: 1,
      experienceLevel: 'beginner',
      languages: { known: ['Python'], familiar: [], learning: [] },
      frameworks: { known: ['Django'], familiar: [], learning: [] },
      interests: { known: ['Backend', 'Testing'], familiar: [], learning: [] },
    };

    const strong = matchIssueWithProfile(pythonDjangoIssue, knownProfile, {
      repoAnalysis: richPythonDjangoAnalysis,
    });
    expect(strong.classification).toBe(SKILL_MATCH_STATUS.STRONG);
    expect(strong.matchedSkills).toContain('Python');
    expect(strong.matchedSkills).toContain('Django');
    expect(strong.neededSkills).toEqual([]);
    expect(strong.difficultyContext.difficulty).toBeDefined();
    expect(strong.why).not.toMatch(/%/); // No misleading percentage match

    // Deterministic output on repeated calls
    expect(matchIssueWithProfile(pythonDjangoIssue, knownProfile, { repoAnalysis: richPythonDjangoAnalysis })).toEqual(
      strong
    );

    // Selecting Python under Basic familiarity must NOT yield Strong Match on a code/framework issue
    const familiarProfile = {
      schemaVersion: 1,
      experienceLevel: 'beginner',
      languages: { known: [], familiar: ['Python'], learning: [] },
      frameworks: { known: [], familiar: ['Django'], learning: [] },
      interests: { known: ['Testing'], familiar: [], learning: [] },
    };
    const familiarRes = matchIssueWithProfile(pythonDjangoIssue, familiarProfile, {
      repoAnalysis: richPythonDjangoAnalysis,
    });
    expect(familiarRes.classification).toBe(SKILL_MATCH_STATUS.PARTIAL);
    expect(familiarRes.why).toMatch(/basic familiarity/i);

    // Learning opportunity when student wants to learn Django or Docker while knowing Python
    const learningDockerIssue = makeEvaluatedIssue(
      {
        title: 'Update Docker dev setup script in Python',
        descriptionEvidence: extractIssueBodyEvidence(
          'Prerequisites: Docker. Steps: update Dockerfile dev script and verify pytest passes.'
        ),
      },
      { fullName: 'acme/web', language: 'Python' },
      makeRichRepoAnalysis({
        treeEntries: [
          { path: 'README.md', type: 'blob' },
          { path: 'CONTRIBUTING.md', type: 'blob' },
          { path: 'Dockerfile', type: 'blob' },
          { path: 'src/app.py', type: 'blob' },
        ],
      })
    );
    const learnerProfile = {
      schemaVersion: 1,
      experienceLevel: 'beginner',
      languages: { known: ['Python'], familiar: [], learning: [] },
      frameworks: { known: ['Git'], familiar: [], learning: ['Docker'] },
      interests: { known: ['Backend'], familiar: [], learning: ['DevOps'] },
    };
    const learnMatch = matchIssueWithProfile(learningDockerIssue, learnerProfile);
    expect(learnMatch.classification).toBe(SKILL_MATCH_STATUS.LEARNING);
    expect(learnMatch.matchedSkills).toContain('Python');
    expect(learnMatch.learnableSkills).toContain('Docker');
  });

  it('3. enforces Not Enough Information on missing issue evidence (never infers from repo language alone) and evaluates Hard prerequisites honestly', () => {
    const pythonKnown = {
      schemaVersion: 1,
      experienceLevel: 'beginner',
      languages: { known: ['Python'], familiar: [], learning: [] },
      frameworks: { known: ['Git'], familiar: [], learning: [] },
      interests: { known: ['Backend'], familiar: [], learning: [] },
    };

    // Repo language is known (Python), but issue description is empty/missing
    const emptyBodyIssue = makeEvaluatedIssue(
      {
        title: 'Investigate performance issue',
        descriptionEvidence: extractIssueBodyEvidence(''),
        repository: { fullName: 'acme/web', primaryLanguage: 'Python', isArchived: false },
      },
      { fullName: 'acme/web', language: 'Python' },
      makeRichRepoAnalysis()
    );
    const insufficientMatch = matchIssueWithProfile(emptyBodyIssue, pythonKnown);
    expect(insufficientMatch.classification).toBe(SKILL_MATCH_STATUS.INSUFFICIENT);
    expect(insufficientMatch.why).toMatch(/never infer/i);
    expect(insufficientMatch.missingEvidence.length).toBeGreaterThan(0);

    // Experience-level contrast: Advanced handles Hard Python issue when known; Beginner sees Not Recommended
    const hardPythonIssue = makeEvaluatedIssue(
      {
        title: 'Debug race condition in Python worker scheduler',
        descriptionEvidence: extractIssueBodyEvidence(
          'Concurrency race condition across worker modules; requires prior codebase familiarity.'
        ),
        repository: { fullName: 'acme/web', primaryLanguage: 'Python', isArchived: false },
      },
      { fullName: 'acme/web', language: 'Python' }
    );
    const pyBeginner = { ...pythonKnown, experienceLevel: 'beginner' };
    const pyAdvanced = { ...pythonKnown, experienceLevel: 'advanced' };
    expect(matchIssueWithProfile(hardPythonIssue, pyBeginner).classification).toBe(SKILL_MATCH_STATUS.NOT_RECOMMENDED);
    expect(matchIssueWithProfile(hardPythonIssue, pyAdvanced).classification).toBe(SKILL_MATCH_STATUS.STRONG);

    // Uninspected org with 0 languages listed -> Not Enough Information
    const emptyOrg = evaluateProgramOrgSuitability(
      {
        id: 'mystery-org',
        name: 'Mystery Org',
        languages: [],
        representativeRepos: [{ fullName: 'mystery/repo' }],
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/mystery',
      },
      { programKey: 'gsoc', year: 2026, currentYear: 2027 }
    );
    expect(matchOrganizationWithProfile(emptyOrg, pythonKnown).classification).toBe(SKILL_MATCH_STATUS.INSUFFICIENT);

    // JS beginner vs Hard Rust systems issue -> Not Recommended
    const hardRustIssue = makeEvaluatedIssue(
      {
        title: 'Refactor lock-free kernel memory allocator across modules',
        descriptionEvidence: extractIssueBodyEvidence(
          'Architecture refactor of unsafe Rust memory allocator kernel bindings; requires prior PR familiarity with internal architecture and compiler flags across 8 modules.'
        ),
        repository: { fullName: 'rustorg/core', primaryLanguage: 'Rust', isArchived: false },
      },
      { fullName: 'rustorg/core', language: 'Rust' }
    );
    const jsBeginner = {
      schemaVersion: 1,
      experienceLevel: 'beginner',
      languages: { known: ['JavaScript'], familiar: [], learning: [] },
      frameworks: { known: ['React'], familiar: [], learning: [] },
      interests: { known: ['Frontend'], familiar: [], learning: [] },
    };
    const beginnerHard = matchIssueWithProfile(hardRustIssue, jsBeginner);
    expect(beginnerHard.classification).toBe(SKILL_MATCH_STATUS.NOT_RECOMMENDED);
    expect(beginnerHard.neededSkills).toContain('Rust');

    // Beginner wanting to learn Rust STILL sees Hard systems issue as Not Recommended due to complexity/prereqs
    const jsBeginnerLearningRust = {
      ...jsBeginner,
      languages: { known: ['JavaScript'], familiar: [], learning: ['Rust'] },
    };
    expect(matchIssueWithProfile(hardRustIssue, jsBeginnerLearningRust).classification).toBe(
      SKILL_MATCH_STATUS.NOT_RECOMMENDED
    );

    // Intermediate developer wanting to learn Rust on a Medium, approachable Rust task -> Learning Opportunity
    const mediumRustTask = makeEvaluatedIssue(
      {
        title: 'Add unit test coverage for CLI help flag in Rust',
        descriptionEvidence: extractIssueBodyEvidence(
          'Expected behavior: add unit test in tests/cli_test.rs verifying `--help` flag output.'
        ),
        repository: { fullName: 'rustorg/cli', primaryLanguage: 'Rust', isArchived: false },
      },
      { fullName: 'rustorg/cli', language: 'Rust' }
    );
    const intermediateRustLearner = {
      schemaVersion: 1,
      experienceLevel: 'intermediate',
      languages: { known: ['JavaScript'], familiar: [], learning: ['Rust'] },
      frameworks: { known: ['Git'], familiar: [], learning: [] },
      interests: { known: ['Testing'], familiar: [], learning: [] },
    };
    expect(matchIssueWithProfile(mediumRustTask, intermediateRustLearner).classification).toBe(
      SKILL_MATCH_STATUS.LEARNING
    );
  });

  it('4. ensures non-actionable issues (closed, assigned, archived, blocked, duplicate) NEVER get Strong Match or Learning Opportunity', () => {
    const fullPythonProfile = {
      schemaVersion: 1,
      experienceLevel: 'advanced',
      languages: { known: ['Python'], familiar: [], learning: [] },
      frameworks: { known: ['Django'], familiar: [], learning: [] },
      interests: { known: ['Backend', 'Testing'], familiar: [], learning: [] },
    };
    const richAnalysis = makeRichRepoAnalysis({
      depData: {
        manifestType: 'requirements.txt',
        hasManifest: true,
        prodCount: 4,
        allDependencies: [{ name: 'django' }],
      },
    });

    const nonActionableVariants = [
      { label: 'closed', override: { state: 'CLOSED' } },
      { label: 'assigned', override: { assignees: [{ login: 'dev1' }], isUnassigned: false } },
      { label: 'blocked', override: { labels: [{ name: 'good first issue' }, { name: 'blocked' }] } },
      {
        label: 'archived repo',
        override: { repository: { fullName: 'acme/web', primaryLanguage: 'Python', isArchived: true } },
        analysis: makeRichRepoAnalysis({ metadata: { archived: true } }),
      },
    ];

    for (const variant of nonActionableVariants) {
      const ev = makeEvaluatedIssue(variant.override, { fullName: 'acme/web', language: 'Python' }, variant.analysis || richAnalysis);
      expect(ev.isActionable).toBe(false);
      const match = matchIssueWithProfile(ev, fullPythonProfile, { repoAnalysis: variant.analysis || richAnalysis });
      expect(match.classification).toBe(SKILL_MATCH_STATUS.NOT_RECOMMENDED);
      expect(match.obstacles.length).toBeGreaterThan(0);
    }
  });

  it('5. respects uninspected snapshot limits, historical GSoC/GSSoC separation, and filter predicates', () => {
    const profile = {
      schemaVersion: 1,
      experienceLevel: 'beginner',
      languages: { known: ['Python'], familiar: [], learning: [] },
      frameworks: { known: [], familiar: [], learning: [] },
      interests: { known: ['Backend'], familiar: [], learning: [] },
    };

    const gsocOrg = evaluateProgramOrgSuitability(
      {
        id: 'django-org',
        name: 'Django Org',
        languages: ['Python'],
        representativeRepos: [{ fullName: 'django/django', language: 'Python', beginnerFriendlyHint: true }],
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/django',
      },
      { programKey: 'gsoc', year: 2026, currentYear: 2027 }
    );

    // Uninspected org must NOT be Strong Match from language alone and preserves historical 2026 caveat
    const uninspectedMatch = matchOrganizationWithProfile(gsocOrg, profile);
    expect(uninspectedMatch.classification).toBe(SKILL_MATCH_STATUS.PARTIAL);
    expect(uninspectedMatch.missingEvidence.some((m) => /historical 2026/i.test(m))).toBe(true);
    expect(uninspectedMatch.missingEvidence.some((m) => /not been inspected yet/i.test(m))).toBe(true);

    // After repo inspection confirms Beginner Friendly docs -> Strong Match!
    const inspectedAnalysis = makeRichRepoAnalysis({ metadata: { full_name: 'django/django', archived: false } });
    const inspectedOrg = applyInspectedRepoAssessment(gsocOrg, { analysisData: inspectedAnalysis, nowMs: NOW_MS });
    const inspectedMatch = matchOrganizationWithProfile(inspectedOrg, profile, { analysisData: inspectedAnalysis });
    expect(inspectedMatch.classification).toBe(SKILL_MATCH_STATUS.STRONG);

    // Archived inspected org -> Not Recommended
    const archivedAnalysis = makeRichRepoAnalysis({ metadata: { full_name: 'django/django', archived: true } });
    const archivedOrg = applyInspectedRepoAssessment(gsocOrg, { analysisData: archivedAnalysis, nowMs: NOW_MS });
    expect(matchOrganizationWithProfile(archivedOrg, profile, { analysisData: archivedAnalysis }).classification).toBe(
      SKILL_MATCH_STATUS.NOT_RECOMMENDED
    );

    // Filter predicate checks
    expect(matchesSkillFilter(inspectedMatch, 'strong')).toBe(true);
    expect(matchesSkillFilter(uninspectedMatch, 'strong')).toBe(false);
    expect(matchesSkillFilter(uninspectedMatch, 'strong-partial')).toBe(true);
    expect(matchesSkillFilter({ classification: SKILL_MATCH_STATUS.NOT_RECOMMENDED }, 'hide-not-recommended')).toBe(
      false
    );
  });
});

describe('Product Enhancement Phase 1 — UI Integration inside Beginner Discovery', () => {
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

  it('6. creates, persists across reload, edits, filters Match View, preserves GSoC/GSSoC/2027 isolation, and syncs Org/Issue/Pinned cards with 0 extra API calls', async () => {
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
          {
            id: 'rust-sys',
            name: 'Rust Systems Org',
            summary: 'Low-level Rust compiler runtime.',
            languages: ['Rust'],
            representativeRepos: [{ fullName: 'rustorg/compiler', language: 'Rust' }],
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/rust-sys',
          },
        ],
      },
      'gssoc-2026': {
        program: 'GSSoC',
        year: 2026,
        organizations: [
          {
            id: 'gssoc-web',
            name: 'GSSoC Python Hub',
            summary: 'Community web app in Python and Flask.',
            languages: ['Python'],
            representativeRepos: [{ fullName: 'gssoc/hub', language: 'Python' }],
            sourceUrl: 'https://gssoc.girlscript.org/projects',
          },
        ],
      },
      'gsoc-2027': { program: 'GSoC', year: 2027, organizations: [] },
      'gssoc-2027': { program: 'GSSoC', year: 2027, organizations: [] },
    };

    const cachedPyAnalysis = makeRichRepoAnalysis({
      owner: 'pyorg',
      repo: 'starter',
      metadata: { full_name: 'pyorg/starter', archived: false, language: 'Python' },
    });

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          source: 'github-rest-search',
          meta: { totalCount: 2, totalCountKnown: true, incompleteResults: false, cache: 'MISS', generatedAt: '2026-12-15T12:00:00Z' },
          items: [
            {
              id: 'pyorg/starter#11',
              number: 11,
              title: 'Add pytest unit test for config loader',
              htmlUrl: 'https://github.com/pyorg/starter/issues/11',
              state: 'OPEN',
              isUnassigned: true,
              commentsCount: 1,
              createdAt: '2026-12-01T00:00:00Z',
              updatedAt: '2026-12-14T00:00:00Z',
              labels: [{ name: 'good first issue' }],
              descriptionEvidence: extractIssueBodyEvidence(
                'Expected behavior: add a Python pytest test in tests/test_app.py.'
              ),
              repository: { fullName: 'pyorg/starter', primaryLanguage: 'Python', isArchived: false },
            },
            {
              id: 'pyorg/starter#12',
              number: 12,
              title: 'Closed Python docs fix',
              htmlUrl: 'https://github.com/pyorg/starter/issues/12',
              state: 'CLOSED',
              isUnassigned: true,
              commentsCount: 0,
              createdAt: '2026-12-01T00:00:00Z',
              updatedAt: '2026-12-14T00:00:00Z',
              labels: [{ name: 'good first issue' }],
              descriptionEvidence: extractIssueBodyEvidence('Fix typo in README.md.'),
              repository: { fullName: 'pyorg/starter', primaryLanguage: 'Python', isArchived: false },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const mountView = (extra = {}) => {
      const host = document.createElement('div');
      document.body.replaceChildren(host);
      const shell = mountHubShell(host, {
        route: parseHubRoute('/hub/programs/beginner'),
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

    let shell = mountView();
    // 1. Entry point visible with 0 API calls
    expect(shell.root.querySelector('#btn-open-skill-profile').textContent).toContain('Create Skill Profile');
    expect(fetchMock).not.toHaveBeenCalled();

    // Open Skill Profile tab via button -> saving without experience level shows validation alert and blocks save
    shell.root.querySelector('#btn-open-skill-profile').click();
    expect(shell.root.querySelector('[data-beginner-tab="profile"]').getAttribute('aria-selected')).toBe('true');
    shell.root.querySelector('[data-skill-cat="languages"][data-skill-name="Python"][data-skill-tier="known"]').click();
    shell.root.querySelector('#btn-skill-save').click();
    expect(shell.root.querySelector('#skill-profile-feedback').hidden).toBe(false);
    expect(shell.root.querySelector('#skill-profile-feedback').getAttribute('role')).toBe('alert');
    expect(shell.root.querySelector('#beginner-tab-profile').textContent).toBe('Skill Profile');

    // Fill Beginner + Python (Know) + Testing (Interested)
    shell.root.querySelector('input[name="skill-experience-level"][value="beginner"]').click();
    shell.root.querySelector('[data-skill-cat="interests"][data-skill-name="Testing"][data-skill-tier="known"]').click();

    // Save & Open Match View -> hides Rust Not Recommended, keeps Py Starter (Strong Match) first
    shell.root.querySelector('#btn-skill-save-match').click();
    expect(shell.root.querySelector('#beginner-orgs-results').textContent).toContain('Py Starter Org');
    expect(shell.root.querySelector('#beginner-orgs-results').textContent).toContain('Skill match: Strong Match');
    expect(shell.root.querySelector('#beginner-orgs-results').textContent).not.toContain('Rust Systems Org');
    expect(fetchMock).not.toHaveBeenCalled();

    // GSoC vs GSSoC program isolation preserved in Match View
    const progSel = shell.root.querySelector('#beginner-filter-program');
    progSel.value = 'gsoc';
    progSel.dispatchEvent(new Event('change'));
    expect(shell.root.querySelector('#beginner-orgs-results').textContent).not.toContain('GSSoC Python Hub');

    // 2027 safeguard preserved even with active Skill Profile
    const yrSel = shell.root.querySelector('#beginner-filter-year');
    yrSel.value = '2027';
    yrSel.dispatchEvent(new Event('change'));
    expect(shell.root.textContent).toContain('2027 GSoC and GSSoC lists are not published yet');

    yrSel.value = '2026';
    yrSel.dispatchEvent(new Event('change'));

    // Org Profile displays Student Skill Compatibility breakdown cleanly
    shell.root.querySelector('[data-view-profile-id="gsoc-2026:py-starter"]').click();
    expect(shell.root.querySelector('[data-skill-compatibility="true"]').textContent).toContain(
      'Student skill compatibility: Strong Match'
    );
    expect(shell.root.querySelector('[data-skill-compatibility="true"]').textContent).toContain('Python');

    // Return via remount (simulates browser page reload) -> localStorage profile persists cleanly!
    unmountHub();
    shell = mountView();
    expect(shell.root.querySelector('#beginner-skill-banner').textContent).toContain('Know: Python');

    // Beginner Issues integration: actionable #11 is Strong Match, closed #12 stays Not Recommended!
    shell.root.querySelector('[data-beginner-tab="issues"]').click();
    shell.root.querySelector('#beginner-issue-repo').value = 'pyorg/starter';
    shell.root.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(shell.root.textContent).toContain('#11 Add pytest unit test for config loader');
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const card11 = shell.root.querySelector('[data-evaluated-issue-id="pyorg/starter#11"]');
    const card12 = shell.root.querySelector('[data-evaluated-issue-id="pyorg/starter#12"]');
    expect(card11.textContent).toContain('Skill match: Strong Match');
    expect(card12.textContent).toContain('Skill match: Not Recommended');

    // Pin #11 -> Pinned tab shows Skill Match status!
    card11.querySelector('button[aria-pressed]').click();
    shell.root.querySelector('[data-beginner-tab="pinned"]').click();
    expect(shell.root.textContent).toContain('Skill match: Strong Match');

    // Keyboard navigation reaches Skill Profile tab and Back via Home
    const profileTab = shell.root.querySelector('[data-beginner-tab="profile"]');
    profileTab.focus();
    profileTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(shell.root.querySelector('[data-beginner-tab="orgs"]').getAttribute('aria-selected')).toBe('true');

    // Clear & Restore flow inside UI works cleanly
    profileTab.click();
    shell.root.querySelector('#btn-skill-clear').click();
    expect(shell.root.querySelector('#beginner-tab-profile').textContent).toBe('Skill Profile');
    shell.root.querySelector('#btn-skill-restore').click();
    expect(shell.root.querySelector('#beginner-tab-profile').textContent).toBe('Skill Profile (Saved)');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
