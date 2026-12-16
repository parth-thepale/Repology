/**
 * Dedicated GSoC & GSSoC Beginner-First Discovery View (`/hub/programs/beginner`).
 * Strictly scoped to GSoC and GSSoC; does not alter general Hub `/hub/repos` or `/hub/issues`.
 * - Zero API calls on load, org browsing, filtering, or pinning.
 * - Exactly 1 REST `/api/hub/issues` request per explicit "Find Beginner Issues" click (no N+1).
 */

import { defaultHubClient } from './hub-api.js';
import {
  ASSESSMENT_CONFIDENCE,
  BEGINNER_SUITABILITY,
  INTAKE_STATUS,
  ISSUE_DUPLICATE_STATUS,
  ISSUE_FRESHNESS,
  ORG_DIFFICULTY_LEVELS,
  SEASON_STATUS,
  applyInspectedRepoAssessment,
  buildGSoCGSSoCSuitabilityEntries,
  createBeginnerPinStore,
  evaluateBeginnerIssueBatch,
  evaluateOrganizationAssessment,
  filterEvaluatedIssues,
  filterSuitabilityEntries,
  getBeginnerSeasonSummary,
} from './beginner-discovery.js';
import { buildOrganisationReadinessProfile } from './org-intelligence.js';
import {
  CONTRIBUTION_INTERESTS,
  EXPERIENCE_LEVELS,
  FRAMEWORKS_AND_TECHS,
  PROGRAMMING_LANGUAGES,
  SKILL_MATCH_STATUS,
  SKILL_TIERS,
  compareBySkillMatch,
  createEmptySkillProfile,
  createStudentSkillProfileStore,
  hasConfiguredSkillProfile,
  matchIssueWithProfile,
  matchOrganizationWithProfile,
  matchesSkillFilter,
} from './skill-matching.js';
import {
  BEFORE_START_STATUS,
  CONTRIBUTION_READINESS,
  buildGuidedContributionPathway,
  createContributionPathwayStore,
} from './contribution-pathway.js';
import {
  ACTIVITY_EVENT_TYPES,
  CONTRIBUTION_STATUSES,
  EVIDENCE_CATEGORIES,
  PR_VERIFICATION_STATUS,
  addIssueToContributions,
  applyPullRequestVerification,
  buildContributionPortfolio,
  computeContributionOverview,
  createContributionActivityStore,
  createContributionPortfolioStore,
  createContributionRecordsStore,
  mapStatusChangeToActivityEvent,
  serializePortfolioExportJson,
  verifyContributionPullRequest,
} from './contribution-tracking.js';
import {
  LEARNING_EVIDENCE_TYPES,
  LEARNING_GAP_STATUS,
  LEARNING_GOAL_STATUSES,
  analyzeLearningGaps,
  buildLearningEvidenceModel,
  buildLearningMilestones,
  buildLearningRecommendations,
  createLearningGrowthStore,
} from './learning-growth.js';
import {
  APPLICATION_STATUSES,
  ORG_RESEARCH_STATUSES,
  PREPARATION_STAGES,
  PROJECT_INTEREST_STATUSES,
  PROJECT_RESEARCH_STATUSES,
  PROPOSAL_SECTIONS,
  REVIEW_FINDING_STATUSES,
  WORKSPACE_PROGRAM_STATUSES,
  createProgramWorkspaceStore,
  evaluateProposalCompleteness,
  exportProposalJson,
  exportProposalMarkdown,
  formatDeadlineDisplay,
  makeWorkspaceKey,
  resolveProgramWorkspaceMeta,
} from './program-workspace.js';
import {
  areProgramSnapshotsLoaded,
  ensureProgramDirectoriesLoaded,
  getDirectoryForProgram,
  getProgramFreshnessMeta,
} from './programs-directories.js';
import {
  renderHubEmptyState,
  renderHubErrorState,
  renderHubLoadingState,
  renderHubRateLimitState,
} from './hub-states.js';
import { formatDate, sanitizeExternalUrl } from '../core/formatters.js';

const PAGE_SIZE = 18;
const REPO_SLUG_RE = /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?\/[A-Za-z0-9_.-]+$/;
const DIFFICULTY_DIMENSION_ROWS = [
  ['technologyDifficulty', 'Technology difficulty'],
  ['codebaseComplexity', 'Codebase complexity'],
  ['contributionDifficulty', 'Contribution difficulty'],
  ['documentationReadiness', 'Documentation readiness'],
  ['beginnerIssueAvailability', 'Beginner issue availability'],
  ['overallSuitability', 'Overall beginner suitability'],
];

function makeBadge(label, tone = 'default') {
  const span = document.createElement('span');
  const toneClass =
    tone === 'nominal'
      ? 'badge-tag-nominal'
      : tone === 'warning'
        ? 'badge-tag-warning'
        : tone === 'critical'
          ? 'badge-tag-critical'
          : tone === 'info'
            ? 'badge-tag-info'
            : '';
  span.className = toneClass ? `badge-tag ${toneClass}` : 'badge-tag';
  span.textContent = label;
  return span;
}

function difficultyTone(diff) {
  if (diff === 'Easy') return 'nominal';
  if (diff === 'Medium') return 'warning';
  if (diff === 'Hard') return 'critical';
  return 'default';
}

function confidenceTone(conf) {
  if (conf === ASSESSMENT_CONFIDENCE.VERIFIED) return 'nominal';
  if (conf === ASSESSMENT_CONFIDENCE.ESTIMATED) return 'warning';
  return 'default';
}

function suitabilityTone(suit) {
  if (suit === BEGINNER_SUITABILITY.SUITABLE) return 'nominal';
  if (suit === BEGINNER_SUITABILITY.REVIEW_NEEDED) return 'warning';
  if (suit === BEGINNER_SUITABILITY.NOT_SUITABLE) return 'critical';
  return 'default';
}

function freshnessTone(status) {
  if (status === ISSUE_FRESHNESS.FRESH) return 'nominal';
  if (status === ISSUE_FRESHNESS.AGING) return 'warning';
  if (status === ISSUE_FRESHNESS.STALE) return 'critical';
  return 'default';
}

function duplicateTone(status) {
  if (status === ISSUE_DUPLICATE_STATUS.VERIFIED_DUPLICATE) return 'critical';
  if (status === ISSUE_DUPLICATE_STATUS.LIKELY_DUPLICATE) return 'warning';
  if (status === ISSUE_DUPLICATE_STATUS.RELATED) return 'info';
  return 'default';
}

function intakeStatusTone(status) {
  if (status === INTAKE_STATUS.VERIFIED) return 'nominal';
  if (status === INTAKE_STATUS.HISTORICAL) return 'info';
  if (status === INTAKE_STATUS.ESTIMATED) return 'warning';
  return 'default';
}

function seasonStatusTone(status) {
  if (status === SEASON_STATUS.CURRENT) return 'nominal';
  if (status === SEASON_STATUS.HISTORICAL) return 'info';
  if (status === SEASON_STATUS.ANNOUNCED) return 'info';
  if (status === SEASON_STATUS.SOURCE_ERROR) return 'critical';
  return 'warning';
}

function skillMatchTone(status) {
  if (status === SKILL_MATCH_STATUS.STRONG) return 'nominal';
  if (status === SKILL_MATCH_STATUS.PARTIAL) return 'info';
  if (status === SKILL_MATCH_STATUS.LEARNING) return 'warning';
  if (status === SKILL_MATCH_STATUS.NOT_RECOMMENDED) return 'critical';
  return 'default';
}

function readinessTone(status) {
  if (status === CONTRIBUTION_READINESS.READY) return 'nominal';
  if (status === CONTRIBUTION_READINESS.PREPARATION_NEEDED) return 'warning';
  if (status === CONTRIBUTION_READINESS.NOT_ACTIONABLE) return 'critical';
  return 'default';
}

function beforeStartTone(status) {
  if (status === BEFORE_START_STATUS.VERIFIED) return 'nominal';
  if (status === BEFORE_START_STATUS.NEEDS_ATTENTION) return 'warning';
  return 'default';
}

function evidenceCategoryTone(cat) {
  if (cat === EVIDENCE_CATEGORIES.GITHUB_VERIFIED) return 'nominal';
  if (cat === EVIDENCE_CATEGORIES.USER_RECORDED) return 'info';
  return 'warning';
}

function prVerificationTone(cls) {
  if (cls === PR_VERIFICATION_STATUS.VERIFIED_MERGED) return 'nominal';
  if (cls === PR_VERIFICATION_STATUS.VERIFIED_OPEN) return 'info';
  if (cls === PR_VERIFICATION_STATUS.VERIFIED_CLOSED) return 'critical';
  if (cls === PR_VERIFICATION_STATUS.INVALID_REFERENCE) return 'critical';
  if (cls === PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE) return 'warning';
  return 'default';
}

function contributionStatusTone(st) {
  if (st === 'Merged') return 'nominal';
  if (st === 'PR Submitted' || st === 'In Review' || st === 'Preparing' || st === 'In Progress') return 'info';
  if (st === 'Changes Requested') return 'warning';
  if (st === 'Closed Without Merge' || st === 'Abandoned') return 'critical';
  return 'default';
}

function learningEvidenceTone(evType) {
  if (evType === LEARNING_EVIDENCE_TYPES.GITHUB_VERIFIED) return 'nominal';
  if (evType === LEARNING_EVIDENCE_TYPES.PR_SUBMITTED || evType === LEARNING_EVIDENCE_TYPES.PRACTICED) return 'info';
  if (evType === LEARNING_EVIDENCE_TYPES.DECLARED || evType === LEARNING_EVIDENCE_TYPES.ENCOUNTERED) return 'warning';
  return 'default';
}

function learningGapTone(cls) {
  if (cls === LEARNING_GAP_STATUS.PRACTICE_RECOMMENDED) return 'warning';
  if (cls === LEARNING_GAP_STATUS.ENCOUNTERED_NOT_PRACTICED) return 'info';
  return 'default';
}

function learningGoalTone(st) {
  if (st === 'Completed') return 'nominal';
  if (st === 'In Progress') return 'info';
  if (st === 'Paused') return 'warning';
  return 'default';
}

function workspaceStatusTone(st) {
  if (st === WORKSPACE_PROGRAM_STATUSES.APPLICATIONS_OPEN) return 'nominal';
  if (st === WORKSPACE_PROGRAM_STATUSES.ANNOUNCED) return 'info';
  if (st === WORKSPACE_PROGRAM_STATUSES.HISTORICAL || st === WORKSPACE_PROGRAM_STATUSES.APPLICATIONS_CLOSED) return 'warning';
  return 'default';
}

function reviewFindingTone(st) {
  if (st === REVIEW_FINDING_STATUSES.COMPLETE) return 'nominal';
  if (st === REVIEW_FINDING_STATUSES.NEEDS_ATTENTION) return 'warning';
  if (st === REVIEW_FINDING_STATUSES.MISSING) return 'critical';
  return 'default';
}

function extractAnalysisTechTags(analysisData) {
  if (!analysisData || typeof analysisData !== 'object') return [];
  const langs = analysisData.languages && typeof analysisData.languages === 'object' ? Object.keys(analysisData.languages) : [];
  const manifest =
    analysisData.depData?.manifestType &&
    analysisData.depData.manifestType !== 'none' &&
    !String(analysisData.depData.manifestType).startsWith('malformed')
      ? [String(analysisData.depData.manifestType)]
      : [];
  return [...new Set([...langs, ...manifest].map((t) => String(t || '').trim()).filter(Boolean))].slice(0, 16);
}

const SKILL_MATCH_FILTER_OPTIONS = [
  { value: 'all', label: 'All match levels' },
  { value: 'strong', label: 'Strong Match only' },
  { value: 'strong-partial', label: 'Strong & Partial Matches' },
  { value: 'learning', label: 'Learning Opportunity' },
  { value: 'insufficient', label: 'Not Enough Information' },
  { value: 'hide-not-recommended', label: 'Hide Not Recommended' },
];

function summarizeSkillProfile(profile) {
  if (!hasConfiguredSkillProfile(profile)) return '';
  const exp = EXPERIENCE_LEVELS.find((e) => e.id === profile.experienceLevel)?.label || 'Set';
  const parts = [`Experience: ${exp}`];
  const known = [...(profile.languages?.known || []), ...(profile.frameworks?.known || [])];
  const familiar = [...(profile.languages?.familiar || []), ...(profile.frameworks?.familiar || [])];
  const learning = [
    ...(profile.languages?.learning || []),
    ...(profile.frameworks?.learning || []),
    ...(profile.interests?.learning || []),
  ];
  const interests = profile.interests?.known || [];
  if (known.length > 0) parts.push(`Know: ${known.join(', ')}`);
  if (familiar.length > 0) parts.push(`Basic: ${familiar.join(', ')}`);
  if (learning.length > 0) parts.push(`Learn: ${learning.join(', ')}`);
  if (interests.length > 0) parts.push(`Interests: ${interests.join(', ')}`);
  return parts.join(' · ');
}

function appendSkillMatchBreakdown(container, matchResult) {
  if (!container || !matchResult) return;
  const rows = [
    ['Why it matches', matchResult.why],
    [
      'Skills you already have',
      matchResult.matchedSkills.length > 0 ? matchResult.matchedSkills.join(', ') : 'None verified in your profile',
    ],
    [
      'Skills needed',
      matchResult.neededSkills.length > 0 ? matchResult.neededSkills.join(', ') : 'None identified',
    ],
    [
      'Skills you could learn',
      matchResult.learnableSkills.length > 0 ? matchResult.learnableSkills.join(', ') : 'None flagged',
    ],
  ];
  if (matchResult.missingEvidence.length > 0) {
    rows.push(['Missing / unverified evidence', matchResult.missingEvidence.join(' ')]);
  }
  if (matchResult.obstacles.length > 0) {
    rows.push(['Obstacles & caveats', matchResult.obstacles.join(' ')]);
  }
  const diff = matchResult.difficultyContext;
  rows.push([
    'Difficulty & confidence (separate)',
    `${diff.difficulty}${diff.score ? ` (${diff.score})` : ''} · Confidence: ${diff.confidence} · ${matchResult.experienceNote}`,
  ]);

  const ul = document.createElement('ul');
  ul.className = 'hub-program-list hub-skill-breakdown-list';
  for (const [k, v] of rows) {
    const li = document.createElement('li');
    const strong = document.createElement('strong');
    strong.textContent = `${k}: `;
    li.append(strong, document.createTextNode(v));
    ul.appendChild(li);
  }
  container.appendChild(ul);
}

function buildSeasonSummaryStrip(summaries) {
  if (!Array.isArray(summaries) || summaries.length === 0) return null;
  const wrap = document.createElement('div');
  wrap.className = 'hub-beginner-notice';
  wrap.setAttribute('role', 'status');
  wrap.dataset.seasonSummary = 'true';
  const list = document.createElement('div');
  list.className = 'hub-card-actions';
  for (const s of summaries) {
    list.appendChild(makeBadge(`${s.programLabel}: ${s.status}`, seasonStatusTone(s.status)));
  }
  const detail = document.createElement('p');
  detail.textContent = summaries
    .map((s) => `${s.programLabel}: ${s.reason}${s.lastVerified ? ` (Last verified ${formatDate(s.lastVerified)})` : ''}`)
    .join(' ');
  wrap.append(list, detail);
  return wrap;
}

function buildIntakeBreakdownList(intake) {
  const ul = document.createElement('ul');
  ul.className = 'hub-profile-checklist';
  if (!intake) return ul;
  const fields = [
    intake.acceptedStudentSlots,
    intake.acceptedStudents,
    intake.archivedProjectCount,
    intake.historicalParticipation,
    intake.availability,
  ].filter(Boolean);
  for (const field of fields) {
    const li = document.createElement('li');
    li.className = 'hub-profile-check-item';
    const row = document.createElement('div');
    row.className = 'hub-profile-check-head';
    const nameEl = document.createElement('strong');
    nameEl.textContent = field.label;
    row.append(
      nameEl,
      makeBadge(field.status, intakeStatusTone(field.status)),
      makeBadge(`Year: ${field.year}`)
    );
    const valP = document.createElement('p');
    valP.className = 'hub-program-status-reason';
    valP.textContent = `${field.displayValue}. ${field.detail}`;
    li.append(row, valP);
    const srcLink = makeExternalLink(field.sourceUrl, `${field.sourceLabel || 'Official source'} ↗`, 'hub-source-ref-link');
    if (srcLink) li.appendChild(srcLink);
    ul.appendChild(li);
  }
  return ul;
}

function makeExternalLink(href, label, className = 'btn btn-secondary btn-sm') {
  const safe = sanitizeExternalUrl(href, '');
  if (!safe) return null;
  const a = document.createElement('a');
  a.href = safe;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.className = className;
  a.textContent = label;
  return a;
}

function parseInitialParams(search = '') {
  const params = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  const rawProgram = String(params.get('program') || 'all').toLowerCase();
  const rawYear = String(params.get('year') || '2026');
  const rawTab = String(params.get('tab') || 'orgs').toLowerCase();
  const rawSub = String(params.get('sub') || 'records').toLowerCase();
  const rawDiff = String(params.get('difficulty') || 'all').toLowerCase();
  const rawIntake = String(params.get('intake') || 'all').toLowerCase();
  const rawMentorship = String(params.get('mentorship') || 'all').toLowerCase();
  return {
    tab: ['orgs', 'issues', 'pinned', 'profile', 'contributions', 'learning', 'applications'].includes(rawTab) ? rawTab : 'orgs',
    contribSubTab: ['records', 'activity', 'portfolio'].includes(rawSub) ? rawSub : 'records',
    learningSubTab: ['overview', 'exposure', 'milestones', 'opportunities', 'goals'].includes(rawSub) ? rawSub : 'overview',
    appSubTab: ['overview', 'orgs', 'ideas', 'checklist', 'proposals', 'deadlines'].includes(rawSub) ? rawSub : 'overview',
    appProgram: rawProgram === 'gssoc' ? 'gssoc' : 'gsoc',
    appYear: params.get('year') === '2026' ? 2026 : 2027,
    program: ['all', 'gsoc', 'gssoc'].includes(rawProgram) ? rawProgram : 'all',
    year: rawYear === '2027' ? 2027 : 2026,
    difficulty: ['all', 'easy', 'medium', 'hard', 'easy-medium', 'insufficient'].includes(rawDiff) ? rawDiff : 'all',
    language: String(params.get('language') || '').trim(),
    intake: ['all', '5+', '2-4', '1+', 'unavailable', 'verified-intake'].includes(rawIntake) ? rawIntake : 'all',
    mentorship: ['all', 'has-ideas', 'beginner-flag', 'has-docs'].includes(rawMentorship) ? rawMentorship : 'all',
    skillMatch: ['all', 'strong', 'partial', 'strong-partial', 'learning', 'insufficient', 'hide-not-recommended'].includes(
      String(params.get('match') || 'all').toLowerCase()
    )
      ? String(params.get('match') || 'all').toLowerCase()
      : 'all',
    q: String(params.get('q') || '').trim(),
    repo: String(params.get('repo') || '').trim(),
    org: String(params.get('org') || '').trim(),
    issue: String(params.get('issue') || '').trim(),
    sort: ['suitability', 'intake-desc', 'name-asc', 'skill-match'].includes(String(params.get('sort') || ''))
      ? String(params.get('sort'))
      : 'suitability',
  };
}

function buildBeginnerUrl(state) {
  const params = new URLSearchParams();
  if (state.tab && state.tab !== 'orgs') params.set('tab', state.tab);
  if (state.program && state.program !== 'all') params.set('program', state.program);
  if (state.year && state.year !== 2026) params.set('year', String(state.year));
  if (state.difficulty && state.difficulty !== 'all') params.set('difficulty', state.difficulty);
  if (state.language) params.set('language', state.language);
  if (state.intake && state.intake !== 'all') params.set('intake', state.intake);
  if (state.mentorship && state.mentorship !== 'all') params.set('mentorship', state.mentorship);
  if (state.skillMatch && state.skillMatch !== 'all') params.set('match', state.skillMatch);
  if (state.q) params.set('q', state.q);
  if (state.sort && state.sort !== 'suitability') params.set('sort', state.sort);
  if (state.selectedRepo) params.set('repo', state.selectedRepo);
  if (state.selectedOrgId) params.set('org', state.selectedOrgId);
  if (state.selectedIssueId) params.set('issue', state.selectedIssueId);
  if (state.tab === 'contributions' && state.contribSubTab && state.contribSubTab !== 'records') {
    params.set('sub', state.contribSubTab);
  }
  if (state.tab === 'learning' && state.learningSubTab && state.learningSubTab !== 'overview') {
    params.set('sub', state.learningSubTab);
  }
  if (state.tab === 'applications' && state.appSubTab && state.appSubTab !== 'overview') {
    params.set('sub', state.appSubTab);
  }
  const qs = params.toString();
  return qs ? `/hub/programs/beginner?${qs}` : '/hub/programs/beginner';
}

function makeSelect(id, labelText, options, value, parent) {
  const field = document.createElement('label');
  field.className = 'hub-field';
  field.setAttribute('for', id);
  const lbl = document.createElement('span');
  lbl.className = 'hub-field-label';
  lbl.textContent = labelText;
  const select = document.createElement('select');
  select.id = id;
  select.className = 'hub-select';
  for (const optDef of options) {
    const opt = document.createElement('option');
    opt.value = optDef.value;
    opt.textContent = optDef.label;
    select.appendChild(opt);
  }
  select.value = value;
  field.append(lbl, select);
  parent.appendChild(field);
  return select;
}

/**
 * Mounts `/hub/programs/beginner` inside the shared Hub shell.
 */
export function mountHubBeginnerView(
  shell,
  {
    hubClient = defaultHubClient,
    pinStore = createBeginnerPinStore(),
    skillStore = null,
    pathwayStore = null,
    recordsStore = null,
    activityStore = null,
    portfolioStore = null,
    learningStore = null,
    workspaceStore = null,
    verifyPullRequest = null,
    getDirectory = getDirectoryForProgram,
    getFreshnessMeta = getProgramFreshnessMeta,
    currentYear = 2027,
    isSnapshotsLoaded = areProgramSnapshotsLoaded,
    loadSnapshots = ensureProgramDirectoriesLoaded,
    getCachedRepoAnalysis = null,
    listCachedRepoAnalyses = null,
    analyzeRepo = null,
    search = '',
    onSyncHubUrl,
    onNavigateCore,
    onInspectRepo,
    nowFn = () => Date.now(),
  } = {}
) {
  const viewAbort = new AbortController();
  const { signal } = viewAbort;
  let issueReqAbort = null;
  let issueSeq = 0;
  let profileAbort = null;
  let profileSeq = 0;
  const inspectedAnalysisByRepo = new Map();
  const externalCacheRefs = new Map();
  const observedExternalKeys = new Set();
  const explicitInspectionByRepo = new Map();
  let profileLoading = false;
  let profileInspectTarget = '';
  let profileError = null;

  function hasFullAnalysisData(data) {
    return Boolean(
      data &&
        typeof data === 'object' &&
        (data.metadata || Array.isArray(data.treeEntries) || typeof data.readmeText === 'string' || data.files)
    );
  }

  function getAnalysisVersionToken(data) {
    if (!hasFullAnalysisData(data)) return 'none';
    const fetchedAt = data.fetchedAt || data.metadata?.pushed_at || '';
    const sha = data.commitSha || data.snapshotSha || data.sha || '';
    const archived = data.metadata?.archived === true ? '1' : data.metadata?.archived === false ? '0' : 'u';
    const treeLen = Array.isArray(data.treeEntries) ? data.treeEntries.length : -1;
    const readmeLen = typeof data.readmeText === 'string' ? data.readmeText.length : -1;
    const filesCount = data.files && typeof data.files === 'object' ? Object.keys(data.files).length : -1;
    return `${fetchedAt}|${sha}|${archived}|${treeLen}|${readmeLen}|${filesCount}|${Boolean(data.isPartial)}|${Boolean(data.isIncompleteTree)}`;
  }

  const init = parseInitialParams(search);
  const state = {
    tab: init.tab,
    program: init.program,
    year: init.year,
    difficulty: init.difficulty,
    language: init.language,
    intake: init.intake,
    mentorship: init.mentorship,
    skillMatch: init.skillMatch,
    q: init.q,
    sort: init.sort,
    visibleLimit: PAGE_SIZE,
    selectedRepo: init.repo,
    selectedOrgId: init.org,
    selectedIssueId: init.issue || '',
    contribSubTab: init.contribSubTab || 'records',
    learningSubTab: init.learningSubTab || 'overview',
    learningGoalSearch: '',
    learningGoalStatusFilter: 'all',
    appSubTab: init.appSubTab || 'overview',
    appProgram: init.appProgram || 'gsoc',
    appYear: init.appYear || 2027,
    contribSearch: '',
    contribOrgFilter: 'all',
    contribRepoFilter: 'all',
    contribStatusFilter: 'all',
    contribVerificationFilter: 'all',
    issueCategory: 'all',
    issueUnassigned: true,
    issueSourceFilter: 'all',
    issueDifficultyFilter: 'all',
    issueConfidenceFilter: 'all',
    issueFreshnessFilter: 'all',
    issueActionabilityFilter: 'all',
    issueSkillMatchFilter: 'all',
    issueSort: 'recommended',
  };

  const activeSkillStore = skillStore || createStudentSkillProfileStore({ nowFn });
  const initialSkillLoad = activeSkillStore.load();
  let studentSkillProfile = initialSkillLoad.profile;
  let skillStorageNotice = initialSkillLoad.warning || initialSkillLoad.error || '';

  const activePathwayStore = pathwayStore || createContributionPathwayStore({ nowFn });
  let pathwayTarget = null;
  let pathwayReturnTab = init.tab === 'pinned' ? 'pinned' : init.tab === 'orgs' ? 'orgs' : 'issues';
  let pathwayStorageNotice = '';
  let pathwayRevalidating = false;
  let pathwayRevalidateError = null;
  let pathwayDocsLoading = false;
  let pathwayDocsError = null;
  let pathwayAbort = null;
  let pathwaySeq = 0;

  const activeRecordsStore = recordsStore || createContributionRecordsStore({ nowFn });
  const activeActivityStore = activityStore || createContributionActivityStore({ nowFn });
  const activePortfolioStore = portfolioStore || createContributionPortfolioStore({ nowFn });
  let contribEditingId = '';
  let contribShowForm = false;
  let contribFormDraft = null;
  let contribConfirmDeleteId = '';
  let contribFeedback = '';
  let contribFeedbackIsError = false;
  let contribVerifyLoadingId = '';
  let contribActivityRecordFilter = 'all';
  let contribActivityCategoryFilter = 'all';
  let contribPortfolioCopyFeedback = '';

  const activeLearningStore = learningStore || createLearningGrowthStore({ nowFn });
  const recordedExploredTokenByRepo = new Map();
  let learningEditingGoalId = '';
  let learningShowGoalForm = false;
  let learningGoalDraft = null;
  let learningConfirmDeleteGoalId = '';
  let learningConfirmClear = false;
  let learningFeedback = '';
  let learningFeedbackIsError = false;

  const activeWorkspaceStore = workspaceStore || createProgramWorkspaceStore({ nowFn });
  let appFeedback = '';
  let appFeedbackIsError = false;
  let appConfirmClear = false;
  let appShowIdeaForm = false;
  let appEditingIdeaId = '';
  let appConfirmDeleteIdeaId = '';
  let appActiveProposalId = '';
  let appShowProposalPreview = false;
  let appConfirmDeleteProposalId = '';
  let appEditingOrgId = '';
  let appEditingOrgRepos = null;
  let appRenameProposalDraft = '';
  let appProfileSaveFeedback = '';

  const PROPOSAL_AUTOSAVE_DEBOUNCE_MS = 600;
  let proposalAutosaveTimer = null;
  let proposalEditSeq = 0;
  let proposalSavedSeq = 0;
  let proposalSaveStatus = 'saved';
  let proposalSaveError = '';
  let proposalEditorDraft = null;
  let proposalUnsavedDraftOverride = null;
  let appConfirmRestoreVersionId = '';

  const clearProposalAutosaveTimer = () => {
    if (proposalAutosaveTimer !== null) {
      clearTimeout(proposalAutosaveTimer);
      proposalAutosaveTimer = null;
    }
  };

  const hasUnsavedProposalChanges = () =>
    Boolean(proposalEditorDraft && (proposalEditSeq !== proposalSavedSeq || proposalSaveStatus === 'failed' || proposalSaveStatus === 'unsaved'));

  const renderProposalSaveBadge = (status = proposalSaveStatus, err = proposalSaveError) => {
    const el = contentHost.querySelector('#proposal-autosave-status');
    if (!el) return;
    const label =
      status === 'saving'
        ? 'Saving'
        : status === 'unsaved'
          ? 'Unsaved Changes'
          : status === 'failed'
            ? `Save Failed${err ? `: ${err}` : ''}`
            : 'Saved';
    const tone =
      status === 'saving'
        ? 'info'
        : status === 'unsaved'
          ? 'warning'
          : status === 'failed'
            ? 'critical'
            : 'nominal';
    el.replaceChildren(makeBadge(label, tone));
  };

  const flushProposalAutosave = ({ force = false, silent = false } = {}) => {
    clearProposalAutosaveTimer();
    const ctrl = proposalEditorDraft;
    if (!ctrl) return { ok: true, skipped: true };
    if (!force && proposalEditSeq === proposalSavedSeq && proposalSaveStatus !== 'failed') {
      return { ok: true, skipped: true };
    }
    const targetSeq = proposalEditSeq;
    const targetDraftId = ctrl.draftId;
    const payload = ctrl.readPayload();
    proposalSaveStatus = 'saving';
    if (!silent) renderProposalSaveBadge('saving');
    if (proposalEditorDraft !== ctrl || targetSeq < proposalSavedSeq) {
      return { ok: true, stale: true };
    }
    const res = activeWorkspaceStore.updateProposal(targetDraftId, payload);
    if (!res?.ok) {
      proposalSaveStatus = 'failed';
      proposalSaveError = res?.error || 'Could not save proposal draft to browser storage.';
      proposalUnsavedDraftOverride = { draftId: targetDraftId, ...payload };
      if (!silent) renderProposalSaveBadge('failed', proposalSaveError);
      return { ok: false, error: proposalSaveError };
    }
    // Never overwrite status if a newer edit bumped proposalEditSeq during write
    if (targetSeq >= proposalEditSeq) {
      proposalSavedSeq = targetSeq;
      proposalSaveStatus = 'saved';
      proposalSaveError = '';
      proposalUnsavedDraftOverride = null;
      if (!silent) {
        renderProposalSaveBadge('saved');
        ctrl.onAfterSave?.(res.proposal);
      }
    }
    return { ok: true, proposal: res.proposal };
  };

  const scheduleProposalAutosave = (ctrl) => {
    proposalEditorDraft = ctrl;
    proposalEditSeq += 1;
    proposalSaveStatus = 'unsaved';
    proposalSaveError = '';
    renderProposalSaveBadge('unsaved');
    clearProposalAutosaveTimer();
    const scheduledSeq = proposalEditSeq;
    const scheduledDraftId = ctrl.draftId;
    proposalAutosaveTimer = setTimeout(() => {
      proposalAutosaveTimer = null;
      if (!proposalEditorDraft || proposalEditorDraft.draftId !== scheduledDraftId || scheduledSeq !== proposalEditSeq) {
        return;
      }
      flushProposalAutosave({ force: true });
    }, PROPOSAL_AUTOSAVE_DEBOUNCE_MS);
  };

  const snapshotUnsavedProposalBeforeRerender = () => {
    if (proposalEditorDraft && hasUnsavedProposalChanges()) {
      proposalUnsavedDraftOverride = {
        draftId: proposalEditorDraft.draftId,
        ...proposalEditorDraft.readPayload(),
      };
    }
  };

  const resetUnsavedProposalState = () => {
    clearProposalAutosaveTimer();
    proposalEditorDraft = null;
    proposalUnsavedDraftOverride = null;
    proposalEditSeq = 0;
    proposalSavedSeq = 0;
    proposalSaveStatus = 'saved';
    proposalSaveError = '';
  };

  const flushBeforeLeaveProposal = () => {
    if (!proposalEditorDraft) return true;
    const res = flushProposalAutosave();
    if (!res.ok) {
      appFeedback = `Save Failed: ${res.error} Unsaved changes were kept in this editor.`;
      appFeedbackIsError = true;
      renderProposalSaveBadge('failed', res.error);
      let fb = contentHost.querySelector('#workspace-feedback-banner');
      if (!fb) {
        fb = document.createElement('div');
        fb.id = 'workspace-feedback-banner';
        fb.className = 'hub-beginner-feedback';
        fb.setAttribute('role', 'status');
        contentHost.querySelector('.hub-workspace-view')?.prepend(fb);
      }
      fb.replaceChildren(makeBadge('Error', 'critical'), (() => {
        const sp = document.createElement('span');
        sp.textContent = appFeedback;
        return sp;
      })());
      return false;
    }
    clearProposalAutosaveTimer();
    proposalEditorDraft = null;
    return true;
  };

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener(
      'pagehide',
      () => {
        if (proposalEditorDraft) flushProposalAutosave({ silent: true });
      },
      { signal }
    );
    window.addEventListener(
      'beforeunload',
      (e) => {
        if (!hasUnsavedProposalChanges()) return;
        const res = flushProposalAutosave({ silent: true });
        if (!res.ok) {
          e.preventDefault();
          e.returnValue = '';
        }
      },
      { signal }
    );
  }

  const trackExploredRepo = (repoFullName, entry = null, analysisData = null, extraTechs = []) => {
    const cleanRepo = String(repoFullName || '').trim();
    if (!cleanRepo || !cleanRepo.includes('/')) return;
    const techs = [
      ...new Set(
        [
          ...(Array.isArray(extraTechs) ? extraTechs : []),
          ...(Array.isArray(entry?.languages) ? entry.languages : []),
          ...extractAnalysisTechTags(analysisData),
        ]
          .map((t) => String(t || '').trim())
          .filter(Boolean)
      ),
    ].slice(0, 16);
    const token = `${cleanRepo.toLowerCase()}|${techs.slice().sort().join(',')}`;
    if (recordedExploredTokenByRepo.get(cleanRepo.toLowerCase()) === token) return;
    recordedExploredTokenByRepo.set(cleanRepo.toLowerCase(), token);
    activeLearningStore.recordExploredRepo({
      repoFullName: cleanRepo,
      orgName: entry?.name || '',
      programKey: entry?.programKey || entry?.program || '',
      programLabel: entry?.programLabel || '',
      technologies: techs,
    });
  };

  let snapshotLoading = false;
  let snapshotError = false;
  let rawIssueResults = [];
  let issueMeta = null;
  let issueHasSearched = false;
  let issueFromClientCache = false;
  let issueIsStaleFallback = false;
  let issueSearchRepoKey = '';
  let committedIssueRepo = '';
  let issueSearchIncludedAllStates = false;
  const lastValidatedByRepo = new Map();
  let storageFeedback = '';

  const announce = (msg) => {
    if (shell && typeof shell.announce === 'function') shell.announce(msg);
  };

  const syncUrl = () => {
    if (typeof onSyncHubUrl === 'function') {
      onSyncHubUrl(buildBeginnerUrl(state), { replace: true });
    }
  };

  const cancelProfileRequest = () => {
    profileSeq += 1;
    if (profileAbort) {
      profileAbort.abort();
      profileAbort = null;
    }
    profileLoading = false;
  };

  const cancelIssueRequest = () => {
    issueSeq += 1;
    if (issueReqAbort) {
      issueReqAbort.abort();
      issueReqAbort = null;
    }
    hubClient.cancelLane?.('program-beginner-issues');
  };

  const cancelPathwayRequest = () => {
    pathwaySeq += 1;
    if (pathwayAbort) {
      pathwayAbort.abort();
      pathwayAbort = null;
    }
    pathwayRevalidating = false;
    pathwayDocsLoading = false;
  };

  function findOrgEntryForIssue(repoFullName, preferredProgramLabel = '') {
    if (!repoFullName || !isSnapshotsLoaded()) return null;
    const repoLower = String(repoFullName).trim().toLowerCase();
    const progFilter = String(preferredProgramLabel || '').toLowerCase();
    const candidates = [...getLoadedEntries(2026), ...getLoadedEntries(2027)].filter((e) => {
      if (!e) return false;
      if (progFilter.includes('gssoc') && (e.programKey || e.program) !== 'gssoc') return false;
      if (progFilter.includes('gsoc') && !progFilter.includes('gssoc') && (e.programKey || e.program) !== 'gsoc') return false;
      const matchesPrimary = e.primaryRepoFullName && e.primaryRepoFullName.toLowerCase() === repoLower;
      const matchesRep =
        Array.isArray(e.representativeRepos) &&
        e.representativeRepos.some((r) => String(r?.fullName || '').toLowerCase() === repoLower);
      return matchesPrimary || matchesRep;
    });
    return candidates[0] || null;
  }

  function parseIssueSlugId(issueId) {
    const raw = String(issueId || '').trim();
    const hashIdx = raw.lastIndexOf('#');
    if (hashIdx <= 0) return { repoFullName: state.selectedRepo || '', number: null, htmlUrl: '' };
    const repoFullName = raw.slice(0, hashIdx);
    const numStr = raw.slice(hashIdx + 1);
    const number = /^\d+$/.test(numStr) ? Number(numStr) : null;
    const [owner, repo] = repoFullName.split('/');
    const htmlUrl =
      owner && repo && number !== null
        ? `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${number}`
        : '';
    return { repoFullName, number, htmlUrl };
  }

  function openIssuePathway({
    issueEval,
    rawIssue = null,
    pinnedItem = null,
    orgEntry = null,
    sourceTab = state.tab,
  } = {}) {
    if (!issueEval?.id) return;
    cancelProfileRequest();
    cancelPathwayRequest();
    pathwayStorageNotice = '';
    pathwayRevalidateError = null;
    pathwayDocsError = null;
    pathwayReturnTab =
      sourceTab === 'pinned'
        ? 'pinned'
        : sourceTab === 'orgs'
          ? 'orgs'
          : sourceTab === 'contributions'
            ? 'contributions'
            : sourceTab === 'learning'
              ? 'learning'
              : 'issues';
    pathwayTarget = {
      issueId: issueEval.id,
      issueEval,
      rawIssue,
      pinnedItem,
      orgEntry,
    };
    state.selectedIssueId = issueEval.id;
    syncUrl();
    renderActiveTab();
  }

  function resolveActivePathwayContext() {
    const issueId = String(state.selectedIssueId || '').trim();
    if (!issueId) return null;
    const targetLower = issueId.toLowerCase();
    const pinnedItem = pinStore.list().items.find((p) => p.kind === 'issue' && String(p.id || '').toLowerCase() === targetLower) || pathwayTarget?.pinnedItem || null;
    const fallbackSlug = parseIssueSlugId(issueId);
    const baseRepo =
      (pathwayTarget?.issueId?.toLowerCase() === targetLower ? pathwayTarget.issueEval?.repoFullName : '') ||
      pinnedItem?.repoFullName ||
      fallbackSlug.repoFullName ||
      '';
    const repoKey = baseRepo.toLowerCase();
    const snapshot = repoKey ? lastValidatedByRepo.get(repoKey) : null;

    let rawIssue =
      (pathwayTarget?.issueId?.toLowerCase() === targetLower ? pathwayTarget.rawIssue : null) ||
      rawIssueResults.find((r) => String(r?.id || `${r?.repository?.fullName || state.selectedRepo}#${r?.number}`).toLowerCase() === targetLower) ||
      snapshot?.rawItemsById?.get(issueId) ||
      null;
    let issueEval = null;

    const effectiveRepo = rawIssue?.repository?.fullName || baseRepo;
    const repoMeta = effectiveRepo ? findRepoMeta(effectiveRepo) : null;
    const repoAnalysis = effectiveRepo ? getCachedRepoData(effectiveRepo) : null;
    const orgEntry =
      (pathwayTarget?.issueId?.toLowerCase() === targetLower ? pathwayTarget.orgEntry : null) ||
      findOrgEntryForIssue(effectiveRepo, pinnedItem?.programLabel || state.program);

    if (rawIssue) {
      issueEval =
        evaluateBeginnerIssueBatch([rawIssue], () => ({ repoMeta, repoAnalysis }), { nowMs: nowFn() })[0] || null;
    } else if (snapshot?.itemsById?.get(issueId)) {
      issueEval = snapshot.itemsById.get(issueId);
    } else if (pathwayTarget?.issueId?.toLowerCase() === targetLower && pathwayTarget.issueEval) {
      const baseEv = pathwayTarget.issueEval;
      if (repoAnalysis?.metadata?.archived === true && baseEv.repoArchiveStatus !== 'archived') {
        issueEval = {
          ...baseEv,
          repoArchiveStatus: 'archived',
          isActionable: false,
          availabilityStatus: 'Archived Repo',
          actionabilityReason: 'Repository is archived on GitHub; new contributions are not accepted.',
          beginnerSuitability: BEGINNER_SUITABILITY.NOT_SUITABLE,
        };
      } else {
        issueEval = baseEv;
      }
    } else {
      const isArchived = repoAnalysis?.metadata?.archived === true || pinnedItem?.repoArchiveStatus === 'archived';
      const archiveStatus = isArchived
        ? 'archived'
        : repoAnalysis?.metadata?.archived === false
          ? 'active'
          : pinnedItem?.repoArchiveStatus || 'unknown';
      issueEval = {
        id: issueId,
        number: fallbackSlug.number ?? '',
        title: pinnedItem?.title || (fallbackSlug.number ? `Issue #${fallbackSlug.number}` : issueId),
        htmlUrl: pinnedItem?.url || fallbackSlug.htmlUrl || '',
        repoFullName: effectiveRepo,
        programLabel: pinnedItem?.programLabel || orgEntry?.programLabel || 'GSoC/GSSoC',
        state: 'OPEN',
        isUnassigned: true,
        assignmentKnown: false,
        isActionable: !isArchived,
        availabilityStatus: isArchived ? 'Archived Repo' : 'Unverified',
        actionabilityReason: isArchived
          ? 'Repository is archived on GitHub; new contributions are not accepted.'
          : 'Live issue state is not loaded in this session yet.',
        repoArchiveStatus: archiveStatus,
        difficulty: pinnedItem?.difficulty || 'Unknown',
        difficultyScore: pinnedItem?.difficultyScore ?? null,
        confidence: isArchived ? ASSESSMENT_CONFIDENCE.VERIFIED : ASSESSMENT_CONFIDENCE.INSUFFICIENT,
        beginnerSuitability: isArchived ? BEGINNER_SUITABILITY.NOT_SUITABLE : BEGINNER_SUITABILITY.REVIEW_NEEDED,
        bodyStatus: 'unavailable',
        requiredSkills: [],
        prerequisites: { items: ['Read full GitHub issue before starting'], detail: 'Issue description unavailable locally.' },
        taskScope: { label: 'Unknown', referencedFiles: [], matchedFilesInRepo: [], fileCountNote: 'Not evaluated locally.' },
        testingRequirements: { label: 'Unknown' },
        testingRequired: 'Unknown',
        dependencies: { items: [] },
        freshness: { status: 'Unknown', statusLabel: 'Unknown', explanation: 'Updated timestamp unavailable until revalidated.' },
        duplicateInfo: { status: ISSUE_DUPLICATE_STATUS.NONE, reason: 'Duplicate status unavailable until revalidated.' },
        labels: [],
        evidenceLimitations: ['Live GitHub issue payload is not loaded in this session; use Revalidate Issue to check current status.'],
        reasons: [],
      };
    }

    return {
      issueId,
      issueEval,
      rawIssue,
      repoFullName: effectiveRepo,
      repoMeta,
      repoAnalysis,
      orgEntry,
      snapshotValidatedAt: snapshot?.validatedAt || null,
      isStaleFallback: Boolean(snapshot?.isStaleFallback),
    };
  }

  async function revalidatePathwayIssue(repoFullName, issueId) {
    const repo = String(repoFullName || '').trim();
    if (!REPO_SLUG_RE.test(repo)) return;
    cancelPathwayRequest();
    pathwayRevalidateError = null;
    pathwayRevalidating = true;
    const mySeq = pathwaySeq;
    const reqAbort = new AbortController();
    pathwayAbort = reqAbort;
    renderPathwayView();

    const outcome = await hubClient.fetchIssues(
      {
        repo,
        category: 'all',
        unassigned: false,
        perPage: 25,
        sort: 'updated',
      },
      { lane: 'program-beginner-issues', bypassCache: true, signal: reqAbort.signal }
    );

    if (signal.aborted || reqAbort.signal.aborted || mySeq !== pathwaySeq) return;
    pathwayAbort = null;
    pathwayRevalidating = false;

    if (outcome.aborted) return;
    if (!outcome.ok) {
      pathwayRevalidateError = outcome;
      renderPathwayView();
      return;
    }

    const items = Array.isArray(outcome.items)
      ? outcome.items
      : Array.isArray(outcome.data?.items)
        ? outcome.data.items
        : [];
    const meta = outcome.meta || outcome.data?.meta || null;
    const isStaleFallback = Boolean(outcome.isStaleFallback || meta?.cache === 'L1_STALE_FALLBACK');
    const repoKey = repo.toLowerCase();
    const repoMeta = findRepoMeta(repo);
    const repoAnalysis = getCachedRepoData(repo);
    const validatedItems = new Map();
    const rawItemsById = new Map();
    for (const r of items) {
      const id = String(r?.id || `${r?.repository?.fullName || repo}#${r?.number}`);
      rawItemsById.set(id, r);
    }
    const evaluatedSnapshot = evaluateBeginnerIssueBatch(
      items,
      (rawItem) => ({
        repoMeta: repoMeta || findRepoMeta(rawItem?.repository?.fullName),
        repoAnalysis,
      }),
      { nowMs: nowFn() }
    );
    for (const ev of evaluatedSnapshot) {
      validatedItems.set(ev.id, ev);
    }
    lastValidatedByRepo.set(repoKey, {
      validatedAt: meta?.generatedAt || new Date(nowFn()).toISOString(),
      isStaleFallback,
      broadQuery: true,
      itemsById: validatedItems,
      rawItemsById,
    });
    if (typeof pinStore.update === 'function') {
      for (const ev of evaluatedSnapshot) {
        pinStore.update(ev.id, {
          difficulty: ev.difficulty,
          difficultyScore: ev.difficultyScore,
          confidence: ev.confidence,
          beginnerSuitability: ev.beginnerSuitability,
          repoArchiveStatus: ev.repoArchiveStatus,
        });
      }
      renderTabBar();
    }

    const targetLower = String(issueId || '').toLowerCase();
    const matchedEv = evaluatedSnapshot.find((ev) => String(ev.id || '').toLowerCase() === targetLower);
    if (matchedEv) {
      pathwayTarget = {
        ...(pathwayTarget || {}),
        issueId: matchedEv.id,
        issueEval: matchedEv,
        rawIssue: rawItemsById.get(matchedEv.id) || null,
      };
      announce(`Revalidated issue #${matchedEv.number} in ${repo}.`);
    } else {
      pathwayStorageNotice = 'This issue did not appear in the top 25 updated issues for the repository — confirm its state directly on GitHub before starting.';
    }
    renderPathwayView();
  }

  async function inspectPathwayDocs(repoFullName) {
    const fullName = String(repoFullName || '').trim();
    if (!fullName || !fullName.includes('/')) return;
    const [owner, repo] = fullName.split('/');
    const key = fullName.toLowerCase();
    const isReinspection = Boolean(getCachedRepoData(fullName));
    const baseExternalToken =
      typeof getCachedRepoAnalysis === 'function'
        ? getAnalysisVersionToken(getCachedRepoAnalysis(owner, repo))
        : 'none';
    cancelPathwayRequest();
    pathwayDocsError = null;
    pathwayDocsLoading = true;
    const mySeq = pathwaySeq;
    const reqAbort = new AbortController();
    pathwayAbort = reqAbort;
    renderPathwayView();

    try {
      let res;
      const reqOpts = {
        signal: reqAbort.signal,
        mode: 'full',
        ...(isReinspection ? { forceRefresh: true } : {}),
      };
      if (typeof analyzeRepo === 'function') {
        res = await analyzeRepo(owner, repo, undefined, reqOpts);
      } else {
        const qs = new URLSearchParams({ owner, repo, mode: 'full' });
        if (isReinspection) qs.set('refresh', 'true');
        const r = await fetch(`/api/analyze?${qs.toString()}`, { signal: reqAbort.signal });
        const body = await r.json().catch(() => ({}));
        res = r.ok ? { ok: true, data: body } : { ok: false, status: r.status, error: body };
      }
      if (signal.aborted || reqAbort.signal.aborted || mySeq !== pathwaySeq) return;
      pathwayAbort = null;
      pathwayDocsLoading = false;
      if (res?.ok && res.data) {
        explicitInspectionByRepo.set(key, { data: res.data, baseExternalToken });
        inspectedAnalysisByRepo.set(key, res.data);
        effectiveEntryCache.clear();
        const orgEntry = findOrgEntryForIssue(fullName);
        trackExploredRepo(fullName, orgEntry, res.data);
        syncPinnedAfterInspection(orgEntry, fullName, res.data);
        renderTabBar();
        announce(`Inspected repository documentation for ${fullName}.`);
      } else {
        pathwayDocsError = res?.error || { message: 'Could not inspect repository documentation.' };
      }
    } catch (err) {
      if (err?.name === 'AbortError' || signal.aborted) return;
      pathwayAbort = null;
      pathwayDocsLoading = false;
      pathwayDocsError = { message: err?.message || 'Repository documentation check failed.' };
    }
    renderPathwayView();
  }

  function openRepoIssuesTab(repoSlug, { includeAllStates = false, bypassCache = false } = {}) {
    state.selectedOrgId = '';
    state.selectedIssueId = '';
    pathwayTarget = null;
    state.selectedRepo = repoSlug;
    if (includeAllStates) {
      state.issueCategory = 'all';
      state.issueUnassigned = false;
    }
    state.issueSourceFilter = 'all';
    state.issueDifficultyFilter = 'all';
    state.issueConfidenceFilter = 'all';
    state.issueFreshnessFilter = 'all';
    state.issueActionabilityFilter = 'all';
    state.tab = 'issues';
    syncUrl();
    renderActiveTab();
    runIssueFetch({ bypassCache });
  }

  if (shell.slots.headerActions) {
    const backLink = document.createElement('a');
    backLink.href = '/hub/programs';
    backLink.className = 'btn btn-secondary btn-sm';
    backLink.dataset.hubLink = '/hub/programs';
    backLink.textContent = '← All Programs';
    shell.slots.headerActions.replaceChildren(backLink);
  }

  shell.slots.toolbar.replaceChildren();
  shell.slots.banner.replaceChildren();
  shell.slots.pagination.replaceChildren();

  const root = document.createElement('div');
  root.className = 'hub-section-block hub-beginner-view';

  // Honest scope notice
  const notice = document.createElement('div');
  notice.className = 'hub-beginner-notice';
  notice.setAttribute('role', 'note');
  notice.append(
    makeBadge('GSoC & GSSoC only', 'info'),
    (() => {
      const p = document.createElement('p');
      p.textContent =
        'Assessments use deterministic rules (no AI) over returned issue descriptions and available repository context. Official GitHub labels are kept separate from Repology suitability and confidence. Archived GSoC project counts are NOT accepted student counts; missing intake figures are marked Unavailable or Not published.';
      return p;
    })()
  );
  root.appendChild(notice);

  // Storage feedback banner (only visible on blocked/failed pin storage)
  const feedbackHost = document.createElement('div');
  feedbackHost.className = 'hub-beginner-feedback';
  feedbackHost.hidden = true;
  root.appendChild(feedbackHost);

  const showStorageFeedback = (msg) => {
    storageFeedback = msg || '';
    if (!storageFeedback) {
      feedbackHost.hidden = true;
      feedbackHost.replaceChildren();
      return;
    }
    feedbackHost.hidden = false;
    feedbackHost.replaceChildren(makeBadge('Storage notice', 'warning'));
    const txt = document.createElement('span');
    txt.textContent = storageFeedback;
    feedbackHost.appendChild(txt);
  };

  // Sub-tabs: Organizations & Repos | Beginner Issues | Pinned (N) | Skill Profile
  const tabBar = document.createElement('div');
  tabBar.className = 'hub-beginner-tabs';
  tabBar.setAttribute('role', 'tablist');
  tabBar.setAttribute('aria-label', 'GSoC and GSSoC beginner discovery sections');
  root.appendChild(tabBar);

  // Entry-point banner for Student Skill Matching (create/edit profile or jump to Match View)
  const skillBanner = document.createElement('div');
  skillBanner.id = 'beginner-skill-banner';
  skillBanner.className = 'hub-beginner-notice hub-skill-banner';
  skillBanner.setAttribute('role', 'region');
  skillBanner.setAttribute('aria-label', 'Student skill profile status');
  root.appendChild(skillBanner);

  const contentHost = document.createElement('div');
  contentHost.id = 'beginner-tabpanel';
  contentHost.className = 'hub-beginner-content';
  contentHost.setAttribute('role', 'tabpanel');
  root.appendChild(contentHost);

  shell.slots.content.replaceChildren(root);

  const cachedEntriesByYear = new Map();
  const effectiveEntryCache = new Map();
  let cachedRepoMetaMap = null;

  function getLoadedEntries(targetYear = state.year) {
    if (!isSnapshotsLoaded()) return [];
    const numYear = Number(targetYear);
    if (cachedEntriesByYear.has(numYear)) {
      return cachedEntriesByYear.get(numYear);
    }
    const built = buildGSoCGSSoCSuitabilityEntries({ getDirectory, getFreshnessMeta, year: numYear, currentYear });
    if (built.length > 0) {
      cachedEntriesByYear.set(numYear, built);
    }
    return built;
  }

  function syncExternalRepoAnalyses() {
    if (typeof listCachedRepoAnalyses !== 'function') return;
    const list = listCachedRepoAnalyses();
    const activeListKeys = new Set();
    if (Array.isArray(list)) {
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const slug =
          item.owner && item.repo
            ? `${item.owner}/${item.repo}`
            : typeof item.fullName === 'string'
              ? item.fullName
              : typeof item.metadata?.full_name === 'string'
                ? item.metadata.full_name
                : '';
        if (!slug || !slug.includes('/')) continue;
        const key = slug.toLowerCase();
        activeListKeys.add(key);
        observedExternalKeys.add(key);

        let fullData = hasFullAnalysisData(item) ? item : null;
        if (!fullData && typeof getCachedRepoAnalysis === 'function') {
          const [owner, repo] = slug.split('/');
          const lookup = owner && repo ? getCachedRepoAnalysis(owner, repo) : null;
          if (hasFullAnalysisData(lookup)) fullData = lookup;
        }
        if (!fullData) continue;

        const token = getAnalysisVersionToken(fullData);
        const explicitRec = explicitInspectionByRepo.get(key);
        if (explicitRec && token === explicitRec.baseExternalToken) {
          continue;
        }
        if (explicitRec && token !== explicitRec.baseExternalToken) {
          explicitInspectionByRepo.delete(key);
        }
        externalCacheRefs.set(key, token);
        inspectedAnalysisByRepo.set(key, fullData);
      }
    }
    for (const key of Array.from(observedExternalKeys)) {
      if (!activeListKeys.has(key)) {
        observedExternalKeys.delete(key);
        externalCacheRefs.delete(key);
        inspectedAnalysisByRepo.delete(key);
        explicitInspectionByRepo.delete(key);
        effectiveEntryCache.clear();
      }
    }
  }

  function collectEntryInspectedRepos(entry) {
    if (!entry) return [];
    syncExternalRepoAnalyses();
    const collected = [];
    const seen = new Set();
    const addRepo = (fullName, role) => {
      if (typeof fullName !== 'string' || !fullName.includes('/')) return;
      const key = fullName.toLowerCase();
      if (seen.has(key)) return;
      const analysisData = getCachedRepoData(fullName);
      if (!analysisData) return;
      seen.add(key);
      collected.push({ fullName, role, analysisData });
    };

    if (entry.primaryRepoFullName) {
      addRepo(entry.primaryRepoFullName, 'primary');
    }
    if (Array.isArray(entry.representativeRepos)) {
      for (const rep of entry.representativeRepos) {
        if (rep?.fullName) {
          const isPrimary =
            entry.primaryRepoFullName && rep.fullName.toLowerCase() === entry.primaryRepoFullName.toLowerCase();
          addRepo(rep.fullName, isPrimary ? 'primary' : 'secondary');
        }
      }
    }
    const orgOwner = String(entry.githubOrg || '').trim().toLowerCase();
    if (orgOwner) {
      for (const key of inspectedAnalysisByRepo.keys()) {
        if (seen.has(key)) continue;
        if (key.split('/')[0] === orgOwner) {
          addRepo(key, 'org-member');
        }
      }
    }
    return collected;
  }

  function collectEntrySampledIssues(entry) {
    if (!issueHasSearched || rawIssueResults.length === 0 || !state.selectedRepo || !entry) return null;
    const selectedLower = state.selectedRepo.toLowerCase();
    const matchesLinked =
      (entry.primaryRepoFullName && entry.primaryRepoFullName.toLowerCase() === selectedLower) ||
      (Array.isArray(entry.representativeRepos) &&
        entry.representativeRepos.some((r) => String(r?.fullName || '').toLowerCase() === selectedLower));
    return matchesLinked ? rawIssueResults : null;
  }

  function getEffectiveEntries(targetYear = state.year) {
    const baseEntries = getLoadedEntries(targetYear);
    syncExternalRepoAnalyses();
    const hasSample = issueHasSearched && rawIssueResults.length > 0 && state.selectedRepo;
    if (
      baseEntries.length === 0 ||
      (inspectedAnalysisByRepo.size === 0 &&
        explicitInspectionByRepo.size === 0 &&
        typeof getCachedRepoAnalysis !== 'function' &&
        !hasSample)
    ) {
      return baseEntries;
    }

    const nowMs = nowFn();
    return baseEntries.map((entry) => {
      const inspectedRepos = collectEntryInspectedRepos(entry);
      const issuesSample = collectEntrySampledIssues(entry);
      if (inspectedRepos.length === 0 && !issuesSample) {
        return entry;
      }

      const hit = effectiveEntryCache.get(entry.id);
      const repoKeysEqual =
        hit &&
        hit.baseEntry === entry &&
        hit.issuesRef === issuesSample &&
        hit.repoRefs.length === inspectedRepos.length &&
        hit.repoRefs.every((refItem, idx) => {
          const cur = inspectedRepos[idx];
          return (
            refItem.key === cur.fullName.toLowerCase() &&
            refItem.token === getAnalysisVersionToken(cur.analysisData) &&
            refItem.metaRef === cur.analysisData?.metadata &&
            refItem.treeRef === cur.analysisData?.treeEntries &&
            refItem.filesRef === cur.analysisData?.files
          );
        });
      if (repoKeysEqual) {
        return hit.result;
      }

      const primaryRepo = inspectedRepos.find((r) => r.role === 'primary') || null;
      const updated = applyInspectedRepoAssessment(entry, {
        analysisData: primaryRepo?.analysisData || null,
        inspectedRepos,
        issuesSample,
        nowMs,
      });
      effectiveEntryCache.set(entry.id, {
        baseEntry: entry,
        repoRefs: inspectedRepos.map((r) => ({
          key: r.fullName.toLowerCase(),
          token: getAnalysisVersionToken(r.analysisData),
          metaRef: r.analysisData?.metadata || null,
          treeRef: r.analysisData?.treeEntries || null,
          filesRef: r.analysisData?.files || null,
        })),
        issuesRef: issuesSample,
        result: updated,
      });
      return updated;
    });
  }

  function findRepoMeta(fullName) {
    const target = String(fullName || '').toLowerCase();
    if (!target || !isSnapshotsLoaded()) return null;
    if (!cachedRepoMetaMap) {
      const entries = getLoadedEntries(2026);
      cachedRepoMetaMap = new Map();
      for (const entry of entries) {
        for (const repoMatch of entry.representativeRepos) {
          const key = repoMatch.fullName.toLowerCase();
          if (!cachedRepoMetaMap.has(key)) {
            cachedRepoMetaMap.set(key, {
              fullName: repoMatch.fullName,
              language: repoMatch.language || entry.languages[0] || '',
              beginnerFriendlyHint: Boolean(repoMatch.beginnerFriendlyHint || entry.hasBeginnerFlag),
              programLabel: entry.programLabel,
            });
          }
        }
      }
    }
    return cachedRepoMetaMap.get(target) || null;
  }

  function renderTabBar({ focusTabId = '' } = {}) {
    const pinCount = pinStore.list().items.length;
    const recordsCount = activeRecordsStore.load().records.length;
    const hasProfile = hasConfiguredSkillProfile(studentSkillProfile);
    tabBar.replaceChildren();
    const defs = [
      { id: 'orgs', label: 'Organizations & Repos' },
      { id: 'issues', label: 'Beginner Issues' },
      { id: 'pinned', label: `Pinned (${pinCount})` },
      { id: 'contributions', label: `My Contributions (${recordsCount})` },
      { id: 'learning', label: 'Learning & Growth' },
      { id: 'applications', label: 'Program Applications' },
      { id: 'profile', label: hasProfile ? 'Skill Profile (Saved)' : 'Skill Profile' },
    ];
    const activateTab = (tabId, { preserveFocus = false } = {}) => {
      const hadSubView = Boolean(state.selectedIssueId || (tabId === 'orgs' && state.selectedOrgId));
      if (state.tab === tabId && !hadSubView) {
        return;
      }
      if (state.tab === 'applications' && state.appSubTab === 'proposals' && !flushBeforeLeaveProposal()) {
        return;
      }
      if (state.selectedIssueId) {
        cancelPathwayRequest();
        state.selectedIssueId = '';
        pathwayTarget = null;
        pathwayRevalidateError = null;
        pathwayDocsError = null;
      }
      if (tabId === 'orgs' && state.selectedOrgId && state.tab === 'orgs') {
        cancelProfileRequest();
        profileError = null;
        state.selectedOrgId = '';
      }
      state.tab = tabId;
      syncUrl();
      renderActiveTab({ focusTabId: preserveFocus ? tabId : '' });
    };

    defs.forEach((def, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `beginner-tab-${def.id}`;
      btn.className = state.tab === def.id ? 'preset-chip active hub-beginner-tab' : 'preset-chip hub-beginner-tab';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', state.tab === def.id ? 'true' : 'false');
      btn.setAttribute('aria-controls', 'beginner-tabpanel');
      btn.tabIndex = state.tab === def.id ? 0 : -1;
      btn.dataset.beginnerTab = def.id;
      btn.textContent = def.label;
      btn.addEventListener('click', () => activateTab(def.id), { signal });
      btn.addEventListener(
        'keydown',
        (e) => {
          let nextIdx = -1;
          if (e.key === 'ArrowRight') nextIdx = (idx + 1) % defs.length;
          else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + defs.length) % defs.length;
          else if (e.key === 'Home') nextIdx = 0;
          else if (e.key === 'End') nextIdx = defs.length - 1;
          if (nextIdx >= 0) {
            e.preventDefault();
            activateTab(defs[nextIdx].id, { preserveFocus: true });
          }
        },
        { signal }
      );
      tabBar.appendChild(btn);
    });

    if (focusTabId) {
      const target = tabBar.querySelector(`[data-beginner-tab="${focusTabId}"]`);
      target?.focus?.();
    }
  }

  function renderSkillBanner() {
    skillBanner.replaceChildren();
    if (state.tab === 'profile') {
      skillBanner.hidden = true;
      return;
    }
    skillBanner.hidden = false;

    const hasProfile = hasConfiguredSkillProfile(studentSkillProfile);
    skillBanner.appendChild(
      makeBadge(hasProfile ? 'Skill Matching Active' : 'Skill Profile Unset', hasProfile ? 'nominal' : 'info')
    );

    const p = document.createElement('p');
    if (hasProfile) {
      p.textContent = summarizeSkillProfile(studentSkillProfile);
    } else if (skillStorageNotice) {
      p.textContent = `${skillStorageNotice} Create a fresh Student Skill Profile to match opportunities.`;
    } else {
      p.textContent =
        'Add your programming languages, frameworks, experience level, and learning goals to filter compatible organizations and beginner issues.';
    }
    skillBanner.appendChild(p);

    const actions = document.createElement('div');
    actions.className = 'hub-card-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.id = 'btn-open-skill-profile';
    editBtn.className = hasProfile ? 'btn btn-secondary btn-sm' : 'btn btn-primary btn-sm';
    editBtn.textContent = hasProfile ? 'Edit Skill Profile' : 'Create Skill Profile';
    editBtn.addEventListener(
      'click',
      () => {
        state.selectedOrgId = '';
        state.selectedIssueId = '';
        pathwayTarget = null;
        state.tab = 'profile';
        syncUrl();
        renderActiveTab();
      },
      { signal }
    );
    actions.appendChild(editBtn);

    if (hasProfile) {
      const matchBtn = document.createElement('button');
      matchBtn.type = 'button';
      matchBtn.id = 'btn-open-match-view';
      matchBtn.className = 'btn btn-primary btn-sm';
      matchBtn.textContent = 'Match View';
      matchBtn.addEventListener(
        'click',
        () => {
          state.selectedOrgId = '';
          state.selectedIssueId = '';
          pathwayTarget = null;
          if (state.tab === 'issues') {
            state.issueSkillMatchFilter = 'hide-not-recommended';
            state.issueSort = 'skill-match';
            renderIssuesTab();
          } else {
            state.tab = 'orgs';
            state.skillMatch = 'hide-not-recommended';
            state.sort = 'skill-match';
            state.visibleLimit = PAGE_SIZE;
            syncUrl();
            renderActiveTab();
          }
        },
        { signal }
      );
      actions.appendChild(matchBtn);
    } else if (activeSkillStore.canRestore()) {
      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.id = 'btn-quick-restore-skill-profile';
      restoreBtn.className = 'btn btn-secondary btn-sm';
      restoreBtn.textContent = 'Restore Previous Profile';
      restoreBtn.addEventListener(
        'click',
        () => {
          const restored = activeSkillStore.restore();
          if (restored.ok && restored.profile) {
            studentSkillProfile = restored.profile;
            skillStorageNotice = '';
            renderActiveTab();
            announce('Restored previously cleared Student Skill Profile.');
          } else {
            showStorageFeedback(restored.error || 'Could not restore profile.');
          }
        },
        { signal }
      );
      actions.appendChild(restoreBtn);
    }

    skillBanner.appendChild(actions);
  }

  function handlePinToggle(payload, btn) {
    const res = pinStore.toggle(payload);
    if (!res.ok) {
      showStorageFeedback(res.error || 'Could not update saved pins.');
      announce(res.error || 'Could not save pin.');
      return;
    }
    showStorageFeedback('');
    if (btn) {
      btn.textContent = res.pinned ? 'Pinned' : 'Pin';
      btn.setAttribute('aria-pressed', res.pinned ? 'true' : 'false');
      btn.classList.toggle('is-pinned', res.pinned);
    }
    renderTabBar();
    announce(res.pinned ? `Pinned ${payload.title}.` : `Removed ${payload.title} from pins.`);
    if (state.tab === 'pinned') {
      renderPinnedTab();
    }
  }

  function ensureLoaded() {
    if (isSnapshotsLoaded() || snapshotLoading) return;
    snapshotLoading = true;
    snapshotError = false;
    loadSnapshots()
      .then(() => {
        snapshotLoading = false;
        if (!signal.aborted) renderActiveTab();
      })
      .catch(() => {
        snapshotLoading = false;
        snapshotError = true;
        if (!signal.aborted) renderActiveTab();
      });
  }

  function buildOrgCard(entry, pinnedIds, { skillMatch = null, hasProfile = false } = {}) {
    const inspectedRepos = collectEntryInspectedRepos(entry);
    const { assessment, basisLabel } = resolveEffectiveOrgAssessment(entry, inspectedRepos, null);
    const computedMatch =
      hasProfile && !skillMatch
        ? matchOrganizationWithProfile(entry, studentSkillProfile, {
            analysisData: inspectedRepos[0]?.analysisData || null,
          })
        : skillMatch;

    const li = document.createElement('li');
    li.className = 'hub-card-list-item';

    const card = document.createElement('article');
    card.className = 'hub-card hub-beginner-card';
    card.dataset.suitabilityId = entry.id;

    const head = document.createElement('div');
    head.className = 'hub-card-head';

    const eyebrow = document.createElement('div');
    eyebrow.className = 'hub-card-eyebrow';
    eyebrow.textContent = `${entry.programLabel} · ${entry.seasonBadgeLabel || (entry.isHistorical ? `HISTORICAL (${entry.year})` : `CURRENT (${entry.year})`)}`;

    const badges = document.createElement('div');
    badges.className = 'hub-card-actions';
    badges.appendChild(
      makeBadge(entry.seasonBadgeLabel || (entry.isHistorical ? `HISTORICAL (${entry.year})` : `CURRENT (${entry.year})`), seasonStatusTone(entry.seasonStatus))
    );
    badges.appendChild(
      makeBadge(
        basisLabel || `${assessment.difficulty} (${assessment.provenance})`,
        difficultyTone(assessment.difficulty)
      )
    );
    if (hasProfile && computedMatch) {
      badges.appendChild(
        makeBadge(`Skill match: ${computedMatch.classification}`, skillMatchTone(computedMatch.classification))
      );
    }
    if (entry.verifiedProjectCount !== null && entry.verifiedProjectCount >= 5) {
      badges.appendChild(makeBadge(`${entry.verifiedProjectCount} archived (${entry.year})`, 'info'));
    }
    if (entry.hasActualIntake && entry.intake?.availability) {
      badges.appendChild(makeBadge(`Intake: ${entry.intake.availability.status}`, intakeStatusTone(entry.intake.availability.status)));
    }
    if (entry.hasBeginnerFlag && entry.programKey === 'gssoc') {
      badges.appendChild(
        makeBadge(
          entry.currentSeasonBeginnerEligible ? 'Beginner-flagged' : `Beginner-flagged (${entry.year})`,
          entry.currentSeasonBeginnerEligible ? 'nominal' : 'info'
        )
      );
    }
    const inspectedContribs = assessment?.inspectedRepoScope?.contributingRepos || [];
    if (inspectedContribs.length > 0) {
      const allArchived = inspectedContribs.every((r) => r.archiveStatus === 'archived');
      const anyArchived = inspectedContribs.some((r) => r.archiveStatus === 'archived');
      if (allArchived) badges.appendChild(makeBadge('Repo archived', 'critical'));
      else if (anyArchived) badges.appendChild(makeBadge('Linked repo archived', 'warning'));
    }
    eyebrow.appendChild(badges);

    const title = document.createElement('h3');
    title.className = 'hub-card-title';
    title.textContent = entry.name;

    const summary = document.createElement('p');
    summary.className = 'hub-card-desc';
    summary.textContent = entry.summary || 'No description listed in the official directory.';

    head.append(eyebrow, title, summary);

    // Decision-ready facts list (verified vs unavailable)
    const dl = document.createElement('dl');
    dl.className = 'hub-beginner-facts';
    const addFact = (term, val) => {
      const wrap = document.createElement('div');
      wrap.className = 'hub-beginner-fact';
      const dt = document.createElement('dt');
      dt.textContent = term;
      const dd = document.createElement('dd');
      dd.textContent = val;
      wrap.append(dt, dd);
      dl.appendChild(wrap);
    };
    const intakeSummaryText = entry.hasActualIntake
      ? `${entry.intakeLabel} (${entry.intake?.availability?.status || 'VERIFIED'})`
      : `${entry.intake?.availability?.displayValue || 'Unavailable'} (${entry.intake?.availability?.status || 'UNAVAILABLE'})`;
    addFact('Student intake', intakeSummaryText);
    addFact('Archived projects', entry.archivedProjectsLabel || 'Unavailable');
    addFact('Participation', entry.intake?.historicalParticipation?.displayValue || entry.programLabel);
    addFact('Mentorship', entry.mentorshipStatus);
    addFact('Docs clarity', entry.docsClarityStatus);
    addFact('Opportunities', entry.beginnerOpportunityLabel);
    addFact('Languages', entry.languages.length > 0 ? entry.languages.join(', ') : 'Not listed');
    if (assessment?.inspectedRepoScope && assessment.inspectedRepoScope.mode !== 'none') {
      addFact('Repo scope', assessment.inspectedRepoScope.summary);
    }
    if (hasProfile && computedMatch) {
      addFact('Skill match', `${computedMatch.classification} — ${computedMatch.why}`);
    }
    if (entry.lastVerified) addFact('Verified', formatDate(entry.lastVerified));

    // Collapsible intake evidence, rating reasoning & honest caveats
    const details = document.createElement('details');
    details.className = 'hub-meta-details';
    const detSum = document.createElement('summary');
    detSum.className = 'hub-meta-details-summary';
    detSum.textContent = hasProfile && computedMatch
      ? 'Skill match breakdown, intake evidence & data limits'
      : 'Intake evidence, rating & data limits';
    const detBody = document.createElement('div');
    detBody.className = 'hub-beginner-details-body';

    if (hasProfile && computedMatch) {
      const matchHeading = document.createElement('h4');
      matchHeading.className = 'hub-program-col-title';
      matchHeading.textContent = `Student skill match: ${computedMatch.classification}`;
      detBody.appendChild(matchHeading);
      appendSkillMatchBreakdown(detBody, computedMatch);
    }

    const intakeHeading = document.createElement('h4');
    intakeHeading.className = 'hub-program-col-title';
    intakeHeading.textContent = 'Student intake & historical participation (separate fields)';
    const intakeList = buildIntakeBreakdownList(entry.intake);

    const diffHeading = document.createElement('h4');
    diffHeading.className = 'hub-program-col-title';
    diffHeading.textContent = 'Beginner suitability dimensions & rating explanation';
    detBody.append(intakeHeading, intakeList, diffHeading);
    appendAssessmentExplanation(detBody, assessment, { compact: true });
    const caveatsP = document.createElement('p');
    caveatsP.className = 'hub-program-status-reason';
    caveatsP.textContent = `${entry.mentorshipDetail} ${entry.docsClarityDetail}`;
    detBody.appendChild(caveatsP);
    details.append(detSum, detBody);

    // Actions
    const actions = document.createElement('div');
    actions.className = 'hub-card-actions';

    const profileBtn = document.createElement('button');
    profileBtn.type = 'button';
    profileBtn.className = 'btn btn-primary btn-sm';
    profileBtn.dataset.viewProfileId = entry.id;
    profileBtn.textContent = 'View Profile';
    profileBtn.addEventListener(
      'click',
      () => {
        cancelProfileRequest();
        profileError = null;
        state.selectedOrgId = entry.id;
        state.tab = 'orgs';
        syncUrl();
        renderActiveTab();
      },
      { signal }
    );
    actions.appendChild(profileBtn);

    if (entry.primaryRepoFullName) {
      const findBtn = document.createElement('button');
      findBtn.type = 'button';
      findBtn.className = 'btn btn-secondary btn-sm';
      findBtn.textContent = 'Find Beginner Issues';
      findBtn.addEventListener(
        'click',
        () => openRepoIssuesTab(entry.primaryRepoFullName),
        { signal }
      );
      actions.appendChild(findBtn);

      if (typeof onInspectRepo === 'function') {
        const analyzeBtn = document.createElement('button');
        analyzeBtn.type = 'button';
        analyzeBtn.className = 'btn btn-secondary btn-sm';
        analyzeBtn.textContent = 'Analyze Repo';
        analyzeBtn.addEventListener('click', () => onInspectRepo(entry.primaryRepoFullName), { signal });
        actions.appendChild(analyzeBtn);
      }
    }

    const srcLink = makeExternalLink(entry.sourceUrl, 'Official Source ↗');
    if (srcLink) actions.appendChild(srcLink);
    const ideasLink = makeExternalLink(entry.ideasUrl, 'Ideas List ↗');
    if (ideasLink) actions.appendChild(ideasLink);

    const isPinned = pinnedIds.has(entry.id);
    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = isPinned ? 'btn btn-secondary btn-sm is-pinned' : 'btn btn-secondary btn-sm';
    pinBtn.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
    pinBtn.textContent = isPinned ? 'Pinned' : 'Pin';
    pinBtn.addEventListener(
      'click',
      () =>
        handlePinToggle(
          {
            kind: 'org',
            id: entry.id,
            title: entry.name,
            programLabel: entry.programLabel,
            repoFullName: entry.primaryRepoFullName || '',
            difficulty: assessment.difficulty,
            difficultyScore: assessment.score,
            url: entry.sourceUrl || entry.officialUrl,
            note: entry.intakeLabel,
          },
          pinBtn
        ),
      { signal }
    );
    actions.appendChild(pinBtn);

    card.append(head, dl, details, actions);
    li.appendChild(card);
    return li;
  }

  function renderOrgsTab() {
    contentHost.replaceChildren();

    const filterCard = document.createElement('div');
    filterCard.className = 'hub-programs-filter-strip';
    filterCard.setAttribute('role', 'region');
    filterCard.setAttribute('aria-label', 'Filter GSoC and GSSoC organizations');

    const grid = document.createElement('div');
    grid.className = 'hub-filter-controls';

    const programSelect = makeSelect(
      'beginner-filter-program',
      'Program',
      [
        { value: 'all', label: 'GSoC & GSSoC' },
        { value: 'gsoc', label: 'GSoC' },
        { value: 'gssoc', label: 'GSSoC' },
      ],
      state.program,
      grid
    );

    const yearSelect = makeSelect(
      'beginner-filter-year',
      'Season',
      [
        { value: '2026', label: '2026 (Historical snapshot)' },
        { value: '2027', label: '2027 (Not published yet)' },
      ],
      String(state.year),
      grid
    );

    const diffSelect = makeSelect(
      'beginner-filter-difficulty',
      'Difficulty (estimate)',
      [
        { value: 'all', label: 'All difficulties' },
        { value: 'easy-medium', label: 'Easy & Medium' },
        { value: 'easy', label: 'Easy only' },
        { value: 'medium', label: 'Medium only' },
        { value: 'hard', label: 'Hard only' },
        { value: 'insufficient', label: 'Insufficient Information' },
      ],
      state.difficulty,
      grid
    );

    const collectDedupedLanguages = (list) => {
      const byLower = new Map();
      for (const e of list) {
        for (const rawLang of e?.languages || []) {
          const clean = typeof rawLang === 'string' ? rawLang.trim() : '';
          if (!clean) continue;
          const lower = clean.toLowerCase();
          if (!byLower.has(lower)) byLower.set(lower, clean);
        }
      }
      return [...byLower.values()].sort((a, b) => a.localeCompare(b));
    };

    const initialEntries = getEffectiveEntries();
    const initialLangs = collectDedupedLanguages(initialEntries);
    const langSelect = makeSelect(
      'beginner-filter-language',
      'Language',
      [{ value: '', label: 'Any language' }, ...initialLangs.map((l) => ({ value: l, label: l }))],
      state.language,
      grid
    );
    let lastLangOptionsSig = initialLangs.join('\0');

    const syncLanguageSelect = (entriesList) => {
      const nextLangs = collectDedupedLanguages(entriesList);
      const nextSig = nextLangs.join('\0');
      if (nextSig !== lastLangOptionsSig) {
        const frag = document.createDocumentFragment();
        const anyOpt = document.createElement('option');
        anyOpt.value = '';
        anyOpt.textContent = 'Any language';
        frag.appendChild(anyOpt);
        for (const lang of nextLangs) {
          const opt = document.createElement('option');
          opt.value = lang;
          opt.textContent = lang;
          frag.appendChild(opt);
        }
        langSelect.replaceChildren(frag);
        lastLangOptionsSig = nextSig;
      }

      if (state.language) {
        const wanted = state.language.toLowerCase();
        const match = nextLangs.find((l) => l.toLowerCase() === wanted);
        if (match) {
          if (state.language !== match) state.language = match;
          langSelect.value = match;
        } else if (isSnapshotsLoaded() && nextLangs.length > 0) {
          state.language = '';
          langSelect.value = '';
        }
      } else {
        langSelect.value = '';
      }
    };

    const intakeSelect = makeSelect(
      'beginner-filter-intake',
      'Archived projects / intake',
      [
        { value: 'all', label: 'All organizations' },
        { value: 'verified-intake', label: 'Verified/historical student intake' },
        { value: '5+', label: '5+ archived projects (not students)' },
        { value: '2-4', label: '2–4 archived projects (not students)' },
        { value: '1+', label: '1+ archived projects (not students)' },
        { value: 'unavailable', label: 'No archived projects in snapshot' },
      ],
      state.intake,
      grid
    );

    const mentorshipSelect = makeSelect(
      'beginner-filter-mentorship',
      'Mentorship & docs',
      [
        { value: 'all', label: 'All entries' },
        { value: 'has-ideas', label: 'Has official ideas list' },
        { value: 'beginner-flag', label: 'Beginner-flagged directory' },
        { value: 'has-docs', label: 'Summary + official link' },
      ],
      state.mentorship,
      grid
    );

    const sortSelect = makeSelect(
      'beginner-filter-sort',
      'Sort by',
      [
        { value: 'suitability', label: 'Best for beginners' },
        { value: 'skill-match', label: 'Best Skill Match' },
        { value: 'intake-desc', label: 'Most archived projects (not students)' },
        { value: 'name-asc', label: 'Name (A–Z)' },
      ],
      state.sort,
      grid
    );

    const skillMatchSelect = makeSelect(
      'beginner-filter-skill-match',
      'Skill match',
      SKILL_MATCH_FILTER_OPTIONS,
      state.skillMatch,
      grid
    );

    const searchField = document.createElement('label');
    searchField.className = 'hub-field';
    searchField.setAttribute('for', 'beginner-filter-query');
    const searchLbl = document.createElement('span');
    searchLbl.className = 'hub-field-label';
    searchLbl.textContent = 'Search org or repo';
    const searchInput = document.createElement('input');
    searchInput.id = 'beginner-filter-query';
    searchInput.type = 'search';
    searchInput.className = 'hub-select';
    searchInput.placeholder = 'e.g. django, python, apache...';
    searchInput.value = state.q;
    searchField.append(searchLbl, searchInput);
    grid.appendChild(searchField);

    const actionsRow = document.createElement('div');
    actionsRow.className = 'hub-card-actions';
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.id = 'btn-beginner-reset';
    resetBtn.className = 'btn btn-secondary btn-sm';
    resetBtn.textContent = 'Reset filters';
    actionsRow.appendChild(resetBtn);

    filterCard.append(grid, actionsRow);
    contentHost.appendChild(filterCard);

    const resultsHost = document.createElement('div');
    resultsHost.id = 'beginner-orgs-results';
    contentHost.appendChild(resultsHost);

    const paintResults = () => {
      resultsHost.replaceChildren();

      const seasonSummaries = getBeginnerSeasonSummary({
        program: state.program,
        year: state.year,
        currentYear,
        getDirectory,
        getFreshnessMeta,
      });
      const seasonStrip = buildSeasonSummaryStrip(seasonSummaries);
      if (seasonStrip) resultsHost.appendChild(seasonStrip);

      const hasSourceError = seasonSummaries.length > 0 && seasonSummaries.every((s) => s.status === SEASON_STATUS.SOURCE_ERROR);

      if (hasSourceError) {
        renderHubEmptyState(resultsHost, {
          kind: 'empty',
          badgeLabel: SEASON_STATUS.SOURCE_ERROR,
          title: `Could not verify ${state.year} official program data`,
          description: seasonSummaries.map((s) => s.reason).join(' '),
          primaryAction: {
            label: 'Switch to 2026 historical archive',
            variant: 'primary',
            onClick: () => {
              state.year = 2026;
              state.visibleLimit = PAGE_SIZE;
              syncUrl();
              renderOrgsTab();
            },
          },
          signal,
        });
        return;
      }

      if (state.year === 2027) {
        const entries2027 = isSnapshotsLoaded() ? getLoadedEntries() : [];
        if (entries2027.length === 0) {
          const statusLabel = seasonSummaries.some((s) => s.status === SEASON_STATUS.ANNOUNCED)
            ? SEASON_STATUS.ANNOUNCED
            : seasonSummaries.some((s) => s.status === SEASON_STATUS.NOT_PUBLISHED)
              ? SEASON_STATUS.NOT_PUBLISHED
              : SEASON_STATUS.UNAVAILABLE;
          renderHubEmptyState(resultsHost, {
            kind: 'empty',
            badgeLabel: `2027 · ${statusLabel}`,
            title: '2027 GSoC and GSSoC lists are not published yet',
            description:
              'Repology never reuses 2026 participants as 2027 participants. ' +
              seasonSummaries.map((s) => `${s.programLabel}: ${s.status}. ${s.reason}`).join(' '),
            primaryAction: {
              label: 'Explore 2026 historical archive',
              variant: 'primary',
              onClick: () => {
                state.year = 2026;
                state.visibleLimit = PAGE_SIZE;
                syncUrl();
                renderOrgsTab();
              },
            },
            signal,
          });
          return;
        }
      }

      if (!isSnapshotsLoaded()) {
        if (snapshotError) {
          renderHubEmptyState(resultsHost, {
            kind: 'empty',
            badgeLabel: 'Load failed',
            title: 'Could not load saved GSoC/GSSoC snapshots',
            description: 'Retry loading local snapshot data without using GitHub API quota.',
            primaryAction: {
              label: 'Retry',
              variant: 'primary',
              onClick: () => {
                snapshotError = false;
                ensureLoaded();
                renderOrgsTab();
              },
            },
            signal,
          });
          return;
        }
        renderHubLoadingState(resultsHost, {
          message: 'Loading saved GSoC & GSSoC directory snapshots...',
          variant: 'cards',
          count: 4,
          signal,
        });
        ensureLoaded();
        return;
      }

      const entries = getEffectiveEntries();
      syncLanguageSelect(entries);
      const baseFiltered = filterSuitabilityEntries(entries, {
        ...state,
        sort: state.sort === 'skill-match' ? 'suitability' : state.sort,
      });
      const hasProfile = hasConfiguredSkillProfile(studentSkillProfile);

      if (!hasProfile && state.skillMatch !== 'all') {
        renderHubEmptyState(resultsHost, {
          kind: 'empty',
          badgeLabel: 'Skill Profile Required',
          title: 'Create a Student Skill Profile to filter by skill match',
          description:
            'Repology uses your selected languages, frameworks, experience level, and learning goals locally without AI guessing.',
          primaryAction: {
            label: 'Create Skill Profile',
            variant: 'primary',
            onClick: () => {
              state.selectedOrgId = '';
              state.tab = 'profile';
              syncUrl();
              renderActiveTab();
            },
          },
          secondaryAction: {
            label: 'Show all matches',
            onClick: () => {
              state.skillMatch = 'all';
              syncUrl();
              renderOrgsTab();
            },
          },
          signal,
        });
        return;
      }

      const matchByOrgId = new Map();
      let filtered = baseFiltered;
      if (hasProfile) {
        for (const entry of baseFiltered) {
          const primaryAnalysis = entry.primaryRepoFullName ? getCachedRepoData(entry.primaryRepoFullName) : null;
          matchByOrgId.set(
            entry.id,
            matchOrganizationWithProfile(entry, studentSkillProfile, { analysisData: primaryAnalysis })
          );
        }
        if (state.skillMatch !== 'all') {
          filtered = baseFiltered.filter((e) => matchesSkillFilter(matchByOrgId.get(e.id), state.skillMatch));
        }
        if (state.sort === 'skill-match') {
          filtered = [...filtered].sort((a, b) => compareBySkillMatch(matchByOrgId.get(a.id), matchByOrgId.get(b.id)));
        }
      }

      const archivedFivePlusCount = filtered.filter((e) => e.hasFivePlusArchivedProjects || e.isHighIntake).length;
      const actualIntakeCount = filtered.filter((e) => e.hasActualIntake).length;
      const easyCount = filtered.filter((e) => e.difficulty === ORG_DIFFICULTY_LEVELS.EASY).length;
      const easyMedCount = filtered.filter(
        (e) => e.difficulty === ORG_DIFFICULTY_LEVELS.EASY || e.difficulty === ORG_DIFFICULTY_LEVELS.MEDIUM
      ).length;
      const insufficientCount = filtered.filter((e) => e.difficulty === ORG_DIFFICULTY_LEVELS.INSUFFICIENT).length;

      const summaryBar = document.createElement('div');
      summaryBar.className = 'hub-section-head';
      const summaryTitle = document.createElement('h2');
      summaryTitle.className = 'hub-section-title';
      summaryTitle.textContent = `${filtered.length} matching ${filtered.length === 1 ? 'organization' : 'organizations'} (0 API calls)`;
      const statBadges = document.createElement('div');
      statBadges.className = 'hub-card-actions';
      statBadges.append(
        makeBadge(`Easy: ${easyCount}`, easyCount > 0 ? 'nominal' : 'default'),
        makeBadge(`Easy/Medium: ${easyMedCount}`, 'nominal'),
        makeBadge(`Insufficient info: ${insufficientCount}`),
        makeBadge(`5+ archived projects: ${archivedFivePlusCount}`, 'info'),
        makeBadge(`Actual student intake available: ${actualIntakeCount}`)
      );
      if (hasProfile) {
        const strongCount = filtered.filter(
          (e) => matchByOrgId.get(e.id)?.classification === SKILL_MATCH_STATUS.STRONG
        ).length;
        const partialCount = filtered.filter(
          (e) => matchByOrgId.get(e.id)?.classification === SKILL_MATCH_STATUS.PARTIAL
        ).length;
        const learnCount = filtered.filter(
          (e) => matchByOrgId.get(e.id)?.classification === SKILL_MATCH_STATUS.LEARNING
        ).length;
        statBadges.append(
          makeBadge(`Strong Match: ${strongCount}`, strongCount > 0 ? 'nominal' : 'default'),
          makeBadge(`Partial: ${partialCount}`, partialCount > 0 ? 'info' : 'default'),
          makeBadge(`Learning: ${learnCount}`, learnCount > 0 ? 'warning' : 'default')
        );
      }
      summaryBar.append(summaryTitle, statBadges);
      resultsHost.appendChild(summaryBar);

      if (filtered.length === 0) {
        renderHubEmptyState(resultsHost, {
          kind: 'empty',
          badgeLabel: 'No matches',
          title: 'No GSoC/GSSoC organizations match these filters',
          description: hasProfile && state.skillMatch !== 'all'
            ? 'No organizations fit this skill-match filter. Try widening to Strong & Partial Matches, Learning Opportunity, or resetting filters.'
            : 'Try loosening the difficulty, intake, language, or mentorship filter.',
          primaryAction: {
            label: 'Reset filters',
            variant: 'primary',
            onClick: () => resetFilters(),
          },
          signal,
        });
        return;
      }

      const pinnedIds = new Set(pinStore.list().items.map((p) => p.id));
      const ul = document.createElement('ul');
      ul.className = 'hub-card-list hub-card-list--grid';
      ul.setAttribute('aria-label', 'GSoC and GSSoC beginner suitability results');
      const visible = filtered.slice(0, state.visibleLimit);
      for (const entry of visible) {
        ul.appendChild(buildOrgCard(entry, pinnedIds, { skillMatch: matchByOrgId.get(entry.id) || null, hasProfile }));
      }
      resultsHost.appendChild(ul);

      if (filtered.length > visible.length) {
        const moreWrap = document.createElement('div');
        moreWrap.className = 'hub-programs-more-row';
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'btn btn-secondary btn-sm';
        moreBtn.textContent = `Show more (${visible.length} of ${filtered.length})`;
        moreBtn.addEventListener(
          'click',
          () => {
            state.visibleLimit += PAGE_SIZE;
            paintResults();
          },
          { signal }
        );
        moreWrap.appendChild(moreBtn);
        resultsHost.appendChild(moreWrap);
      }
    };

    const resetFilters = () => {
      state.program = 'all';
      state.year = 2026;
      state.difficulty = 'all';
      state.language = '';
      state.intake = 'all';
      state.mentorship = 'all';
      state.skillMatch = 'all';
      state.q = '';
      state.sort = 'suitability';
      state.visibleLimit = PAGE_SIZE;
      syncUrl();
      renderOrgsTab();
    };

    programSelect.addEventListener('change', () => {
      state.program = programSelect.value;
      state.visibleLimit = PAGE_SIZE;
      syncUrl();
      paintResults();
    }, { signal });
    yearSelect.addEventListener('change', () => {
      state.year = Number(yearSelect.value) === 2027 ? 2027 : 2026;
      state.visibleLimit = PAGE_SIZE;
      syncUrl();
      paintResults();
    }, { signal });
    diffSelect.addEventListener('change', () => {
      state.difficulty = diffSelect.value;
      state.visibleLimit = PAGE_SIZE;
      syncUrl();
      paintResults();
    }, { signal });
    langSelect.addEventListener('change', () => {
      state.language = langSelect.value;
      state.visibleLimit = PAGE_SIZE;
      syncUrl();
      paintResults();
    }, { signal });
    intakeSelect.addEventListener('change', () => {
      state.intake = intakeSelect.value;
      state.visibleLimit = PAGE_SIZE;
      syncUrl();
      paintResults();
    }, { signal });
    mentorshipSelect.addEventListener('change', () => {
      state.mentorship = mentorshipSelect.value;
      state.visibleLimit = PAGE_SIZE;
      syncUrl();
      paintResults();
    }, { signal });
    sortSelect.addEventListener('change', () => {
      state.sort = sortSelect.value;
      state.visibleLimit = PAGE_SIZE;
      syncUrl();
      paintResults();
    }, { signal });
    skillMatchSelect.addEventListener('change', () => {
      state.skillMatch = skillMatchSelect.value;
      state.visibleLimit = PAGE_SIZE;
      syncUrl();
      paintResults();
    }, { signal });
    searchInput.addEventListener('input', () => {
      state.q = searchInput.value;
      state.visibleLimit = PAGE_SIZE;
      syncUrl();
      paintResults();
    }, { signal });
    resetBtn.addEventListener('click', resetFilters, { signal });

    paintResults();
  }

  let issueResultsHost = null;

  function buildIssueCard(ev, pinnedIds, { skillMatch = null, hasProfile = false, rawIssue = null } = {}) {
    const li = document.createElement('li');
    li.className = 'hub-card-list-item';

    const card = document.createElement('article');
    card.className = 'hub-card hub-beginner-card';
    if (ev.isRepologyRecommended && ev.isActionable) {
      card.classList.add('hub-card--nominal', 'hub-beginner-card--recommended');
    } else if (!ev.isActionable) {
      card.classList.add('hub-beginner-card--excluded');
    } else {
      card.classList.add('hub-card--warning');
    }
    card.dataset.evaluatedIssueId = ev.id;

    const head = document.createElement('div');
    head.className = 'hub-card-head';

    const eyebrow = document.createElement('div');
    eyebrow.className = 'hub-card-eyebrow';
    eyebrow.textContent = `${ev.repoFullName} · #${ev.number}${ev.programLabel ? ` · ${ev.programLabel}` : ''}`;

    const freshStatus = ev.freshness?.status || ISSUE_FRESHNESS.UNKNOWN;
    const freshBadgeLabel =
      ev.freshness?.ageDays !== null && ev.freshness?.ageDays !== undefined
        ? `${freshStatus} · ${ev.freshness.ageDays}d`
        : `Freshness: ${freshStatus}`;
    const updatedBadgeLabel = ev.freshness?.lastUpdatedAt
      ? `Updated ${formatDate(ev.freshness.lastUpdatedAt)}`
      : 'Updated: Unknown';
    const stateBadgeText =
      ev.state === 'OPEN' ? 'Open' : ev.state === 'CLOSED' ? 'Closed' : 'State: Unknown';
    const stateBadgeTone =
      ev.state === 'OPEN' ? 'nominal' : ev.state === 'CLOSED' ? 'critical' : 'default';
    const assigneeBadgeText = !ev.assignmentKnown
      ? 'Assignee unknown'
      : ev.isUnassigned
        ? 'Unassigned'
        : 'Assigned';
    const dupStatus = ev.duplicateInfo?.status || ISSUE_DUPLICATE_STATUS.NONE;
    const dupBadgeText =
      dupStatus === ISSUE_DUPLICATE_STATUS.NONE
        ? 'No duplicate noted'
        : ev.duplicateInfo?.targetLabel
          ? `${dupStatus} (${ev.duplicateInfo.targetLabel})`
          : dupStatus;

    const badges = document.createElement('div');
    badges.className = 'hub-card-actions';
    badges.append(
      makeBadge(
        ev.difficulty === 'Unknown' ? 'Difficulty: Unknown' : `${ev.difficultyScore}/10 · ${ev.difficulty}`,
        difficultyTone(ev.difficulty)
      ),
      makeBadge(`Repology: ${ev.beginnerSuitability}`, suitabilityTone(ev.beginnerSuitability)),
      makeBadge(`Confidence: ${ev.confidence}`, confidenceTone(ev.confidence)),
      makeBadge(
        ev.recommendationLabel,
        ev.recommendationSource === 'both'
          ? 'nominal'
          : ev.recommendationSource === 'repology-only'
            ? 'info'
            : ev.recommendationSource === 'official-only'
              ? 'warning'
              : 'default'
      ),
      makeBadge(stateBadgeText, stateBadgeTone),
      makeBadge(assigneeBadgeText, ev.assignmentKnown && ev.isUnassigned ? 'nominal' : 'warning'),
      makeBadge(freshBadgeLabel, freshnessTone(freshStatus)),
      makeBadge(updatedBadgeLabel),
      makeBadge(dupBadgeText, duplicateTone(dupStatus))
    );
    if (!ev.isActionable && ev.state === 'OPEN' && ev.assignmentKnown && ev.isUnassigned) {
      badges.appendChild(makeBadge(ev.availabilityStatus || 'Not actionable', 'critical'));
    } else if (!ev.isActionable) {
      badges.appendChild(makeBadge(`Excluded: ${ev.availabilityStatus || 'Unavailable'}`, 'critical'));
    }
    if (ev.repoArchiveStatus === 'archived' && ev.availabilityStatus !== 'Archived Repo') {
      badges.appendChild(makeBadge('Repo archived', 'critical'));
    } else if (ev.repoArchiveStatus === 'unknown') {
      badges.appendChild(makeBadge('Repo archive: Unknown'));
    }
    if (ev.hasOfficialGoodFirstIssueLabel) {
      badges.appendChild(
        makeBadge(`GitHub label: ${ev.officialGoodFirstIssueLabels[0] || 'good first issue'}`, 'info')
      );
    }
    if (hasProfile && skillMatch) {
      badges.appendChild(
        makeBadge(`Skill match: ${skillMatch.classification}`, skillMatchTone(skillMatch.classification))
      );
    }
    eyebrow.appendChild(badges);

    const titleEl = document.createElement('h3');
    titleEl.className = 'hub-card-title';
    const titleLink = makeExternalLink(ev.htmlUrl, `#${ev.number} ${ev.title} ↗`, 'hub-card-link');
    if (titleLink) titleEl.appendChild(titleLink);
    else titleEl.textContent = `#${ev.number} ${ev.title}`;

    head.append(eyebrow, titleEl);

    // Key beginner decision facts
    const dl = document.createElement('dl');
    dl.className = 'hub-beginner-facts';
    const addFact = (term, val) => {
      const wrap = document.createElement('div');
      wrap.className = 'hub-beginner-fact';
      const dt = document.createElement('dt');
      dt.textContent = term;
      const dd = document.createElement('dd');
      dd.textContent = val;
      wrap.append(dt, dd);
      dl.appendChild(wrap);
    };
    addFact('Actionability', ev.isActionable ? 'Actionable (open & unassigned)' : `${ev.availabilityStatus || 'Excluded'} — ${ev.actionabilityReason}`);
    addFact('Freshness & activity', ev.freshness?.explanation || 'Updated timestamp unavailable.');
    addFact(
      'Eligibility',
      ev.isRepologyRecommended
        ? 'Recommended for beginners'
        : `Excluded: ${ev.recommendationEligibility?.exclusionReasons?.join(' ') || ev.recommendationLabel}`
    );
    addFact('Prerequisites', ev.prerequisites.items.join(', '));
    addFact('Task scope', ev.taskScope.label);
    addFact('Effort', ev.estimatedEffort);
    if (hasProfile && skillMatch) {
      addFact('Skill compatibility', `${skillMatch.classification} — ${skillMatch.why}`);
    }

    // Collapsible breakdown & honest data limits
    const details = document.createElement('details');
    details.className = 'hub-meta-details';
    if (ev.confidence === ASSESSMENT_CONFIDENCE.INSUFFICIENT || !ev.isActionable || freshStatus === ISSUE_FRESHNESS.STALE) {
      details.open = true;
    }
    const detSum = document.createElement('summary');
    detSum.className = 'hub-meta-details-summary';
    detSum.textContent = 'Prerequisites, scope, freshness, duplicates & recommendation reasons';
    const detBody = document.createElement('div');
    detBody.className = 'hub-beginner-details-body';

    const matchedFilesSuffix =
      ev.taskScope.matchedFilesInRepo.length > 0
        ? ` · Confirmed in repo: ${ev.taskScope.matchedFilesInRepo.slice(0, 4).join(', ')}`
        : '';
    const refFilesSuffix =
      ev.taskScope.referencedFiles.length > 0
        ? ` · Referenced: ${ev.taskScope.referencedFiles.slice(0, 4).join(', ')}`
        : '';
    const critList = document.createElement('ul');
    critList.className = 'hub-program-list';
    const archiveLine =
      ev.repoArchiveStatus === 'archived'
        ? 'Archived on GitHub (new contributions are not accepted)'
        : ev.repoArchiveStatus === 'active'
          ? 'Verified active (not archived)'
          : 'Unknown (archive flag omitted in search metadata — use Analyze Repo to verify)';
    const commentSummary =
      typeof ev.commentsCount === 'number'
        ? `${ev.commentsCount} ${ev.commentsCount === 1 ? 'comment' : 'comments'}`
        : 'Comment count unavailable';
    for (const line of [
      `Actionability: ${ev.isActionable ? 'Actionable' : `${ev.availabilityStatus} (${ev.actionabilityReason})`}`,
      `Repository archive status: ${archiveLine}`,
      `Freshness: ${ev.freshness?.explanation || 'Unknown'}${ev.createdAt ? ` (Issue created ${formatDate(ev.createdAt)} — creation date not counted as recent activity)` : ''}`,
      `Duplicates & related: ${ev.duplicateInfo?.reason || 'None detected.'}${ev.duplicateInfo?.scopeLimitation ? ` (${ev.duplicateInfo.scopeLimitation})` : ''}`,
      `Eligibility: ${ev.isRepologyRecommended ? ev.reasons.join(' ') : `Excluded — ${ev.recommendationEligibility?.exclusionReasons?.join(' ') || ev.recommendationLabel}`}`,
      `Prerequisites: ${ev.prerequisites.items.join(', ')} (${ev.prerequisites.detail})`,
      `Task scope: ${ev.taskScope.label} (${ev.taskScope.fileCountNote})${refFilesSuffix}${matchedFilesSuffix}`,
      `Technical complexity: ${ev.technicalComplexity.label}`,
      `Dependencies & blockers: ${ev.dependencies.label}`,
      `Testing requirements: ${ev.testingRequirements.label}`,
      `Setup: ${ev.setupRequired}`,
      `Assessment evidence: description ${ev.bodyStatus}, repository context ${ev.repoContextStatus}, confidence ${ev.confidence}`,
      `Discussion: ${commentSummary}${ev.updatedAt ? ` · Last updated ${formatDate(ev.updatedAt)}` : ''}`,
    ]) {
      const item = document.createElement('li');
      item.textContent = line;
      critList.appendChild(item);
    }
    detBody.appendChild(critList);
    if (ev.duplicateInfo?.targetUrl) {
      const dupLink = makeExternalLink(
        ev.duplicateInfo.targetUrl,
        `View ${ev.duplicateInfo.status === ISSUE_DUPLICATE_STATUS.VERIFIED_DUPLICATE ? 'original issue' : 'referenced issue'} ${ev.duplicateInfo.targetLabel || ''} ↗`.trim(),
        'hub-source-ref-link'
      );
      if (dupLink) detBody.appendChild(dupLink);
    }
    if (hasProfile && skillMatch) {
      const skillTitle = document.createElement('h4');
      skillTitle.className = 'hub-program-col-title';
      skillTitle.textContent = `Student skill match: ${skillMatch.classification}`;
      detBody.appendChild(skillTitle);
      appendSkillMatchBreakdown(detBody, skillMatch);
      const skillPathwayBtn = document.createElement('button');
      skillPathwayBtn.type = 'button';
      skillPathwayBtn.className = 'btn btn-secondary btn-sm hub-skill-pathway-cta';
      skillPathwayBtn.dataset.skillPrepareIssueId = ev.id;
      skillPathwayBtn.textContent = 'Prepare to Contribute';
      skillPathwayBtn.addEventListener(
        'click',
        () => openIssuePathway({ issueEval: ev, rawIssue, sourceTab: 'issues' }),
        { signal }
      );
      detBody.appendChild(skillPathwayBtn);
    }
    if (ev.cautions.length > 0) {
      const cautionsP = document.createElement('p');
      cautionsP.className = 'hub-program-status-reason';
      cautionsP.textContent = `Watch out / limits: ${ev.cautions.join(' ')}`;
      detBody.appendChild(cautionsP);
    }
    details.append(detSum, detBody);

    const actions = document.createElement('div');
    actions.className = 'hub-card-actions';
    const prepareBtn = document.createElement('button');
    prepareBtn.type = 'button';
    prepareBtn.className = 'btn btn-primary btn-sm';
    prepareBtn.dataset.prepareIssueId = ev.id;
    prepareBtn.textContent = 'Prepare to Contribute';
    prepareBtn.addEventListener(
      'click',
      () => openIssuePathway({ issueEval: ev, rawIssue, sourceTab: 'issues' }),
      { signal }
    );
    actions.appendChild(prepareBtn);

    const existingContrib = ev.repoFullName && ev.number ? activeRecordsStore.findByIssue(ev.repoFullName, ev.number) : null;
    const trackBtn = document.createElement('button');
    trackBtn.type = 'button';
    trackBtn.className = 'btn btn-secondary btn-sm';
    if (existingContrib) {
      trackBtn.dataset.viewContributionId = existingContrib.id;
      trackBtn.textContent = `Tracked (${existingContrib.userStatus})`;
      trackBtn.addEventListener(
        'click',
        () => {
          state.selectedIssueId = '';
          state.selectedOrgId = '';
          state.tab = 'contributions';
          state.contribSubTab = 'records';
          syncUrl();
          renderActiveTab();
        },
        { signal }
      );
    } else {
      trackBtn.dataset.addContributionId = ev.id;
      trackBtn.textContent = 'Add to My Contributions';
      trackBtn.addEventListener(
        'click',
        () => {
          const orgEntry = findOrgEntryForIssue(ev.repoFullName, ev.programLabel);
          const res = addIssueToContributions(
            activeRecordsStore,
            activeActivityStore,
            {
              issueEval: ev,
              orgEntry,
              skillProfile: studentSkillProfile,
              skillMatch,
              initialStatus: 'Saved',
            },
            { nowFn }
          );
          if (!res.ok) {
            showStorageFeedback(res.error || 'Could not save contribution record.');
            return;
          }
          contribFeedback = res.alreadyTracked
            ? `Issue #${ev.number} is already in My Contributions.`
            : `Saved #${ev.number} to My Contributions (status: Saved).`;
          contribFeedbackIsError = false;
          renderTabBar();
          paintIssueResults();
          announce(contribFeedback);
        },
        { signal }
      );
    }
    actions.appendChild(trackBtn);

    const openLink = makeExternalLink(ev.htmlUrl, 'Open Issue ↗', 'btn btn-secondary btn-sm');
    if (openLink) actions.appendChild(openLink);
    if (ev.duplicateInfo?.targetUrl) {
      const relLink = makeExternalLink(
        ev.duplicateInfo.targetUrl,
        `${ev.duplicateInfo.status === ISSUE_DUPLICATE_STATUS.VERIFIED_DUPLICATE ? 'Original Issue' : 'Related'} ${ev.duplicateInfo.targetLabel || ''} ↗`.trim(),
        'btn btn-secondary btn-sm'
      );
      if (relLink) actions.appendChild(relLink);
    }

    if (typeof onInspectRepo === 'function' && ev.repoFullName) {
      const analyzeBtn = document.createElement('button');
      analyzeBtn.type = 'button';
      analyzeBtn.className = 'btn btn-secondary btn-sm';
      analyzeBtn.textContent = 'Analyze Repo';
      analyzeBtn.addEventListener('click', () => onInspectRepo(ev.repoFullName), { signal });
      actions.appendChild(analyzeBtn);
    }

    const isPinned = pinnedIds.has(ev.id);
    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = isPinned ? 'btn btn-secondary btn-sm is-pinned' : 'btn btn-secondary btn-sm';
    pinBtn.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
    pinBtn.textContent = isPinned ? 'Pinned' : 'Pin';
    pinBtn.addEventListener(
      'click',
      () =>
        handlePinToggle(
          {
            kind: 'issue',
            id: ev.id,
            title: `#${ev.number} ${ev.title}`,
            programLabel: ev.programLabel || 'GSoC/GSSoC',
            repoFullName: ev.repoFullName,
            difficulty: ev.difficulty,
            difficultyScore: ev.difficultyScore,
            confidence: ev.confidence,
            beginnerSuitability: ev.beginnerSuitability,
            repoArchiveStatus: ev.repoArchiveStatus,
            url: ev.htmlUrl,
            note: `${ev.recommendationLabel} · ${ev.confidence} · ${ev.estimatedEffort}`,
          },
          pinBtn
        ),
      { signal }
    );
    actions.appendChild(pinBtn);

    card.append(head, dl, details, actions);
    li.appendChild(card);
    return li;
  }

  function paintIssueResults() {
    if (!issueResultsHost) return;
    issueResultsHost.replaceChildren();

    if (!issueHasSearched) {
      renderHubEmptyState(issueResultsHost, {
        kind: 'idle',
        badgeLabel: 'Ready to search (0 API calls yet)',
        title: 'Pick a GSoC or GSSoC repository to scan open issues',
        description:
          'Enter or pick one repository above, then click Find Beginner Issues. Repology makes 1 single GitHub REST search request (never modifies GitHub labels).',
        signal,
      });
      return;
    }

    const activeRepo = committedIssueRepo || state.selectedRepo;
    const repoMeta = findRepoMeta(activeRepo);
    const repoAnalysis = getCachedRepoData(activeRepo);
    const evaluated = evaluateBeginnerIssueBatch(
      rawIssueResults,
      (item) => {
        const itemRepo = item?.repository?.fullName;
        return {
          repoMeta: repoMeta || findRepoMeta(itemRepo),
          repoAnalysis:
            itemRepo && itemRepo.toLowerCase() !== activeRepo.toLowerCase()
              ? getCachedRepoData(itemRepo)
              : repoAnalysis,
        };
      },
      { nowMs: nowFn() }
    );
    const filteredByRules = filterEvaluatedIssues(evaluated, {
      source: state.issueSourceFilter,
      difficulty: state.issueDifficultyFilter,
      confidence: state.issueConfidenceFilter,
      freshness: state.issueFreshnessFilter,
      actionability: state.issueActionabilityFilter,
    });
    const hasProfile = hasConfiguredSkillProfile(studentSkillProfile);

    if (!hasProfile && state.issueSkillMatchFilter !== 'all') {
      renderHubEmptyState(issueResultsHost, {
        kind: 'empty',
        badgeLabel: 'Skill Profile Required',
        title: 'Create a Student Skill Profile to filter issues by skill match',
        description: 'Build your local skill profile to classify issues cleanly without guesswork or AI scoring.',
        primaryAction: {
          label: 'Create Skill Profile',
          variant: 'primary',
          onClick: () => {
            state.selectedOrgId = '';
            state.tab = 'profile';
            syncUrl();
            renderActiveTab();
          },
        },
        secondaryAction: {
          label: 'Reset skill match filter',
          onClick: () => {
            state.issueSkillMatchFilter = 'all';
            renderIssuesTab();
          },
        },
        signal,
      });
      return;
    }

    const orgForRepo =
      isSnapshotsLoaded() && activeRepo
        ? getLoadedEntries(2026).find((e) => e.primaryRepoFullName?.toLowerCase() === activeRepo.toLowerCase()) || null
        : null;
    const matchByIssueId = new Map();
    let filtered = filteredByRules;
    if (hasProfile) {
      for (const ev of filteredByRules) {
        const itemRepo = ev.repoFullName || activeRepo;
        const itemMeta = itemRepo.toLowerCase() === activeRepo.toLowerCase() ? repoMeta : findRepoMeta(itemRepo);
        const itemAnalysis =
          itemRepo.toLowerCase() === activeRepo.toLowerCase() ? repoAnalysis : getCachedRepoData(itemRepo);
        matchByIssueId.set(
          ev.id,
          matchIssueWithProfile(ev, studentSkillProfile, {
            repoMeta: itemMeta,
            repoAnalysis: itemAnalysis,
            orgEntry: orgForRepo,
          })
        );
      }
      if (state.issueSkillMatchFilter !== 'all') {
        filtered = filteredByRules.filter((ev) => matchesSkillFilter(matchByIssueId.get(ev.id), state.issueSkillMatchFilter));
      }
      if (state.issueSort === 'skill-match') {
        filtered = [...filtered].sort((a, b) => compareBySkillMatch(matchByIssueId.get(a.id), matchByIssueId.get(b.id)));
      }
    }

    const summaryBar = document.createElement('div');
    summaryBar.className = 'hub-section-head';
    const summaryTitleWrap = document.createElement('div');
    const summaryTitle = document.createElement('h2');
    summaryTitle.className = 'hub-section-title';
    summaryTitle.textContent = `${filtered.length} of ${evaluated.length} issues shown`;
    const summaryHint = document.createElement('p');
    summaryHint.className = 'hub-program-status-reason';
    summaryHint.textContent =
      'Recommended actionable picks appear first; stale, closed, assigned, blocked, and unknown issues remain visible below for review. Duplicate detection covers only this fetched search page.';
    summaryTitleWrap.append(summaryTitle, summaryHint);
    const metaBadges = document.createElement('div');
    metaBadges.className = 'hub-card-actions';
    metaBadges.append(
      makeBadge(`Official GFI: ${filtered.filter((i) => i.hasOfficialGoodFirstIssueLabel).length}`, 'info'),
      makeBadge(`Repology picks: ${filtered.filter((i) => i.isRepologyRecommended).length}`, 'nominal'),
      makeBadge(`Actionable: ${filtered.filter((i) => i.isActionable).length}`, 'nominal'),
      makeBadge(`Fresh: ${filtered.filter((i) => i.freshness?.status === ISSUE_FRESHNESS.FRESH).length}`, 'nominal'),
      makeBadge(`Stale: ${filtered.filter((i) => i.freshness?.status === ISSUE_FRESHNESS.STALE).length}`, 'warning'),
      makeBadge(`Verified: ${filtered.filter((i) => i.confidence === ASSESSMENT_CONFIDENCE.VERIFIED).length}`, 'nominal'),
      makeBadge(`Estimated: ${filtered.filter((i) => i.confidence === ASSESSMENT_CONFIDENCE.ESTIMATED).length}`, 'warning'),
      makeBadge(
        `Insufficient info: ${filtered.filter((i) => i.confidence === ASSESSMENT_CONFIDENCE.INSUFFICIENT).length}`,
        'default'
      )
    );
    if (hasProfile) {
      const strongIssues = filtered.filter(
        (i) => matchByIssueId.get(i.id)?.classification === SKILL_MATCH_STATUS.STRONG
      ).length;
      const learnIssues = filtered.filter(
        (i) => matchByIssueId.get(i.id)?.classification === SKILL_MATCH_STATUS.LEARNING
      ).length;
      metaBadges.append(
        makeBadge(`Strong Match: ${strongIssues}`, strongIssues > 0 ? 'nominal' : 'default'),
        makeBadge(`Learning: ${learnIssues}`, learnIssues > 0 ? 'warning' : 'default')
      );
    }
    if (issueIsStaleFallback) {
      metaBadges.appendChild(makeBadge('Stale fallback — revalidate', 'warning'));
    } else if (issueFromClientCache) {
      metaBadges.appendChild(makeBadge('Cached snapshot'));
    } else if (issueMeta?.generatedAt) {
      metaBadges.appendChild(makeBadge(`Fetched ${formatDate(issueMeta.generatedAt)}`));
    }
    if (issueMeta?.incompleteResults || issueMeta?.partialResponse) {
      metaBadges.appendChild(makeBadge('Partial API response', 'warning'));
    }
    const revalidateBtn = document.createElement('button');
    revalidateBtn.type = 'button';
    revalidateBtn.id = 'btn-beginner-revalidate-issues';
    revalidateBtn.className = 'btn btn-secondary btn-sm';
    revalidateBtn.textContent = 'Revalidate state';
    revalidateBtn.addEventListener(
      'click',
      () => {
        if (activeRepo) state.selectedRepo = activeRepo;
        runIssueFetch({ bypassCache: true });
      },
      { signal }
    );
    metaBadges.appendChild(revalidateBtn);
    summaryBar.append(summaryTitleWrap, metaBadges);
    issueResultsHost.appendChild(summaryBar);

    if (
      issueIsStaleFallback ||
      issueMeta?.incompleteResults ||
      issueMeta?.partialResponse ||
      (Number(issueMeta?.malformedItemCount) || 0) > 0
    ) {
      const partialBanner = document.createElement('div');
      partialBanner.className = 'hub-beginner-feedback';
      partialBanner.setAttribute('role', 'status');
      const reasons = [];
      if (issueIsStaleFallback) reasons.push('Showing stale cached fallback while GitHub is rate-limited or unreachable.');
      if (issueMeta?.incompleteResults) reasons.push('GitHub marked this search response as incomplete (timed out partially server-side).');
      if ((Number(issueMeta?.malformedItemCount) || 0) > 0) {
        reasons.push(`Excluded ${issueMeta.malformedItemCount} malformed or incomplete issue record(s) from the response.`);
      }
      if (issueMeta?.totalCountKnown === false) {
        reasons.push('Total match count was omitted in upstream metadata.');
      }
      partialBanner.textContent = `Partial response notice: ${reasons.join(' ')}`;
      issueResultsHost.appendChild(partialBanner);
    }

    if (filtered.length === 0) {
      const emptyWrap = document.createElement('div');
      issueResultsHost.appendChild(emptyWrap);
      renderHubEmptyState(emptyWrap, {
        kind: 'empty',
        badgeLabel: 'No matching issues',
        title: evaluated.length === 0 ? 'No open matching issues returned' : 'No issues match these local filters',
        description:
          evaluated.length === 0
            ? 'Try switching GitHub label filter to "Beginner & help wanted (all)" or pick another GSoC/GSSoC repository.'
            : 'Reset or broaden the local Source, Difficulty, Confidence, Freshness, or Availability filters above (no extra API call).',
        ...(evaluated.length > 0
          ? {
              primaryAction: {
                label: 'Reset local filters',
                variant: 'primary',
                onClick: () => {
                  state.issueSourceFilter = 'all';
                  state.issueDifficultyFilter = 'all';
                  state.issueConfidenceFilter = 'all';
                  state.issueFreshnessFilter = 'all';
                  state.issueActionabilityFilter = 'all';
                  state.issueSkillMatchFilter = 'all';
                  state.issueSort = 'recommended';
                  renderIssuesTab();
                },
              },
            }
          : {}),
        signal,
      });
      return;
    }

    const pinnedIds = new Set(pinStore.list().items.map((p) => p.id));
    const activeSnapshot = activeRepo ? lastValidatedByRepo.get(activeRepo.toLowerCase()) : null;
    const ul = document.createElement('ul');
    ul.className = 'hub-card-list';
    ul.setAttribute('aria-label', 'Evaluated beginner-friendly GitHub issues');
    for (const ev of filtered) {
      const rawMatch =
        rawIssueResults.find((r) => String(r?.id || `${r?.repository?.fullName || activeRepo}#${r?.number}`) === ev.id) ||
        activeSnapshot?.rawItemsById?.get(ev.id) ||
        null;
      ul.appendChild(
        buildIssueCard(ev, pinnedIds, {
          skillMatch: matchByIssueId.get(ev.id) || null,
          hasProfile,
          rawIssue: rawMatch,
        })
      );
    }
    issueResultsHost.appendChild(ul);
  }

  async function runIssueFetch({ bypassCache = false } = {}) {
    if (!issueResultsHost) return;
    const repo = String(state.selectedRepo || '').trim();
    if (!REPO_SLUG_RE.test(repo)) {
      renderHubEmptyState(issueResultsHost, {
        kind: 'empty',
        badgeLabel: 'Repository required',
        title: 'Enter a valid repository (owner/repo)',
        description: 'Pick a GSoC/GSSoC repository from the Organizations tab or type owner/repo above to search open issues with 1 API call.',
        signal,
      });
      return;
    }

    cancelIssueRequest();
    const mySeq = issueSeq;
    const reqAbort = new AbortController();
    issueReqAbort = reqAbort;

    renderHubLoadingState(issueResultsHost, {
      message: `Searching open issues in ${repo} (1 REST request)...`,
      variant: 'cards',
      count: 3,
      onCancel: () => {
        cancelIssueRequest();
        issueHasSearched = false;
        paintIssueResults();
      },
      signal,
    });

    const outcome = await hubClient.fetchIssues(
      {
        repo,
        category: state.issueCategory,
        unassigned: state.issueUnassigned,
        perPage: 25,
        sort: 'updated',
      },
      { lane: 'program-beginner-issues', bypassCache, signal: reqAbort.signal }
    );

    if (signal.aborted || reqAbort.signal.aborted || mySeq !== issueSeq) return;
    issueReqAbort = null;

    if (outcome.aborted) return;
    if (!outcome.ok) {
      if (
        outcome.fromCooldown ||
        outcome.status === 429 ||
        outcome.error?.code === 'RATE_LIMITED' ||
        outcome.cooldown?.active
      ) {
        renderHubRateLimitState(issueResultsHost, {
          mode: 'panel',
          cooldown: outcome.cooldown,
          error: outcome.error,
          onRetry: () => runIssueFetch({ bypassCache: true }),
          nowFn,
          signal,
        });
        return;
      }
      renderHubErrorState(issueResultsHost, {
        status: outcome.status,
        error: outcome.error,
        onRetry: () => runIssueFetch({ bypassCache: true }),
        signal,
      });
      return;
    }

    rawIssueResults = Array.isArray(outcome.items)
      ? outcome.items
      : Array.isArray(outcome.data?.items)
        ? outcome.data.items
        : [];
    issueMeta = outcome.meta || outcome.data?.meta || null;
    issueFromClientCache = Boolean(outcome.fromClientCache);
    issueIsStaleFallback = Boolean(outcome.isStaleFallback || outcome.meta?.cache === 'L1_STALE_FALLBACK');
    committedIssueRepo = repo;
    issueSearchRepoKey = repo.toLowerCase();
    issueSearchIncludedAllStates = state.issueCategory === 'all' && !state.issueUnassigned;
    const repoMeta = findRepoMeta(repo);
    const repoAnalysis = getCachedRepoData(repo);
    const validatedItems = new Map();
    const rawItemsById = new Map();
    for (const rawItem of rawIssueResults) {
      const id = String(rawItem?.id || `${rawItem?.repository?.fullName || repo}#${rawItem?.number}`);
      rawItemsById.set(id, rawItem);
    }
    const evaluatedSnapshot = evaluateBeginnerIssueBatch(
      rawIssueResults,
      (rawItem) => ({
        repoMeta: repoMeta || findRepoMeta(rawItem?.repository?.fullName),
        repoAnalysis,
      }),
      { nowMs: nowFn() }
    );
    for (const ev of evaluatedSnapshot) {
      validatedItems.set(ev.id, ev);
    }
    lastValidatedByRepo.set(issueSearchRepoKey, {
      validatedAt: issueMeta?.generatedAt || new Date(nowFn()).toISOString(),
      isStaleFallback: issueIsStaleFallback,
      broadQuery: issueSearchIncludedAllStates,
      itemsById: validatedItems,
      rawItemsById,
    });
    if (typeof pinStore.update === 'function') {
      for (const ev of evaluatedSnapshot) {
        pinStore.update(ev.id, {
          difficulty: ev.difficulty,
          difficultyScore: ev.difficultyScore,
          confidence: ev.confidence,
          beginnerSuitability: ev.beginnerSuitability,
          repoArchiveStatus: ev.repoArchiveStatus,
        });
      }
      renderTabBar();
    }
    issueHasSearched = true;
    paintIssueResults();
    announce(`Evaluated ${rawIssueResults.length} issues for ${repo}.`);
  }

  function renderIssuesTab() {
    contentHost.replaceChildren();

    const formCard = document.createElement('form');
    formCard.className = 'hub-programs-filter-strip';
    formCard.setAttribute('aria-label', 'Find beginner-friendly GSoC or GSSoC issues');

    const grid = document.createElement('div');
    grid.className = 'hub-filter-controls';

    const repoField = document.createElement('label');
    repoField.className = 'hub-field';
    repoField.setAttribute('for', 'beginner-issue-repo');
    const repoLbl = document.createElement('span');
    repoLbl.className = 'hub-field-label';
    repoLbl.textContent = 'GSoC / GSSoC repo (owner/repo)';
    const repoInput = document.createElement('input');
    repoInput.id = 'beginner-issue-repo';
    repoInput.type = 'text';
    repoInput.className = 'hub-select';
    repoInput.placeholder = 'e.g. django/django';
    repoInput.value = state.selectedRepo;
    repoInput.setAttribute('list', 'beginner-repo-suggestions');
    repoField.append(repoLbl, repoInput);

    // Quick suggestions datalist from effective entries (reflects inspected Easy/Medium updates, 0 API calls)
    const datalist = document.createElement('datalist');
    datalist.id = 'beginner-repo-suggestions';
    const loaded = getEffectiveEntries();
    const suggested = filterSuitabilityEntries(loaded, { difficulty: 'easy-medium' })
      .filter((e) => e.primaryRepoFullName)
      .slice(0, 60);
    for (const s of suggested) {
      const opt = document.createElement('option');
      opt.value = s.primaryRepoFullName;
      opt.label = `${s.name} (${s.programLabel} · ${s.difficulty})`;
      datalist.appendChild(opt);
    }
    repoField.appendChild(datalist);
    grid.appendChild(repoField);

    const catSelect = makeSelect(
      'beginner-issue-category',
      'GitHub label filter',
      [
        { value: 'all', label: 'Beginner & help wanted (all)' },
        { value: 'good-first-issue', label: 'Official "good first issue"' },
        { value: 'documentation', label: 'Documentation' },
        { value: 'help-wanted', label: 'Help wanted' },
      ],
      state.issueCategory,
      grid
    );

    const srcSelect = makeSelect(
      'beginner-issue-source',
      'Recommendation type',
      [
        { value: 'all', label: 'All fetched issues' },
        { value: 'recommended', label: 'Recommended for beginners' },
        { value: 'official', label: 'Official "good first issue"' },
        { value: 'repology-only', label: 'Repology pick (no official label)' },
      ],
      state.issueSourceFilter,
      grid
    );

    const diffSelect = makeSelect(
      'beginner-issue-difficulty',
      'Difficulty (1–10 band)',
      [
        { value: 'all', label: 'All difficulties' },
        { value: 'easy-medium', label: 'Easy & Medium' },
        { value: 'easy', label: 'Easy (1–3)' },
        { value: 'medium', label: 'Medium (4–6)' },
        { value: 'hard', label: 'Hard (7–10)' },
        { value: 'unknown', label: 'Unknown (insufficient info)' },
      ],
      state.issueDifficultyFilter,
      grid
    );

    const confSelect = makeSelect(
      'beginner-issue-confidence',
      'Assessment confidence',
      [
        { value: 'all', label: 'All confidence states' },
        { value: 'verified', label: 'Verified (direct evidence)' },
        { value: 'estimated', label: 'Estimated (heuristic)' },
        { value: 'insufficient', label: 'Insufficient Information' },
      ],
      state.issueConfidenceFilter,
      grid
    );

    const freshnessSelect = makeSelect(
      'beginner-issue-freshness',
      'Freshness',
      [
        { value: 'all', label: 'All activity ages' },
        { value: 'fresh', label: 'Fresh (<= 30 days)' },
        { value: 'fresh-aging', label: 'Fresh & Aging (<= 90 days)' },
        { value: 'aging', label: 'Aging (31–90 days)' },
        { value: 'stale', label: 'Stale (> 90 days)' },
        { value: 'unknown', label: 'Unknown activity' },
      ],
      state.issueFreshnessFilter,
      grid
    );

    const actionabilitySelect = makeSelect(
      'beginner-issue-actionability',
      'Availability',
      [
        { value: 'all', label: 'All statuses' },
        { value: 'actionable', label: 'Actionable only (open & unassigned)' },
        { value: 'excluded', label: 'Excluded / non-recommended' },
      ],
      state.issueActionabilityFilter,
      grid
    );

    const issueSkillMatchSelect = makeSelect(
      'beginner-issue-skill-match',
      'Skill match',
      SKILL_MATCH_FILTER_OPTIONS,
      state.issueSkillMatchFilter,
      grid
    );

    const issueSortSelect = makeSelect(
      'beginner-issue-sort',
      'Sort issues',
      [
        { value: 'recommended', label: 'Recommended first' },
        { value: 'skill-match', label: 'Best Skill Match' },
      ],
      state.issueSort,
      grid
    );

    const controlsRow = document.createElement('div');
    controlsRow.className = 'hub-card-actions';

    const unassignedWrap = document.createElement('label');
    unassignedWrap.className = 'hub-checkbox-label';
    const unassignedCb = document.createElement('input');
    unassignedCb.type = 'checkbox';
    unassignedCb.id = 'beginner-issue-unassigned';
    unassignedCb.checked = state.issueUnassigned;
    const unassignedTxt = document.createElement('span');
    unassignedTxt.textContent = 'Unassigned only';
    unassignedWrap.append(unassignedCb, unassignedTxt);

    const searchBtn = document.createElement('button');
    searchBtn.type = 'submit';
    searchBtn.id = 'btn-beginner-find-issues';
    searchBtn.className = 'btn btn-primary btn-sm';
    searchBtn.textContent = 'Find Beginner Issues';

    controlsRow.append(unassignedWrap, searchBtn);
    formCard.append(grid, controlsRow);
    contentHost.appendChild(formCard);

    issueResultsHost = document.createElement('div');
    issueResultsHost.id = 'beginner-issues-results';
    contentHost.appendChild(issueResultsHost);

    formCard.addEventListener(
      'submit',
      (e) => {
        e.preventDefault();
        state.selectedRepo = repoInput.value.trim();
        state.issueCategory = catSelect.value;
        state.issueUnassigned = unassignedCb.checked;
        syncUrl();
        runIssueFetch();
      },
      { signal }
    );

    srcSelect.addEventListener('change', () => {
      state.issueSourceFilter = srcSelect.value;
      paintIssueResults();
    }, { signal });
    diffSelect.addEventListener('change', () => {
      state.issueDifficultyFilter = diffSelect.value;
      paintIssueResults();
    }, { signal });
    confSelect.addEventListener('change', () => {
      state.issueConfidenceFilter = confSelect.value;
      paintIssueResults();
    }, { signal });
    freshnessSelect.addEventListener('change', () => {
      state.issueFreshnessFilter = freshnessSelect.value;
      paintIssueResults();
    }, { signal });
    actionabilitySelect.addEventListener('change', () => {
      state.issueActionabilityFilter = actionabilitySelect.value;
      paintIssueResults();
    }, { signal });
    issueSkillMatchSelect.addEventListener('change', () => {
      state.issueSkillMatchFilter = issueSkillMatchSelect.value;
      paintIssueResults();
    }, { signal });
    issueSortSelect.addEventListener('change', () => {
      state.issueSort = issueSortSelect.value;
      paintIssueResults();
    }, { signal });

    if (!isSnapshotsLoaded()) ensureLoaded();
    paintIssueResults();
  }

  function renderPinnedTab() {
    contentHost.replaceChildren();
    if (!isSnapshotsLoaded() && !snapshotError) {
      ensureLoaded();
    }
    const res = pinStore.list();
    if (!res.ok) {
      showStorageFeedback(res.error || 'Browser storage is unavailable.');
    }

    const head = document.createElement('div');
    head.className = 'hub-section-head';
    const title = document.createElement('h2');
    title.className = 'hub-section-title';
    title.textContent = `Pinned beginner recommendations (${res.items.length})`;
    head.appendChild(title);
    if (res.items.length > 0) {
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.id = 'btn-beginner-clear-pins';
      clearBtn.className = 'btn btn-secondary btn-sm';
      clearBtn.textContent = 'Clear all pins';
      clearBtn.addEventListener(
        'click',
        () => {
          const cleared = pinStore.clear();
          if (!cleared.ok) {
            showStorageFeedback(cleared.error || 'Could not clear pins.');
            return;
          }
          renderTabBar();
          renderPinnedTab();
          announce('Cleared all pinned beginner recommendations.');
        },
        { signal }
      );
      head.appendChild(clearBtn);
    }
    contentHost.appendChild(head);

    if (res.items.length === 0) {
      renderHubEmptyState(contentHost, {
        kind: 'empty',
        badgeLabel: 'Saved locally (no database)',
        title: 'No pinned GSoC or GSSoC picks yet',
        description:
          'Click Pin on any organization or beginner issue to save it in this browser for later.',
        primaryAction: {
          label: 'Browse Organizations',
          variant: 'primary',
          onClick: () => {
            state.tab = 'orgs';
            syncUrl();
            renderActiveTab();
          },
        },
        signal,
      });
      return;
    }

    const ul = document.createElement('ul');
    ul.className = 'hub-card-list hub-card-list--grid';
    ul.setAttribute('aria-label', 'Pinned beginner recommendations');

    const liveOrgs2026 = isSnapshotsLoaded() ? getEffectiveEntries(2026) : [];
    const liveOrgs2027 = isSnapshotsLoaded() ? getEffectiveEntries(2027) : [];
    const liveOrgsById = new Map([...liveOrgs2026, ...liveOrgs2027].map((e) => [e.id.toLowerCase(), e]));

    const resolveLivePinnedItem = (saved) => {
      if (saved.kind === 'org') {
        const liveOrg = liveOrgsById.get(String(saved.id || '').toLowerCase());
        if (!liveOrg) return { item: saved, freshIssue: null, liveArchiveStatus: null, repoNote: '', skillMatch: null };
        const diffProv =
          liveOrg.assessment?.provenance === 'verified'
            ? 'Verified'
            : liveOrg.difficultyStatus === 'INSUFFICIENT_INFORMATION'
              ? 'Unavailable'
              : 'Estimate';
        const scopeNote =
          liveOrg.assessment?.inspectedRepoScope?.mode && liveOrg.assessment.inspectedRepoScope.mode !== 'none'
            ? liveOrg.assessment.inspectedRepoScope.summary
            : '';
        const contribs = liveOrg.assessment?.inspectedRepoScope?.contributingRepos || [];
        const liveOrgArchiveStatus =
          contribs.length > 0 && contribs.every((c) => c.archiveStatus === 'archived')
            ? 'archived'
            : contribs.some((c) => c.archiveStatus === 'active')
              ? 'active'
              : 'unknown';
        const freshNote = [
          liveOrg.languages.length > 0 ? liveOrg.languages.join(', ') : '',
          liveOrg.docsClarityStatus,
          liveOrg.intakeLabel,
        ]
          .filter(Boolean)
          .join(' · ');
        const liveOrgAnalysis = liveOrg.primaryRepoFullName ? getCachedRepoData(liveOrg.primaryRepoFullName) : null;
        return {
          item: {
            ...saved,
            difficulty: liveOrg.difficulty || saved.difficulty,
            difficultyScore: liveOrg.difficultyScore ?? saved.difficultyScore,
            note: freshNote || saved.note,
          },
          freshIssue: null,
          liveArchiveStatus: liveOrgArchiveStatus,
          repoNote:
            liveOrgArchiveStatus === 'archived'
              ? `Live org evaluation (${diffProv}): Repository verified Archived on GitHub.`
              : scopeNote
                ? `Live org evaluation (${diffProv}): ${scopeNote}`
                : '',
          skillMatch: hasConfiguredSkillProfile(studentSkillProfile)
            ? matchOrganizationWithProfile(liveOrg, studentSkillProfile, { analysisData: liveOrgAnalysis })
            : null,
        };
      }

      const repoKey = String(saved.repoFullName || '').toLowerCase();
      const liveAnalysis = saved.repoFullName ? getCachedRepoData(saved.repoFullName) : null;
      const snapshot = repoKey ? lastValidatedByRepo.get(repoKey) : null;
      const rawMatch = repoKey
        ? rawIssueResults.find(
            (r) =>
              String(r?.id || `${r?.repository?.fullName || saved.repoFullName}#${r?.number}`).toLowerCase() ===
              String(saved.id || '').toLowerCase()
          ) || snapshot?.rawItemsById?.get(saved.id) || null
        : null;
      let fresh = null;
      if (rawMatch) {
        const evaluated = evaluateBeginnerIssueBatch(
          [rawMatch],
          () => ({ repoMeta: findRepoMeta(saved.repoFullName), repoAnalysis: liveAnalysis }),
          { nowMs: nowFn() }
        );
        fresh = evaluated[0] || null;
      } else if (repoKey) {
        fresh = snapshot?.itemsById?.get(saved.id) || null;
      }

      const liveArchiveStatus =
        liveAnalysis?.metadata?.archived === true
          ? 'archived'
          : liveAnalysis?.metadata?.archived === false
            ? 'active'
            : fresh?.repoArchiveStatus && fresh.repoArchiveStatus !== 'unknown'
              ? fresh.repoArchiveStatus
              : saved.repoArchiveStatus || 'unknown';

      if (liveArchiveStatus === 'archived' && (!fresh || fresh.repoArchiveStatus !== 'archived')) {
        const archivedIssue = fresh
          ? {
              ...fresh,
              repoArchiveStatus: 'archived',
              isActionable: false,
              availabilityStatus: 'Archived Repo',
              actionabilityReason: 'Repository is archived on GitHub; new contributions are not accepted.',
              beginnerSuitability: BEGINNER_SUITABILITY.NOT_SUITABLE,
            }
          : {
              id: saved.id,
              title: saved.title,
              repoFullName: saved.repoFullName,
              difficulty: saved.difficulty || 'Unknown',
              difficultyScore: saved.difficultyScore ?? null,
              confidence: ASSESSMENT_CONFIDENCE.VERIFIED,
              beginnerSuitability: BEGINNER_SUITABILITY.NOT_SUITABLE,
              isActionable: false,
              availabilityStatus: 'Archived Repo',
              actionabilityReason: 'Repository is archived on GitHub; new contributions are not accepted.',
              bodyStatus: 'unavailable',
              requiredSkills: [],
              prerequisites: { items: [] },
              taskScope: { referencedFiles: [] },
              labels: [],
            };
        return {
          item: {
            ...saved,
            difficulty: fresh?.difficulty || saved.difficulty,
            difficultyScore: fresh?.difficultyScore ?? saved.difficultyScore,
            confidence: liveAnalysis ? ASSESSMENT_CONFIDENCE.VERIFIED : fresh?.confidence || saved.confidence,
            beginnerSuitability: BEGINNER_SUITABILITY.NOT_SUITABLE,
            repoArchiveStatus: 'archived',
          },
          freshIssue: fresh ? archivedIssue : null,
          liveArchiveStatus: 'archived',
          repoNote: 'Repository verified Archived on GitHub — excluded from recommendations.',
          skillMatch: hasConfiguredSkillProfile(studentSkillProfile)
            ? matchIssueWithProfile(archivedIssue, studentSkillProfile, {
                repoMeta: saved.repoFullName ? findRepoMeta(saved.repoFullName) : null,
                repoAnalysis: liveAnalysis,
              })
            : null,
        };
      }

      const pinIssueForMatch =
        fresh || {
          id: saved.id,
          title: saved.title,
          repoFullName: saved.repoFullName,
          difficulty: saved.difficulty || 'Unknown',
          difficultyScore: saved.difficultyScore ?? null,
          confidence: saved.confidence || ASSESSMENT_CONFIDENCE.INSUFFICIENT,
          beginnerSuitability: saved.beginnerSuitability || BEGINNER_SUITABILITY.REVIEW_NEEDED,
          isActionable: true,
          availabilityStatus: 'Actionable',
          bodyStatus: 'unavailable',
          requiredSkills: [],
          prerequisites: { items: [] },
          taskScope: { referencedFiles: [] },
          labels: [],
        };

      return {
        item: fresh
          ? {
              ...saved,
              difficulty: fresh.difficulty,
              difficultyScore: fresh.difficultyScore,
              confidence: fresh.confidence,
              beginnerSuitability: fresh.beginnerSuitability,
              repoArchiveStatus: liveArchiveStatus,
            }
          : { ...saved, repoArchiveStatus: liveArchiveStatus },
        freshIssue: fresh,
        liveArchiveStatus,
        repoNote: '',
        skillMatch: hasConfiguredSkillProfile(studentSkillProfile)
          ? matchIssueWithProfile(pinIssueForMatch, studentSkillProfile, {
              repoMeta: saved.repoFullName ? findRepoMeta(saved.repoFullName) : null,
              repoAnalysis: liveAnalysis,
            })
          : null,
      };
    };

    for (const savedItem of res.items) {
      const { item, freshIssue: fresh, liveArchiveStatus, repoNote, skillMatch } = resolveLivePinnedItem(savedItem);
      const savedRepoKey = String(item.repoFullName || '').toLowerCase();
      const savedSnapshot = savedRepoKey ? lastValidatedByRepo.get(savedRepoKey) : null;
      const pinnedRawMatch =
        item.kind === 'issue'
          ? rawIssueResults.find(
              (r) =>
                String(r?.id || `${r?.repository?.fullName || item.repoFullName}#${r?.number}`).toLowerCase() ===
                String(item.id || '').toLowerCase()
            ) ||
            savedSnapshot?.rawItemsById?.get(item.id) ||
            null
          : null;
      const li = document.createElement('li');
      li.className = 'hub-card-list-item';
      const card = document.createElement('article');
      card.className = 'hub-card hub-beginner-card';

      const eyebrow = document.createElement('div');
      eyebrow.className = 'hub-card-eyebrow';
      eyebrow.textContent = `${item.kind === 'issue' ? 'Issue' : 'Organization'}${item.programLabel ? ` · ${item.programLabel}` : ''}`;
      if (item.difficulty) {
        eyebrow.appendChild(
          makeBadge(
            item.difficulty === 'Unknown' || item.difficulty === ORG_DIFFICULTY_LEVELS.INSUFFICIENT
              ? `Difficulty: ${item.difficulty}`
              : item.difficultyScore
                ? `${item.difficultyScore}/10 · ${item.difficulty}`
                : item.difficulty,
            difficultyTone(item.difficulty)
          )
        );
      }
      if (item.beginnerSuitability) {
        eyebrow.appendChild(
          makeBadge(`Repology: ${item.beginnerSuitability}`, suitabilityTone(item.beginnerSuitability))
        );
      }
      if (item.confidence) {
        eyebrow.appendChild(
          makeBadge(`Confidence: ${item.confidence}`, confidenceTone(item.confidence))
        );
      }
      if (item.kind === 'issue') {
        if (liveArchiveStatus === 'archived') {
          eyebrow.appendChild(makeBadge('Repo archived (Excluded)', 'critical'));
        } else if (liveArchiveStatus === 'active') {
          eyebrow.appendChild(makeBadge('Repo verified active', 'nominal'));
        } else {
          eyebrow.appendChild(makeBadge('Repo archive: Unknown'));
        }
      } else if (liveArchiveStatus === 'archived') {
        eyebrow.appendChild(makeBadge('Repo archived', 'critical'));
      }
      if (skillMatch) {
        eyebrow.appendChild(makeBadge(`Skill match: ${skillMatch.classification}`, skillMatchTone(skillMatch.classification)));
      }

      let statusNote = repoNote;
      if (item.kind === 'issue' && item.repoFullName) {
        const snapshot = lastValidatedByRepo.get(item.repoFullName.toLowerCase());
        if (fresh) {
          const stateBadgeText =
            liveArchiveStatus === 'archived'
              ? 'Archived repo on latest check'
              : fresh.state !== 'OPEN'
                ? 'Closed on latest check'
                : !fresh.isUnassigned
                  ? 'Assigned on latest check'
                  : fresh.isActionable
                    ? 'Still open & unassigned'
                    : 'Blocked on latest check';
          eyebrow.appendChild(
            makeBadge(stateBadgeText, fresh.isActionable && fresh.isUnassigned ? 'nominal' : 'warning')
          );
          statusNote = snapshot?.isStaleFallback
            ? 'Latest check used stale fallback data; confirm on GitHub.'
            : snapshot?.validatedAt
              ? `Revalidated ${formatDate(snapshot.validatedAt)}.`
              : statusNote || 'Synced with latest Core repository analysis.';
        } else if (snapshot?.broadQuery) {
          eyebrow.appendChild(makeBadge('Not in latest open labeled search', 'warning'));
          statusNote =
            'May be closed, relabeled, or outside the top 25 returned issues; confirm on GitHub before starting.';
        } else if (!statusNote) {
          statusNote = 'Saved snapshot — revalidate state before starting.';
        }
      }

      const h3 = document.createElement('h3');
      h3.className = 'hub-card-title';
      h3.textContent = item.title;

      const meta = document.createElement('p');
      meta.className = 'hub-card-desc';
      const matchSummaryText = skillMatch ? `Skill match: ${skillMatch.classification} — ${skillMatch.why}` : '';
      meta.textContent =
        [item.repoFullName, item.note, statusNote, matchSummaryText].filter(Boolean).join(' · ') ||
        'Saved recommendation';

      const actions = document.createElement('div');
      actions.className = 'hub-card-actions';
      if (item.kind === 'issue') {
        const buildPinnedIssueEval = () =>
          fresh || {
            id: item.id,
            number: parseIssueSlugId(item.id).number ?? '',
            title: item.title,
            htmlUrl: item.url || parseIssueSlugId(item.id).htmlUrl || '',
            repoFullName: item.repoFullName || '',
            programLabel: item.programLabel || 'GSoC/GSSoC',
            state: 'OPEN',
            isUnassigned: true,
            assignmentKnown: false,
            isActionable: liveArchiveStatus !== 'archived',
            availabilityStatus: liveArchiveStatus === 'archived' ? 'Archived Repo' : 'Pinned Snapshot',
            actionabilityReason:
              liveArchiveStatus === 'archived'
                ? 'Repository is archived on GitHub; new contributions are not accepted.'
                : 'Revalidate issue in Issues tab to confirm live open/unassigned state.',
            repoArchiveStatus: liveArchiveStatus || 'unknown',
            difficulty: item.difficulty || 'Unknown',
            difficultyScore: item.difficultyScore ?? null,
            confidence: liveArchiveStatus === 'archived' ? ASSESSMENT_CONFIDENCE.VERIFIED : item.confidence || ASSESSMENT_CONFIDENCE.INSUFFICIENT,
            beginnerSuitability:
              liveArchiveStatus === 'archived'
                ? BEGINNER_SUITABILITY.NOT_SUITABLE
                : item.beginnerSuitability || BEGINNER_SUITABILITY.REVIEW_NEEDED,
            bodyStatus: 'unavailable',
            requiredSkills: [],
            prerequisites: { items: ['Read full GitHub issue before starting'], detail: 'Saved pin summary only; description body not cached.' },
            taskScope: { label: 'Unknown', referencedFiles: [], matchedFilesInRepo: [], fileCountNote: 'Not cached in pin snapshot.' },
            testingRequirements: { label: 'Unknown' },
            testingRequired: 'Unknown',
            dependencies: { items: [] },
            freshness: { status: 'Unknown', statusLabel: 'Unknown', explanation: 'Revalidate issue to check latest activity.' },
            duplicateInfo: { status: ISSUE_DUPLICATE_STATUS.NONE, reason: 'Duplicate check requires revalidation.' },
            labels: [],
            evidenceLimitations: ['Opened from saved pin snapshot; revalidate issue before starting.'],
            reasons: [],
          };

        const prepareBtn = document.createElement('button');
        prepareBtn.type = 'button';
        prepareBtn.className = 'btn btn-primary btn-sm';
        prepareBtn.dataset.prepareIssueId = item.id;
        prepareBtn.textContent = 'Prepare to Contribute';
        prepareBtn.addEventListener(
          'click',
          () => {
            openIssuePathway({
              issueEval: buildPinnedIssueEval(),
              rawIssue: pinnedRawMatch,
              pinnedItem: item,
              sourceTab: 'pinned',
            });
          },
          { signal }
        );
        actions.appendChild(prepareBtn);

        const parsedPinned = parseIssueSlugId(item.id);
        const existingPinContrib = item.repoFullName && parsedPinned.number
          ? activeRecordsStore.findByIssue(item.repoFullName, parsedPinned.number)
          : null;
        const pinTrackBtn = document.createElement('button');
        pinTrackBtn.type = 'button';
        pinTrackBtn.className = 'btn btn-secondary btn-sm';
        if (existingPinContrib) {
          pinTrackBtn.dataset.viewContributionId = existingPinContrib.id;
          pinTrackBtn.textContent = `Tracked (${existingPinContrib.userStatus})`;
          pinTrackBtn.addEventListener(
            'click',
            () => {
              state.tab = 'contributions';
              state.contribSubTab = 'records';
              syncUrl();
              renderActiveTab();
            },
            { signal }
          );
        } else {
          pinTrackBtn.dataset.addContributionId = item.id;
          pinTrackBtn.textContent = 'Track in My Contributions';
          pinTrackBtn.addEventListener(
            'click',
            () => {
              const evForTrack = buildPinnedIssueEval();
              const orgEntry = findOrgEntryForIssue(evForTrack.repoFullName, evForTrack.programLabel);
              const res = addIssueToContributions(
                activeRecordsStore,
                activeActivityStore,
                {
                  issueEval: evForTrack,
                  orgEntry,
                  skillProfile: studentSkillProfile,
                  skillMatch,
                  initialStatus: 'Saved',
                },
                { nowFn }
              );
              if (!res.ok) {
                showStorageFeedback(res.error || 'Could not save contribution record.');
                return;
              }
              renderTabBar();
              renderPinnedTab();
              announce(`Saved pinned issue to My Contributions.`);
            },
            { signal }
          );
        }
        actions.appendChild(pinTrackBtn);
      }
      const ext = makeExternalLink(item.url, item.kind === 'issue' ? 'Open Issue ↗' : 'Official Source ↗');
      if (ext) actions.appendChild(ext);
      if (item.kind === 'issue' && item.repoFullName) {
        const revalBtn = document.createElement('button');
        revalBtn.type = 'button';
        revalBtn.className = 'btn btn-secondary btn-sm';
        revalBtn.textContent = 'Revalidate in Issues';
        revalBtn.addEventListener(
          'click',
          () => openRepoIssuesTab(item.repoFullName, { includeAllStates: true, bypassCache: true }),
          { signal }
        );
        actions.appendChild(revalBtn);
      }
      if (typeof onInspectRepo === 'function' && item.repoFullName) {
        const analyzeBtn = document.createElement('button');
        analyzeBtn.type = 'button';
        analyzeBtn.className = 'btn btn-secondary btn-sm';
        analyzeBtn.textContent = 'Analyze Repo';
        analyzeBtn.addEventListener('click', () => onInspectRepo(item.repoFullName), { signal });
        actions.appendChild(analyzeBtn);
      }
      const unpinBtn = document.createElement('button');
      unpinBtn.type = 'button';
      unpinBtn.className = 'btn btn-secondary btn-sm';
      unpinBtn.textContent = 'Unpin';
      unpinBtn.addEventListener(
        'click',
        () => {
          const out = pinStore.remove(item.id);
          if (!out.ok) {
            showStorageFeedback(out.error || 'Could not remove pin.');
            return;
          }
          renderTabBar();
          renderPinnedTab();
          announce(`Removed ${item.title} from pins.`);
        },
        { signal }
      );
      actions.appendChild(unpinBtn);

      card.append(eyebrow, h3, meta, actions);
      li.appendChild(card);
      ul.appendChild(li);
    }

    contentHost.appendChild(ul);
  }

  function provenanceBadgeLabel(prov) {
    if (prov === 'verified') return { text: 'Verified', tone: 'nominal' };
    if (prov === 'historical') return { text: 'Historical record', tone: 'info' };
    if (prov === 'estimate') return { text: 'Estimate', tone: 'info' };
    return { text: 'Unavailable', tone: 'default' };
  }

  function resolveEffectiveOrgAssessment(entry, inspectedReposOrData = null, issuesSample = null) {
    const inspectedRepos = Array.isArray(inspectedReposOrData)
      ? inspectedReposOrData
      : inspectedReposOrData
        ? [{ fullName: entry?.primaryRepoFullName || 'inspected/repo', role: 'primary', analysisData: inspectedReposOrData }]
        : [];
    const primaryData = inspectedRepos.find((r) => r.role === 'primary')?.analysisData || null;
    const hasInspected = inspectedRepos.length > 0;
    const hasIssues = Array.isArray(issuesSample) && issuesSample.length > 0;
    const alreadySynced =
      entry?.assessment &&
      entry.assessment.hasInspectedRepo === hasInspected &&
      entry.assessment.hasSampledIssues === hasIssues &&
      (!hasInspected ||
        (entry.assessment.inspectedRepoScope?.contributingRepos?.length || 0) === inspectedRepos.length);
    const assessment =
      !alreadySynced && (hasInspected || hasIssues || !entry.assessment)
        ? evaluateOrganizationAssessment(entry, {
            analysisData: primaryData,
            inspectedRepos,
            issuesSample,
            nowMs: nowFn(),
          })
        : entry.assessment;
    let basisLabel = entry.difficultyBasisLabel;
    if (!alreadySynced && (hasInspected || hasIssues)) {
      if (assessment.difficulty === ORG_DIFFICULTY_LEVELS.INSUFFICIENT) {
        basisLabel = 'Insufficient Information';
      } else if (entry.isCurrentRecommendation) {
        basisLabel = `${assessment.difficulty} (${assessment.provenance === 'verified' ? 'verified' : 'estimate'})`;
      } else {
        basisLabel = `${assessment.difficulty} (historical ${entry.year} estimate)`;
      }
    }
    return { assessment, basisLabel };
  }

  function appendAssessmentExplanation(container, assessment, { compact = false } = {}) {
    if (!assessment) return;
    const { dimensions, explanation } = assessment;

    const whyP = document.createElement('p');
    whyP.className = 'hub-program-status-reason';
    whyP.textContent = explanation.why;
    container.appendChild(whyP);

    const dimUl = document.createElement('ul');
    dimUl.className = compact ? 'hub-program-list' : 'hub-profile-checklist';
    for (const [key, label] of DIFFICULTY_DIMENSION_ROWS) {
      const dim = dimensions?.[key];
      if (!dim) continue;
      if (compact) {
        const li = document.createElement('li');
        li.textContent = `${label}: ${dim.rating} (${provenanceBadgeLabel(dim.provenance).text}) — ${dim.summary}`;
        dimUl.appendChild(li);
      } else {
        const li = document.createElement('li');
        li.className = 'hub-profile-check-item';
        const headLine = document.createElement('div');
        headLine.className = 'hub-profile-check-head';
        const strong = document.createElement('strong');
        strong.textContent = label;
        const pb = provenanceBadgeLabel(dim.provenance);
        headLine.append(
          strong,
          makeBadge(dim.rating, difficultyTone(dim.rating)),
          makeBadge(pb.text, pb.tone)
        );
        const detailP = document.createElement('p');
        detailP.className = 'hub-program-status-reason';
        detailP.textContent = `${dim.summary}. ${dim.detail}`;
        li.append(headLine, detailP);
        dimUl.appendChild(li);
      }
    }
    container.appendChild(dimUl);

    const sections = compact
      ? [
          ['Skills to know', explanation.skillsToKnow],
          ['Unavailable data', explanation.unavailable],
        ]
      : [
          ['Evidence that influenced this assessment', explanation.influencingEvidence],
          ['Skills a beginner should know', explanation.skillsToKnow],
          ['What might make contribution difficult', explanation.challenges],
          ['Unavailable information', explanation.unavailable],
        ];

    for (const [title, items] of sections) {
      if (!Array.isArray(items) || items.length === 0) {
        if (compact) continue;
      }
      const h = document.createElement('h4');
      h.className = 'hub-program-col-title';
      h.textContent = title;
      const ul = document.createElement('ul');
      ul.className = 'hub-program-list';
      const listItems = Array.isArray(items) && items.length > 0 ? items : ['None recorded in available evidence.'];
      for (const itemText of listItems) {
        const li = document.createElement('li');
        li.textContent = itemText;
        ul.appendChild(li);
      }
      container.append(h, ul);
    }
  }

  function docCheckTone(status) {
    if (status === 'pass') return 'nominal';
    if (status === 'partial') return 'warning';
    if (status === 'missing') return 'critical';
    return 'default';
  }

  function docCheckLabel(status) {
    if (status === 'pass') return 'Present';
    if (status === 'partial') return 'Partial';
    if (status === 'missing') return 'Missing';
    return 'Unavailable';
  }

  function getCachedRepoData(fullName) {
    const key = String(fullName || '').toLowerCase();
    if (!key) return null;
    const explicitRec = explicitInspectionByRepo.get(key);
    if (typeof getCachedRepoAnalysis === 'function') {
      const [owner, repo] = fullName.split('/');
      if (owner && repo) {
        const hit = getCachedRepoAnalysis(owner, repo);
        if (hit) {
          observedExternalKeys.add(key);
          const hitToken = getAnalysisVersionToken(hit);
          if (explicitRec && hitToken === explicitRec.baseExternalToken) {
            return explicitRec.data;
          }
          if (explicitRec && hitToken !== explicitRec.baseExternalToken) {
            explicitInspectionByRepo.delete(key);
          }
          externalCacheRefs.set(key, hitToken);
          inspectedAnalysisByRepo.set(key, hit);
          return hit;
        }
        if (observedExternalKeys.has(key)) {
          observedExternalKeys.delete(key);
          externalCacheRefs.delete(key);
          inspectedAnalysisByRepo.delete(key);
          explicitInspectionByRepo.delete(key);
          effectiveEntryCache.clear();
          return null;
        }
      }
    }
    if (explicitRec?.data) return explicitRec.data;
    if (inspectedAnalysisByRepo.has(key)) {
      return inspectedAnalysisByRepo.get(key);
    }
    return null;
  }

  function syncPinnedAfterInspection(orgEntry, fullName, analysisData) {
    if (typeof pinStore.update !== 'function') return;
    const repoKey = String(fullName || '').toLowerCase();
    const { items } = pinStore.list();
    if (!Array.isArray(items) || items.length === 0) return;

    const liveEntries = isSnapshotsLoaded() ? getEffectiveEntries(orgEntry?.year || state.year) : [];
    const liveById = new Map(liveEntries.map((e) => [e.id.toLowerCase(), e]));
    const archivedFlag = analysisData?.metadata?.archived;

    for (const saved of items) {
      if (saved.kind === 'org') {
        const liveOrg = liveById.get(String(saved.id || '').toLowerCase());
        const matchesOrg =
          (orgEntry?.id && saved.id === orgEntry.id) ||
          (saved.repoFullName && saved.repoFullName.toLowerCase() === repoKey);
        if (liveOrg && matchesOrg) {
          pinStore.update(saved.id, {
            difficulty: liveOrg.difficulty,
            difficultyScore: liveOrg.difficultyScore,
            note: `${liveOrg.docsClarityStatus} · ${liveOrg.intakeLabel}`,
          });
        }
      } else if (saved.kind === 'issue' && saved.repoFullName?.toLowerCase() === repoKey) {
        const snapshot = lastValidatedByRepo.get(repoKey);
        const rawMatch =
          rawIssueResults.find(
            (r) =>
              String(r?.id || `${r?.repository?.fullName || saved.repoFullName}#${r?.number}`).toLowerCase() ===
              String(saved.id || '').toLowerCase()
          ) || snapshot?.rawItemsById?.get(saved.id);
        if (rawMatch) {
          const reeval = evaluateBeginnerIssueBatch(
            [rawMatch],
            () => ({ repoMeta: findRepoMeta(fullName), repoAnalysis: analysisData }),
            { nowMs: nowFn() }
          )[0];
          if (reeval) {
            pinStore.update(saved.id, {
              difficulty: reeval.difficulty,
              difficultyScore: reeval.difficultyScore,
              confidence: reeval.confidence,
              beginnerSuitability: reeval.beginnerSuitability,
              repoArchiveStatus: reeval.repoArchiveStatus,
            });
          }
        } else if (archivedFlag === true) {
          pinStore.update(saved.id, {
            confidence: ASSESSMENT_CONFIDENCE.VERIFIED,
            beginnerSuitability: BEGINNER_SUITABILITY.NOT_SUITABLE,
            repoArchiveStatus: 'archived',
          });
        } else if (archivedFlag === false) {
          pinStore.update(saved.id, {
            repoArchiveStatus: 'active',
          });
        }
      }
    }
  }

  async function inspectProfileDocs(entry, targetRepoFullName = entry?.primaryRepoFullName) {
    const fullName = String(targetRepoFullName || entry?.primaryRepoFullName || '').trim();
    if (!fullName || !fullName.includes('/')) return;
    const [owner, repo] = fullName.split('/');
    const key = fullName.toLowerCase();
    const isReinspection = Boolean(getCachedRepoData(fullName));
    const baseExternalToken =
      typeof getCachedRepoAnalysis === 'function'
        ? getAnalysisVersionToken(getCachedRepoAnalysis(owner, repo))
        : 'none';
    cancelProfileRequest();
    profileError = null;
    profileLoading = true;
    profileInspectTarget = fullName;
    const mySeq = profileSeq;
    const reqAbort = new AbortController();
    profileAbort = reqAbort;
    renderProfileView();

    try {
      let res;
      const reqOpts = {
        signal: reqAbort.signal,
        mode: 'full',
        ...(isReinspection ? { forceRefresh: true } : {}),
      };
      if (typeof analyzeRepo === 'function') {
        res = await analyzeRepo(owner, repo, undefined, reqOpts);
      } else {
        const mod = await import('../services/repository-service.js');
        if (signal.aborted || reqAbort.signal.aborted || mySeq !== profileSeq) return;
        res = await mod.analyzeRepository(owner, repo, undefined, reqOpts);
      }
      if (signal.aborted || reqAbort.signal.aborted || mySeq !== profileSeq) return;
      profileAbort = null;
      profileLoading = false;
      profileInspectTarget = '';

      if (!res?.ok || !res?.data) {
        profileError = res?.error || { message: 'Could not inspect repository documentation right now.' };
        renderProfileView();
        announce(`Documentation check failed for ${fullName}.`);
        return;
      }

      explicitInspectionByRepo.set(key, {
        data: res.data,
        baseExternalToken,
        fetchedAt: Number(res.data?.fetchedAt) || nowFn(),
        seq: mySeq,
      });
      inspectedAnalysisByRepo.set(key, res.data);
      effectiveEntryCache.clear();
      trackExploredRepo(fullName, entry, res.data);
      syncPinnedAfterInspection(entry, fullName, res.data);
      renderTabBar();
      profileError = null;
      renderProfileView();
      announce(`Documentation checked for ${fullName}.`);
    } catch {
      if (signal.aborted || reqAbort.signal.aborted || mySeq !== profileSeq) return;
      profileAbort = null;
      profileLoading = false;
      profileInspectTarget = '';
      profileError = { message: 'Could not reach GitHub or analysis backend right now.' };
      renderProfileView();
    }
  }

  function renderProfileView() {
    contentHost.replaceChildren();

    const backRow = document.createElement('div');
    backRow.className = 'hub-programs-back-row';
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.id = 'btn-beginner-profile-back';
    backBtn.className = 'btn btn-secondary btn-sm';
    backBtn.textContent = '← Back to Organizations';
    backBtn.addEventListener(
      'click',
      () => {
        cancelProfileRequest();
        profileError = null;
        state.selectedOrgId = '';
        syncUrl();
        renderActiveTab();
      },
      { signal }
    );
    backRow.appendChild(backBtn);
    contentHost.appendChild(backRow);

    if (!isSnapshotsLoaded()) {
      if (snapshotError) {
        renderHubEmptyState(contentHost, {
          kind: 'empty',
          badgeLabel: 'Load failed',
          title: 'Could not load GSoC/GSSoC snapshots',
          description: 'Retry loading saved program data without using GitHub API quota.',
          primaryAction: {
            label: 'Retry',
            variant: 'primary',
            onClick: () => {
              snapshotError = false;
              ensureLoaded();
              renderProfileView();
            },
          },
          signal,
        });
        return;
      }
      renderHubLoadingState(contentHost, {
        message: 'Loading organisation readiness profile...',
        variant: 'cards',
        count: 2,
        signal,
      });
      ensureLoaded();
      return;
    }

    const entries = getEffectiveEntries();
    const targetLower = String(state.selectedOrgId || '').toLowerCase();
    const entry =
      entries.find((e) => e.id.toLowerCase() === targetLower) ||
      entries.find((e) => e.orgId.toLowerCase() === targetLower) ||
      null;

    if (!entry) {
      renderHubEmptyState(contentHost, {
        kind: 'empty',
        badgeLabel: 'Profile not found',
        title: 'GSoC or GSSoC organisation not found',
        description: 'Only GSoC and GSSoC 2026 organisations have readiness profiles in this view.',
        primaryAction: {
          label: 'Browse Organizations',
          variant: 'primary',
          onClick: () => {
            state.selectedOrgId = '';
            syncUrl();
            renderActiveTab();
          },
        },
        signal,
      });
      return;
    }

    const inspectedRepos = collectEntryInspectedRepos(entry);
    const analysisData = inspectedRepos[0]?.analysisData || null;
    const issuesSample = collectEntrySampledIssues(entry);

    const profile = buildOrganisationReadinessProfile(entry, {
      analysisData,
      inspectedRepos,
      issuesSample,
      nowMs: nowFn(),
    });
    if (!profile) return;

    const { assessment, basisLabel } = resolveEffectiveOrgAssessment(entry, inspectedRepos, issuesSample);
    const { mentorship, documentation, beginnerIssueAvailability } = profile;
    const pinnedIds = new Set(pinStore.list().items.map((p) => p.id));

    const wrap = document.createElement('section');
    wrap.className = 'hub-program-overview-card hub-org-profile';
    wrap.setAttribute('aria-label', `${entry.name} readiness profile`);
    wrap.dataset.orgProfileId = entry.id;

    // Top summary row
    const top = document.createElement('div');
    top.className = 'hub-program-top-row';
    const titleGroup = document.createElement('div');
    const h2 = document.createElement('h2');
    h2.className = 'hub-program-title';
    h2.textContent = entry.name;
    const sub = document.createElement('p');
    sub.className = 'hub-program-summary';
    sub.textContent = entry.summary || 'No description listed in the official directory.';
    titleGroup.append(h2, sub);

    const badgeStrip = document.createElement('div');
    badgeStrip.className = 'hub-card-actions';
    badgeStrip.append(
      makeBadge(`${entry.programLabel}`, 'info'),
      makeBadge(
        entry.seasonBadgeLabel || (entry.isHistorical ? `HISTORICAL (${entry.year})` : `CURRENT (${entry.year})`),
        seasonStatusTone(entry.seasonStatus)
      ),
      makeBadge(basisLabel || `${assessment.difficulty} (${assessment.provenance})`, difficultyTone(assessment.difficulty)),
      makeBadge(documentation.classification, documentation.tone),
      makeBadge(mentorship.statusLabel, mentorship.status === 'available' ? 'nominal' : mentorship.status === 'partial' ? 'warning' : 'default')
    );
    if (entry.verifiedProjectCount !== null && entry.verifiedProjectCount >= 5) {
      badgeStrip.appendChild(makeBadge(`${entry.verifiedProjectCount} archived (${entry.year})`, 'info'));
    }
    const profileContribs = assessment.inspectedRepoScope?.contributingRepos || [];
    if (profileContribs.length > 0) {
      const allProfileArchived = profileContribs.every((r) => r.archiveStatus === 'archived');
      const anyProfileArchived = profileContribs.some((r) => r.archiveStatus === 'archived');
      if (allProfileArchived) badgeStrip.appendChild(makeBadge('Repo archived on GitHub', 'critical'));
      else if (anyProfileArchived) badgeStrip.appendChild(makeBadge('Linked repo archived', 'warning'));
    }
    top.append(titleGroup, badgeStrip);
    wrap.appendChild(top);

    // Recommendation safeguard notice when org participation is not verified for the current season
    if (!entry.isCurrentRecommendation) {
      const histNotice = document.createElement('div');
      histNotice.className = 'hub-beginner-notice';
      histNotice.setAttribute('role', 'note');
      histNotice.append(makeBadge(entry.seasonStatus || SEASON_STATUS.HISTORICAL, seasonStatusTone(entry.seasonStatus)));
      const hp = document.createElement('p');
      hp.textContent = entry.recommendationReason || entry.seasonReason;
      histNotice.appendChild(hp);
      wrap.appendChild(histNotice);
    }

    // Key decision facts grid (season separation + intake separation)
    const dl = document.createElement('dl');
    dl.className = 'hub-beginner-facts';
    const addDecision = (label, value, prov, badgeOverride = null) => {
      const box = document.createElement('div');
      box.className = 'hub-beginner-fact';
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      const pb = badgeOverride || provenanceBadgeLabel(prov);
      const tag = makeBadge(pb.text, pb.tone);
      tag.classList.add('hub-profile-prov-tag');
      box.append(dt, dd, tag);
      dl.appendChild(box);
    };
    const intakeData = entry.intake;
    addDecision(
      'Competition year',
      String(entry.year),
      null,
      { text: entry.seasonBadgeLabel || (entry.isHistorical ? `HISTORICAL (${entry.year})` : `CURRENT (${entry.year})`), tone: seasonStatusTone(entry.seasonStatus) }
    );
    addDecision(
      'Participation status',
      entry.seasonStatus || (entry.isHistorical ? SEASON_STATUS.HISTORICAL : SEASON_STATUS.CURRENT),
      null,
      { text: entry.recommendationStatus || (entry.isCurrentRecommendation ? 'CURRENT' : 'HISTORICAL_ONLY'), tone: entry.isCurrentRecommendation ? 'nominal' : 'info' }
    );
    addDecision(
      'Historical participation years',
      Array.isArray(entry.historicalParticipationYears) ? entry.historicalParticipationYears.join(', ') : String(entry.year),
      null,
      { text: SEASON_STATUS.HISTORICAL, tone: 'info' }
    );
    addDecision(
      'Latest verified source date',
      entry.lastVerified ? formatDate(entry.lastVerified) : 'Unavailable',
      entry.lastVerified ? 'verified' : 'unavailable'
    );
    const overallProv = provenanceBadgeLabel(assessment.provenance);
    addDecision(
      'Overall beginner suitability',
      assessment.score !== null ? `${assessment.difficulty} (score ${assessment.score}/7)` : assessment.difficulty,
      null,
      {
        text: entry.isCurrentRecommendation ? overallProv.text : `${overallProv.text} (${entry.year} historical)`,
        tone: assessment.difficulty === ORG_DIFFICULTY_LEVELS.INSUFFICIENT ? 'default' : overallProv.tone,
      }
    );
    addDecision(
      'Current-season suitability',
      assessment.currentSeasonSuitability,
      null,
      {
        text: entry.isCurrentRecommendation ? `Verified for ${entry.year}` : `Not verified for current season`,
        tone: entry.isCurrentRecommendation ? 'nominal' : 'warning',
      }
    );
    for (const [key, label] of DIFFICULTY_DIMENSION_ROWS) {
      if (key === 'overallSuitability') continue;
      const dim = assessment.dimensions?.[key];
      if (dim) {
        addDecision(label, `${dim.rating} · ${dim.summary}`, dim.provenance);
      }
    }
    if (intakeData) {
      addDecision(
        'Accepted student slots',
        intakeData.acceptedStudentSlots.displayValue,
        null,
        { text: `${intakeData.acceptedStudentSlots.status} · ${intakeData.acceptedStudentSlots.year}`, tone: intakeStatusTone(intakeData.acceptedStudentSlots.status) }
      );
      addDecision(
        'Accepted students',
        intakeData.acceptedStudents.displayValue,
        null,
        { text: `${intakeData.acceptedStudents.status} · ${intakeData.acceptedStudents.year}`, tone: intakeStatusTone(intakeData.acceptedStudents.status) }
      );
      addDecision(
        'Archived projects',
        intakeData.archivedProjectCount.displayValue,
        null,
        { text: `${intakeData.archivedProjectCount.status} · ${intakeData.archivedProjectCount.year}`, tone: intakeStatusTone(intakeData.archivedProjectCount.status) }
      );
      addDecision(
        'Historical participation',
        intakeData.historicalParticipation.displayValue,
        null,
        { text: `${intakeData.historicalParticipation.status} · ${intakeData.historicalParticipation.year}`, tone: intakeStatusTone(intakeData.historicalParticipation.status) }
      );
    } else {
      addDecision('Student intake', entry.intakeLabel, entry.hasActualIntake ? 'verified' : 'unavailable');
    }
    addDecision(
      'Current beginner issues',
      issuesSample ? beginnerIssueAvailability.label : (entry.currentSeasonBeginnerIssuesStatus || 'Unavailable'),
      issuesSample ? 'verified' : 'unavailable'
    );
    addDecision(
      'Current mentorship',
      entry.currentSeasonMentorshipStatus || mentorship.statusLabel,
      entry.isCurrentRecommendation && mentorship.status !== 'unavailable' ? 'verified' : 'unavailable'
    );
    addDecision(
      'Documentation quality',
      documentation.classification,
      documentation.documentationQuality?.provenance || (documentation.evaluatedCount > 0 ? 'estimate' : 'unavailable')
    );
    addDecision(
      'Setup readiness',
      documentation.setupReadiness?.classification || 'Insufficient Information',
      documentation.setupReadiness?.provenance || 'unavailable'
    );
    addDecision(
      'Repository evidence scope',
      assessment.inspectedRepoScope?.summary || 'No linked repository inspected yet.',
      assessment.hasInspectedRepo ? (assessment.inspectedRepoScope?.primaryInspected ? 'verified' : 'estimate') : 'unavailable'
    );
    addDecision('Languages', entry.languages.length > 0 ? entry.languages.join(', ') : 'Not listed', entry.languages.length > 0 ? 'verified' : 'unavailable');
    wrap.appendChild(dl);

    // Primary actions row
    const actions = document.createElement('div');
    actions.className = 'hub-card-actions';

    if (entry.primaryRepoFullName) {
      const inspectDocsBtn = document.createElement('button');
      inspectDocsBtn.type = 'button';
      inspectDocsBtn.id = 'btn-profile-inspect-docs';
      inspectDocsBtn.className = 'btn btn-primary btn-sm';
      inspectDocsBtn.disabled = profileLoading;
      inspectDocsBtn.textContent = profileLoading
        ? 'Checking Docs...'
        : analysisData
          ? 'Re-check Repository Docs'
          : 'Inspect Repository Docs';
      inspectDocsBtn.addEventListener('click', () => inspectProfileDocs(entry), { signal });
      actions.appendChild(inspectDocsBtn);

      const findBtn = document.createElement('button');
      findBtn.type = 'button';
      findBtn.className = 'btn btn-secondary btn-sm';
      findBtn.textContent = 'Find Beginner Issues';
      findBtn.addEventListener(
        'click',
        () => openRepoIssuesTab(entry.primaryRepoFullName),
        { signal }
      );
      actions.appendChild(findBtn);

      if (typeof onInspectRepo === 'function') {
        const coreBtn = document.createElement('button');
        coreBtn.type = 'button';
        coreBtn.className = 'btn btn-secondary btn-sm';
        coreBtn.textContent = 'Analyze Repo';
        coreBtn.addEventListener('click', () => onInspectRepo(entry.primaryRepoFullName), { signal });
        actions.appendChild(coreBtn);
      }
    }

    const srcLink = makeExternalLink(entry.sourceUrl, 'Official Source ↗');
    if (srcLink) actions.appendChild(srcLink);
    const ideasLink = makeExternalLink(entry.ideasUrl, 'Ideas List ↗');
    if (ideasLink) actions.appendChild(ideasLink);
    const orgLink = makeExternalLink(entry.officialUrl, 'Org Website ↗');
    if (orgLink) actions.appendChild(orgLink);

    const isPinned = pinnedIds.has(entry.id);
    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = isPinned ? 'btn btn-secondary btn-sm is-pinned' : 'btn btn-secondary btn-sm';
    pinBtn.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
    pinBtn.textContent = isPinned ? 'Pinned' : 'Pin';
    pinBtn.addEventListener(
      'click',
      () =>
        handlePinToggle(
          {
            kind: 'org',
            id: entry.id,
            title: entry.name,
            programLabel: entry.programLabel,
            repoFullName: entry.primaryRepoFullName || '',
            difficulty: assessment.difficulty,
            difficultyScore: assessment.score,
            url: entry.sourceUrl || entry.officialUrl,
            note: `${documentation.classification} · ${entry.intakeLabel}`,
          },
          pinBtn
        ),
      { signal }
    );
    actions.appendChild(pinBtn);
    wrap.appendChild(actions);

    if (profileLoading) {
      const loadingHost = document.createElement('div');
      renderHubLoadingState(loadingHost, {
        message: `Inspecting repository docs for ${profileInspectTarget || entry.primaryRepoFullName}...`,
        variant: 'list',
        count: 2,
        onCancel: () => {
          cancelProfileRequest();
          renderProfileView();
        },
        signal,
      });
      wrap.appendChild(loadingHost);
    } else if (profileError) {
      const errHost = document.createElement('div');
      renderHubErrorState(errHost, {
        status: profileError.status || 0,
        error: { code: profileError.code || 'UPSTREAM_ERROR', message: profileError.message || 'Documentation check failed.' },
        onRetry: () => inspectProfileDocs(entry),
        signal,
      });
      wrap.appendChild(errHost);
    }

    // Disclosure: Student Skill Compatibility on Org Profile
    const hasProfile = hasConfiguredSkillProfile(studentSkillProfile);
    const skillDetails = document.createElement('details');
    skillDetails.className = 'hub-meta-details';
    skillDetails.dataset.skillCompatibility = 'true';
    if (hasProfile) skillDetails.open = true;
    const skillSum = document.createElement('summary');
    skillSum.className = 'hub-meta-details-summary';
    const profileSkillMatch = hasProfile
      ? matchOrganizationWithProfile(entry, studentSkillProfile, {
          analysisData,
          setupReadiness: profile.setupReadiness,
        })
      : null;
    skillSum.textContent = profileSkillMatch
      ? `Student skill compatibility: ${profileSkillMatch.classification}`
      : 'Student skill compatibility (Create profile to evaluate fit)';
    const skillBody = document.createElement('div');
    skillBody.className = 'hub-beginner-details-body';
    if (profileSkillMatch) {
      appendSkillMatchBreakdown(skillBody, profileSkillMatch);
    } else {
      const promptP = document.createElement('p');
      promptP.className = 'hub-program-status-reason';
      promptP.textContent =
        'Create your Student Skill Profile to compare this organization against your languages, frameworks, experience level, and learning goals.';
      const createBtn = document.createElement('button');
      createBtn.type = 'button';
      createBtn.className = 'btn btn-primary btn-sm';
      createBtn.textContent = 'Create Skill Profile';
      createBtn.addEventListener(
        'click',
        () => {
          state.selectedOrgId = '';
          state.tab = 'profile';
          syncUrl();
          renderActiveTab();
        },
        { signal }
      );
      skillBody.append(promptP, createBtn);
    }
    skillDetails.append(skillSum, skillBody);
    wrap.appendChild(skillDetails);

    // Guided Contribution Pathways section inside Organization Profile (0 API calls)
    const pathwayDetails = document.createElement('details');
    pathwayDetails.className = 'hub-meta-details';
    pathwayDetails.dataset.orgPathways = 'true';
    const orgRepoSlugs = new Set(
      [
        entry.primaryRepoFullName,
        ...(Array.isArray(entry.representativeRepos) ? entry.representativeRepos.map((r) => r?.fullName) : []),
      ]
        .filter(Boolean)
        .map((s) => String(s).toLowerCase())
    );
    const cachedOrgIssues = [];
    const seenOrgIssueIds = new Set();
    for (const repoKey of orgRepoSlugs) {
      const snap = lastValidatedByRepo.get(repoKey);
      if (snap?.itemsById) {
        for (const ev of snap.itemsById.values()) {
          if (!seenOrgIssueIds.has(ev.id)) {
            seenOrgIssueIds.add(ev.id);
            cachedOrgIssues.push({ ev, raw: snap.rawItemsById?.get(ev.id) || null });
          }
        }
      }
    }
    if (issuesSample && issuesSample.length > 0 && cachedOrgIssues.length === 0) {
      const evaluatedSample = evaluateBeginnerIssueBatch(
        issuesSample,
        (rawItem) => ({
          repoMeta: findRepoMeta(rawItem?.repository?.fullName || entry.primaryRepoFullName),
          repoAnalysis: getCachedRepoData(rawItem?.repository?.fullName || entry.primaryRepoFullName),
        }),
        { nowMs: nowFn() }
      );
      for (const ev of evaluatedSample) {
        if (!seenOrgIssueIds.has(ev.id)) {
          seenOrgIssueIds.add(ev.id);
          cachedOrgIssues.push({
            ev,
            raw: issuesSample.find((r) => String(r?.id || `${r?.repository?.fullName || entry.primaryRepoFullName}#${r?.number}`) === ev.id) || null,
          });
        }
      }
    }
    if (cachedOrgIssues.length > 0) pathwayDetails.open = true;
    const pathwaySum = document.createElement('summary');
    pathwaySum.className = 'hub-meta-details-summary';
    pathwaySum.textContent =
      cachedOrgIssues.length > 0
        ? `Guided contribution pathways (${cachedOrgIssues.length} cached issue${cachedOrgIssues.length === 1 ? '' : 's'})`
        : 'Guided contribution pathways (Find beginner issues to begin)';
    const pathwayBody = document.createElement('div');
    pathwayBody.className = 'hub-beginner-details-body';
    if (cachedOrgIssues.length > 0) {
      const issueUl = document.createElement('ul');
      issueUl.className = 'hub-profile-checklist';
      for (const { ev, raw } of cachedOrgIssues.slice(0, 5)) {
        const li = document.createElement('li');
        li.className = 'hub-profile-check-item';
        const row = document.createElement('div');
        row.className = 'hub-profile-check-head';
        const nameEl = document.createElement('strong');
        nameEl.textContent = `#${ev.number} ${ev.title}`;
        row.append(
          nameEl,
          makeBadge(ev.isActionable ? 'Actionable' : ev.availabilityStatus, ev.isActionable ? 'nominal' : 'critical'),
          makeBadge(ev.difficulty === 'Unknown' ? 'Difficulty: Unknown' : `${ev.difficulty}`, difficultyTone(ev.difficulty))
        );
        const rowBtn = document.createElement('button');
        rowBtn.type = 'button';
        rowBtn.className = 'btn btn-primary btn-sm';
        rowBtn.dataset.orgPrepareIssueId = ev.id;
        rowBtn.textContent = 'Prepare to Contribute';
        rowBtn.addEventListener(
          'click',
          () => openIssuePathway({ issueEval: ev, rawIssue: raw, orgEntry: entry, sourceTab: 'orgs' }),
          { signal }
        );
        li.append(row, rowBtn);
        issueUl.appendChild(li);
      }
      pathwayBody.appendChild(issueUl);
    } else {
      const p = document.createElement('p');
      p.className = 'hub-program-status-reason';
      p.textContent = 'Load beginner issues for a repository to review step-by-step setup requirements, prerequisites, and contribution readiness.';
      pathwayBody.appendChild(p);
      if (entry.primaryRepoFullName) {
        const goBtn = document.createElement('button');
        goBtn.type = 'button';
        goBtn.className = 'btn btn-secondary btn-sm';
        goBtn.textContent = 'Find Beginner Issues & Pathways';
        goBtn.addEventListener('click', () => openRepoIssuesTab(entry.primaryRepoFullName), { signal });
        pathwayBody.appendChild(goBtn);
      }
    }
    pathwayDetails.append(pathwaySum, pathwayBody);
    wrap.appendChild(pathwayDetails);

    // Personal Browser-Local Contribution History for this Organization (never exposes external users)
    const orgRecords = activeRecordsStore.load().records.filter((r) => {
      if (r.programKey && entry.programKey && r.programKey !== entry.programKey) return false;
      const matchesOrgName = r.orgName && r.orgName.toLowerCase() === entry.name.toLowerCase();
      const matchesRepo = r.repoFullName && orgRepoSlugs.has(r.repoFullName.toLowerCase());
      return matchesOrgName || matchesRepo;
    });
    const orgContribDetails = document.createElement('details');
    orgContribDetails.className = 'hub-meta-details';
    orgContribDetails.dataset.orgContributions = 'true';
    if (orgRecords.length > 0) orgContribDetails.open = true;
    const orgContribSum = document.createElement('summary');
    orgContribSum.className = 'hub-meta-details-summary';
    orgContribSum.textContent = `My contributions for this organization (${orgRecords.length} browser-local record${orgRecords.length === 1 ? '' : 's'})`;
    const orgContribBody = document.createElement('div');
    orgContribBody.className = 'hub-beginner-details-body';
    const privNote = document.createElement('p');
    privNote.className = 'hub-program-status-reason';
    privNote.textContent = 'Browser-local records only (saved in your local browser storage; never shared or exposed publicly).';
    orgContribBody.appendChild(privNote);
    if (orgRecords.length > 0) {
      const recUl = document.createElement('ul');
      recUl.className = 'hub-profile-checklist';
      for (const rec of orgRecords) {
        const li = document.createElement('li');
        li.className = 'hub-profile-check-item';
        const row = document.createElement('div');
        row.className = 'hub-profile-check-head';
        const titleSt = document.createElement('strong');
        titleSt.textContent = `${rec.repoFullName}${rec.issueNumber ? `#${rec.issueNumber}` : ''} — ${rec.issueTitle}`;
        row.append(
          titleSt,
          makeBadge(`Status: ${rec.userStatus}`, contributionStatusTone(rec.userStatus)),
          makeBadge(
            rec.verification?.classification && rec.verification.classification !== PR_VERIFICATION_STATUS.NOT_CHECKED
              ? rec.verification.classification
              : EVIDENCE_CATEGORIES.USER_RECORDED,
            rec.verification?.evidenceCategory ? evidenceCategoryTone(rec.verification.evidenceCategory) : 'info'
          )
        );
        li.appendChild(row);
        recUl.appendChild(li);
      }
      orgContribBody.appendChild(recUl);
    }
    const openContribBtn = document.createElement('button');
    openContribBtn.type = 'button';
    openContribBtn.className = 'btn btn-secondary btn-sm';
    openContribBtn.textContent = 'Open My Contributions';
    openContribBtn.addEventListener(
      'click',
      () => {
        state.selectedOrgId = '';
        state.selectedIssueId = '';
        state.tab = 'contributions';
        state.contribSubTab = 'records';
        state.contribOrgFilter = orgRecords.length > 0 ? entry.name : 'all';
        syncUrl();
        renderActiveTab();
      },
      { signal }
    );
    orgContribBody.appendChild(openContribBtn);
    orgContribDetails.append(orgContribSum, orgContribBody);
    wrap.appendChild(orgContribDetails);

    // Disclosure 1: Student Intake & Historical Participation Breakdown
    if (entry.intake) {
      const intakeDetails = document.createElement('details');
      intakeDetails.className = 'hub-meta-details';
      const intakeSum = document.createElement('summary');
      intakeSum.className = 'hub-meta-details-summary';
      intakeSum.textContent = `Student intake & historical participation (${entry.intake.availability.displayValue})`;
      const intakeBody = document.createElement('div');
      intakeBody.className = 'hub-beginner-details-body';
      intakeBody.appendChild(buildIntakeBreakdownList(entry.intake));
      if (entry.intake.rejectedClaims.length > 0) {
        const rejP = document.createElement('p');
        rejP.className = 'hub-program-status-reason';
        rejP.textContent = `Excluded claims: ${entry.intake.rejectedClaims.map((r) => `${r.field} (${r.reason})`).join(' ')}`;
        intakeBody.appendChild(rejP);
      }
      intakeDetails.append(intakeSum, intakeBody);
      wrap.appendChild(intakeDetails);
    }

    // Disclosure 2: Documentation Quality & Setup Verification (compact, non-duplicative)
    const docsDetails = document.createElement('details');
    docsDetails.className = 'hub-meta-details';
    docsDetails.dataset.docVerification = 'true';
    if (analysisData) docsDetails.open = true;
    const docsSum = document.createElement('summary');
    docsSum.className = 'hub-meta-details-summary';
    const setupInfo = documentation.setupReadiness;
    docsSum.textContent = `Documentation quality & setup verification: ${documentation.classification} · Setup: ${setupInfo?.classification || 'Insufficient Information'}`;
    const docsBody = document.createElement('div');
    docsBody.className = 'hub-beginner-details-body';

    const docsSummaryP = document.createElement('p');
    docsSummaryP.className = 'hub-program-status-reason';
    docsSummaryP.textContent = `${documentation.summary}${setupInfo?.confidenceNote ? ` ${setupInfo.confidenceNote}` : ''}`;
    docsBody.appendChild(docsSummaryP);

    // Compact readiness overview rows (distinct from the 6 difficulty dimensions)
    const readinessUl = document.createElement('ul');
    readinessUl.className = 'hub-profile-checklist';
    const stages = documentation.documentationStages;
    const stageSummaryText = stages
      ? `File exists: ${stages.fileExists.met ? 'Yes' : 'No'} · Useful setup steps: ${stages.usefulInstructionsExist.met ? 'Yes' : 'No'} · Specific commands: ${stages.sufficientlySpecific.met ? 'Yes' : 'No'} · Verifiable vs manifest/CI: ${stages.setupStepsVerifiable.met ? 'Yes' : 'No'} · Beginner guidance: ${stages.beginnerContributionGuidanceExists.met ? 'Yes' : 'No'}`
      : '';
    const overviewRows = [
      {
        label: 'Documentation quality',
        badgeText: documentation.classification,
        tone: documentation.tone,
        prov: documentation.documentationQuality?.provenance || 'unavailable',
        detail: stageSummaryText ? `${documentation.documentationQuality?.summary || ''} (${stageSummaryText})` : documentation.summary,
      },
      {
        label: 'Setup readiness',
        badgeText: setupInfo?.classification || 'Insufficient Information',
        tone: difficultyTone(setupInfo?.classification || 'Insufficient Information'),
        prov: setupInfo?.provenance || 'unavailable',
        detail: setupInfo?.summary || 'Setup steps not inspected yet.',
      },
      {
        label: 'Testing readiness',
        badgeText: documentation.testingReadiness?.rating || 'Insufficient Information',
        tone: difficultyTone(documentation.testingReadiness?.rating || 'Insufficient Information'),
        prov: documentation.testingReadiness?.provenance || 'unavailable',
        detail: `${documentation.testingReadiness?.statusLabel || 'Unavailable'} — ${documentation.testingReadiness?.detail || ''}`,
      },
      {
        label: 'Contribution guidance',
        badgeText: documentation.contributionGuidance?.rating || 'Insufficient Information',
        tone: difficultyTone(documentation.contributionGuidance?.rating || 'Insufficient Information'),
        prov: documentation.contributionGuidance?.provenance || 'unavailable',
        detail: `${documentation.contributionGuidance?.statusLabel || 'Unavailable'} — ${documentation.contributionGuidance?.detail || ''}`,
      },
    ];
    for (const row of overviewRows) {
      const li = document.createElement('li');
      li.className = 'hub-profile-check-item';
      const headLine = document.createElement('div');
      headLine.className = 'hub-profile-check-head';
      const strong = document.createElement('strong');
      strong.textContent = row.label;
      const pb = provenanceBadgeLabel(row.prov);
      headLine.append(strong, makeBadge(row.badgeText, row.tone), makeBadge(pb.text, pb.tone));
      const p = document.createElement('p');
      p.className = 'hub-program-status-reason';
      p.textContent = row.detail;
      li.append(headLine, p);
      readinessUl.appendChild(li);
    }
    docsBody.appendChild(readinessUl);

    if (setupInfo && analysisData) {
      const setupH = document.createElement('h4');
      setupH.className = 'hub-program-col-title';
      setupH.textContent = 'Static setup & prerequisite signals';
      const setupUl = document.createElement('ul');
      setupUl.className = 'hub-program-list';
      const factorRows = [
        ['Tools & versions', setupInfo.toolsAndVersions?.provenance, setupInfo.toolsAndVersions?.detail],
        ['Dependency install', setupInfo.dependencyInstall?.provenance, setupInfo.dependencyInstall?.detail],
        ['Environment requirements', setupInfo.envRequirements?.provenance, setupInfo.envRequirements?.detail],
        ['Configuration complexity', setupInfo.configComplexity?.provenance, setupInfo.configComplexity?.detail],
        ['External services & DBs', setupInfo.externalServices?.provenance, setupInfo.externalServices?.detail],
        ['Build & test commands', setupInfo.buildAndTestCommands?.provenance, setupInfo.buildAndTestCommands?.detail],
      ];
      for (const [fLabel, fProv, fDetail] of factorRows) {
        if (!fDetail) continue;
        const li = document.createElement('li');
        li.textContent = `${fLabel} [${provenanceBadgeLabel(fProv).text}]: ${fDetail}`;
        setupUl.appendChild(li);
      }
      docsBody.append(setupH, setupUl);

      // Missing documentation & setup obstacles
      const missingHeading = document.createElement('h4');
      missingHeading.className = 'hub-program-col-title';
      missingHeading.textContent = 'Missing documentation & setup obstacles';
      const missingUl = document.createElement('ul');
      missingUl.className = 'hub-program-list';
      const missingItems = [
        ...(documentation.missingDocumentation || []).map((m) => `${m.label} (${m.status}): ${m.reason}`),
        ...(setupInfo.missingOrAmbiguousSteps || []),
      ];
      const uniqueMissing = [...new Set(missingItems)];
      for (const msg of uniqueMissing.length > 0 ? uniqueMissing : ['No missing core docs or setup blockers detected.']) {
        const li = document.createElement('li');
        li.textContent = msg;
        missingUl.appendChild(li);
      }
      docsBody.append(missingHeading, missingUl);

      // Evidence and provenance separation
      const evHeading = document.createElement('h4');
      evHeading.className = 'hub-program-col-title';
      evHeading.textContent = 'Evidence and provenance';
      const evUl = document.createElement('ul');
      evUl.className = 'hub-program-list';
      const evGroups = [
        ['Verified', documentation.evidence?.verified],
        ['Estimated', documentation.evidence?.estimated],
        ['Unavailable', documentation.evidence?.unavailable],
      ];
      for (const [tier, items] of evGroups) {
        const li = document.createElement('li');
        li.textContent = `${tier}: ${Array.isArray(items) && items.length > 0 ? items.join(' ') : 'None.'}`;
        evUl.appendChild(li);
      }
      docsBody.append(evHeading, evUl);

      if (Array.isArray(documentation.discoverableLinks) && documentation.discoverableLinks.length > 0) {
        const linksRow = document.createElement('div');
        linksRow.className = 'hub-card-actions';
        for (const dlItem of documentation.discoverableLinks) {
          const a = makeExternalLink(dlItem.url, `${dlItem.label} ↗`, 'hub-source-ref-link');
          if (a) linksRow.appendChild(a);
        }
        docsBody.appendChild(linksRow);
      }
    }

    const checksList = document.createElement('ul');
    checksList.className = 'hub-profile-checklist';
    for (const c of documentation.checks) {
      const li = document.createElement('li');
      li.className = 'hub-profile-check-item';
      const headLine = document.createElement('div');
      headLine.className = 'hub-profile-check-head';
      const nameSpan = document.createElement('strong');
      nameSpan.textContent = c.label;
      const pb = provenanceBadgeLabel(c.provenance);
      headLine.append(nameSpan, makeBadge(docCheckLabel(c.status), docCheckTone(c.status)), makeBadge(pb.text, pb.tone));
      const detailP = document.createElement('p');
      detailP.className = 'hub-program-status-reason';
      detailP.textContent = c.detail;
      li.append(headLine, detailP);
      if (c.evidenceUrl) {
        const fileLink = makeExternalLink(c.evidenceUrl, 'View on GitHub ↗', 'hub-source-ref-link');
        if (fileLink) li.appendChild(fileLink);
      }
      checksList.appendChild(li);
    }
    const docsNote = document.createElement('p');
    docsNote.className = 'hub-program-status-reason';
    docsNote.textContent = documentation.provenanceNote;
    docsBody.append(checksList, docsNote);
    docsDetails.append(docsSum, docsBody);
    wrap.appendChild(docsDetails);

    // Disclosure 2: Mentorship, Community & Historical Participation
    const mentorDetails = document.createElement('details');
    mentorDetails.className = 'hub-meta-details';
    const mentorSum = document.createElement('summary');
    mentorSum.className = 'hub-meta-details-summary';
    mentorSum.textContent = `Mentorship, community & participation (${mentorship.statusLabel}${mentorship.isHistorical && mentorship.evidenceYear ? ` · ${mentorship.evidenceYear} historical` : ''})`;
    const mentorBody = document.createElement('div');
    mentorBody.className = 'hub-beginner-details-body';

    const addSectionText = (heading, text, links = []) => {
      const h = document.createElement('h4');
      h.className = 'hub-program-col-title';
      h.textContent = heading;
      const p = document.createElement('p');
      p.className = 'hub-program-status-reason';
      p.textContent = text;
      mentorBody.append(h, p);
      if (links.length > 0) {
        const linkRow = document.createElement('div');
        linkRow.className = 'hub-card-actions';
        for (const l of links) {
          const a = makeExternalLink(l.url, `${l.label} ↗`, 'hub-source-ref-link');
          if (a) linkRow.appendChild(a);
        }
        mentorBody.appendChild(linkRow);
      }
    };

    addSectionText(
      'Named mentors',
      mentorship.mentorsNote,
      mentorship.namedMentors.map((m) => ({ label: m.name, url: m.profileUrl }))
    );
    addSectionText(
      'Official mentoring guidelines',
      mentorship.guidelines.length > 0 ? `${mentorship.guidelines.length} verified reference link(s).` : 'No verified mentoring guide links available.',
      mentorship.guidelines
    );
    addSectionText(
      'Community communication channels',
      mentorship.channelsNote,
      mentorship.communityChannels.map((c) => ({ label: `${c.platform} (${c.source})`, url: c.url }))
    );
    addSectionText(
      'Historical student / project participation',
      `${mentorship.participation.summary} ${mentorship.participation.detail}`,
      mentorship.participation.evidenceLinks
    );
    addSectionText(
      'Publicly observable maintainer activity',
      `${mentorship.responsiveness.label}: ${mentorship.responsiveness.detail}`
    );
    mentorDetails.append(mentorSum, mentorBody);
    wrap.appendChild(mentorDetails);

    // Disclosure 3: Organisation Difficulty & Suitability Explanation
    const diffDetails = document.createElement('details');
    diffDetails.className = 'hub-meta-details';
    diffDetails.open = true;
    diffDetails.dataset.assessmentExplanation = 'true';
    const diffSum = document.createElement('summary');
    diffSum.className = 'hub-meta-details-summary';
    diffSum.textContent = `Why suitability is rated ${assessment.difficulty} (${provenanceBadgeLabel(assessment.provenance).text})`;
    const diffBody = document.createElement('div');
    diffBody.className = 'hub-beginner-details-body';
    appendAssessmentExplanation(diffBody, assessment);
    diffDetails.append(diffSum, diffBody);
    wrap.appendChild(diffDetails);

    // Disclosure 4: Linked Repositories (each repo keeps independent archive & doc provenance)
    if (entry.representativeRepos.length > 0 || inspectedRepos.length > 0) {
      const reposDetails = document.createElement('details');
      reposDetails.className = 'hub-meta-details';
      if (inspectedRepos.some((r) => r.role !== 'primary')) reposDetails.open = true;
      const seenLinked = new Set();
      const repoRowsList = [];
      for (const r of entry.representativeRepos) {
        if (!r?.fullName) continue;
        const lower = r.fullName.toLowerCase();
        seenLinked.add(lower);
        repoRowsList.push(r);
      }
      for (const ir of inspectedRepos) {
        const lower = ir.fullName.toLowerCase();
        if (!seenLinked.has(lower)) {
          seenLinked.add(lower);
          repoRowsList.push({ fullName: ir.fullName, language: ir.languages?.[0] || null, officialSourceUrl: null });
        }
      }
      const reposSum = document.createElement('summary');
      reposSum.className = 'hub-meta-details-summary';
      reposSum.textContent = `Linked repositories (${repoRowsList.length})`;
      const reposBody = document.createElement('div');
      reposBody.className = 'hub-beginner-details-body';
      const repoUl = document.createElement('ul');
      repoUl.className = 'hub-profile-checklist';
      for (const r of repoRowsList) {
        const li = document.createElement('li');
        li.className = 'hub-profile-check-item';
        const row = document.createElement('div');
        row.className = 'hub-profile-check-head';
        const repoName = document.createElement('strong');
        repoName.textContent = r.fullName;
        row.appendChild(repoName);
        const isPrimaryRepo =
          entry.primaryRepoFullName && r.fullName.toLowerCase() === entry.primaryRepoFullName.toLowerCase();
        row.appendChild(makeBadge(isPrimaryRepo ? 'Primary repo' : 'Secondary / Org repo', isPrimaryRepo ? 'nominal' : 'info'));
        const repoContrib = assessment.inspectedRepoScope?.contributingRepos?.find(
          (c) => c.fullName.toLowerCase() === r.fullName.toLowerCase()
        );
        if (repoContrib) {
          row.appendChild(
            makeBadge(
              repoContrib.archiveStatus === 'archived'
                ? 'Archived'
                : repoContrib.archiveStatus === 'active'
                  ? 'Verified active'
                  : 'Archive: Unknown',
              repoContrib.archiveStatus === 'archived' ? 'critical' : repoContrib.archiveStatus === 'active' ? 'nominal' : 'default'
            )
          );
          row.appendChild(makeBadge(`Docs: ${repoContrib.docsClassification}`, 'info'));
        } else {
          row.appendChild(makeBadge('Archive: Unknown'));
        }
        const rowLangs = repoContrib?.languages?.length ? repoContrib.languages : r.language ? [r.language] : [];
        if (rowLangs.length > 0) row.appendChild(makeBadge(rowLangs.join(', '), 'info'));
        if (r.beginnerFriendlyHint) row.appendChild(makeBadge('Starter hint', 'nominal'));
        const rowActions = document.createElement('div');
        rowActions.className = 'hub-card-actions';
        const inspectLinkedBtn = document.createElement('button');
        inspectLinkedBtn.type = 'button';
        inspectLinkedBtn.className = 'btn btn-secondary btn-sm';
        inspectLinkedBtn.dataset.inspectLinkedRepo = r.fullName;
        inspectLinkedBtn.disabled = profileLoading;
        inspectLinkedBtn.textContent = repoContrib ? 'Re-check Docs' : 'Inspect Docs';
        inspectLinkedBtn.addEventListener('click', () => inspectProfileDocs(entry, r.fullName), { signal });
        rowActions.appendChild(inspectLinkedBtn);
        if (typeof onInspectRepo === 'function') {
          const ab = document.createElement('button');
          ab.type = 'button';
          ab.className = 'btn btn-secondary btn-sm';
          ab.textContent = 'Analyze Repo';
          ab.addEventListener('click', () => onInspectRepo(r.fullName), { signal });
          rowActions.appendChild(ab);
        }
        const sl = makeExternalLink(r.officialSourceUrl, 'Source ↗', 'hub-source-ref-link');
        if (sl) rowActions.appendChild(sl);
        li.append(row, rowActions);
        repoUl.appendChild(li);
      }
      reposBody.appendChild(repoUl);
      reposDetails.append(reposSum, reposBody);
      wrap.appendChild(reposDetails);
    }

    // Track explored repo and disclose technologies observed in repository metadata (0 API calls)
    const orgTechs = [
      ...new Set(
        [
          ...(Array.isArray(entry.languages) ? entry.languages : []),
          ...(Array.isArray(entry.representativeRepos) ? entry.representativeRepos.map((r) => r?.language).filter(Boolean) : []),
          ...inspectedRepos.flatMap((ir) => extractAnalysisTechTags(ir.analysisData)),
        ]
          .map((t) => String(t || '').trim())
          .filter(Boolean)
      ),
    ];
    if (entry.primaryRepoFullName || inspectedRepos[0]?.fullName) {
      trackExploredRepo(entry.primaryRepoFullName || inspectedRepos[0].fullName, entry, analysisData, orgTechs);
    }
    const techExposureDetails = document.createElement('details');
    techExposureDetails.className = 'hub-meta-details';
    techExposureDetails.dataset.orgTechExposure = 'true';
    const techExposureSum = document.createElement('summary');
    techExposureSum.className = 'hub-meta-details-summary';
    techExposureSum.textContent = `Technologies encountered (${orgTechs.length})`;
    const techExposureBody = document.createElement('div');
    techExposureBody.className = 'hub-beginner-details-body';
    if (orgTechs.length > 0) {
      const tagRow = document.createElement('div');
      tagRow.className = 'hub-card-actions';
      for (const tech of orgTechs) tagRow.appendChild(makeBadge(tech, 'info'));
      techExposureBody.appendChild(tagRow);
    } else {
      const noneP = document.createElement('p');
      noneP.className = 'hub-program-status-reason';
      noneP.textContent = 'No repository languages or manifests have been observed yet.';
      techExposureBody.appendChild(noneP);
    }
    const expNote = document.createElement('p');
    expNote.className = 'hub-program-status-reason';
    expNote.textContent =
      'Encountered in repository metadata only — presence here does not prove personal usage or proficiency.';
    techExposureBody.appendChild(expNote);
    techExposureDetails.append(techExposureSum, techExposureBody);
    wrap.appendChild(techExposureDetails);

    // Save to Program Applications workspace (exact programKey + year isolation, 0 API calls)
    const wsRow = document.createElement('div');
    wsRow.className = 'hub-card-actions';
    const wsPKey = (entry.programKey || entry.program) === 'gssoc' ? 'gssoc' : 'gsoc';
    const wsYear = Number(entry.year) || state.year || 2026;
    const wsId = `${wsPKey}:${wsYear}:${entry.orgId || entry.id}`;
    const alreadySavedWs = activeWorkspaceStore.load().savedOrgs.some((o) => o.id === wsId);
    const saveWsBtn = document.createElement('button');
    saveWsBtn.type = 'button';
    saveWsBtn.className = 'btn btn-secondary btn-sm';
    saveWsBtn.dataset.saveWorkspaceOrg = wsId;
    saveWsBtn.textContent = alreadySavedWs ? 'Saved in Program Applications' : 'Save to Program Applications';
    saveWsBtn.disabled = alreadySavedWs;
    saveWsBtn.addEventListener(
      'click',
      () => {
        const res = activeWorkspaceStore.saveOrg({
          programKey: wsPKey,
          year: wsYear,
          orgId: entry.orgId || entry.id,
          orgName: entry.name,
          officialEvidenceUrl: entry.sourceUrl || entry.officialUrl || '',
          seasonStatus: entry.seasonStatus || SEASON_STATUS.UNKNOWN,
          isHistorical: entry.seasonStatus === SEASON_STATUS.HISTORICAL,
          repositories: (entry.representativeRepos || []).map((r) => r.fullName).filter(Boolean),
          technologies: orgTechs,
        });
        appProfileSaveFeedback = res.ok
          ? `Saved ${entry.name} to ${wsPKey.toUpperCase()} ${wsYear} research workspace.`
          : res.error;
        renderProfileView();
      },
      { signal }
    );
    wsRow.appendChild(saveWsBtn);
    if (alreadySavedWs) {
      const openWsBtn = document.createElement('button');
      openWsBtn.type = 'button';
      openWsBtn.className = 'btn btn-secondary btn-sm';
      openWsBtn.textContent = 'Open Workspace';
      openWsBtn.addEventListener(
        'click',
        () => {
          state.appProgram = wsPKey;
          state.appYear = wsYear;
          state.appSubTab = 'orgs';
          state.tab = 'applications';
          state.selectedOrgId = '';
          syncUrl();
          renderActiveTab();
        },
        { signal }
      );
      wsRow.appendChild(openWsBtn);
    }
    if (appProfileSaveFeedback) {
      const fbSpan = document.createElement('span');
      fbSpan.className = 'hub-program-status-reason';
      fbSpan.setAttribute('role', 'status');
      fbSpan.textContent = appProfileSaveFeedback;
      wsRow.appendChild(fbSpan);
    }
    wrap.appendChild(wsRow);

    contentHost.appendChild(wrap);
  }

  function renderSkillProfileTab() {
    contentHost.replaceChildren();

    const baseDraft = studentSkillProfile || createEmptySkillProfile();
    const toSets = (group) => ({
      known: new Set(group?.known || []),
      familiar: new Set(group?.familiar || []),
      learning: new Set(group?.learning || []),
    });
    let draft = {
      experienceLevel: baseDraft.experienceLevel || '',
      languages: toSets(baseDraft.languages),
      frameworks: toSets(baseDraft.frameworks),
      interests: toSets(baseDraft.interests),
    };

    const serializeDraft = () => ({
      experienceLevel: draft.experienceLevel,
      languages: {
        known: [...draft.languages.known],
        familiar: [...draft.languages.familiar],
        learning: [...draft.languages.learning],
      },
      frameworks: {
        known: [...draft.frameworks.known],
        familiar: [...draft.frameworks.familiar],
        learning: [...draft.frameworks.learning],
      },
      interests: {
        known: [...draft.interests.known],
        familiar: [...draft.interests.familiar],
        learning: [...draft.interests.learning],
      },
    });

    const card = document.createElement('section');
    card.className = 'hub-program-overview-card hub-skill-editor-card';
    card.setAttribute('aria-label', 'Student Skill Profile editor');

    const head = document.createElement('div');
    head.className = 'hub-program-top-row';
    const titleWrap = document.createElement('div');
    const h2 = document.createElement('h2');
    h2.className = 'hub-program-title';
    h2.textContent = 'Student Skill Profile';
    const desc = document.createElement('p');
    desc.className = 'hub-program-summary';
    desc.textContent =
      'Saved locally in browser storage with versioned JSON (no account, no database, no personal info). Mark Know, Basic, or Learn per skill — choosing a language never assumes expertise.';
    titleWrap.append(h2, desc);
    const statusBadgeWrap = document.createElement('div');
    statusBadgeWrap.className = 'hub-card-actions';
    statusBadgeWrap.appendChild(
      makeBadge(hasConfiguredSkillProfile(studentSkillProfile) ? 'Saved locally' : 'Not saved yet', hasConfiguredSkillProfile(studentSkillProfile) ? 'nominal' : 'default')
    );
    head.append(titleWrap, statusBadgeWrap);
    card.appendChild(head);

    const statusLine = document.createElement('div');
    statusLine.id = 'skill-profile-feedback';
    statusLine.className = 'hub-beginner-feedback';
    statusLine.setAttribute('role', 'status');
    statusLine.hidden = !skillStorageNotice;
    if (skillStorageNotice) statusLine.textContent = skillStorageNotice;
    card.appendChild(statusLine);

    const showEditorMessage = (msg, isError = false) => {
      if (!msg) {
        statusLine.hidden = true;
        statusLine.textContent = '';
        return;
      }
      statusLine.hidden = false;
      statusLine.setAttribute('role', isError ? 'alert' : 'status');
      statusLine.textContent = msg;
    };

    // 1. Experience Level
    const expFieldset = document.createElement('fieldset');
    expFieldset.className = 'hub-skill-fieldset';
    const expLegend = document.createElement('legend');
    expLegend.className = 'hub-program-col-title';
    expLegend.textContent = 'Experience level (required)';
    expFieldset.appendChild(expLegend);
    const expGrid = document.createElement('div');
    expGrid.className = 'hub-skill-exp-grid';
    for (const lvl of EXPERIENCE_LEVELS) {
      const lbl = document.createElement('label');
      lbl.className = `hub-skill-exp-option${draft.experienceLevel === lvl.id ? ' is-selected' : ''}`;
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'skill-experience-level';
      radio.value = lvl.id;
      radio.checked = draft.experienceLevel === lvl.id;
      radio.addEventListener(
        'change',
        () => {
          draft.experienceLevel = lvl.id;
          for (const optEl of expGrid.querySelectorAll('.hub-skill-exp-option')) {
            optEl.classList.toggle('is-selected', optEl.querySelector('input')?.value === lvl.id);
          }
        },
        { signal }
      );
      const copy = document.createElement('span');
      copy.className = 'hub-skill-exp-copy';
      const strong = document.createElement('strong');
      strong.textContent = lvl.label;
      const small = document.createElement('span');
      small.className = 'hub-program-status-reason';
      small.textContent = lvl.description;
      copy.append(strong, small);
      lbl.append(radio, copy);
      expGrid.appendChild(lbl);
    }
    expFieldset.appendChild(expGrid);
    card.appendChild(expFieldset);

    // 2. Reusable Skill Tier Matrix Builder
    const buildSkillMatrix = (catKey, headingText, itemsList, tiers) => {
      const fs = document.createElement('fieldset');
      fs.className = 'hub-skill-fieldset';
      const lg = document.createElement('legend');
      lg.className = 'hub-program-col-title';
      lg.textContent = headingText;
      fs.appendChild(lg);

      const grid = document.createElement('div');
      grid.className = 'hub-skill-matrix';
      for (const skillName of itemsList) {
        const row = document.createElement('div');
        row.className = 'hub-skill-row';
        row.dataset.skillCat = catKey;
        row.dataset.skillItem = skillName;

        const nameEl = document.createElement('span');
        nameEl.className = 'hub-skill-name';
        nameEl.textContent = skillName;

        const btnGroup = document.createElement('div');
        btnGroup.className = 'hub-skill-tier-group';
        btnGroup.setAttribute('role', 'group');
        btnGroup.setAttribute('aria-label', `${skillName} proficiency`);

        const syncRowButtons = () => {
          for (const b of btnGroup.querySelectorAll('button')) {
            const t = b.dataset.skillTier;
            const active = draft[catKey][t].has(skillName);
            b.setAttribute('aria-pressed', active ? 'true' : 'false');
            b.classList.toggle('is-active', active);
          }
        };

        for (const tierDef of tiers) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'preset-chip hub-skill-tier-btn';
          btn.dataset.skillCat = catKey;
          btn.dataset.skillName = skillName;
          btn.dataset.skillTier = tierDef.id;
          btn.textContent = tierDef.label;
          btn.addEventListener(
            'click',
            () => {
              const bucket = draft[catKey];
              const wasActive = bucket[tierDef.id].has(skillName);
              bucket.known.delete(skillName);
              bucket.familiar.delete(skillName);
              bucket.learning.delete(skillName);
              if (!wasActive) bucket[tierDef.id].add(skillName);
              syncRowButtons();
            },
            { signal }
          );
          btnGroup.appendChild(btn);
        }
        syncRowButtons();
        row.append(nameEl, btnGroup);
        grid.appendChild(row);
      }
      fs.appendChild(grid);
      card.appendChild(fs);
    };

    const TECH_TIERS = [
      { id: SKILL_TIERS.KNOWN, label: 'Know' },
      { id: SKILL_TIERS.FAMILIAR, label: 'Basic' },
      { id: SKILL_TIERS.LEARNING, label: 'Learn' },
    ];
    const INTEREST_TIERS = [
      { id: SKILL_TIERS.KNOWN, label: 'Interested' },
      { id: SKILL_TIERS.LEARNING, label: 'Learn' },
    ];

    buildSkillMatrix('languages', 'Programming languages', PROGRAMMING_LANGUAGES, TECH_TIERS);
    buildSkillMatrix('frameworks', 'Frameworks & technologies', FRAMEWORKS_AND_TECHS, TECH_TIERS);
    buildSkillMatrix('interests', 'Contribution interests', CONTRIBUTION_INTERESTS, INTEREST_TIERS);

    // 3. Profile Actions (Save & Match View, Save, Reset, Clear, Restore)
    const actions = document.createElement('div');
    actions.className = 'hub-card-actions';

    const saveMatchBtn = document.createElement('button');
    saveMatchBtn.type = 'button';
    saveMatchBtn.id = 'btn-skill-save-match';
    saveMatchBtn.className = 'btn btn-primary btn-sm';
    saveMatchBtn.textContent = 'Save & Open Match View';
    saveMatchBtn.addEventListener(
      'click',
      () => {
        const res = activeSkillStore.save(serializeDraft());
        if (!res.ok) {
          showEditorMessage(res.error || 'Could not save skill profile.', true);
          return;
        }
        studentSkillProfile = res.profile;
        skillStorageNotice = '';
        state.tab = 'orgs';
        state.sort = 'skill-match';
        state.skillMatch = 'hide-not-recommended';
        state.visibleLimit = PAGE_SIZE;
        syncUrl();
        renderActiveTab();
        announce('Saved Student Skill Profile and opened Match View.');
      },
      { signal }
    );
    actions.appendChild(saveMatchBtn);

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.id = 'btn-skill-save';
    saveBtn.className = 'btn btn-secondary btn-sm';
    saveBtn.textContent = 'Save Profile';
    saveBtn.addEventListener(
      'click',
      () => {
        const res = activeSkillStore.save(serializeDraft());
        if (!res.ok) {
          showEditorMessage(res.error || 'Could not save skill profile.', true);
          return;
        }
        studentSkillProfile = res.profile;
        skillStorageNotice = '';
        renderTabBar();
        renderSkillBanner();
        renderSkillProfileTab();
        const fb = contentHost.querySelector('#skill-profile-feedback');
        if (fb) {
          fb.hidden = false;
          fb.textContent = 'Student Skill Profile saved locally.';
        }
        announce('Saved Student Skill Profile.');
      },
      { signal }
    );
    actions.appendChild(saveBtn);

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.id = 'btn-skill-reset-draft';
    resetBtn.className = 'btn btn-secondary btn-sm';
    resetBtn.textContent = hasConfiguredSkillProfile(studentSkillProfile) ? 'Revert Unsaved Edits' : 'Reset Selection';
    resetBtn.addEventListener(
      'click',
      () => {
        renderSkillProfileTab();
      },
      { signal }
    );
    actions.appendChild(resetBtn);

    if (hasConfiguredSkillProfile(studentSkillProfile)) {
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.id = 'btn-skill-clear';
      clearBtn.className = 'btn btn-secondary btn-sm';
      clearBtn.textContent = 'Clear Profile';
      clearBtn.addEventListener(
        'click',
        () => {
          const cleared = activeSkillStore.clear();
          if (!cleared.ok) {
            showEditorMessage(cleared.error || 'Could not clear profile.', true);
            return;
          }
          studentSkillProfile = null;
          skillStorageNotice = 'Skill profile cleared. You can restore it anytime using Restore Cleared Profile.';
          renderTabBar();
          renderSkillBanner();
          renderSkillProfileTab();
          announce('Cleared Student Skill Profile.');
        },
        { signal }
      );
      actions.appendChild(clearBtn);
    }

    if (activeSkillStore.canRestore()) {
      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.id = 'btn-skill-restore';
      restoreBtn.className = 'btn btn-secondary btn-sm';
      restoreBtn.textContent = 'Restore Cleared Profile';
      restoreBtn.addEventListener(
        'click',
        () => {
          const restored = activeSkillStore.restore();
          if (!restored.ok || !restored.profile) {
            showEditorMessage(restored.error || 'No backup profile to restore.', true);
            return;
          }
          studentSkillProfile = restored.profile;
          skillStorageNotice = '';
          renderTabBar();
          renderSkillBanner();
          renderSkillProfileTab();
          const fb = contentHost.querySelector('#skill-profile-feedback');
          if (fb) {
            fb.hidden = false;
            fb.textContent = 'Previous Student Skill Profile restored.';
          }
          announce('Restored Student Skill Profile.');
        },
        { signal }
      );
      actions.appendChild(restoreBtn);
    }

    card.appendChild(actions);
    contentHost.appendChild(card);
  }

  function renderPathwayView() {
    contentHost.replaceChildren();
    if (!isSnapshotsLoaded() && !snapshotError) {
      ensureLoaded();
    }

    const ctx = resolveActivePathwayContext();
    if (!ctx) {
      state.selectedIssueId = '';
      syncUrl();
      renderIssuesTab();
      return;
    }

    const progressLoad = activePathwayStore.getIssueProgress(ctx.issueId);
    const hasBackup = activePathwayStore.hasBackup(ctx.issueId);
    const rawBody = ctx.rawIssue?.body || '';
    const pathway = buildGuidedContributionPathway({
      issueEval: ctx.issueEval,
      orgEntry: ctx.orgEntry,
      repoMeta: ctx.repoMeta,
      repoAnalysis: ctx.repoAnalysis,
      skillProfile: studentSkillProfile,
      issueProgress: progressLoad.progress,
      snapshotValidatedAt: ctx.snapshotValidatedAt,
      isStaleFallback: ctx.isStaleFallback,
      rawIssueBody: rawBody,
    });

    const wrap = document.createElement('section');
    wrap.className = 'hub-pathway-view';
    wrap.setAttribute('aria-label', `Guided Contribution Pathway for ${pathway.understandIssue.title}`);
    wrap.dataset.pathwayIssueId = pathway.issueId;

    // Top bar: Back + explicit optional live actions (0 auto API calls)
    const topBar = document.createElement('div');
    topBar.className = 'hub-card-actions hub-pathway-topbar';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'btn btn-secondary btn-sm';
    backBtn.dataset.pathwayBack = 'true';
    backBtn.textContent =
      pathwayReturnTab === 'pinned'
        ? '← Back to Pinned'
        : pathwayReturnTab === 'orgs'
          ? '← Back to Organization Profile'
          : pathwayReturnTab === 'contributions'
            ? '← Back to My Contributions'
            : pathwayReturnTab === 'learning'
              ? '← Back to Learning & Growth'
              : '← Back to Beginner Issues';
    backBtn.addEventListener(
      'click',
      () => {
        cancelPathwayRequest();
        state.selectedIssueId = '';
        pathwayTarget = null;
        pathwayRevalidateError = null;
        pathwayDocsError = null;
        state.tab = pathwayReturnTab;
        syncUrl();
        renderActiveTab();
      },
      { signal }
    );
    topBar.appendChild(backBtn);

    const ghLink = makeExternalLink(pathway.understandIssue.htmlUrl, 'Open Issue on GitHub ↗', 'btn btn-secondary btn-sm');
    if (ghLink) topBar.appendChild(ghLink);

    if (pathway.repoFullName && REPO_SLUG_RE.test(pathway.repoFullName)) {
      const docsBtn = document.createElement('button');
      docsBtn.type = 'button';
      docsBtn.id = 'btn-pathway-inspect-docs';
      docsBtn.className = ctx.repoAnalysis ? 'btn btn-secondary btn-sm' : 'btn btn-primary btn-sm';
      docsBtn.disabled = pathwayDocsLoading;
      docsBtn.textContent = pathwayDocsLoading
        ? 'Inspecting Docs...'
        : ctx.repoAnalysis
          ? 'Re-check Docs'
          : 'Inspect Repository Docs';
      docsBtn.addEventListener('click', () => inspectPathwayDocs(pathway.repoFullName), { signal });
      topBar.appendChild(docsBtn);

      const revalBtn = document.createElement('button');
      revalBtn.type = 'button';
      revalBtn.id = 'btn-pathway-revalidate-issue';
      revalBtn.className = 'btn btn-secondary btn-sm';
      revalBtn.disabled = pathwayRevalidating;
      revalBtn.textContent = pathwayRevalidating ? 'Revalidating...' : 'Revalidate Issue';
      revalBtn.addEventListener('click', () => revalidatePathwayIssue(pathway.repoFullName, pathway.issueId), { signal });
      topBar.appendChild(revalBtn);
    }

    const trackedPathwayRecord =
      pathway.repoFullName && pathway.understandIssue.number
        ? activeRecordsStore.findByIssue(pathway.repoFullName, pathway.understandIssue.number)
        : null;
    const pathwayTrackBtn = document.createElement('button');
    pathwayTrackBtn.type = 'button';
    pathwayTrackBtn.id = 'btn-pathway-track-contribution';
    pathwayTrackBtn.className = 'btn btn-secondary btn-sm';
    if (trackedPathwayRecord) {
      pathwayTrackBtn.textContent = `View in My Contributions (${trackedPathwayRecord.userStatus})`;
      pathwayTrackBtn.addEventListener(
        'click',
        () => {
          cancelPathwayRequest();
          state.selectedIssueId = '';
          pathwayTarget = null;
          state.tab = 'contributions';
          state.contribSubTab = 'records';
          syncUrl();
          renderActiveTab();
        },
        { signal }
      );
    } else {
      pathwayTrackBtn.textContent = 'Track in My Contributions';
      pathwayTrackBtn.addEventListener(
        'click',
        () => {
          const res = addIssueToContributions(
            activeRecordsStore,
            activeActivityStore,
            {
              issueEval: ctx.issueEval,
              orgEntry: ctx.orgEntry,
              skillProfile: studentSkillProfile,
              skillMatch: pathway.understandIssue.skillCompatibility,
              initialStatus: 'Preparing',
            },
            { nowFn }
          );
          if (!res.ok) {
            pathwayStorageNotice = res.error || 'Could not save contribution record.';
          } else {
            pathwayStorageNotice = 'Added to My Contributions (status: Preparing).';
            renderTabBar();
          }
          renderPathwayView();
        },
        { signal }
      );
    }
    topBar.appendChild(pathwayTrackBtn);
    wrap.appendChild(topBar);

    const activeWarning = pathwayStorageNotice || progressLoad.warning || progressLoad.error || '';
    if (activeWarning) {
      const warnBar = document.createElement('div');
      warnBar.className = 'hub-beginner-notice';
      warnBar.setAttribute('role', 'status');
      warnBar.append(
        makeBadge(progressLoad.ok === false ? 'Storage Unavailable' : 'Storage Notice', progressLoad.ok === false ? 'critical' : 'warning'),
        (() => {
          const p = document.createElement('p');
          p.textContent = activeWarning;
          return p;
        })()
      );
      wrap.appendChild(warnBar);
    }

    if (pathway.stateChangedSinceProgress) {
      const changedBar = document.createElement('div');
      changedBar.className = 'hub-beginner-notice hub-pathway-state-warning';
      changedBar.setAttribute('role', 'status');
      changedBar.dataset.pathwayStateChanged = 'true';
      const changedText = document.createElement('p');
      changedText.textContent =
        'Issue or repository state changed since your checklist progress was last updated. Contribution Readiness below reflects the latest state.';
      const ackBtn = document.createElement('button');
      ackBtn.type = 'button';
      ackBtn.className = 'btn btn-secondary btn-sm';
      ackBtn.textContent = 'Acknowledge Updated State';
      ackBtn.addEventListener(
        'click',
        () => {
          const out = activePathwayStore.acknowledgeIssueState(pathway.issueId, pathway.issueFingerprint);
          if (!out.ok) pathwayStorageNotice = out.error || 'Could not update checklist state.';
          else pathwayStorageNotice = '';
          renderPathwayView();
        },
        { signal }
      );
      changedBar.append(makeBadge('State Changed', 'warning'), changedText, ackBtn);
      wrap.appendChild(changedBar);
    }

    if (pathwayDocsError) {
      const docsErrHost = document.createElement('div');
      renderHubErrorState(docsErrHost, {
        status: pathwayDocsError?.status,
        error: pathwayDocsError,
        onRetry: () => inspectPathwayDocs(pathway.repoFullName),
        signal,
      });
      wrap.appendChild(docsErrHost);
    }
    if (pathwayRevalidateError) {
      const revErrHost = document.createElement('div');
      if (
        pathwayRevalidateError.fromCooldown ||
        pathwayRevalidateError.status === 429 ||
        pathwayRevalidateError.error?.code === 'RATE_LIMITED' ||
        pathwayRevalidateError.cooldown?.active
      ) {
        renderHubRateLimitState(revErrHost, {
          mode: 'panel',
          cooldown: pathwayRevalidateError.cooldown,
          error: pathwayRevalidateError.error,
          onRetry: () => revalidatePathwayIssue(pathway.repoFullName, pathway.issueId),
          nowFn,
          signal,
        });
      } else {
        renderHubErrorState(revErrHost, {
          status: pathwayRevalidateError.status,
          error: pathwayRevalidateError.error,
          onRetry: () => revalidatePathwayIssue(pathway.repoFullName, pathway.issueId),
          signal,
        });
      }
      wrap.appendChild(revErrHost);
    }

    // Section F & Overview: Contribution Readiness (prominent decision card)
    const readinessCard = document.createElement('section');
    readinessCard.className = 'hub-program-overview-card hub-pathway-readiness-card';
    readinessCard.setAttribute('aria-labelledby', 'pathway-readiness-heading');
    readinessCard.dataset.readinessStatus = pathway.readiness.status;

    const rTop = document.createElement('div');
    rTop.className = 'hub-program-top-row';
    const rTitleWrap = document.createElement('div');
    const rHeading = document.createElement('h2');
    rHeading.id = 'pathway-readiness-heading';
    rHeading.className = 'hub-program-title';
    rHeading.textContent = `${pathway.understandIssue.number ? `#${pathway.understandIssue.number} ` : ''}${pathway.understandIssue.title}`;
    const rSub = document.createElement('p');
    rSub.className = 'hub-program-meta';
    rSub.textContent = [
      pathway.repoFullName || 'Repository',
      pathway.understandIssue.programLabel,
      `Checklist: ${pathway.completedStepsCount} of ${pathway.totalStepsCount} steps complete`,
    ]
      .filter(Boolean)
      .join(' · ');
    rTitleWrap.append(rHeading, rSub);

    const rBadges = document.createElement('div');
    rBadges.className = 'hub-card-actions';
    rBadges.append(
      makeBadge(`Readiness: ${pathway.readiness.status}`, readinessTone(pathway.readiness.status)),
      makeBadge(`Difficulty: ${pathway.understandIssue.difficulty}`, difficultyTone(pathway.understandIssue.difficulty))
    );
    if (pathway.understandIssue.skillCompatibility) {
      rBadges.appendChild(
        makeBadge(
          `Skill match: ${pathway.understandIssue.skillCompatibility.classification}`,
          skillMatchTone(pathway.understandIssue.skillCompatibility.classification)
        )
      );
    }
    rTop.append(rTitleWrap, rBadges);

    const rSummary = document.createElement('p');
    rSummary.className = 'hub-program-summary';
    rSummary.textContent = pathway.readiness.summary;
    readinessCard.append(rTop, rSummary);

    if (pathway.readiness.evidence.length > 0) {
      const evH = document.createElement('h3');
      evH.className = 'hub-program-col-title';
      evH.textContent = 'Evidence behind Contribution Readiness';
      const evUl = document.createElement('ul');
      evUl.className = 'hub-program-list';
      for (const line of pathway.readiness.evidence) {
        const li = document.createElement('li');
        li.textContent = line;
        evUl.appendChild(li);
      }
      readinessCard.append(evH, evUl);
    }

    if (pathway.readiness.outstandingItems.length > 0) {
      const outH = document.createElement('h3');
      outH.className = 'hub-program-col-title';
      outH.textContent = 'Outstanding items before starting';
      const outUl = document.createElement('ul');
      outUl.className = 'hub-program-list';
      for (const line of pathway.readiness.outstandingItems) {
        const li = document.createElement('li');
        li.textContent = line;
        outUl.appendChild(li);
      }
      readinessCard.append(outH, outUl);
    }

    if (pathway.readiness.verificationLimits.length > 0) {
      const limP = document.createElement('p');
      limP.className = 'hub-program-status-reason';
      limP.textContent = `Verification notes: ${pathway.readiness.verificationLimits.join(' ')}`;
      readinessCard.appendChild(limP);
    }
    wrap.appendChild(readinessCard);

    // Section A: Understand the Issue
    const secA = document.createElement('section');
    secA.className = 'hub-card hub-pathway-section';
    secA.setAttribute('aria-labelledby', 'pathway-sec-a');
    const aHead = document.createElement('h3');
    aHead.id = 'pathway-sec-a';
    aHead.className = 'hub-card-title';
    aHead.textContent = '1. Understand the Issue';
    secA.appendChild(aHead);

    const aDesc = document.createElement('p');
    aDesc.className = 'hub-program-status-reason';
    aDesc.textContent = pathway.understandIssue.descriptionText || pathway.understandIssue.descriptionProvenanceNote;
    secA.appendChild(aDesc);

    const aFacts = document.createElement('dl');
    aFacts.className = 'hub-beginner-facts';
    const addPathFact = (dtLabel, ddVal) => {
      const row = document.createElement('div');
      row.className = 'hub-beginner-fact';
      const dt = document.createElement('dt');
      dt.textContent = dtLabel;
      const dd = document.createElement('dd');
      dd.textContent = ddVal;
      row.append(dt, dd);
      aFacts.appendChild(row);
    };
    addPathFact('Repository', pathway.repoFullName || 'Unavailable');
    addPathFact('Program & season', `${pathway.understandIssue.programLabel} — ${pathway.understandIssue.seasonStatus.statusLabel}`);
    addPathFact(
      'GitHub labels',
      pathway.understandIssue.labels.length > 0 ? pathway.understandIssue.labels.join(', ') : 'None listed'
    );
    addPathFact(
      'Difficulty & confidence',
      `${pathway.understandIssue.difficulty}${pathway.understandIssue.difficultyScore ? ` (${pathway.understandIssue.difficultyScore}/10)` : ''} · ${pathway.understandIssue.confidence} confidence · ${pathway.understandIssue.beginnerSuitability}`
    );
    addPathFact(
      'Actionability & freshness',
      `${pathway.understandIssue.actionability.isActionable ? 'Actionable' : `${pathway.understandIssue.actionability.status} (${pathway.understandIssue.actionability.reason})`} · ${pathway.understandIssue.freshness.statusLabel}`
    );
    addPathFact(
      'Required skills',
      pathway.understandIssue.requiredSkills.length > 0
        ? pathway.understandIssue.requiredSkills.join(', ')
        : 'Not explicitly stated in issue'
    );
    addPathFact(
      'Prerequisites',
      pathway.understandIssue.prerequisites?.items?.length > 0
        ? `${pathway.understandIssue.prerequisites.items.join(', ')} (${pathway.understandIssue.prerequisites.detail || 'verified from metadata'})`
        : 'Prerequisites unavailable'
    );
    addPathFact(
      'Issue-referenced files',
      pathway.understandIssue.referencedFiles.length > 0
        ? pathway.understandIssue.referencedFiles.join(', ')
        : 'None referenced directly'
    );
    addPathFact(
      'Skill compatibility',
      pathway.understandIssue.skillCompatibility
        ? `${pathway.understandIssue.skillCompatibility.classification} — ${pathway.understandIssue.skillCompatibility.why}`
        : 'No Student Skill Profile configured yet'
    );
    secA.appendChild(aFacts);

    if (pathway.understandIssue.evidenceLimitations.length > 0) {
      const lim = document.createElement('p');
      lim.className = 'hub-program-status-reason';
      lim.textContent = `Evidence limits: ${pathway.understandIssue.evidenceLimitations.join(' ')}`;
      secA.appendChild(lim);
    }

    if (pathway.understandIssue.terminologyNotes.length > 0) {
      const termDetails = document.createElement('details');
      termDetails.className = 'hub-meta-details';
      const termSum = document.createElement('summary');
      termSum.className = 'hub-meta-details-summary';
      termSum.textContent = `Key technical terms mentioned in this issue (${pathway.understandIssue.terminologyNotes.length})`;
      const termBody = document.createElement('div');
      termBody.className = 'hub-beginner-details-body';
      const termUl = document.createElement('ul');
      termUl.className = 'hub-program-list';
      for (const note of pathway.understandIssue.terminologyNotes) {
        const li = document.createElement('li');
        const st = document.createElement('strong');
        st.textContent = `${note.term}: `;
        li.append(st, document.createTextNode(`${note.explanation} (${note.evidenceSource})`));
        termUl.appendChild(li);
      }
      termBody.appendChild(termUl);
      termDetails.append(termSum, termBody);
      secA.appendChild(termDetails);
    }
    wrap.appendChild(secA);

    // Section B: Before You Start
    const secB = document.createElement('section');
    secB.className = 'hub-card hub-pathway-section';
    secB.setAttribute('aria-labelledby', 'pathway-sec-b');
    const bHead = document.createElement('h3');
    bHead.id = 'pathway-sec-b';
    bHead.className = 'hub-card-title';
    bHead.textContent = '2. Before You Start';
    const bNote = document.createElement('p');
    bNote.className = 'hub-program-status-reason';
    bNote.textContent =
      'Status tags reflect independent verification (Verified / Needs Attention / Unknown). Your personal checkmarks track only your own review and never override repository verification.';
    const bUl = document.createElement('ul');
    bUl.className = 'hub-profile-checklist';

    for (const item of pathway.beforeYouStart) {
      const li = document.createElement('li');
      li.className = 'hub-profile-check-item hub-pathway-check-item';
      const topRow = document.createElement('div');
      topRow.className = 'hub-profile-check-head';

      const checkLabel = document.createElement('label');
      checkLabel.className = 'hub-checkbox-label hub-pathway-personal-toggle';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = item.personalCompleted;
      cb.dataset.beforeStartId = item.id;
      cb.setAttribute('aria-label', `Mark "${item.label}" personally reviewed`);
      cb.addEventListener(
        'change',
        () => {
          const res = activePathwayStore.toggleBeforeStart(pathway.issueId, item.id, {
            issueFingerprint: pathway.issueFingerprint,
            completed: cb.checked,
          });
          if (!res.ok) pathwayStorageNotice = res.error || 'Could not save prerequisite check.';
          else pathwayStorageNotice = '';
          renderPathwayView();
        },
        { signal }
      );
      const itemStrong = document.createElement('strong');
      itemStrong.textContent = item.label;
      checkLabel.append(cb, itemStrong);

      const pb = provenanceBadgeLabel(item.provenance);
      topRow.append(
        checkLabel,
        makeBadge(item.verifiedStatus, beforeStartTone(item.verifiedStatus)),
        makeBadge(pb.text, pb.tone)
      );

      const detP = document.createElement('p');
      detP.className = 'hub-program-status-reason';
      detP.textContent = item.detail;
      li.append(topRow, detP);
      bUl.appendChild(li);
    }
    secB.append(bHead, bNote, bUl);
    wrap.appendChild(secB);

    // Section C: Development Environment Preparation
    const secC = document.createElement('section');
    secC.className = 'hub-card hub-pathway-section';
    secC.setAttribute('aria-labelledby', 'pathway-sec-c');
    const cHead = document.createElement('h3');
    cHead.id = 'pathway-sec-c';
    cHead.className = 'hub-card-title';
    cHead.textContent = '3. Development Environment Preparation';
    secC.appendChild(cHead);

    if (!pathway.environmentPrep.hasVerifiedSetup) {
      const missingNotice = document.createElement('p');
      missingNotice.className = 'hub-program-status-reason';
      missingNotice.dataset.unverifiedSetupNotice = 'true';
      missingNotice.textContent = `${pathway.environmentPrep.missingSetupNotice} ${pathway.environmentPrep.statusSummary}`.trim();
      secC.appendChild(missingNotice);
    } else {
      const cSummary = document.createElement('p');
      cSummary.className = 'hub-program-status-reason';
      cSummary.textContent = `Docs classification: ${pathway.environmentPrep.docsClassification} · Setup classification: ${pathway.environmentPrep.setupClassification}. ${pathway.environmentPrep.statusSummary}`;
      secC.appendChild(cSummary);
    }

    if (pathway.environmentPrep.setupItems.length > 0) {
      const cUl = document.createElement('ul');
      cUl.className = 'hub-profile-checklist';
      for (const sItem of pathway.environmentPrep.setupItems) {
        const li = document.createElement('li');
        li.className = 'hub-profile-check-item';
        const row = document.createElement('div');
        row.className = 'hub-profile-check-head';
        const titleEl = document.createElement('strong');
        titleEl.textContent = sItem.category;
        const pb = provenanceBadgeLabel(sItem.provenance);
        row.append(titleEl, makeBadge(`Source: ${sItem.source}`), makeBadge(pb.text, pb.tone));
        const p = document.createElement('p');
        p.className = 'hub-program-status-reason';
        p.textContent = sItem.detail;
        li.append(row, p);
        if (sItem.command) {
          const code = document.createElement('code');
          code.className = 'hub-pathway-cmd';
          code.textContent = sItem.command;
          li.appendChild(code);
        }
        if (sItem.evidenceUrl) {
          const srcA = makeExternalLink(sItem.evidenceUrl, 'View Source File ↗', 'hub-source-ref-link');
          if (srcA) li.appendChild(srcA);
        }
        cUl.appendChild(li);
      }
      secC.appendChild(cUl);
    }

    const cFacts = document.createElement('dl');
    cFacts.className = 'hub-beginner-facts';
    const addPrepFact = (label, value) => {
      const row = document.createElement('div');
      row.className = 'hub-beginner-fact';
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      row.append(dt, dd);
      cFacts.appendChild(row);
    };
    addPrepFact(
      'Dependency manifests',
      pathway.environmentPrep.manifests.length > 0 ? pathway.environmentPrep.manifests.join(', ') : 'None verified'
    );
    addPrepFact(
      'Runtime / tool versions',
      pathway.environmentPrep.toolsAndVersions.length > 0
        ? pathway.environmentPrep.toolsAndVersions.map((t) => `${t.label} (${t.source})`).join(', ')
        : 'None detected'
    );
    addPrepFact('Environment configuration', pathway.environmentPrep.envRequirements.detail);
    addPrepFact(
      'Testing instructions',
      pathway.environmentPrep.testingCommands.commands.length > 0
        ? `${pathway.environmentPrep.testingCommands.commands.join(' / ')} (${pathway.environmentPrep.testingCommands.provenance})`
        : pathway.environmentPrep.testingCommands.detail
    );
    secC.appendChild(cFacts);

    if (pathway.environmentPrep.officialLinks.length > 0) {
      const linksRow = document.createElement('div');
      linksRow.className = 'hub-card-actions';
      for (const l of pathway.environmentPrep.officialLinks) {
        const a = makeExternalLink(l.url, `${l.label} ↗`, 'hub-source-ref-link');
        if (a) linksRow.appendChild(a);
      }
      secC.appendChild(linksRow);
    }
    wrap.appendChild(secC);

    // Section D: Understand the Codebase
    const secD = document.createElement('section');
    secD.className = 'hub-card hub-pathway-section';
    secD.setAttribute('aria-labelledby', 'pathway-sec-d');
    const dHead = document.createElement('h3');
    dHead.id = 'pathway-sec-d';
    dHead.className = 'hub-card-title';
    dHead.textContent = '4. Understand the Codebase';
    secD.appendChild(dHead);

    const dFacts = document.createElement('dl');
    dFacts.className = 'hub-beginner-facts';
    const addCodeFact = (label, val) => {
      const row = document.createElement('div');
      row.className = 'hub-beginner-fact';
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = val;
      row.append(dt, dd);
      dFacts.appendChild(row);
    };
    addCodeFact(
      'Issue-referenced files',
      pathway.understandCodebase.referencedFiles.length > 0
        ? `${pathway.understandCodebase.referencedFiles.join(', ')} (${pathway.understandCodebase.referencedNote})`
        : pathway.understandCodebase.referencedNote
    );
    addCodeFact(
      'Inspected repository directories',
      pathway.understandCodebase.discoveredDirectories.length > 0
        ? `${pathway.understandCodebase.discoveredDirectories.join(', ')} — ${pathway.understandCodebase.discoveredNote}`
        : pathway.understandCodebase.discoveredNote
    );
    addCodeFact(
      'Relevant technologies',
      pathway.understandCodebase.relevantTechnologies.length > 0
        ? pathway.understandCodebase.relevantTechnologies.map((t) => `${t.name} (${t.source})`).join(', ')
        : 'No verified technologies detected'
    );
    addCodeFact(
      'Testing structure',
      `${pathway.understandCodebase.testingStructure.statusLabel}${pathway.understandCodebase.testingStructure.testPaths.length > 0 ? `: ${pathway.understandCodebase.testingStructure.testPaths.join(', ')}` : ` — ${pathway.understandCodebase.testingStructure.detail}`}`
    );
    if (pathway.understandCodebase.missingContext.length > 0) {
      addCodeFact('Missing context', pathway.understandCodebase.missingContext.join(' '));
    }
    secD.appendChild(dFacts);
    wrap.appendChild(secD);

    // Section E: Persistent Contribution Checklist (10 Stages)
    const secE = document.createElement('section');
    secE.className = 'hub-card hub-pathway-section';
    secE.setAttribute('aria-labelledby', 'pathway-sec-e');
    const eTop = document.createElement('div');
    eTop.className = 'hub-program-top-row';
    const eHeadWrap = document.createElement('div');
    const eHead = document.createElement('h3');
    eHead.id = 'pathway-sec-e';
    eHead.className = 'hub-card-title';
    eHead.textContent = '5. Contribution Checklist';
    const eProgressText = document.createElement('p');
    eProgressText.className = 'hub-program-status-reason';
    eProgressText.dataset.pathwayProgressCount = 'true';
    eProgressText.textContent = `${pathway.completedStepsCount} of ${pathway.totalStepsCount} steps marked complete (saved per issue in browser storage).`;
    eHeadWrap.append(eHead, eProgressText);

    const eControls = document.createElement('div');
    eControls.className = 'hub-card-actions';
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.id = 'btn-pathway-clear-checklist';
    clearBtn.className = 'btn btn-secondary btn-sm';
    clearBtn.textContent = 'Clear Checklist';
    clearBtn.disabled = pathway.completedStepsCount === 0 && !progressLoad.progress?.completedBeforeStart?.length;
    clearBtn.addEventListener(
      'click',
      () => {
        const res = activePathwayStore.clearIssue(pathway.issueId);
        if (!res.ok) pathwayStorageNotice = res.error || 'Could not clear checklist progress.';
        else {
          pathwayStorageNotice = '';
          announce('Cleared contribution checklist progress.');
        }
        renderPathwayView();
      },
      { signal }
    );
    eControls.appendChild(clearBtn);

    if (hasBackup) {
      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.id = 'btn-pathway-restore-checklist';
      restoreBtn.className = 'btn btn-secondary btn-sm';
      restoreBtn.textContent = 'Restore Checklist';
      restoreBtn.addEventListener(
        'click',
        () => {
          const res = activePathwayStore.restoreIssue(pathway.issueId);
          if (!res.ok) pathwayStorageNotice = res.error || 'Could not restore checklist progress.';
          else {
            pathwayStorageNotice = '';
            announce('Restored previous contribution checklist progress.');
          }
          renderPathwayView();
        },
        { signal }
      );
      eControls.appendChild(restoreBtn);
    }
    eTop.append(eHeadWrap, eControls);

    const stageList = document.createElement('ol');
    stageList.className = 'hub-pathway-stage-list';
    for (const stage of pathway.checklist) {
      const li = document.createElement('li');
      li.className = stage.completed ? 'hub-pathway-stage is-complete' : 'hub-pathway-stage';
      const label = document.createElement('label');
      label.className = 'hub-pathway-stage-label';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = stage.completed;
      cb.dataset.pathwayStageId = stage.id;
      cb.addEventListener(
        'change',
        () => {
          const res = activePathwayStore.toggleStep(pathway.issueId, stage.id, {
            issueFingerprint: pathway.issueFingerprint,
            completed: cb.checked,
          });
          if (!res.ok) pathwayStorageNotice = res.error || 'Could not save checklist step.';
          else {
            pathwayStorageNotice = '';
            const linkedRec =
              pathway.repoFullName && pathway.understandIssue.number
                ? activeRecordsStore.findByIssue(pathway.repoFullName, pathway.understandIssue.number)
                : null;
            if (linkedRec && res.progress) {
              const count = res.progress.completedSteps.length;
              if (count >= 1) {
                activeActivityStore.appendUniqueMilestone({
                  recordId: linkedRec.id,
                  repoFullName: linkedRec.repoFullName,
                  issueNumber: linkedRec.issueNumber,
                  type: 'Contribution pathway started',
                  summary: `Started contribution preparation checklist for ${linkedRec.repoFullName}#${linkedRec.issueNumber}.`,
                  evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
                  timestamp: new Date(nowFn()).toISOString(),
                  timestampSource: 'system-recorded',
                });
              }
              if (count >= 10) {
                activeActivityStore.appendUniqueMilestone({
                  recordId: linkedRec.id,
                  repoFullName: linkedRec.repoFullName,
                  issueNumber: linkedRec.issueNumber,
                  type: 'Preparation completed',
                  summary: `Completed all 10 preparation pathway stages for ${linkedRec.repoFullName}#${linkedRec.issueNumber}.`,
                  evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
                  timestamp: new Date(nowFn()).toISOString(),
                  timestampSource: 'system-recorded',
                });
              }
            }
          }
          renderPathwayView();
        },
        { signal }
      );
      const copyWrap = document.createElement('div');
      copyWrap.className = 'hub-pathway-stage-copy';
      const stepTitle = document.createElement('strong');
      stepTitle.textContent = `${stage.order}. ${stage.title}`;
      const stepExp = document.createElement('span');
      stepExp.className = 'hub-program-status-reason';
      stepExp.textContent = `${stage.explanation} ${stage.guidance}`;
      copyWrap.append(stepTitle, stepExp);
      label.append(cb, copyWrap);
      li.appendChild(label);
      stageList.appendChild(li);
    }

    secE.append(eTop, stageList);
    wrap.appendChild(secE);

    contentHost.appendChild(wrap);
  }

  async function runContributionPrVerification(rec, { bypassCache = false } = {}) {
    if (!rec) return;
    contribVerifyLoadingId = rec.id;
    contribFeedback = '';
    contribFeedbackIsError = false;
    renderContributionsTab();

    try {
      const fetchPrImpl =
        typeof verifyPullRequest === 'function'
          ? (endpoint, opts) => verifyPullRequest(endpoint, opts)
          : null;
      const result = await verifyContributionPullRequest(
        {
          prUrl: rec.prUrl,
          prNumber: rec.prNumber,
          owner: rec.owner,
          repo: rec.repo,
          expectedRepoFullName: rec.repoFullName,
        },
        {
          fetchPr: fetchPrImpl,
          bypassCache,
          nowFn,
        }
      );

      if (signal.aborted) return;
      contribVerifyLoadingId = '';
      const applied = applyPullRequestVerification(
        activeRecordsStore,
        activeActivityStore,
        rec.id,
        result,
        { nowFn }
      );
      if (!applied.ok) {
        contribFeedback = applied.error || 'Could not save verification result.';
        contribFeedbackIsError = true;
      } else {
        contribFeedback =
          result.evidenceCategory === EVIDENCE_CATEGORIES.GITHUB_VERIFIED
            ? `GitHub PR check for #${result.prNumber}: ${result.classification}${result.fromCache ? ' (cached)' : ''}.`
            : `${result.classification}: ${result.errorMessage || 'GitHub verification unavailable.'}`;
        contribFeedbackIsError = result.classification === PR_VERIFICATION_STATUS.INVALID_REFERENCE;
      }
    } catch (err) {
      if (signal.aborted) return;
      contribVerifyLoadingId = '';
      contribFeedback = err?.message || 'GitHub verification failed unexpectedly.';
      contribFeedbackIsError = true;
    }
    renderTabBar();
    renderContributionsTab();
    announce(contribFeedback);
  }

  function renderContributionsTab() {
    contentHost.replaceChildren();
    const recordsLoad = activeRecordsStore.load();
    const activityLoad = activeActivityStore.load();
    const portfolioLoad = activePortfolioStore.load();
    const allRecords = recordsLoad.records || [];
    const allActivity = activityLoad.events || [];
    const pathwayAll = activePathwayStore.loadAll().issues || {};
    const overview = computeContributionOverview(allRecords, pathwayAll);

    const wrap = document.createElement('section');
    wrap.className = 'hub-contrib-view';
    wrap.setAttribute('aria-label', 'My Contributions and Portfolio Tracker');

    // Mandatory Browser-Local + Trust Principle Notice
    const notice = document.createElement('div');
    notice.className = 'hub-beginner-notice hub-contrib-print-hide';
    notice.setAttribute('role', 'note');
    notice.append(
      makeBadge('Browser-local tracker', 'info'),
      (() => {
        const p = document.createElement('p');
        p.textContent =
          'Records, activity, and portfolios are saved only in this browser (they do not sync across devices; no credentials are stored). User-recorded entries and GitHub-verified outcomes are always kept separate. Merged PRs never imply GSoC or GSSoC selection.';
        return p;
      })()
    );
    wrap.appendChild(notice);

    const storageWarn =
      recordsLoad.warning ||
      recordsLoad.error ||
      activityLoad.warning ||
      activityLoad.error ||
      portfolioLoad.warning ||
      '';
    if (storageWarn) {
      const wBar = document.createElement('div');
      wBar.className = 'hub-beginner-notice hub-contrib-print-hide';
      wBar.setAttribute('role', 'status');
      wBar.append(
        makeBadge(recordsLoad.ok === false ? 'Storage Unavailable' : 'Storage Notice', recordsLoad.ok === false ? 'critical' : 'warning'),
        (() => {
          const p = document.createElement('p');
          p.textContent = storageWarn;
          return p;
        })()
      );
      wrap.appendChild(wBar);
    }

    if (contribFeedback) {
      const fb = document.createElement('div');
      fb.id = 'contrib-feedback-banner';
      fb.className = 'hub-beginner-notice hub-contrib-print-hide';
      fb.setAttribute('role', contribFeedbackIsError ? 'alert' : 'status');
      fb.append(
        makeBadge(contribFeedbackIsError ? 'Attention' : 'Updated', contribFeedbackIsError ? 'warning' : 'nominal'),
        (() => {
          const p = document.createElement('p');
          p.textContent = contribFeedback;
          return p;
        })()
      );
      wrap.appendChild(fb);
    }

    // Sub-tab bar: Overview & Records | Activity Timeline | Portfolio
    const subBar = document.createElement('div');
    subBar.className = 'hub-contrib-subtabs hub-contrib-print-hide';
    subBar.setAttribute('role', 'tablist');
    subBar.setAttribute('aria-label', 'Contribution dashboard views');
    const subDefs = [
      { id: 'records', label: `Overview & Records (${allRecords.length})` },
      { id: 'activity', label: `Activity Timeline (${allActivity.length})` },
      { id: 'portfolio', label: 'Portfolio' },
    ];
    const activateSubTab = (subId, { preserveFocus = false } = {}) => {
      state.contribSubTab = subId;
      syncUrl();
      renderContributionsTab();
      if (preserveFocus) {
        contentHost.querySelector(`[data-contrib-subtab="${subId}"]`)?.focus?.();
      }
    };
    subDefs.forEach((def, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        state.contribSubTab === def.id
          ? 'preset-chip active hub-beginner-tab hub-contrib-subtab'
          : 'preset-chip hub-beginner-tab hub-contrib-subtab';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', state.contribSubTab === def.id ? 'true' : 'false');
      btn.tabIndex = state.contribSubTab === def.id ? 0 : -1;
      btn.dataset.contribSubtab = def.id;
      btn.textContent = def.label;
      btn.addEventListener('click', () => activateSubTab(def.id), { signal });
      btn.addEventListener(
        'keydown',
        (e) => {
          let nextIdx = -1;
          if (e.key === 'ArrowRight') nextIdx = (idx + 1) % subDefs.length;
          else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + subDefs.length) % subDefs.length;
          else if (e.key === 'Home') nextIdx = 0;
          else if (e.key === 'End') nextIdx = subDefs.length - 1;
          if (nextIdx >= 0) {
            e.preventDefault();
            activateSubTab(subDefs[nextIdx].id, { preserveFocus: true });
          }
        },
        { signal }
      );
      subBar.appendChild(btn);
    });
    wrap.appendChild(subBar);

    if (state.contribSubTab === 'activity') {
      const actCard = document.createElement('section');
      actCard.className = 'hub-program-overview-card';
      actCard.setAttribute('aria-label', 'Chronological contribution activity');

      const actHead = document.createElement('div');
      actHead.className = 'hub-program-top-row';
      const h2 = document.createElement('h2');
      h2.className = 'hub-program-title';
      h2.textContent = 'Contribution Activity Timeline';
      actHead.appendChild(h2);

      const filterRow = document.createElement('div');
      filterRow.className = 'hub-filter-controls';
      const recFilterOpts = [
        { value: 'all', label: 'All contributions' },
        ...allRecords.map((r) => ({ value: r.id, label: `${r.repoFullName}${r.issueNumber ? `#${r.issueNumber}` : ''} — ${r.issueTitle.slice(0, 40)}` })),
      ];
      const recSel = makeSelect('contrib-activity-record-filter', 'Contribution', recFilterOpts, contribActivityRecordFilter, filterRow);
      const catSel = makeSelect(
        'contrib-activity-category-filter',
        'Evidence category',
        [
          { value: 'all', label: 'All evidence types' },
          { value: EVIDENCE_CATEGORIES.GITHUB_VERIFIED, label: EVIDENCE_CATEGORIES.GITHUB_VERIFIED },
          { value: EVIDENCE_CATEGORIES.USER_RECORDED, label: EVIDENCE_CATEGORIES.USER_RECORDED },
          { value: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE, label: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE },
        ],
        contribActivityCategoryFilter,
        filterRow
      );
      recSel.addEventListener('change', () => {
        contribActivityRecordFilter = recSel.value;
        renderContributionsTab();
      }, { signal });
      catSel.addEventListener('change', () => {
        contribActivityCategoryFilter = catSel.value;
        renderContributionsTab();
      }, { signal });

      const visibleEvents = allActivity.filter((ev) => {
        if (contribActivityRecordFilter !== 'all' && ev.recordId !== contribActivityRecordFilter) return false;
        if (contribActivityCategoryFilter !== 'all' && ev.evidenceCategory !== contribActivityCategoryFilter) return false;
        return true;
      });

      actCard.append(actHead, filterRow);
      if (visibleEvents.length === 0) {
        renderHubEmptyState(actCard, {
          kind: 'empty',
          badgeLabel: 'No activity yet',
          title: 'No contribution activity recorded',
          description: 'Save a beginner issue, toggle preparation pathway steps, add a contribution record, or verify a PR on GitHub to build your timeline.',
          primaryAction: {
            label: 'Go to Overview & Records',
            variant: 'primary',
            onClick: () => {
              state.contribSubTab = 'records';
              syncUrl();
              renderContributionsTab();
            },
          },
          signal,
        });
      } else {
        const ul = document.createElement('ul');
        ul.id = 'contrib-activity-list';
        ul.className = 'hub-profile-checklist';
        for (const evt of visibleEvents) {
          const li = document.createElement('li');
          li.className = 'hub-profile-check-item';
          const top = document.createElement('div');
          top.className = 'hub-profile-check-head';
          const titleStrong = document.createElement('strong');
          titleStrong.textContent = evt.type;
          top.append(
            titleStrong,
            makeBadge(evt.evidenceCategory, evidenceCategoryTone(evt.evidenceCategory)),
            makeBadge(evt.timestamp ? `${evt.dateLabel}: ${evt.timestamp.slice(0, 10)}` : evt.dateLabel)
          );
          const p = document.createElement('p');
          p.className = 'hub-program-status-reason';
          p.textContent = evt.summary;
          li.append(top, p);
          ul.appendChild(li);
        }
        actCard.appendChild(ul);
      }

      wrap.appendChild(actCard);
      contentHost.appendChild(wrap);
      return;
    }

    if (state.contribSubTab === 'portfolio') {
      const prefs = portfolioLoad.preferences;
      const learningState = activeLearningStore.load();
      const extraMilestones = buildLearningMilestones({
        exploredRepos: learningState.exploredRepos || [],
        records: allRecords,
        activity: allActivity,
        pathwayIssues: pathwayAll,
      });
      const portfolio = buildContributionPortfolio({
        records: allRecords,
        activity: allActivity,
        pathwayIssues: pathwayAll,
        preferences: prefs,
        extraMilestones,
        learningGoals: learningState.goals || [],
        nowFn,
      });
      const jsonText = serializePortfolioExportJson(portfolio);

      // Portfolio customization & Export actions (hidden in print media)
      const controlsCard = document.createElement('section');
      controlsCard.className = 'hub-program-overview-card hub-contrib-print-hide';
      controlsCard.setAttribute('aria-label', 'Portfolio customization and export controls');

      const cTop = document.createElement('div');
      cTop.className = 'hub-program-top-row';
      const cTitle = document.createElement('h2');
      cTitle.className = 'hub-program-title';
      cTitle.textContent = 'Contribution Portfolio & Export';

      const exportActions = document.createElement('div');
      exportActions.className = 'hub-card-actions';

      const downloadBtn = document.createElement('button');
      downloadBtn.type = 'button';
      downloadBtn.id = 'btn-portfolio-download-json';
      downloadBtn.className = 'btn btn-primary btn-sm';
      downloadBtn.textContent = 'Download JSON';
      downloadBtn.addEventListener(
        'click',
        () => {
          try {
            const blob = new Blob([jsonText], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'repology-contribution-portfolio.json';
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            contribPortfolioCopyFeedback = 'Downloaded portfolio JSON file.';
          } catch {
            contribPortfolioCopyFeedback = 'JSON export ready below.';
          }
          renderContributionsTab();
        },
        { signal }
      );

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.id = 'btn-portfolio-copy-json';
      copyBtn.className = 'btn btn-secondary btn-sm';
      copyBtn.textContent = 'Copy JSON';
      copyBtn.addEventListener(
        'click',
        async () => {
          try {
            if (navigator.clipboard?.writeText) {
              await navigator.clipboard.writeText(jsonText);
              contribPortfolioCopyFeedback = 'Copied portfolio JSON to clipboard.';
            } else {
              contribPortfolioCopyFeedback = 'Clipboard unavailable — copy from the JSON preview below.';
            }
          } catch {
            contribPortfolioCopyFeedback = 'Clipboard blocked — copy from the JSON preview below.';
          }
          renderContributionsTab();
        },
        { signal }
      );

      const printBtn = document.createElement('button');
      printBtn.type = 'button';
      printBtn.id = 'btn-portfolio-print';
      printBtn.className = 'btn btn-secondary btn-sm';
      printBtn.textContent = 'Print Portfolio';
      printBtn.addEventListener(
        'click',
        () => {
          if (typeof window !== 'undefined' && typeof window.print === 'function') {
            window.print();
          }
        },
        { signal }
      );

      exportActions.append(downloadBtn, copyBtn, printBtn);
      cTop.append(cTitle, exportActions);

      const prefForm = document.createElement('form');
      prefForm.className = 'hub-filter-controls hub-contrib-portfolio-prefs';
      const titleField = document.createElement('label');
      titleField.className = 'hub-field';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'hub-field-label';
      titleSpan.textContent = 'Portfolio heading';
      const titleInput = document.createElement('input');
      titleInput.type = 'text';
      titleInput.id = 'portfolio-title-input';
      titleInput.className = 'hub-input';
      titleInput.value = prefs.displayTitle;
      titleField.append(titleSpan, titleInput);

      const noteField = document.createElement('label');
      noteField.className = 'hub-field';
      const noteSpan = document.createElement('span');
      noteSpan.className = 'hub-field-label';
      noteSpan.textContent = 'Short reflection note (optional)';
      const noteInput = document.createElement('input');
      noteInput.type = 'text';
      noteInput.id = 'portfolio-note-input';
      noteInput.className = 'hub-input';
      noteInput.placeholder = 'What you focused on or learned';
      noteInput.value = prefs.summaryNote;
      noteField.append(noteSpan, noteInput);

      const savePrefBtn = document.createElement('button');
      savePrefBtn.type = 'submit';
      savePrefBtn.id = 'btn-portfolio-save-prefs';
      savePrefBtn.className = 'btn btn-secondary btn-sm';
      savePrefBtn.textContent = 'Save Portfolio Heading';
      prefForm.append(titleField, noteField, savePrefBtn);
      prefForm.addEventListener(
        'submit',
        (e) => {
          e.preventDefault();
          const saved = activePortfolioStore.savePreferences({
            ...prefs,
            displayTitle: titleInput.value,
            summaryNote: noteInput.value,
          });
          contribPortfolioCopyFeedback = saved.ok ? 'Saved portfolio customization.' : saved.error;
          renderContributionsTab();
        },
        { signal }
      );

      controlsCard.append(cTop, prefForm);
      if (contribPortfolioCopyFeedback) {
        const msgP = document.createElement('p');
        msgP.className = 'hub-program-status-reason';
        msgP.setAttribute('role', 'status');
        msgP.textContent = contribPortfolioCopyFeedback;
        controlsCard.appendChild(msgP);
      }
      wrap.appendChild(controlsCard);

      // Printable / Previewable Portfolio Document
      const doc = document.createElement('section');
      doc.id = 'contrib-portfolio-preview';
      doc.className = 'hub-program-overview-card hub-portfolio-print-root';
      doc.setAttribute('aria-label', 'Contribution Portfolio Preview');

      const pHead = document.createElement('h3');
      pHead.className = 'hub-program-title';
      pHead.textContent = portfolio.displayTitle;
      doc.appendChild(pHead);

      if (portfolio.summaryNote) {
        const pNote = document.createElement('p');
        pNote.className = 'hub-program-summary';
        pNote.textContent = portfolio.summaryNote;
        doc.appendChild(pNote);
      }

      const pDisclaimer = document.createElement('p');
      pDisclaimer.className = 'hub-program-status-reason';
      pDisclaimer.textContent = portfolio.programNotice;
      doc.appendChild(pDisclaimer);

      if (allRecords.length === 0) {
        renderHubEmptyState(doc, {
          kind: 'empty',
          badgeLabel: 'Empty portfolio',
          title: 'No contributions added to portfolio yet',
          description: 'Save or log contributions in Overview & Records to populate verified achievements, user-recorded submissions, skills practiced, and milestones.',
          primaryAction: {
            label: 'Add First Contribution',
            variant: 'primary',
            onClick: () => {
              state.contribSubTab = 'records';
              contribShowForm = true;
              contribEditingId = '';
              contribFormDraft = null;
              syncUrl();
              renderContributionsTab();
            },
          },
          signal,
        });
      } else {
        const sumDl = document.createElement('dl');
        sumDl.className = 'hub-beginner-facts';
        const addSum = (label, val) => {
          const row = document.createElement('div');
          row.className = 'hub-beginner-fact';
          const dt = document.createElement('dt');
          dt.textContent = label;
          const dd = document.createElement('dd');
          dd.textContent = val;
          row.append(dt, dd);
          sumDl.appendChild(row);
        };
        addSum('Verified Merged PRs (GitHub)', String(portfolio.summary.verifiedMergedPullRequests));
        addSum('GitHub-Verified PRs Total', String(portfolio.summary.githubVerifiedPullRequests));
        addSum('User-Recorded PRs Total', String(portfolio.summary.userRecordedPullRequests));
        addSum('Completed Prep Pathways', String(portfolio.summary.completedPreparationPathways));
        addSum(
          'Organizations Explored',
          portfolio.organizationsExplored.length > 0
            ? portfolio.organizationsExplored.map((o) => `${o.orgName}${o.programLabel ? ` (${o.programLabel})` : ''}`).join(', ')
            : 'None'
        );
        addSum('Repositories Worked On', portfolio.repositoriesWorkedOn.join(', ') || 'None');
        addSum('Skills Practiced', portfolio.skillsPracticed.join(', ') || 'None listed');
        addSum('Technologies Used', portfolio.technologiesUsed.join(', ') || 'None listed');
        doc.appendChild(sumDl);

        const renderPortfolioSection = (secTitle, secDataset, list, emptyMsg) => {
          const h = document.createElement('h4');
          h.className = 'hub-program-col-title';
          h.textContent = `${secTitle} (${list.length})`;
          doc.appendChild(h);
          if (list.length === 0) {
            const emptyP = document.createElement('p');
            emptyP.className = 'hub-program-status-reason';
            emptyP.textContent = emptyMsg;
            doc.appendChild(emptyP);
            return;
          }
          const ul = document.createElement('ul');
          ul.className = 'hub-profile-checklist';
          ul.dataset[secDataset] = 'true';
          for (const item of list) {
            const li = document.createElement('li');
            li.className = 'hub-profile-check-item';
            const row = document.createElement('div');
            row.className = 'hub-profile-check-head';
            const st = document.createElement('strong');
            st.textContent = `${item.repoFullName}${item.prNumber ? ` PR #${item.prNumber}` : item.issueNumber ? ` #${item.issueNumber}` : ''} — ${item.issueTitle}`;
            row.append(
              st,
              makeBadge(item.evidenceCategory, evidenceCategoryTone(item.evidenceCategory)),
              makeBadge(item.verifiedOutcome || item.userStatus, item.verifiedOutcome ? prVerificationTone(item.verifiedOutcome) : contributionStatusTone(item.userStatus))
            );
            if (item.programLabel) row.appendChild(makeBadge(item.programLabel, 'info'));
            const descP = document.createElement('p');
            descP.className = 'hub-program-status-reason';
            descP.textContent = [
              item.description,
              item.verificationNote,
              item.mergedAt ? `Merged: ${item.mergedAt.slice(0, 10)}` : '',
              `Prep pathway: ${item.pathwayProgress}`,
            ]
              .filter(Boolean)
              .join(' · ');
            li.append(row, descP);
            ul.appendChild(li);
          }
          doc.appendChild(ul);
        };

        renderPortfolioSection(
          'Verified Achievements (GitHub Verified)',
          'portfolioVerified',
          portfolio.verifiedAchievements,
          'No GitHub-verified pull requests yet.'
        );
        renderPortfolioSection(
          'User-Recorded Submissions & Outcomes',
          'portfolioUserRecorded',
          portfolio.userRecordedAchievements,
          'No unverified or user-recorded submissions.'
        );
        renderPortfolioSection(
          'In-Progress & Preparation Work',
          'portfolioInProgress',
          portfolio.inProgressWork,
          'No active saved/in-progress items.'
        );
      }

      if (portfolio.learningMilestones.length > 0) {
        const mH = document.createElement('h4');
        mH.className = 'hub-program-col-title';
        mH.textContent = `Learning Milestones (${portfolio.learningMilestones.length})`;
        const mUl = document.createElement('ul');
        mUl.className = 'hub-program-list';
        mUl.dataset.portfolioMilestones = 'true';
        for (const ms of portfolio.learningMilestones) {
          const li = document.createElement('li');
          li.textContent = `[${ms.evidenceCategory}] ${ms.summary}${ms.timestamp ? ` (${ms.timestamp.slice(0, 10)} — ${ms.dateLabel})` : ''}`;
          mUl.appendChild(li);
        }
        doc.append(mH, mUl);
      }

      if (Array.isArray(portfolio.learningGoals) && portfolio.learningGoals.length > 0) {
        const gH = document.createElement('h4');
        gH.className = 'hub-program-col-title';
        gH.textContent = `Personal Learning Goals (${portfolio.learningGoals.length})`;
        const gUl = document.createElement('ul');
        gUl.className = 'hub-profile-checklist';
        gUl.dataset.portfolioLearningGoals = 'true';
        for (const g of portfolio.learningGoals) {
          const li = document.createElement('li');
          li.className = 'hub-profile-check-item';
          const row = document.createElement('div');
          row.className = 'hub-profile-check-head';
          const st = document.createElement('strong');
          st.textContent = `${g.skill} — ${g.description}`;
          row.append(
            st,
            makeBadge(g.status, learningGoalTone(g.status)),
            makeBadge(g.evidenceCategory, evidenceCategoryTone(g.evidenceCategory))
          );
          const noteP = document.createElement('p');
          noteP.className = 'hub-program-status-reason';
          noteP.textContent = [
            g.targetDate ? `Target: ${g.targetDate}` : '',
            g.relatedRef ? `Ref: ${g.relatedRef}` : '',
            g.evidenceNote,
          ]
            .filter(Boolean)
            .join(' · ');
          li.append(row, noteP);
          gUl.appendChild(li);
        }
        doc.append(gH, gUl);
      }

      const jsonDetails = document.createElement('details');
      jsonDetails.className = 'hub-meta-details hub-contrib-print-hide';
      const jsonSum = document.createElement('summary');
      jsonSum.className = 'hub-meta-details-summary';
      jsonSum.textContent = 'View exportable Portfolio JSON';
      const jsonPre = document.createElement('pre');
      jsonPre.className = 'hub-pathway-cmd';
      jsonPre.dataset.portfolioJson = 'true';
      jsonPre.textContent = jsonText;
      jsonDetails.append(jsonSum, jsonPre);
      doc.appendChild(jsonDetails);

      wrap.appendChild(doc);
      contentHost.appendChild(wrap);
      return;
    }

    // Sub-tab 1: Overview, Add/Edit Form, Filter Bar, & Contribution Records
    const ovCard = document.createElement('section');
    ovCard.className = 'hub-program-overview-card';
    ovCard.setAttribute('aria-label', 'Contribution Overview');

    const ovHead = document.createElement('div');
    ovHead.className = 'hub-program-top-row';
    const ovTitle = document.createElement('h2');
    ovTitle.className = 'hub-program-title';
    ovTitle.textContent = 'Personal Contribution Overview';
    const ovBtns = document.createElement('div');
    ovBtns.className = 'hub-card-actions';

    const newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.id = 'btn-contrib-new';
    newBtn.className = 'btn btn-primary btn-sm';
    newBtn.textContent = contribShowForm && !contribEditingId ? 'Close Form' : '+ Add Contribution Record';
    newBtn.addEventListener(
      'click',
      () => {
        if (contribShowForm && !contribEditingId) {
          contribShowForm = false;
        } else {
          contribEditingId = '';
          contribFormDraft = null;
          contribShowForm = true;
        }
        renderContributionsTab();
      },
      { signal }
    );
    ovBtns.appendChild(newBtn);

    if (activeRecordsStore.hasBackup()) {
      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.id = 'btn-contrib-restore';
      restoreBtn.className = 'btn btn-secondary btn-sm';
      restoreBtn.textContent = 'Restore Deleted Record';
      restoreBtn.addEventListener(
        'click',
        () => {
          const restored = activeRecordsStore.restoreLastDeleted();
          contribFeedback = restored.ok
            ? `Restored contribution record for ${restored.record.repoFullName}.`
            : restored.error || 'Could not restore record.';
          contribFeedbackIsError = !restored.ok;
          renderTabBar();
          renderContributionsTab();
        },
        { signal }
      );
      ovBtns.appendChild(restoreBtn);
    }
    ovHead.append(ovTitle, ovBtns);

    const ovDl = document.createElement('dl');
    ovDl.className = 'hub-beginner-facts hub-contrib-overview-grid';
    ovDl.dataset.contributionOverview = 'true';
    const ovPairs = [
      ['Saved issues', String(overview.savedIssues), 'contribSaved'],
      ['In-progress issues', String(overview.inProgressIssues), 'contribInProgress'],
      ['Completed prep pathways', String(overview.completedPreparationPathways), 'contribPathways'],
      ['User-recorded PRs', String(overview.userRecordedPullRequests), 'contribUserPrs'],
      ['GitHub-verified PRs', String(overview.githubVerifiedPullRequests), 'contribVerifiedPrs'],
      ['Open PRs (Verified)', String(overview.openPullRequests), 'contribOpenPrs'],
      ['Merged PRs (Verified)', String(overview.mergedPullRequests), 'contribMergedPrs'],
      ['Closed without merge', String(overview.closedWithoutMerge), 'contribClosedPrs'],
      ['Verification unavailable', String(overview.verificationUnavailable), 'contribUnavailPrs'],
    ];
    for (const [lbl, val, key] of ovPairs) {
      const box = document.createElement('div');
      box.className = 'hub-beginner-fact';
      const dt = document.createElement('dt');
      dt.textContent = lbl;
      const dd = document.createElement('dd');
      dd.dataset[key] = 'true';
      dd.textContent = val;
      box.append(dt, dd);
      ovDl.appendChild(box);
    }
    ovCard.append(ovHead, ovDl);
    wrap.appendChild(ovCard);

    // Add / Edit Contribution Form
    if (contribShowForm) {
      const editRec = contribEditingId ? activeRecordsStore.getById(contribEditingId) : null;
      const d = contribFormDraft || editRec || {
        orgName: '',
        repoFullName: '',
        issueTitle: '',
        issueUrl: '',
        issueNumber: '',
        userStatus: 'Saved',
        prUrl: '',
        prNumber: '',
        description: '',
        notes: '',
        skillsUsed: [],
        technologies: [],
        startDate: '',
        submissionDate: '',
        completionDate: '',
        allowDuplicate: false,
        duplicateJustification: '',
      };

      const form = document.createElement('form');
      form.id = 'contrib-record-form';
      form.className = 'hub-program-overview-card hub-contrib-form';
      form.setAttribute('aria-label', editRec ? 'Edit Contribution Record' : 'Add Contribution Record');

      const fHead = document.createElement('h3');
      fHead.className = 'hub-card-title';
      fHead.textContent = editRec ? `Edit Record: ${editRec.repoFullName}` : 'Add Contribution Record';
      form.appendChild(fHead);

      const fErr = document.createElement('div');
      fErr.id = 'contrib-form-error';
      fErr.className = 'hub-beginner-notice';
      fErr.setAttribute('role', 'alert');
      fErr.hidden = true;
      form.appendChild(fErr);

      const grid = document.createElement('div');
      grid.className = 'hub-filter-controls';

      const makeInputField = (id, labelTxt, val = '', placeholder = '', type = 'text') => {
        const label = document.createElement('label');
        label.className = 'hub-field';
        label.setAttribute('for', id);
        const span = document.createElement('span');
        span.className = 'hub-field-label';
        span.textContent = labelTxt;
        const input = document.createElement('input');
        input.type = type;
        input.id = id;
        input.className = 'hub-input';
        input.value = val ?? '';
        if (placeholder) input.placeholder = placeholder;
        label.append(span, input);
        grid.appendChild(label);
        return input;
      };

      const orgIn = makeInputField('contrib-field-org', 'Organization name', d.orgName, 'e.g. Python Software Foundation');
      const repoIn = makeInputField('contrib-field-repo', 'Repository (owner/repo)', d.repoFullName, 'e.g. pyorg/starter');
      const titleIn = makeInputField('contrib-field-title', 'Issue or contribution title', d.issueTitle, 'e.g. Add unit test for loader');
      const issueUrlIn = makeInputField('contrib-field-issue-url', 'GitHub Issue URL (optional)', d.issueUrl, 'https://github.com/owner/repo/issues/123');
      const issueNumIn = makeInputField('contrib-field-issue-num', 'Issue # (optional)', d.issueNumber ? String(d.issueNumber) : '', '123');
      const statusSel = makeSelect(
        'contrib-field-status',
        'Progress status',
        CONTRIBUTION_STATUSES.map((s) => ({ value: s, label: s })),
        d.userStatus || 'Saved',
        grid
      );
      const prUrlIn = makeInputField('contrib-field-pr-url', 'Pull Request URL (optional)', d.prUrl, 'https://github.com/owner/repo/pull/456');
      const prNumIn = makeInputField('contrib-field-pr-num', 'PR # (optional)', d.prNumber ? String(d.prNumber) : '', '456');
      const skillsIn = makeInputField(
        'contrib-field-skills',
        'Skills used (comma-separated)',
        Array.isArray(d.skillsUsed) ? d.skillsUsed.join(', ') : '',
        'Python, Testing'
      );
      const techIn = makeInputField(
        'contrib-field-tech',
        'Technologies involved',
        Array.isArray(d.technologies) ? d.technologies.join(', ') : '',
        'pytest, GitHub Actions'
      );
      const startIn = makeInputField('contrib-field-start', 'Start date (optional)', d.startDate, 'YYYY-MM-DD', 'date');
      const submitDateIn = makeInputField('contrib-field-submitted', 'Submission date (optional)', d.submissionDate, 'YYYY-MM-DD', 'date');
      const completeIn = makeInputField('contrib-field-completed', 'Completion date (optional)', d.completionDate, 'YYYY-MM-DD', 'date');
      const descIn = makeInputField('contrib-field-desc', 'Contribution description', d.description, 'What you plan or implemented');
      const notesIn = makeInputField('contrib-field-notes', 'Student notes', d.notes, 'Personal takeaways, maintainer feedback, blockers');

      const dupWrap = document.createElement('label');
      dupWrap.className = 'hub-checkbox-label';
      const dupCb = document.createElement('input');
      dupCb.type = 'checkbox';
      dupCb.id = 'contrib-field-allow-dup';
      dupCb.checked = Boolean(d.allowDuplicate || d.duplicateJustification);
      const dupSpan = document.createElement('span');
      dupSpan.textContent = 'Allow separate attempt record if this issue is already tracked';
      dupWrap.append(dupCb, dupSpan);
      const dupReasonIn = makeInputField(
        'contrib-field-dup-reason',
        'Duplicate reason (only if allowing separate attempt)',
        d.duplicateJustification,
        'Second attempt after maintainer redesign'
      );

      const fBtns = document.createElement('div');
      fBtns.className = 'hub-card-actions';
      const saveBtn = document.createElement('button');
      saveBtn.type = 'submit';
      saveBtn.id = 'btn-contrib-save';
      saveBtn.className = 'btn btn-primary btn-sm';
      saveBtn.textContent = editRec ? 'Save Changes' : 'Save Contribution Record';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.id = 'btn-contrib-cancel';
      cancelBtn.className = 'btn btn-secondary btn-sm';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener(
        'click',
        () => {
          contribShowForm = false;
          contribEditingId = '';
          contribFormDraft = null;
          renderContributionsTab();
        },
        { signal }
      );
      fBtns.append(saveBtn, cancelBtn);

      form.append(grid, dupWrap, fBtns);
      form.addEventListener(
        'submit',
        (e) => {
          e.preventDefault();
          const payload = {
            orgName: orgIn.value,
            repoFullName: repoIn.value,
            issueTitle: titleIn.value,
            issueUrl: issueUrlIn.value,
            issueNumber: issueNumIn.value,
            userStatus: statusSel.value,
            prUrl: prUrlIn.value,
            prNumber: prNumIn.value,
            description: descIn.value,
            notes: notesIn.value,
            skillsUsed: skillsIn.value,
            technologies: techIn.value,
            startDate: startIn.value,
            submissionDate: submitDateIn.value,
            completionDate: completeIn.value,
            allowDuplicate: dupCb.checked,
            duplicateJustification: dupReasonIn.value,
          };
          const out = editRec
            ? activeRecordsStore.updateRecord(editRec.id, payload)
            : activeRecordsStore.createRecord(payload, {
                allowDuplicate: dupCb.checked,
                duplicateJustification: dupReasonIn.value,
              });
          if (!out.ok) {
            fErr.replaceChildren(makeBadge('Invalid input', 'warning'), document.createTextNode(out.error || 'Fix highlighted fields.'));
            fErr.hidden = false;
            contribFormDraft = payload;
            return;
          }

          const nowIso = new Date(nowFn()).toISOString();
          if (editRec) {
            if (editRec.userStatus !== out.record.userStatus) {
              const evt = mapStatusChangeToActivityEvent(editRec.userStatus, out.record.userStatus, out.record, nowIso);
              if (evt) activeActivityStore.appendEvent(evt);
            }
            if ((out.record.prUrl || out.record.prNumber) && editRec.prUrl !== out.record.prUrl) {
              activeActivityStore.appendEvent({
                recordId: out.record.id,
                repoFullName: out.record.repoFullName,
                issueNumber: out.record.issueNumber,
                type: 'Pull request recorded',
                summary: `Recorded PR ${out.record.prNumber ? `#${out.record.prNumber}` : out.record.prUrl} (User Recorded).`,
                evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
                timestamp: out.record.submissionDate || nowIso,
                timestampSource: out.record.submissionDate ? 'user-entered-date' : 'system-recorded',
              });
            }
          } else {
            activeActivityStore.appendEvent({
              recordId: out.record.id,
              repoFullName: out.record.repoFullName,
              issueNumber: out.record.issueNumber,
              type: out.record.prUrl || out.record.prNumber ? 'Pull request recorded' : 'Issue saved',
              summary: `Added contribution record for ${out.record.repoFullName} (${out.record.userStatus}).`,
              evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
              timestamp: nowIso,
              timestampSource: 'system-recorded',
            });
          }

          contribShowForm = false;
          contribEditingId = '';
          contribFormDraft = null;
          contribFeedback = editRec ? 'Updated contribution record.' : 'Created contribution record.';
          contribFeedbackIsError = false;
          renderTabBar();
          renderContributionsTab();
        },
        { signal }
      );
      wrap.appendChild(form);
    }

    // Filter Strip
    const filterBar = document.createElement('div');
    filterBar.className = 'hub-programs-filter-strip';
    const filterGrid = document.createElement('div');
    filterGrid.className = 'hub-filter-controls';

    const qField = document.createElement('label');
    qField.className = 'hub-field';
    const qSpan = document.createElement('span');
    qSpan.className = 'hub-field-label';
    qSpan.textContent = 'Search contributions';
    const qInput = document.createElement('input');
    qInput.type = 'search';
    qInput.id = 'contrib-filter-q';
    qInput.className = 'hub-input';
    qInput.placeholder = 'Org, repo, title, notes...';
    qInput.value = state.contribSearch;
    qField.append(qSpan, qInput);
    filterGrid.appendChild(qField);

    const uniqueOrgs = [...new Set(allRecords.map((r) => r.orgName).filter(Boolean))].sort();
    const uniqueRepos = [...new Set(allRecords.map((r) => r.repoFullName).filter(Boolean))].sort();

    const orgSel = makeSelect(
      'contrib-filter-org',
      'Organization',
      [{ value: 'all', label: 'All organizations' }, ...uniqueOrgs.map((o) => ({ value: o, label: o }))],
      uniqueOrgs.includes(state.contribOrgFilter) ? state.contribOrgFilter : 'all',
      filterGrid
    );
    const repoSel = makeSelect(
      'contrib-filter-repo',
      'Repository',
      [{ value: 'all', label: 'All repositories' }, ...uniqueRepos.map((r) => ({ value: r, label: r }))],
      uniqueRepos.includes(state.contribRepoFilter) ? state.contribRepoFilter : 'all',
      filterGrid
    );
    const statusFilterSel = makeSelect(
      'contrib-filter-status',
      'Lifecycle status',
      [{ value: 'all', label: 'All statuses' }, ...CONTRIBUTION_STATUSES.map((s) => ({ value: s, label: s }))],
      state.contribStatusFilter,
      filterGrid
    );
    const verFilterSel = makeSelect(
      'contrib-filter-verification',
      'PR verification',
      [
        { value: 'all', label: 'All verification states' },
        { value: PR_VERIFICATION_STATUS.VERIFIED_MERGED, label: PR_VERIFICATION_STATUS.VERIFIED_MERGED },
        { value: PR_VERIFICATION_STATUS.VERIFIED_OPEN, label: PR_VERIFICATION_STATUS.VERIFIED_OPEN },
        { value: PR_VERIFICATION_STATUS.VERIFIED_CLOSED, label: PR_VERIFICATION_STATUS.VERIFIED_CLOSED },
        { value: PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE, label: PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE },
        { value: PR_VERIFICATION_STATUS.INVALID_REFERENCE, label: PR_VERIFICATION_STATUS.INVALID_REFERENCE },
        { value: PR_VERIFICATION_STATUS.NOT_CHECKED, label: PR_VERIFICATION_STATUS.NOT_CHECKED },
      ],
      state.contribVerificationFilter,
      filterGrid
    );

    filterBar.appendChild(filterGrid);
    wrap.appendChild(filterBar);

    const listHost = document.createElement('div');
    listHost.id = 'contrib-records-list-host';
    wrap.appendChild(listHost);

    const paintFilteredRecords = () => {
      listHost.replaceChildren();
      const qLower = state.contribSearch.trim().toLowerCase();
      const filtered = allRecords.filter((rec) => {
        if (state.contribOrgFilter !== 'all' && rec.orgName !== state.contribOrgFilter) return false;
        if (state.contribRepoFilter !== 'all' && rec.repoFullName !== state.contribRepoFilter) return false;
        if (state.contribStatusFilter !== 'all' && rec.userStatus !== state.contribStatusFilter) return false;
        if (state.contribVerificationFilter !== 'all' && (rec.verification?.classification || PR_VERIFICATION_STATUS.NOT_CHECKED) !== state.contribVerificationFilter) {
          return false;
        }
        if (qLower) {
          const hay = [
            rec.orgName,
            rec.repoFullName,
            rec.issueTitle,
            rec.description,
            rec.notes,
            ...(rec.skillsUsed || []),
            ...(rec.technologies || []),
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(qLower)) return false;
        }
        return true;
      });

      if (filtered.length === 0) {
        renderHubEmptyState(listHost, {
          kind: 'empty',
          badgeLabel: allRecords.length === 0 ? 'Get started' : 'No matching records',
          title:
            allRecords.length === 0
              ? 'No contribution records yet'
              : 'No contribution records match your filters',
          description:
            allRecords.length === 0
              ? 'Add an issue from Beginner Issues, click Track in My Contributions from a Pathway, or create a manual record above.'
              : 'Reset the search query or filters above to view all saved contribution records.',
          primaryAction:
            allRecords.length === 0
              ? {
                  label: 'Browse Beginner Issues',
                  variant: 'primary',
                  onClick: () => {
                    state.tab = 'issues';
                    syncUrl();
                    renderActiveTab();
                  },
                }
              : {
                  label: 'Reset Filters',
                  variant: 'primary',
                  onClick: () => {
                    state.contribSearch = '';
                    state.contribOrgFilter = 'all';
                    state.contribRepoFilter = 'all';
                    state.contribStatusFilter = 'all';
                    state.contribVerificationFilter = 'all';
                    renderContributionsTab();
                  },
                },
          signal,
        });
        return;
      }

      const ul = document.createElement('ul');
      ul.className = 'hub-card-list';
      ul.setAttribute('aria-label', 'Tracked contribution records');

      for (const rec of filtered) {
        const li = document.createElement('li');
        li.className = 'hub-card-list-item';
        const card = document.createElement('article');
        card.className = 'hub-card hub-beginner-card';
        card.dataset.contributionId = rec.id;

        const ver = rec.verification || {};
        const verClass = ver.classification || PR_VERIFICATION_STATUS.NOT_CHECKED;
        const pProg = rec.pathwayIssueId ? pathwayAll[String(rec.pathwayIssueId).toLowerCase()] : null;
        const prepDoneCount = Array.isArray(pProg?.completedSteps) ? pProg.completedSteps.length : 0;

        const badges = document.createElement('div');
        badges.className = 'hub-card-actions';
        badges.append(
          makeBadge(`Status: ${rec.userStatus} (User Recorded)`, contributionStatusTone(rec.userStatus)),
          makeBadge(
            verClass === PR_VERIFICATION_STATUS.NOT_CHECKED ? 'PR Verification: Not Checked' : `${ver.evidenceCategory}: ${verClass}`,
            prVerificationTone(verClass)
          )
        );
        if (rec.programLabel) badges.appendChild(makeBadge(rec.programLabel, 'info'));
        if (rec.pathwayIssueId) badges.appendChild(makeBadge(`Pathway: ${prepDoneCount}/10 steps`));

        const h3 = document.createElement('h3');
        h3.className = 'hub-card-title';
        h3.textContent = `${rec.repoFullName}${rec.issueNumber ? `#${rec.issueNumber}` : ''} — ${rec.issueTitle}`;

        // Detect conflict between manual status and verified GitHub PR facts without letting manual status win
        const hasStatusConflict =
          (verClass === PR_VERIFICATION_STATUS.VERIFIED_CLOSED && rec.userStatus === 'Merged') ||
          (verClass === PR_VERIFICATION_STATUS.VERIFIED_OPEN && (rec.userStatus === 'Merged' || rec.userStatus === 'Closed Without Merge'));

        const dl = document.createElement('dl');
        dl.className = 'hub-beginner-facts';
        const addFact = (dtLabel, ddVal) => {
          const row = document.createElement('div');
          row.className = 'hub-beginner-fact';
          const dt = document.createElement('dt');
          dt.textContent = dtLabel;
          const dd = document.createElement('dd');
          dd.textContent = ddVal;
          row.append(dt, dd);
          dl.appendChild(row);
        };
        addFact('Organization', rec.orgName || rec.owner);
        if (rec.description) addFact('Description', rec.description);
        if (rec.notes) addFact('Student notes', rec.notes);
        if (rec.prUrl || rec.prNumber) {
          addFact(
            'Pull Request (User Recorded)',
            `${rec.prNumber ? `PR #${rec.prNumber}` : ''} ${rec.prUrl || ''}`.trim()
          );
        }
        if (ver.checkedAt) {
          addFact(
            'GitHub verification details',
            `${verClass} · Checked ${ver.checkedAt.slice(0, 10)}${ver.mergedAt ? ` · Merged ${ver.mergedAt.slice(0, 10)}` : ''}${ver.errorMessage ? ` · ${ver.errorMessage}` : ''}`
          );
        }
        if (rec.skillMatchSnapshot) {
          addFact(
            'Saved skill match snapshot',
            `${rec.skillMatchSnapshot.classification} (captured ${rec.skillMatchSnapshot.capturedAt ? rec.skillMatchSnapshot.capturedAt.slice(0, 10) : 'at save'} — does not assert current proficiency)`
          );
        }

        card.append(badges, h3, dl);

        if (hasStatusConflict) {
          const conflictP = document.createElement('p');
          conflictP.className = 'hub-program-status-reason';
          conflictP.dataset.verificationConflict = 'true';
          conflictP.setAttribute('role', 'status');
          conflictP.textContent = `Verification mismatch: GitHub shows "${verClass}". Manual status "${rec.userStatus}" is kept separate and never overrides verified GitHub data.`;
          card.appendChild(conflictP);
        }

        // Inline Quick Status Update + Actions
        const actions = document.createElement('div');
        actions.className = 'hub-card-actions';

        const quickStatusSel = document.createElement('select');
        quickStatusSel.className = 'hub-select';
        quickStatusSel.setAttribute('aria-label', `Update lifecycle status for ${rec.issueTitle}`);
        quickStatusSel.dataset.contribStatusSelect = rec.id;
        for (const st of CONTRIBUTION_STATUSES) {
          const o = document.createElement('option');
          o.value = st;
          o.textContent = st;
          quickStatusSel.appendChild(o);
        }
        quickStatusSel.value = rec.userStatus;
        quickStatusSel.addEventListener(
          'change',
          () => {
            const nextStatus = quickStatusSel.value;
            const prevStatus = rec.userStatus;
            const res = activeRecordsStore.updateRecord(rec.id, { userStatus: nextStatus });
            if (!res.ok) {
              contribFeedback = res.error || 'Could not update status.';
              contribFeedbackIsError = true;
            } else {
              const evt = mapStatusChangeToActivityEvent(prevStatus, nextStatus, res.record, new Date(nowFn()).toISOString());
              if (evt) activeActivityStore.appendEvent(evt);
              contribFeedback = `Updated status to "${nextStatus}" (User Recorded).`;
              contribFeedbackIsError = false;
            }
            renderContributionsTab();
          },
          { signal }
        );
        actions.appendChild(quickStatusSel);

        if (rec.pathwayIssueId) {
          const resumeBtn = document.createElement('button');
          resumeBtn.type = 'button';
          resumeBtn.className = 'btn btn-secondary btn-sm';
          resumeBtn.dataset.contribResumePathway = rec.id;
          resumeBtn.textContent = 'Resume Pathway';
          resumeBtn.addEventListener(
            'click',
            () => {
              state.selectedIssueId = rec.pathwayIssueId;
              pathwayReturnTab = 'contributions';
              syncUrl();
              renderActiveTab();
            },
            { signal }
          );
          actions.appendChild(resumeBtn);
        }

        if (rec.prUrl || rec.prNumber) {
          const verBtn = document.createElement('button');
          verBtn.type = 'button';
          verBtn.className = 'btn btn-primary btn-sm';
          verBtn.dataset.contribVerifyPr = rec.id;
          const isBusy = contribVerifyLoadingId === rec.id;
          verBtn.disabled = isBusy;
          verBtn.textContent = isBusy
            ? 'Verifying PR...'
            : ver.checkedAt
              ? 'Re-verify PR'
              : 'Verify PR on GitHub';
          verBtn.addEventListener(
            'click',
            () => runContributionPrVerification(rec, { bypassCache: Boolean(ver.checkedAt) }),
            { signal }
          );
          actions.appendChild(verBtn);
        }

        if (rec.issueUrl) {
          const issueA = makeExternalLink(rec.issueUrl, 'Issue ↗', 'btn btn-secondary btn-sm');
          if (issueA) actions.appendChild(issueA);
        }
        if (rec.prUrl) {
          const prA = makeExternalLink(rec.prUrl, 'PR ↗', 'btn btn-secondary btn-sm');
          if (prA) actions.appendChild(prA);
        }

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn btn-secondary btn-sm';
        editBtn.dataset.contribEditId = rec.id;
        editBtn.textContent = 'Edit';
        editBtn.addEventListener(
          'click',
          () => {
            contribEditingId = rec.id;
            contribFormDraft = null;
            contribShowForm = true;
            renderContributionsTab();
          },
          { signal }
        );
        actions.appendChild(editBtn);

        if (contribConfirmDeleteId === rec.id) {
          const confirmBtn = document.createElement('button');
          confirmBtn.type = 'button';
          confirmBtn.className = 'btn btn-secondary btn-sm';
          confirmBtn.dataset.contribConfirmDelete = rec.id;
          confirmBtn.textContent = 'Confirm Delete';
          confirmBtn.addEventListener(
            'click',
            () => {
              const del = activeRecordsStore.deleteRecord(rec.id);
              activeActivityStore.deleteForRecord(rec.id);
              contribConfirmDeleteId = '';
              contribFeedback = del.ok ? `Deleted record for ${rec.repoFullName}. Use Restore if needed.` : del.error;
              contribFeedbackIsError = !del.ok;
              renderTabBar();
              renderContributionsTab();
            },
            { signal }
          );
          const abortDelBtn = document.createElement('button');
          abortDelBtn.type = 'button';
          abortDelBtn.className = 'btn btn-secondary btn-sm';
          abortDelBtn.textContent = 'Cancel';
          abortDelBtn.addEventListener(
            'click',
            () => {
              contribConfirmDeleteId = '';
              renderContributionsTab();
            },
            { signal }
          );
          actions.append(confirmBtn, abortDelBtn);
        } else {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'btn btn-secondary btn-sm';
          delBtn.dataset.contribDeleteId = rec.id;
          delBtn.textContent = 'Delete';
          delBtn.addEventListener(
            'click',
            () => {
              contribConfirmDeleteId = rec.id;
              renderContributionsTab();
            },
            { signal }
          );
          actions.appendChild(delBtn);
        }

        card.appendChild(actions);
        li.appendChild(card);
        ul.appendChild(li);
      }

      listHost.appendChild(ul);
    };

    qInput.addEventListener('input', () => {
      state.contribSearch = qInput.value;
      paintFilteredRecords();
    }, { signal });
    orgSel.addEventListener('change', () => {
      state.contribOrgFilter = orgSel.value;
      paintFilteredRecords();
    }, { signal });
    repoSel.addEventListener('change', () => {
      state.contribRepoFilter = repoSel.value;
      paintFilteredRecords();
    }, { signal });
    statusFilterSel.addEventListener('change', () => {
      state.contribStatusFilter = statusFilterSel.value;
      paintFilteredRecords();
    }, { signal });
    verFilterSel.addEventListener('change', () => {
      state.contribVerificationFilter = verFilterSel.value;
      paintFilteredRecords();
    }, { signal });

    paintFilteredRecords();
    contentHost.appendChild(wrap);
  }

  function renderLearningTab() {
    contentHost.replaceChildren();
    const learningLoad = activeLearningStore.load();
    const recordsLoad = activeRecordsStore.load();
    const activityLoad = activeActivityStore.load();
    const pathwayAll = activePathwayStore.loadAll().issues || {};
    const allRecords = recordsLoad.records || [];
    const allActivity = activityLoad.events || [];
    const exploredRepos = learningLoad.exploredRepos || [];
    const allGoals = learningLoad.goals || [];
    const suggestionStates = learningLoad.suggestionStates || {};
    const repoAnalyses = [...inspectedAnalysisByRepo.values()];

    const evidenceModel = buildLearningEvidenceModel({
      skillProfile: studentSkillProfile,
      records: allRecords,
      pathwayIssues: pathwayAll,
      exploredRepos,
      repoAnalyses,
      goals: allGoals,
    });
    const milestones = buildLearningMilestones({
      exploredRepos,
      records: allRecords,
      activity: allActivity,
      pathwayIssues: pathwayAll,
    });
    const gaps = analyzeLearningGaps({
      skillProfile: studentSkillProfile,
      evidenceModel,
      records: allRecords,
      suggestionStates,
    });

    const wrap = document.createElement('section');
    wrap.className = 'hub-learning-view';
    wrap.setAttribute('aria-label', 'Open Source Learning and Growth Intelligence');

    // Mandatory Browser-Local + Evidence Principles Notice
    const notice = document.createElement('div');
    notice.className = 'hub-beginner-notice';
    notice.setAttribute('role', 'note');
    const noticeText = document.createElement('p');
    noticeText.textContent =
      'Browser-local learning insights (no AI, no XP, ranks, or arbitrary scores; no account sync). Declared skills, repository exposure, user-recorded practice, and GitHub-verified pull requests remain strictly separate.';
    const noticeActions = document.createElement('div');
    noticeActions.className = 'hub-card-actions';
    if (learningConfirmClear) {
      const confirmClr = document.createElement('button');
      confirmClr.type = 'button';
      confirmClr.id = 'btn-learning-clear-confirm';
      confirmClr.className = 'btn btn-primary btn-sm';
      confirmClr.textContent = 'Confirm Clear';
      confirmClr.addEventListener(
        'click',
        () => {
          const res = activeLearningStore.clearAll();
          recordedExploredTokenByRepo.clear();
          learningConfirmClear = false;
          learningFeedback = res.ok
            ? 'Cleared browser-local learning & growth data (backup saved; skill profile and contribution records preserved).'
            : res.error;
          learningFeedbackIsError = !res.ok;
          renderLearningTab();
          announce(learningFeedback);
        },
        { signal }
      );
      const cancelClr = document.createElement('button');
      cancelClr.type = 'button';
      cancelClr.className = 'btn btn-secondary btn-sm';
      cancelClr.textContent = 'Cancel';
      cancelClr.addEventListener(
        'click',
        () => {
          learningConfirmClear = false;
          renderLearningTab();
        },
        { signal }
      );
      noticeActions.append(confirmClr, cancelClr);
    } else {
      const clrBtn = document.createElement('button');
      clrBtn.type = 'button';
      clrBtn.id = 'btn-learning-clear';
      clrBtn.className = 'btn btn-secondary btn-sm';
      clrBtn.textContent = 'Clear Learning Data';
      clrBtn.addEventListener(
        'click',
        () => {
          learningConfirmClear = true;
          renderLearningTab();
        },
        { signal }
      );
      noticeActions.appendChild(clrBtn);
    }
    if (activeLearningStore.hasBackup()) {
      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.id = 'btn-learning-restore';
      restoreBtn.className = 'btn btn-secondary btn-sm';
      restoreBtn.textContent = 'Restore Backup';
      restoreBtn.addEventListener(
        'click',
        () => {
          const res = activeLearningStore.restoreBackup();
          learningFeedback = res.ok ? 'Restored learning & growth data from backup.' : res.error;
          learningFeedbackIsError = !res.ok;
          renderLearningTab();
          announce(learningFeedback);
        },
        { signal }
      );
      noticeActions.appendChild(restoreBtn);
    }
    notice.append(makeBadge('Browser-local insights', 'info'), noticeText, noticeActions);
    wrap.appendChild(notice);

    const storageWarn = learningLoad.warning || learningLoad.error || '';
    if (storageWarn) {
      const wBar = document.createElement('div');
      wBar.className = 'hub-beginner-notice';
      wBar.setAttribute('role', 'status');
      const wP = document.createElement('p');
      wP.textContent = storageWarn;
      wBar.append(
        makeBadge(learningLoad.ok === false ? 'Storage Unavailable' : 'Storage Notice', learningLoad.ok === false ? 'critical' : 'warning'),
        wP
      );
      wrap.appendChild(wBar);
    }

    if (learningFeedback) {
      const fb = document.createElement('div');
      fb.id = 'learning-feedback-banner';
      fb.className = 'hub-beginner-feedback';
      fb.setAttribute('role', 'status');
      fb.append(makeBadge(learningFeedbackIsError ? 'Error' : 'Updated', learningFeedbackIsError ? 'critical' : 'nominal'));
      const fbSpan = document.createElement('span');
      fbSpan.textContent = learningFeedback;
      fb.appendChild(fbSpan);
      wrap.appendChild(fb);
    }

    // 5 Keyboard-accessible sub-tabs
    const subTabs = [
      { id: 'overview', label: 'Skills Overview' },
      { id: 'exposure', label: 'Technology Exposure' },
      { id: 'milestones', label: `Milestones (${milestones.length})` },
      { id: 'opportunities', label: 'Gaps & Next Steps' },
      { id: 'goals', label: `Learning Goals (${allGoals.length})` },
    ];
    const subTabBar = document.createElement('div');
    subTabBar.className = 'hub-learning-subtabs';
    subTabBar.setAttribute('role', 'tablist');
    subTabBar.setAttribute('aria-label', 'Learning and growth sections');
    subTabs.forEach((def, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `learning-subtab-${def.id}`;
      btn.className =
        state.learningSubTab === def.id
          ? 'preset-chip active hub-learning-subtab'
          : 'preset-chip hub-learning-subtab';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', state.learningSubTab === def.id ? 'true' : 'false');
      btn.tabIndex = state.learningSubTab === def.id ? 0 : -1;
      btn.dataset.learningSubtab = def.id;
      btn.textContent = def.label;
      const activateSub = (subId, focus = false) => {
        state.learningSubTab = subId;
        learningFeedback = '';
        syncUrl();
        renderLearningTab();
        if (focus) contentHost.querySelector(`[data-learning-subtab="${subId}"]`)?.focus?.();
      };
      btn.addEventListener('click', () => activateSub(def.id), { signal });
      btn.addEventListener(
        'keydown',
        (e) => {
          let nextIdx = -1;
          if (e.key === 'ArrowRight') nextIdx = (idx + 1) % subTabs.length;
          else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + subTabs.length) % subTabs.length;
          else if (e.key === 'Home') nextIdx = 0;
          else if (e.key === 'End') nextIdx = subTabs.length - 1;
          if (nextIdx >= 0) {
            e.preventDefault();
            activateSub(subTabs[nextIdx].id, true);
          }
        },
        { signal }
      );
      subTabBar.appendChild(btn);
    });
    wrap.appendChild(subTabBar);

    const renderSkillCategorySection = (parent, title, datasetKey, items, emptyText) => {
      const sec = document.createElement('section');
      sec.className = 'hub-program-overview-card';
      sec.dataset[datasetKey] = 'true';
      const h = document.createElement('h2');
      h.className = 'hub-program-title';
      h.textContent = `${title} (${items.length})`;
      sec.appendChild(h);
      if (items.length === 0) {
        const p = document.createElement('p');
        p.className = 'hub-program-status-reason';
        p.textContent = emptyText;
        sec.appendChild(p);
        parent.appendChild(sec);
        return;
      }
      const ul = document.createElement('ul');
      ul.className = 'hub-profile-checklist';
      for (const item of items) {
        const li = document.createElement('li');
        li.className = 'hub-profile-check-item';
        const head = document.createElement('div');
        head.className = 'hub-profile-check-head';
        const st = document.createElement('strong');
        st.textContent = item.tier ? `${item.name} — ${item.tier}` : item.name;
        head.append(
          st,
          makeBadge(item.evidenceType, learningEvidenceTone(item.evidenceType)),
          makeBadge(item.evidenceCategory, evidenceCategoryTone(item.evidenceCategory))
        );
        const det = document.createElement('details');
        det.className = 'hub-meta-details';
        const sum = document.createElement('summary');
        sum.className = 'hub-meta-details-summary';
        sum.textContent = 'View evidence & reasoning';
        const body = document.createElement('div');
        body.className = 'hub-beginner-details-body';
        const dl = document.createElement('dl');
        dl.className = 'hub-beginner-facts';
        const addFact = (lbl, val) => {
          if (!val) return;
          const row = document.createElement('div');
          row.className = 'hub-beginner-fact';
          const dt = document.createElement('dt');
          dt.textContent = lbl;
          const dd = document.createElement('dd');
          dd.textContent = val;
          row.append(dt, dd);
          dl.appendChild(row);
        };
        addFact('Source', (item.sources && item.sources.join(', ')) || item.evidenceSource);
        addFact('Related repo / contribution', (item.refs && item.refs.join(', ')) || item.relatedRef);
        addFact('Activity date', item.activityDate);
        addFact('Last observed', item.lastObservedDate);
        addFact('Reasoning', item.reasoning);
        body.appendChild(dl);
        det.append(sum, body);
        li.append(head, det);
        ul.appendChild(li);
      }
      sec.appendChild(ul);
      parent.appendChild(sec);
    };

    if (state.learningSubTab === 'overview') {
      const ov = evidenceModel.skillsOverview;
      renderSkillCategorySection(
        wrap,
        'Declared Skills',
        'learningDeclared',
        ov.declaredSkills,
        'No declared skills yet. Configure your Student Skill Profile to list Known or Basic familiarity skills.'
      );
      renderSkillCategorySection(
        wrap,
        'Practiced Skills',
        'learningPracticed',
        ov.practicedSkills,
        'No practiced skills recorded yet. Starting an issue or browsing repositories never counts as practiced activity.'
      );
      renderSkillCategorySection(
        wrap,
        'Developing Skills',
        'learningDeveloping',
        ov.developingSkills,
        'No skills marked Want to Learn, preparing, or tracked as active goals.'
      );
      renderSkillCategorySection(
        wrap,
        'Skills to Explore',
        'learningExplore',
        ov.skillsToExplore,
        'No additional technologies encountered from explored repositories or saved issues yet.'
      );
      renderSkillCategorySection(
        wrap,
        'Insufficient Evidence',
        'learningInsufficient',
        ov.insufficientEvidence,
        'No untagged records or unavailable verification gaps flagged.'
      );
      contentHost.appendChild(wrap);
      return;
    }

    if (state.learningSubTab === 'exposure') {
      const te = evidenceModel.technologyExposure;
      const disclaimer = document.createElement('p');
      disclaimer.className = 'hub-program-status-reason';
      disclaimer.textContent =
        'Declared profile skills, observed repository metadata, issue prerequisites, and contribution records are separated below. Presence in a repository never proves you used that technology.';
      wrap.appendChild(disclaimer);

      const renderExposureGroup = (title, datasetKey, list, emptyMsg, formatRow) => {
        const sec = document.createElement('section');
        sec.className = 'hub-program-overview-card';
        sec.dataset[datasetKey] = 'true';
        const h = document.createElement('h2');
        h.className = 'hub-program-title';
        h.textContent = `${title} (${list.length})`;
        sec.appendChild(h);
        if (list.length === 0) {
          const p = document.createElement('p');
          p.className = 'hub-program-status-reason';
          p.textContent = emptyMsg;
          sec.appendChild(p);
        } else {
          const ul = document.createElement('ul');
          ul.className = 'hub-profile-checklist';
          for (const item of list) {
            const li = document.createElement('li');
            li.className = 'hub-profile-check-item';
            const row = document.createElement('div');
            row.className = 'hub-profile-check-head';
            const st = document.createElement('strong');
            st.textContent = item.name;
            row.append(
              st,
              makeBadge(item.evidenceType, learningEvidenceTone(item.evidenceType)),
              makeBadge(item.evidenceCategory, evidenceCategoryTone(item.evidenceCategory))
            );
            const p = document.createElement('p');
            p.className = 'hub-program-status-reason';
            p.textContent = formatRow(item);
            li.append(row, p);
            ul.appendChild(li);
          }
          sec.appendChild(ul);
        }
        wrap.appendChild(sec);
      };

      renderExposureGroup(
        'Declared in Student Skill Profile',
        'exposureDeclared',
        te.declaredInProfile,
        'No skills declared in Student Skill Profile yet.',
        (i) => `${i.category} · ${i.tier} · Source: ${i.source}`
      );
      renderExposureGroup(
        'Observed in Repository Metadata',
        'exposureRepos',
        te.observedInRepos,
        'No repositories explored or inspected yet. Visit an Organization Profile to record observed languages/manifests.',
        (i) => `${i.repoFullName}${i.programLabel ? ` (${i.programLabel})` : ''} · ${i.source}${i.observedDate ? ` · ${i.observedDate}` : ''} · ${i.note}`
      );
      renderExposureGroup(
        'Observed in Issue Prerequisites / Saved Issues',
        'exposureIssues',
        te.observedInIssues,
        'No tagged saved, exploring, or preparing issues yet.',
        (i) => `${i.issueRef} · ${i.source}${i.observedDate ? ` · ${i.observedDate}` : ''}`
      );
      renderExposureGroup(
        'Recorded in Contributions & Pull Requests',
        'exposureContributions',
        te.recordedInContributions,
        'No practiced contribution records with listed technologies yet.',
        (i) => `${i.recordRef} · ${i.source}${i.observedDate ? ` · ${i.observedDate}` : ''}`
      );
      contentHost.appendChild(wrap);
      return;
    }

    if (state.learningSubTab === 'milestones') {
      const sec = document.createElement('section');
      sec.className = 'hub-program-overview-card';
      sec.dataset.learningMilestones = 'true';
      const h = document.createElement('h2');
      h.className = 'hub-program-title';
      h.textContent = `Learning Milestones (${milestones.length})`;
      sec.appendChild(h);
      if (milestones.length === 0) {
        renderHubEmptyState(sec, {
          kind: 'empty',
          badgeLabel: 'No milestones yet',
          title: 'Genuine learning milestones will appear here',
          description:
            'Explore an organization repository, save a beginner issue, complete a preparation pathway, or track a contribution. Milestone dates are never fabricated.',
          primaryAction: {
            label: 'Explore Organizations',
            variant: 'primary',
            onClick: () => {
              state.tab = 'orgs';
              syncUrl();
              renderActiveTab();
            },
          },
          secondaryAction: {
            label: 'Open My Contributions',
            onClick: () => {
              state.tab = 'contributions';
              syncUrl();
              renderActiveTab();
            },
          },
          signal,
        });
      } else {
        const ul = document.createElement('ul');
        ul.className = 'hub-profile-checklist';
        for (const ms of milestones) {
          const li = document.createElement('li');
          li.className = 'hub-profile-check-item';
          const row = document.createElement('div');
          row.className = 'hub-profile-check-head';
          const st = document.createElement('strong');
          st.textContent = ms.type;
          row.append(
            st,
            makeBadge(ms.evidenceCategory, evidenceCategoryTone(ms.evidenceCategory)),
            makeBadge(`${ms.timestamp.slice(0, 10)} · ${ms.dateLabel}`, 'default')
          );
          const p = document.createElement('p');
          p.className = 'hub-program-status-reason';
          p.textContent = ms.summary;
          li.append(row, p);
          ul.appendChild(li);
        }
        sec.appendChild(ul);
      }
      wrap.appendChild(sec);
      contentHost.appendChild(wrap);
      return;
    }

    if (state.learningSubTab === 'opportunities') {
      // Zero API calls: strictly reuse cached org entries & cached issue results
      const hasProfile = hasConfiguredSkillProfile(studentSkillProfile);
      const cachedOrgs = isSnapshotsLoaded() ? getEffectiveEntries(state.year) : [];
      const skillMatchByOrgId = new Map();
      if (hasProfile) {
        for (const entry of cachedOrgs) {
          const primaryAnalysis = entry.primaryRepoFullName ? getCachedRepoData(entry.primaryRepoFullName) : null;
          skillMatchByOrgId.set(
            entry.id,
            matchOrganizationWithProfile(entry, studentSkillProfile, { analysisData: primaryAnalysis })
          );
        }
      }
      const cachedRepoKey = committedIssueRepo || state.selectedRepo || '';
      const evaluatedIssues =
        issueHasSearched && rawIssueResults.length > 0 && cachedRepoKey
          ? evaluateBeginnerIssueBatch(
              rawIssueResults,
              (item) => {
                const itemRepo = item?.repository?.fullName || cachedRepoKey;
                return {
                  repoMeta: findRepoMeta(itemRepo),
                  repoAnalysis: getCachedRepoData(itemRepo),
                };
              },
              { nowMs: nowFn() }
            )
          : [];
      const skillMatchByIssueId = new Map();
      if (hasProfile) {
        for (const ev of evaluatedIssues) {
          const itemRepo = ev.repoFullName || cachedRepoKey;
          skillMatchByIssueId.set(
            ev.id,
            matchIssueWithProfile(ev, studentSkillProfile, {
              repoMeta: findRepoMeta(itemRepo),
              repoAnalysis: getCachedRepoData(itemRepo),
              orgEntry: findOrgEntryForIssue(itemRepo),
            })
          );
        }
      }
      const recommendations = buildLearningRecommendations({
        skillProfile: studentSkillProfile,
        learningGaps: gaps,
        records: allRecords,
        evaluatedIssues,
        orgEntries: cachedOrgs,
        skillMatchByIssueId,
        skillMatchByOrgId,
        suggestionStates,
      });

      const makeSuggestionControls = (id) => {
        const current = suggestionStates[id]?.status || 'active';
        const actions = document.createElement('div');
        actions.className = 'hub-card-actions';
        if (current === 'active') {
          const doneBtn = document.createElement('button');
          doneBtn.type = 'button';
          doneBtn.className = 'btn btn-secondary btn-sm';
          doneBtn.dataset.suggestionComplete = id;
          doneBtn.textContent = 'Mark Complete';
          doneBtn.addEventListener(
            'click',
            () => {
              activeLearningStore.setSuggestionState(id, 'completed');
              learningFeedback = 'Marked learning suggestion complete (verified evidence unchanged).';
              learningFeedbackIsError = false;
              renderLearningTab();
            },
            { signal }
          );
          const dismissBtn = document.createElement('button');
          dismissBtn.type = 'button';
          dismissBtn.className = 'btn btn-secondary btn-sm';
          dismissBtn.dataset.suggestionDismiss = id;
          dismissBtn.textContent = 'Dismiss';
          dismissBtn.addEventListener(
            'click',
            () => {
              activeLearningStore.setSuggestionState(id, 'dismissed');
              learningFeedback = 'Dismissed suggestion (verified evidence unchanged).';
              learningFeedbackIsError = false;
              renderLearningTab();
            },
            { signal }
          );
          actions.append(doneBtn, dismissBtn);
        } else {
          actions.appendChild(
            makeBadge(current === 'completed' ? 'Marked Complete' : 'Dismissed', current === 'completed' ? 'nominal' : 'default')
          );
          const reopenBtn = document.createElement('button');
          reopenBtn.type = 'button';
          reopenBtn.className = 'btn btn-secondary btn-sm';
          reopenBtn.dataset.suggestionReopen = id;
          reopenBtn.textContent = 'Reopen';
          reopenBtn.addEventListener(
            'click',
            () => {
              activeLearningStore.setSuggestionState(id, 'active');
              learningFeedback = 'Reopened learning suggestion.';
              learningFeedbackIsError = false;
              renderLearningTab();
            },
            { signal }
          );
          actions.appendChild(reopenBtn);
        }
        return actions;
      };

      // Section 1: Learning Gap Analysis
      const gapSec = document.createElement('section');
      gapSec.className = 'hub-program-overview-card';
      gapSec.dataset.learningGaps = 'true';
      const gH = document.createElement('h2');
      gH.className = 'hub-program-title';
      gH.textContent = `Learning Gap Analysis (${gaps.length})`;
      const gNote = document.createElement('p');
      gNote.className = 'hub-program-status-reason';
      gNote.textContent =
        'Highlights areas to practice — never weaknesses. Dismissing or completing a suggestion never alters verified GitHub evidence.';
      gapSec.append(gH, gNote);
      const gapUl = document.createElement('ul');
      gapUl.className = 'hub-profile-checklist';
      for (const gap of gaps) {
        const li = document.createElement('li');
        li.className = 'hub-profile-check-item';
        const head = document.createElement('div');
        head.className = 'hub-profile-check-head';
        const st = document.createElement('strong');
        st.textContent = gap.skill;
        head.append(st, makeBadge(gap.classification, learningGapTone(gap.classification)));
        const rp = document.createElement('p');
        rp.className = 'hub-program-status-reason';
        rp.textContent = `${gap.reasoning} ${gap.evidenceNote}`;
        li.append(head, rp, makeSuggestionControls(gap.id));
        gapUl.appendChild(li);
      }
      gapSec.appendChild(gapUl);
      wrap.appendChild(gapSec);

      // Section 2: Next Learning Opportunities
      const recSec = document.createElement('section');
      recSec.className = 'hub-program-overview-card';
      recSec.dataset.learningRecommendations = 'true';
      const rH = document.createElement('h2');
      rH.className = 'hub-program-title';
      rH.textContent = `Next Learning Opportunities (${recommendations.length})`;
      const rNote = document.createElement('p');
      rNote.className = 'hub-program-status-reason';
      rNote.textContent =
        'Deterministic recommendations reusing Skill Matching and cached evidence only (no extra API calls). Non-actionable, stale, duplicate, archived, Hard-for-Beginner, and historical program entries are excluded.';
      recSec.append(rH, rNote);
      if (recommendations.length === 0) {
        renderHubEmptyState(recSec, {
          kind: 'empty',
          badgeLabel: 'No eligible items yet',
          title: 'Set up your Skill Profile or scan a repository',
          description: 'No current-season recommendations matched the currently cached data.',
          primaryAction: {
            label: 'Edit Skill Profile',
            variant: 'primary',
            onClick: () => {
              state.tab = 'profile';
              syncUrl();
              renderActiveTab();
            },
          },
          signal,
        });
      } else {
        const recUl = document.createElement('ul');
        recUl.className = 'hub-profile-checklist';
        for (const rec of recommendations) {
          const li = document.createElement('li');
          li.className = 'hub-profile-check-item';
          const head = document.createElement('div');
          head.className = 'hub-profile-check-head';
          const st = document.createElement('strong');
          st.textContent = rec.title;
          head.append(st, makeBadge(`Skill: ${rec.skillDeveloped}`, 'info'));
          const dl = document.createElement('dl');
          dl.className = 'hub-beginner-facts';
          for (const [lbl, val] of [
            ['Why suggested', rec.why],
            ['Supporting evidence', rec.supportingEvidence],
            ['Next step', rec.nextAction],
          ]) {
            const row = document.createElement('div');
            row.className = 'hub-beginner-fact';
            const dt = document.createElement('dt');
            dt.textContent = lbl;
            const dd = document.createElement('dd');
            dd.textContent = val;
            row.append(dt, dd);
            dl.appendChild(row);
          }
          const controls = makeSuggestionControls(rec.id);
          if (rec.targetTab) {
            const goBtn = document.createElement('button');
            goBtn.type = 'button';
            goBtn.className = 'btn btn-primary btn-sm';
            goBtn.textContent =
              rec.targetOrgId
                ? 'Open Organization'
                : rec.targetIssueId && rec.targetTab === 'issues'
                  ? 'Open Issue Pathway'
                  : rec.targetTab === 'contributions'
                    ? 'Open My Contributions'
                    : rec.targetTab === 'issues'
                      ? 'Browse Beginner Issues'
                      : 'Browse Organizations';
            goBtn.addEventListener(
              'click',
              () => {
                if (rec.targetOrgId) {
                  state.tab = 'orgs';
                  state.selectedIssueId = '';
                  state.selectedOrgId = rec.targetOrgId;
                  syncUrl();
                  renderActiveTab();
                } else if (rec.targetIssueId && rec.targetTab === 'issues') {
                  const foundEv = evaluatedIssues.find((e) => e.id === rec.targetIssueId);
                  const foundRaw = rawIssueResults.find(
                    (r) => String(r?.id || `${r?.repository?.fullName || cachedRepoKey}#${r?.number}`) === rec.targetIssueId
                  );
                  if (foundEv) {
                    openIssuePathway({ issueEval: foundEv, rawIssue: foundRaw || null, sourceTab: 'learning' });
                  } else {
                    state.tab = 'issues';
                    syncUrl();
                    renderActiveTab();
                  }
                } else {
                  state.tab = rec.targetTab;
                  syncUrl();
                  renderActiveTab();
                }
              },
              { signal }
            );
            controls.prepend(goBtn);
          }
          li.append(head, dl, controls);
          recUl.appendChild(li);
        }
        recSec.appendChild(recUl);
      }
      wrap.appendChild(recSec);
      contentHost.appendChild(wrap);
      return;
    }

    // Sub-tab 5: Personal Learning Goals (CRUD + Search + Status Filter)
    const goalsSec = document.createElement('section');
    goalsSec.className = 'hub-program-overview-card';
    goalsSec.dataset.learningGoals = 'true';

    const gTop = document.createElement('div');
    gTop.className = 'hub-program-top-row';
    const gTitle = document.createElement('h2');
    gTitle.className = 'hub-program-title';
    gTitle.textContent = `Personal Learning Goals (${allGoals.length})`;
    const newGoalBtn = document.createElement('button');
    newGoalBtn.type = 'button';
    newGoalBtn.id = 'btn-learning-new-goal';
    newGoalBtn.className = 'btn btn-primary btn-sm';
    newGoalBtn.textContent = learningShowGoalForm && !learningEditingGoalId ? 'Close Form' : '+ Add Learning Goal';
    newGoalBtn.addEventListener(
      'click',
      () => {
        if (learningShowGoalForm && !learningEditingGoalId) {
          learningShowGoalForm = false;
        } else {
          learningEditingGoalId = '';
          learningGoalDraft = null;
          learningShowGoalForm = true;
        }
        renderLearningTab();
      },
      { signal }
    );
    gTop.append(gTitle, newGoalBtn);
    const gDisclaimer = document.createElement('p');
    gDisclaimer.className = 'hub-program-status-reason';
    gDisclaimer.textContent =
      'Goals record your intentions — they are never treated as proof of practical proficiency or merged contributions.';
    goalsSec.append(gTop, gDisclaimer);

    if (learningShowGoalForm) {
      const editing = learningEditingGoalId ? allGoals.find((g) => g.id === learningEditingGoalId) : null;
      const d = learningGoalDraft || editing || {};
      const form = document.createElement('form');
      form.id = 'learning-goal-form';
      form.className = 'hub-learning-goal-form hub-filter-controls';
      form.setAttribute('aria-label', editing ? 'Edit learning goal' : 'Create learning goal');

      const addInput = (id, label, val, opts = {}) => {
        const lbl = document.createElement('label');
        lbl.className = 'hub-field';
        lbl.setAttribute('for', id);
        const span = document.createElement('span');
        span.className = 'hub-field-label';
        span.textContent = label;
        const inp = document.createElement('input');
        inp.id = id;
        inp.type = opts.type || 'text';
        inp.className = 'hub-input';
        inp.value = val || '';
        if (opts.placeholder) inp.placeholder = opts.placeholder;
        if (opts.required) inp.required = true;
        lbl.append(span, inp);
        form.appendChild(lbl);
        return inp;
      };

      const skillInp = addInput('goal-skill-input', 'Skill or technology *', d.skill, {
        placeholder: 'e.g., Docker, Testing, Python',
        required: true,
      });
      const descInp = addInput('goal-desc-input', 'Goal description *', d.description, {
        placeholder: 'What you want to accomplish',
        required: true,
      });
      const reasonInp = addInput('goal-reason-input', 'Why you want to learn it', d.reason, {
        placeholder: 'Optional motivation',
      });
      const refInp = addInput('goal-ref-input', 'Related repo / contribution', d.relatedRef, {
        placeholder: 'owner/repo or issue #',
      });
      const dateInp = addInput('goal-date-input', 'Target date (optional)', d.targetDate, {
        type: 'date',
      });
      const statusSel = makeSelect(
        'goal-status-select',
        'Status',
        LEARNING_GOAL_STATUSES.map((s) => ({ value: s, label: s })),
        d.status || 'Planned',
        form
      );
      const notesInp = addInput('goal-notes-input', 'Completion notes', d.completionNotes, {
        placeholder: 'Optional reflections or links',
      });

      const fBtns = document.createElement('div');
      fBtns.className = 'hub-card-actions';
      const saveBtn = document.createElement('button');
      saveBtn.type = 'submit';
      saveBtn.id = 'btn-goal-save';
      saveBtn.className = 'btn btn-primary btn-sm';
      saveBtn.textContent = editing ? 'Update Goal' : 'Save Goal';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-secondary btn-sm';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener(
        'click',
        () => {
          learningShowGoalForm = false;
          learningEditingGoalId = '';
          learningGoalDraft = null;
          renderLearningTab();
        },
        { signal }
      );
      fBtns.append(saveBtn, cancelBtn);
      form.appendChild(fBtns);

      form.addEventListener(
        'submit',
        (e) => {
          e.preventDefault();
          const payload = {
            skill: skillInp.value,
            description: descInp.value,
            reason: reasonInp.value,
            relatedRef: refInp.value,
            targetDate: dateInp.value,
            status: statusSel.value,
            completionNotes: notesInp.value,
          };
          const res = editing
            ? activeLearningStore.updateGoal(editing.id, payload)
            : activeLearningStore.createGoal(payload);
          if (!res.ok) {
            learningGoalDraft = payload;
            learningFeedback = res.error;
            learningFeedbackIsError = true;
          } else {
            learningGoalDraft = null;
            learningEditingGoalId = '';
            learningShowGoalForm = false;
            learningFeedback = editing ? `Updated goal for ${res.goal.skill}.` : `Added learning goal for ${res.goal.skill}.`;
            learningFeedbackIsError = false;
          }
          renderLearningTab();
          announce(learningFeedback);
        },
        { signal }
      );
      goalsSec.appendChild(form);
    }

    // Search & Status Filter
    const filterRow = document.createElement('div');
    filterRow.className = 'hub-filter-controls';
    const qLbl = document.createElement('label');
    qLbl.className = 'hub-field';
    qLbl.setAttribute('for', 'learning-goal-search');
    const qSpan = document.createElement('span');
    qSpan.className = 'hub-field-label';
    qSpan.textContent = 'Search goals';
    const qInp = document.createElement('input');
    qInp.id = 'learning-goal-search';
    qInp.type = 'search';
    qInp.className = 'hub-input';
    qInp.placeholder = 'Skill, description, repo...';
    qInp.value = state.learningGoalSearch;
    qLbl.append(qSpan, qInp);
    filterRow.appendChild(qLbl);

    const statusFilterSel = makeSelect(
      'learning-goal-status-filter',
      'Goal status',
      [{ value: 'all', label: 'All statuses' }, ...LEARNING_GOAL_STATUSES.map((s) => ({ value: s, label: s }))],
      state.learningGoalStatusFilter,
      filterRow
    );
    goalsSec.appendChild(filterRow);

    const listHost = document.createElement('div');
    goalsSec.appendChild(listHost);

    const paintGoals = () => {
      listHost.replaceChildren();
      const q = state.learningGoalSearch.trim().toLowerCase();
      const filtered = allGoals.filter((g) => {
        if (state.learningGoalStatusFilter !== 'all' && g.status !== state.learningGoalStatusFilter) return false;
        if (q) {
          const hay = `${g.skill} ${g.description} ${g.reason} ${g.relatedRef} ${g.completionNotes}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      if (filtered.length === 0) {
        renderHubEmptyState(listHost, {
          kind: 'empty',
          badgeLabel: allGoals.length === 0 ? 'No goals yet' : 'No matching goals',
          title: allGoals.length === 0 ? 'Create your first learning goal' : 'No goals match the current filter',
          description:
            allGoals.length === 0
              ? 'Track skills you plan to practice alongside your open-source exploration.'
              : 'Clear search text or switch goal status filter to view saved goals.',
          primaryAction:
            allGoals.length === 0
              ? {
                  label: '+ Add Learning Goal',
                  variant: 'primary',
                  onClick: () => {
                    learningShowGoalForm = true;
                    learningEditingGoalId = '';
                    renderLearningTab();
                  },
                }
              : {
                  label: 'Reset Filters',
                  variant: 'secondary',
                  onClick: () => {
                    state.learningGoalSearch = '';
                    state.learningGoalStatusFilter = 'all';
                    renderLearningTab();
                  },
                },
          signal,
        });
        return;
      }

      const ul = document.createElement('ul');
      ul.className = 'hub-profile-checklist';
      for (const g of filtered) {
        const li = document.createElement('li');
        li.className = 'hub-profile-check-item';
        li.dataset.learningGoalId = g.id;
        const head = document.createElement('div');
        head.className = 'hub-profile-check-head';
        const st = document.createElement('strong');
        st.textContent = g.skill;
        head.append(st, makeBadge(g.status, learningGoalTone(g.status)), makeBadge('User Recorded', 'info'));
        const descP = document.createElement('p');
        descP.className = 'hub-program-status-reason';
        descP.textContent = g.description;
        const metaParts = [
          g.reason ? `Why: ${g.reason}` : '',
          g.relatedRef ? `Related: ${g.relatedRef}` : '',
          g.targetDate ? `Target: ${g.targetDate}` : '',
          g.completionNotes ? `Notes: ${g.completionNotes}` : '',
        ].filter(Boolean);
        li.append(head, descP);
        if (metaParts.length > 0) {
          const mp = document.createElement('p');
          mp.className = 'hub-program-status-reason';
          mp.textContent = metaParts.join(' · ');
          li.appendChild(mp);
        }

        const actions = document.createElement('div');
        actions.className = 'hub-card-actions';
        if (g.status !== 'Completed') {
          const completeBtn = document.createElement('button');
          completeBtn.type = 'button';
          completeBtn.className = 'btn btn-secondary btn-sm';
          completeBtn.dataset.goalComplete = g.id;
          completeBtn.textContent = 'Complete';
          completeBtn.addEventListener(
            'click',
            () => {
              activeLearningStore.setGoalStatus(g.id, 'Completed');
              learningFeedback = `Marked goal for ${g.skill} Completed (intention only).`;
              learningFeedbackIsError = false;
              renderLearningTab();
            },
            { signal }
          );
          actions.appendChild(completeBtn);
        } else {
          const reopenBtn = document.createElement('button');
          reopenBtn.type = 'button';
          reopenBtn.className = 'btn btn-secondary btn-sm';
          reopenBtn.dataset.goalReopen = g.id;
          reopenBtn.textContent = 'Reopen';
          reopenBtn.addEventListener(
            'click',
            () => {
              activeLearningStore.setGoalStatus(g.id, 'In Progress');
              learningFeedback = `Reopened goal for ${g.skill}.`;
              learningFeedbackIsError = false;
              renderLearningTab();
            },
            { signal }
          );
          actions.appendChild(reopenBtn);
        }
        if (g.status !== 'Paused' && g.status !== 'Completed') {
          const pauseBtn = document.createElement('button');
          pauseBtn.type = 'button';
          pauseBtn.className = 'btn btn-secondary btn-sm';
          pauseBtn.dataset.goalPause = g.id;
          pauseBtn.textContent = 'Pause';
          pauseBtn.addEventListener(
            'click',
            () => {
              activeLearningStore.setGoalStatus(g.id, 'Paused');
              learningFeedback = `Paused goal for ${g.skill}.`;
              learningFeedbackIsError = false;
              renderLearningTab();
            },
            { signal }
          );
          actions.appendChild(pauseBtn);
        }
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn btn-secondary btn-sm';
        editBtn.dataset.goalEdit = g.id;
        editBtn.textContent = 'Edit';
        editBtn.addEventListener(
          'click',
          () => {
            learningEditingGoalId = g.id;
            learningGoalDraft = null;
            learningShowGoalForm = true;
            renderLearningTab();
          },
          { signal }
        );
        actions.appendChild(editBtn);

        if (learningConfirmDeleteGoalId === g.id) {
          const confDel = document.createElement('button');
          confDel.type = 'button';
          confDel.className = 'btn btn-primary btn-sm';
          confDel.dataset.goalDeleteConfirm = g.id;
          confDel.textContent = 'Confirm Delete';
          confDel.addEventListener(
            'click',
            () => {
              const res = activeLearningStore.deleteGoal(g.id);
              learningConfirmDeleteGoalId = '';
              learningFeedback = res.ok ? `Deleted goal for ${g.skill} (backup saved).` : res.error;
              learningFeedbackIsError = !res.ok;
              renderLearningTab();
            },
            { signal }
          );
          const cancelDel = document.createElement('button');
          cancelDel.type = 'button';
          cancelDel.className = 'btn btn-secondary btn-sm';
          cancelDel.textContent = 'Cancel';
          cancelDel.addEventListener(
            'click',
            () => {
              learningConfirmDeleteGoalId = '';
              renderLearningTab();
            },
            { signal }
          );
          actions.append(confDel, cancelDel);
        } else {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'btn btn-secondary btn-sm';
          delBtn.dataset.goalDelete = g.id;
          delBtn.textContent = 'Delete';
          delBtn.addEventListener(
            'click',
            () => {
              learningConfirmDeleteGoalId = g.id;
              renderLearningTab();
            },
            { signal }
          );
          actions.appendChild(delBtn);
        }
        li.appendChild(actions);
        ul.appendChild(li);
      }
      listHost.appendChild(ul);
    };

    qInp.addEventListener(
      'input',
      () => {
        state.learningGoalSearch = qInp.value;
        paintGoals();
      },
      { signal }
    );
    statusFilterSel.addEventListener(
      'change',
      () => {
        state.learningGoalStatusFilter = statusFilterSel.value;
        paintGoals();
      },
      { signal }
    );
    paintGoals();

    wrap.appendChild(goalsSec);
    contentHost.appendChild(wrap);
  }

  function renderApplicationsTab() {
    contentHost.replaceChildren();
    const wsLoad = activeWorkspaceStore.load();
    const pKey = state.appProgram === 'gssoc' ? 'gssoc' : 'gsoc';
    const year = state.appYear === 2026 ? 2026 : 2027;
    const wsKey = makeWorkspaceKey(pKey, year);
    const meta = resolveProgramWorkspaceMeta(pKey, year, { nowMs: nowFn() });

    const savedOrgs = (wsLoad.savedOrgs || []).filter((o) => o.programKey === pKey && o.year === year);
    const projectIdeas = (wsLoad.projectIdeas || []).filter((i) => i.programKey === pKey && i.year === year);
    const proposals = (wsLoad.proposals || []).filter((p) => p.programKey === pKey && p.year === year);
    const reminders = (wsLoad.reminders || []).filter((r) => r.programKey === pKey && r.year === year);
    const checklistBucket = wsLoad.checklist?.[wsKey] || { completedIds: [], customItems: [], notes: '' };
    const appRec = wsLoad.applications?.[wsKey] || {
      key: wsKey,
      status: 'Not Started',
      proposalDeadline: '',
      personalDeadline: '',
      reviewDate: '',
      submissionDate: '',
      linkedProposalId: '',
      notes: '',
    };
    const progNotes = wsLoad.programs?.[wsKey]?.notes || '';

    const wrap = document.createElement('section');
    wrap.className = 'hub-workspace-view';
    wrap.setAttribute('aria-label', 'Open Source Program Application and Proposal Workspace');

    // Browser-local & trust notice
    const notice = document.createElement('div');
    notice.className = 'hub-beginner-notice';
    notice.setAttribute('role', 'note');
    const noticeText = document.createElement('p');
    noticeText.textContent =
      'Organizational workspace only — not an automated submission tool. Data is browser-local (no sync across devices, no credentials stored). Checklists and completeness checks never guarantee selection or technical validity.';
    const noticeActions = document.createElement('div');
    noticeActions.className = 'hub-card-actions';
    if (appConfirmClear) {
      const unsavedWarn = hasUnsavedProposalChanges();
      const confClr = document.createElement('button');
      confClr.type = 'button';
      confClr.id = 'btn-workspace-clear-confirm';
      confClr.className = 'btn btn-primary btn-sm';
      confClr.textContent = unsavedWarn ? 'Discard Unsaved & Confirm Clear' : 'Confirm Clear';
      confClr.addEventListener(
        'click',
        () => {
          resetUnsavedProposalState();
          const res = activeWorkspaceStore.clearAll();
          appConfirmClear = false;
          appActiveProposalId = '';
          appConfirmRestoreVersionId = '';
          appFeedback = res.ok ? 'Cleared program workspace data (backup saved).' : res.error;
          appFeedbackIsError = !res.ok;
          renderApplicationsTab();
        },
        { signal }
      );
      const cancelClr = document.createElement('button');
      cancelClr.type = 'button';
      cancelClr.className = 'btn btn-secondary btn-sm';
      cancelClr.textContent = 'Cancel';
      cancelClr.addEventListener(
        'click',
        () => {
          appConfirmClear = false;
          renderApplicationsTab();
        },
        { signal }
      );
      noticeActions.append(confClr, cancelClr);
    } else {
      const clrBtn = document.createElement('button');
      clrBtn.type = 'button';
      clrBtn.id = 'btn-workspace-clear';
      clrBtn.className = 'btn btn-secondary btn-sm';
      clrBtn.textContent = 'Clear Workspace';
      clrBtn.addEventListener(
        'click',
        () => {
          if (hasUnsavedProposalChanges()) {
            snapshotUnsavedProposalBeforeRerender();
            appFeedback = 'Warning: you have unsaved proposal changes that will be discarded if you clear the workspace.';
            appFeedbackIsError = true;
          }
          appConfirmClear = true;
          renderApplicationsTab();
        },
        { signal }
      );
      noticeActions.appendChild(clrBtn);
    }
    if (activeWorkspaceStore.hasBackup()) {
      const restBtn = document.createElement('button');
      restBtn.type = 'button';
      restBtn.id = 'btn-workspace-restore';
      restBtn.className = 'btn btn-secondary btn-sm';
      restBtn.textContent = 'Restore Backup';
      restBtn.addEventListener(
        'click',
        () => {
          const res = activeWorkspaceStore.restoreBackup();
          appFeedback = res.ok ? 'Restored program workspace from backup.' : res.error;
          appFeedbackIsError = !res.ok;
          renderApplicationsTab();
        },
        { signal }
      );
      noticeActions.appendChild(restBtn);
    }
    notice.append(makeBadge('Browser-local workspace', 'info'), noticeText, noticeActions);
    wrap.appendChild(notice);

    const storageWarn = wsLoad.warning || wsLoad.error || '';
    if (storageWarn) {
      const wb = document.createElement('div');
      wb.className = 'hub-beginner-notice';
      wb.setAttribute('role', 'status');
      const wp = document.createElement('p');
      wp.textContent = storageWarn;
      wb.append(makeBadge(wsLoad.ok === false ? 'Storage Unavailable' : 'Storage Notice', wsLoad.ok === false ? 'critical' : 'warning'), wp);
      wrap.appendChild(wb);
    }

    if (appFeedback) {
      const fb = document.createElement('div');
      fb.id = 'workspace-feedback-banner';
      fb.className = 'hub-beginner-feedback';
      fb.setAttribute('role', 'status');
      fb.append(makeBadge(appFeedbackIsError ? 'Error' : 'Updated', appFeedbackIsError ? 'critical' : 'nominal'));
      const fbt = document.createElement('span');
      fbt.textContent = appFeedback;
      fb.appendChild(fbt);
      wrap.appendChild(fb);
    }

    // Program & Season Selector (strict GSoC/GSSoC & 2027/2026 isolation)
    const selBar = document.createElement('div');
    selBar.className = 'hub-filter-controls';
    const progSel = makeSelect(
      'workspace-program-select',
      'Program',
      [
        { value: 'gsoc', label: 'Google Summer of Code (GSoC)' },
        { value: 'gssoc', label: 'GirlScript Summer of Code (GSSoC)' },
      ],
      pKey,
      selBar
    );
    const yearSel = makeSelect(
      'workspace-year-select',
      'Season / Year',
      [
        { value: '2027', label: '2027 (Upcoming / Unannounced)' },
        { value: '2026', label: '2026 (Historical Archive)' },
      ],
      String(year),
      selBar
    );
    progSel.addEventListener(
      'change',
      () => {
        if (!flushBeforeLeaveProposal()) {
          progSel.value = pKey;
          return;
        }
        state.appProgram = progSel.value === 'gssoc' ? 'gssoc' : 'gsoc';
        appActiveProposalId = '';
        appEditingOrgId = '';
        appEditingIdeaId = '';
        appShowIdeaForm = false;
        appConfirmRestoreVersionId = '';
        appFeedback = '';
        syncUrl();
        renderApplicationsTab();
      },
      { signal }
    );
    yearSel.addEventListener(
      'change',
      () => {
        if (!flushBeforeLeaveProposal()) {
          yearSel.value = String(year);
          return;
        }
        state.appYear = yearSel.value === '2026' ? 2026 : 2027;
        appActiveProposalId = '';
        appEditingOrgId = '';
        appEditingIdeaId = '';
        appShowIdeaForm = false;
        appConfirmRestoreVersionId = '';
        appFeedback = '';
        syncUrl();
        renderApplicationsTab();
      },
      { signal }
    );
    wrap.appendChild(selBar);

    // 6 keyboard-accessible sub-tabs
    const subTabs = [
      { id: 'overview', label: 'Program Overview' },
      { id: 'orgs', label: `Organizations (${savedOrgs.length})` },
      { id: 'ideas', label: `Project Ideas (${projectIdeas.length})` },
      { id: 'checklist', label: 'Prep Checklist' },
      { id: 'proposals', label: `Proposals (${proposals.length})` },
      { id: 'deadlines', label: 'Deadlines & Status' },
    ];
    const subBar = document.createElement('div');
    subBar.className = 'hub-workspace-subtabs';
    subBar.setAttribute('role', 'tablist');
    subBar.setAttribute('aria-label', 'Program application workspace sections');
    subTabs.forEach((def, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `workspace-subtab-${def.id}`;
      btn.className =
        state.appSubTab === def.id
          ? 'preset-chip active hub-workspace-subtab'
          : 'preset-chip hub-workspace-subtab';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', state.appSubTab === def.id ? 'true' : 'false');
      btn.tabIndex = state.appSubTab === def.id ? 0 : -1;
      btn.dataset.workspaceSubtab = def.id;
      btn.textContent = def.label;
      const activateSub = (id, focus = false) => {
        if (state.appSubTab === 'proposals' && id !== 'proposals' && !flushBeforeLeaveProposal()) {
          return;
        }
        state.appSubTab = id;
        appFeedback = '';
        syncUrl();
        renderApplicationsTab();
        if (focus) contentHost.querySelector(`[data-workspace-subtab="${id}"]`)?.focus?.();
      };
      btn.addEventListener('click', () => activateSub(def.id), { signal });
      btn.addEventListener(
        'keydown',
        (e) => {
          let nextIdx = -1;
          if (e.key === 'ArrowRight') nextIdx = (idx + 1) % subTabs.length;
          else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + subTabs.length) % subTabs.length;
          else if (e.key === 'Home') nextIdx = 0;
          else if (e.key === 'End') nextIdx = subTabs.length - 1;
          if (nextIdx >= 0) {
            e.preventDefault();
            activateSub(subTabs[nextIdx].id, true);
          }
        },
        { signal }
      );
      subBar.appendChild(btn);
    });
    wrap.appendChild(subBar);

    const makeTextInput = (parent, id, label, val, opts = {}) => {
      const lbl = document.createElement('label');
      lbl.className = 'hub-field';
      lbl.setAttribute('for', id);
      const sp = document.createElement('span');
      sp.className = 'hub-field-label';
      sp.textContent = label;
      const el = opts.multiline ? document.createElement('textarea') : document.createElement('input');
      el.id = id;
      el.className = opts.multiline ? 'hub-input hub-workspace-textarea' : 'hub-input';
      if (!opts.multiline) el.type = opts.type || 'text';
      if (opts.rows) el.rows = opts.rows;
      el.value = val || '';
      if (opts.placeholder) el.placeholder = opts.placeholder;
      if (opts.required) el.required = true;
      lbl.append(sp, el);
      parent.appendChild(lbl);
      return el;
    };

    const downloadText = (filename, content, mime) => {
      try {
        const blob = new Blob([content], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return true;
      } catch {
        return false;
      }
    };

    if (state.appSubTab === 'overview') {
      const card = document.createElement('section');
      card.className = 'hub-program-overview-card';
      card.dataset.workspaceOverview = meta.id;
      const top = document.createElement('div');
      top.className = 'hub-program-top-row';
      const h = document.createElement('h2');
      h.className = 'hub-program-title';
      h.textContent = meta.name;
      const badges = document.createElement('div');
      badges.className = 'hub-card-actions';
      badges.append(
        makeBadge(meta.status, workspaceStatusTone(meta.status)),
        makeBadge(appRec.status, 'info')
      );
      if (meta.isHistorical) badges.appendChild(makeBadge('Historical Only', 'warning'));
      top.append(h, badges);
      card.appendChild(top);

      const reasonP = document.createElement('p');
      reasonP.className = 'hub-program-summary';
      reasonP.textContent = meta.statusReason;
      card.appendChild(reasonP);

      if (meta.distinctProgramWarning) {
        const warnP = document.createElement('p');
        warnP.className = 'hub-program-status-reason';
        warnP.textContent = meta.distinctProgramWarning;
        card.appendChild(warnP);
      }

      const links = document.createElement('div');
      links.className = 'hub-card-actions';
      for (const [href, lbl] of [
        [meta.officialUrl, 'Official Website ↗'],
        [meta.timelineUrl, 'Official Timeline ↗'],
        [meta.eligibilityUrl, 'Eligibility Source ↗'],
        [meta.organizationsDirectoryUrl, 'Organizations Directory ↗'],
      ]) {
        const a = makeExternalLink(href, lbl, 'hub-source-ref-link');
        if (a) links.appendChild(a);
      }
      card.appendChild(links);

      const facts = document.createElement('dl');
      facts.className = 'hub-beginner-facts';
      for (const [dtText, ddText] of [
        ['Organizer', meta.organizer],
        ['Program Year', String(meta.year)],
        ['Last Verified (Official Catalog)', meta.lastVerified || 'Unavailable'],
        ['Your Application Status (User Recorded)', appRec.status],
      ]) {
        const row = document.createElement('div');
        row.className = 'hub-beginner-fact';
        const dt = document.createElement('dt');
        dt.textContent = dtText;
        const dd = document.createElement('dd');
        dd.textContent = ddText;
        row.append(dt, dd);
        facts.appendChild(row);
      }
      card.appendChild(facts);

      const eligH = document.createElement('h3');
      eligH.className = 'hub-program-col-title';
      eligH.textContent = 'Official Eligibility Information';
      card.appendChild(eligH);
      if (meta.eligibility.length > 0) {
        const ul = document.createElement('ul');
        ul.className = 'hub-program-list';
        for (const item of meta.eligibility) {
          const li = document.createElement('li');
          li.textContent = item;
          ul.appendChild(li);
        }
        card.appendChild(ul);
      } else {
        const p = document.createElement('p');
        p.className = 'hub-program-status-reason';
        p.textContent = meta.eligibilityNote;
        card.appendChild(p);
      }

      if (meta.milestones.length > 0) {
        const msH = document.createElement('h3');
        msH.className = 'hub-program-col-title';
        msH.textContent = 'Official Timeline Milestones';
        const ul = document.createElement('ul');
        ul.className = 'hub-program-list';
        for (const m of meta.milestones) {
          const li = document.createElement('li');
          li.textContent = `${m.phase}: ${m.window}`;
          ul.appendChild(li);
        }
        card.append(msH, ul);
      }

      // User Preparation Notes (strictly separated from official facts)
      const notesForm = document.createElement('form');
      notesForm.className = 'hub-workspace-form';
      const notesArea = makeTextInput(
        notesForm,
        'workspace-program-notes',
        'Student Preparation Notes (User Recorded)',
        progNotes,
        { multiline: true, rows: 3, placeholder: 'Track your eligibility checks, questions, or prep plan for this program & year' }
      );
      const saveNotesBtn = document.createElement('button');
      saveNotesBtn.type = 'submit';
      saveNotesBtn.id = 'btn-workspace-save-notes';
      saveNotesBtn.className = 'btn btn-primary btn-sm';
      saveNotesBtn.textContent = 'Save Preparation Notes';
      notesForm.appendChild(saveNotesBtn);
      notesForm.addEventListener(
        'submit',
        (e) => {
          e.preventDefault();
          const res = activeWorkspaceStore.upsertProgramNotes(pKey, year, notesArea.value);
          appFeedback = res.ok ? `Saved preparation notes for ${meta.shortName}.` : res.error;
          appFeedbackIsError = !res.ok;
          renderApplicationsTab();
        },
        { signal }
      );
      card.appendChild(notesForm);
      wrap.appendChild(card);
      contentHost.appendChild(wrap);
      return;
    }

    if (state.appSubTab === 'orgs') {
      const card = document.createElement('section');
      card.className = 'hub-program-overview-card';
      card.dataset.workspaceOrgs = meta.id;
      const h = document.createElement('h2');
      h.className = 'hub-program-title';
      h.textContent = `Saved Organizations — ${meta.shortName} (${savedOrgs.length})`;
      const noteP = document.createElement('p');
      noteP.className = 'hub-program-status-reason';
      noteP.textContent =
        'Research statuses are user-controlled. "Ready to Consider" never implies official program eligibility, acceptance, or current-season participation.';
      card.append(h, noteP);

      // Optional Save from loaded snapshot directory for this exact program & year (0 API calls)
      const dirEntries = isSnapshotsLoaded()
        ? getEffectiveEntries(year).filter((e) => (e.programKey || e.program) === pKey)
        : [];
      if (dirEntries.length > 0) {
        const addRow = document.createElement('form');
        addRow.className = 'hub-filter-controls';
        const pickSel = makeSelect(
          'workspace-org-picker',
          `Add ${meta.shortName} org from official snapshot`,
          dirEntries.slice(0, 200).map((e) => ({ value: e.id, label: e.name })),
          dirEntries[0].id,
          addRow
        );
        const addBtn = document.createElement('button');
        addBtn.type = 'submit';
        addBtn.id = 'btn-workspace-add-org';
        addBtn.className = 'btn btn-primary btn-sm';
        addBtn.textContent = 'Save Organization';
        addRow.appendChild(addBtn);
        addRow.addEventListener(
          'submit',
          (e) => {
            e.preventDefault();
            const entry = dirEntries.find((x) => x.id === pickSel.value);
            if (!entry) return;
            const res = activeWorkspaceStore.saveOrg({
              programKey: pKey,
              year,
              orgId: entry.orgId || entry.id,
              orgName: entry.name,
              officialEvidenceUrl: entry.sourceUrl || entry.officialUrl || '',
              seasonStatus: entry.seasonStatus || SEASON_STATUS.UNKNOWN,
              isHistorical: entry.seasonStatus === SEASON_STATUS.HISTORICAL,
              repositories: (entry.representativeRepos || []).map((r) => r.fullName).filter(Boolean),
              technologies: entry.languages || [],
            });
            appFeedback = res.ok ? `Saved ${entry.name} to ${meta.shortName}.` : res.error;
            appFeedbackIsError = !res.ok;
            renderApplicationsTab();
          },
          { signal }
        );
        card.appendChild(addRow);
      } else if (meta.status === WORKSPACE_PROGRAM_STATUSES.NOT_PUBLISHED || !isSnapshotsLoaded()) {
        const p = document.createElement('p');
        p.className = 'hub-program-status-reason';
        p.textContent = `No official ${meta.shortName} organization roster is loaded yet. Open Organization Profiles in Organizations & Repos to save organizations from published cohorts.`;
        card.appendChild(p);
      }

      if (savedOrgs.length === 0) {
        const emptyHost = document.createElement('div');
        card.appendChild(emptyHost);
        renderHubEmptyState(emptyHost, {
          kind: 'empty',
          badgeLabel: 'No saved orgs',
          title: `No organizations saved for ${meta.shortName}`,
          description: 'Select an organization above or click "Save to Program Applications" inside any Organization Profile.',
          primaryAction: {
            label: 'Browse Organizations',
            variant: 'primary',
            onClick: () => {
              state.tab = 'orgs';
              syncUrl();
              renderActiveTab();
            },
          },
          signal,
        });
      } else {
        const contribRecords = activeRecordsStore.load().records || [];
        const pathwayAll = activePathwayStore.loadAll().issues || {};
        const hasProfile = hasConfiguredSkillProfile(studentSkillProfile);
        const ul = document.createElement('ul');
        ul.className = 'hub-profile-checklist';
        for (const org of savedOrgs) {
          const liveEntry = dirEntries.find((e) => (e.orgId || e.id) === org.orgId) || null;
          const liveMatch =
            liveEntry && hasProfile
              ? matchOrganizationWithProfile(liveEntry, studentSkillProfile, {
                  analysisData: liveEntry.primaryRepoFullName ? getCachedRepoData(liveEntry.primaryRepoFullName) : null,
                })
              : null;
          const orgContribs = contribRecords.filter(
            (r) => r.orgName?.toLowerCase() === org.orgName.toLowerCase() && (r.programKey || 'general') === org.programKey
          );
          const orgRepoSet = new Set((org.repositories || []).map((r) => String(r).toLowerCase()));
          const orgPathwayEntries = Object.entries(pathwayAll).filter(([issueKey]) => {
            const repoPart = String(issueKey).split('#')[0].toLowerCase();
            return orgRepoSet.has(repoPart);
          });
          const pathwayStepsDone = orgPathwayEntries.reduce(
            (sum, [, rec]) => sum + (Array.isArray(rec?.completedSteps) ? rec.completedSteps.length : 0),
            0
          );
          const pathwaySummary =
            orgPathwayEntries.length > 0
              ? `${pathwayStepsDone} personal step(s) completed across ${orgPathwayEntries.length} issue(s) (${orgPathwayEntries.map(([k]) => k).join(', ')}) — personal checklist only, not verified repository readiness.`
              : 'No personal pathway steps started yet (personal checklist only — not verified repository readiness).';

          const li = document.createElement('li');
          li.className = 'hub-profile-check-item';
          li.dataset.savedOrgId = org.id;
          const head = document.createElement('div');
          head.className = 'hub-profile-check-head';
          const st = document.createElement('strong');
          st.textContent = org.orgName;
          head.append(
            st,
            makeBadge(`${org.programKey.toUpperCase()} ${org.year}`, 'info'),
            makeBadge(org.researchStatus, org.researchStatus === 'Ready to Consider' ? 'nominal' : org.researchStatus === 'Not Pursuing' ? 'critical' : 'default')
          );
          if (org.isHistorical) head.appendChild(makeBadge('Historical Cohort', 'warning'));
          if (liveMatch) head.appendChild(makeBadge(`Match: ${liveMatch.classification}`, skillMatchTone(liveMatch.classification)));

          const dl = document.createElement('dl');
          dl.className = 'hub-beginner-facts';
          for (const [k, v] of [
            ['Repositories', org.repositories.join(', ') || 'None listed'],
            ['Technologies', org.technologies.join(', ') || 'Unavailable'],
            ['Contributions (Tracked)', orgContribs.length > 0 ? `${orgContribs.length} record(s)` : 'None recorded'],
            ['Pathway Progress (Personal Checklist)', pathwaySummary],
            ['Docs / Suitability', liveEntry?.assessment ? `${liveEntry.assessment.documentationReadiness?.rating || 'Unknown'} docs · ${liveEntry.assessment.difficulty || 'Unknown'}` : 'Inspect profile for live assessment'],
            ['Why Selected', org.whySelected],
            ['Projects of Interest', org.projectsOfInterest.join(', ')],
            ['Tech to Learn', org.techToLearn.join(', ')],
            ['Open Questions', org.researchQuestions],
            ['Research Notes', org.researchNotes],
          ]) {
            if (!v) continue;
            const row = document.createElement('div');
            row.className = 'hub-beginner-fact';
            const dt = document.createElement('dt');
            dt.textContent = k;
            const dd = document.createElement('dd');
            dd.textContent = v;
            row.append(dt, dd);
            dl.appendChild(row);
          }

          li.append(head, dl);
          const evLink = makeExternalLink(org.officialEvidenceUrl, 'Official Participation Source ↗', 'hub-source-ref-link');
          if (evLink) li.appendChild(evLink);

          if (appEditingOrgId === org.id) {
            const ef = document.createElement('form');
            ef.className = 'hub-workspace-form';
            const repoDraftList = Array.isArray(appEditingOrgRepos) ? appEditingOrgRepos : [...(org.repositories || [])];
            const stSel = makeSelect(
              `ws-org-status-${org.orgId}`,
              'Research Status (User-Controlled)',
              ORG_RESEARCH_STATUSES.map((s) => ({ value: s, label: s })),
              org.researchStatus,
              ef
            );
            // Editable canonical repositories list (add / edit / remove)
            const repoFieldset = document.createElement('fieldset');
            repoFieldset.className = 'hub-skill-fieldset';
            const repoLeg = document.createElement('legend');
            repoLeg.textContent = 'Tracked Repositories (owner/repo)';
            repoFieldset.appendChild(repoLeg);
            const repoInputs = [];
            const captureRepoDraft = () => repoInputs.map((i) => i.value.trim());
            repoDraftList.forEach((repoSlug, rIdx) => {
              const row = document.createElement('div');
              row.className = 'hub-card-actions';
              const rInp = document.createElement('input');
              rInp.type = 'text';
              rInp.className = 'hub-input';
              rInp.dataset.wsOrgRepoIndex = String(rIdx);
              rInp.setAttribute('aria-label', `Repository ${rIdx + 1}`);
              rInp.value = repoSlug;
              rInp.placeholder = 'owner/repo';
              repoInputs.push(rInp);
              const rmRepoBtn = document.createElement('button');
              rmRepoBtn.type = 'button';
              rmRepoBtn.className = 'btn btn-secondary btn-sm';
              rmRepoBtn.dataset.wsOrgRemoveRepo = String(rIdx);
              rmRepoBtn.textContent = 'Remove';
              rmRepoBtn.addEventListener('click', () => {
                const curList = captureRepoDraft();
                curList.splice(rIdx, 1);
                appEditingOrgRepos = curList;
                renderApplicationsTab();
              }, { signal });
              row.append(rInp, rmRepoBtn);
              repoFieldset.appendChild(row);
            });
            const addRepoRow = document.createElement('div');
            addRepoRow.className = 'hub-card-actions';
            const newRepoInp = document.createElement('input');
            newRepoInp.type = 'text';
            newRepoInp.id = `ws-org-new-repo-${org.orgId}`;
            newRepoInp.className = 'hub-input';
            newRepoInp.placeholder = 'Add repository (owner/repo)';
            const addRepoBtn = document.createElement('button');
            addRepoBtn.type = 'button';
            addRepoBtn.className = 'btn btn-secondary btn-sm';
            addRepoBtn.dataset.wsOrgAddRepo = org.id;
            addRepoBtn.textContent = '+ Add Repo';
            addRepoBtn.addEventListener('click', () => {
              const val = newRepoInp.value.trim();
              if (!val) return;
              if (!REPO_SLUG_RE.test(val)) {
                appFeedback = `Invalid repository reference "${val}". Use canonical owner/repo format.`;
                appFeedbackIsError = true;
                renderApplicationsTab();
                return;
              }
              const curList = captureRepoDraft();
              if (!curList.some((r) => r.toLowerCase() === val.toLowerCase())) {
                curList.push(val);
              }
              appEditingOrgRepos = curList;
              appFeedback = '';
              renderApplicationsTab();
            }, { signal });
            addRepoRow.append(newRepoInp, addRepoBtn);
            repoFieldset.appendChild(addRepoRow);
            ef.appendChild(repoFieldset);

            const whyIn = makeTextInput(ef, `ws-org-why-${org.orgId}`, 'Why selected', org.whySelected);
            const projIn = makeTextInput(ef, `ws-org-proj-${org.orgId}`, 'Projects of interest (comma-separated)', org.projectsOfInterest.join(', '));
            const techIn = makeTextInput(ef, `ws-org-tech-${org.orgId}`, 'Technologies to learn (comma-separated)', org.techToLearn.join(', '));
            const qIn = makeTextInput(ef, `ws-org-q-${org.orgId}`, 'Questions requiring research', org.researchQuestions, { multiline: true, rows: 2 });
            const notesIn = makeTextInput(ef, `ws-org-notes-${org.orgId}`, 'Research notes', org.researchNotes, { multiline: true, rows: 2 });
            const act = document.createElement('div');
            act.className = 'hub-card-actions';
            const sv = document.createElement('button');
            sv.type = 'submit';
            sv.className = 'btn btn-primary btn-sm';
            sv.textContent = 'Save Research';
            const cn = document.createElement('button');
            cn.type = 'button';
            cn.className = 'btn btn-secondary btn-sm';
            cn.textContent = 'Cancel';
            cn.addEventListener('click', () => {
              appEditingOrgId = '';
              appEditingOrgRepos = null;
              renderApplicationsTab();
            }, { signal });
            act.append(sv, cn);
            ef.appendChild(act);
            ef.addEventListener(
              'submit',
              (e) => {
                e.preventDefault();
                const reposToSave = captureRepoDraft().filter(Boolean);
                if (newRepoInp.value.trim()) reposToSave.push(newRepoInp.value.trim());
                const res = activeWorkspaceStore.updateOrg(org.id, {
                  researchStatus: stSel.value,
                  repositories: reposToSave,
                  whySelected: whyIn.value,
                  projectsOfInterest: projIn.value.split(',').map((s) => s.trim()).filter(Boolean),
                  techToLearn: techIn.value.split(',').map((s) => s.trim()).filter(Boolean),
                  researchQuestions: qIn.value,
                  researchNotes: notesIn.value,
                });
                if (!res.ok) {
                  appEditingOrgRepos = reposToSave;
                  appFeedback = res.error;
                  appFeedbackIsError = true;
                  renderApplicationsTab();
                  return;
                }
                appEditingOrgId = '';
                appEditingOrgRepos = null;
                appFeedback = `Updated research for ${org.orgName}.`;
                appFeedbackIsError = false;
                renderApplicationsTab();
              },
              { signal }
            );
            li.appendChild(ef);
          } else {
            const act = document.createElement('div');
            act.className = 'hub-card-actions';
            const edBtn = document.createElement('button');
            edBtn.type = 'button';
            edBtn.className = 'btn btn-secondary btn-sm';
            edBtn.dataset.editSavedOrg = org.id;
            edBtn.textContent = 'Edit Research';
            edBtn.addEventListener('click', () => {
              appEditingOrgId = org.id;
              appEditingOrgRepos = [...(org.repositories || [])];
              renderApplicationsTab();
            }, { signal });
            act.appendChild(edBtn);
            if (liveEntry) {
              const profBtn = document.createElement('button');
              profBtn.type = 'button';
              profBtn.className = 'btn btn-secondary btn-sm';
              profBtn.textContent = 'Open Org Profile';
              profBtn.addEventListener('click', () => {
                state.year = year;
                state.selectedOrgId = liveEntry.id;
                state.tab = 'orgs';
                syncUrl();
                renderActiveTab();
              }, { signal });
              act.appendChild(profBtn);
            }
            const rmBtn = document.createElement('button');
            rmBtn.type = 'button';
            rmBtn.className = 'btn btn-secondary btn-sm';
            rmBtn.dataset.removeSavedOrg = org.id;
            rmBtn.textContent = 'Remove';
            rmBtn.addEventListener('click', () => {
              const res = activeWorkspaceStore.removeOrg(org.id);
              appFeedback = res.ok ? `Removed ${org.orgName} from workspace (backup saved).` : res.error;
              appFeedbackIsError = !res.ok;
              renderApplicationsTab();
            }, { signal });
            act.appendChild(rmBtn);
            li.appendChild(act);
          }
          ul.appendChild(li);
        }
        card.appendChild(ul);
      }
      wrap.appendChild(card);
      contentHost.appendChild(wrap);
      return;
    }

    if (state.appSubTab === 'ideas') {
      const card = document.createElement('section');
      card.className = 'hub-program-overview-card';
      card.dataset.workspaceIdeas = meta.id;
      const top = document.createElement('div');
      top.className = 'hub-program-top-row';
      const h = document.createElement('h2');
      h.className = 'hub-program-title';
      h.textContent = `Project Idea Tracker — ${meta.shortName} (${projectIdeas.length})`;
      const newBtn = document.createElement('button');
      newBtn.type = 'button';
      newBtn.id = 'btn-workspace-new-idea';
      newBtn.className = 'btn btn-primary btn-sm';
      newBtn.textContent = appShowIdeaForm && !appEditingIdeaId ? 'Close Form' : '+ Add Project Idea';
      newBtn.addEventListener('click', () => {
        if (appShowIdeaForm && !appEditingIdeaId) appShowIdeaForm = false;
        else { appEditingIdeaId = ''; appShowIdeaForm = true; }
        renderApplicationsTab();
      }, { signal });
      top.append(h, newBtn);
      const disc = document.createElement('p');
      disc.className = 'hub-program-status-reason';
      disc.textContent =
        'Official project ideas require an official source URL. Personal ideas are clearly separated and never treated as official program opportunities.';
      card.append(top, disc);

      if (appShowIdeaForm) {
        const editing = appEditingIdeaId ? projectIdeas.find((i) => i.id === appEditingIdeaId) : null;
        const f = document.createElement('form');
        f.id = 'workspace-idea-form';
        f.className = 'hub-workspace-form hub-filter-controls';
        const titleIn = makeTextInput(f, 'idea-title-input', 'Project title *', editing?.title, { required: true });
        const orgSel = makeSelect(
          'idea-org-select',
          `Saved ${meta.shortName} organization (optional)`,
          [{ value: '', label: 'No organization linked' }, ...savedOrgs.map((o) => ({ value: o.orgId, label: o.orgName }))],
          editing?.orgId && savedOrgs.some((o) => o.orgId === editing.orgId) ? editing.orgId : '',
          f
        );
        const orgIn = makeTextInput(f, 'idea-org-input', 'Organization name (manual if unlinked)', editing?.orgName);
        orgSel.addEventListener('change', () => {
          const picked = savedOrgs.find((o) => o.orgId === orgSel.value);
          if (picked) {
            orgIn.value = picked.orgName;
            orgIn.disabled = true;
          } else {
            orgIn.disabled = false;
          }
        }, { signal });
        if (orgSel.value) orgIn.disabled = true;
        const typeSel = makeSelect(
          'idea-source-type',
          'Source classification',
          [
            { value: 'official', label: 'Official Program Idea (source URL required)' },
            { value: 'personal', label: 'Personal Project Idea' },
          ],
          editing?.sourceType || 'personal',
          f
        );
        const urlIn = makeTextInput(f, 'idea-url-input', 'Official source URL', editing?.officialSourceUrl, { placeholder: 'https://...' });
        const descIn = makeTextInput(f, 'idea-desc-input', 'Original description (from source)', editing?.originalDescription, { multiline: true, rows: 2 });
        const reqIn = makeTextInput(f, 'idea-req-input', 'Technical requirements', editing?.technicalRequirements, { multiline: true, rows: 2 });
        const skillsIn = makeTextInput(f, 'idea-skills-input', 'Expected skills (comma-separated)', editing?.expectedSkills?.join(', '));
        const diffSel = makeSelect(
          'idea-diff-select',
          'Difficulty (only if evidence supports)',
          [
            { value: '', label: 'Unknown / Not stated' },
            { value: 'Easy', label: 'Easy' },
            { value: 'Medium', label: 'Medium' },
            { value: 'Hard', label: 'Hard' },
          ],
          editing?.difficulty || '',
          f
        );
        const diffEvIn = makeTextInput(f, 'idea-diff-ev', 'Difficulty evidence note', editing?.difficultyEvidence);
        const intSel = makeSelect(
          'idea-interest-select',
          'Interest status',
          PROJECT_INTEREST_STATUSES.map((s) => ({ value: s, label: s })),
          editing?.interestStatus || 'Interested',
          f
        );
        const resSel = makeSelect(
          'idea-research-select',
          'Research status',
          PROJECT_RESEARCH_STATUSES.map((s) => ({ value: s, label: s })),
          editing?.researchStatus || 'Not Started',
          f
        );
        const notesIn = makeTextInput(f, 'idea-notes-input', 'Student notes (user-added)', editing?.studentNotes, { multiline: true, rows: 2 });
        const act = document.createElement('div');
        act.className = 'hub-card-actions';
        const sv = document.createElement('button');
        sv.type = 'submit';
        sv.id = 'btn-idea-save';
        sv.className = 'btn btn-primary btn-sm';
        sv.textContent = editing ? 'Update Idea' : 'Save Idea';
        const cn = document.createElement('button');
        cn.type = 'button';
        cn.className = 'btn btn-secondary btn-sm';
        cn.textContent = 'Cancel';
        cn.addEventListener('click', () => { appShowIdeaForm = false; appEditingIdeaId = ''; renderApplicationsTab(); }, { signal });
        act.append(sv, cn);
        f.appendChild(act);
        f.addEventListener('submit', (e) => {
          e.preventDefault();
          const pickedOrg = savedOrgs.find((o) => o.orgId === orgSel.value) || null;
          const payload = {
            programKey: pKey,
            year,
            title: titleIn.value,
            orgId: pickedOrg ? pickedOrg.orgId : '',
            orgName: pickedOrg ? pickedOrg.orgName : orgIn.value,
            sourceType: typeSel.value,
            officialSourceUrl: urlIn.value,
            isHistorical: meta.isHistorical,
            originalDescription: descIn.value,
            technicalRequirements: reqIn.value,
            expectedSkills: skillsIn.value.split(',').map((s) => s.trim()).filter(Boolean),
            difficulty: diffSel.value,
            difficultyEvidence: diffEvIn.value,
            interestStatus: intSel.value,
            researchStatus: resSel.value,
            studentNotes: notesIn.value,
          };
          const res = editing
            ? activeWorkspaceStore.updateProjectIdea(editing.id, payload)
            : activeWorkspaceStore.addProjectIdea(payload);
          if (!res.ok) {
            appFeedback = res.error;
            appFeedbackIsError = true;
          } else {
            appShowIdeaForm = false;
            appEditingIdeaId = '';
            appFeedback = editing ? `Updated project idea "${res.idea.title}".` : `Saved project idea "${res.idea.title}".`;
            appFeedbackIsError = false;
          }
          renderApplicationsTab();
        }, { signal });
        card.appendChild(f);
      }

      if (projectIdeas.length === 0) {
        if (!appShowIdeaForm) {
          const emptyHost = document.createElement('div');
          card.appendChild(emptyHost);
          renderHubEmptyState(emptyHost, {
            kind: 'empty',
            badgeLabel: 'No ideas saved',
            title: `No project ideas tracked for ${meta.shortName}`,
            description: 'Save verified project ideas from official ideas lists or track personal brainstorming notes separately.',
            primaryAction: {
              label: '+ Add Project Idea',
              variant: 'primary',
              onClick: () => { appShowIdeaForm = true; appEditingIdeaId = ''; renderApplicationsTab(); },
            },
            signal,
          });
        }
      } else {
        const ul = document.createElement('ul');
        ul.className = 'hub-profile-checklist';
        for (const idea of projectIdeas) {
          const li = document.createElement('li');
          li.className = 'hub-profile-check-item';
          li.dataset.projectIdeaId = idea.id;
          const head = document.createElement('div');
          head.className = 'hub-profile-check-head';
          const st = document.createElement('strong');
          st.textContent = idea.title;
          head.append(
            st,
            makeBadge(idea.sourceType === 'official' ? 'Official Source' : 'Personal Idea', idea.sourceType === 'official' ? 'nominal' : 'info'),
            makeBadge(idea.interestStatus, 'default'),
            makeBadge(idea.researchStatus, 'default')
          );
          if (idea.isHistorical) head.appendChild(makeBadge('Historical Idea', 'warning'));
          li.appendChild(head);
          const dl = document.createElement('dl');
          dl.className = 'hub-beginner-facts';
          for (const [k, v] of [
            ['Organization', idea.orgName || 'Unspecified'],
            ['Original Description', idea.originalDescription],
            ['Technical Requirements', idea.technicalRequirements],
            ['Expected Skills', idea.expectedSkills.join(', ')],
            ['Difficulty', idea.difficulty ? `${idea.difficulty}${idea.difficultyEvidence ? ` (${idea.difficultyEvidence})` : ''}` : 'Not stated / unavailable'],
            ['Student Notes (User-Added)', idea.studentNotes],
          ]) {
            if (!v) continue;
            const row = document.createElement('div');
            row.className = 'hub-beginner-fact';
            const dt = document.createElement('dt');
            dt.textContent = k;
            const dd = document.createElement('dd');
            dd.textContent = v;
            row.append(dt, dd);
            dl.appendChild(row);
          }
          li.appendChild(dl);
          const srcLink = makeExternalLink(idea.officialSourceUrl, 'Official Idea Source ↗', 'hub-source-ref-link');
          if (srcLink) li.appendChild(srcLink);
          const act = document.createElement('div');
          act.className = 'hub-card-actions';
          const propBtn = document.createElement('button');
          propBtn.type = 'button';
          propBtn.className = 'btn btn-primary btn-sm';
          propBtn.textContent = 'Start Proposal Draft';
          propBtn.addEventListener('click', () => {
            const res = activeWorkspaceStore.createProposal({
              programKey: pKey,
              year,
              orgId: idea.orgId,
              orgName: idea.orgName,
              projectIdeaId: idea.id,
              name: idea.title,
              sections: { title: idea.title, references: idea.officialSourceUrl || '' },
            });
            if (res.ok) {
              appActiveProposalId = res.proposal.id;
              state.appSubTab = 'proposals';
              appFeedback = `Created proposal draft from "${idea.title}". Write your own technical sections.`;
              appFeedbackIsError = false;
              syncUrl();
            } else {
              appFeedback = res.error;
              appFeedbackIsError = true;
            }
            renderApplicationsTab();
          }, { signal });
          const edBtn = document.createElement('button');
          edBtn.type = 'button';
          edBtn.className = 'btn btn-secondary btn-sm';
          edBtn.textContent = 'Edit';
          edBtn.addEventListener('click', () => { appEditingIdeaId = idea.id; appShowIdeaForm = true; renderApplicationsTab(); }, { signal });
          act.append(propBtn, edBtn);
          if (appConfirmDeleteIdeaId === idea.id) {
            const cf = document.createElement('button');
            cf.type = 'button';
            cf.className = 'btn btn-primary btn-sm';
            cf.textContent = 'Confirm Delete';
            cf.addEventListener('click', () => {
              const res = activeWorkspaceStore.deleteProjectIdea(idea.id);
              appConfirmDeleteIdeaId = '';
              appFeedback = res.ok ? `Deleted project idea "${idea.title}".` : res.error;
              appFeedbackIsError = !res.ok;
              renderApplicationsTab();
            }, { signal });
            const cn = document.createElement('button');
            cn.type = 'button';
            cn.className = 'btn btn-secondary btn-sm';
            cn.textContent = 'Cancel';
            cn.addEventListener('click', () => { appConfirmDeleteIdeaId = ''; renderApplicationsTab(); }, { signal });
            act.append(cf, cn);
          } else {
            const dlBtn = document.createElement('button');
            dlBtn.type = 'button';
            dlBtn.className = 'btn btn-secondary btn-sm';
            dlBtn.textContent = 'Delete';
            dlBtn.addEventListener('click', () => { appConfirmDeleteIdeaId = idea.id; renderApplicationsTab(); }, { signal });
            act.appendChild(dlBtn);
          }
          li.appendChild(act);
          ul.appendChild(li);
        }
        card.appendChild(ul);
      }
      wrap.appendChild(card);
      contentHost.appendChild(wrap);
      return;
    }

    if (state.appSubTab === 'checklist') {
      const card = document.createElement('section');
      card.className = 'hub-program-overview-card';
      card.dataset.workspaceChecklist = meta.id;
      const doneSet = new Set(checklistBucket.completedIds || []);
      const h = document.createElement('h2');
      h.className = 'hub-program-title';
      h.textContent = `Application Preparation Checklist — ${meta.shortName}`;
      const note = document.createElement('p');
      note.className = 'hub-program-status-reason';
      note.textContent = 'Manually completed items track personal preparation only — never official verification or selection guarantee.';
      card.append(h, note);

      for (const stage of PREPARATION_STAGES) {
        const sec = document.createElement('fieldset');
        sec.className = 'hub-skill-fieldset';
        const leg = document.createElement('legend');
        leg.textContent = stage.title;
        sec.appendChild(leg);
        const ul = document.createElement('ul');
        ul.className = 'hub-pathway-stage-list';
        const stageItems = [
          ...stage.items,
          ...(checklistBucket.customItems || []).filter((c) => c.stageId === stage.id),
        ];
        for (const item of stageItems) {
          const checked = doneSet.has(item.id);
          const li = document.createElement('li');
          li.className = checked ? 'hub-pathway-stage is-complete' : 'hub-pathway-stage';
          const lbl = document.createElement('label');
          lbl.className = 'hub-pathway-stage-label';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = checked;
          cb.dataset.checklistItem = item.id;
          cb.addEventListener('change', () => {
            activeWorkspaceStore.toggleChecklistItem(pKey, year, item.id, cb.checked);
            renderApplicationsTab();
          }, { signal });
          const sp = document.createElement('span');
          sp.className = 'hub-pathway-stage-copy';
          sp.textContent = item.isCustom ? `${item.label} (Personal item)` : item.label;
          lbl.append(cb, sp);
          li.appendChild(lbl);
          if (item.isCustom) {
            const rm = document.createElement('button');
            rm.type = 'button';
            rm.className = 'btn btn-secondary btn-sm';
            rm.textContent = 'Remove';
            rm.addEventListener('click', () => {
              activeWorkspaceStore.removeCustomChecklistItem(pKey, year, item.id);
              renderApplicationsTab();
            }, { signal });
            li.appendChild(rm);
          }
          ul.appendChild(li);
        }
        sec.appendChild(ul);
        card.appendChild(sec);
      }

      const customForm = document.createElement('form');
      customForm.className = 'hub-filter-controls hub-workspace-form';
      const stageSel = makeSelect(
        'checklist-custom-stage',
        'Stage for personal item',
        PREPARATION_STAGES.map((s) => ({ value: s.id, label: s.title })),
        PREPARATION_STAGES[0].id,
        customForm
      );
      const itemIn = makeTextInput(customForm, 'checklist-custom-input', 'Add personal checklist item', '', { placeholder: 'e.g., Ask mentor clarifying question in forum' });
      const addCustomBtn = document.createElement('button');
      addCustomBtn.type = 'submit';
      addCustomBtn.id = 'btn-checklist-add-custom';
      addCustomBtn.className = 'btn btn-secondary btn-sm';
      addCustomBtn.textContent = '+ Add Item';
      customForm.appendChild(addCustomBtn);
      customForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const res = activeWorkspaceStore.addCustomChecklistItem(pKey, year, stageSel.value, itemIn.value);
        appFeedback = res.ok ? 'Added personal checklist item.' : res.error;
        appFeedbackIsError = !res.ok;
        renderApplicationsTab();
      }, { signal });

      const notesForm = document.createElement('form');
      notesForm.className = 'hub-workspace-form';
      const notesIn = makeTextInput(notesForm, 'checklist-notes-input', 'Checklist notes', checklistBucket.notes, { multiline: true, rows: 3 });
      const svNotes = document.createElement('button');
      svNotes.type = 'submit';
      svNotes.className = 'btn btn-primary btn-sm';
      svNotes.textContent = 'Save Checklist Notes';
      notesForm.appendChild(svNotes);
      notesForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const res = activeWorkspaceStore.setChecklistNotes(pKey, year, notesIn.value);
        appFeedback = res.ok ? 'Saved checklist notes.' : res.error;
        appFeedbackIsError = !res.ok;
        renderApplicationsTab();
      }, { signal });

      card.append(customForm, notesForm);
      wrap.appendChild(card);
      contentHost.appendChild(wrap);
      return;
    }

    if (state.appSubTab === 'proposals') {
      const card = document.createElement('section');
      card.className = 'hub-program-overview-card';
      card.dataset.workspaceProposals = meta.id;
      const top = document.createElement('div');
      top.className = 'hub-program-top-row';
      const h = document.createElement('h2');
      h.className = 'hub-program-title';
      h.textContent = `Proposal Workspace — ${meta.shortName} (${proposals.length})`;
      const newDraftBtn = document.createElement('button');
      newDraftBtn.type = 'button';
      newDraftBtn.id = 'btn-proposal-new';
      newDraftBtn.className = 'btn btn-primary btn-sm';
      newDraftBtn.textContent = '+ New Draft';
      newDraftBtn.addEventListener('click', () => {
        if (!flushBeforeLeaveProposal()) return;
        const res = activeWorkspaceStore.createProposal({ programKey: pKey, year, name: `${meta.shortName} Draft ${proposals.length + 1}` });
        if (res.ok) {
          appActiveProposalId = res.proposal.id;
          appConfirmRestoreVersionId = '';
          proposalEditSeq = 0;
          proposalSavedSeq = 0;
          proposalSaveStatus = 'saved';
          proposalSaveError = '';
          appFeedback = 'Created blank proposal draft. Write your own content.';
          appFeedbackIsError = false;
        } else {
          appFeedback = res.error;
          appFeedbackIsError = true;
        }
        renderApplicationsTab();
      }, { signal });
      top.append(h, newDraftBtn);
      card.appendChild(top);

      if (proposals.length === 0) {
        clearProposalAutosaveTimer();
        proposalEditorDraft = null;
        const emptyHost = document.createElement('div');
        card.appendChild(emptyHost);
        renderHubEmptyState(emptyHost, {
          kind: 'empty',
          badgeLabel: 'No drafts yet',
          title: `Create a proposal draft for ${meta.shortName}`,
          description: 'Draft sections manually, save versions, run deterministic completeness checks, and export Markdown or JSON.',
          primaryAction: {
            label: '+ New Draft',
            variant: 'primary',
            onClick: () => newDraftBtn.click(),
          },
          signal,
        });
        wrap.appendChild(card);
        contentHost.appendChild(wrap);
        return;
      }

      const active = proposals.find((p) => p.id === appActiveProposalId) || proposals[0];
      if (appActiveProposalId !== active.id) {
        proposalEditSeq = 0;
        proposalSavedSeq = 0;
        if (proposalSaveStatus !== 'failed') proposalSaveStatus = 'saved';
      }
      appActiveProposalId = active.id;
      const linkedIdea = active.projectIdeaId ? projectIdeas.find((i) => i.id === active.projectIdeaId) || null : null;

      // Draft selector row
      const pickBar = document.createElement('div');
      pickBar.className = 'hub-card-actions';
      for (const prop of proposals) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = prop.id === active.id ? 'preset-chip active hub-workspace-subtab' : 'preset-chip hub-workspace-subtab';
        b.dataset.selectProposalId = prop.id;
        b.textContent = prop.name;
        b.addEventListener('click', () => {
          if (prop.id === active.id) return;
          if (!flushBeforeLeaveProposal()) return;
          appActiveProposalId = prop.id;
          appRenameProposalDraft = '';
          appConfirmDeleteProposalId = '';
          appConfirmRestoreVersionId = '';
          proposalEditSeq = 0;
          proposalSavedSeq = 0;
          proposalSaveStatus = 'saved';
          proposalSaveError = '';
          renderApplicationsTab();
        }, { signal });
        pickBar.appendChild(b);
      }
      card.appendChild(pickBar);

      // Rename / Duplicate / Version / Preview / Delete actions
      const metaActions = document.createElement('div');
      metaActions.className = 'hub-filter-controls hub-workspace-form';
      const nameIn = makeTextInput(metaActions, 'proposal-rename-input', 'Draft name', appRenameProposalDraft || active.name);
      const actRow = document.createElement('div');
      actRow.className = 'hub-card-actions';
      const renBtn = document.createElement('button');
      renBtn.type = 'button';
      renBtn.className = 'btn btn-secondary btn-sm';
      renBtn.textContent = 'Rename';
      renBtn.addEventListener('click', () => {
        if (!flushBeforeLeaveProposal()) return;
        const res = activeWorkspaceStore.updateProposal(active.id, { name: nameIn.value });
        appRenameProposalDraft = '';
        appFeedback = res.ok ? 'Renamed proposal draft.' : res.error;
        appFeedbackIsError = !res.ok;
        renderApplicationsTab();
      }, { signal });
      const dupBtn = document.createElement('button');
      dupBtn.type = 'button';
      dupBtn.id = 'btn-proposal-duplicate';
      dupBtn.className = 'btn btn-secondary btn-sm';
      dupBtn.textContent = 'Duplicate';
      dupBtn.addEventListener('click', () => {
        if (!flushBeforeLeaveProposal()) return;
        const res = activeWorkspaceStore.duplicateProposal(active.id);
        if (res.ok) appActiveProposalId = res.proposal.id;
        appFeedback = res.ok ? `Duplicated as "${res.proposal.name}".` : res.error;
        appFeedbackIsError = !res.ok;
        renderApplicationsTab();
      }, { signal });
      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.id = 'btn-proposal-preview-toggle';
      prevBtn.className = 'btn btn-secondary btn-sm';
      prevBtn.textContent = appShowProposalPreview ? 'Hide Preview' : 'Preview Proposal';
      prevBtn.addEventListener('click', () => {
        if (!flushBeforeLeaveProposal()) return;
        appShowProposalPreview = !appShowProposalPreview;
        renderApplicationsTab();
      }, { signal });
      const ctxBtn = document.createElement('button');
      ctxBtn.type = 'button';
      ctxBtn.id = 'btn-proposal-import-context';
      ctxBtn.className = 'btn btn-secondary btn-sm';
      ctxBtn.textContent = 'Attach Repology Context';
      ctxBtn.addEventListener('click', () => {
        if (!flushBeforeLeaveProposal()) return;
        const recs = activeRecordsStore.load().records || [];
        const lState = activeLearningStore.load();
        const ms = buildLearningMilestones({
          exploredRepos: lState.exploredRepos || [],
          records: recs,
          activity: activeActivityStore.load().events || [],
          pathwayIssues: activePathwayStore.loadAll().issues || {},
        });
        const importedContext = {
          capturedAt: new Date(nowFn()).toISOString(),
          skillSummary: summarizeSkillProfile(studentSkillProfile) || 'No skill profile saved',
          contributions: recs.map((r) => `${r.repoFullName}${r.prNumber ? ` PR #${r.prNumber}` : ''} (${r.evidenceCategory} · ${r.userStatus})`).slice(0, 12),
          learningGoals: (lState.goals || []).map((g) => `${g.skill}: ${g.description} [${g.status}]`).slice(0, 10),
          milestones: ms.map((m) => `${m.type}: ${m.summary} [${m.evidenceCategory}]`).slice(0, 10),
        };
        const res = activeWorkspaceStore.updateProposal(active.id, { importedContext });
        appFeedback = res.ok
          ? 'Attached optional supporting context separately from your written proposal sections.'
          : res.error;
        appFeedbackIsError = !res.ok;
        renderApplicationsTab();
      }, { signal });
      actRow.append(renBtn, dupBtn, prevBtn, ctxBtn);

      if (appConfirmDeleteProposalId === active.id) {
        const unsavedWarn = hasUnsavedProposalChanges();
        const cf = document.createElement('button');
        cf.type = 'button';
        cf.className = 'btn btn-primary btn-sm';
        cf.textContent = unsavedWarn ? 'Discard Unsaved & Confirm Delete' : 'Confirm Delete';
        cf.addEventListener('click', () => {
          resetUnsavedProposalState();
          const res = activeWorkspaceStore.deleteProposal(active.id);
          appConfirmDeleteProposalId = '';
          appActiveProposalId = '';
          appFeedback = res.ok ? `Deleted draft "${active.name}" (backup saved).` : res.error;
          appFeedbackIsError = !res.ok;
          renderApplicationsTab();
        }, { signal });
        const cn = document.createElement('button');
        cn.type = 'button';
        cn.className = 'btn btn-secondary btn-sm';
        cn.textContent = 'Cancel';
        cn.addEventListener('click', () => { appConfirmDeleteProposalId = ''; renderApplicationsTab(); }, { signal });
        actRow.append(cf, cn);
      } else {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-secondary btn-sm';
        delBtn.textContent = 'Delete Draft';
        delBtn.addEventListener('click', () => {
          if (hasUnsavedProposalChanges()) {
            snapshotUnsavedProposalBeforeRerender();
            appFeedback = 'Warning: this draft has unsaved changes that will be lost if deleted.';
            appFeedbackIsError = true;
          }
          appConfirmDeleteProposalId = active.id;
          renderApplicationsTab();
        }, { signal });
        actRow.appendChild(delBtn);
      }
      metaActions.appendChild(actRow);
      card.appendChild(metaActions);

      // 11-Section Proposal Editor Form
      const editorForm = document.createElement('form');
      editorForm.id = 'workspace-proposal-editor';
      editorForm.className = 'hub-workspace-form';
      const editorDraftOverride =
        proposalUnsavedDraftOverride && proposalUnsavedDraftOverride.draftId === active.id
          ? proposalUnsavedDraftOverride
          : null;
      const orgSel = makeSelect(
        'proposal-org-link',
        'Linked organization (optional)',
        [{ value: '', label: 'None linked' }, ...savedOrgs.map((o) => ({ value: o.orgId, label: o.orgName }))],
        editorDraftOverride ? editorDraftOverride.orgId : (active.orgId || ''),
        editorForm
      );
      const ideaSel = makeSelect(
        'proposal-idea-link',
        'Linked project idea (optional)',
        [{ value: '', label: 'None linked' }, ...projectIdeas.map((i) => ({ value: i.id, label: i.title }))],
        editorDraftOverride ? editorDraftOverride.projectIdeaId : (active.projectIdeaId || ''),
        editorForm
      );
      const sectionInputs = {};
      for (const sec of PROPOSAL_SECTIONS) {
        sectionInputs[sec.key] = makeTextInput(
          editorForm,
          `proposal-sec-${sec.key}`,
          sec.label,
          editorDraftOverride ? (editorDraftOverride.sections?.[sec.key] || '') : (active.sections?.[sec.key] || ''),
          { multiline: sec.key !== 'title', rows: sec.key === 'title' ? undefined : 3, placeholder: sec.placeholder }
        );
      }
      const saveStatusHost = document.createElement('span');
      saveStatusHost.id = 'proposal-autosave-status';
      saveStatusHost.setAttribute('role', 'status');
      saveStatusHost.setAttribute('aria-live', 'polite');
      const saveRow = document.createElement('div');
      saveRow.className = 'hub-card-actions';
      const saveDraftBtn = document.createElement('button');
      saveDraftBtn.type = 'submit';
      saveDraftBtn.id = 'btn-proposal-save';
      saveDraftBtn.className = 'btn btn-primary btn-sm';
      saveDraftBtn.textContent = 'Save Draft';
      const saveVerBtn = document.createElement('button');
      saveVerBtn.type = 'button';
      saveVerBtn.id = 'btn-proposal-save-version';
      saveVerBtn.className = 'btn btn-secondary btn-sm';
      saveVerBtn.textContent = 'Save Version Snapshot';
      const readSections = () => {
        const out = {};
        for (const sec of PROPOSAL_SECTIONS) out[sec.key] = sectionInputs[sec.key].value;
        return out;
      };
      const readProposalPayload = () => {
        const orgObj = savedOrgs.find((o) => o.orgId === orgSel.value);
        return {
          orgId: orgSel.value,
          orgName: orgObj?.orgName || active.orgName || '',
          projectIdeaId: ideaSel.value,
          sections: readSections(),
        };
      };
      let latestProposalRef = active;
      let latestMdText = '';
      let latestJsonText = '';
      const refreshDerivedProposalViews = (prop) => {
        latestProposalRef = prop;
        const curIdea = prop.projectIdeaId ? projectIdeas.find((i) => i.id === prop.projectIdeaId) || null : null;
        const nextRev = evaluateProposalCompleteness(prop, { projectIdea: curIdea });
        latestMdText = exportProposalMarkdown(prop, {
          programLabel: meta.shortName,
          orgName: prop.orgName,
          projectTitle: curIdea?.title || '',
        });
        latestJsonText = exportProposalJson(prop, {
          review: nextRev,
          programLabel: meta.shortName,
          orgName: prop.orgName,
          projectTitle: curIdea?.title || '',
        });
        const revSumEl = contentHost.querySelector('[data-proposal-review] > summary');
        if (revSumEl) {
          const naPart = nextRev.summaryCounts.notApplicableCount > 0 ? ` · ${nextRev.summaryCounts.notApplicableCount} n/a` : '';
          revSumEl.textContent = `Completeness Review (${nextRev.summaryCounts.completeCount} complete · ${nextRev.summaryCounts.missingCount} missing · ${nextRev.summaryCounts.attentionCount} needs attention${naPart})`;
        }
        const prevMdEl = contentHost.querySelector('[data-proposal-preview-md]');
        if (prevMdEl) prevMdEl.textContent = latestMdText;
        const jsonPreEl = contentHost.querySelector('[data-proposal-export-json]');
        if (jsonPreEl) jsonPreEl.textContent = latestJsonText;
      };
      const editorCtrl = {
        draftId: active.id,
        readPayload: readProposalPayload,
        onAfterSave: refreshDerivedProposalViews,
      };
      proposalEditorDraft = editorCtrl;
      const onEditorMutate = () => scheduleProposalAutosave(editorCtrl);
      orgSel.addEventListener('change', onEditorMutate, { signal });
      ideaSel.addEventListener('change', onEditorMutate, { signal });
      for (const sec of PROPOSAL_SECTIONS) {
        sectionInputs[sec.key].addEventListener('input', onEditorMutate, { signal });
      }
      editorForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const res = flushProposalAutosave({ force: true });
        appFeedback = res.ok ? `Saved proposal draft "${res.proposal.name}".` : `Save Failed: ${res.error}`;
        appFeedbackIsError = !res.ok;
        renderApplicationsTab();
      }, { signal });
      saveVerBtn.addEventListener('click', () => {
        const flushed = flushProposalAutosave({ force: true });
        if (!flushed.ok) {
          appFeedback = `Save Failed: ${flushed.error} Version snapshot was not created.`;
          appFeedbackIsError = true;
          renderApplicationsTab();
          return;
        }
        const res = activeWorkspaceStore.saveProposalVersion(active.id);
        appFeedback = res.ok ? `Saved snapshot ${res.version.label}.` : res.error;
        appFeedbackIsError = !res.ok;
        renderApplicationsTab();
      }, { signal });
      saveRow.append(saveDraftBtn, saveVerBtn, saveStatusHost);
      editorForm.appendChild(saveRow);
      card.appendChild(editorForm);

      // Imported supporting context (strictly separated)
      if (active.importedContext) {
        const ctxDet = document.createElement('details');
        ctxDet.className = 'hub-meta-details';
        ctxDet.dataset.proposalImportedContext = 'true';
        const ctxSum = document.createElement('summary');
        ctxSum.className = 'hub-meta-details-summary';
        ctxSum.textContent = 'Imported Supporting Context (Separate from manually written proposal text)';
        const ctxBody = document.createElement('div');
        ctxBody.className = 'hub-beginner-details-body';
        const p1 = document.createElement('p');
        p1.className = 'hub-program-status-reason';
        p1.textContent = `Skills snapshot: ${active.importedContext.skillSummary}`;
        const p2 = document.createElement('p');
        p2.className = 'hub-program-status-reason';
        p2.textContent = `Contributions: ${active.importedContext.contributions?.join(' · ') || 'None'}`;
        const p3 = document.createElement('p');
        p3.className = 'hub-program-status-reason';
        p3.textContent = `Goals (intentions only): ${active.importedContext.learningGoals?.join(' · ') || 'None'}`;
        ctxBody.append(p1, p2, p3);
        ctxDet.append(ctxSum, ctxBody);
        card.appendChild(ctxDet);
      }

      // Deterministic Completeness Review (zero quality scores/percentages)
      const review = evaluateProposalCompleteness(active, { projectIdea: linkedIdea });
      const revCard = document.createElement('details');
      revCard.className = 'hub-meta-details';
      revCard.open = true;
      revCard.dataset.proposalReview = 'true';
      const revSum = document.createElement('summary');
      revSum.className = 'hub-meta-details-summary';
      const initNaPart = review.summaryCounts.notApplicableCount > 0 ? ` · ${review.summaryCounts.notApplicableCount} n/a` : '';
      revSum.textContent = `Completeness Review (${review.summaryCounts.completeCount} complete · ${review.summaryCounts.missingCount} missing · ${review.summaryCounts.attentionCount} needs attention${initNaPart})`;
      const revBody = document.createElement('div');
      revBody.className = 'hub-beginner-details-body';
      const revDisc = document.createElement('p');
      revDisc.className = 'hub-program-status-reason';
      revDisc.textContent = review.disclaimer;
      const revUl = document.createElement('ul');
      revUl.className = 'hub-profile-checklist';
      for (const fItem of review.findings) {
        const li = document.createElement('li');
        li.className = 'hub-profile-check-item';
        const hd = document.createElement('div');
        hd.className = 'hub-profile-check-head';
        const st = document.createElement('strong');
        st.textContent = fItem.area;
        hd.append(st, makeBadge(fItem.status, reviewFindingTone(fItem.status)));
        const ex = document.createElement('p');
        ex.className = 'hub-program-status-reason';
        ex.textContent = fItem.explanation;
        li.append(hd, ex);
        revUl.appendChild(li);
      }
      revBody.append(revDisc, revUl);
      revCard.append(revSum, revBody);
      card.appendChild(revCard);

      // Exports: Markdown & JSON (dynamically updated on autosave)
      latestMdText = exportProposalMarkdown(latestProposalRef, {
        programLabel: meta.shortName,
        orgName: latestProposalRef.orgName,
        projectTitle: linkedIdea?.title || '',
      });
      latestJsonText = exportProposalJson(latestProposalRef, {
        review,
        programLabel: meta.shortName,
        orgName: latestProposalRef.orgName,
        projectTitle: linkedIdea?.title || '',
      });
      const expRow = document.createElement('div');
      expRow.className = 'hub-card-actions';
      const mdBtn = document.createElement('button');
      mdBtn.type = 'button';
      mdBtn.id = 'btn-proposal-export-md';
      mdBtn.className = 'btn btn-secondary btn-sm';
      mdBtn.textContent = 'Download Markdown';
      mdBtn.addEventListener('click', () => {
        if (!flushBeforeLeaveProposal()) return;
        const ok = downloadText(`${active.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'proposal'}.md`, latestMdText, 'text/markdown');
        appFeedback = ok ? 'Exported proposal Markdown file.' : 'Markdown preview ready below.';
        appFeedbackIsError = false;
        renderApplicationsTab();
      }, { signal });
      const jsonBtn = document.createElement('button');
      jsonBtn.type = 'button';
      jsonBtn.id = 'btn-proposal-export-json';
      jsonBtn.className = 'btn btn-secondary btn-sm';
      jsonBtn.textContent = 'Download JSON';
      jsonBtn.addEventListener('click', () => {
        if (!flushBeforeLeaveProposal()) return;
        const ok = downloadText(`${active.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'proposal'}.json`, latestJsonText, 'application/json');
        appFeedback = ok ? 'Exported proposal JSON file.' : 'JSON preview ready below.';
        appFeedbackIsError = false;
        renderApplicationsTab();
      }, { signal });
      expRow.append(mdBtn, jsonBtn);
      card.appendChild(expRow);

      if (appShowProposalPreview) {
        const prevPre = document.createElement('pre');
        prevPre.className = 'hub-pathway-cmd';
        prevPre.dataset.proposalPreviewMd = 'true';
        prevPre.textContent = latestMdText;
        card.appendChild(prevPre);
      }

      const jsonDet = document.createElement('details');
      jsonDet.className = 'hub-meta-details';
      const jsonSum = document.createElement('summary');
      jsonSum.className = 'hub-meta-details-summary';
      jsonSum.textContent = 'View exportable Proposal JSON';
      const jsonPre = document.createElement('pre');
      jsonPre.className = 'hub-pathway-cmd';
      jsonPre.dataset.proposalExportJson = 'true';
      jsonPre.textContent = latestJsonText;
      jsonDet.append(jsonSum, jsonPre);
      card.appendChild(jsonDet);

      if (active.versions?.length > 0) {
        const vDet = document.createElement('details');
        vDet.className = 'hub-meta-details';
        const vSum = document.createElement('summary');
        vSum.className = 'hub-meta-details-summary';
        vSum.textContent = `Saved Versions (${active.versions.length})`;
        const vUl = document.createElement('ul');
        vUl.className = 'hub-profile-checklist';
        for (const ver of active.versions) {
          const li = document.createElement('li');
          li.className = 'hub-profile-check-item';
          const r = document.createElement('div');
          r.className = 'hub-profile-check-head';
          const st = document.createElement('strong');
          st.textContent = `${ver.label} (${ver.savedAt.slice(0, 10)})`;
          r.appendChild(st);
          if (appConfirmRestoreVersionId === ver.id) {
            const cf = document.createElement('button');
            cf.type = 'button';
            cf.className = 'btn btn-primary btn-sm';
            cf.dataset.confirmRestoreVersion = ver.id;
            cf.textContent = 'Discard Unsaved & Confirm Restore';
            cf.addEventListener('click', () => {
              resetUnsavedProposalState();
              appConfirmRestoreVersionId = '';
              const res = activeWorkspaceStore.restoreProposalVersion(active.id, ver.id);
              appFeedback = res.ok ? `Restored draft content from ${ver.label}.` : res.error;
              appFeedbackIsError = !res.ok;
              renderApplicationsTab();
            }, { signal });
            const cn = document.createElement('button');
            cn.type = 'button';
            cn.className = 'btn btn-secondary btn-sm';
            cn.textContent = 'Cancel';
            cn.addEventListener('click', () => { appConfirmRestoreVersionId = ''; renderApplicationsTab(); }, { signal });
            r.append(cf, cn);
          } else {
            const rb = document.createElement('button');
            rb.type = 'button';
            rb.className = 'btn btn-secondary btn-sm';
            rb.dataset.restoreVersionId = ver.id;
            rb.textContent = 'Restore';
            rb.addEventListener('click', () => {
              if (hasUnsavedProposalChanges()) {
                snapshotUnsavedProposalBeforeRerender();
                appFeedback = `Warning: unsaved changes will be replaced if you restore ${ver.label}.`;
                appFeedbackIsError = true;
                appConfirmRestoreVersionId = ver.id;
                renderApplicationsTab();
                return;
              }
              const res = activeWorkspaceStore.restoreProposalVersion(active.id, ver.id);
              appFeedback = res.ok ? `Restored draft content from ${ver.label}.` : res.error;
              appFeedbackIsError = !res.ok;
              renderApplicationsTab();
            }, { signal });
            r.appendChild(rb);
          }
          li.appendChild(r);
          vUl.appendChild(li);
        }
        vDet.append(vSum, vUl);
        card.appendChild(vDet);
      }

      wrap.appendChild(card);
      contentHost.appendChild(wrap);
      renderProposalSaveBadge(proposalSaveStatus, proposalSaveError);
      return;
    }

    // Sub-tab 6: Deadlines & Application Status
    const card = document.createElement('section');
    card.className = 'hub-program-overview-card';
    card.dataset.workspaceDeadlines = meta.id;
    const h = document.createElement('h2');
    h.className = 'hub-program-title';
    h.textContent = `Deadlines & Application Tracker — ${meta.shortName}`;
    card.appendChild(h);

    const offH = document.createElement('h3');
    offH.className = 'hub-program-col-title';
    offH.textContent = 'Official Deadlines (Read-Only)';
    card.appendChild(offH);
    if (meta.officialDeadlines.length === 0) {
      const p = document.createElement('p');
      p.className = 'hub-program-status-reason';
      p.textContent = 'Official deadline unavailable from published program sources. Do not treat estimated or prior-year dates as official.';
      card.appendChild(p);
    } else {
      const ul = document.createElement('ul');
      ul.className = 'hub-program-list';
      for (const od of meta.officialDeadlines) {
        const li = document.createElement('li');
        li.textContent = `[Official] ${od.label}: ${formatDeadlineDisplay(od.endDate, { isOfficial: true })}`;
        ul.appendChild(li);
      }
      card.appendChild(ul);
    }

    const appForm = document.createElement('form');
    appForm.id = 'workspace-application-form';
    appForm.className = 'hub-workspace-form hub-filter-controls';
    const statusSel = makeSelect(
      'app-status-select',
      'Application status (User Recorded)',
      APPLICATION_STATUSES.map((s) => ({ value: s, label: s })),
      appRec.status,
      appForm
    );
    const propSel = makeSelect(
      'app-proposal-select',
      'Linked proposal draft',
      [{ value: '', label: 'None linked' }, ...proposals.map((p) => ({ value: p.id, label: p.name }))],
      appRec.linkedProposalId || '',
      appForm
    );
    const propDlIn = makeTextInput(appForm, 'app-prop-deadline', 'Personal proposal target (YYYY-MM-DD)', appRec.proposalDeadline, { placeholder: '2027-03-25' });
    const persDlIn = makeTextInput(appForm, 'app-personal-deadline', 'Personal prep deadline (YYYY-MM-DD)', appRec.personalDeadline, { placeholder: '2027-03-10' });
    const revDateIn = makeTextInput(appForm, 'app-review-date', 'Review date (YYYY-MM-DD)', appRec.reviewDate);
    const subDateIn = makeTextInput(appForm, 'app-submission-date', 'Submission date (YYYY-MM-DD)', appRec.submissionDate);
    const notesIn = makeTextInput(appForm, 'app-notes', 'Application notes', appRec.notes, { multiline: true, rows: 2 });
    const saveAppBtn = document.createElement('button');
    saveAppBtn.type = 'submit';
    saveAppBtn.id = 'btn-app-save';
    saveAppBtn.className = 'btn btn-primary btn-sm';
    saveAppBtn.textContent = 'Save Application Record';
    appForm.appendChild(saveAppBtn);
    appForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const res = activeWorkspaceStore.upsertApplication(pKey, year, {
        status: statusSel.value,
        linkedProposalId: propSel.value,
        proposalDeadline: propDlIn.value,
        personalDeadline: persDlIn.value,
        reviewDate: revDateIn.value,
        submissionDate: subDateIn.value,
        notes: notesIn.value,
      });
      appFeedback = res.ok
        ? `Saved application record (${res.application.status} · User Recorded).`
        : res.error;
      appFeedbackIsError = !res.ok;
      renderApplicationsTab();
    }, { signal });
    const trustNote = document.createElement('p');
    trustNote.className = 'hub-program-status-reason';
    trustNote.textContent = 'Accepted, Rejected, and Submitted statuses are user-recorded unless explicitly verified by an official source. Repology never infers acceptance from GitHub contributions.';
    card.append(appForm, trustNote);

    const remH = document.createElement('h3');
    remH.className = 'hub-program-col-title';
    remH.textContent = `Personal Reminders (${reminders.length})`;
    card.appendChild(remH);
    const remForm = document.createElement('form');
    remForm.id = 'workspace-reminder-form';
    remForm.className = 'hub-workspace-form hub-filter-controls';
    const remTitle = makeTextInput(remForm, 'rem-title-input', 'Reminder title *', '', { required: true });
    const remDate = makeTextInput(remForm, 'rem-date-input', 'Due date * (YYYY-MM-DD)', '', { placeholder: '2027-03-01', required: true });
    const remNote = makeTextInput(remForm, 'rem-note-input', 'Note (optional)', '');
    const addRemBtn = document.createElement('button');
    addRemBtn.type = 'submit';
    addRemBtn.id = 'btn-rem-add';
    addRemBtn.className = 'btn btn-secondary btn-sm';
    addRemBtn.textContent = '+ Add Reminder';
    remForm.appendChild(addRemBtn);
    remForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const res = activeWorkspaceStore.addReminder({ programKey: pKey, year, title: remTitle.value, dueDate: remDate.value, note: remNote.value });
      appFeedback = res.ok ? 'Added personal reminder (not an official deadline).' : res.error;
      appFeedbackIsError = !res.ok;
      renderApplicationsTab();
    }, { signal });
    card.appendChild(remForm);
    if (reminders.length > 0) {
      const ul = document.createElement('ul');
      ul.className = 'hub-profile-checklist';
      for (const rem of reminders) {
        const li = document.createElement('li');
        li.className = 'hub-profile-check-item';
        const row = document.createElement('div');
        row.className = 'hub-profile-check-head';
        const st = document.createElement('strong');
        st.textContent = rem.title;
        row.append(st, makeBadge(formatDeadlineDisplay(rem.dueDate), 'info'), makeBadge('User Reminder', 'default'));
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'btn btn-secondary btn-sm';
        rm.textContent = 'Delete';
        rm.addEventListener('click', () => {
          activeWorkspaceStore.deleteReminder(rem.id);
          renderApplicationsTab();
        }, { signal });
        row.appendChild(rm);
        li.appendChild(row);
        if (rem.note) {
          const np = document.createElement('p');
          np.className = 'hub-program-status-reason';
          np.textContent = rem.note;
          li.appendChild(np);
        }
        ul.appendChild(li);
      }
      card.appendChild(ul);
    }

    wrap.appendChild(card);
    contentHost.appendChild(wrap);
  }

  function renderActiveTab({ focusTabId = '' } = {}) {
    contentHost.setAttribute('aria-labelledby', `beginner-tab-${state.tab}`);
    renderTabBar({ focusTabId });
    renderSkillBanner();
    if (state.selectedIssueId && state.tab !== 'profile') renderPathwayView();
    else if (state.tab === 'contributions') renderContributionsTab();
    else if (state.tab === 'learning') renderLearningTab();
    else if (state.tab === 'applications') renderApplicationsTab();
    else if (state.tab === 'profile') renderSkillProfileTab();
    else if (state.tab === 'issues') renderIssuesTab();
    else if (state.tab === 'pinned') renderPinnedTab();
    else if (state.selectedOrgId) renderProfileView();
    else renderOrgsTab();
  }

  renderActiveTab();

  shell.registerCleanup(() => {
    if (proposalEditorDraft) flushProposalAutosave({ silent: true });
    clearProposalAutosaveTimer();
    proposalEditorDraft = null;
    cancelProfileRequest();
    cancelIssueRequest();
    cancelPathwayRequest();
    viewAbort.abort();
  });

  return () => {
    if (proposalEditorDraft) flushProposalAutosave({ silent: true });
    clearProposalAutosaveTimer();
    proposalEditorDraft = null;
    cancelProfileRequest();
    cancelIssueRequest();
    cancelPathwayRequest();
    viewAbort.abort();
  };
}
