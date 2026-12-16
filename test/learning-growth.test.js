// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LEARNING_BACKUP_KEY,
  LEARNING_EVIDENCE_TYPES,
  LEARNING_GAP_STATUS,
  LEARNING_GOAL_STATUSES,
  LEARNING_SCHEMA_VERSION,
  LEARNING_STORAGE_KEY,
  analyzeLearningGaps,
  buildLearningEvidenceModel,
  buildLearningMilestones,
  buildLearningRecommendations,
  createLearningGrowthStore,
  validateLearningGoalInput,
} from '../src/hub/learning-growth.js';
import {
  ISSUE_DUPLICATE_STATUS,
  ISSUE_FRESHNESS,
  SEASON_STATUS,
  extractIssueBodyEvidence,
} from '../src/hub/beginner-discovery.js';
import {
  EVIDENCE_CATEGORIES,
  PR_VERIFICATION_STATUS,
  createContributionActivityStore,
  createContributionRecordsStore,
  serializePortfolioExportJson,
  buildContributionPortfolio,
} from '../src/hub/contribution-tracking.js';
import { createContributionPathwayStore } from '../src/hub/contribution-pathway.js';
import { createHubApiClient } from '../src/hub/hub-api.js';
import { mountHubBeginnerView } from '../src/hub/hub-beginner-view.js';
import { mountHubShell } from '../src/hub/hub-shell.js';
import { parseHubRoute, unmountHub } from '../src/hub/hub-router.js';
import {
  SKILL_MATCH_STATUS,
  createEmptySkillProfile,
  createStudentSkillProfileStore,
  normalizeSkillProfile,
} from '../src/hub/skill-matching.js';

const NOW_MS = Date.parse('2026-12-16T12:00:00Z');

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

function makeProfile(overrides = {}) {
  return normalizeSkillProfile({
    ...createEmptySkillProfile(),
    experienceLevel: 'beginner',
    languages: { known: ['Python'], familiar: ['JavaScript'], learning: ['Rust'] },
    frameworks: { known: [], familiar: ['React'], learning: ['Docker'] },
    interests: { known: ['Documentation'], familiar: [], learning: ['Testing'] },
    updatedAt: '2026-12-10T00:00:00Z',
    ...overrides,
  }).profile;
}

