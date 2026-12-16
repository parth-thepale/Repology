/**
 * Product Enhancement Phase 3: Contribution Progress & Portfolio Tracking.
 * Pure deterministic domain logic + conservative GitHub PR verifier + versioned localStorage stores.
 * Zero AI APIs, zero credentials stored, strictly isolated from Skill Profile storage.
 */

import { hasConfiguredSkillProfile } from './skill-matching.js';
import { sanitizeExternalUrl } from '../core/formatters.js';

export const CONTRIBUTION_RECORDS_STORAGE_KEY = 'repology_contribution_records_v1';
export const CONTRIBUTION_ACTIVITY_STORAGE_KEY = 'repology_contribution_activity_v1';
export const CONTRIBUTION_PORTFOLIO_STORAGE_KEY = 'repology_contribution_portfolio_v1';

export const CONTRIBUTION_RECORDS_BACKUP_KEY = 'repology_contribution_records_backup_v1';
export const CONTRIBUTION_ACTIVITY_BACKUP_KEY = 'repology_contribution_activity_backup_v1';
export const CONTRIBUTION_PORTFOLIO_BACKUP_KEY = 'repology_contribution_portfolio_backup_v1';

export const CONTRIBUTION_SCHEMA_VERSION = 1;
const PR_VERIFY_CACHE_TTL_MS = 2 * 60 * 1000;
const OWNER_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9_-]*[a-zA-Z0-9])?$/;
const REPO_REGEX = /^[a-zA-Z0-9_.-]+$/;
const DATE_YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const EVIDENCE_CATEGORIES = Object.freeze({
  GITHUB_VERIFIED: 'GitHub Verified',
  USER_RECORDED: 'User Recorded',
  VERIFICATION_UNAVAILABLE: 'Verification Unavailable',
});

export const CONTRIBUTION_STATUSES = Object.freeze([
  'Saved',
  'Exploring',
  'Preparing',
  'In Progress',
  'PR Submitted',
  'In Review',
  'Changes Requested',
  'Merged',
  'Closed Without Merge',
  'Abandoned',
]);
const STATUS_SET = new Set(CONTRIBUTION_STATUSES);

export const PR_VERIFICATION_STATUS = Object.freeze({
  VERIFIED_OPEN: 'Verified Open',
  VERIFIED_MERGED: 'Verified Merged',
  VERIFIED_CLOSED: 'Verified Closed Without Merge',
  VERIFICATION_UNAVAILABLE: 'Verification Unavailable',
  INVALID_REFERENCE: 'Invalid Reference',
  NOT_CHECKED: 'Not Checked',
});

export const ACTIVITY_EVENT_TYPES = Object.freeze([
  'Issue saved',
  'Contribution pathway started',
  'Preparation completed',
  'Work started',
  'Pull request recorded',
  'Pull request submitted',
  'Review received',
  'Changes requested',
  'Pull request merged',
  'Contribution marked complete',
]);
const EVENT_TYPE_SET = new Set(ACTIVITY_EVENT_TYPES);

const prVerificationMemoryCache = new Map();

function getDefaultStorage() {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function cleanStr(val, maxLen = 200) {
  if (typeof val !== 'string') return '';
  return val.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, maxLen);
}

function cleanTags(val, maxItems = 20) {
  if (!Array.isArray(val) && typeof val !== 'string') return [];
  const rawList = Array.isArray(val) ? val : String(val).split(',');
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    const clean = cleanStr(String(item || ''), 60);
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      out.push(clean);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

function cleanDateField(raw) {
  const s = cleanStr(raw, 20);
  if (!s) return '';
  return DATE_YMD_REGEX.test(s) && Number.isFinite(Date.parse(`${s}T00:00:00Z`)) ? s : null;
}

function sanitizeSkillSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const classification = cleanStr(raw.classification, 60);
  if (!classification) return null;
  return {
    classification,
    why: cleanStr(raw.why, 240),
    matchedSkills: cleanTags(raw.matchedSkills || [], 12),
    learnableSkills: cleanTags(raw.learnableSkills || [], 12),
    neededSkills: cleanTags(raw.neededSkills || [], 12),
    capturedAt: cleanStr(raw.capturedAt, 40),
  };
}

/**
 * Validates `owner/repo` slug safely without accepting traversal or special paths.
 */
export function parseGitHubRepoSlug(ownerInput, repoInput = '') {
  let owner = cleanStr(ownerInput, 80);
  let repo = cleanStr(repoInput, 120);
  if (!repo && owner.includes('/')) {
    const parts = owner.split('/');
    if (parts.length !== 2) {
      return { ok: false, error: 'Repository must use owner/repo format.' };
    }
    [owner, repo] = parts.map((p) => p.trim());
  }
  if (!owner || !repo) {
    return { ok: false, error: 'Repository owner and repository name are required.' };
  }
  if (
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..' ||
    !OWNER_REGEX.test(owner) ||
    !REPO_REGEX.test(repo)
  ) {
    return { ok: false, error: 'Repository owner or name contains invalid characters.' };
  }
  return { ok: true, owner, repo, repoFullName: `${owner}/${repo}` };
}

/**
 * Validates canonical GitHub issue URL (`https://github.com/owner/repo/issues/123`).
 */
export function parseGitHubIssueUrl(rawUrl) {
  const trimmed = cleanStr(rawUrl, 300);
  if (!trimmed) return { ok: true, empty: true, canonicalUrl: '', owner: '', repo: '', repoFullName: '', number: null };
  if (/[\s\x00-\x1f\x7f\\]/.test(trimmed)) {
    return { ok: false, error: 'GitHub issue URL contains invalid characters.' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Malformed GitHub issue URL.' };
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com' || parsed.username || parsed.password) {
    return { ok: false, error: 'Issue URL must use https://github.com.' };
  }
  const m = parsed.pathname.match(/^\/([a-zA-Z0-9](?:[a-zA-Z0-9_-]*[a-zA-Z0-9])?)\/([a-zA-Z0-9_.-]+)\/issues\/([1-9]\d{0,9})\/?$/);
  if (!m) {
    return { ok: false, error: 'Issue URL must point to a canonical /owner/repo/issues/NUMBER path.' };
  }
  const [, owner, repo, numStr] = m;
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    return { ok: false, error: 'Invalid repository path in issue URL.' };
  }
  const number = Number.parseInt(numStr, 10);
  return {
    ok: true,
    empty: false,
    owner,
    repo,
    repoFullName: `${owner}/${repo}`,
    number,
    canonicalUrl: `https://github.com/${owner}/${repo}/issues/${number}`,
  };
}

/**
 * Validates canonical GitHub PR URL (`https://github.com/owner/repo/pull/123`),
 * rejecting malformed paths, non-GitHub hosts, issue URLs, and owner/repo mismatches.
 */
export function parseGitHubPrUrl(rawUrl, expectedRepoFullName = '') {
  const trimmed = cleanStr(rawUrl, 300);
  if (!trimmed) {
    return {
      ok: true,
      empty: true,
      canonicalUrl: '',
      owner: '',
      repo: '',
      repoFullName: '',
      number: null,
    };
  }
  if (/[\s\x00-\x1f\x7f\\]/.test(trimmed)) {
    return { ok: false, error: 'Pull request URL contains invalid whitespace or control characters.' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Malformed pull request URL.' };
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com' || parsed.username || parsed.password) {
    return { ok: false, error: 'Pull request URL must be an https://github.com URL.' };
  }
  const m = parsed.pathname.match(/^\/([a-zA-Z0-9](?:[a-zA-Z0-9_-]*[a-zA-Z0-9])?)\/([a-zA-Z0-9_.-]+)\/pull\/([1-9]\d{0,9})(?:\/(?:files|commits|checks)?)?\/?$/);
  if (!m) {
    return { ok: false, error: 'Pull request URL must follow https://github.com/owner/repo/pull/NUMBER.' };
  }
  const [, owner, repo, numStr] = m;
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    return { ok: false, error: 'Invalid repository path in pull request URL.' };
  }
  const number = Number.parseInt(numStr, 10);
  const prRepoFullName = `${owner}/${repo}`;

  if (expectedRepoFullName) {
    const expSlug = parseGitHubRepoSlug(expectedRepoFullName);
    if (expSlug.ok) {
      const ownerMismatch = expSlug.owner.toLowerCase() !== owner.toLowerCase();
      const repoMismatch = expSlug.repo.toLowerCase() !== repo.toLowerCase();
      if (ownerMismatch || repoMismatch) {
        return {
          ok: false,
          ownerMismatch,
          repoMismatch,
          owner,
          repo,
          repoFullName: prRepoFullName,
          number,
          error: ownerMismatch
            ? `PR URL owner "${owner}" does not match contribution repository "${expSlug.repoFullName}".`
            : `PR URL repository "${repo}" does not match contribution repository "${expSlug.repoFullName}".`,
        };
      }
    }
  }

  return {
    ok: true,
    empty: false,
    owner,
    repo,
    repoFullName: prRepoFullName,
    number,
    canonicalUrl: `https://github.com/${owner}/${repo}/pull/${number}`,
  };
}

