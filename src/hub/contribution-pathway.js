/**
 * Product Enhancement Phase 2: Guided Contribution Pathway (deterministic).
 * Pure domain logic + versioned localStorage checklist store (zero AI APIs, zero network calls).
 */

import {
  ASSESSMENT_CONFIDENCE,
  ISSUE_DUPLICATE_STATUS,
  ISSUE_FRESHNESS,
  SEASON_STATUS,
  getBeginnerSeasonSummary,
} from './beginner-discovery.js';
import { evaluateOrgDocumentation } from './org-intelligence.js';
import {
  SKILL_MATCH_STATUS,
  hasConfiguredSkillProfile,
  matchIssueWithProfile,
} from './skill-matching.js';
import { sanitizeExternalUrl } from '../core/formatters.js';

export const PATHWAY_STORAGE_KEY = 'repology_contribution_pathway_v1';
export const PATHWAY_BACKUP_KEY = 'repology_contribution_pathway_backup_v1';
export const PATHWAY_SCHEMA_VERSION = 1;

export const CONTRIBUTION_READINESS = Object.freeze({
  READY: 'Ready to Start',
  PREPARATION_NEEDED: 'Preparation Needed',
  INSUFFICIENT_INFO: 'Insufficient Information',
  NOT_ACTIONABLE: 'Not Actionable',
});

export const BEFORE_START_STATUS = Object.freeze({
  VERIFIED: 'Verified',
  NEEDS_ATTENTION: 'Needs Attention',
  UNKNOWN: 'Unknown',
});

export const CONTRIBUTION_CHECKLIST_STAGES = Object.freeze([
  Object.freeze({
    id: 'understand-issue',
    order: 1,
    title: 'Understand the issue',
    explanation: 'Read the issue title, description, labels, and acceptance scope carefully before editing code.',
  }),
  Object.freeze({
    id: 'review-guidelines',
    order: 2,
    title: 'Review repository contribution guidelines',
    explanation: 'Check CONTRIBUTING documentation, branch naming, and pull request rules provided by the repository.',
  }),
  Object.freeze({
    id: 'verify-prerequisites',
    order: 3,
    title: 'Verify development prerequisites',
    explanation: 'Confirm you have the required language knowledge, tools, Git workflow skills, and prerequisite background.',
  }),
  Object.freeze({
    id: 'prepare-environment',
    order: 4,
    title: 'Prepare the local environment',
    explanation: 'Install project dependencies, check required tool versions, and configure environment variables from documented templates.',
  }),
  Object.freeze({
    id: 'explore-code',
    order: 5,
    title: 'Explore relevant code',
    explanation: 'Start with files directly referenced in the issue, then read adjacent directories to see local conventions.',
  }),
  Object.freeze({
    id: 'plan-implementation',
    order: 6,
    title: 'Plan the implementation',
    explanation: 'Outline the minimal set of changes, affected modules, and edge cases before writing code.',
  }),
  Object.freeze({
    id: 'implement-change',
    order: 7,
    title: 'Implement the change',
    explanation: 'Write focused, readable code matching repository patterns and staying within the issue scope.',
  }),
  Object.freeze({
    id: 'run-tests',
    order: 8,
    title: 'Run relevant tests',
    explanation: 'Run documented repository tests, linters, or build checks locally to confirm your change works cleanly.',
  }),
  Object.freeze({
    id: 'review-changes',
    order: 9,
    title: 'Review the changes',
    explanation: 'Inspect your diff to ensure no unintended edits, leftover logs, or unverified assumptions remain.',
  }),
  Object.freeze({
    id: 'prepare-pr',
    order: 10,
    title: 'Prepare the pull request',
    explanation: 'Reference the issue number cleanly, summarize your changes and checks run, and open the PR per guidelines.',
  }),
]);

const STAGE_ID_SET = new Set(CONTRIBUTION_CHECKLIST_STAGES.map((s) => s.id));

const BEFORE_START_IDS = Object.freeze([
  'lang-check',
  'framework-check',
  'git-workflow',
  'issue-prerequisites',
  'docs-availability',
  'setup-readiness',
  'testing-readiness',
  'knowledge-gaps',
]);
const BEFORE_START_ID_SET = new Set(BEFORE_START_IDS);

const KNOWN_TECH_TERMS = Object.freeze([
  Object.freeze({
    id: 'good-first-issue',
    pattern: /\b(?:good\s*first\s*issue|first[- ]timers?[- ]only|starter|beginner)\b/i,
    term: 'Good First Issue',
    explanation: 'Label indicating maintainers tagged the task as approachable for first-time contributors; verify scope and setup before starting.',
  }),
  Object.freeze({
    id: 'unit-regression-test',
    pattern: /\b(?:unit\s*test|regression\s*test|integration\s*test|vitest|jest|pytest|junit|test\s*case)\b/i,
    term: 'Unit / Regression Test',
    explanation: 'Automated check verifying expected behavior so future edits do not break existing functionality.',
  }),
  Object.freeze({
    id: 'ci-workflow',
    pattern: /\b(?:ci|github\s*actions?|workflow|pipeline|build\s*check)\b/i,
    term: 'CI (Continuous Integration)',
    explanation: 'Automated checks that run tests and linters on pull requests to validate changes.',
  }),
  Object.freeze({
    id: 'lint-format',
    pattern: /\b(?:lint|eslint|prettier|flake8|ruff|clippy|formatter)\b/i,
    term: 'Linter / Formatter',
    explanation: 'Static analysis tool checking code style and common mistakes before review.',
  }),
  Object.freeze({
    id: 'rest-api',
    pattern: /\b(?:api|endpoint|rest|http|graphql|webhook|json\s*schema)\b/i,
    term: 'API / Endpoint',
    explanation: 'Structured interface or URL route used by client and server code to exchange data.',
  }),
  Object.freeze({
    id: 'docker-container',
    pattern: /\b(?:docker|container|dockerfile|compose)\b/i,
    term: 'Docker / Container',
    explanation: 'Packaged runtime environment used to run dependencies consistently across machines.',
  }),
]);

const KNOWN_LANGUAGE_NAMES = ['Python', 'JavaScript', 'TypeScript', 'Java', 'C/C++', 'Go', 'Rust'];

