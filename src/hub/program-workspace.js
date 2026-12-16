/**
 * Product Enhancement Phase 5: Open Source Program Application & Proposal Workspace.
 * Pure deterministic logic + versioned localStorage (`repology_program_workspace_v1`).
 * Zero AI APIs, zero LLMs, zero opaque scores/percentages, zero fabricated deadlines/ideas/outcomes.
 */

import { PROGRAM_PRESETS } from './programs-catalog.js';
import { SEASON_STATUS } from './beginner-discovery.js';
import { EVIDENCE_CATEGORIES } from './contribution-tracking.js';
import { sanitizeExternalUrl } from '../core/formatters.js';

export const WORKSPACE_STORAGE_KEY = 'repology_program_workspace_v1';
export const WORKSPACE_BACKUP_KEY = 'repology_program_workspace_backup_v1';
export const WORKSPACE_SCHEMA_VERSION = 1;

export const WORKSPACE_PROGRAM_KEYS = Object.freeze(['gsoc', 'gssoc']);
export const WORKSPACE_YEARS = Object.freeze([2027, 2026]);

export const WORKSPACE_PROGRAM_STATUSES = Object.freeze({
  NOT_PUBLISHED: 'Not Published',
  ANNOUNCED: 'Announced',
  APPLICATIONS_OPEN: 'Applications Open',
  APPLICATIONS_CLOSED: 'Applications Closed',
  HISTORICAL: 'Historical',
  UNAVAILABLE: 'Unavailable',
});

export const ORG_RESEARCH_STATUSES = Object.freeze([
  'Shortlisted',
  'Researching',
  'Contribution Started',
  'Ready to Consider',
  'Not Pursuing',
]);
const ORG_RESEARCH_SET = new Set(ORG_RESEARCH_STATUSES);

export const PROJECT_INTEREST_STATUSES = Object.freeze([
  'Interested',
  'Researching',
  'Shortlisted',
  'Not Interested',
]);
const PROJECT_INTEREST_SET = new Set(PROJECT_INTEREST_STATUSES);

export const PROJECT_RESEARCH_STATUSES = Object.freeze([
  'Not Started',
  'Researching',
  'Ready for Proposal',
  'Paused',
  'Dropped',
]);
const PROJECT_RESEARCH_SET = new Set(PROJECT_RESEARCH_STATUSES);

export const APPLICATION_STATUSES = Object.freeze([
  'Not Started',
  'Preparing',
  'Drafting',
  'Ready for Personal Review',
  'Submitted',
  'Withdrawn',
  'Outcome Unavailable',
  'Accepted',
  'Rejected',
]);
const APPLICATION_STATUS_SET = new Set(APPLICATION_STATUSES);

export const REVIEW_FINDING_STATUSES = Object.freeze({
  COMPLETE: 'Complete',
  NEEDS_ATTENTION: 'Needs Attention',
  MISSING: 'Missing',
  NOT_APPLICABLE: 'Not Applicable',
  INSUFFICIENT: 'Insufficient Information',
});

export const PREPARATION_STAGES = Object.freeze([
  Object.freeze({
    id: 'program-understanding',
    title: 'Program Understanding',
    items: Object.freeze([
      { id: 'pu-guidelines', label: 'Read official program guidelines.' },
      { id: 'pu-eligibility', label: 'Understand eligibility requirements.' },
      { id: 'pu-timeline', label: 'Verify application timeline from official source.' },
      { id: 'pu-expectations', label: 'Understand program expectations and time commitment.' },
    ]),
  }),
  Object.freeze({
    id: 'org-research',
    title: 'Organization Research',
    items: Object.freeze([
      { id: 'or-orgs', label: 'Research selected organizations.' },
      { id: 'or-repos', label: 'Explore relevant repositories.' },
      { id: 'or-contrib', label: 'Read contribution guidelines.' },
      { id: 'or-reqs', label: 'Understand project requirements.' },
      { id: 'or-tech', label: 'Identify technologies to learn.' },
    ]),
  }),
  Object.freeze({
    id: 'contrib-prep',
    title: 'Contribution Preparation',
    items: Object.freeze([
      { id: 'cp-issues', label: 'Explore suitable beginner issues.' },
      { id: 'cp-pathways', label: 'Complete relevant preparation pathways.' },
      { id: 'cp-records', label: 'Record actual contributions.' },
      { id: 'cp-workflow', label: "Understand the organization's development workflow." },
    ]),
  }),
  Object.freeze({
    id: 'proposal-prep',
    title: 'Proposal Preparation',
    items: Object.freeze([
      { id: 'pp-idea', label: 'Select a project idea.' },
      { id: 'pp-scope', label: 'Understand its scope.' },
      { id: 'pp-reqs', label: 'Identify technical requirements.' },
      { id: 'pp-existing', label: 'Research existing implementations.' },
      { id: 'pp-milestones', label: 'Define milestones.' },
      { id: 'pp-risks', label: 'Identify risks and dependencies.' },
    ]),
  }),
  Object.freeze({
    id: 'final-prep',
    title: 'Final Preparation',
    items: Object.freeze([
      { id: 'fp-review', label: 'Review the proposal.' },
      { id: 'fp-reqs', label: 'Check official submission requirements.' },
      { id: 'fp-deadline', label: 'Verify the submission deadline.' },
      { id: 'fp-status', label: 'Record the submission status.' },
    ]),
  }),
]);

const DEFAULT_CHECKLIST_ITEM_IDS = new Set(
  PREPARATION_STAGES.flatMap((s) => s.items.map((i) => i.id))
);
const PREP_STAGE_ID_SET = new Set(PREPARATION_STAGES.map((s) => s.id));

export const PROPOSAL_SECTIONS = Object.freeze([
  Object.freeze({ key: 'title', label: 'Title', placeholder: 'Concise project proposal title' }),
  Object.freeze({ key: 'abstract', label: 'Abstract', placeholder: 'Brief summary of what you propose and why it matters' }),
  Object.freeze({ key: 'problemStatement', label: 'Problem Statement', placeholder: 'Current limitation or problem grounded in repository/program evidence' }),
  Object.freeze({ key: 'proposedSolution', label: 'Proposed Solution', placeholder: 'Overview of the solution and explicit in-scope vs out-of-scope boundaries' }),
  Object.freeze({ key: 'technicalApproach', label: 'Technical Approach', placeholder: 'Architecture, APIs, data flow, and technical prerequisites' }),
  Object.freeze({ key: 'skillsExperience', label: 'Relevant Skills and Experience', placeholder: 'Skills and genuine past work relevant to this project' }),
  Object.freeze({ key: 'implementationPlan', label: 'Implementation Plan', placeholder: 'Step-by-step sequence of modules or tasks to implement' }),
  Object.freeze({ key: 'milestonesTimeline', label: 'Milestones and Timeline', placeholder: 'Weekly or phase milestones with concrete deliverables and dates' }),
  Object.freeze({ key: 'testingStrategy', label: 'Testing Strategy', placeholder: 'Unit, integration, edge-case, or manual verification plan' }),
  Object.freeze({ key: 'risksMitigation', label: 'Risks and Mitigation', placeholder: 'Technical risks, dependencies, unknowns, and fallback plans' }),
  Object.freeze({ key: 'references', label: 'References', placeholder: 'Official ideas page, repository files, docs, or related PRs/issues' }),
]);

const SECTION_KEYS = PROPOSAL_SECTIONS.map((s) => s.key);
const DATE_YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_NO_TZ_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/;
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const CANONICAL_REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?\/[A-Za-z0-9_.-]+$/;