export function buildContributionKey(repoFullName, issueNumber) {
  const slug = parseGitHubRepoSlug(repoFullName);
  const num = Number(issueNumber);
  if (!slug.ok || !Number.isInteger(num) || num <= 0) return '';
  return `${slug.repoFullName.toLowerCase()}#${num}`;
}

function defaultVerificationState() {
  return {
    classification: PR_VERIFICATION_STATUS.NOT_CHECKED,
    evidenceCategory: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE,
    source: '',
    checkedAt: null,
    prUrl: '',
    prNumber: null,
    owner: '',
    repo: '',
    repoFullName: '',
    state: null,
    merged: null,
    createdAt: null,
    updatedAt: null,
    mergedAt: null,
    errorCode: null,
    errorMessage: null,
    fromCache: false,
  };
}

function sanitizeVerification(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaultVerificationState();
  }
  const classification = Object.values(PR_VERIFICATION_STATUS).includes(raw.classification)
    ? raw.classification
    : PR_VERIFICATION_STATUS.NOT_CHECKED;
  const evidenceCategory = Object.values(EVIDENCE_CATEGORIES).includes(raw.evidenceCategory)
    ? raw.evidenceCategory
    : classification.startsWith('Verified ')
      ? EVIDENCE_CATEGORIES.GITHUB_VERIFIED
      : EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE;
  return {
    classification,
    evidenceCategory,
    source: cleanStr(raw.source, 60),
    checkedAt: cleanStr(raw.checkedAt, 40) || null,
    prUrl: sanitizeExternalUrl(raw.prUrl || '', ''),
    prNumber: Number.isInteger(Number(raw.prNumber)) && Number(raw.prNumber) > 0 ? Number(raw.prNumber) : null,
    owner: cleanStr(raw.owner, 80),
    repo: cleanStr(raw.repo, 120),
    repoFullName: cleanStr(raw.repoFullName, 200),
    state: raw.state === 'open' || raw.state === 'closed' ? raw.state : null,
    merged: typeof raw.merged === 'boolean' ? raw.merged : null,
    createdAt: cleanStr(raw.createdAt, 40) || null,
    updatedAt: cleanStr(raw.updatedAt, 40) || null,
    mergedAt: cleanStr(raw.mergedAt, 40) || null,
    errorCode: cleanStr(raw.errorCode, 60) || null,
    errorMessage: cleanStr(raw.errorMessage, 240) || null,
    fromCache: Boolean(raw.fromCache),
  };
}

function normalizeStoredRecord(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = cleanStr(raw.id, 140);
  const repoCheck = parseGitHubRepoSlug(raw.owner || raw.repoFullName, raw.repo || '');
  if (!id || !repoCheck.ok) return null;

  const userStatus = STATUS_SET.has(raw.userStatus) ? raw.userStatus : 'Saved';
  const verification = sanitizeVerification(raw.verification);
  const issueNum = Number.isInteger(Number(raw.issueNumber)) && Number(raw.issueNumber) > 0 ? Number(raw.issueNumber) : null;
  const prNum = Number.isInteger(Number(raw.prNumber)) && Number(raw.prNumber) > 0 ? Number(raw.prNumber) : null;
  const issueUrl = sanitizeExternalUrl(raw.issueUrl || '', '');
  const prUrl = sanitizeExternalUrl(raw.prUrl || '', '');

  return {
    id,
    dedupKey: buildContributionKey(repoCheck.repoFullName, issueNum),
    duplicateJustification: cleanStr(raw.duplicateJustification, 240),
    orgName: cleanStr(raw.orgName, 140) || repoCheck.owner,
    programKey: cleanStr(raw.programKey, 20),
    programLabel: cleanStr(raw.programLabel, 60),
    owner: repoCheck.owner,
    repo: repoCheck.repo,
    repoFullName: repoCheck.repoFullName,
    issueNumber: issueNum,
    issueTitle: cleanStr(raw.issueTitle, 240),
    issueUrl,
    pathwayIssueId: cleanStr(raw.pathwayIssueId, 180) || (issueNum ? `${repoCheck.repoFullName}#${issueNum}` : ''),
    description: cleanStr(raw.description, 1000),
    userStatus,
    prUrl,
    prNumber: prNum,
    notes: cleanStr(raw.notes, 2000),
    skillsUsed: cleanTags(raw.skillsUsed || [], 20),
    technologies: cleanTags(raw.technologies || [], 20),
    startDate: cleanDateField(raw.startDate) || '',
    submissionDate: cleanDateField(raw.submissionDate) || '',
    completionDate: cleanDateField(raw.completionDate) || '',
    skillMatchSnapshot: sanitizeSkillSnapshot(raw.skillMatchSnapshot),
    evidenceCategory:
      verification.classification.startsWith('Verified ')
        ? EVIDENCE_CATEGORIES.GITHUB_VERIFIED
        : verification.classification === PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE
          ? EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE
          : EVIDENCE_CATEGORIES.USER_RECORDED,
    verification,
    createdAt: cleanStr(raw.createdAt, 40),
    updatedAt: cleanStr(raw.updatedAt, 40),
  };
}

function readEnvelope(storage, key, fallbackPayload) {
  if (!storage || typeof storage.getItem !== 'function') {
    return {
      ok: false,
      error: 'Browser storage is unavailable; contribution data cannot be persisted across reloads.',
      data: fallbackPayload,
    };
  }
  let rawText = null;
  try {
    rawText = storage.getItem(key);
  } catch {
    return {
      ok: false,
      error: 'Browser storage could not be accessed.',
      data: fallbackPayload,
    };
  }
  if (!rawText) {
    return { ok: true, exists: false, data: fallbackPayload };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: true,
      exists: true,
      corrupted: true,
      warning: 'Stored contribution data was malformed JSON and could not be loaded.',
      data: fallbackPayload,
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: true,
      exists: true,
      corrupted: true,
      warning: 'Stored contribution data had an invalid root structure and was ignored.',
      data: fallbackPayload,
    };
  }
  if (Number(parsed.schemaVersion) !== CONTRIBUTION_SCHEMA_VERSION) {
    return {
      ok: true,
      exists: true,
      unsupportedVersion: true,
      warning: `Stored contribution schema v${parsed.schemaVersion ?? 'unknown'} is unsupported (expected v${CONTRIBUTION_SCHEMA_VERSION}).`,
      data: fallbackPayload,
    };
  }
  return { ok: true, exists: true, data: parsed };
}

function writeEnvelope(storage, key, envelope) {
  if (!storage || typeof storage.setItem !== 'function') {
    return { ok: false, error: 'Browser storage is unavailable; changes are kept in memory only.' };
  }
  try {
    storage.setItem(key, JSON.stringify(envelope));
    return { ok: true };
  } catch {
    return { ok: false, error: 'Browser storage failed to write (blocked or quota exceeded).' };
  }
}

/**
 * Validates contribution record form/input fields cleanly.
 */