function getDefaultStorage() {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function normalizePathwayIssueKey(issueId) {
  return String(issueId || '').trim().toLowerCase();
}

function sanitizeIdList(list, allowedSet) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const clean = String(item || '').trim();
    if (allowedSet.has(clean) && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function sanitizeIssueRecord(key, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const canonicalId = String(raw.issueId || key || '').trim().slice(0, 180);
  if (!canonicalId) return null;
  return {
    issueId: canonicalId,
    completedSteps: sanitizeIdList(raw.completedSteps, STAGE_ID_SET),
    completedBeforeStart: sanitizeIdList(raw.completedBeforeStart, BEFORE_START_ID_SET),
    issueFingerprint: typeof raw.issueFingerprint === 'string' ? raw.issueFingerprint.slice(0, 320) : '',
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt.slice(0, 64) : '',
  };
}

function parseStoredEnvelope(rawText) {
  if (!rawText) {
    return {
      ok: true,
      exists: false,
      envelope: { schemaVersion: PATHWAY_SCHEMA_VERSION, updatedAt: null, issues: {} },
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: true,
      exists: true,
      corrupted: true,
      warning: 'Saved contribution checklist data was malformed and could not be loaded.',
      envelope: { schemaVersion: PATHWAY_SCHEMA_VERSION, updatedAt: null, issues: {} },
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: true,
      exists: true,
      corrupted: true,
      warning: 'Saved contribution checklist data had an invalid structure and was ignored.',
      envelope: { schemaVersion: PATHWAY_SCHEMA_VERSION, updatedAt: null, issues: {} },
    };
  }
  if (Number(parsed.schemaVersion) !== PATHWAY_SCHEMA_VERSION) {
    return {
      ok: true,
      exists: true,
      unsupportedVersion: true,
      warning: `Saved contribution checklist uses unsupported schema v${parsed.schemaVersion ?? 'unknown'} (expected v${PATHWAY_SCHEMA_VERSION}).`,
      envelope: { schemaVersion: PATHWAY_SCHEMA_VERSION, updatedAt: null, issues: {} },
    };
  }
  const issues = {};
  const rawIssues = parsed.issues && typeof parsed.issues === 'object' && !Array.isArray(parsed.issues)
    ? parsed.issues
    : {};
  for (const [k, val] of Object.entries(rawIssues)) {
    const normKey = normalizePathwayIssueKey(k);
    if (!normKey) continue;
    const cleanRec = sanitizeIssueRecord(normKey, val);
    if (cleanRec) issues[normKey] = cleanRec;
  }
  return {
    ok: true,
    exists: true,
    envelope: {
      schemaVersion: PATHWAY_SCHEMA_VERSION,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      issues,
    },
  };
}

/**
 * Versioned localStorage store for per-issue contribution checklists & personal pre-flight checks.
 * Strictly separated from repology_student_skill_profile_v1.
 */
export function createContributionPathwayStore({
  storage = null,
  storageKey = PATHWAY_STORAGE_KEY,
  backupKey = PATHWAY_BACKUP_KEY,
  nowFn = () => Date.now(),
} = {}) {
  const resolveStorage = () => storage || getDefaultStorage();

  const readKey = (key) => {
    const s = resolveStorage();
    if (!s || typeof s.getItem !== 'function') {
      return { ok: false, error: 'Browser storage is unavailable; checklist progress is session-only.' };
    }
    try {
      const raw = s.getItem(key);
      return parseStoredEnvelope(raw);
    } catch {
      return { ok: false, error: 'Browser storage could not be read; checklist progress is session-only.' };
    }
  };

  const writeKey = (key, envelope) => {
    const s = resolveStorage();
    if (!s || typeof s.setItem !== 'function') {
      return { ok: false, error: 'Browser storage is unavailable; checklist changes could not be saved.' };
    }
    try {
      s.setItem(key, JSON.stringify(envelope));
      return { ok: true };
    } catch {
      return { ok: false, error: 'Browser storage failed to write (quota exceeded or blocked).' };
    }
  };

  const getOrInitRecord = (envelope, issueId, fingerprint = '') => {
    const key = normalizePathwayIssueKey(issueId);
    const existing = envelope.issues[key];
    if (existing) {
      return {
        key,
        record: {
          ...existing,
          issueId: String(issueId || existing.issueId).trim(),
        },
      };
    }
    return {
      key,
      record: {
        issueId: String(issueId || '').trim(),
        completedSteps: [],
        completedBeforeStart: [],
        issueFingerprint: String(fingerprint || ''),
        updatedAt: new Date(nowFn()).toISOString(),
      },
    };
  };

  const mutateIssue = (issueId, updater, { issueFingerprint = '' } = {}) => {
    const key = normalizePathwayIssueKey(issueId);
    if (!key) return { ok: false, error: 'Valid issue identifier is required.' };
    const loaded = readKey(storageKey);
    if (!loaded.ok) return loaded;

    const envelope = loaded.envelope;
    const { record } = getOrInitRecord(envelope, issueId, issueFingerprint);
    const nextRecord = updater(record);
    nextRecord.updatedAt = new Date(nowFn()).toISOString();
    if (issueFingerprint && !nextRecord.issueFingerprint) {
      nextRecord.issueFingerprint = issueFingerprint;
    }

    const nextEnvelope = {
      schemaVersion: PATHWAY_SCHEMA_VERSION,
      updatedAt: nextRecord.updatedAt,
      issues: {
        ...envelope.issues,
        [key]: nextRecord,
      },
    };

    const saved = writeKey(storageKey, nextEnvelope);
    if (!saved.ok) return saved;
    return { ok: true, progress: nextRecord };
  };

  return {
    loadAll() {
      const loaded = readKey(storageKey);
      if (!loaded.ok) return { ok: false, error: loaded.error, issues: {} };
      return {
        ok: true,
        issues: loaded.envelope.issues,
        warning: loaded.warning || '',
        corrupted: Boolean(loaded.corrupted),
        unsupportedVersion: Boolean(loaded.unsupportedVersion),
      };
    },

    getIssueProgress(issueId) {
      const key = normalizePathwayIssueKey(issueId);
      const loaded = readKey(storageKey);
      if (!loaded.ok) return { ok: false, error: loaded.error, progress: null };
      return {
        ok: true,
        progress: key ? loaded.envelope.issues[key] || null : null,
        warning: loaded.warning || '',
        corrupted: Boolean(loaded.corrupted),
        unsupportedVersion: Boolean(loaded.unsupportedVersion),
      };
    },

    toggleStep(issueId, stageId, { issueFingerprint = '', completed } = {}) {
      if (!STAGE_ID_SET.has(stageId)) {
        return { ok: false, error: `Unknown checklist stage: ${stageId}` };
      }
      return mutateIssue(
        issueId,
        (rec) => {
          const set = new Set(rec.completedSteps);
          const shouldComplete = typeof completed === 'boolean' ? completed : !set.has(stageId);
          if (shouldComplete) set.add(stageId);
          else set.delete(stageId);
          return {
            ...rec,
            completedSteps: CONTRIBUTION_CHECKLIST_STAGES.map((s) => s.id).filter((id) => set.has(id)),
            ...(issueFingerprint ? { issueFingerprint } : {}),
          };
        },
        { issueFingerprint }
      );
    },

    toggleBeforeStart(issueId, itemId, { issueFingerprint = '', completed } = {}) {
      if (!BEFORE_START_ID_SET.has(itemId)) {
        return { ok: false, error: `Unknown prerequisite check: ${itemId}` };
      }
      return mutateIssue(
        issueId,
        (rec) => {
          const set = new Set(rec.completedBeforeStart);
          const shouldComplete = typeof completed === 'boolean' ? completed : !set.has(itemId);
          if (shouldComplete) set.add(itemId);
          else set.delete(itemId);
          return {
            ...rec,
            completedBeforeStart: BEFORE_START_IDS.filter((id) => set.has(id)),
            ...(issueFingerprint ? { issueFingerprint } : {}),
          };
        },
        { issueFingerprint }
      );
    },

    acknowledgeIssueState(issueId, issueFingerprint) {
      return mutateIssue(
        issueId,
        (rec) => ({
          ...rec,
          issueFingerprint: String(issueFingerprint || ''),
        }),
        { issueFingerprint }
      );
    },

    clearIssue(issueId) {
      const key = normalizePathwayIssueKey(issueId);
      if (!key) return { ok: false, error: 'Valid issue identifier is required.' };
      const loaded = readKey(storageKey);
      if (!loaded.ok) return loaded;

      const existing = loaded.envelope.issues[key];
      if (existing) {
        const backupLoaded = readKey(backupKey);
        const baseIssues = backupLoaded.ok ? backupLoaded.envelope.issues : {};
        writeKey(backupKey, {
          schemaVersion: PATHWAY_SCHEMA_VERSION,
          updatedAt: new Date(nowFn()).toISOString(),
          issues: {
            ...baseIssues,
            [key]: existing,
          },
        });
      }

      const nextIssues = { ...loaded.envelope.issues };
      delete nextIssues[key];
      const saved = writeKey(storageKey, {
        schemaVersion: PATHWAY_SCHEMA_VERSION,
        updatedAt: new Date(nowFn()).toISOString(),
        issues: nextIssues,
      });
      if (!saved.ok) return saved;
      return { ok: true, hadProgress: Boolean(existing) };
    },

    restoreIssue(issueId) {
      const key = normalizePathwayIssueKey(issueId);
      if (!key) return { ok: false, error: 'Valid issue identifier is required.' };
      const backupLoaded = readKey(backupKey);
      if (!backupLoaded.ok) return backupLoaded;
      const backedUp = backupLoaded.envelope.issues[key];
      if (!backedUp) {
        return { ok: false, error: 'No cleared checklist backup found for this issue.' };
      }

      const loaded = readKey(storageKey);
      if (!loaded.ok) return loaded;
      const saved = writeKey(storageKey, {
        schemaVersion: PATHWAY_SCHEMA_VERSION,
        updatedAt: new Date(nowFn()).toISOString(),
        issues: {
          ...loaded.envelope.issues,
          [key]: { ...backedUp, updatedAt: new Date(nowFn()).toISOString() },
        },
      });
      if (!saved.ok) return saved;
      return { ok: true, progress: backedUp };
    },

    hasBackup(issueId) {
      const key = normalizePathwayIssueKey(issueId);
      if (!key) return false;
      const backupLoaded = readKey(backupKey);
      return Boolean(backupLoaded.ok && backupLoaded.envelope.issues[key]);
    },

    clearAll() {
      const s = resolveStorage();
      if (!s || typeof s.removeItem !== 'function') {
        return { ok: false, error: 'Browser storage is unavailable.' };
      }
      const loaded = readKey(storageKey);
      if (loaded.ok && Object.keys(loaded.envelope.issues).length > 0) {
        writeKey(backupKey, {
          ...loaded.envelope,
          updatedAt: new Date(nowFn()).toISOString(),
        });
      }
      try {
        s.removeItem(storageKey);
        return { ok: true };
      } catch {
        return { ok: false, error: 'Could not clear checklist storage.' };
      }
    },

    restoreAll() {
      const backupLoaded = readKey(backupKey);
      if (!backupLoaded.ok) return backupLoaded;
      if (Object.keys(backupLoaded.envelope.issues).length === 0) {
        return { ok: false, error: 'No checklist backup available to restore.' };
      }
      const saved = writeKey(storageKey, {
        ...backupLoaded.envelope,
        updatedAt: new Date(nowFn()).toISOString(),
      });
      if (!saved.ok) return saved;
      return { ok: true, issues: backupLoaded.envelope.issues };
    },
  };
}

/**
 * Stable state fingerprint used to detect when issue actionability, archive status,
 * freshness, duplicate state, difficulty, body evidence, or setup verification changes.
 */
export function computePathwayIssueFingerprint(issueEval = {}, repoMeta = null, repoAnalysis = null, docEval = null) {
  const archived =
    repoAnalysis?.metadata?.archived === true
      ? 'archived'
      : repoMeta?.archived === true
        ? 'archived'
        : issueEval?.repoArchiveStatus || 'unknown';
  const effectiveDoc = docEval || (repoAnalysis ? evaluateOrgDocumentation(repoAnalysis) : null);
  return [
    String(issueEval?.state || 'UNKNOWN').toUpperCase(),
    issueEval?.isActionable === true ? 'actionable' : 'blocked',
    String(issueEval?.availabilityStatus || 'unknown'),
    issueEval?.assignmentKnown ? (issueEval.isUnassigned ? 'unassigned' : 'assigned') : 'assign-unknown',
    archived,
    String(issueEval?.duplicateInfo?.status || ISSUE_DUPLICATE_STATUS.NONE),
    String(issueEval?.freshness?.status || 'unknown'),
    String(issueEval?.difficulty || 'Unknown'),
    String(issueEval?.bodyStatus || 'unavailable'),
    effectiveDoc ? String(effectiveDoc.setupReadiness?.classification || 'Insufficient Information') : 'uninspected',
  ].join('|');
}

function collectSeasonContext(orgEntry, issueEval) {
  if (orgEntry) {
    const programKey = orgEntry.programKey || orgEntry.program || 'unknown';
    const isHistorical =
      orgEntry.seasonStatus === SEASON_STATUS.HISTORICAL ||
      orgEntry.yearStatus === SEASON_STATUS.HISTORICAL ||
      orgEntry.programStatus === SEASON_STATUS.HISTORICAL ||
      orgEntry.recommendationStatus === 'HISTORICAL_ONLY';
    const summaryList =
      programKey === 'gsoc' || programKey === 'gssoc'
        ? getBeginnerSeasonSummary(programKey, orgEntry.currentSeasonYear || orgEntry.year || 2027)
        : [];
    const matchedSummary = summaryList.find((s) => s.program === programKey) || null;
    const progLabel = orgEntry.programLabel || issueEval?.programLabel || (programKey === 'gssoc' ? 'GSSoC' : 'GSoC');
    return {
      program: programKey,
      programLabel: progLabel,
      year: orgEntry.year,
      isHistorical,
      statusLabel: isHistorical
        ? `Historical (${orgEntry.year || 'past season'}) — not active current-season participation`
        : orgEntry.seasonBadgeLabel || matchedSummary?.status || 'Verified participation record',
      detail: isHistorical
        ? orgEntry.seasonReason ||
          `Listed under historical ${progLabel} records only; verify current season participation separately.`
        : orgEntry.seasonReason ||
          matchedSummary?.reason ||
          `${progLabel} program records remain strictly isolated from other programs.`,
    };
  }
  return {
    program: 'unknown',
    programLabel: issueEval?.programLabel || 'Repository Issue',
    year: null,
    isHistorical: false,
    statusLabel: 'Program isolation preserved',
    detail: 'Evaluated strictly from repository and issue metadata without mixing GSoC and GSSoC records.',
  };
}

function extractVerifiedLanguages(issueEval, repoMeta, repoAnalysis, orgEntry) {
  const fromIssue = [];
  const lowerMatch = (txt) => KNOWN_LANGUAGE_NAMES.find((l) => txt.toLowerCase().includes(l.toLowerCase()) || (l === 'C/C++' && /\bc\+\+|\bclang|\bcpp\b/i.test(txt)));
  for (const skill of issueEval?.requiredSkills || []) {
    const matched = lowerMatch(String(skill || ''));
    if (matched && !fromIssue.includes(matched)) fromIssue.push(matched);
  }

  const fromRepo = [];
  const langMap = repoAnalysis?.languages && typeof repoAnalysis.languages === 'object' ? Object.keys(repoAnalysis.languages) : [];
  for (const raw of [...langMap, repoMeta?.language, ...(orgEntry?.languages || [])].filter(Boolean)) {
    const clean = String(raw).trim();
    const mapped = clean === 'C' || clean === 'C++' ? 'C/C++' : KNOWN_LANGUAGE_NAMES.find((l) => l.toLowerCase() === clean.toLowerCase()) || clean;
    if (mapped && !fromRepo.includes(mapped)) fromRepo.push(mapped);
  }
  return { fromIssue, fromRepo };
}

function extractTerminologyNotes(issueEval) {
  const haystack = [
    issueEval?.title || '',
    ...(issueEval?.labels || []),
    ...(issueEval?.requiredSkills || []),
    ...(issueEval?.prerequisites?.items || []),
    issueEval?.testingRequirements?.label || '',
    issueEval?.taskScope?.label || '',
  ]
    .filter(Boolean)
    .join(' ');

  const notes = [];
  for (const entry of KNOWN_TECH_TERMS) {
    if (entry.pattern.test(haystack)) {
      notes.push({
        term: entry.term,
        explanation: entry.explanation,
        evidenceSource: 'Matched verified issue title/labels/metadata',
      });
    }
  }
  return notes;
}

function buildDescriptionExcerpt(rawIssueBody) {
  const text = String(rawIssueBody || '')
    .replace(/```[\s\S]*?```/g, ' [code block] ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  return text.length > 360 ? `${text.slice(0, 357).trim()}...` : text;
}

function buildEnvironmentPrep({ repoFullName, repoAnalysis, docEval, orgEntry }) {
  const [owner, repo] = String(repoFullName || '').split('/');
  const repoHtmlUrl = owner && repo ? `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}` : '';

  if (!repoAnalysis) {
    const orgLinks = [];
    if (orgEntry?.officialUrl) orgLinks.push({ label: 'Organization Website', url: sanitizeExternalUrl(orgEntry.officialUrl, ''), source: 'Official organization directory' });
    if (orgEntry?.ideasUrl) orgLinks.push({ label: 'Official Ideas List', url: sanitizeExternalUrl(orgEntry.ideasUrl, ''), source: 'Official organization directory' });
    if (repoHtmlUrl) orgLinks.push({ label: 'GitHub Repository', url: repoHtmlUrl, source: 'GitHub canonical URL' });

    return {
      hasInspectedRepo: false,
      hasVerifiedSetup: false,
      missingSetupNotice: 'Setup instructions could not be verified.',
      statusSummary: 'Repository documentation and manifests have not been inspected in this session yet.',
      docsClassification: 'Insufficient Information',
      setupClassification: 'Insufficient Information',
      setupItems: [],
      toolsAndVersions: [],
      manifests: [],
      envRequirements: {
        status: 'unavailable',
        provenance: 'unavailable',
        detail: 'Environment variable templates (.env.example) have not been inspected yet.',
      },
      testingCommands: {
        status: 'unavailable',
        provenance: 'unavailable',
        commands: [],
        detail: 'Testing instructions could not be verified without repository inspection.',
      },
      officialLinks: orgLinks.filter((l) => l.url),
    };
  }

  const effectiveDoc = docEval || evaluateOrgDocumentation(repoAnalysis);
  const setupReadiness = effectiveDoc.setupReadiness || {};
  const checksById = new Map((effectiveDoc.checks || []).map((c) => [c.id, c]));
  const readmeCheck = checksById.get('readme');
  const setupCheck = checksById.get('setupClarity');
  const contribCheck = checksById.get('contributing');
  const prTemplateCheck = checksById.get('issuePrGuidelines');
  const testCheck = checksById.get('testing');

  const setupItems = [];
  if (readmeCheck) {
    setupItems.push({
      category: 'README documentation',
      source: 'README',
      provenance: readmeCheck.provenance,
      status: readmeCheck.status,
      detail: readmeCheck.detail,
      evidenceUrl: readmeCheck.evidenceUrl || null,
    });
  }
  if (contribCheck) {
    setupItems.push({
      category: 'Contribution guidelines',
      source: contribCheck.status === 'pass' ? 'CONTRIBUTING.md' : 'Repository docs check',
      provenance: contribCheck.provenance,
      status: contribCheck.status,
      detail: contribCheck.detail,
      evidenceUrl: contribCheck.evidenceUrl || null,
    });
  }
  if (setupCheck) {
    setupItems.push({
      category: 'Setup & installation guide',
      source: setupReadiness.dependencyInstall?.status === 'present' ? 'README / Manifest' : 'README',
      provenance: setupCheck.provenance,
      status: setupCheck.status,
      detail: setupCheck.detail,
      evidenceUrl: setupCheck.evidenceUrl || null,
    });
  }

  if (prTemplateCheck && prTemplateCheck.status === 'pass') {
    setupItems.push({
      category: 'Issue & PR templates',
      source: 'Repository templates',
      provenance: prTemplateCheck.provenance,
      status: prTemplateCheck.status,
      detail: prTemplateCheck.detail,
      evidenceUrl: prTemplateCheck.evidenceUrl || null,
    });
  }

  const rawGuides = Array.isArray(repoAnalysis.setupGuides) ? repoAnalysis.setupGuides : [];
  for (const guide of rawGuides.slice(0, 8)) {
    const cmd = String(guide?.command || '').trim();
    if (!cmd) continue;
    const isVerifiedGuide = Boolean(guide?.verified || guide?.confidence === 'Repository-confirmed');
    setupItems.push({
      category: guide?.title || guide?.category || 'Setup command',
      source: guide?.source || (isVerifiedGuide ? 'Manifest / CI' : 'README'),
      provenance: isVerifiedGuide ? 'verified' : 'estimate',
      status: isVerifiedGuide ? 'pass' : 'partial',
      command: cmd,
      detail: `${guide?.title || 'Command'} (from ${guide?.source || (isVerifiedGuide ? 'manifest / CI' : 'repository inspection')}; static read only — not executed).`,
      evidenceUrl: null,
    });
  }

  const manifestTypeLabel =
    repoAnalysis.depData?.manifestType &&
    repoAnalysis.depData.manifestType !== 'none' &&
    !String(repoAnalysis.depData.manifestType).startsWith('malformed')
      ? String(repoAnalysis.depData.manifestType)
      : '';
  const manifests = [
    ...(manifestTypeLabel ? [manifestTypeLabel] : []),
    ...(Array.isArray(repoAnalysis.depData?.manifests)
      ? repoAnalysis.depData.manifests.map((m) => (typeof m === 'string' ? m : m?.path || m?.name)).filter(Boolean)
      : []),
  ];

  const treeFiles = Array.isArray(repoAnalysis.treeEntries) ? repoAnalysis.treeEntries : [];
  const runtimeFiles = treeFiles
    .map((e) => String(e?.path || ''))
    .filter((p) =>
      /(?:^|\/)(?:\.nvmrc|\.node-version|\.python-version|runtime\.txt|rust-toolchain(?:\.toml)?|\.tool-versions|Dockerfile|docker-compose\.ya?ml|package\.json|pyproject\.toml|requirements\.txt|Cargo\.toml|go\.mod|pom\.xml)$/i.test(
        p
      )
    )
    .slice(0, 12);

  const toolsList = [
    ...(setupReadiness.toolsAndVersions?.items || []).map((t) => ({ label: t, source: 'Tool/runtime inspection', provenance: setupReadiness.toolsAndVersions?.provenance || 'estimate' })),
    ...runtimeFiles
      .filter((f) => /^\.(?:nvmrc|node-version|python-version|tool-versions)|rust-toolchain|runtime\.txt$/i.test(f))
      .map((f) => ({ label: `Runtime version file: ${f}`, source: f, provenance: 'verified' })),
  ];

  const hasConcreteInstallCmd =
    setupReadiness.dependencyInstall?.status === 'present' &&
    Array.isArray(setupReadiness.dependencyInstall?.commands) &&
    setupReadiness.dependencyInstall.commands.length > 0;
  const hasGuideInstall = rawGuides.some(
    (g) => (g?.verified || g?.confidence === 'Repository-confirmed') && (g.category === 'install' || g.category === 'setup')
  );
  const hasVerifiedSetup = Boolean(
    (setupCheck?.status === 'pass' || hasConcreteInstallCmd || hasGuideInstall || effectiveDoc.documentationStages?.setupStepsVerifiable?.met) &&
    setupReadiness.classification !== 'Insufficient Information'
  );

  const officialLinks = [];
  const pushLink = (label, url, source) => {
    const safe = sanitizeExternalUrl(url, '');
    if (safe && !officialLinks.some((x) => x.url === safe)) {
      officialLinks.push({ label, url: safe, source });
    }
  };
  for (const dl of effectiveDoc.discoverableLinks || []) {
    pushLink(dl.label, dl.url, 'Verified repository file');
  }
  if (repoHtmlUrl) pushLink('GitHub Repository', repoHtmlUrl, 'GitHub canonical URL');
  if (orgEntry?.officialUrl) pushLink('Organization Website', orgEntry.officialUrl, 'Official directory');
  if (orgEntry?.ideasUrl) pushLink('Official Ideas List', orgEntry.ideasUrl, 'Official directory');

  return {
    hasInspectedRepo: true,
    hasVerifiedSetup,
    missingSetupNotice: hasVerifiedSetup ? '' : 'Setup instructions could not be verified.',
    statusSummary: setupReadiness.summary || effectiveDoc.summary,
    docsClassification: effectiveDoc.classification,
    setupClassification: setupReadiness.classification || 'Insufficient Information',
    setupItems,
    toolsAndVersions: toolsList,
    manifests: [...new Set([...manifests, ...runtimeFiles.filter((f) => !toolsList.some((t) => t.source === f))])],
    envRequirements: {
      status: setupReadiness.envRequirements?.status || 'unavailable',
      provenance: setupReadiness.envRequirements?.provenance || 'unavailable',
      detail: setupReadiness.envRequirements?.detail || 'Environment configuration could not be verified.',
    },
    testingCommands: {
      status: setupReadiness.buildAndTestCommands?.status || testCheck?.status || 'unavailable',
      provenance: setupReadiness.buildAndTestCommands?.provenance || testCheck?.provenance || 'unavailable',
      commands: [...(setupReadiness.buildAndTestCommands?.commands || [])],
      detail: setupReadiness.buildAndTestCommands?.detail || testCheck?.detail || 'No verified test commands detected.',
    },
    missingOrAmbiguousSteps: [...(setupReadiness.missingOrAmbiguousSteps || [])],
    officialLinks,
  };
}

function buildUnderstandCodebase({ issueEval, repoMeta, repoAnalysis, docEval, environmentPrep }) {
  const referencedFiles = Array.isArray(issueEval?.taskScope?.referencedFiles)
    ? [...issueEval.taskScope.referencedFiles]
    : [];
  const confirmedFilesInRepo = Array.isArray(issueEval?.taskScope?.matchedFilesInRepo)
    ? [...issueEval.taskScope.matchedFilesInRepo]
    : [];

  const treeEntries = Array.isArray(repoAnalysis?.treeEntries) ? repoAnalysis.treeEntries : [];
  const topDirs = [];
  const testLocations = [];
  const seenDirs = new Set();
  for (const entry of treeEntries) {
    const p = String(entry?.path || '').trim();
    if (!p) continue;
    const top = p.split('/')[0];
    if ((entry.type === 'tree' || p.includes('/')) && top && !seenDirs.has(top)) {
      seenDirs.add(top);
      topDirs.push(p.includes('/') ? `${top}/` : p);
    }
    if (/(?:^|\/)(?:test|tests|__tests__|spec|vitest\.config|jest\.config|pytest\.ini|pyproject\.toml|\.github\/workflows)/i.test(p)) {
      if (testLocations.length < 6 && !testLocations.includes(p)) {
        testLocations.push(p);
      }
    }
  }

  const relevantTechnologies = [];
  const addTech = (name, source, provenance) => {
    if (!name || relevantTechnologies.some((t) => t.name.toLowerCase() === name.toLowerCase())) return;
    relevantTechnologies.push({ name, source, provenance });
  };
  if (repoAnalysis?.languages) {
    for (const lang of Object.keys(repoAnalysis.languages)) {
      addTech(lang, 'GitHub language stats', 'verified');
    }
  } else if (repoMeta?.language) {
    addTech(repoMeta.language, 'Repository primary language metadata', 'estimate');
  }
  for (const req of issueEval?.requiredSkills || []) {
    if (req && req !== 'Specific skills not named in issue') {
      addTech(req, 'Issue metadata/evidence', 'verified');
    }
  }
  for (const m of environmentPrep.manifests || []) {
    addTech(`Manifest: ${m}`, 'Repository manifest', 'verified');
  }

  const effectiveDoc = docEval || (repoAnalysis ? evaluateOrgDocumentation(repoAnalysis) : null);
  const missingContext = [];
  if (referencedFiles.length === 0) {
    missingContext.push('Issue evidence did not explicitly name target file paths.');
  }
  if (!repoAnalysis) {
    missingContext.push('Repository directory tree and test structure have not been inspected yet.');
  } else {
    if (repoAnalysis.treeTruncated) {
      missingContext.push('Repository file tree was truncated by GitHub; deeper nested files may not appear.');
    }
    if (repoAnalysis.treeError) {
      missingContext.push(`Repository file tree could not be loaded (${repoAnalysis.treeError.message || 'API error'}).`);
    }
    if (repoAnalysis.readmeError) {
      missingContext.push(`README could not be loaded (${repoAnalysis.readmeError.message || 'API error'}).`);
    }
  }
  for (const lim of issueEval?.evidenceLimitations || []) {
    if (!missingContext.includes(lim)) missingContext.push(lim);
  }

  return {
    referencedFiles,
    confirmedFilesInRepo,
    referencedNote:
      referencedFiles.length > 0
        ? 'Referenced directly in issue evidence; verify whether additional files are also affected before editing.'
        : 'No file paths were directly referenced in the available issue evidence.',
    discoveredDirectories: topDirs.slice(0, 12),
    discoveredNote:
      topDirs.length > 0
        ? 'Discovered during repository inspection only — not identified as the issue fix location.'
        : 'No repository directory structure inspected yet.',
    relevantTechnologies,
    testingStructure: {
      statusLabel: effectiveDoc?.testingReadiness?.statusLabel || (repoAnalysis ? 'No test structure detected' : 'Not inspected yet'),
      detail: effectiveDoc?.testingReadiness?.detail || environmentPrep.testingCommands.detail,
      commands: environmentPrep.testingCommands.commands || [],
      testPaths: testLocations,
      provenance: effectiveDoc?.testingReadiness?.provenance || 'unavailable',
    },
    missingContext,
  };
}

function buildBeforeYouStartChecks({
  issueEval,
  repoMeta,
  repoAnalysis,
  docEval,
  skillProfile,
  skillMatch,
  orgEntry,
  environmentPrep,
  completedSet,
}) {
  const hasProfile = hasConfiguredSkillProfile(skillProfile);
  const effectiveDoc = docEval || (repoAnalysis ? evaluateOrgDocumentation(repoAnalysis) : null);
  const checksById = new Map((effectiveDoc?.checks || []).map((c) => [c.id, c]));
  const langs = extractVerifiedLanguages(issueEval, repoMeta, repoAnalysis, orgEntry);
  const combinedLangs = [...new Set([...langs.fromIssue, ...langs.fromRepo])];

  const items = [];
  const pushItem = (id, label, verifiedStatus, provenance, detail) => {
    items.push({
      id,
      label,
      verifiedStatus,
      provenance,
      detail,
      personalCompleted: completedSet.has(id),
    });
  };

  // 1. Required programming language
  if (combinedLangs.length === 0) {
    pushItem(
      'lang-check',
      'Required programming language',
      BEFORE_START_STATUS.UNKNOWN,
      'unavailable',
      'Neither the issue nor repository metadata provides verified language details.'
    );
  } else if (!hasProfile) {
    pushItem(
      'lang-check',
      'Required programming language',
      BEFORE_START_STATUS.NEEDS_ATTENTION,
      langs.fromIssue.length > 0 ? 'verified' : 'estimate',
      `Detected language(s): ${combinedLangs.join(', ')}. Configure your Student Skill Profile to verify familiarity.`
    );
  } else {
    const knownLangs = new Set(skillProfile?.languages?.known || []);
    const familiarLangs = new Set(skillProfile?.languages?.familiar || []);
    const matchedKnown = combinedLangs.filter((l) => knownLangs.has(l));
    const matchedFamiliar = combinedLangs.filter((l) => familiarLangs.has(l));
    if (matchedKnown.length > 0) {
      pushItem(
        'lang-check',
        'Required programming language',
        BEFORE_START_STATUS.VERIFIED,
        langs.fromIssue.length > 0 ? 'verified' : 'estimate',
        `Matched Known language: ${matchedKnown.join(', ')}.${langs.fromIssue.length === 0 ? ' (Repo language only — issue did not explicitly list a language.)' : ''}`
      );
    } else if (matchedFamiliar.length > 0 && issueEval?.difficulty === 'Easy') {
      pushItem(
        'lang-check',
        'Required programming language',
        BEFORE_START_STATUS.VERIFIED,
        'estimate',
        `Basic familiarity with ${matchedFamiliar.join(', ')} matches this Easy issue.`
      );
    } else {
      pushItem(
        'lang-check',
        'Required programming language',
        BEFORE_START_STATUS.NEEDS_ATTENTION,
        langs.fromIssue.length > 0 ? 'verified' : 'estimate',
        `Uses ${combinedLangs.join(', ')}; review or practice before coding.`
      );
    }
  }

  // 2. Required frameworks & technologies
  if (skillMatch?.neededSkills?.length > 0) {
    pushItem(
      'framework-check',
      'Required frameworks & technologies',
      BEFORE_START_STATUS.NEEDS_ATTENTION,
      'verified',
      `Issue or repo evidence points to unfamiliar skills: ${skillMatch.neededSkills.join(', ')}.`
    );
  } else if (issueEval?.bodyStatus === 'unavailable' && !repoAnalysis?.depData?.hasManifest) {
    pushItem(
      'framework-check',
      'Required frameworks & technologies',
      BEFORE_START_STATUS.UNKNOWN,
      'unavailable',
      'Issue-specific framework or library prerequisites could not be verified.'
    );
  } else if (skillMatch?.matchedSkills?.length > 0 || (hasProfile && issueEval?.bodyStatus === 'present')) {
    pushItem(
      'framework-check',
      'Required frameworks & technologies',
      BEFORE_START_STATUS.VERIFIED,
      issueEval?.bodyStatus === 'present' ? 'verified' : 'estimate',
      skillMatch?.matchedSkills?.length > 0
        ? `Compatible technologies confirmed: ${skillMatch.matchedSkills.join(', ')}.`
        : 'No missing framework requirements detected in verified issue evidence.'
    );
  } else {
    pushItem(
      'framework-check',
      'Required frameworks & technologies',
      BEFORE_START_STATUS.UNKNOWN,
      'unavailable',
      'Set up your skill profile and check issue details for framework prerequisites.'
    );
  }

  // 3. Git and GitHub familiarity
  const hasGitKnown = Boolean(skillProfile?.frameworks?.known?.includes('Git'));
  const hasGitFamiliar = Boolean(skillProfile?.frameworks?.familiar?.includes('Git'));
  pushItem(
    'git-workflow',
    'Git & GitHub workflow familiarity',
    hasGitKnown ? BEFORE_START_STATUS.VERIFIED : BEFORE_START_STATUS.NEEDS_ATTENTION,
    hasProfile ? 'verified' : 'unavailable',
    hasGitKnown
      ? 'Git is listed as Known in your Student Skill Profile.'
      : hasGitFamiliar
        ? 'You marked Basic familiarity with Git; double-check fork, branch, commit, and PR steps.'
        : 'Contributing requires creating a fork, feature branch, commit, and pull request on GitHub.'
  );

  // 4. Relevant prerequisites & blockers
  const prereqItems = issueEval?.prerequisites?.items || [];
  const hasBlocker =
    !issueEval?.isActionable ||
    (issueEval?.dependencies?.items || []).some((d) => /blocked|external/i.test(d)) ||
    (skillProfile?.experienceLevel === 'beginner' && issueEval?.difficulty === 'Hard');
  if (hasBlocker) {
    pushItem(
      'issue-prerequisites',
      'Issue prerequisites & blockers',
      BEFORE_START_STATUS.NEEDS_ATTENTION,
      'verified',
      !issueEval?.isActionable
        ? `Issue is not actionable (${issueEval?.availabilityStatus}: ${issueEval?.actionabilityReason}).`
        : skillProfile?.experienceLevel === 'beginner' && issueEval?.difficulty === 'Hard'
          ? 'Hard technical difficulty combined with Beginner experience level raises prerequisite risk.'
          : `Dependencies/prerequisites need attention: ${prereqItems.join(', ')}.`
    );
  } else if (issueEval?.bodyStatus === 'unavailable' || issueEval?.bodyStatus === 'empty' || issueEval?.confidence === ASSESSMENT_CONFIDENCE.INSUFFICIENT) {
    pushItem(
      'issue-prerequisites',
      'Issue prerequisites & blockers',
      BEFORE_START_STATUS.UNKNOWN,
      'unavailable',
      'Issue description details are unavailable or empty; read the GitHub issue directly to verify prerequisites.'
    );
  } else {
    pushItem(
      'issue-prerequisites',
      'Issue prerequisites & blockers',
      BEFORE_START_STATUS.VERIFIED,
      'verified',
      `${prereqItems.join(', ')}. ${issueEval?.prerequisites?.detail || ''}`.trim()
    );
  }

  // 5. Documentation availability
  if (!effectiveDoc) {
    pushItem(
      'docs-availability',
      'Documentation availability',
      BEFORE_START_STATUS.UNKNOWN,
      'unavailable',
      'Repository documentation has not been inspected yet. Run Inspect Repository Docs / Analyze Repo.'
    );
  } else if (
    (effectiveDoc.classification === 'Beginner Friendly' && checksById.get('contributing')?.status === 'pass') ||
    (checksById.get('readme')?.status === 'pass' &&
      checksById.get('setupClarity')?.status === 'pass' &&
      checksById.get('contributing')?.status === 'pass' &&
      checksById.get('testing')?.status === 'pass')
  ) {
    pushItem(
      'docs-availability',
      'Documentation availability',
      BEFORE_START_STATUS.VERIFIED,
      effectiveDoc.documentationQuality?.provenance || 'verified',
      effectiveDoc.summary
    );
  } else {
    pushItem(
      'docs-availability',
      'Documentation availability',
      BEFORE_START_STATUS.NEEDS_ATTENTION,
      effectiveDoc.documentationQuality?.provenance || 'estimate',
      `${effectiveDoc.classification}: ${effectiveDoc.summary}`
    );
  }

  // 6. Setup readiness
  if (!repoAnalysis || effectiveDoc?.setupReadiness?.classification === 'Insufficient Information') {
    pushItem(
      'setup-readiness',
      'Local setup readiness',
      BEFORE_START_STATUS.UNKNOWN,
      'unavailable',
      environmentPrep.missingSetupNotice || 'Local setup readiness could not be verified.'
    );
  } else if (environmentPrep.hasVerifiedSetup && effectiveDoc.setupReadiness.classification === 'Easy' && !effectiveDoc.setupReadiness.missingOrAmbiguousSteps?.length) {
    pushItem(
      'setup-readiness',
      'Local setup readiness',
      BEFORE_START_STATUS.VERIFIED,
      effectiveDoc.setupReadiness.provenance,
      effectiveDoc.setupReadiness.summary
    );
  } else if (
    environmentPrep.hasVerifiedSetup &&
    effectiveDoc.setupReadiness.classification === 'Medium' &&
    effectiveDoc.setupReadiness.envRequirements?.status !== 'ambiguous' &&
    effectiveDoc.setupReadiness.envRequirements?.status !== 'unavailable'
  ) {
    pushItem(
      'setup-readiness',
      'Local setup readiness',
      BEFORE_START_STATUS.VERIFIED,
      effectiveDoc.setupReadiness.provenance,
      effectiveDoc.setupReadiness.summary
    );
  } else {
    pushItem(
      'setup-readiness',
      'Local setup readiness',
      BEFORE_START_STATUS.NEEDS_ATTENTION,
      effectiveDoc.setupReadiness.provenance || 'estimate',
      environmentPrep.missingSetupNotice || effectiveDoc.setupReadiness.summary
    );
  }

  // 7. Testing readiness
  const testStatus = checksById.get('testing')?.status;
  if (!repoAnalysis) {
    pushItem(
      'testing-readiness',
      'Testing readiness',
      BEFORE_START_STATUS.UNKNOWN,
      'unavailable',
      `Issue testing scope: ${issueEval?.testingRequirements?.label || 'Unknown'}. Repository test setup not inspected yet.`
    );
  } else if (testStatus === 'pass' || (issueEval?.testingRequired === 'No' && effectiveDoc?.documentationStages?.fileExists?.met !== false)) {
    pushItem(
      'testing-readiness',
      'Testing readiness',
      BEFORE_START_STATUS.VERIFIED,
      effectiveDoc?.testingReadiness?.provenance || 'verified',
      environmentPrep.testingCommands.detail
    );
  } else if (testStatus === 'unavailable') {
    pushItem(
      'testing-readiness',
      'Testing readiness',
      BEFORE_START_STATUS.UNKNOWN,
      'unavailable',
      environmentPrep.testingCommands.detail
    );
  } else {
    pushItem(
      'testing-readiness',
      'Testing readiness',
      BEFORE_START_STATUS.NEEDS_ATTENTION,
      effectiveDoc?.testingReadiness?.provenance || 'estimate',
      environmentPrep.testingCommands.detail
    );
  }

  // 8. Potential missing knowledge
  const hasUnknownReqs =
    !hasProfile ||
    skillMatch?.classification === SKILL_MATCH_STATUS.INSUFFICIENT ||
    (issueEval?.bodyStatus !== 'present' && (skillMatch?.missingEvidence?.length || 0) > 0);
  const hasConcreteKnowledgeGaps =
    skillMatch?.neededSkills?.length > 0 ||
    skillMatch?.classification === SKILL_MATCH_STATUS.LEARNING ||
    skillMatch?.classification === SKILL_MATCH_STATUS.NOT_RECOMMENDED ||
    (skillProfile?.experienceLevel === 'beginner' && issueEval?.difficulty === 'Hard');

  if (hasConcreteKnowledgeGaps) {
    pushItem(
      'knowledge-gaps',
      'Potential missing knowledge',
      BEFORE_START_STATUS.NEEDS_ATTENTION,
      'verified',
      skillMatch?.neededSkills?.length > 0
        ? `Unfamiliar requirements: ${skillMatch.neededSkills.join(', ')}.`
        : skillMatch?.why || 'Issue requirements exceed your current profile comfort level.'
    );
  } else if (hasUnknownReqs) {
    pushItem(
      'knowledge-gaps',
      'Potential missing knowledge',
      BEFORE_START_STATUS.UNKNOWN,
      'unavailable',
      !hasProfile
        ? 'Create a Student Skill Profile to compare issue requirements against what you know.'
        : skillMatch?.missingEvidence?.length > 0
          ? `Unverified requirements remain (${skillMatch.missingEvidence.join(' ')}).`
          : 'Issue requirements could not be verified locally to check knowledge gaps.'
    );
  } else {
    pushItem(
      'knowledge-gaps',
      'Potential missing knowledge',
      BEFORE_START_STATUS.VERIFIED,
      'verified',
      skillMatch?.learnableSkills?.length > 0
        ? `Core skills covered; optional learning areas: ${skillMatch.learnableSkills.join(', ')}.`
        : 'No verified knowledge gaps identified against your profile.'
    );
  }

  return items;
}

function buildChecklistWithGuidance({
  issueEval,
  environmentPrep,
  understandCodebase,
  beforeYouStart,
  completedStepSet,
}) {
  const hasReferenced = understandCodebase.referencedFiles.length > 0;
  const setupCmds = environmentPrep.setupItems
    .filter((i) => i.command)
    .map((i) => `${i.command} (${i.source})`)
    .slice(0, 3);
  const testCmds = environmentPrep.testingCommands.commands.slice(0, 3);
  const contribItem = environmentPrep.setupItems.find((i) => i.category === 'Contribution guidelines');
  const needsAttnLabels = beforeYouStart
    .filter((i) => i.verifiedStatus !== BEFORE_START_STATUS.VERIFIED)
    .map((i) => i.label);

  const stageGuidance = {
    'understand-issue': issueEval?.bodyStatus === 'present'
      ? `Issue summary evidence is available (${issueEval.estimatedEffort}). Read ${issueEval.htmlUrl || 'the GitHub issue'} for full context.`
      : 'Issue body evidence could not be verified locally — read the full GitHub issue before acting.',
    'review-guidelines': contribItem?.status === 'pass'
      ? `${contribItem.detail}`
      : 'CONTRIBUTING.md was not verified; check the repository README or PR template before opening a PR.',
    'verify-prerequisites': needsAttnLabels.length > 0
      ? `Items needing review in Before You Start: ${needsAttnLabels.join(', ')}.`
      : 'Core language, workflow, and prerequisite checks look clear.',
    'prepare-environment': setupCmds.length > 0
      ? `Verified setup steps detected: ${setupCmds.join(' · ')}.`
      : environmentPrep.missingSetupNotice || 'Verify local installation steps from the repository directly.',
    'explore-code': hasReferenced
      ? `Start with issue-referenced file(s): ${understandCodebase.referencedFiles.slice(0, 4).join(', ')}.`
      : understandCodebase.discoveredDirectories.length > 0
        ? `No files referenced in issue; discovered repo folders include ${understandCodebase.discoveredDirectories.slice(0, 4).join(', ')}.`
        : 'Inspect the repository directory layout on GitHub before planning edits.',
    'plan-implementation': `Estimated task scope: ${issueEval?.taskScope?.label || 'Unverified'}.`,
    'implement-change': 'Keep changes scoped tightly to the issue goal.',
    'run-tests': testCmds.length > 0
      ? `Detected test command(s): ${testCmds.join(' / ')} (${environmentPrep.testingCommands.provenance}).`
      : `Testing scope: ${issueEval?.testingRequirements?.label || 'Unverified'}. No verified local test command detected.`,
    'review-changes': 'Inspect your git diff and confirm tests and linting still pass.',
    'prepare-pr': `Reference #${issueEval?.number ?? ''} clearly and disclose any manual verification checks run.`,
  };

  return CONTRIBUTION_CHECKLIST_STAGES.map((stage) => ({
    ...stage,
    guidance: stageGuidance[stage.id] || stage.explanation,
    completed: completedStepSet.has(stage.id),
  }));
}

function classifyContributionReadiness({
  issueEval,
  repoAnalysis,
  docEval,
  skillProfile,
  skillMatch,
  beforeYouStart,
  environmentPrep,
  understandIssue,
  isStaleFallback,
  stateChangedSinceProgress,
}) {
  const hasProfile = hasConfiguredSkillProfile(skillProfile);
  const evidence = [];
  const outstandingItems = [];
  const verificationLimits = [];

  if (understandIssue.seasonStatus.isHistorical) {
    verificationLimits.push(understandIssue.seasonStatus.statusLabel);
  }
  if (stateChangedSinceProgress) {
    verificationLimits.push('Saved checklist state belonged to an earlier issue or repository snapshot; readiness was recomputed from the latest evidence.');
  }

  // Rule 1: Non-actionable ALWAYS produces Not Actionable (even with Strong Match or completed checklist)
  const isArchived = issueEval?.repoArchiveStatus === 'archived' || repoAnalysis?.metadata?.archived === true;
  const isDuplicate = issueEval?.duplicateInfo?.status === ISSUE_DUPLICATE_STATUS.VERIFIED_DUPLICATE;
  const isClosedOrBlocked = !issueEval?.isActionable || String(issueEval?.state || 'OPEN').toUpperCase() !== 'OPEN';

  if (isArchived || isDuplicate || isClosedOrBlocked) {
    if (isArchived) {
      evidence.push('Repository is archived on GitHub and does not accept new pull requests.');
      outstandingItems.push('Choose a repository that is verified active.');
    }
    if (isDuplicate) {
      evidence.push(issueEval?.duplicateInfo?.reason || 'Issue is marked or verified as a duplicate.');
      outstandingItems.push(`Check original issue ${issueEval?.duplicateInfo?.targetLabel || ''} instead.`.trim());
    }
    if (!isArchived && !isDuplicate) {
      evidence.push(issueEval?.actionabilityReason || `Issue is ${issueEval?.availabilityStatus || 'unavailable'} and cannot be worked on safely.`);
      outstandingItems.push('Pick an open, unassigned, unblocked issue before starting work.');
    }
    return {
      status: CONTRIBUTION_READINESS.NOT_ACTIONABLE,
      tone: 'critical',
      summary: 'Do not start work on this issue — current repository or issue status is not actionable.',
      evidence,
      outstandingItems,
      verificationLimits,
    };
  }

  // Rule 2: Missing issue requirements or unverified core context -> Insufficient Information
  const missingIssueReqs =
    issueEval?.bodyStatus === 'unavailable' ||
    issueEval?.bodyStatus === 'empty' ||
    issueEval?.confidence === ASSESSMENT_CONFIDENCE.INSUFFICIENT ||
    issueEval?.difficulty === 'Unknown';
  const skillInsufficient = hasProfile && skillMatch?.classification === SKILL_MATCH_STATUS.INSUFFICIENT;
  const repoNotInspected = !repoAnalysis;
  const docSetupCriticalInsufficient = docEval?.setupReadiness?.classification === 'Insufficient Information';

  if (missingIssueReqs || skillInsufficient || isStaleFallback || repoNotInspected || docSetupCriticalInsufficient) {
    if (missingIssueReqs) {
      evidence.push(
        `Issue requirements could not be verified reliably (description: ${issueEval?.bodyStatus || 'unavailable'}, confidence: ${issueEval?.confidence || 'Insufficient'}).`
      );
      outstandingItems.push('Read the full issue on GitHub and inspect its requirements before planning work.');
    }
    if (skillInsufficient) {
      evidence.push(skillMatch?.why || 'Skill requirements could not be determined from available issue evidence.');
      outstandingItems.push('Verify required languages/frameworks directly from the issue and repository.');
    }
    if (repoNotInspected) {
      evidence.push('Setup instructions could not be verified because repository documentation has not been inspected yet.');
      outstandingItems.push('Click Inspect Repository Docs to verify README, CONTRIBUTING, and local setup commands.');
    } else if (docSetupCriticalInsufficient) {
      evidence.push(docEval?.setupReadiness?.summary || 'Repository documentation/manifest data failed to load sufficiently.');
      outstandingItems.push('Re-check repository documentation to verify setup and test instructions.');
    }
    if (isStaleFallback) {
      evidence.push('Issue list came from a stale fallback cache and needs live revalidation.');
      outstandingItems.push('Revalidate the issue list before starting.');
    }
    if (hasProfile && skillMatch?.classification === SKILL_MATCH_STATUS.STRONG) {
      verificationLimits.push('A Strong skill match does not establish readiness while issue requirements or setup evidence remain unverified.');
    }
    return {
      status: CONTRIBUTION_READINESS.INSUFFICIENT_INFO,
      tone: 'default',
      summary: 'Critical issue or setup evidence is missing or unverified — verify missing information before starting.',
      evidence,
      outstandingItems,
      verificationLimits,
    };
  }

  // Rule 3: Preparation Needed for missing setup docs, unresolved prerequisites, stale/related warnings, Beginner+Hard, etc.
  const isStaleIssue = issueEval?.freshness?.status === ISSUE_FRESHNESS.STALE;
  const isPossibleRelated =
    issueEval?.duplicateInfo?.status === ISSUE_DUPLICATE_STATUS.LIKELY_DUPLICATE ||
    issueEval?.duplicateInfo?.status === ISSUE_DUPLICATE_STATUS.RELATED;
  const setupMissing = !environmentPrep.hasVerifiedSetup || docEval?.setupReadiness?.classification === 'Hard';
  const attentionItems = beforeYouStart.filter((i) => i.verifiedStatus !== BEFORE_START_STATUS.VERIFIED);
  const isBeginnerOnHard = hasProfile && skillProfile?.experienceLevel === 'beginner' && issueEval?.difficulty === 'Hard';
  const isLearningOrIncompatible =
    hasProfile &&
    (skillMatch?.classification === SKILL_MATCH_STATUS.LEARNING ||
      skillMatch?.classification === SKILL_MATCH_STATUS.NOT_RECOMMENDED ||
      (skillMatch?.neededSkills?.length || 0) > 0);

  if (isStaleIssue || isPossibleRelated || setupMissing || !hasProfile || isBeginnerOnHard || isLearningOrIncompatible || attentionItems.length > 0) {
    if (setupMissing) {
      evidence.push(environmentPrep.missingSetupNotice || docEval?.setupReadiness?.summary || 'Critical setup steps are incomplete or complex.');
      outstandingItems.push('Resolve missing setup/environment steps using repository documentation before coding.');
    }
    if (isStaleIssue) {
      evidence.push(issueEval?.freshness?.explanation || 'Issue appears stale due to extended inactivity.');
      outstandingItems.push('Ask maintainers or inspect recent PRs to confirm the issue is still needed.');
    }
    if (isPossibleRelated) {
      evidence.push(issueEval?.duplicateInfo?.reason || 'Related or linked issue detected.');
      outstandingItems.push(`Check related ${issueEval?.duplicateInfo?.targetLabel || 'issue'} to avoid duplicated work.`);
    }
    if (!hasProfile) {
      evidence.push('Student Skill Profile is not configured to confirm your prerequisites match.');
      outstandingItems.push('Create your Student Skill Profile or verify prerequisites manually below.');
    }
    if (isBeginnerOnHard) {
      evidence.push('Issue is rated Hard while your profile is set to Beginner.');
      outstandingItems.push('Review prerequisites carefully or try an Easy/Medium starter issue first.');
    }
    if (isLearningOrIncompatible && !isBeginnerOnHard) {
      evidence.push(skillMatch?.why || 'Skill gaps or learning prerequisites remain unresolved.');
      if (skillMatch?.neededSkills?.length > 0) {
        outstandingItems.push(`Learn or review missing skills: ${skillMatch.neededSkills.join(', ')}.`);
      }
    }
    for (const item of attentionItems) {
      if (!outstandingItems.some((o) => o.toLowerCase().includes(item.label.toLowerCase()))) {
        outstandingItems.push(`${item.label} (${item.verifiedStatus}): ${item.detail}`);
      }
    }
    if (hasProfile && skillMatch?.classification === SKILL_MATCH_STATUS.STRONG && setupMissing) {
      verificationLimits.push('Strong skill compatibility alone does not make this issue Ready to Start when verified setup evidence is missing.');
    }
    return {
      status: CONTRIBUTION_READINESS.PREPARATION_NEEDED,
      tone: 'warning',
      summary: 'Prerequisites, documentation gaps, skill preparation, or freshness checks need attention before coding.',
      evidence,
      outstandingItems,
      verificationLimits,
    };
  }

  // Rule 4: Ready to Start — actionable, fresh, verified requirements, verified setup & docs, compatible verified skills
  evidence.push(
    `Issue is ${issueEval.availabilityStatus} and ${issueEval.freshness?.statusLabel || 'recently active'}.`,
    `Difficulty is ${issueEval.difficulty} (${issueEval.confidence} confidence).`,
    `Repository setup readiness is ${docEval.setupReadiness?.classification} with verified ${environmentPrep.docsClassification} documentation.`,
    `Student skill compatibility is ${skillMatch?.classification} with core prerequisites verified.`
  );
  if (skillMatch?.learnableSkills?.length > 0) {
    verificationLimits.push(`Optional learning areas noted for growth: ${skillMatch.learnableSkills.join(', ')}.`);
  }
  verificationLimits.push('Verification is static (documentation/manifests were inspected, not executed on your machine).');

  return {
    status: CONTRIBUTION_READINESS.READY,
    tone: 'nominal',
    summary: 'Actionable issue with verified requirements, verified local setup docs, and compatible prerequisites.',
    evidence,
    outstandingItems: [],
    verificationLimits,
  };
}

/**
 * Builds all 6 Guided Contribution Pathway sections deterministically from cached/existing evidence.
 */
export function buildGuidedContributionPathway({
  issueEval,
  orgEntry = null,
  repoMeta = null,
  repoAnalysis = null,
  docEval = null,
  skillProfile = null,
  skillMatch = null,
  issueProgress = null,
  snapshotValidatedAt = null,
  isStaleFallback = false,
  rawIssueBody = '',
} = {}) {
  const safeIssue = issueEval || {};
  const hasProfile = hasConfiguredSkillProfile(skillProfile);
  const resolvedDocEval = docEval || (repoAnalysis ? evaluateOrgDocumentation(repoAnalysis) : null);
  const resolvedSkillMatch =
    skillMatch ||
    (hasProfile && safeIssue
      ? matchIssueWithProfile(safeIssue, skillProfile, { repoMeta, repoAnalysis, orgEntry })
      : null);

  const issueFingerprint = computePathwayIssueFingerprint(safeIssue, repoMeta, repoAnalysis, resolvedDocEval);
  const savedFingerprint = String(issueProgress?.issueFingerprint || '');
  const hasSavedProgress = Boolean(
    issueProgress &&
    ((issueProgress.completedSteps?.length || 0) > 0 || (issueProgress.completedBeforeStart?.length || 0) > 0)
  );
  const stateChangedSinceProgress = Boolean(hasSavedProgress && savedFingerprint && savedFingerprint !== issueFingerprint);

  const completedStepSet = new Set(issueProgress?.completedSteps || []);
  const completedBeforeStartSet = new Set(issueProgress?.completedBeforeStart || []);

  const seasonStatus = collectSeasonContext(orgEntry, safeIssue);
  const verifiedExcerpt = buildDescriptionExcerpt(rawIssueBody || safeIssue.body);

  const understandIssue = {
    issueId: safeIssue.id || `${safeIssue.repoFullName || ''}#${safeIssue.number ?? ''}`,
    number: safeIssue.number ?? null,
    title: safeIssue.title || 'Untitled issue',
    htmlUrl: sanitizeExternalUrl(safeIssue.htmlUrl || '', ''),
    repoFullName: safeIssue.repoFullName || orgEntry?.primaryRepoFullName || '',
    programLabel: seasonStatus.programLabel,
    seasonStatus,
    labels: Array.isArray(safeIssue.labels) ? [...safeIssue.labels] : [],
    difficulty: safeIssue.difficulty || 'Unknown',
    difficultyScore: safeIssue.difficultyScore ?? null,
    beginnerSuitability: safeIssue.beginnerSuitability || 'Review Needed',
    confidence: safeIssue.confidence || ASSESSMENT_CONFIDENCE.INSUFFICIENT,
    recommendationLabel: safeIssue.recommendationLabel || 'Issue',
    skillCompatibility: resolvedSkillMatch,
    requiredSkills: Array.isArray(safeIssue.requiredSkills) ? [...safeIssue.requiredSkills] : [],
    prerequisites: safeIssue.prerequisites || { items: [], detail: 'Prerequisites unavailable.' },
    referencedFiles: Array.isArray(safeIssue.taskScope?.referencedFiles) ? [...safeIssue.taskScope.referencedFiles] : [],
    confirmedFilesInRepo: Array.isArray(safeIssue.taskScope?.matchedFilesInRepo) ? [...safeIssue.taskScope.matchedFilesInRepo] : [],
    freshness: safeIssue.freshness || { status: ISSUE_FRESHNESS.UNKNOWN, statusLabel: 'Unknown', explanation: 'Timestamp unavailable.' },
    duplicateInfo: safeIssue.duplicateInfo || { status: ISSUE_DUPLICATE_STATUS.NONE, reason: 'None noted.' },
    actionability: {
      isActionable: Boolean(safeIssue.isActionable),
      status: safeIssue.availabilityStatus || 'Unknown',
      reason: safeIssue.actionabilityReason || '',
    },
    bodyStatus: safeIssue.bodyStatus || 'unavailable',
    descriptionText: verifiedExcerpt || '',
    descriptionProvenanceNote: verifiedExcerpt
      ? 'Issue summary excerpt extracted from verified session issue payload (no requirements invented).'
      : safeIssue.bodyStatus === 'present'
        ? 'Issue description length and structured signals were verified by the hub indexer; raw markdown body is not stored locally — open the canonical GitHub link for full prose.'
        : safeIssue.bodyStatus === 'brief'
          ? 'Issue body is very brief; confirm exact expectations directly on GitHub.'
          : safeIssue.bodyStatus === 'empty'
            ? 'Issue body on GitHub is empty; contact maintainers on the issue before editing.'
            : 'Issue description body is unavailable locally — inspect the issue on GitHub before starting.',
    evidenceLimitations: Array.isArray(safeIssue.evidenceLimitations) ? [...safeIssue.evidenceLimitations] : [],
    reasons: Array.isArray(safeIssue.reasons) ? [...safeIssue.reasons] : [],
    terminologyNotes: extractTerminologyNotes(safeIssue),
    validatedAt: snapshotValidatedAt || null,
    isStaleFallback: Boolean(isStaleFallback),
  };

  const environmentPrep = buildEnvironmentPrep({
    repoFullName: understandIssue.repoFullName,
    repoAnalysis,
    docEval: resolvedDocEval,
    orgEntry,
  });

  const understandCodebase = buildUnderstandCodebase({
    issueEval: safeIssue,
    repoMeta,
    repoAnalysis,
    docEval: resolvedDocEval,
    environmentPrep,
  });

  const beforeYouStart = buildBeforeYouStartChecks({
    issueEval: safeIssue,
    repoMeta,
    repoAnalysis,
    docEval: resolvedDocEval,
    skillProfile,
    skillMatch: resolvedSkillMatch,
    orgEntry,
    environmentPrep,
    completedSet: completedBeforeStartSet,
  });

  const checklist = buildChecklistWithGuidance({
    issueEval: safeIssue,
    environmentPrep,
    understandCodebase,
    beforeYouStart,
    completedStepSet,
  });

  const readiness = classifyContributionReadiness({
    issueEval: safeIssue,
    repoAnalysis,
    docEval: resolvedDocEval,
    skillProfile,
    skillMatch: resolvedSkillMatch,
    beforeYouStart,
    environmentPrep,
    understandIssue,
    isStaleFallback,
    stateChangedSinceProgress,
  });

  const completedStepsCount = checklist.filter((c) => c.completed).length;

  return {
    issueId: understandIssue.issueId,
    repoFullName: understandIssue.repoFullName,
    issueFingerprint,
    stateChangedSinceProgress,
    savedFingerprint,
    completedStepsCount,
    totalStepsCount: checklist.length,
    understandIssue,
    beforeYouStart,
    environmentPrep,
    understandCodebase,
    checklist,
    readiness,
  };
}