function normalizeCanonicalRepos(list) {
  if (!Array.isArray(list)) return { ok: true, repos: [] };
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    const clean = cleanStr(String(raw || ''), 180);
    if (!clean) continue;
    if (!CANONICAL_REPO_RE.test(clean)) {
      return { ok: false, error: `Invalid repository reference "${clean}". Use canonical owner/repo format.` };
    }
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
      if (out.length >= 20) break;
    }
  }
  return { ok: true, repos: out };
}

function getDefaultStorage() {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function cleanStr(val, maxLen = 400) {
  if (typeof val !== 'string') return '';
  return val.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, maxLen);
}

function cleanLongText(val, maxLen = 12000) {
  if (typeof val !== 'string') return '';
  return val.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').slice(0, maxLen);
}

function cleanTags(list, maxItems = 20) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    const clean = cleanStr(String(raw || ''), 80);
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      out.push(clean);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

function normalizeProgramKey(key) {
  const k = String(key || '').trim().toLowerCase();
  return k === 'gsoc' || k === 'gssoc' ? k : '';
}

function normalizeYear(year) {
  const n = Number(year);
  return Number.isInteger(n) && n >= 2020 && n <= 2035 ? n : 0;
}

export function makeWorkspaceKey(programKey, year) {
  return `${normalizeProgramKey(programKey)}-${normalizeYear(year)}`;
}

/**
 * Validates HTTP(S) external URLs strictly using existing sanitizer.
 */
export function validateExternalUrl(raw) {
  const trimmed = cleanStr(raw, 600);
  if (!trimmed) return { ok: true, value: '' };
  const safe = sanitizeExternalUrl(trimmed, '');
  if (!safe) return { ok: false, error: 'URL must be a valid https:// or http:// link.' };
  return { ok: true, value: safe };
}

/**
 * Validates YYYY-MM-DD or full ISO-8601 timestamp with strict calendar rollover checks.
 */
export function validateDateInput(raw) {
  const s = cleanStr(raw, 40);
  if (!s) return { ok: true, value: '', kind: 'empty' };
  if (DATE_YMD_RE.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      return { ok: false, error: `Invalid calendar date: ${s}.` };
    }
    return { ok: true, value: s, kind: 'date' };
  }
  if (ISO_TS_RE.test(s)) {
    const [datePart] = s.split('T');
    const [y, m, d] = datePart.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      return { ok: false, error: `Invalid calendar date in timestamp: ${s}.` };
    }
    const ms = Date.parse(s);
    if (!Number.isFinite(ms)) return { ok: false, error: `Invalid ISO timestamp: ${s}.` };
    return { ok: true, value: s, kind: 'timestamp' };
  }
  if (ISO_NO_TZ_RE.test(s)) {
    return {
      ok: false,
      missingTimezone: true,
      error: `Timestamp "${s}" is missing a timezone offset (include Z or ±HH:MM).`,
    };
  }
  return { ok: false, error: 'Date must use YYYY-MM-DD or ISO-8601 (e.g. 2027-03-30T18:00:00Z).' };
}

/**
 * Formats an official or user-entered date/timestamp safely:
 * - Date-only values never invent a time or reinterpret as UTC.
 * - Timestamps with explicit timezone render in local browser time while preserving the original timestamp.
 * - Missing-timezone or invalid timestamps fail visibly without silent fallback to UTC.
 */
export function formatDeadlineDisplay(raw, { isOfficial = false, timeZone = undefined } = {}) {
  const trimmed = cleanStr(String(raw || ''), 40);
  if (!trimmed) return isOfficial ? 'Official deadline unavailable' : 'Not set';
  const check = validateDateInput(trimmed);
  if (!check.ok) {
    if (check.missingTimezone) {
      return `${trimmed} (timezone missing — cannot convert safely)`;
    }
    return `Invalid deadline (${trimmed})`;
  }
  if (check.kind === 'date') {
    return `${check.value} (date only — no time or timezone specified)`;
  }
  const ms = Date.parse(check.value);
  try {
    const opts = {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZoneName: 'short',
      ...(timeZone ? { timeZone } : {}),
    };
    const localFormatted = new Intl.DateTimeFormat(undefined, opts).format(new Date(ms));
    return `${localFormatted} (original: ${check.value})`;
  } catch {
    const utc = new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
    return `${utc} (original: ${check.value})`;
  }
}

/**
 * Resolves official program workspace metadata directly from `PROGRAM_PRESETS` without inventing dates/rules.
 */
export function resolveProgramWorkspaceMeta(
  programKey,
  year,
  { nowMs = Date.now(), presets = PROGRAM_PRESETS } = {}
) {
  const pKey = normalizeProgramKey(programKey);
  const numYear = normalizeYear(year);
  const id = `${pKey}-${numYear}`;
  const preset = (Array.isArray(presets) ? presets : []).find((p) => p && p.id === id) || null;

  if (!pKey || !numYear || !preset) {
    return {
      id,
      programKey: pKey || 'unknown',
      year: numYear || 0,
      name: pKey ? `${pKey.toUpperCase()} ${numYear || ''}`.trim() : 'Unknown Program',
      shortName: pKey ? `${pKey.toUpperCase()} ${numYear || ''}`.trim() : 'Unknown',
      organizer: 'Unavailable',
      status: WORKSPACE_PROGRAM_STATUSES.UNAVAILABLE,
      statusReason: 'Official program information is unavailable for this program/year selection.',
      isHistorical: false,
      officialUrl: '',
      timelineUrl: '',
      eligibilityUrl: '',
      applicationUrl: '',
      organizationsDirectoryUrl: '',
      eligibility: [],
      eligibilityNote: 'Eligibility details are unavailable from verified sources.',
      officialDeadlines: [],
      milestones: [],
      distinctProgramWarning: 'GSoC and GSSoC are strictly separate programs with distinct organizers and timelines.',
      lastVerified: '',
      sourceUrls: [],
    };
  }

  let status = WORKSPACE_PROGRAM_STATUSES.UNAVAILABLE;
  let statusReason = '';
  const contribWin = (preset.edition?.applicationWindows || []).find((w) => w.id === 'contributor-applications') || null;
  const orgWin = (preset.edition?.applicationWindows || []).find((w) => w.id === 'org-applications') || null;

  if (preset.isHistorical) {
    status = WORKSPACE_PROGRAM_STATUSES.HISTORICAL;
    statusReason = `Historical ${numYear} cohort archive only. Past participation and deadlines never carry over to future seasons.`;
  } else if (!preset.edition?.announced) {
    status = WORKSPACE_PROGRAM_STATUSES.NOT_PUBLISHED;
    statusReason = preset.unannouncedNotice || `Official ${numYear} dates and application details have not yet been published.`;
  } else if (contribWin?.startDate && contribWin?.endDate) {
    const startMs = Date.parse(contribWin.startDate);
    const endMs = Date.parse(contribWin.endDate);
    if (nowMs >= startMs && nowMs <= endMs) {
      status = WORKSPACE_PROGRAM_STATUSES.APPLICATIONS_OPEN;
      statusReason = `Contributor application window open per official ${preset.shortName} timeline.`;
    } else if (nowMs > endMs) {
      status = WORKSPACE_PROGRAM_STATUSES.APPLICATIONS_CLOSED;
      statusReason = `Contributor application window closed on ${formatDeadlineDisplay(contribWin.endDate, { isOfficial: true })}.`;
    } else {
      status = WORKSPACE_PROGRAM_STATUSES.ANNOUNCED;
      statusReason = preset.edition?.nextEditionStatus || `Official ${preset.shortName} edition announced; contributor applications have not opened yet.`;
    }
  } else {
    status = WORKSPACE_PROGRAM_STATUSES.ANNOUNCED;
    statusReason = preset.edition?.nextEditionStatus || `Official ${preset.shortName} edition announced; specific contributor window unavailable.`;
  }

  const officialDeadlines = [];
  if (orgWin?.endDate) {
    officialDeadlines.push({
      id: `${id}:org-window`,
      label: orgWin.label,
      startDate: orgWin.startDate || '',
      endDate: orgWin.endDate,
      sourceUrl: preset.timelineUrl || preset.officialUrl || '',
      isOfficial: true,
    });
  }
  if (contribWin?.endDate) {
    officialDeadlines.push({
      id: `${id}:contrib-window`,
      label: contribWin.label,
      startDate: contribWin.startDate || '',
      endDate: contribWin.endDate,
      sourceUrl: preset.timelineUrl || preset.officialUrl || '',
      isOfficial: true,
    });
  }

  return {
    id,
    programKey: preset.programKey,
    year: preset.year,
    name: preset.name,
    shortName: preset.shortName,
    organizer: preset.organizer,
    status,
    statusReason,
    isHistorical: Boolean(preset.isHistorical),
    officialUrl: sanitizeExternalUrl(preset.officialUrl || '', ''),
    timelineUrl: sanitizeExternalUrl(preset.timelineUrl || '', ''),
    eligibilityUrl: sanitizeExternalUrl(preset.eligibilityUrl || '', ''),
    applicationUrl: sanitizeExternalUrl(preset.applicationUrl || '', ''),
    organizationsDirectoryUrl: sanitizeExternalUrl(
      preset.organizationsDirectoryUrl || preset.pendingOrganizationsUrl || preset.archiveOrganizationsUrl || '',
      ''
    ),
    eligibility: Array.isArray(preset.eligibility) ? [...preset.eligibility] : [],
    eligibilityNote:
      preset.eligibility?.length > 0
        ? ''
        : preset.eligibilityUnavailableNote || 'Eligibility criteria are unavailable from official sources.',
    officialDeadlines,
    milestones: Array.isArray(preset.milestones) ? preset.milestones.map((m) => ({ ...m })) : [],
    distinctProgramWarning: preset.distinctProgramWarning || '',
    lastVerified: preset.lastVerified || '',
    sourceUrls: Array.isArray(preset.sourceUrls) ? [...preset.sourceUrls] : [],
  };
}