export function validateContributionInput(input = {}, { expectedExistingId = '', existingRecords = [] } = {}) {
  const errors = [];
  const repoCheck = parseGitHubRepoSlug(input.owner || input.repoFullName, input.repo || '');
  if (!repoCheck.ok) {
    errors.push(repoCheck.error);
  }

  let issueNum = null;
  let issueUrl = '';
  const issueCheck = parseGitHubIssueUrl(input.issueUrl || '');
  if (!issueCheck.ok) {
    errors.push(issueCheck.error);
  } else if (!issueCheck.empty) {
    issueUrl = issueCheck.canonicalUrl;
    issueNum = issueCheck.number;
    if (repoCheck.ok && issueCheck.repoFullName.toLowerCase() !== repoCheck.repoFullName.toLowerCase()) {
      errors.push(`Issue URL repository (${issueCheck.repoFullName}) does not match ${repoCheck.repoFullName}.`);
    }
  }
  if (input.issueNumber !== undefined && input.issueNumber !== null && String(input.issueNumber).trim() !== '') {
    const parsedNum = Number(input.issueNumber);
    if (!Number.isInteger(parsedNum) || parsedNum <= 0) {
      errors.push('Issue number must be a positive integer.');
    } else if (issueNum !== null && parsedNum !== issueNum) {
      errors.push(`Issue number (#${parsedNum}) does not match issue URL (#${issueNum}).`);
    } else {
      issueNum = parsedNum;
    }
  }

  let prNumber = null;
  let prUrl = '';
  const prCheck = parseGitHubPrUrl(input.prUrl || '', repoCheck.ok ? repoCheck.repoFullName : '');
  if (!prCheck.ok) {
    errors.push(prCheck.error);
  } else if (!prCheck.empty) {
    prUrl = prCheck.canonicalUrl;
    prNumber = prCheck.number;
  }
  if (input.prNumber !== undefined && input.prNumber !== null && String(input.prNumber).trim() !== '') {
    const parsedPr = Number(input.prNumber);
    if (!Number.isInteger(parsedPr) || parsedPr <= 0) {
      errors.push('Pull request number must be a positive integer.');
    } else if (prNumber !== null && parsedPr !== prNumber) {
      errors.push(`PR number (#${parsedPr}) does not match PR URL (#${prNumber}).`);
    } else {
      prNumber = parsedPr;
    }
  }

  const userStatus = input.userStatus ? String(input.userStatus).trim() : 'Saved';
  if (!STATUS_SET.has(userStatus)) {
    errors.push(`Invalid contribution status: ${userStatus}.`);
  }

  const startDate = cleanDateField(input.startDate);
  if (input.startDate && startDate === null) errors.push('Start date must use YYYY-MM-DD format.');
  const submissionDate = cleanDateField(input.submissionDate);
  if (input.submissionDate && submissionDate === null) errors.push('Submission date must use YYYY-MM-DD format.');
  const completionDate = cleanDateField(input.completionDate);
  if (input.completionDate && completionDate === null) errors.push('Completion date must use YYYY-MM-DD format.');

  const orgName = cleanStr(input.orgName || (repoCheck.ok ? repoCheck.owner : ''), 140);
  const issueTitle = cleanStr(input.issueTitle, 240);
  const description = cleanStr(input.description, 1000);
  if (!issueTitle && !description && !issueUrl && !prUrl) {
    errors.push('Provide at least an issue title, issue URL, PR URL, or contribution description.');
  }

  // Prevent unintended duplicates for same (repoFullName, issueNumber)
  const dedupKey = repoCheck.ok && issueNum ? buildContributionKey(repoCheck.repoFullName, issueNum) : '';
  const duplicateJustification = cleanStr(input.duplicateJustification, 240);
  if (dedupKey) {
    const conflict = existingRecords.find((r) => r.id !== expectedExistingId && r.dedupKey === dedupKey);
    if (conflict && !(input.allowDuplicate && duplicateJustification)) {
      errors.push(
        `A contribution record already exists for ${repoCheck.repoFullName}#${issueNum}. Edit that record instead or provide a duplicate justification.`
      );
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors, error: errors[0] };
  }

  return {
    ok: true,
    normalized: {
      orgName: orgName || repoCheck.owner,
      programKey: cleanStr(input.programKey, 20),
      programLabel: cleanStr(input.programLabel, 60),
      owner: repoCheck.owner,
      repo: repoCheck.repo,
      repoFullName: repoCheck.repoFullName,
      issueNumber: issueNum,
      issueTitle: issueTitle || (issueNum ? `Issue #${issueNum}` : prNumber ? `PR #${prNumber}` : 'Contribution'),
      issueUrl: issueUrl || (issueNum ? `https://github.com/${repoCheck.repoFullName}/issues/${issueNum}` : ''),
      pathwayIssueId: cleanStr(input.pathwayIssueId, 180) || (issueNum ? `${repoCheck.repoFullName}#${issueNum}` : ''),
      description,
      userStatus,
      prUrl,
      prNumber,
      notes: cleanStr(input.notes, 2000),
      skillsUsed: cleanTags(input.skillsUsed || [], 20),
      technologies: cleanTags(input.technologies || [], 20),
      startDate: startDate || '',
      submissionDate: submissionDate || '',
      completionDate: completionDate || '',
      duplicateJustification: input.allowDuplicate ? duplicateJustification : '',
      skillMatchSnapshot: sanitizeSkillSnapshot(input.skillMatchSnapshot),
    },
  };
}

/**
 * Versioned storage for student contribution records (`repology_contribution_records_v1`).
 */