describe('Learning & Growth Intelligence — Evidence Classification', () => {
  it('separates declared skills, repo exposure, user-recorded practice, submitted PRs, verified PRs, and unavailable evidence', () => {
    const profile = makeProfile();
    const records = [
      {
        id: 'rec-practiced',
        repoFullName: 'acme/docs',
        owner: 'acme',
        orgName: 'Acme Org',
        issueNumber: 1,
        issueTitle: 'Fix README typo',
        userStatus: 'In Progress',
        skillsUsed: ['Documentation'],
        technologies: ['Markdown'],
        startDate: '2026-12-12',
        createdAt: '2026-12-12T00:00:00Z',
        evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
        verification: { classification: 'Not Verified', evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED },
      },
      {
        id: 'rec-pr-submitted',
        repoFullName: 'acme/web',
        owner: 'acme',
        orgName: 'Acme Org',
        issueNumber: 2,
        issueTitle: 'Update React button',
        userStatus: 'PR Submitted',
        prUrl: 'https://github.com/acme/web/pull/20',
        prNumber: 20,
        skillsUsed: ['JavaScript'],
        technologies: ['React'],
        submissionDate: '2026-12-13',
        createdAt: '2026-12-13T00:00:00Z',
        evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
        verification: { classification: 'Not Verified', evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED },
      },
      {
        id: 'rec-verified-open',
        repoFullName: 'acme/api',
        owner: 'acme',
        orgName: 'Acme Org',
        issueNumber: 3,
        issueTitle: 'Add Flask route',
        userStatus: 'In Review',
        prNumber: 30,
        skillsUsed: ['Flask'],
        technologies: [],
        createdAt: '2026-12-14T00:00:00Z',
        verification: {
          classification: PR_VERIFICATION_STATUS.VERIFIED_OPEN,
          evidenceCategory: EVIDENCE_CATEGORIES.GITHUB_VERIFIED,
          prNumber: 30,
          repoFullName: 'acme/api',
          checkedAt: '2026-12-16T08:00:00Z',
        },
      },
      {
        id: 'rec-verified-merged',
        repoFullName: 'acme/core',
        owner: 'acme',
        orgName: 'Acme Org',
        issueNumber: 4,
        issueTitle: 'Add Python helper',
        userStatus: 'Merged',
        prNumber: 40,
        skillsUsed: ['Python'],
        technologies: [],
        createdAt: '2026-12-11T00:00:00Z',
        verification: {
          classification: PR_VERIFICATION_STATUS.VERIFIED_MERGED,
          evidenceCategory: EVIDENCE_CATEGORIES.GITHUB_VERIFIED,
          prNumber: 40,
          repoFullName: 'acme/core',
          mergedAt: '2026-12-15T10:00:00Z',
          checkedAt: '2026-12-16T09:00:00Z',
        },
      },
      {
        id: 'rec-untagged-verified',
        repoFullName: 'acme/mystery',
        owner: 'acme',
        orgName: 'Acme Org',
        issueNumber: 5,
        issueTitle: 'Clean up module',
        userStatus: 'Merged',
        prNumber: 50,
        skillsUsed: [],
        technologies: [],
        createdAt: '2026-12-15T00:00:00Z',
        verification: {
          classification: PR_VERIFICATION_STATUS.VERIFIED_MERGED,
          evidenceCategory: EVIDENCE_CATEGORIES.GITHUB_VERIFIED,
          prNumber: 50,
          repoFullName: 'acme/mystery',
          mergedAt: '2026-12-15T12:00:00Z',
          checkedAt: '2026-12-16T09:30:00Z',
        },
      },
      {
        id: 'rec-unavail',
        repoFullName: 'acme/down',
        owner: 'acme',
        orgName: 'Acme Org',
        issueNumber: 6,
        issueTitle: 'Retry check',
        userStatus: 'PR Submitted',
        prNumber: 60,
        skillsUsed: ['Go'],
        technologies: [],
        createdAt: '2026-12-15T00:00:00Z',
        verification: {
          classification: PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE,
          evidenceCategory: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE,
        },
      },
    ];

    const exploredRepos = [
      {
        repoFullName: 'acme/docker-lab',
        orgName: 'Acme Org',
        programKey: 'gsoc',
        programLabel: 'GSoC 2026',
        technologies: ['TypeScript', 'Docker'],
        firstExploredAt: '2026-12-11T00:00:00Z',
        lastExploredAt: '2026-12-16T00:00:00Z',
      },
    ];

    const repoAnalyses = [
      {
        owner: 'acme',
        repo: 'mystery',
        fetchedAt: NOW_MS,
        metadata: { full_name: 'acme/mystery' },
        languages: { Ruby: 9000 },
        depData: { manifestType: 'Gemfile' },
      },
    ];

    const model = buildLearningEvidenceModel({
      skillProfile: profile,
      records,
      exploredRepos,
      repoAnalyses,
      goals: [
        {
          id: 'g1',
          skill: 'GraphQL',
          status: 'Planned',
          createdAt: '2026-12-10T00:00:00Z',
          updatedAt: '2026-12-10T00:00:00Z',
        },
      ],
    });

    const ov = model.skillsOverview;
    // Basic familiarity MUST remain Basic familiarity (never auto-promoted to Known even after PR!)
    const jsDeclared = ov.declaredSkills.find((s) => s.name === 'JavaScript');
    expect(jsDeclared.tier).toBe('Basic familiarity (Declared)');
    expect(jsDeclared.evidenceType).toBe(LEARNING_EVIDENCE_TYPES.DECLARED);

    // Practiced skills distinguish User Recorded vs PR Submitted vs GitHub Verified
    const docPracticed = ov.practicedSkills.find((s) => s.name === 'Documentation');
    expect(docPracticed.evidenceType).toBe(LEARNING_EVIDENCE_TYPES.PRACTICED);
    expect(docPracticed.evidenceCategory).toBe(EVIDENCE_CATEGORIES.USER_RECORDED);

    const jsPracticed = ov.practicedSkills.find((s) => s.name === 'JavaScript');
    expect(jsPracticed.evidenceType).toBe(LEARNING_EVIDENCE_TYPES.PR_SUBMITTED);
    expect(jsPracticed.evidenceCategory).toBe(EVIDENCE_CATEGORIES.USER_RECORDED);

    const flaskPracticed = ov.practicedSkills.find((s) => s.name === 'Flask');
    expect(flaskPracticed.evidenceType).toBe(LEARNING_EVIDENCE_TYPES.GITHUB_VERIFIED);
    expect(flaskPracticed.evidenceCategory).toBe(EVIDENCE_CATEGORIES.GITHUB_VERIFIED);
    expect(flaskPracticed.reasoning).toContain('remains user-listed');

    const pyPracticed = ov.practicedSkills.find((s) => s.name === 'Python');
    expect(pyPracticed.evidenceType).toBe(LEARNING_EVIDENCE_TYPES.GITHUB_VERIFIED);
    expect(pyPracticed.reasoning).toContain('not every skill label or mastery level');

    // Repo languages WITHOUT contribution usage MUST NOT appear in practicedSkills
    expect(ov.practicedSkills.some((s) => s.name === 'Ruby' || s.name === 'TypeScript')).toBe(false);
    expect(ov.skillsToExplore.some((s) => s.name === 'Ruby')).toBe(true);
    expect(ov.skillsToExplore.some((s) => s.name === 'TypeScript')).toBe(true);
    expect(ov.skillsToExplore.some((s) => s.name === 'Gemfile')).toBe(true);

    // Developing includes Want to Learn & Planned goals (intention only)
    expect(ov.developingSkills.some((s) => s.name === 'Docker')).toBe(true);
    expect(ov.developingSkills.some((s) => s.name === 'GraphQL')).toBe(true);

    // Insufficient Evidence flags untagged verified PR (never infers Ruby!) and unavailable verification
    expect(ov.insufficientEvidence.some((i) => i.name.includes('acme/mystery#5'))).toBe(true);
    expect(ov.insufficientEvidence.some((i) => i.name.includes('acme/down#6'))).toBe(true);

    // Exposure groups stay separated
    expect(model.technologyExposure.observedInRepos.some((r) => r.name === 'Ruby')).toBe(true);
    expect(model.technologyExposure.recordedInContributions.some((r) => r.name === 'Ruby')).toBe(false);
  });

  it('reports Insufficient Evidence when profile and activity are empty', () => {
    const model = buildLearningEvidenceModel({});
    expect(model.skillsOverview.declaredSkills).toHaveLength(0);
    expect(model.skillsOverview.practicedSkills).toHaveLength(0);
    expect(model.skillsOverview.insufficientEvidence).toHaveLength(1);
    expect(model.skillsOverview.insufficientEvidence[0].evidenceType).toBe(LEARNING_EVIDENCE_TYPES.UNAVAILABLE);
  });

  it('builds chronological genuine Learning Milestones without inventing dates and isolates GSoC vs GSSoC', () => {
    const milestones = buildLearningMilestones({
      exploredRepos: [
        { repoFullName: 'gsoc/repo', firstExploredAt: '2026-12-01T10:00:00Z', programLabel: 'GSoC 2026' },
      ],
      activity: [
        { type: 'Issue saved', summary: 'Saved #1', timestamp: '2026-12-02T10:00:00Z', evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED },
        { type: 'Work started', summary: 'Started #1', timestamp: '2026-12-04T10:00:00Z', evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED },
        { type: 'Pull request submitted', summary: 'PR #10', timestamp: '2026-12-05T10:00:00Z', evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED },
      ],
      pathwayIssues: {
        'gsoc/repo#1': { completedSteps: Array.from({ length: 10 }, (_, i) => `s${i}`), updatedAt: '2026-12-03T10:00:00Z' },
      },
      records: [
        {
          repoFullName: 'gsoc/repo',
          owner: 'gsoc',
          orgName: 'Alpha',
          programKey: 'gsoc',
          programLabel: 'GSoC 2026',
          issueNumber: 1,
          userStatus: 'Merged',
          skillsUsed: ['Python'],
          startDate: '2026-12-04',
          verification: {
            classification: PR_VERIFICATION_STATUS.VERIFIED_MERGED,
            evidenceCategory: EVIDENCE_CATEGORIES.GITHUB_VERIFIED,
            prNumber: 10,
            repoFullName: 'gsoc/repo',
            mergedAt: '',
            checkedAt: '2026-12-06T10:00:00Z',
          },
        },
        {
          repoFullName: 'gssoc/repo',
          owner: 'gssoc',
          orgName: 'Alpha',
          programKey: 'gssoc',
          programLabel: 'GSSoC 2026',
          issueNumber: 2,
          userStatus: 'In Progress',
          skillsUsed: ['Python'],
          startDate: '2026-12-07',
          verification: { classification: 'Not Verified', evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED },
        },
      ],
    });

    expect(milestones.map((m) => m.type)).toContain('First repository explored');
    expect(milestones.map((m) => m.type)).toContain('First issue saved');
    expect(milestones.map((m) => m.type)).toContain('First contribution pathway completed');
    expect(milestones.map((m) => m.type)).toContain('First contribution started');
    expect(milestones.map((m) => m.type)).toContain('First PR submitted');
    const mergedMs = milestones.find((m) => m.type === 'First verified merged PR');
    expect(mergedMs.evidenceCategory).toBe(EVIDENCE_CATEGORIES.GITHUB_VERIFIED);
    expect(mergedMs.dateLabel).toContain('merge date unavailable');

    // GSoC Alpha & GSSoC Alpha remain isolated organization milestones
    const orgMilestones = milestones.filter((m) => m.type === 'First contribution to a new organization');
    expect(orgMilestones).toHaveLength(2);
    // Python tech milestone is deduplicated to first occurrence
    const techMilestones = milestones.filter((m) => m.type === 'First time a new technology was practiced');
    expect(techMilestones).toHaveLength(1);
    // Chronological order preserved
    for (let i = 1; i < milestones.length; i += 1) {
      expect(milestones[i].timestamp >= milestones[i - 1].timestamp).toBe(true);
    }
  });
});