function emptyEnvelope() {
  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    updatedAt: null,
    programs: {},
    savedOrgs: [],
    projectIdeas: [],
    checklist: {},
    proposals: [],
    applications: {},
    reminders: [],
  };
}

function emptySections() {
  const out = {};
  for (const key of SECTION_KEYS) out[key] = '';
  return out;
}

function normalizeSections(raw) {
  const out = emptySections();
  if (!raw || typeof raw !== 'object') return out;
  for (const key of SECTION_KEYS) {
    out[key] = cleanLongText(raw[key], key === 'title' ? 240 : 12000);
  }
  return out;
}

function normalizeSavedOrg(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const programKey = normalizeProgramKey(raw.programKey);
  const year = normalizeYear(raw.year);
  const orgId = cleanStr(raw.orgId, 160);
  const orgName = cleanStr(raw.orgName, 160);
  if (!programKey || !year || !orgId || !orgName) return null;
  return {
    id: cleanStr(raw.id, 200) || `${programKey}:${year}:${orgId}`,
    programKey,
    year,
    orgId,
    orgName,
    officialEvidenceUrl: validateExternalUrl(raw.officialEvidenceUrl).value || '',
    seasonStatus: cleanStr(raw.seasonStatus, 40) || SEASON_STATUS.UNKNOWN,
    isHistorical: Boolean(raw.isHistorical),
    repositories: cleanTags(raw.repositories, 20),
    technologies: cleanTags(raw.technologies, 20),
    projectsOfInterest: cleanTags(raw.projectsOfInterest, 20),
    techToLearn: cleanTags(raw.techToLearn, 20),
    whySelected: cleanLongText(raw.whySelected, 2000),
    researchQuestions: cleanLongText(raw.researchQuestions, 2000),
    researchNotes: cleanLongText(raw.researchNotes, 4000),
    researchStatus: ORG_RESEARCH_SET.has(raw.researchStatus) ? raw.researchStatus : 'Researching',
    evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
    savedAt: cleanStr(raw.savedAt, 40),
    updatedAt: cleanStr(raw.updatedAt, 40),
  };
}

function normalizeProjectIdea(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = cleanStr(raw.id, 180);
  const programKey = normalizeProgramKey(raw.programKey);
  const year = normalizeYear(raw.year);
  const title = cleanStr(raw.title, 220);
  if (!id || !programKey || !year || !title) return null;
  const sourceType = raw.sourceType === 'official' ? 'official' : 'personal';
  const officialUrlCheck = validateExternalUrl(raw.officialSourceUrl);
  return {
    id,
    programKey,
    year,
    orgId: cleanStr(raw.orgId, 160),
    orgName: cleanStr(raw.orgName, 160),
    title,
    sourceType,
    isHistorical: Boolean(raw.isHistorical),
    officialSourceUrl: officialUrlCheck.ok ? officialUrlCheck.value : '',
    originalDescription: cleanLongText(raw.originalDescription, 4000),
    technicalRequirements: cleanLongText(raw.technicalRequirements, 2000),
    expectedSkills: cleanTags(raw.expectedSkills, 20),
    difficulty: ['Easy', 'Medium', 'Hard', ''].includes(cleanStr(raw.difficulty, 20)) ? cleanStr(raw.difficulty, 20) : '',
    difficultyEvidence: cleanStr(raw.difficultyEvidence, 300),
    studentNotes: cleanLongText(raw.studentNotes, 4000),
    interestStatus: PROJECT_INTEREST_SET.has(raw.interestStatus) ? raw.interestStatus : 'Interested',
    researchStatus: PROJECT_RESEARCH_SET.has(raw.researchStatus) ? raw.researchStatus : 'Not Started',
    createdAt: cleanStr(raw.createdAt, 40),
    updatedAt: cleanStr(raw.updatedAt, 40),
  };
}

function normalizeChecklistBucket(raw) {
  if (!raw || typeof raw !== 'object') {
    return { completedIds: [], customItems: [], notes: '' };
  }
  const customItems = Array.isArray(raw.customItems)
    ? raw.customItems
        .map((c) => {
          if (!c || typeof c !== 'object') return null;
          const id = cleanStr(c.id, 120);
          const label = cleanStr(c.label, 240);
          const stageId = PREP_STAGE_ID_SET.has(c.stageId) ? c.stageId : 'org-research';
          return id && label ? { id, stageId, label, isCustom: true } : null;
        })
        .filter(Boolean)
        .slice(0, 60)
    : [];
  const validIds = new Set([...DEFAULT_CHECKLIST_ITEM_IDS, ...customItems.map((c) => c.id)]);
  const completedIds = Array.isArray(raw.completedIds)
    ? [...new Set(raw.completedIds.map((id) => cleanStr(id, 120)).filter((id) => validIds.has(id)))]
    : [];
  return {
    completedIds,
    customItems,
    notes: cleanLongText(raw.notes, 4000),
  };
}