export function createContributionRecordsStore({
  storage = null,
  storageKey = CONTRIBUTION_RECORDS_STORAGE_KEY,
  backupKey = CONTRIBUTION_RECORDS_BACKUP_KEY,
  nowFn = () => Date.now(),
} = {}) {
  const resolveStorage = () => storage || getDefaultStorage();

  const loadRaw = () => {
    const res = readEnvelope(resolveStorage(), storageKey, {
      schemaVersion: CONTRIBUTION_SCHEMA_VERSION,
      updatedAt: null,
      records: [],
    });
    if (!res.ok) return { ok: false, error: res.error, records: [] };
    const list = Array.isArray(res.data.records)
      ? res.data.records.map(normalizeStoredRecord).filter(Boolean)
      : [];
    return {
      ok: true,
      records: list,
      warning: res.warning || '',
      corrupted: Boolean(res.corrupted),
      unsupportedVersion: Boolean(res.unsupportedVersion),
    };
  };

  const persistRecords = (records) => {
    const nowIso = new Date(nowFn()).toISOString();
    const res = writeEnvelope(resolveStorage(), storageKey, {
      schemaVersion: CONTRIBUTION_SCHEMA_VERSION,
      updatedAt: nowIso,
      records,
    });
    if (!res.ok) return res;
    return { ok: true, records };
  };

  const generateId = (repoFullName, issueNum, existing) => {
    const base = `contrib:${repoFullName.toLowerCase()}${issueNum ? `#${issueNum}` : ''}:${nowFn().toString(36)}`;
    if (!existing.some((r) => r.id === base)) return base;
    let idx = 2;
    while (existing.some((r) => r.id === `${base}-${idx}`)) idx += 1;
    return `${base}-${idx}`;
  };

  return {
    load() {
      return loadRaw();
    },

    getById(id) {
      const loaded = loadRaw();
      if (!loaded.ok) return null;
      return loaded.records.find((r) => r.id === id) || null;
    },

    findByIssue(repoFullName, issueNumber) {
      const key = buildContributionKey(repoFullName, issueNumber);
      if (!key) return null;
      const loaded = loadRaw();
      if (!loaded.ok) return null;
      return loaded.records.find((r) => r.dedupKey === key) || null;
    },

    createRecord(input, { allowDuplicate = false, duplicateJustification = '' } = {}) {
      const loaded = loadRaw();
      if (!loaded.ok) return loaded;

      const validated = validateContributionInput(
        { ...input, allowDuplicate, duplicateJustification },
        { existingRecords: loaded.records }
      );
      if (!validated.ok) return { ok: false, errors: validated.errors, error: validated.error };

      const nowIso = new Date(nowFn()).toISOString();
      const norm = validated.normalized;
      const record = normalizeStoredRecord({
        ...norm,
        id: generateId(norm.repoFullName, norm.issueNumber, loaded.records),
        verification: defaultVerificationState(),
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const saved = persistRecords([record, ...loaded.records]);
      if (!saved.ok) return saved;
      return { ok: true, record, records: saved.records };
    },

    updateRecord(id, patch = {}) {
      const loaded = loadRaw();
      if (!loaded.ok) return loaded;
      const idx = loaded.records.findIndex((r) => r.id === id);
      if (idx === -1) return { ok: false, error: 'Contribution record not found.' };

      const current = loaded.records[idx];
      const mergedInput = {
        ...current,
        ...patch,
        // Preserve immutable createdAt and skillMatchSnapshot unless explicitly supplied during init
        skillMatchSnapshot: current.skillMatchSnapshot || patch.skillMatchSnapshot || null,
        allowDuplicate: Boolean(patch.allowDuplicate || current.duplicateJustification),
        duplicateJustification: patch.duplicateJustification ?? current.duplicateJustification,
      };
      const validated = validateContributionInput(mergedInput, {
        expectedExistingId: id,
        existingRecords: loaded.records,
      });
      if (!validated.ok) return { ok: false, errors: validated.errors, error: validated.error };

      const nowIso = new Date(nowFn()).toISOString();
      const updated = normalizeStoredRecord({
        ...current,
        ...validated.normalized,
        id: current.id,
        verification: patch.verification !== undefined ? sanitizeVerification(patch.verification) : current.verification,
        createdAt: current.createdAt,
        updatedAt: nowIso,
      });

      const nextList = [...loaded.records];
      nextList[idx] = updated;
      const saved = persistRecords(nextList);
      if (!saved.ok) return saved;
      return { ok: true, record: updated, records: saved.records };
    },

    deleteRecord(id) {
      const loaded = loadRaw();
      if (!loaded.ok) return loaded;
      const target = loaded.records.find((r) => r.id === id);
      if (!target) return { ok: false, error: 'Contribution record not found.' };

      const s = resolveStorage();
      const backupRes = readEnvelope(s, backupKey, {
        schemaVersion: CONTRIBUTION_SCHEMA_VERSION,
        updatedAt: null,
        records: [],
      });
      const prevBackups = backupRes.ok && Array.isArray(backupRes.data.records)
        ? backupRes.data.records.map(normalizeStoredRecord).filter(Boolean)
        : [];
      writeEnvelope(s, backupKey, {
        schemaVersion: CONTRIBUTION_SCHEMA_VERSION,
        updatedAt: new Date(nowFn()).toISOString(),
        records: [target, ...prevBackups.filter((b) => b.id !== target.id)].slice(0, 25),
      });

      const nextList = loaded.records.filter((r) => r.id !== id);
      const saved = persistRecords(nextList);
      if (!saved.ok) return saved;
      return { ok: true, deleted: target, records: saved.records };
    },

    restoreLastDeleted() {
      const s = resolveStorage();
      const backupRes = readEnvelope(s, backupKey, {
        schemaVersion: CONTRIBUTION_SCHEMA_VERSION,
        updatedAt: null,
        records: [],
      });
      if (!backupRes.ok) return backupRes;
      const backedUp = Array.isArray(backupRes.data.records)
        ? backupRes.data.records.map(normalizeStoredRecord).filter(Boolean)
        : [];
      const [latest, ...rest] = backedUp;
      if (!latest) return { ok: false, error: 'No deleted contribution record backup available.' };

      const loaded = loadRaw();
      if (!loaded.ok) return loaded;
      if (loaded.records.some((r) => r.id === latest.id)) {
        return { ok: false, error: 'Record already exists.' };
      }

      const saved = persistRecords([latest, ...loaded.records]);
      if (!saved.ok) return saved;
      writeEnvelope(s, backupKey, {
        schemaVersion: CONTRIBUTION_SCHEMA_VERSION,
        updatedAt: new Date(nowFn()).toISOString(),
        records: rest,
      });
      return { ok: true, record: latest, records: saved.records };
    },

    hasBackup() {
      const s = resolveStorage();
      const backupRes = readEnvelope(s, backupKey, { schemaVersion: CONTRIBUTION_SCHEMA_VERSION, records: [] });
      return Boolean(backupRes.ok && Array.isArray(backupRes.data.records) && backupRes.data.records.length > 0);
    },

    clearAll() {
      const s = resolveStorage();
      const loaded = loadRaw();
      if (loaded.ok && loaded.records.length > 0) {
        writeEnvelope(s, backupKey, {
          schemaVersion: CONTRIBUTION_SCHEMA_VERSION,
          updatedAt: new Date(nowFn()).toISOString(),
          records: loaded.records,
        });
      }
      if (!s || typeof s.removeItem !== 'function') {
        return { ok: false, error: 'Browser storage is unavailable.' };
      }
      try {
        s.removeItem(storageKey);
        return { ok: true };
      } catch {
        return { ok: false, error: 'Failed to clear contribution records.' };
      }
    },
  };
}

function normalizeActivityEvent(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const type = EVENT_TYPE_SET.has(raw.type) ? raw.type : null;
  const recordId = cleanStr(raw.recordId, 140);
  if (!type || !recordId) return null;
  const evidenceCategory = Object.values(EVIDENCE_CATEGORIES).includes(raw.evidenceCategory)
    ? raw.evidenceCategory
    : EVIDENCE_CATEGORIES.USER_RECORDED;
  const timestamp = cleanStr(raw.timestamp, 40);
  const timestampSource = ['system-recorded', 'user-entered-date', 'github-verified'].includes(raw.timestampSource)
    ? raw.timestampSource
    : 'system-recorded';
  return {
    id: cleanStr(raw.id, 160) || `evt:${recordId}:${type}`,
    recordId,
    repoFullName: cleanStr(raw.repoFullName, 200),
    issueNumber: Number.isInteger(Number(raw.issueNumber)) && Number(raw.issueNumber) > 0 ? Number(raw.issueNumber) : null,
    type,
    summary: cleanStr(raw.summary, 320),
    evidenceCategory,
    timestamp,
    timestampSource,
    dateLabel:
      timestampSource === 'github-verified'
        ? 'GitHub verified timestamp'
        : timestampSource === 'user-entered-date'
          ? 'User-entered date'
          : 'Logged in browser',
  };
}

/**
 * Versioned activity log store (`repology_contribution_activity_v1`).
 */
export function createContributionActivityStore({
  storage = null,
  storageKey = CONTRIBUTION_ACTIVITY_STORAGE_KEY,
  backupKey = CONTRIBUTION_ACTIVITY_BACKUP_KEY,
  nowFn = () => Date.now(),
} = {}) {
  const resolveStorage = () => storage || getDefaultStorage();

  const loadRaw = () => {
    const res = readEnvelope(resolveStorage(), storageKey, {
      schemaVersion: CONTRIBUTION_SCHEMA_VERSION,
      updatedAt: null,
      events: [],
    });
    if (!res.ok) return { ok: false, error: res.error, events: [] };
    const events = Array.isArray(res.data.events)
      ? res.data.events.map(normalizeActivityEvent).filter(Boolean)
      : [];
    return {
      ok: true,
      events,
      warning: res.warning || '',
      corrupted: Boolean(res.corrupted),
      unsupportedVersion: Boolean(res.unsupportedVersion),
    };
  };

  const persistEvents = (events) => {
    const bounded = events.slice(0, 500);
    return writeEnvelope(resolveStorage(), storageKey, {
      schemaVersion: CONTRIBUTION_SCHEMA_VERSION,
      updatedAt: new Date(nowFn()).toISOString(),
      events: bounded,
    });
  };

  return {
    load() {
      return loadRaw();
    },

    listByRecord(recordId) {
      const loaded = loadRaw();
      if (!loaded.ok) return [];
      return loaded.events.filter((e) => e.recordId === recordId);
    },

    appendEvent(rawEvent) {
      const loaded = loadRaw();
      if (!loaded.ok) return loaded;
      const nowIso = new Date(nowFn()).toISOString();
      const evt = normalizeActivityEvent({
        ...rawEvent,
        id: rawEvent.id || `evt:${rawEvent.recordId}:${nowFn().toString(36)}:${loaded.events.length}`,
        timestamp: rawEvent.timestamp !== undefined ? rawEvent.timestamp : nowIso,
      });
      if (!evt) return { ok: false, error: 'Invalid contribution activity event.' };
      const saved = persistEvents([evt, ...loaded.events]);
      if (!saved.ok) return saved;
      return { ok: true, event: evt };
    },

    appendUniqueMilestone(rawEvent) {
      const loaded = loadRaw();
      if (!loaded.ok) return loaded;
      const exists = loaded.events.some(
        (e) => e.recordId === rawEvent.recordId && e.type === rawEvent.type && e.summary === cleanStr(rawEvent.summary, 320)
      );
      if (exists) return { ok: true, skipped: true };
      return this.appendEvent(rawEvent);
    },

    deleteForRecord(recordId) {
      const loaded = loadRaw();
      if (!loaded.ok) return loaded;
      const next = loaded.events.filter((e) => e.recordId !== recordId);
      return persistEvents(next);
    },

    clearAll() {
      const s = resolveStorage();
      const loaded = loadRaw();
      if (loaded.ok && loaded.events.length > 0) {
        writeEnvelope(s, backupKey, {
          schemaVersion: CONTRIBUTION_SCHEMA_VERSION,
          updatedAt: new Date(nowFn()).toISOString(),
          events: loaded.events,
        });
      }
      if (!s || typeof s.removeItem !== 'function') return { ok: false, error: 'Storage unavailable.' };
      try {
        s.removeItem(storageKey);
        return { ok: true };
      } catch {
        return { ok: false, error: 'Failed to clear activity history.' };
      }
    },
  };
}

function normalizePortfolioPrefs(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      schemaVersion: CONTRIBUTION_SCHEMA_VERSION,
      displayTitle: 'Open-Source Contribution Portfolio',
      summaryNote: '',
      includeInProgress: true,
      includeUserRecorded: true,
      updatedAt: null,
    };
  }
  return {
    schemaVersion: CONTRIBUTION_SCHEMA_VERSION,
    displayTitle: cleanStr(raw.displayTitle, 120) || 'Open-Source Contribution Portfolio',
    summaryNote: cleanStr(raw.summaryNote, 600),
    includeInProgress: raw.includeInProgress !== false,
    includeUserRecorded: raw.includeUserRecorded !== false,
    updatedAt: cleanStr(raw.updatedAt, 40) || null,
  };
}