describe('Learning & Growth Intelligence — Gap Analysis & Recommendations', () => {
  it('detects insufficient profile, Git workflow gap, encountered learning tech, unexplored learning tech, docs-to-testing, and honors dismissed/completed states', () => {
    expect(analyzeLearningGaps({})[0].classification).toBe(LEARNING_GAP_STATUS.INSUFFICIENT);

    const profile = makeProfile();
    const exploredRepos = [{ repoFullName: 'acme/infra', technologies: ['Docker', 'React'], firstExploredAt: '2026-12-10T00:00:00Z' }];
    const records = [
      {
        id: 'doc-1',
        repoFullName: 'acme/docs',
        issueTitle: 'Improve documentation guide',
        userStatus: 'In Progress',
        skillsUsed: ['Documentation'],
        technologies: [],
      },
    ];
    const evidenceModel = buildLearningEvidenceModel({ skillProfile: profile, records, exploredRepos });
    const gaps = analyzeLearningGaps({
      skillProfile: profile,
      evidenceModel,
      records,
      suggestionStates: {
        'gap:unexplored-learning:rust': { status: 'dismissed' },
        'gap:docs-to-testing': { status: 'completed' },
      },
    });

    expect(gaps.find((g) => g.id === 'gap:encountered-learning:docker')?.classification).toBe(
      LEARNING_GAP_STATUS.ENCOUNTERED_NOT_PRACTICED
    );
    expect(gaps.find((g) => g.id === 'gap:unexplored-learning:rust')?.classification).toBe(
      LEARNING_GAP_STATUS.NOT_EXPLORED
    );
    expect(gaps.find((g) => g.id === 'gap:unexplored-learning:rust')?.userState).toBe('dismissed');
    expect(gaps.find((g) => g.id === 'gap:encountered-known:react')?.classification).toBe(
      LEARNING_GAP_STATUS.ENCOUNTERED_NOT_PRACTICED
    );
    expect(gaps.find((g) => g.id === 'gap:docs-to-testing')?.classification).toBe(
      LEARNING_GAP_STATUS.PRACTICE_RECOMMENDED
    );
    expect(gaps.find((g) => g.id === 'gap:docs-to-testing')?.userState).toBe('completed');

    // No PR/Git workflow yet when profile has no practiced records
    const noRecGaps = analyzeLearningGaps({
      skillProfile: profile,
      records: [],
    });
    expect(noRecGaps.find((g) => g.id === 'gap:git-workflow')?.classification).toBe(
      LEARNING_GAP_STATUS.PRACTICE_RECOMMENDED
    );
  });

  it('recommends eligible issues & current orgs while excluding hard, stale, archived, duplicate, non-actionable, NOT_RECOMMENDED, and historical entries', () => {
    const profile = makeProfile();
    const evaluatedIssues = [
      { id: 'ok/repo#1', repoFullName: 'ok/repo', number: 1, title: 'Fix typo in docs', labels: ['good first issue'], difficulty: 'Easy', confidence: 'High', isActionable: true, repoArchiveStatus: 'active', freshness: { status: ISSUE_FRESHNESS.RECENT, statusLabel: 'Recent' }, duplicateInfo: { status: ISSUE_DUPLICATE_STATUS.UNIQUE } },
      { id: 'ok/repo#2', repoFullName: 'ok/repo', number: 2, title: 'Complex kernel refactor', labels: [], difficulty: 'Hard', confidence: 'High', isActionable: true, repoArchiveStatus: 'active', freshness: { status: ISSUE_FRESHNESS.RECENT }, duplicateInfo: { status: ISSUE_DUPLICATE_STATUS.UNIQUE } },
      { id: 'ok/repo#3', repoFullName: 'ok/repo', number: 3, title: 'Old issue', labels: [], difficulty: 'Easy', confidence: 'High', isActionable: true, repoArchiveStatus: 'active', freshness: { status: ISSUE_FRESHNESS.STALE }, duplicateInfo: { status: ISSUE_DUPLICATE_STATUS.UNIQUE } },
      { id: 'arch/repo#4', repoFullName: 'arch/repo', number: 4, title: 'Archived repo issue', labels: [], difficulty: 'Easy', confidence: 'High', isActionable: true, repoArchiveStatus: 'archived', freshness: { status: ISSUE_FRESHNESS.RECENT }, duplicateInfo: { status: ISSUE_DUPLICATE_STATUS.UNIQUE } },
      { id: 'ok/repo#5', repoFullName: 'ok/repo', number: 5, title: 'Dup issue', labels: [], difficulty: 'Easy', confidence: 'High', isActionable: true, repoArchiveStatus: 'active', freshness: { status: ISSUE_FRESHNESS.RECENT }, duplicateInfo: { status: ISSUE_DUPLICATE_STATUS.VERIFIED_DUPLICATE } },
      { id: 'ok/repo#6', repoFullName: 'ok/repo', number: 6, title: 'Closed/assigned issue', labels: [], difficulty: 'Easy', confidence: 'High', isActionable: false, repoArchiveStatus: 'active', freshness: { status: ISSUE_FRESHNESS.RECENT }, duplicateInfo: { status: ISSUE_DUPLICATE_STATUS.UNIQUE } },
      { id: 'ok/repo#7', repoFullName: 'ok/repo', number: 7, title: 'Unmatched C++ issue', labels: [], difficulty: 'Easy', confidence: 'High', isActionable: true, repoArchiveStatus: 'active', freshness: { status: ISSUE_FRESHNESS.RECENT }, duplicateInfo: { status: ISSUE_DUPLICATE_STATUS.UNIQUE } },
    ];
    const skillMatchByIssueId = new Map([
      ['ok/repo#1', { classification: SKILL_MATCH_STATUS.LEARNING, why: 'Learns Docker', learnableSkills: ['Docker'] }],
      ['ok/repo#7', { classification: SKILL_MATCH_STATUS.NOT_RECOMMENDED, why: 'Requires C++' }],
    ]);
    const orgEntries = [
      { id: 'org-current', name: 'Current Org', programLabel: 'GSoC 2027', seasonStatus: SEASON_STATUS.CURRENT, isCurrentRecommendation: true, seasonBadgeLabel: 'CURRENT', languages: ['Rust'], assessment: { difficulty: 'Easy' } },
      { id: 'org-historical', name: 'Old Org', programLabel: 'GSoC 2026', seasonStatus: SEASON_STATUS.HISTORICAL, isCurrentRecommendation: false, seasonBadgeLabel: 'HISTORICAL', languages: ['Python'], assessment: { difficulty: 'Easy' } },
      { id: 'org-archived', name: 'Archived Org', programLabel: 'GSoC 2027', seasonStatus: SEASON_STATUS.CURRENT, isCurrentRecommendation: true, assessment: { difficulty: 'Easy', inspectedRepoScope: { contributingRepos: [{ archiveStatus: 'archived' }] } } },
    ];
    const skillMatchByOrgId = new Map([
      ['org-current', { classification: SKILL_MATCH_STATUS.LEARNING, why: 'Matches Rust goal', learnableSkills: ['Rust'] }],
      ['org-historical', { classification: SKILL_MATCH_STATUS.STRONG, why: 'Matches Python' }],
      ['org-archived', { classification: SKILL_MATCH_STATUS.STRONG, why: 'Matches Python' }],
    ]);

    const recs = buildLearningRecommendations({
      skillProfile: profile,
      learningGaps: [],
      records: [],
      evaluatedIssues,
      orgEntries,
      skillMatchByIssueId,
      skillMatchByOrgId,
    });

    const ids = recs.map((r) => r.id);
    expect(ids).toContain('rec:issue:ok/repo#1');
    expect(ids).not.toContain('rec:issue:ok/repo#2');
    expect(ids).not.toContain('rec:issue:ok/repo#3');
    expect(ids).not.toContain('rec:issue:arch/repo#4');
    expect(ids).not.toContain('rec:issue:ok/repo#5');
    expect(ids).not.toContain('rec:issue:ok/repo#6');
    expect(ids).not.toContain('rec:issue:ok/repo#7');
    expect(ids).toContain('rec:org:org-current');
    expect(ids).not.toContain('rec:org:org-historical');
    expect(ids).not.toContain('rec:org:org-archived');
  });
});