function normalizeProposal(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = cleanStr(raw.id, 180);
  const programKey = normalizeProgramKey(raw.programKey);
  const year = normalizeYear(raw.year);
  if (!id || !programKey || !year) return null;
  const sections = normalizeSections(raw.sections);
  const name = cleanStr(raw.name, 160) || sections.title || 'Untitled Proposal Draft';
  const versions = Array.isArray(raw.versions)
    ? raw.versions
        .map((v) => {
          if (!v || typeof v !== 'object') return null;
          const vId = cleanStr(v.id, 120);
          if (!vId) return null;
          return {
            id: vId,
            label: cleanStr(v.label, 120) || 'Saved Version',
            savedAt: cleanStr(v.savedAt, 40),
            sections: normalizeSections(v.sections),
          };
        })
        .filter(Boolean)
        .slice(0, 25)
    : [];
  const importedContext =
    raw.importedContext && typeof raw.importedContext === 'object'
      ? {
          capturedAt: cleanStr(raw.importedContext.capturedAt, 40),
          skillSummary: cleanStr(raw.importedContext.skillSummary, 600),
          contributions: cleanTags(raw.importedContext.contributions, 20),
          learningGoals: cleanTags(raw.importedContext.learningGoals, 20),
          milestones: cleanTags(raw.importedContext.milestones, 20),
        }
      : null;

  return {
    id,
    name,
    programKey,
    year,
    orgId: cleanStr(raw.orgId, 160),
    orgName: cleanStr(raw.orgName, 160),
    projectIdeaId: cleanStr(raw.projectIdeaId, 180),
    sections,
    importedContext,
    versions,
    createdAt: cleanStr(raw.createdAt, 40),
    updatedAt: cleanStr(raw.updatedAt, 40),
  };
}

function normalizeApplicationRecord(raw, key) {
  if (!raw || typeof raw !== 'object') return null;
  const status = APPLICATION_STATUS_SET.has(raw.status) ? raw.status : 'Not Started';
  return {
    key,
    status,
    statusEvidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
    proposalDeadline: validateDateInput(raw.proposalDeadline).value || '',
    personalDeadline: validateDateInput(raw.personalDeadline).value || '',
    reviewDate: validateDateInput(raw.reviewDate).value || '',
    submissionDate: validateDateInput(raw.submissionDate).value || '',
    linkedProposalId: cleanStr(raw.linkedProposalId, 180),
    notes: cleanLongText(raw.notes, 3000),
    updatedAt: cleanStr(raw.updatedAt, 40),
  };
}

function normalizeReminder(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = cleanStr(raw.id, 140);
  const programKey = normalizeProgramKey(raw.programKey);
  const year = normalizeYear(raw.year);
  const title = cleanStr(raw.title, 200);
  const dateCheck = validateDateInput(raw.dueDate);
  if (!id || !programKey || !year || !title || !dateCheck.ok || !dateCheck.value) return null;
  return {
    id,
    programKey,
    year,
    title,
    dueDate: dateCheck.value,
    isOfficial: false,
    note: cleanStr(raw.note, 400),
    createdAt: cleanStr(raw.createdAt, 40),
  };
}

function parseEnvelope(rawText) {
  if (!rawText) return { ok: true, exists: false, data: emptyEnvelope() };
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: true,
      exists: true,
      corrupted: true,
      warning: 'Stored program workspace data was malformed JSON and could not be loaded.',
      data: emptyEnvelope(),
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: true,
      exists: true,
      corrupted: true,
      warning: 'Stored program workspace data had an invalid structure and was ignored.',
      data: emptyEnvelope(),
    };
  }
  if (Number(parsed.schemaVersion) !== WORKSPACE_SCHEMA_VERSION) {
    return {
      ok: true,
      exists: true,
      unsupportedVersion: true,
      warning: `Stored program workspace schema v${parsed.schemaVersion ?? 'unknown'} is unsupported (expected v${WORKSPACE_SCHEMA_VERSION}).`,
      data: emptyEnvelope(),
    };
  }

  const programs = {};
  if (parsed.programs && typeof parsed.programs === 'object') {
    for (const [k, v] of Object.entries(parsed.programs)) {
      if (v && typeof v === 'object') {
        programs[cleanStr(k, 40)] = {
          notes: cleanLongText(v.notes, 4000),
          updatedAt: cleanStr(v.updatedAt, 40),
        };
      }
    }
  }
  const checklist = {};
  if (parsed.checklist && typeof parsed.checklist === 'object') {
    for (const [k, v] of Object.entries(parsed.checklist)) {
      checklist[cleanStr(k, 40)] = normalizeChecklistBucket(v);
    }
  }
  const applications = {};
  if (parsed.applications && typeof parsed.applications === 'object') {
    for (const [k, v] of Object.entries(parsed.applications)) {
      const norm = normalizeApplicationRecord(v, cleanStr(k, 40));
      if (norm) applications[norm.key] = norm;
    }
  }

  return {
    ok: true,
    exists: true,
    data: {
      schemaVersion: WORKSPACE_SCHEMA_VERSION,
      updatedAt: cleanStr(parsed.updatedAt, 40) || null,
      programs,
      savedOrgs: Array.isArray(parsed.savedOrgs) ? parsed.savedOrgs.map(normalizeSavedOrg).filter(Boolean).slice(0, 120) : [],
      projectIdeas: Array.isArray(parsed.projectIdeas) ? parsed.projectIdeas.map(normalizeProjectIdea).filter(Boolean).slice(0, 150) : [],
      checklist,
      proposals: Array.isArray(parsed.proposals) ? parsed.proposals.map(normalizeProposal).filter(Boolean).slice(0, 60) : [],
      applications,
      reminders: Array.isArray(parsed.reminders) ? parsed.reminders.map(normalizeReminder).filter(Boolean).slice(0, 80) : [],
    },
  };
}

/**
 * Deterministic proposal completeness checklist (zero quality scores or acceptance predictions).
 */