/**
 * Versioned portfolio settings store (`repology_contribution_portfolio_v1`).
 */
export function createContributionPortfolioStore({
  storage = null,
  storageKey = CONTRIBUTION_PORTFOLIO_STORAGE_KEY,
  backupKey = CONTRIBUTION_PORTFOLIO_BACKUP_KEY,
  nowFn = () => Date.now(),
} = {}) {
  const resolveStorage = () => storage || getDefaultStorage();

  return {
    load() {
      const res = readEnvelope(resolveStorage(), storageKey, normalizePortfolioPrefs(null));
      if (!res.ok) return { ok: false, error: res.error, preferences: normalizePortfolioPrefs(null) };
      return {
        ok: true,
        preferences: normalizePortfolioPrefs(res.data),
        warning: res.warning || '',
        corrupted: Boolean(res.corrupted),
        unsupportedVersion: Boolean(res.unsupportedVersion),
      };
    },

    savePreferences(prefs = {}) {
      const clean = normalizePortfolioPrefs({
        ...prefs,
        updatedAt: new Date(nowFn()).toISOString(),
      });
      const res = writeEnvelope(resolveStorage(), storageKey, clean);
      if (!res.ok) return res;
      return { ok: true, preferences: clean };
    },

    clear() {
      const s = resolveStorage();
      const loaded = this.load();
      if (loaded.ok) {
        writeEnvelope(s, backupKey, loaded.preferences);
      }
      if (!s || typeof s.removeItem !== 'function') return { ok: false, error: 'Storage unavailable.' };
      try {
        s.removeItem(storageKey);
        return { ok: true };
      } catch {
        return { ok: false, error: 'Failed to reset portfolio settings.' };
      }
    },
  };
}

/**
 * Generates truthful User Recorded lifecycle timeline events on status/PR changes.
 * Never fabricates missing dates and never marks a user action as GitHub Verified.
 */
export function mapStatusChangeToActivityEvent(prevStatus, nextStatus, record, nowIso) {
  if (!nextStatus || prevStatus === nextStatus) return null;
  let type = null;
  let summary = '';
  let timestamp = nowIso;
  let timestampSource = 'system-recorded';

  if (nextStatus === 'Exploring') {
    type = 'Work started';
    summary = `Marked ${record.repoFullName}${record.issueNumber ? `#${record.issueNumber}` : ''} as Exploring.`;
  } else if (nextStatus === 'Preparing') {
    type = 'Contribution pathway started';
    summary = `Moved ${record.repoFullName}${record.issueNumber ? `#${record.issueNumber}` : ''} to Preparing.`;
  } else if (nextStatus === 'In Progress') {
    type = 'Work started';
    summary = `Marked ${record.repoFullName}${record.issueNumber ? `#${record.issueNumber}` : ''} In Progress.`;
    if (record.startDate) {
      timestamp = record.startDate;
      timestampSource = 'user-entered-date';
    }
  } else if (nextStatus === 'PR Submitted') {
    type = 'Pull request submitted';
    summary = `Marked pull request${record.prNumber ? ` #${record.prNumber}` : ''} as submitted (${record.repoFullName}).`;
    if (record.submissionDate) {
      timestamp = record.submissionDate;
      timestampSource = 'user-entered-date';
    }
  } else if (nextStatus === 'In Review') {
    type = 'Review received';
    summary = `Status updated to In Review for ${record.repoFullName}${record.prNumber ? ` PR #${record.prNumber}` : ''}.`;
  } else if (nextStatus === 'Changes Requested') {
    type = 'Changes requested';
    summary = `Status updated to Changes Requested for ${record.repoFullName}${record.prNumber ? ` PR #${record.prNumber}` : ''}.`;
  } else if (nextStatus === 'Merged') {
    type = 'Contribution marked complete';
    summary = `Student marked contribution Merged (User Recorded — run GitHub PR verification to confirm independently).`;
    if (record.completionDate) {
      timestamp = record.completionDate;
      timestampSource = 'user-entered-date';
    }
  } else if (nextStatus === 'Closed Without Merge' || nextStatus === 'Abandoned') {
    type = 'Contribution marked complete';
    summary = `Marked status as ${nextStatus} for ${record.repoFullName}.`;
    if (record.completionDate) {
      timestamp = record.completionDate;
      timestampSource = 'user-entered-date';
    }
  }

  if (!type) return null;
  return {
    recordId: record.id,
    repoFullName: record.repoFullName,
    issueNumber: record.issueNumber,
    type,
    summary,
    evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
    timestamp,
    timestampSource,
  };
}

export function clearPrVerificationCache() {
  prVerificationMemoryCache.clear();
}

/**
 * Conservative GitHub Pull Request verifier.
 * Uses injected `fetchPr` or Repology's existing `githubFetch` (with user PAT if set, or anonymous public REST).
 * Never auto-retries 429, never runs on render, and never trusts PR URL strings alone.
 */