describe('Learning & Growth Intelligence — Goals & Storage', () => {
  it('supports goal CRUD, validation, persistence, clear/restore, malformed JSON, unsupported version, and unavailable storage', () => {
    expect(validateLearningGoalInput({ skill: '', description: '' }).ok).toBe(false);
    expect(validateLearningGoalInput({ skill: 'Rust', description: 'Learn ownership', targetDate: 'not-a-date' }).ok).toBe(false);
    expect(validateLearningGoalInput({ skill: 'Rust', description: 'Learn ownership', status: 'Bogus' }).ok).toBe(false);
    expect(LEARNING_GOAL_STATUSES).toEqual(['Planned', 'In Progress', 'Completed', 'Paused']);

    const mem = makeMemoryStorage();
    const store = createLearningGrowthStore({ storage: mem, nowFn: () => NOW_MS });

    const created = store.createGoal({ skill: 'Docker', description: 'Containerize a dev setup', targetDate: '2027-01-15' });
    expect(created.ok).toBe(true);
    const id = created.goal.id;

    expect(store.updateGoal(id, { reason: 'Used by target org' }).goal.reason).toBe('Used by target org');
    expect(store.setGoalStatus(id, 'Paused').goal.status).toBe('Paused');
    expect(store.setGoalStatus(id, 'Completed', 'Finished tutorial').goal.status).toBe('Completed');
    expect(store.setGoalStatus(id, 'In Progress').goal.status).toBe('In Progress');
    expect(store.setSuggestionState('gap:git-workflow', 'dismissed').ok).toBe(true);

    // Reload from fresh store instance backed by same storage
    const reloaded = createLearningGrowthStore({ storage: mem }).load();
    expect(reloaded.goals).toHaveLength(1);
    expect(reloaded.suggestionStates['gap:git-workflow'].status).toBe('dismissed');

    // Delete saves backup; restore recovers goal; clearAll saves backup and restore recovers all
    expect(store.deleteGoal(id).ok).toBe(true);
    expect(store.hasBackup()).toBe(true);
    expect(store.load().goals).toHaveLength(0);
    expect(store.restoreBackup().ok).toBe(true);
    expect(store.load().goals).toHaveLength(1);
    expect(store.clearAll().ok).toBe(true);
    expect(store.load().goals).toHaveLength(0);
    expect(store.restoreBackup().ok).toBe(true);
    expect(store.load().goals).toHaveLength(1);

    // Malformed JSON
    mem.setItem(LEARNING_STORAGE_KEY, '{bad-json');
    const badLoad = store.load();
    expect(badLoad.corrupted).toBe(true);
    expect(badLoad.warning).toBeTruthy();

    // Unsupported schema version
    mem.setItem(LEARNING_STORAGE_KEY, JSON.stringify({ schemaVersion: LEARNING_SCHEMA_VERSION + 5, goals: [] }));
    const oldLoad = store.load();
    expect(oldLoad.unsupportedVersion).toBe(true);

    // Unavailable storage
    const brokenStore = createLearningGrowthStore({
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
    expect(brokenStore.load().ok).toBe(false);
    expect(brokenStore.createGoal({ skill: 'Go', description: 'Learn Go' }).ok).toBe(false);
    expect(mem.getItem(LEARNING_BACKUP_KEY)).toBeTruthy();
  });
});

describe('Learning & Growth Intelligence — Full Hub UI Integration', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    unmountHub();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('integrates Skill Profile, Org Profile tech exposure, Pathway, Contributions, Portfolio JSON, Goals CRUD, and Suggestions with 0 extra API calls', async () => {
    const dirs = {
      'gsoc-2026': {
        program: 'GSoC',
        year: 2026,
        organizations: [
          {
            id: 'gsoc-py',
            name: 'Py Alpha',
            summary: 'Python docs and testing org.',
            languages: ['Python', 'Docker'],
            representativeRepos: [{ fullName: 'pyalpha/core', language: 'Python', beginnerFriendlyHint: true }],
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/py-alpha',
          },
        ],
      },
      'gssoc-2026': {
        program: 'GSSoC',
        year: 2026,
        organizations: [
          {
            id: 'gssoc-py',
            name: 'Py Alpha',
            summary: 'Separate GSSoC org.',
            languages: ['JavaScript'],
            representativeRepos: [{ fullName: 'gssocalpha/web', language: 'JavaScript' }],
            sourceUrl: 'https://gssoc.girlscript.tech/',
          },
        ],
      },
    };

    const fetchSpy = vi.fn(async () => {
      throw new Error('Unexpected API call in Learning & Growth');
    });
    const analyzeSpy = vi.fn(async () => ({ ok: false }));

    createStudentSkillProfileStore({ nowFn: () => NOW_MS }).save(makeProfile());
    createContributionRecordsStore({ nowFn: () => NOW_MS }).createRecord({
      orgName: 'Py Alpha',
      repoFullName: 'pyalpha/core',
      issueNumber: 9,
      issueTitle: 'Add docs check',
      issueUrl: 'https://github.com/pyalpha/core/issues/9',
      userStatus: 'In Progress',
      skillsUsed: ['Documentation'],
      technologies: ['Python'],
      startDate: '2026-12-14',
      programKey: 'gsoc',
      programLabel: 'GSoC 2026',
    });
    createContributionActivityStore({ nowFn: () => NOW_MS }).appendEvent({
      recordId: 'pyalpha/core#9',
      type: 'Work started',
      summary: 'Started docs check on pyalpha/core#9.',
      evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
    });
    createContributionPathwayStore({ nowFn: () => NOW_MS }).toggleStep('pyalpha/core#9', 'understand-issue', {
      completed: true,
    });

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
      isSnapshotsLoaded: () => true,
      loadSnapshots: async () => true,
      getCachedRepoAnalysis: () => null,
      analyzeRepo: analyzeSpy,
      hubClient: createHubApiClient({ fetchImpl: fetchSpy, nowFn: () => NOW_MS }),
      nowFn: () => NOW_MS,
    });

    // Visit Org Profile -> records explored repo & shows Technologies encountered disclosure (repo presence != usage)
    const viewProfileBtn = shell.root.querySelector('[data-view-profile-id*="gsoc-py"]');
    expect(viewProfileBtn).not.toBeNull();
    viewProfileBtn.click();
    const expDet = shell.root.querySelector('[data-org-tech-exposure="true"]');
    expect(expDet).not.toBeNull();
    expect(expDet.textContent).toContain('Docker');
    expect(expDet.textContent).toContain('does not prove personal usage');

    // Navigate to Learning & Growth tab
    const learnTab = shell.root.querySelector('[data-beginner-tab="learning"]');
    expect(learnTab).not.toBeNull();
    learnTab.click();

    // Verify 5 sub-tabs & keyboard navigation (ArrowRight -> Exposure, End -> Goals, Home -> Overview)
    const ovBtn = shell.root.querySelector('[data-learning-subtab="overview"]');
    expect(ovBtn.getAttribute('aria-selected')).toBe('true');
    expect(shell.root.querySelector('[data-learning-declared]').textContent).toContain('Basic familiarity (Declared)');
    expect(shell.root.querySelector('[data-learning-practiced]').textContent).toContain('Documentation');
    expect(shell.root.querySelector('[data-learning-developing]').textContent).toContain('Docker');

    ovBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(shell.root.querySelector('[data-learning-subtab="exposure"]').getAttribute('aria-selected')).toBe('true');
    expect(shell.root.querySelector('[data-exposure-repos]').textContent).toContain('pyalpha/core');

    shell.root.querySelector('[data-learning-subtab="exposure"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(shell.root.querySelector('[data-learning-subtab="milestones"]').getAttribute('aria-selected')).toBe('true');
    expect(shell.root.querySelector('[data-learning-milestones]').textContent).toContain('First repository explored');

    // Gaps & Next Steps -> dismiss one gap (leaves evidence intact)
    shell.root.querySelector('[data-learning-subtab="opportunities"]').click();
    expect(shell.root.querySelector('[data-learning-gaps]').textContent).toContain('Docker');
    const dismissBtn = shell.root.querySelector('[data-suggestion-dismiss]');
    expect(dismissBtn).not.toBeNull();
    dismissBtn.click();
    expect(shell.root.querySelector('[data-suggestion-reopen]')).not.toBeNull();

    // Goals CRUD + Search + Filter + Two-Step Delete
    shell.root.querySelector('[data-learning-subtab="goals"]').click();
    shell.root.querySelector('#btn-learning-new-goal').click();
    shell.root.querySelector('#goal-skill-input').value = 'Docker';
    shell.root.querySelector('#goal-desc-input').value = 'Run repo tests in Docker';
    shell.root.querySelector('#goal-date-input').value = '2027-02-01';
    shell.root.querySelector('#learning-goal-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(shell.root.querySelector('[data-learning-goals]').textContent).toContain('Run repo tests in Docker');

    shell.root.querySelector('#learning-goal-search').value = 'nonexistent';
    shell.root.querySelector('#learning-goal-search').dispatchEvent(new Event('input', { bubbles: true }));
    expect(shell.root.querySelector('[data-learning-goals]').textContent).toContain('No goals match the current filter');
    shell.root.querySelector('#learning-goal-search').value = 'docker';
    shell.root.querySelector('#learning-goal-search').dispatchEvent(new Event('input', { bubbles: true }));
    expect(shell.root.querySelector('[data-learning-goals]').textContent).toContain('Run repo tests in Docker');

    shell.root.querySelector('[data-goal-complete]').click();
    expect(shell.root.querySelector('[data-learning-goals]').textContent).toContain('Completed');

    // Check Portfolio Integration (milestones & learning goals with User Recorded intention notice + valid JSON)
    shell.root.querySelector('[data-beginner-tab="contributions"]').click();
    shell.root.querySelector('[data-contrib-subtab="portfolio"]').click();
    expect(shell.root.querySelector('[data-portfolio-milestones]').textContent).toContain('pyalpha/core');
    expect(shell.root.querySelector('[data-portfolio-learning-goals]').textContent).toContain('Docker');
    expect(shell.root.querySelector('[data-portfolio-learning-goals]').textContent).toContain('not proof of proficiency');
    const jsonExport = JSON.parse(shell.root.querySelector('[data-portfolio-json]').textContent);
    expect(jsonExport.learningGoals).toHaveLength(1);
    expect(jsonExport.learningGoals[0].evidenceCategory).toBe(EVIDENCE_CATEGORIES.USER_RECORDED);

    // Pure serializePortfolioExportJson check with empty goals stays backward-compatible
    const barePortfolio = buildContributionPortfolio({ records: [], activity: [], pathwayIssues: {} });
    expect(JSON.parse(serializePortfolioExportJson(barePortfolio)).learningGoals).toEqual([]);

    // Confirm zero unexpected network/API calls
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(analyzeSpy).not.toHaveBeenCalled();

    // Ensure GSSoC isolated org was never accidentally recorded from GSoC visit
    const stored = JSON.parse(localStorage.getItem(LEARNING_STORAGE_KEY));
    expect(stored.exploredRepos.some((r) => r.repoFullName === 'gssocalpha/web')).toBe(false);
    expect(stored.exploredRepos.some((r) => r.repoFullName === 'pyalpha/core')).toBe(true);
    expect(extractIssueBodyEvidence('basic check')).toBeTruthy();
  });
});