export function evaluateProposalCompleteness(draft, { projectIdea = null } = {}) {
  const sec = draft?.sections || emptySections();
  const hasText = (k) => Boolean(String(sec[k] || '').trim());
  const wordCount = (k) => String(sec[k] || '').trim().split(/\s+/).filter(Boolean).length;
  const findings = [];

  for (const def of PROPOSAL_SECTIONS) {
    if (!hasText(def.key)) {
      findings.push({
        id: `section:${def.key}`,
        area: def.label,
        status: REVIEW_FINDING_STATUSES.MISSING,
        explanation: `${def.label} section is empty.`,
      });
    } else if (def.key !== 'title' && wordCount(def.key) < 8) {
      findings.push({
        id: `section:${def.key}`,
        area: def.label,
        status: REVIEW_FINDING_STATUSES.NEEDS_ATTENTION,
        explanation: `${def.label} is very brief (${wordCount(def.key)} words); consider adding specific details grounded in project evidence.`,
      });
    } else {
      findings.push({
        id: `section:${def.key}`,
        area: def.label,
        status: REVIEW_FINDING_STATUSES.COMPLETE,
        explanation: `${def.label} section contains content (manual review still required; not technically validated).`,
      });
    }
  }

  // Targeted structural checks: Milestones & standalone Timeline kept separate
  const milestoneText = String(sec.milestonesTimeline || '');
  if (!milestoneText.trim()) {
    findings.push({
      id: 'check:milestones',
      area: 'Milestones',
      status: REVIEW_FINDING_STATUSES.MISSING,
      explanation: 'No milestones or concrete deliverables recorded.',
    });
    findings.push({
      id: 'check:timeline',
      area: 'Timeline',
      status: REVIEW_FINDING_STATUSES.MISSING,
      explanation: 'No timeline schedule, weeks, or target dates recorded.',
    });
  } else {
    if (!/(milestone|deliverable|phase|sprint|task|\n|-|\*|\d\.)/i.test(milestoneText)) {
      findings.push({
        id: 'check:milestones',
        area: 'Milestones',
        status: REVIEW_FINDING_STATUSES.NEEDS_ATTENTION,
        explanation: 'Milestones text lacks distinct deliverables, phases, or structured list items.',
      });
    } else {
      findings.push({
        id: 'check:milestones',
        area: 'Milestones',
        status: REVIEW_FINDING_STATUSES.COMPLETE,
        explanation: 'Contains structured milestone or deliverable markers.',
      });
    }
    if (!/(week\s*\d|month\s*\d|day\s*\d|\d{4}-\d{2}-\d{2}|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b|q[1-4])/i.test(milestoneText)) {
      findings.push({
        id: 'check:timeline',
        area: 'Timeline',
        status: REVIEW_FINDING_STATUSES.NEEDS_ATTENTION,
        explanation: 'Timeline lacks concrete schedule markers (e.g., Week 1, Month 2, or YYYY-MM-DD dates).',
      });
    } else {
      findings.push({
        id: 'check:timeline',
        area: 'Timeline',
        status: REVIEW_FINDING_STATUSES.COMPLETE,
        explanation: 'Contains explicit schedule/date markers.',
      });
    }
  }

  // Genuine Not Applicable checks (never used to hide missing required information)
  if (projectIdea?.sourceType === 'personal') {
    findings.push({
      id: 'check:official-idea-source',
      area: 'Official Ideas-List Source',
      status: REVIEW_FINDING_STATUSES.NOT_APPLICABLE,
      explanation: 'Personal project idea — an official program ideas-list URL is not applicable.',
    });
  } else if (projectIdea?.sourceType === 'official') {
    findings.push(
      projectIdea.officialSourceUrl
        ? {
            id: 'check:official-idea-source',
            area: 'Official Ideas-List Source',
            status: REVIEW_FINDING_STATUSES.COMPLETE,
            explanation: 'Linked official project idea preserves its official source URL.',
          }
        : {
            id: 'check:official-idea-source',
            area: 'Official Ideas-List Source',
            status: REVIEW_FINDING_STATUSES.MISSING,
            explanation: 'Official project idea is missing its official source URL.',
          }
    );
  }
  if (draft?.programKey === 'gssoc') {
    findings.push({
      id: 'check:gsoc-extended-timeline',
      area: 'GSoC Extended Coding Timeline',
      status: REVIEW_FINDING_STATUSES.NOT_APPLICABLE,
      explanation: 'GSoC-specific extended 22-week coding schedule does not apply to GSSoC proposals.',
    });
  }

  const implText = String(sec.implementationPlan || '');
  if (implText.trim() && !/(\n|1\.|-|\*|step|phase)/i.test(implText)) {
    findings.push({
      id: 'check:implementation-seq',
      area: 'Implementation Sequence',
      status: REVIEW_FINDING_STATUSES.NEEDS_ATTENTION,
      explanation: 'Implementation Plan has no clear step list or line-separated sequence.',
    });
  }

  const scopeText = String(sec.proposedSolution || '');
  if (scopeText.trim() && !/(scope|deliverable|out of scope|non-goal|goal|will\s)/i.test(scopeText)) {
    findings.push({
      id: 'check:scope',
      area: 'Project Scope Clarity',
      status: REVIEW_FINDING_STATUSES.NEEDS_ATTENTION,
      explanation: 'Consider stating explicit deliverables and out-of-scope boundaries inside Proposed Solution.',
    });
  }

  const refText = String(sec.references || '');
  if (!refText.trim()) {
    findings.push({
      id: 'check:references',
      area: 'References & Links',
      status: REVIEW_FINDING_STATUSES.MISSING,
      explanation: 'No source URLs, issue links, or repository documentation references listed.',
    });
  } else if (!/https?:\/\/\S+|#\d+|[\w.-]+\/[\w.-]+/i.test(refText)) {
    findings.push({
      id: 'check:references',
      area: 'References & Links',
      status: REVIEW_FINDING_STATUSES.NEEDS_ATTENTION,
      explanation: 'References section does not appear to contain a URL, repo slug, or issue number.',
    });
  }

  // Technical prerequisites check — honest about missing project idea info!
  if (!projectIdea) {
    findings.push({
      id: 'check:prerequisites',
      area: 'Technical Prerequisites',
      status: REVIEW_FINDING_STATUSES.INSUFFICIENT,
      explanation: 'No project idea is linked to verify whether technical prerequisites are documented.',
    });
  } else if (!String(projectIdea.technicalRequirements || '').trim() && !(projectIdea.expectedSkills?.length > 0)) {
    findings.push({
      id: 'check:prerequisites',
      area: 'Technical Prerequisites',
      status: REVIEW_FINDING_STATUSES.INSUFFICIENT,
      explanation: `Linked project idea "${projectIdea.title}" has no recorded technical requirements or expected skills.`,
    });
  } else {
    const reqsText = `${sec.technicalApproach || ''} ${sec.skillsExperience || ''}`.toLowerCase();
    const skills = projectIdea.expectedSkills || [];
    const unmentioned = skills.filter((s) => !reqsText.includes(s.toLowerCase()));
    if (unmentioned.length > 0) {
      findings.push({
        id: 'check:prerequisites',
        area: 'Technical Prerequisites',
        status: REVIEW_FINDING_STATUSES.NEEDS_ATTENTION,
        explanation: `Linked project lists expected skills not yet mentioned in Technical Approach or Skills: ${unmentioned.join(', ')}.`,
      });
    } else {
      findings.push({
        id: 'check:prerequisites',
        area: 'Technical Prerequisites',
        status: REVIEW_FINDING_STATUSES.COMPLETE,
        explanation: 'Expected skills from the linked project idea are referenced in the draft.',
      });
    }
  }

  const missingCount = findings.filter((f) => f.status === REVIEW_FINDING_STATUSES.MISSING).length;
  const attentionCount = findings.filter((f) => f.status === REVIEW_FINDING_STATUSES.NEEDS_ATTENTION).length;
  const insufficientCount = findings.filter((f) => f.status === REVIEW_FINDING_STATUSES.INSUFFICIENT).length;
  const notApplicableCount = findings.filter((f) => f.status === REVIEW_FINDING_STATUSES.NOT_APPLICABLE).length;
  const completeCount = findings.filter((f) => f.status === REVIEW_FINDING_STATUSES.COMPLETE).length;

  return {
    findings,
    summaryCounts: { completeCount, attentionCount, missingCount, insufficientCount, notApplicableCount },
    disclaimer:
      'Deterministic completeness check only — never measures technical quality, mentor fit, or likelihood of acceptance.',
  };
}

/**
 * Exports a proposal draft as clean Markdown, keeping student-written sections separate from optional imported context.
 */