export async function verifyContributionPullRequest(
  {
    prUrl = '',
    prNumber = null,
    owner = '',
    repo = '',
    expectedRepoFullName = '',
  } = {},
  {
    fetchPr = null,
    bypassCache = false,
    signal = undefined,
    cooldownState = null,
    nowFn = () => Date.now(),
  } = {}
) {
  const checkedAt = new Date(nowFn()).toISOString();

  // 1. Validate canonical PR reference and owner/repo ownership
  let resolvedOwner = '';
  let resolvedRepo = '';
  let resolvedNum = null;
  let canonicalUrl = '';

  if (prUrl && cleanStr(prUrl, 300)) {
    const urlCheck = parseGitHubPrUrl(prUrl, expectedRepoFullName || (owner && repo ? `${owner}/${repo}` : ''));
    if (!urlCheck.ok) {
      return {
        classification: PR_VERIFICATION_STATUS.INVALID_REFERENCE,
        evidenceCategory: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE,
        source: 'validation',
        checkedAt,
        prUrl: cleanStr(prUrl, 300),
        prNumber: urlCheck.number || prNumber || null,
        owner: urlCheck.owner || owner,
        repo: urlCheck.repo || repo,
        repoFullName: urlCheck.repoFullName || expectedRepoFullName || '',
        state: null,
        merged: null,
        createdAt: null,
        updatedAt: null,
        mergedAt: null,
        errorCode: urlCheck.ownerMismatch ? 'WRONG_OWNER' : urlCheck.repoMismatch ? 'WRONG_REPOSITORY' : 'INVALID_PR_URL',
        errorMessage: urlCheck.error,
        fromCache: false,
      };
    }
    resolvedOwner = urlCheck.owner;
    resolvedRepo = urlCheck.repo;
    resolvedNum = urlCheck.number;
    canonicalUrl = urlCheck.canonicalUrl;
  } else {
    const slugCheck = parseGitHubRepoSlug(expectedRepoFullName || owner, repo);
    const parsedNum = Number(prNumber);
    if (!slugCheck.ok || !Number.isInteger(parsedNum) || parsedNum <= 0) {
      return {
        classification: PR_VERIFICATION_STATUS.INVALID_REFERENCE,
        evidenceCategory: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE,
        source: 'validation',
        checkedAt,
        prUrl: '',
        prNumber: null,
        owner,
        repo,
        repoFullName: expectedRepoFullName || '',
        state: null,
        merged: null,
        createdAt: null,
        updatedAt: null,
        mergedAt: null,
        errorCode: 'MISSING_PR_REFERENCE',
        errorMessage: 'Provide a valid GitHub PR URL (https://github.com/owner/repo/pull/NUMBER) or PR number before verifying.',
        fromCache: false,
      };
    }
    resolvedOwner = slugCheck.owner;
    resolvedRepo = slugCheck.repo;
    resolvedNum = parsedNum;
    canonicalUrl = `https://github.com/${resolvedOwner}/${resolvedRepo}/pull/${resolvedNum}`;
  }

  const resolvedFullName = `${resolvedOwner}/${resolvedRepo}`;
  const cacheKey = `${resolvedFullName.toLowerCase()}#${resolvedNum}`;

  // 2. Serve conservative memory cache if fresh and not explicit bypass
  if (!bypassCache && prVerificationMemoryCache.has(cacheKey)) {
    const hit = prVerificationMemoryCache.get(cacheKey);
    if (nowFn() - hit.storedAt < PR_VERIFY_CACHE_TTL_MS) {
      return {
        ...hit.result,
        fromCache: true,
      };
    }
    prVerificationMemoryCache.delete(cacheKey);
  }

  // 3. Honor active rate-limit cooldown without auto-retrying
  if (cooldownState?.isLimited) {
    return {
      classification: PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE,
      evidenceCategory: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE,
      source: 'github-rate-limit-guard',
      checkedAt,
      prUrl: canonicalUrl,
      prNumber: resolvedNum,
      owner: resolvedOwner,
      repo: resolvedRepo,
      repoFullName: resolvedFullName,
      state: null,
      merged: null,
      createdAt: null,
      updatedAt: null,
      mergedAt: null,
      errorCode: 'RATE_LIMITED',
      errorMessage: `GitHub verification paused due to active rate limit${cooldownState.resetTimeFormatted ? ` (resets ${cooldownState.resetTimeFormatted})` : ''}. Your saved record is preserved.`,
      fromCache: false,
    };
  }

  // 4. Call injected fetcher OR lazy-load Repology's existing githubFetch (uses session PAT if connected or public REST)
  let outcome;
  try {
    let fetcher = fetchPr;
    if (typeof fetcher !== 'function') {
      const mod = await import('../services/github-api.js');
      const snap = mod.getRateLimitSnapshot?.();
      if (snap?.isLimited) {
        return {
          classification: PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE,
          evidenceCategory: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE,
          source: 'github-rate-limit-guard',
          checkedAt,
          prUrl: canonicalUrl,
          prNumber: resolvedNum,
          owner: resolvedOwner,
          repo: resolvedRepo,
          repoFullName: resolvedFullName,
          state: null,
          merged: null,
          createdAt: null,
          updatedAt: null,
          mergedAt: null,
          errorCode: 'RATE_LIMITED',
          errorMessage: `GitHub rate limit active (${snap.limitType || 'api'}${snap.resetTimeFormatted ? `; resets ${snap.resetTimeFormatted}` : ''}). Wait before re-verifying.`,
          fromCache: false,
        };
      }
      fetcher = (endpoint, opts) => mod.githubFetch(endpoint, opts);
    }

    outcome = await fetcher(`/repos/${resolvedOwner}/${resolvedRepo}/pulls/${resolvedNum}`, {
      bypassCache: Boolean(bypassCache),
      signal,
    });
  } catch (err) {
    return {
      classification: PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE,
      evidenceCategory: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE,
      source: 'github-rest-pr',
      checkedAt,
      prUrl: canonicalUrl,
      prNumber: resolvedNum,
      owner: resolvedOwner,
      repo: resolvedRepo,
      repoFullName: resolvedFullName,
      state: null,
      merged: null,
      createdAt: null,
      updatedAt: null,
      mergedAt: null,
      errorCode: err?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR',
      errorMessage:
        err?.name === 'AbortError'
          ? 'GitHub PR verification request timed out or was cancelled.'
          : 'GitHub PR verification could not be completed due to a network error.',
      fromCache: false,
    };
  }

  if (!outcome || !outcome.ok) {
    const err = outcome?.error || {};
    const status = Number(err.status || outcome?.status || 0);
    const kind = String(err.kind || err.code || '');

    // 404 Not Found -> Missing PR / Private repo -> Invalid Reference (never marked Closed or Rejected)
    if (status === 404 || kind === 'not-found' || kind === 'PR_NOT_FOUND') {
      return {
        classification: PR_VERIFICATION_STATUS.INVALID_REFERENCE,
        evidenceCategory: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE,
        source: 'github-rest-pr',
        checkedAt,
        prUrl: canonicalUrl,
        prNumber: resolvedNum,
        owner: resolvedOwner,
        repo: resolvedRepo,
        repoFullName: resolvedFullName,
        state: null,
        merged: null,
        createdAt: null,
        updatedAt: null,
        mergedAt: null,
        errorCode: 'PR_NOT_FOUND',
        errorMessage: `Pull request #${resolvedNum} was not found in ${resolvedFullName} (or the repository is private). Check the PR number and repository.`,
        fromCache: false,
      };
    }

    const isRateLimit = status === 429 || kind === 'rate-limit' || kind === 'RATE_LIMITED' || kind === 'SECONDARY_RATE_LIMIT';
    const isForbidden = status === 403 || kind === 'forbidden';
    const isTimeout = status === 504 || kind === 'TIMEOUT' || kind === 'UPSTREAM_TIMEOUT' || /timed? ?out|abort/i.test(err.message || '');

    return {
      classification: PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE,
      evidenceCategory: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE,
      source: 'github-rest-pr',
      checkedAt,
      prUrl: canonicalUrl,
      prNumber: resolvedNum,
      owner: resolvedOwner,
      repo: resolvedRepo,
      repoFullName: resolvedFullName,
      state: null,
      merged: null,
      createdAt: null,
      updatedAt: null,
      mergedAt: null,
      errorCode: isRateLimit ? 'RATE_LIMITED' : isForbidden ? 'FORBIDDEN_403' : isTimeout ? 'TIMEOUT' : 'VERIFICATION_UNAVAILABLE',
      errorMessage:
        isRateLimit
          ? `GitHub API rate limit reached (HTTP ${status || 429}). Verification paused — record and notes preserved.`
          : isForbidden
            ? 'GitHub denied access to inspect this pull request (HTTP 403). Record and notes preserved.'
            : isTimeout
              ? 'GitHub verification timed out. Record and notes preserved.'
              : cleanStr(err.message, 220) || 'GitHub verification is currently unavailable. Record and notes preserved.',
      fromCache: false,
    };
  }

  // 5. Inspect returned GitHub PR payload & cross-check repository identity + number
  const raw = outcome.data?.pr || outcome.data || {};
  if (!raw || typeof raw !== 'object' || raw.base?.repo?.private === true) {
    return {
      classification: PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE,
      evidenceCategory: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE,
      source: 'github-rest-pr',
      checkedAt,
      prUrl: canonicalUrl,
      prNumber: resolvedNum,
      owner: resolvedOwner,
      repo: resolvedRepo,
      repoFullName: resolvedFullName,
      state: null,
      merged: null,
      createdAt: null,
      updatedAt: null,
      mergedAt: null,
      errorCode: 'PRIVATE_OR_INVALID_PAYLOAD',
      errorMessage: 'GitHub returned private or invalid pull request metadata; verification unavailable.',
      fromCache: false,
    };
  }

  const upstreamHtmlCheck = parseGitHubPrUrl(raw.html_url || canonicalUrl);
  const actualRepoFullName =
    cleanStr(raw.base?.repo?.full_name, 200) ||
    (upstreamHtmlCheck.ok && !upstreamHtmlCheck.empty ? upstreamHtmlCheck.repoFullName : resolvedFullName);
  const actualNumber = Number(raw.number ?? resolvedNum);

  if (
    actualRepoFullName.toLowerCase() !== resolvedFullName.toLowerCase() ||
    !Number.isInteger(actualNumber) ||
    actualNumber !== resolvedNum
  ) {
    return {
      classification: PR_VERIFICATION_STATUS.INVALID_REFERENCE,
      evidenceCategory: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE,
      source: 'github-rest-pr',
      checkedAt,
      prUrl: canonicalUrl,
      prNumber: resolvedNum,
      owner: resolvedOwner,
      repo: resolvedRepo,
      repoFullName: resolvedFullName,
      state: null,
      merged: null,
      createdAt: null,
      updatedAt: null,
      mergedAt: null,
      errorCode: 'REPOSITORY_MISMATCH',
      errorMessage: `Returned pull request belongs to ${actualRepoFullName}#${actualNumber}, which does not match ${resolvedFullName}#${resolvedNum}.`,
      fromCache: false,
    };
  }

  const state = raw.state === 'open' ? 'open' : raw.state === 'closed' ? 'closed' : null;
  const merged = raw.merged === true || Boolean(raw.merged_at);
  const createdAt = cleanStr(raw.created_at, 40) || null;
  const updatedAt = cleanStr(raw.updated_at, 40) || null;
  const mergedAt = cleanStr(raw.merged_at, 40) || null;

  let classification;
  if (state === 'open') {
    classification = PR_VERIFICATION_STATUS.VERIFIED_OPEN;
  } else if (state === 'closed' && merged) {
    classification = PR_VERIFICATION_STATUS.VERIFIED_MERGED;
  } else if (state === 'closed' && !merged) {
    classification = PR_VERIFICATION_STATUS.VERIFIED_CLOSED;
  } else {
    return {
      classification: PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE,
      evidenceCategory: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE,
      source: 'github-rest-pr',
      checkedAt,
      prUrl: canonicalUrl,
      prNumber: resolvedNum,
      owner: resolvedOwner,
      repo: resolvedRepo,
      repoFullName: resolvedFullName,
      state: null,
      merged: null,
      createdAt,
      updatedAt,
      mergedAt,
      errorCode: 'UNKNOWN_PR_STATE',
      errorMessage: 'GitHub payload lacked a recognized pull request state.',
      fromCache: false,
    };
  }

  const verifiedResult = {
    classification,
    evidenceCategory: EVIDENCE_CATEGORIES.GITHUB_VERIFIED,
    source: 'github-rest-pr',
    checkedAt,
    prUrl: upstreamHtmlCheck.ok && !upstreamHtmlCheck.empty ? upstreamHtmlCheck.canonicalUrl : canonicalUrl,
    prNumber: resolvedNum,
    owner: resolvedOwner,
    repo: resolvedRepo,
    repoFullName: resolvedFullName,
    state,
    merged: Boolean(merged),
    createdAt,
    updatedAt,
    mergedAt,
    errorCode: null,
    errorMessage:
      classification === PR_VERIFICATION_STATUS.VERIFIED_MERGED && !mergedAt
        ? 'Merged status verified on GitHub; merge timestamp unavailable in response.'
        : null,
    fromCache: Boolean(outcome.isCacheHit),
  };

  prVerificationMemoryCache.set(cacheKey, {
    storedAt: nowFn(),
    result: verifiedResult,
  });

  return verifiedResult;
}

/**
 * Applies PR verification result to a contribution record WITHOUT overwriting student notes,
 * descriptions, manual status selection, or user-entered dates.
 */
export function applyPullRequestVerification(recordsStore, activityStore, recordId, verificationResult, { nowFn = () => Date.now() } = {}) {
  const existing = recordsStore.getById(recordId);
  if (!existing) return { ok: false, error: 'Contribution record not found.' };

  const out = recordsStore.updateRecord(recordId, {
    verification: verificationResult,
  });
  if (!out.ok) return out;

  if (activityStore && typeof activityStore.appendEvent === 'function') {
    const isVerified = verificationResult.evidenceCategory === EVIDENCE_CATEGORIES.GITHUB_VERIFIED;
    let eventType = 'Pull request recorded';
    let summary = '';
    let timestamp = verificationResult.checkedAt || new Date(nowFn()).toISOString();
    let timestampSource = isVerified ? 'github-verified' : 'system-recorded';

    if (verificationResult.classification === PR_VERIFICATION_STATUS.VERIFIED_MERGED) {
      eventType = 'Pull request merged';
      summary = verificationResult.mergedAt
        ? `GitHub Verified: PR #${verificationResult.prNumber} merged on ${verificationResult.mergedAt.slice(0, 10)}.`
        : `GitHub Verified: PR #${verificationResult.prNumber} is merged (merge timestamp unavailable from GitHub).`;
      timestamp = verificationResult.mergedAt || verificationResult.checkedAt || timestamp;
    } else if (verificationResult.classification === PR_VERIFICATION_STATUS.VERIFIED_OPEN) {
      eventType = 'Pull request submitted';
      summary = `GitHub Verified: PR #${verificationResult.prNumber} is currently open in ${verificationResult.repoFullName}.`;
      timestamp = verificationResult.updatedAt || verificationResult.createdAt || timestamp;
    } else if (verificationResult.classification === PR_VERIFICATION_STATUS.VERIFIED_CLOSED) {
      eventType = 'Contribution marked complete';
      summary = `GitHub Verified: PR #${verificationResult.prNumber} closed without merge in ${verificationResult.repoFullName}.`;
    } else {
      eventType = 'Pull request recorded';
      summary = `${verificationResult.classification}: ${verificationResult.errorMessage || 'GitHub PR verification could not be completed.'}`;
      timestampSource = 'system-recorded';
    }

    activityStore.appendEvent({
      recordId: existing.id,
      repoFullName: existing.repoFullName,
      issueNumber: existing.issueNumber,
      type: eventType,
      summary,
      evidenceCategory: verificationResult.evidenceCategory,
      timestamp,
      timestampSource,
    });
  }

  return out;
}

/**
 * Computes strictly separated overview counts (never merges User Recorded with GitHub Verified).
 */
export function computeContributionOverview(records = [], pathwayIssuesMap = {}) {
  const list = Array.isArray(records) ? records : [];
  const counts = {
    savedIssues: 0,
    inProgressIssues: 0,
    completedPreparationPathways: 0,
    userRecordedPullRequests: 0,
    githubVerifiedPullRequests: 0,
    openPullRequests: 0,
    mergedPullRequests: 0,
    closedWithoutMerge: 0,
    verificationUnavailable: 0,
  };

  const countedPathwayKeys = new Set();

  for (const rec of list) {
    if (rec.userStatus === 'Saved') counts.savedIssues += 1;
    if (rec.userStatus === 'Exploring' || rec.userStatus === 'Preparing' || rec.userStatus === 'In Progress') {
      counts.inProgressIssues += 1;
    }

    const pKey = String(rec.pathwayIssueId || '').trim().toLowerCase();
    const prog = pKey ? pathwayIssuesMap[pKey] : null;
    if (prog && Array.isArray(prog.completedSteps) && prog.completedSteps.length >= 10) {
      counts.completedPreparationPathways += 1;
      countedPathwayKeys.add(pKey);
    }

    if (rec.prUrl || rec.prNumber) {
      counts.userRecordedPullRequests += 1;
    }

    const ver = rec.verification || {};
    if (ver.evidenceCategory === EVIDENCE_CATEGORIES.GITHUB_VERIFIED) {
      counts.githubVerifiedPullRequests += 1;
      if (ver.classification === PR_VERIFICATION_STATUS.VERIFIED_OPEN) counts.openPullRequests += 1;
      else if (ver.classification === PR_VERIFICATION_STATUS.VERIFIED_MERGED) counts.mergedPullRequests += 1;
      else if (ver.classification === PR_VERIFICATION_STATUS.VERIFIED_CLOSED) counts.closedWithoutMerge += 1;
    } else if (
      ver.classification === PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE ||
      ver.classification === PR_VERIFICATION_STATUS.INVALID_REFERENCE
    ) {
      counts.verificationUnavailable += 1;
    }
  }

  // Also include completed standalone pathways stored in Phase 2 checklist store
  for (const [k, prog] of Object.entries(pathwayIssuesMap || {})) {
    if (!countedPathwayKeys.has(k.toLowerCase()) && Array.isArray(prog?.completedSteps) && prog.completedSteps.length >= 10) {
      counts.completedPreparationPathways += 1;
    }
  }

  return counts;
}

/**
 * Helper to create a contribution record from a Beginner Discovery issue card / Pathway / Pin,
 * automatically capturing skill-match snapshot and logging `Issue saved`.
 */
export function addIssueToContributions(
  recordsStore,
  activityStore,
  {
    issueEval,
    orgEntry = null,
    skillProfile = null,
    skillMatch = null,
    description = '',
    initialStatus = 'Saved',
  } = {},
  { nowFn = () => Date.now() } = {}
) {
  if (!issueEval || !issueEval.repoFullName) {
    return { ok: false, error: 'Valid evaluated issue with repository owner/name is required.' };
  }
  const existing = issueEval.number ? recordsStore.findByIssue(issueEval.repoFullName, issueEval.number) : null;
  if (existing) {
    return { ok: true, alreadyTracked: true, record: existing };
  }

  const nowIso = new Date(nowFn()).toISOString();
  const slug = parseGitHubRepoSlug(issueEval.repoFullName);
  const snapshot =
    skillMatch && hasConfiguredSkillProfile(skillProfile)
      ? {
          classification: skillMatch.classification,
          why: skillMatch.why,
          matchedSkills: skillMatch.matchedSkills || [],
          learnableSkills: skillMatch.learnableSkills || [],
          neededSkills: skillMatch.neededSkills || [],
          capturedAt: nowIso,
        }
      : null;

  const created = recordsStore.createRecord({
    orgName: orgEntry?.name || (slug.ok ? slug.owner : ''),
    programKey: orgEntry?.programKey || '',
    programLabel: orgEntry?.programLabel || issueEval.programLabel || '',
    owner: slug.ok ? slug.owner : '',
    repo: slug.ok ? slug.repo : '',
    repoFullName: issueEval.repoFullName,
    issueNumber: issueEval.number || null,
    issueTitle: issueEval.title || (issueEval.number ? `Issue #${issueEval.number}` : 'Contribution'),
    issueUrl: issueEval.htmlUrl || '',
    pathwayIssueId: issueEval.id || `${issueEval.repoFullName}#${issueEval.number || ''}`,
    description: description || (issueEval.requiredSkills?.length ? `Issue areas: ${issueEval.requiredSkills.join(', ')}.` : ''),
    userStatus: initialStatus,
    skillsUsed: skillMatch?.matchedSkills || [],
    technologies: issueEval.requiredSkills?.filter((s) => s !== 'Specific skills not named in issue') || [],
    skillMatchSnapshot: snapshot,
  });

  if (!created.ok) return created;

  if (activityStore) {
    activityStore.appendEvent({
      recordId: created.record.id,
      repoFullName: created.record.repoFullName,
      issueNumber: created.record.issueNumber,
      type: 'Issue saved',
      summary: `Saved ${created.record.repoFullName}${created.record.issueNumber ? `#${created.record.issueNumber}` : ''} (${created.record.issueTitle}) to My Contributions.`,
      evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
      timestamp: nowIso,
      timestampSource: 'system-recorded',
    });
  }

  return { ok: true, alreadyTracked: false, record: created.record };
}