export function exportProposalMarkdown(draft, { programLabel = '', orgName = '', projectTitle = '' } = {}) {
  const sec = draft?.sections || emptySections();
  const lines = [
    `# ${sec.title || draft?.name || 'Untitled Proposal Draft'}`,
    '',
    `- **Program:** ${programLabel || `${String(draft?.programKey || '').toUpperCase()} ${draft?.year || ''}`}`,
    `- **Organization:** ${orgName || draft?.orgName || 'Unspecified'}`,
    `- **Project Idea:** ${projectTitle || 'None linked'}`,
    `- **Draft Label:** ${draft?.name || 'Untitled'}`,
    `- **Last Updated:** ${draft?.updatedAt || 'Unknown'}`,
    '',
    '> User-written proposal draft stored locally in Repology. Not officially submitted or validated.',
    '',
  ];

  for (const def of PROPOSAL_SECTIONS) {
    if (def.key === 'title') continue;
    lines.push(`## ${def.label}`, '');
    lines.push(String(sec[def.key] || '').trim() || '_Not yet written._', '');
  }

  if (draft?.importedContext) {
    lines.push('---', '', '## Optional Supporting Context (Imported from Repology — Separate from Proposal Text)', '');
    if (draft.importedContext.skillSummary) lines.push(`- **Skill Profile Snapshot:** ${draft.importedContext.skillSummary}`);
    if (draft.importedContext.contributions?.length) {
      lines.push(`- **Contribution References:** ${draft.importedContext.contributions.join('; ')}`);
    }
    if (draft.importedContext.milestones?.length) {
      lines.push(`- **Learning Milestones:** ${draft.importedContext.milestones.join('; ')}`);
    }
    if (draft.importedContext.learningGoals?.length) {
      lines.push(`- **Learning Goals (Intentions Only):** ${draft.importedContext.learningGoals.join('; ')}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Exports a proposal draft as clean JSON with zero credentials.
 */
export function exportProposalJson(draft, { review = null, programLabel = '', orgName = '', projectTitle = '' } = {}) {
  return JSON.stringify(
    {
      schemaVersion: WORKSPACE_SCHEMA_VERSION,
      evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
      disclaimer:
        'User-written browser-local proposal draft. Completeness review never guarantees technical validity or program selection.',
      id: draft?.id || '',
      name: draft?.name || '',
      programKey: draft?.programKey || '',
      year: draft?.year || 0,
      programLabel: programLabel || `${String(draft?.programKey || '').toUpperCase()} ${draft?.year || ''}`,
      orgId: draft?.orgId || '',
      orgName: orgName || draft?.orgName || '',
      projectIdeaId: draft?.projectIdeaId || '',
      projectTitle: projectTitle || '',
      sections: normalizeSections(draft?.sections),
      importedContext: draft?.importedContext || null,
      versionsCount: Array.isArray(draft?.versions) ? draft.versions.length : 0,
      completenessReview: review || null,
      updatedAt: draft?.updatedAt || null,
    },
    null,
    2
  );
}

/**
 * Versioned localStorage store (`repology_program_workspace_v1`) with backup & restore.
 */
export function createProgramWorkspaceStore({
  storage = null,
  storageKey = WORKSPACE_STORAGE_KEY,
  backupKey = WORKSPACE_BACKUP_KEY,
  nowFn = () => Date.now(),
} = {}) {
  const resolveStorage = () => storage || getDefaultStorage();

  const readState = () => {
    const s = resolveStorage();
    if (!s || typeof s.getItem !== 'function') {
      return {
        ok: false,
        error: 'Browser storage is unavailable; workspace data cannot be persisted across reloads.',
        data: emptyEnvelope(),
      };
    }
    try {
      return parseEnvelope(s.getItem(storageKey));
    } catch {
      return { ok: false, error: 'Browser storage could not be accessed.', data: emptyEnvelope() };
    }
  };

  const writeState = (data, key = storageKey) => {
    const s = resolveStorage();
    if (!s || typeof s.setItem !== 'function') {
      return { ok: false, error: 'Browser storage is unavailable; changes are session-only.' };
    }
    try {
      s.setItem(
        key,
        JSON.stringify({
          ...data,
          schemaVersion: WORKSPACE_SCHEMA_VERSION,
          updatedAt: new Date(nowFn()).toISOString(),
        })
      );
      return { ok: true };
    } catch {
      return { ok: false, error: 'Browser storage write failed (blocked or quota exceeded).' };
    }
  };

  const hasContent = (d) =>
    d.savedOrgs.length > 0 ||
    d.projectIdeas.length > 0 ||
    d.proposals.length > 0 ||
    d.reminders.length > 0 ||
    Object.keys(d.programs).length > 0 ||
    Object.keys(d.checklist).length > 0 ||
    Object.keys(d.applications).length > 0;

  const saveBackup = (d) => {
    if (hasContent(d)) writeState(d, backupKey);
  };

  return {
    load() {
      const res = readState();
      if (!res.ok) return { ok: false, error: res.error, ...emptyEnvelope() };
      return {
        ok: true,
        ...res.data,
        warning: res.warning || '',
        corrupted: Boolean(res.corrupted),
        unsupportedVersion: Boolean(res.unsupportedVersion),
      };
    },

    upsertProgramNotes(programKey, year, notes) {
      const key = makeWorkspaceKey(programKey, year);
      if (!normalizeProgramKey(programKey) || !normalizeYear(year)) {
        return { ok: false, error: 'Valid program and year are required.' };
      }
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const next = {
        ...loaded.data,
        programs: {
          ...loaded.data.programs,
          [key]: { notes: cleanLongText(notes, 4000), updatedAt: new Date(nowFn()).toISOString() },
        },
      };
      const saved = writeState(next);
      return saved.ok ? { ok: true, key } : saved;
    },

    saveOrg(input = {}) {
      const programKey = normalizeProgramKey(input.programKey);
      const year = normalizeYear(input.year);
      const orgId = cleanStr(input.orgId, 160);
      const orgName = cleanStr(input.orgName, 160);
      if (!programKey || !year || !orgId || !orgName) {
        return { ok: false, error: 'Program, year, organization ID, and name are required.' };
      }
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const dupId = `${programKey}:${year}:${orgId}`;
      if (loaded.data.savedOrgs.some((o) => o.id === dupId)) {
        return { ok: false, duplicate: true, error: `${orgName} is already saved in ${programKey.toUpperCase()} ${year}.` };
      }
      const nowIso = new Date(nowFn()).toISOString();
      const org = normalizeSavedOrg({
        ...input,
        id: dupId,
        programKey,
        year,
        orgId,
        orgName,
        savedAt: nowIso,
        updatedAt: nowIso,
      });
      const next = { ...loaded.data, savedOrgs: [org, ...loaded.data.savedOrgs] };
      const saved = writeState(next);
      return saved.ok ? { ok: true, org, savedOrgs: next.savedOrgs } : saved;
    },

    updateOrg(id, patch = {}) {
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const idx = loaded.data.savedOrgs.findIndex((o) => o.id === id);
      if (idx === -1) return { ok: false, error: 'Saved organization not found.' };
      const cur = loaded.data.savedOrgs[idx];
      let nextRepos = cur.repositories;
      if (patch.repositories !== undefined) {
        const repoCheck = normalizeCanonicalRepos(patch.repositories);
        if (!repoCheck.ok) return { ok: false, error: repoCheck.error };
        nextRepos = repoCheck.repos;
      }
      const updated = normalizeSavedOrg({
        ...cur,
        ...patch,
        repositories: nextRepos,
        id: cur.id,
        programKey: cur.programKey,
        year: cur.year,
        orgId: cur.orgId,
        orgName: cur.orgName,
        officialEvidenceUrl: cur.officialEvidenceUrl,
        seasonStatus: cur.seasonStatus,
        isHistorical: cur.isHistorical,
        savedAt: cur.savedAt,
        updatedAt: new Date(nowFn()).toISOString(),
      });
      const list = [...loaded.data.savedOrgs];
      list[idx] = updated;
      const saved = writeState({ ...loaded.data, savedOrgs: list });
      return saved.ok ? { ok: true, org: updated, savedOrgs: list } : saved;
    },

    removeOrg(id) {
      const loaded = readState();
      if (!loaded.ok) return loaded;
      if (!loaded.data.savedOrgs.some((o) => o.id === id)) return { ok: false, error: 'Saved organization not found.' };
      saveBackup(loaded.data);
      const savedOrgs = loaded.data.savedOrgs.filter((o) => o.id !== id);
      const saved = writeState({ ...loaded.data, savedOrgs });
      return saved.ok ? { ok: true, savedOrgs } : saved;
    },

    addProjectIdea(input = {}) {
      const programKey = normalizeProgramKey(input.programKey);
      const year = normalizeYear(input.year);
      const title = cleanStr(input.title, 220);
      if (!programKey || !year || !title) {
        return { ok: false, error: 'Program, year, and project title are required.' };
      }
      const sourceType = input.sourceType === 'official' ? 'official' : 'personal';
      const urlCheck = validateExternalUrl(input.officialSourceUrl);
      if (!urlCheck.ok) return { ok: false, error: urlCheck.error };
      if (sourceType === 'official' && !urlCheck.value) {
        return { ok: false, error: 'Official project ideas require a valid official source URL.' };
      }
      const loaded = readState();
      if (!loaded.ok) return loaded;
      let resolvedOrgId = cleanStr(input.orgId, 160);
      let resolvedOrgName = cleanStr(input.orgName, 160);
      if (resolvedOrgId) {
        const sameBucket = loaded.data.savedOrgs.find(
          (o) => o.orgId === resolvedOrgId && o.programKey === programKey && o.year === year
        );
        const otherBucket = loaded.data.savedOrgs.find(
          (o) => o.orgId === resolvedOrgId && (o.programKey !== programKey || o.year !== year)
        );
        if (!sameBucket && otherBucket) {
          return {
            ok: false,
            error: `Cannot associate organization "${otherBucket.orgName}" from ${otherBucket.programKey.toUpperCase()} ${otherBucket.year} with ${programKey.toUpperCase()} ${year}.`,
          };
        }
        if (sameBucket) {
          resolvedOrgName = sameBucket.orgName;
        }
      }
      const nowIso = new Date(nowFn()).toISOString();
      const baseId = `idea:${programKey}:${year}:${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)}:${nowFn().toString(36)}`;
      let id = baseId;
      let seq = 2;
      while (loaded.data.projectIdeas.some((i) => i.id === id)) id = `${baseId}-${seq++}`;
      const idea = normalizeProjectIdea({
        ...input,
        orgId: resolvedOrgId,
        orgName: resolvedOrgName,
        id,
        programKey,
        year,
        title,
        sourceType,
        officialSourceUrl: urlCheck.value,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      const projectIdeas = [idea, ...loaded.data.projectIdeas];
      const saved = writeState({ ...loaded.data, projectIdeas });
      return saved.ok ? { ok: true, idea, projectIdeas } : saved;
    },

    updateProjectIdea(id, patch = {}) {
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const idx = loaded.data.projectIdeas.findIndex((i) => i.id === id);
      if (idx === -1) return { ok: false, error: 'Project idea not found.' };
      const cur = loaded.data.projectIdeas[idx];
      const sourceType = patch.sourceType !== undefined ? (patch.sourceType === 'official' ? 'official' : 'personal') : cur.sourceType;
      const nextUrlRaw = patch.officialSourceUrl !== undefined ? patch.officialSourceUrl : cur.officialSourceUrl;
      const urlCheck = validateExternalUrl(nextUrlRaw);
      if (!urlCheck.ok) return { ok: false, error: urlCheck.error };
      if (sourceType === 'official' && !urlCheck.value) {
        return { ok: false, error: 'Official project ideas require a valid official source URL.' };
      }
      let resolvedOrgId = patch.orgId !== undefined ? cleanStr(patch.orgId, 160) : cur.orgId;
      let resolvedOrgName = patch.orgName !== undefined ? cleanStr(patch.orgName, 160) : cur.orgName;
      if (resolvedOrgId) {
        const sameBucket = loaded.data.savedOrgs.find(
          (o) => o.orgId === resolvedOrgId && o.programKey === cur.programKey && o.year === cur.year
        );
        const otherBucket = loaded.data.savedOrgs.find(
          (o) => o.orgId === resolvedOrgId && (o.programKey !== cur.programKey || o.year !== cur.year)
        );
        if (!sameBucket && otherBucket) {
          return {
            ok: false,
            error: `Cannot associate organization "${otherBucket.orgName}" from ${otherBucket.programKey.toUpperCase()} ${otherBucket.year} with ${cur.programKey.toUpperCase()} ${cur.year}.`,
          };
        }
        if (sameBucket) {
          resolvedOrgName = sameBucket.orgName;
        }
      }
      const updated = normalizeProjectIdea({
        ...cur,
        ...patch,
        orgId: resolvedOrgId,
        orgName: resolvedOrgName,
        id: cur.id,
        programKey: cur.programKey,
        year: cur.year,
        sourceType,
        officialSourceUrl: urlCheck.value,
        createdAt: cur.createdAt,
        updatedAt: new Date(nowFn()).toISOString(),
      });
      const list = [...loaded.data.projectIdeas];
      list[idx] = updated;
      const saved = writeState({ ...loaded.data, projectIdeas: list });
      return saved.ok ? { ok: true, idea: updated, projectIdeas: list } : saved;
    },

    deleteProjectIdea(id) {
      const loaded = readState();
      if (!loaded.ok) return loaded;
      if (!loaded.data.projectIdeas.some((i) => i.id === id)) return { ok: false, error: 'Project idea not found.' };
      saveBackup(loaded.data);
      const projectIdeas = loaded.data.projectIdeas.filter((i) => i.id !== id);
      const saved = writeState({ ...loaded.data, projectIdeas });
      return saved.ok ? { ok: true, projectIdeas } : saved;
    },

    toggleChecklistItem(programKey, year, itemId, completed) {
      const key = makeWorkspaceKey(programKey, year);
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const bucket = normalizeChecklistBucket(loaded.data.checklist[key]);
      const set = new Set(bucket.completedIds);
      if (completed) set.add(itemId);
      else set.delete(itemId);
      const nextBucket = normalizeChecklistBucket({ ...bucket, completedIds: [...set] });
      const saved = writeState({ ...loaded.data, checklist: { ...loaded.data.checklist, [key]: nextBucket } });
      return saved.ok ? { ok: true, bucket: nextBucket } : saved;
    },

    setChecklistNotes(programKey, year, notes) {
      const key = makeWorkspaceKey(programKey, year);
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const bucket = normalizeChecklistBucket(loaded.data.checklist[key]);
      const nextBucket = { ...bucket, notes: cleanLongText(notes, 4000) };
      const saved = writeState({ ...loaded.data, checklist: { ...loaded.data.checklist, [key]: nextBucket } });
      return saved.ok ? { ok: true, bucket: nextBucket } : saved;
    },

    addCustomChecklistItem(programKey, year, stageId, label) {
      const cleanLbl = cleanStr(label, 240);
      if (!cleanLbl) return { ok: false, error: 'Checklist item text is required.' };
      const key = makeWorkspaceKey(programKey, year);
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const bucket = normalizeChecklistBucket(loaded.data.checklist[key]);
      const id = `custom:${nowFn().toString(36)}:${bucket.customItems.length}`;
      const nextBucket = normalizeChecklistBucket({
        ...bucket,
        customItems: [...bucket.customItems, { id, stageId, label: cleanLbl, isCustom: true }],
      });
      const saved = writeState({ ...loaded.data, checklist: { ...loaded.data.checklist, [key]: nextBucket } });
      return saved.ok ? { ok: true, itemId: id, bucket: nextBucket } : saved;
    },

    removeCustomChecklistItem(programKey, year, itemId) {
      const key = makeWorkspaceKey(programKey, year);
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const bucket = normalizeChecklistBucket(loaded.data.checklist[key]);
      const nextBucket = normalizeChecklistBucket({
        ...bucket,
        customItems: bucket.customItems.filter((c) => c.id !== itemId),
        completedIds: bucket.completedIds.filter((id) => id !== itemId),
      });
      const saved = writeState({ ...loaded.data, checklist: { ...loaded.data.checklist, [key]: nextBucket } });
      return saved.ok ? { ok: true, bucket: nextBucket } : saved;
    },

    createProposal(input = {}) {
      const programKey = normalizeProgramKey(input.programKey);
      const year = normalizeYear(input.year);
      if (!programKey || !year) return { ok: false, error: 'Program and year are required.' };
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const nowIso = new Date(nowFn()).toISOString();
      const baseId = `prop:${programKey}:${year}:${nowFn().toString(36)}`;
      let id = baseId;
      let seq = 2;
      while (loaded.data.proposals.some((p) => p.id === id)) id = `${baseId}-${seq++}`;
      const proposal = normalizeProposal({
        ...input,
        id,
        programKey,
        year,
        name: cleanStr(input.name, 160) || 'Untitled Proposal Draft',
        sections: normalizeSections(input.sections),
        versions: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      const proposals = [proposal, ...loaded.data.proposals];
      const saved = writeState({ ...loaded.data, proposals });
      return saved.ok ? { ok: true, proposal, proposals } : saved;
    },

    updateProposal(id, patch = {}) {
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const idx = loaded.data.proposals.findIndex((p) => p.id === id);
      if (idx === -1) return { ok: false, error: 'Proposal draft not found.' };
      const cur = loaded.data.proposals[idx];
      const updated = normalizeProposal({
        ...cur,
        ...patch,
        id: cur.id,
        programKey: cur.programKey,
        year: cur.year,
        sections: patch.sections ? normalizeSections({ ...cur.sections, ...patch.sections }) : cur.sections,
        versions: cur.versions,
        createdAt: cur.createdAt,
        updatedAt: new Date(nowFn()).toISOString(),
      });
      const proposals = [...loaded.data.proposals];
      proposals[idx] = updated;
      const saved = writeState({ ...loaded.data, proposals });
      return saved.ok ? { ok: true, proposal: updated, proposals } : saved;
    },

    saveProposalVersion(id, label = '') {
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const idx = loaded.data.proposals.findIndex((p) => p.id === id);
      if (idx === -1) return { ok: false, error: 'Proposal draft not found.' };
      const cur = loaded.data.proposals[idx];
      const nowIso = new Date(nowFn()).toISOString();
      const version = {
        id: `v:${cur.versions.length + 1}:${nowFn().toString(36)}`,
        label: cleanStr(label, 120) || `Version ${cur.versions.length + 1}`,
        savedAt: nowIso,
        sections: normalizeSections(cur.sections),
      };
      const updated = { ...cur, versions: [version, ...cur.versions].slice(0, 25), updatedAt: nowIso };
      const proposals = [...loaded.data.proposals];
      proposals[idx] = updated;
      const saved = writeState({ ...loaded.data, proposals });
      return saved.ok ? { ok: true, version, proposal: updated } : saved;
    },

    restoreProposalVersion(id, versionId) {
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const idx = loaded.data.proposals.findIndex((p) => p.id === id);
      if (idx === -1) return { ok: false, error: 'Proposal draft not found.' };
      const cur = loaded.data.proposals[idx];
      const ver = cur.versions.find((v) => v.id === versionId);
      if (!ver) return { ok: false, error: 'Proposal version not found.' };
      const updated = { ...cur, sections: normalizeSections(ver.sections), updatedAt: new Date(nowFn()).toISOString() };
      const proposals = [...loaded.data.proposals];
      proposals[idx] = updated;
      const saved = writeState({ ...loaded.data, proposals });
      return saved.ok ? { ok: true, proposal: updated } : saved;
    },

    duplicateProposal(id) {
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const src = loaded.data.proposals.find((p) => p.id === id);
      if (!src) return { ok: false, error: 'Proposal draft not found.' };
      const nowIso = new Date(nowFn()).toISOString();
      let newId = `${src.id}-copy-${nowFn().toString(36)}`;
      let seq = 2;
      while (loaded.data.proposals.some((p) => p.id === newId)) newId = `${src.id}-copy-${seq++}`;
      const copy = normalizeProposal({
        ...src,
        id: newId,
        name: `${src.name} (Copy)`,
        versions: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      const proposals = [copy, ...loaded.data.proposals];
      const saved = writeState({ ...loaded.data, proposals });
      return saved.ok ? { ok: true, proposal: copy, proposals } : saved;
    },

    deleteProposal(id) {
      const loaded = readState();
      if (!loaded.ok) return loaded;
      if (!loaded.data.proposals.some((p) => p.id === id)) return { ok: false, error: 'Proposal draft not found.' };
      saveBackup(loaded.data);
      const proposals = loaded.data.proposals.filter((p) => p.id !== id);
      const saved = writeState({ ...loaded.data, proposals });
      return saved.ok ? { ok: true, proposals } : saved;
    },

    upsertApplication(programKey, year, patch = {}) {
      const key = makeWorkspaceKey(programKey, year);
      if (!normalizeProgramKey(programKey) || !normalizeYear(year)) {
        return { ok: false, error: 'Valid program and year are required.' };
      }
      for (const field of ['proposalDeadline', 'personalDeadline', 'reviewDate', 'submissionDate']) {
        if (patch[field] !== undefined) {
          const check = validateDateInput(patch[field]);
          if (!check.ok) return { ok: false, error: `${field}: ${check.error}` };
        }
      }
      if (patch.status !== undefined && !APPLICATION_STATUS_SET.has(patch.status)) {
        return { ok: false, error: `Unsupported application status: ${patch.status}.` };
      }
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const cur = loaded.data.applications[key] || { key, status: 'Not Started' };
      const updated = normalizeApplicationRecord(
        {
          ...cur,
          ...patch,
          updatedAt: new Date(nowFn()).toISOString(),
        },
        key
      );
      const saved = writeState({ ...loaded.data, applications: { ...loaded.data.applications, [key]: updated } });
      return saved.ok ? { ok: true, application: updated } : saved;
    },

    addReminder(input = {}) {
      const programKey = normalizeProgramKey(input.programKey);
      const year = normalizeYear(input.year);
      const title = cleanStr(input.title, 200);
      const dateCheck = validateDateInput(input.dueDate);
      if (!programKey || !year || !title) return { ok: false, error: 'Program, year, and reminder title are required.' };
      if (!dateCheck.ok || !dateCheck.value) return { ok: false, error: dateCheck.error || 'Valid reminder date is required.' };
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const id = `rem:${programKey}:${year}:${nowFn().toString(36)}:${loaded.data.reminders.length}`;
      const reminder = normalizeReminder({
        ...input,
        id,
        programKey,
        year,
        title,
        dueDate: dateCheck.value,
        isOfficial: false,
        createdAt: new Date(nowFn()).toISOString(),
      });
      const reminders = [reminder, ...loaded.data.reminders].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      const saved = writeState({ ...loaded.data, reminders });
      return saved.ok ? { ok: true, reminder, reminders } : saved;
    },

    deleteReminder(id) {
      const loaded = readState();
      if (!loaded.ok) return loaded;
      if (!loaded.data.reminders.some((r) => r.id === id)) return { ok: false, error: 'Reminder not found.' };
      saveBackup(loaded.data);
      const reminders = loaded.data.reminders.filter((r) => r.id !== id);
      const saved = writeState({ ...loaded.data, reminders });
      return saved.ok ? { ok: true, reminders } : saved;
    },

    hasBackup() {
      const s = resolveStorage();
      if (!s || typeof s.getItem !== 'function') return false;
      try {
        const res = parseEnvelope(s.getItem(backupKey));
        return Boolean(res.ok && res.exists && hasContent(res.data));
      } catch {
        return false;
      }
    },

    clearAll() {
      const loaded = readState();
      if (loaded.ok) saveBackup(loaded.data);
      const s = resolveStorage();
      if (!s || typeof s.removeItem !== 'function') return { ok: false, error: 'Browser storage is unavailable.' };
      try {
        s.removeItem(storageKey);
        return { ok: true };
      } catch {
        return { ok: false, error: 'Could not clear program workspace data.' };
      }
    },

    restoreBackup() {
      const s = resolveStorage();
      if (!s || typeof s.getItem !== 'function') return { ok: false, error: 'Browser storage is unavailable.' };
      let parsed;
      try {
        parsed = parseEnvelope(s.getItem(backupKey));
      } catch {
        return { ok: false, error: 'Backup storage could not be read.' };
      }
      if (!parsed.ok || !parsed.exists) return { ok: false, error: 'No workspace backup available to restore.' };
      const saved = writeState(parsed.data, storageKey);
      return saved.ok ? { ok: true, ...parsed.data } : saved;
    },
  };
}