/**
 * Builds an exportable, strictly evidence-separated personal Contribution Portfolio.
 * Never infers GSoC/GSSoC acceptance or unsupported popularity/impact claims.
 */
export function buildContributionPortfolio({
  records = [],
  activity = [],
  pathwayIssues = {},
  preferences = null,
  extraMilestones = null,
  learningGoals = [],
  nowFn = () => Date.now(),
} = {}) {
  const cleanPrefs = normalizePortfolioPrefs(preferences);
  const safeRecords = Array.isArray(records) ? records : [];
  const overview = computeContributionOverview(safeRecords, pathwayIssues);

  const verifiedAchievements = [];
  const userRecordedAchievements = [];
  const inProgressWork = [];

  const orgMap = new Map();
  const repoSet = new Set();
  const skillSet = new Set();
  const techSet = new Set();

  for (const rec of safeRecords) {
    const orgKey = `${(rec.orgName || rec.owner).toLowerCase()}::${(rec.programKey || 'general').toLowerCase()}`;
    if (!orgMap.has(orgKey)) {
      orgMap.set(orgKey, {
        orgName: rec.orgName || rec.owner,
        programKey: rec.programKey || '',
        programLabel: rec.programLabel || '',
      });
    }
    if (rec.repoFullName) repoSet.add(rec.repoFullName);
    for (const s of rec.skillsUsed || []) skillSet.add(s);
    for (const t of rec.technologies || []) techSet.add(t);

    const pKey = String(rec.pathwayIssueId || '').toLowerCase();
    const prog = pKey ? pathwayIssues[pKey] : null;
    const pathwayCompletedCount = Array.isArray(prog?.completedSteps) ? prog.completedSteps.length : 0;

    const itemSummary = {
      id: rec.id,
      orgName: rec.orgName,
      programLabel: rec.programLabel || '',
      repoFullName: rec.repoFullName,
      issueNumber: rec.issueNumber,
      issueTitle: rec.issueTitle,
      issueUrl: rec.issueUrl,
      description: rec.description,
      notes: rec.notes,
      userStatus: rec.userStatus,
      prNumber: rec.prNumber,
      prUrl: rec.prUrl,
      skillsUsed: [...(rec.skillsUsed || [])],
      technologies: [...(rec.technologies || [])],
      startDate: rec.startDate || null,
      submissionDate: rec.submissionDate || null,
      completionDate: rec.completionDate || null,
      pathwayProgress: `${pathwayCompletedCount}/10`,
      verification: rec.verification,
      skillMatchSnapshot: rec.skillMatchSnapshot || null,
    };

    const isGithubVerified = rec.verification?.evidenceCategory === EVIDENCE_CATEGORIES.GITHUB_VERIFIED;
    if (isGithubVerified) {
      verifiedAchievements.push({
        ...itemSummary,
        evidenceCategory: EVIDENCE_CATEGORIES.GITHUB_VERIFIED,
        verifiedOutcome: rec.verification.classification,
        verifiedAt: rec.verification.checkedAt,
        mergedAt: rec.verification.mergedAt,
      });
    } else if (
      rec.prUrl ||
      rec.prNumber ||
      ['PR Submitted', 'In Review', 'Changes Requested', 'Merged', 'Closed Without Merge'].includes(rec.userStatus)
    ) {
      if (cleanPrefs.includeUserRecorded) {
        userRecordedAchievements.push({
          ...itemSummary,
          evidenceCategory:
            rec.verification?.classification === PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE
              ? EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE
              : EVIDENCE_CATEGORIES.USER_RECORDED,
          verificationNote:
            rec.verification?.classification === PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE
              ? `Verification Unavailable: ${rec.verification.errorMessage || 'GitHub status unconfirmed'}`
              : 'User Recorded (not independently verified via GitHub)',
        });
      }
    } else if (cleanPrefs.includeInProgress) {
      inProgressWork.push({
        ...itemSummary,
        evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
      });
    }
  }

  const baseMilestones = (Array.isArray(activity) ? activity : [])
    .filter((e) => e.type === 'Preparation completed' || e.type === 'Contribution pathway started' || e.type === 'Pull request merged')
    .slice(0, 30)
    .map((e) => ({
      type: e.type,
      repoFullName: e.repoFullName,
      summary: e.summary,
      evidenceCategory: e.evidenceCategory,
      timestamp: e.timestamp,
      dateLabel: e.dateLabel,
    }));
  const learningMilestones = Array.isArray(extraMilestones) && extraMilestones.length > 0
    ? extraMilestones
    : baseMilestones;
  const formattedGoals = (Array.isArray(learningGoals) ? learningGoals : []).map((g) => ({
    id: g.id,
    skill: g.skill,
    description: g.description,
    reason: g.reason || '',
    status: g.status,
    targetDate: g.targetDate || null,
    relatedRef: g.relatedRef || '',
    completionNotes: g.completionNotes || '',
    evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
    evidenceNote: 'Personal learning goal (user intention — not proof of proficiency).',
  }));

  return {
    schemaVersion: CONTRIBUTION_SCHEMA_VERSION,
    generatedAt: new Date(nowFn()).toISOString(),
    displayTitle: cleanPrefs.displayTitle,
    summaryNote: cleanPrefs.summaryNote,
    programNotice:
      'Browser-local contribution portfolio only. GitHub Verified outcomes and User Recorded entries are strictly separated. Pull requests and merged contributions do not imply GSoC or GSSoC acceptance or selection.',
    summary: {
      savedIssues: overview.savedIssues,
      inProgressIssues: overview.inProgressIssues,
      completedPreparationPathways: overview.completedPreparationPathways,
      userRecordedPullRequests: overview.userRecordedPullRequests,
      githubVerifiedPullRequests: overview.githubVerifiedPullRequests,
      verifiedOpenPullRequests: overview.openPullRequests,
      verifiedMergedPullRequests: overview.mergedPullRequests,
      verifiedClosedWithoutMerge: overview.closedWithoutMerge,
      verificationUnavailable: overview.verificationUnavailable,
    },
    organizationsExplored: [...orgMap.values()],
    repositoriesWorkedOn: [...repoSet],
    skillsPracticed: [...skillSet],
    technologiesUsed: [...techSet],
    verifiedAchievements,
    userRecordedAchievements,
    inProgressWork,
    learningMilestones,
    learningGoals: formattedGoals,
  };
}

/**
 * Serializes a Contribution Portfolio cleanly as validated JSON with zero credentials/tokens.
 */
export function serializePortfolioExportJson(portfolio) {
  return JSON.stringify(
    {
      schemaVersion: portfolio?.schemaVersion || CONTRIBUTION_SCHEMA_VERSION,
      generatedAt: portfolio?.generatedAt || null,
      displayTitle: portfolio?.displayTitle || 'Open-Source Contribution Portfolio',
      summaryNote: portfolio?.summaryNote || '',
      programNotice: portfolio?.programNotice || '',
      summary: portfolio?.summary || {},
      organizationsExplored: portfolio?.organizationsExplored || [],
      repositoriesWorkedOn: portfolio?.repositoriesWorkedOn || [],
      skillsPracticed: portfolio?.skillsPracticed || [],
      technologiesUsed: portfolio?.technologiesUsed || [],
      verifiedAchievements: portfolio?.verifiedAchievements || [],
      userRecordedAchievements: portfolio?.userRecordedAchievements || [],
      inProgressWork: portfolio?.inProgressWork || [],
      learningMilestones: portfolio?.learningMilestones || [],
      learningGoals: portfolio?.learningGoals || [],
    },
    null,
    2
  );
}
