/**
 * Product Enhancement Phase 4: Open Source Learning & Growth Intelligence.
 * Pure deterministic domain logic + versioned localStorage store.
 * Zero AI APIs, zero LLMs, zero arbitrary percentages/XP/ranks/scores, zero extra API calls.
 */

import {
  ISSUE_DUPLICATE_STATUS,
  ISSUE_FRESHNESS,
  SEASON_STATUS,
} from './beginner-discovery.js';
import {
  EVIDENCE_CATEGORIES,
  PR_VERIFICATION_STATUS,
} from './contribution-tracking.js';
import {
  SKILL_MATCH_STATUS,
  hasConfiguredSkillProfile,
} from './skill-matching.js';

export const LEARNING_STORAGE_KEY = 'repology_learning_growth_v1';
export const LEARNING_BACKUP_KEY = 'repology_learning_growth_backup_v1';
export const LEARNING_SCHEMA_VERSION = 1;

export const LEARNING_EVIDENCE_TYPES = Object.freeze({
  DECLARED: 'Declared',
  ENCOUNTERED: 'Encountered',
  PRACTICED: 'Practiced',
  PR_SUBMITTED: 'PR Submitted',
  GITHUB_VERIFIED: 'GitHub Verified',
  UNAVAILABLE: 'Unavailable',
});

export const LEARNING_GAP_STATUS = Object.freeze({
  NOT_EXPLORED: 'Not Yet Explored',
  ENCOUNTERED_NOT_PRACTICED: 'Encountered but Not Practiced',
  PRACTICE_RECOMMENDED: 'Practice Recommended',
  INSUFFICIENT: 'Insufficient Information',
});

export const LEARNING_GOAL_STATUSES = Object.freeze([
  'Planned',
  'In Progress',
  'Completed',
  'Paused',
]);
const GOAL_STATUS_SET = new Set(LEARNING_GOAL_STATUSES);

const PRACTICED_RECORD_STATUSES = new Set([
  'In Progress',
  'PR Submitted',
  'In Review',
  'Changes Requested',
  'Merged',
  'Closed Without Merge',
]);

const PR_RECORD_STATUSES = new Set([
  'PR Submitted',
  'In Review',
  'Changes Requested',
  'Merged',
  'Closed Without Merge',
]);

const DATE_YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function getDefaultStorage() {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function cleanStr(val, maxLen = 240) {
  if (typeof val !== 'string') return '';
  return val.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, maxLen);
}

function cleanDate(raw) {
  const s = cleanStr(raw, 20);
  if (!s) return '';
  return DATE_YMD_REGEX.test(s) && Number.isFinite(Date.parse(`${s}T00:00:00Z`)) ? s : '';
}

function cleanTags(list, maxItems = 16) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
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

function emptyStateEnvelope() {
  return {
    schemaVersion: LEARNING_SCHEMA_VERSION,
    updatedAt: null,
    exploredRepos: [],
    goals: [],
    suggestionStates: {},
  };
}

function normalizeExploredRepo(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const repoFullName = cleanStr(raw.repoFullName, 180);
  if (!repoFullName || !repoFullName.includes('/')) return null;
  return {
    repoFullName,
    orgName: cleanStr(raw.orgName, 140),
    programKey: cleanStr(raw.programKey, 20),
    programLabel: cleanStr(raw.programLabel, 60),
    technologies: cleanTags(raw.technologies, 16),
    firstExploredAt: cleanStr(raw.firstExploredAt, 40),
    lastExploredAt: cleanStr(raw.lastExploredAt, 40),
  };
}

function normalizeGoal(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = cleanStr(raw.id, 120);
  const skill = cleanStr(raw.skill, 80);
  if (!id || !skill) return null;
  const status = GOAL_STATUS_SET.has(raw.status) ? raw.status : 'Planned';
  return {
    id,
    skill,
    description: cleanStr(raw.description, 400),
    reason: cleanStr(raw.reason, 400),
    relatedRef: cleanStr(raw.relatedRef, 180),
    targetDate: cleanDate(raw.targetDate),
    status,
    completionNotes: cleanStr(raw.completionNotes, 600),
    createdAt: cleanStr(raw.createdAt, 40),
    updatedAt: cleanStr(raw.updatedAt, 40),
  };
}

function normalizeSuggestionStates(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, val] of Object.entries(raw)) {
    const key = cleanStr(k, 160);
    if (!key || !val || typeof val !== 'object') continue;
    if (val.status === 'dismissed' || val.status === 'completed') {
      out[key] = {
        status: val.status,
        updatedAt: cleanStr(val.updatedAt, 40),
      };
    }
  }
  return out;
}

function parseEnvelope(rawText) {
  if (!rawText) return { ok: true, exists: false, data: emptyStateEnvelope() };
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: true,
      exists: true,
      corrupted: true,
      warning: 'Stored learning & growth data was malformed JSON and could not be loaded.',
      data: emptyStateEnvelope(),
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: true,
      exists: true,
      corrupted: true,
      warning: 'Stored learning & growth data had an invalid structure and was ignored.',
      data: emptyStateEnvelope(),
    };
  }
  if (Number(parsed.schemaVersion) !== LEARNING_SCHEMA_VERSION) {
    return {
      ok: true,
      exists: true,
      unsupportedVersion: true,
      warning: `Stored learning & growth schema v${parsed.schemaVersion ?? 'unknown'} is unsupported (expected v${LEARNING_SCHEMA_VERSION}).`,
      data: emptyStateEnvelope(),
    };
  }
  return {
    ok: true,
    exists: true,
    data: {
      schemaVersion: LEARNING_SCHEMA_VERSION,
      updatedAt: cleanStr(parsed.updatedAt, 40) || null,
      exploredRepos: Array.isArray(parsed.exploredRepos)
        ? parsed.exploredRepos.map(normalizeExploredRepo).filter(Boolean).slice(0, 100)
        : [],
      goals: Array.isArray(parsed.goals)
        ? parsed.goals.map(normalizeGoal).filter(Boolean).slice(0, 100)
        : [],
      suggestionStates: normalizeSuggestionStates(parsed.suggestionStates),
    },
  };
}

/**
 * Validates learning goal input strictly without storing credentials or PII.
 */
export function validateLearningGoalInput(input = {}) {
  const errors = [];
  const skill = cleanStr(input.skill, 80);
  if (!skill) errors.push('Skill or technology name is required.');
  const description = cleanStr(input.description, 400);
  if (!description) errors.push('Goal description is required.');
  const rawTargetDate = cleanStr(input.targetDate, 20);
  if (rawTargetDate && !cleanDate(rawTargetDate)) {
    errors.push('Target date must use YYYY-MM-DD format.');
  }
  const status = input.status ? String(input.status).trim() : 'Planned';
  if (!GOAL_STATUS_SET.has(status)) {
    errors.push(`Unsupported goal status: ${status}.`);
  }
  if (errors.length > 0) return { ok: false, errors, error: errors[0] };
  return {
    ok: true,
    normalized: {
      skill,
      description,
      reason: cleanStr(input.reason, 400),
      relatedRef: cleanStr(input.relatedRef, 180),
      targetDate: cleanDate(rawTargetDate),
      status,
      completionNotes: cleanStr(input.completionNotes, 600),
    },
  };
}

/**
 * Versioned localStorage store (`repology_learning_growth_v1`) with clear & restore backup.
 */
export function createLearningGrowthStore({
  storage = null,
  storageKey = LEARNING_STORAGE_KEY,
  backupKey = LEARNING_BACKUP_KEY,
  nowFn = () => Date.now(),
} = {}) {
  const resolveStorage = () => storage || getDefaultStorage();

  const readState = () => {
    const s = resolveStorage();
    if (!s || typeof s.getItem !== 'function') {
      return {
        ok: false,
        error: 'Browser storage is unavailable; learning data cannot be persisted across reloads.',
        data: emptyStateEnvelope(),
      };
    }
    try {
      return parseEnvelope(s.getItem(storageKey));
    } catch {
      return {
        ok: false,
        error: 'Browser storage could not be accessed.',
        data: emptyStateEnvelope(),
      };
    }
  };

  const writeState = (data, key = storageKey) => {
    const s = resolveStorage();
    if (!s || typeof s.setItem !== 'function') {
      return { ok: false, error: 'Browser storage is unavailable; changes are session-only.' };
    }
    try {
      s.setItem(key, JSON.stringify({
        ...data,
        schemaVersion: LEARNING_SCHEMA_VERSION,
        updatedAt: new Date(nowFn()).toISOString(),
      }));
      return { ok: true };
    } catch {
      return { ok: false, error: 'Browser storage failed to write (blocked or quota exceeded).' };
    }
  };

  const saveBackup = (data) => {
    if (
      data.exploredRepos.length > 0 ||
      data.goals.length > 0 ||
      Object.keys(data.suggestionStates).length > 0
    ) {
      writeState(data, backupKey);
    }
  };

  return {
    load() {
      const res = readState();
      if (!res.ok) return { ok: false, error: res.error, ...emptyStateEnvelope() };
      return {
        ok: true,
        ...res.data,
        warning: res.warning || '',
        corrupted: Boolean(res.corrupted),
        unsupportedVersion: Boolean(res.unsupportedVersion),
      };
    },

    recordExploredRepo({ repoFullName, orgName = '', programKey = '', programLabel = '', technologies = [] } = {}) {
      const cleanRepo = cleanStr(repoFullName, 180);
      if (!cleanRepo || !cleanRepo.includes('/')) return { ok: false, error: 'Valid owner/repo is required.' };
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const nowIso = new Date(nowFn()).toISOString();
      const targetKey = cleanRepo.toLowerCase();
      const list = [...loaded.data.exploredRepos];
      const idx = list.findIndex((r) => r.repoFullName.toLowerCase() === targetKey);
      if (idx >= 0) {
        const mergedTech = cleanTags([...list[idx].technologies, ...technologies], 16);
        list[idx] = {
          ...list[idx],
          orgName: list[idx].orgName || cleanStr(orgName, 140),
          programKey: list[idx].programKey || cleanStr(programKey, 20),
          programLabel: list[idx].programLabel || cleanStr(programLabel, 60),
          technologies: mergedTech,
          lastExploredAt: nowIso,
        };
      } else {
        list.unshift(
          normalizeExploredRepo({
            repoFullName: cleanRepo,
            orgName,
            programKey,
            programLabel,
            technologies,
            firstExploredAt: nowIso,
            lastExploredAt: nowIso,
          })
        );
      }
      const next = { ...loaded.data, exploredRepos: list.slice(0, 100) };
      const saved = writeState(next);
      return saved.ok ? { ok: true, exploredRepos: next.exploredRepos } : saved;
    },

    createGoal(input = {}) {
      const validated = validateLearningGoalInput(input);
      if (!validated.ok) return validated;
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const nowIso = new Date(nowFn()).toISOString();
      const baseId = `goal:${validated.normalized.skill.toLowerCase().replace(/[^a-z0-9]+/g, '-')}:${nowFn().toString(36)}`;
      let id = baseId;
      let seq = 2;
      while (loaded.data.goals.some((g) => g.id === id)) {
        id = `${baseId}-${seq++}`;
      }
      const goal = normalizeGoal({
        id,
        ...validated.normalized,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      const next = { ...loaded.data, goals: [goal, ...loaded.data.goals] };
      const saved = writeState(next);
      return saved.ok ? { ok: true, goal, goals: next.goals } : saved;
    },

    updateGoal(id, patch = {}) {
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const idx = loaded.data.goals.findIndex((g) => g.id === id);
      if (idx === -1) return { ok: false, error: 'Learning goal not found.' };
      const current = loaded.data.goals[idx];
      const validated = validateLearningGoalInput({ ...current, ...patch });
      if (!validated.ok) return validated;
      const updated = normalizeGoal({
        ...current,
        ...validated.normalized,
        id: current.id,
        createdAt: current.createdAt,
        updatedAt: new Date(nowFn()).toISOString(),
      });
      const goals = [...loaded.data.goals];
      goals[idx] = updated;
      const next = { ...loaded.data, goals };
      const saved = writeState(next);
      return saved.ok ? { ok: true, goal: updated, goals } : saved;
    },

    setGoalStatus(id, status, completionNotes) {
      if (!GOAL_STATUS_SET.has(status)) return { ok: false, error: `Unsupported goal status: ${status}.` };
      const patch = { status };
      if (completionNotes !== undefined) patch.completionNotes = completionNotes;
      return this.updateGoal(id, patch);
    },

    deleteGoal(id) {
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const target = loaded.data.goals.find((g) => g.id === id);
      if (!target) return { ok: false, error: 'Learning goal not found.' };
      saveBackup(loaded.data);
      const goals = loaded.data.goals.filter((g) => g.id !== id);
      const next = { ...loaded.data, goals };
      const saved = writeState(next);
      return saved.ok ? { ok: true, deleted: target, goals } : saved;
    },

    setSuggestionState(suggestionId, state) {
      const cleanId = cleanStr(suggestionId, 160);
      if (!cleanId) return { ok: false, error: 'Valid suggestion identifier required.' };
      const loaded = readState();
      if (!loaded.ok) return loaded;
      const nextMap = { ...loaded.data.suggestionStates };
      if (state === 'dismissed' || state === 'completed') {
        nextMap[cleanId] = { status: state, updatedAt: new Date(nowFn()).toISOString() };
      } else {
        delete nextMap[cleanId];
      }
      const next = { ...loaded.data, suggestionStates: nextMap };
      const saved = writeState(next);
      return saved.ok ? { ok: true, suggestionStates: nextMap } : saved;
    },

    hasBackup() {
      const s = resolveStorage();
      if (!s || typeof s.getItem !== 'function') return false;
      try {
        const res = parseEnvelope(s.getItem(backupKey));
        return Boolean(
          res.ok &&
          res.exists &&
          (res.data.exploredRepos.length > 0 || res.data.goals.length > 0 || Object.keys(res.data.suggestionStates).length > 0)
        );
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
        return { ok: false, error: 'Could not clear learning & growth data.' };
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
      if (!parsed.ok || !parsed.exists) return { ok: false, error: 'No learning backup available to restore.' };
      const saved = writeState(parsed.data, storageKey);
      return saved.ok ? { ok: true, ...parsed.data } : saved;
    },
  };
}

function addOrMergeSkillEntry(map, name, entry) {
  const key = String(name || '').trim().toLowerCase();
  if (!key) return;
  const existing = map.get(key);
  if (!existing) {
    map.set(key, { ...entry, name: entry.name });
    return;
  }
  const latestDate =
    entry.lastObservedDate && (!existing.lastObservedDate || entry.lastObservedDate > existing.lastObservedDate)
      ? entry.lastObservedDate
      : existing.lastObservedDate;
  const earliestDate =
    entry.activityDate && (!existing.activityDate || entry.activityDate < existing.activityDate)
      ? entry.activityDate
      : existing.activityDate;
  const sources = [...new Set([...(existing.sources || []), entry.evidenceSource].filter(Boolean))];
  const refs = [...new Set([...(existing.refs || []), entry.relatedRef].filter(Boolean))];
  map.set(key, {
    ...existing,
    // Keep highest evidence classification ONLY when backed by real evidence, never promoting Declared tier
    evidenceType:
      rankEvidence(entry.evidenceType) > rankEvidence(existing.evidenceType)
        ? entry.evidenceType
        : existing.evidenceType,
    evidenceCategory:
      entry.evidenceCategory === EVIDENCE_CATEGORIES.GITHUB_VERIFIED || existing.evidenceCategory === EVIDENCE_CATEGORIES.GITHUB_VERIFIED
        ? EVIDENCE_CATEGORIES.GITHUB_VERIFIED
        : existing.evidenceCategory,
    activityDate: earliestDate || existing.activityDate,
    lastObservedDate: latestDate || existing.lastObservedDate,
    sources,
    refs,
    reasoning:
      rankEvidence(entry.evidenceType) > rankEvidence(existing.evidenceType)
        ? entry.reasoning
        : existing.reasoning,
  });
}

function rankEvidence(evType) {
  if (evType === LEARNING_EVIDENCE_TYPES.GITHUB_VERIFIED) return 5;
  if (evType === LEARNING_EVIDENCE_TYPES.PR_SUBMITTED) return 4;
  if (evType === LEARNING_EVIDENCE_TYPES.PRACTICED) return 3;
  if (evType === LEARNING_EVIDENCE_TYPES.DECLARED) return 2;
  if (evType === LEARNING_EVIDENCE_TYPES.ENCOUNTERED) return 1;
  return 0;
}

/**
 * Builds deterministic Skills Overview (5 strictly separate categories) and Technology Exposure
 * strictly from Student Skill Profile, Pathway progress, Contribution records, and explored repos.
 */
export function buildLearningEvidenceModel({
  skillProfile = null,
  records = [],
  pathwayIssues = {},
  exploredRepos = [],
  repoAnalyses = [],
  goals = [],
} = {}) {
  const hasProfile = hasConfiguredSkillProfile(skillProfile);
  const safeRecords = Array.isArray(records) ? records : [];
  const safeExplored = Array.isArray(exploredRepos) ? exploredRepos : [];
  const safeAnalyses = Array.isArray(repoAnalyses) ? repoAnalyses : [];
  const safeGoals = Array.isArray(goals) ? goals : [];

  const declaredMap = new Map();
  const practicedMap = new Map();
  const developingMap = new Map();
  const exploreMap = new Map();
  const insufficientList = [];

  const exposureDeclared = [];
  const exposureRepos = [];
  const exposureIssues = [];
  const exposureContributions = [];

  // 1. Declared Skills (never auto-promoted)
  if (hasProfile) {
    for (const [catLabel, group] of [
      ['Language', skillProfile.languages],
      ['Framework/Tool', skillProfile.frameworks],
      ['Contribution area', skillProfile.interests],
    ]) {
      for (const name of group?.known || []) {
        declaredMap.set(name.toLowerCase(), {
          name,
          tier: 'Known (Declared)',
          evidenceType: LEARNING_EVIDENCE_TYPES.DECLARED,
          evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
          evidenceSource: `Student Skill Profile (${catLabel})`,
          sources: [`Student Skill Profile (${catLabel})`],
          relatedRef: 'Skill Profile',
          refs: ['Skill Profile'],
          activityDate: skillProfile.updatedAt ? skillProfile.updatedAt.slice(0, 10) : '',
          lastObservedDate: skillProfile.updatedAt ? skillProfile.updatedAt.slice(0, 10) : '',
          reasoning: 'Selected as Known in Student Skill Profile. Declaration alone does not prove practical proficiency.',
        });
        exposureDeclared.push({
          name,
          category: catLabel,
          tier: 'Known',
          evidenceType: LEARNING_EVIDENCE_TYPES.DECLARED,
          evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
          source: 'Student Skill Profile',
        });
      }
      for (const name of group?.familiar || []) {
        declaredMap.set(name.toLowerCase(), {
          name,
          tier: 'Basic familiarity (Declared)',
          evidenceType: LEARNING_EVIDENCE_TYPES.DECLARED,
          evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
          evidenceSource: `Student Skill Profile (${catLabel})`,
          sources: [`Student Skill Profile (${catLabel})`],
          relatedRef: 'Skill Profile',
          refs: ['Skill Profile'],
          activityDate: skillProfile.updatedAt ? skillProfile.updatedAt.slice(0, 10) : '',
          lastObservedDate: skillProfile.updatedAt ? skillProfile.updatedAt.slice(0, 10) : '',
          reasoning: 'Selected as Basic familiarity in Student Skill Profile. Never automatically promoted to Known.',
        });
        exposureDeclared.push({
          name,
          category: catLabel,
          tier: 'Basic familiarity',
          evidenceType: LEARNING_EVIDENCE_TYPES.DECLARED,
          evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
          source: 'Student Skill Profile',
        });
      }
      for (const name of group?.learning || []) {
        addOrMergeSkillEntry(developingMap, name, {
          name,
          evidenceType: LEARNING_EVIDENCE_TYPES.DECLARED,
          evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
          evidenceSource: `Skill Profile learning goal (${catLabel})`,
          sources: [`Skill Profile learning goal (${catLabel})`],
          relatedRef: 'Skill Profile',
          refs: ['Skill Profile'],
          activityDate: skillProfile.updatedAt ? skillProfile.updatedAt.slice(0, 10) : '',
          lastObservedDate: skillProfile.updatedAt ? skillProfile.updatedAt.slice(0, 10) : '',
          reasoning: 'Student marked this skill as Want to Learn; tracked as developing rather than practiced.',
        });
        exposureDeclared.push({
          name,
          category: catLabel,
          tier: 'Want to learn',
          evidenceType: LEARNING_EVIDENCE_TYPES.DECLARED,
          evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
          source: 'Student Skill Profile',
        });
      }
    }
  }

  // 2. Encountered technologies from explored repos & cached analyses (NEVER establishes practiced!)
  for (const repo of safeExplored) {
    for (const tech of repo.technologies || []) {
      exposureRepos.push({
        name: tech,
        repoFullName: repo.repoFullName,
        programLabel: repo.programLabel || '',
        source: `Explored repository (${repo.repoFullName})`,
        evidenceType: LEARNING_EVIDENCE_TYPES.ENCOUNTERED,
        evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
        observedDate: repo.lastExploredAt ? repo.lastExploredAt.slice(0, 10) : '',
        note: 'Encountered in repository metadata — presence does not prove personal usage.',
      });
      if (!practicedMap.has(tech.toLowerCase())) {
        addOrMergeSkillEntry(exploreMap, tech, {
          name: tech,
          evidenceType: LEARNING_EVIDENCE_TYPES.ENCOUNTERED,
          evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
          evidenceSource: `Repository metadata (${repo.repoFullName})`,
          sources: [`Repository metadata (${repo.repoFullName})`],
          relatedRef: repo.repoFullName,
          refs: [repo.repoFullName],
          activityDate: repo.firstExploredAt ? repo.firstExploredAt.slice(0, 10) : '',
          lastObservedDate: repo.lastExploredAt ? repo.lastExploredAt.slice(0, 10) : '',
          reasoning: 'Technology appeared in explored repository metadata; repo presence alone never proves practiced usage.',
        });
      }
    }
  }

  for (const analysis of safeAnalyses) {
    const repoName = analysis?.metadata?.full_name || (analysis?.owner && analysis?.repo ? `${analysis.owner}/${analysis.repo}` : '');
    if (!repoName) continue;
    const langs = analysis?.languages && typeof analysis.languages === 'object' ? Object.keys(analysis.languages) : [];
    const manifestType =
      analysis?.depData?.manifestType && analysis.depData.manifestType !== 'none' && !String(analysis.depData.manifestType).startsWith('malformed')
        ? [String(analysis.depData.manifestType)]
        : [];
    for (const tech of cleanTags([...langs, ...manifestType], 12)) {
      if (!exposureRepos.some((e) => e.repoFullName.toLowerCase() === repoName.toLowerCase() && e.name.toLowerCase() === tech.toLowerCase())) {
        exposureRepos.push({
          name: tech,
          repoFullName: repoName,
          programLabel: '',
          source: 'Inspected repository analysis',
          evidenceType: LEARNING_EVIDENCE_TYPES.ENCOUNTERED,
          evidenceCategory: EVIDENCE_CATEGORIES.GITHUB_VERIFIED,
          observedDate: analysis?.fetchedAt ? new Date(analysis.fetchedAt).toISOString().slice(0, 10) : '',
          note: 'Repository language/manifest metadata does not prove that the student wrote or used this technology.',
        });
      }
      if (!practicedMap.has(tech.toLowerCase())) {
        addOrMergeSkillEntry(exploreMap, tech, {
          name: tech,
          evidenceType: LEARNING_EVIDENCE_TYPES.ENCOUNTERED,
          evidenceCategory: EVIDENCE_CATEGORIES.GITHUB_VERIFIED,
          evidenceSource: `Inspected repository (${repoName})`,
          sources: [`Inspected repository (${repoName})`],
          relatedRef: repoName,
          refs: [repoName],
          activityDate: analysis?.fetchedAt ? new Date(analysis.fetchedAt).toISOString().slice(0, 10) : '',
          lastObservedDate: analysis?.fetchedAt ? new Date(analysis.fetchedAt).toISOString().slice(0, 10) : '',
          reasoning: 'Observed in inspected repository languages/manifests; never counted as practiced skill without contribution activity.',
        });
      }
    }
  }

  // 3. Contribution records & Guided Contribution Pathway evidence
  for (const rec of safeRecords) {
    const recRef = `${rec.repoFullName}${rec.issueNumber ? `#${rec.issueNumber}` : ''}`;
    const skillTags = cleanTags([...(rec.skillsUsed || []), ...(rec.technologies || [])], 20);
    const ver = rec.verification || {};
    const isGithubVerifiedPr = ver.evidenceCategory === EVIDENCE_CATEGORIES.GITHUB_VERIFIED;
    const isSubmittedPr = Boolean(rec.prUrl || rec.prNumber || PR_RECORD_STATUSES.has(rec.userStatus));
    const isPracticedStatus = PRACTICED_RECORD_STATUSES.has(rec.userStatus) || isGithubVerifiedPr;
    const pKey = String(rec.pathwayIssueId || '').toLowerCase();
    const pProg = pKey ? pathwayIssues[pKey] : null;
    const pathwayStarted = Boolean(pProg?.completedSteps?.length > 0);
    const obsDate = (ver.mergedAt || ver.checkedAt || rec.completionDate || rec.submissionDate || rec.startDate || rec.updatedAt || rec.createdAt || '').slice(0, 10);

    if (skillTags.length === 0) {
      // Saved/Exploring or untagged contribution -> explicitly Unavailable (never invent skills from repo language!)
      insufficientList.push({
        name: `${recRef} (skills untagged)`,
        evidenceType: LEARNING_EVIDENCE_TYPES.UNAVAILABLE,
        evidenceCategory: isGithubVerifiedPr ? EVIDENCE_CATEGORIES.GITHUB_VERIFIED : EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE,
        evidenceSource: isGithubVerifiedPr ? `GitHub PR #${ver.prNumber} (skills not listed)` : 'Contribution record (no skills/tech listed)',
        relatedRef: recRef,
        activityDate: obsDate,
        lastObservedDate: obsDate,
        reasoning: isGithubVerifiedPr
          ? 'PR verified on GitHub, but no specific skills or technologies were recorded. Repository language alone does not establish practiced skills.'
          : 'No skills or technologies were tagged on this record; evidence is insufficient.',
      });
      continue;
    }

    if (ver.classification === PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE) {
      insufficientList.push({
        name: `${recRef} (PR verification unavailable)`,
        evidenceType: LEARNING_EVIDENCE_TYPES.UNAVAILABLE,
        evidenceCategory: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE,
        evidenceSource: 'GitHub PR verification unavailable',
        relatedRef: recRef,
        activityDate: obsDate,
        lastObservedDate: obsDate,
        reasoning: 'GitHub PR verification could not be confirmed; user-recorded entries remain preserved separately.',
      });
    }

    for (const tech of skillTags) {
      if (rec.userStatus === 'Saved' || rec.userStatus === 'Exploring') {
        exposureIssues.push({
          name: tech,
          issueRef: recRef,
          source: `Saved/exploring issue (${recRef})`,
          evidenceType: LEARNING_EVIDENCE_TYPES.ENCOUNTERED,
          evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
          observedDate: obsDate,
        });
        if (pathwayStarted) {
          addOrMergeSkillEntry(developingMap, tech, {
            name: tech,
            evidenceType: LEARNING_EVIDENCE_TYPES.ENCOUNTERED,
            evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
            evidenceSource: `Pathway preparation (${recRef})`,
            sources: [`Pathway preparation (${recRef})`],
            relatedRef: recRef,
            refs: [recRef],
            activityDate: obsDate,
            lastObservedDate: obsDate,
            reasoning: 'Preparation pathway started; preparation steps show learning effort, not coding proficiency.',
          });
        } else {
          addOrMergeSkillEntry(exploreMap, tech, {
            name: tech,
            evidenceType: LEARNING_EVIDENCE_TYPES.ENCOUNTERED,
            evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
            evidenceSource: `Saved/exploring issue (${recRef})`,
            sources: [`Saved/exploring issue (${recRef})`],
            relatedRef: recRef,
            refs: [recRef],
            activityDate: obsDate,
            lastObservedDate: obsDate,
            reasoning: 'Issue saved or explored; opening or saving an issue does not prove a skill was practiced.',
          });
        }
      } else if (rec.userStatus === 'Preparing') {
        exposureIssues.push({
          name: tech,
          issueRef: recRef,
          source: `Preparing issue (${recRef})`,
          evidenceType: LEARNING_EVIDENCE_TYPES.ENCOUNTERED,
          evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
          observedDate: obsDate,
        });
        addOrMergeSkillEntry(developingMap, tech, {
          name: tech,
          evidenceType: LEARNING_EVIDENCE_TYPES.ENCOUNTERED,
          evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
          evidenceSource: `Preparing contribution (${recRef})`,
          sources: [`Preparing contribution (${recRef})`],
          relatedRef: recRef,
          refs: [recRef],
          activityDate: obsDate,
          lastObservedDate: obsDate,
          reasoning: 'Student is preparing to contribute; starting preparation does not prove completed implementation.',
        });
      } else if (isPracticedStatus) {
        const evidenceType = isGithubVerifiedPr
          ? LEARNING_EVIDENCE_TYPES.GITHUB_VERIFIED
          : isSubmittedPr
            ? LEARNING_EVIDENCE_TYPES.PR_SUBMITTED
            : LEARNING_EVIDENCE_TYPES.PRACTICED;
        const reasoning = isGithubVerifiedPr
          ? ver.classification === PR_VERIFICATION_STATUS.VERIFIED_MERGED
            ? `Associated PR #${ver.prNumber} verified merged on GitHub. Note: GitHub verifies the PR itself, not every skill label or mastery level.`
            : `Associated PR #${ver.prNumber} verified (${ver.classification}) on GitHub. Note: technology tag remains user-listed.`
          : isSubmittedPr
            ? `User-recorded submitted PR (${rec.userStatus}) listing ${tech}; PR is not yet GitHub-verified.`
            : `User-recorded implementation activity (${rec.userStatus}) in ${recRef}. Starting work does not prove completed merge or mastery.`;

        exposureContributions.push({
          name: tech,
          recordRef: recRef,
          prNumber: rec.prNumber || null,
          source: isGithubVerifiedPr ? `GitHub Verified PR #${ver.prNumber} (tech user-listed)` : `Contribution record (${rec.userStatus})`,
          evidenceType,
          evidenceCategory: isGithubVerifiedPr ? EVIDENCE_CATEGORIES.GITHUB_VERIFIED : EVIDENCE_CATEGORIES.USER_RECORDED,
          observedDate: obsDate,
        });

        addOrMergeSkillEntry(practicedMap, tech, {
          name: tech,
          evidenceType,
          evidenceCategory: isGithubVerifiedPr ? EVIDENCE_CATEGORIES.GITHUB_VERIFIED : EVIDENCE_CATEGORIES.USER_RECORDED,
          evidenceSource: isGithubVerifiedPr ? `GitHub Verified PR #${ver.prNumber} (${recRef})` : `User Recorded (${recRef} · ${rec.userStatus})`,
          sources: [isGithubVerifiedPr ? `GitHub Verified PR #${ver.prNumber} (${recRef})` : `User Recorded (${recRef})`],
          relatedRef: recRef,
          refs: [recRef],
          activityDate: (rec.startDate || rec.submissionDate || rec.createdAt || '').slice(0, 10),
          lastObservedDate: obsDate,
          reasoning,
        });
      }
    }
  }

  // 4. Developing goals (user intention — separate from demonstrated skill!)
  for (const goal of safeGoals) {
    if (goal.status === 'In Progress' || goal.status === 'Planned') {
      if (!practicedMap.has(goal.skill.toLowerCase())) {
        addOrMergeSkillEntry(developingMap, goal.skill, {
          name: goal.skill,
          evidenceType: LEARNING_EVIDENCE_TYPES.DECLARED,
          evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
          evidenceSource: `Learning goal (${goal.status})`,
          sources: [`Learning goal (${goal.status})`],
          relatedRef: goal.relatedRef || 'Personal Goal',
          refs: [goal.relatedRef || 'Personal Goal'],
          activityDate: goal.createdAt ? goal.createdAt.slice(0, 10) : '',
          lastObservedDate: goal.updatedAt ? goal.updatedAt.slice(0, 10) : '',
          reasoning: 'Personal learning goal tracks intention only, never proof of practical proficiency.',
        });
      }
    }
  }

  if (!hasProfile && safeRecords.length === 0 && safeExplored.length === 0 && safeAnalyses.length === 0) {
    insufficientList.push({
      name: 'No profile or activity yet',
      evidenceType: LEARNING_EVIDENCE_TYPES.UNAVAILABLE,
      evidenceCategory: EVIDENCE_CATEGORIES.VERIFICATION_UNAVAILABLE,
      evidenceSource: 'No Student Skill Profile or tracked activity',
      relatedRef: '',
      activityDate: '',
      lastObservedDate: '',
      reasoning: 'Create a Student Skill Profile, explore repositories, or track a contribution to generate learning evidence.',
    });
  }

  return {
    skillsOverview: {
      declaredSkills: [...declaredMap.values()],
      practicedSkills: [...practicedMap.values()],
      developingSkills: [...developingMap.values()].filter((s) => !practicedMap.has(s.name.toLowerCase())),
      skillsToExplore: [...exploreMap.values()].filter(
        (s) => !practicedMap.has(s.name.toLowerCase()) && !developingMap.has(s.name.toLowerCase())
      ),
      insufficientEvidence: insufficientList,
    },
    technologyExposure: {
      declaredInProfile: exposureDeclared,
      observedInRepos: exposureRepos,
      observedInIssues: exposureIssues,
      recordedInContributions: exposureContributions,
    },
  };
}

/**
 * Builds chronological deduplicated Learning Milestones using genuine recorded timestamps only.
 */
export function buildLearningMilestones({
  exploredRepos = [],
  records = [],
  activity = [],
  pathwayIssues = {},
} = {}) {
  const milestones = [];
  const pushUnique = (key, m) => {
    if (!m.timestamp || milestones.some((x) => x.key === key)) return;
    milestones.push({ key, ...m });
  };

  // 1. First repository explored
  const validExplored = (Array.isArray(exploredRepos) ? exploredRepos : [])
    .filter((r) => r.firstExploredAt)
    .sort((a, b) => a.firstExploredAt.localeCompare(b.firstExploredAt));
  if (validExplored[0]) {
    pushUnique('first-repo-explored', {
      type: 'First repository explored',
      summary: `Explored ${validExplored[0].repoFullName}${validExplored[0].programLabel ? ` (${validExplored[0].programLabel})` : ''}.`,
      evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
      timestamp: validExplored[0].firstExploredAt,
      dateLabel: 'Logged in browser',
      repoFullName: validExplored[0].repoFullName,
    });
  }

  const safeActivity = [...(Array.isArray(activity) ? activity : [])]
    .filter((e) => e.timestamp)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  // 2. First issue saved
  const firstSaved = safeActivity.find((e) => e.type === 'Issue saved');
  if (firstSaved) {
    pushUnique('first-issue-saved', {
      type: 'First issue saved',
      summary: firstSaved.summary,
      evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
      timestamp: firstSaved.timestamp,
      dateLabel: firstSaved.dateLabel || 'Logged in browser',
      repoFullName: firstSaved.repoFullName || '',
    });
  }

  // 3. First contribution pathway completed
  const firstPathwayDone = safeActivity.find((e) => e.type === 'Preparation completed');
  if (firstPathwayDone) {
    pushUnique('first-pathway-completed', {
      type: 'First contribution pathway completed',
      summary: firstPathwayDone.summary,
      evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
      timestamp: firstPathwayDone.timestamp,
      dateLabel: firstPathwayDone.dateLabel || 'Logged in browser',
      repoFullName: firstPathwayDone.repoFullName || '',
    });
  } else {
    const doneEntry = Object.entries(pathwayIssues || {}).find(([, p]) => p?.completedSteps?.length >= 10 && p?.updatedAt);
    if (doneEntry) {
      pushUnique('first-pathway-completed', {
        type: 'First contribution pathway completed',
        summary: `Completed all 10 preparation pathway stages for ${doneEntry[0]}.`,
        evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
        timestamp: doneEntry[1].updatedAt,
        dateLabel: 'Logged in browser',
        repoFullName: doneEntry[0].split('#')[0] || '',
      });
    }
  }

  // 4. First contribution started
  const firstStarted = safeActivity.find((e) => e.type === 'Work started');
  if (firstStarted) {
    pushUnique('first-contrib-started', {
      type: 'First contribution started',
      summary: firstStarted.summary,
      evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED,
      timestamp: firstStarted.timestamp,
      dateLabel: firstStarted.dateLabel || 'Logged in browser',
      repoFullName: firstStarted.repoFullName || '',
    });
  }

  // 5. First PR submitted
  const firstPr = safeActivity.find((e) => e.type === 'Pull request submitted');
  if (firstPr) {
    pushUnique('first-pr-submitted', {
      type: 'First PR submitted',
      summary: firstPr.summary,
      evidenceCategory: firstPr.evidenceCategory || EVIDENCE_CATEGORIES.USER_RECORDED,
      timestamp: firstPr.timestamp,
      dateLabel: firstPr.dateLabel || 'Logged in browser',
      repoFullName: firstPr.repoFullName || '',
    });
  }

  // 6. First verified merged PR (strictly GitHub Verified)
  const verifiedMergedRecords = (Array.isArray(records) ? records : [])
    .filter((r) => r.verification?.classification === PR_VERIFICATION_STATUS.VERIFIED_MERGED)
    .sort((a, b) =>
      String(a.verification.mergedAt || a.verification.checkedAt || '').localeCompare(
        String(b.verification.mergedAt || b.verification.checkedAt || '')
      )
    );
  if (verifiedMergedRecords[0]) {
    const ver = verifiedMergedRecords[0].verification;
    const ts = ver.mergedAt || ver.checkedAt;
    if (ts) {
      pushUnique('first-verified-merged-pr', {
        type: 'First verified merged PR',
        summary: ver.mergedAt
          ? `GitHub Verified: PR #${ver.prNumber} merged in ${ver.repoFullName}.`
          : `GitHub Verified: PR #${ver.prNumber} merged in ${ver.repoFullName} (merge timestamp unavailable).`,
        evidenceCategory: EVIDENCE_CATEGORIES.GITHUB_VERIFIED,
        timestamp: ts,
        dateLabel: ver.mergedAt ? 'GitHub verified timestamp' : 'Verified check timestamp (merge date unavailable)',
        repoFullName: ver.repoFullName,
      });
    }
  }

  // 7. First time each technology was practiced (genuine user-recorded/verified contribution activity)
  const seenTech = new Set();
  const seenOrgs = new Set();
  const chronologicalRecs = [...(Array.isArray(records) ? records : [])]
    .sort((a, b) =>
      String(a.startDate || a.submissionDate || a.createdAt || '').localeCompare(
        String(b.startDate || b.submissionDate || b.createdAt || '')
      )
    );
  for (const rec of chronologicalRecs) {
    const ts = rec.startDate || rec.submissionDate || rec.createdAt || '';
    const dateLabel = rec.startDate || rec.submissionDate ? 'User-entered date' : 'Logged in browser';
    const isGithubVerified = rec.verification?.evidenceCategory === EVIDENCE_CATEGORIES.GITHUB_VERIFIED;
    const isPracticed = PRACTICED_RECORD_STATUSES.has(rec.userStatus) || isGithubVerified;
    if (isPracticed && ts) {
      for (const tech of cleanTags([...(rec.skillsUsed || []), ...(rec.technologies || [])], 10)) {
        const tKey = tech.toLowerCase();
        if (!seenTech.has(tKey)) {
          seenTech.add(tKey);
          pushUnique(`first-tech:${tKey}`, {
            type: 'First time a new technology was practiced',
            summary: `First recorded practice of ${tech} in ${rec.repoFullName}${rec.issueNumber ? `#${rec.issueNumber}` : ''}.`,
            evidenceCategory: isGithubVerified ? EVIDENCE_CATEGORIES.GITHUB_VERIFIED : EVIDENCE_CATEGORIES.USER_RECORDED,
            timestamp: ts,
            dateLabel,
            repoFullName: rec.repoFullName,
          });
        }
      }
      const orgKey = `${(rec.orgName || rec.owner).toLowerCase()}::${(rec.programKey || 'general').toLowerCase()}`;
      if (!seenOrgs.has(orgKey)) {
        seenOrgs.add(orgKey);
        pushUnique(`first-org:${orgKey}`, {
          type: 'First contribution to a new organization',
          summary: `Started contribution activity with ${rec.orgName || rec.owner}${rec.programLabel ? ` (${rec.programLabel})` : ''}.`,
          evidenceCategory: isGithubVerified ? EVIDENCE_CATEGORIES.GITHUB_VERIFIED : EVIDENCE_CATEGORIES.USER_RECORDED,
          timestamp: ts,
          dateLabel,
          repoFullName: rec.repoFullName,
        });
      }
    }
  }

  return milestones.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

/**
 * Deterministic Learning Gap Analysis (never calls gaps weaknesses or assumes unrecorded work never happened).
 */
export function analyzeLearningGaps({
  skillProfile = null,
  evidenceModel = null,
  records = [],
  suggestionStates = {},
} = {}) {
  const hasProfile = hasConfiguredSkillProfile(skillProfile);
  if (!hasProfile) {
    return [
      {
        id: 'gap:profile-unset',
        skill: 'Student Skill Profile',
        classification: LEARNING_GAP_STATUS.INSUFFICIENT,
        reasoning: 'Create a Student Skill Profile to identify practice opportunities and unpracticed skills.',
        evidenceNote: 'No declared skills or learning goals are recorded yet.',
        userState: suggestionStates['gap:profile-unset']?.status || 'active',
      },
    ];
  }

  const model = evidenceModel || buildLearningEvidenceModel({ skillProfile, records });
  const practicedSet = new Set(model.skillsOverview.practicedSkills.map((s) => s.name.toLowerCase()));
  const encounteredSet = new Set([
    ...model.technologyExposure.observedInRepos.map((e) => e.name.toLowerCase()),
    ...model.technologyExposure.observedInIssues.map((e) => e.name.toLowerCase()),
  ]);

  const gaps = [];
  const addGap = (id, skill, classification, reasoning, evidenceNote) => {
    if (gaps.some((g) => g.id === id)) return;
    gaps.push({
      id,
      skill,
      classification,
      reasoning,
      evidenceNote: `${evidenceNote} Unrecorded activity may exist outside Repology.`,
      userState: suggestionStates[id]?.status || 'active',
    });
  };

  // 1. Learning preferences declared in profile
  for (const group of [skillProfile.languages, skillProfile.frameworks, skillProfile.interests]) {
    for (const skill of group?.learning || []) {
      const k = skill.toLowerCase();
      if (practicedSet.has(k)) continue;
      if (encounteredSet.has(k)) {
        addGap(
          `gap:encountered-learning:${k}`,
          skill,
          LEARNING_GAP_STATUS.ENCOUNTERED_NOT_PRACTICED,
          `You want to learn ${skill} and have encountered repositories/issues mentioning it, without recorded practice yet.`,
          'Observed in explored repository or issue metadata.'
        );
      } else {
        addGap(
          `gap:unexplored-learning:${k}`,
          skill,
          LEARNING_GAP_STATUS.NOT_EXPLORED,
          `You marked ${skill} as Want to Learn, and no matching repositories or contributions have been tracked yet.`,
          'Declared in Student Skill Profile learning list.'
        );
      }
    }
  }

  // 2. Declared Known languages/frameworks without recorded Git workflow or contribution practice
  const hasAnyPrOrContribution = (Array.isArray(records) ? records : []).some(
    (r) => r.prUrl || r.prNumber || PRACTICED_RECORD_STATUSES.has(r.userStatus)
  );
  if (
    (skillProfile.languages?.known?.length || 0) > 0 &&
    !practicedSet.has('git') &&
    !hasAnyPrOrContribution
  ) {
    addGap(
      'gap:git-workflow',
      'Git',
      LEARNING_GAP_STATUS.PRACTICE_RECOMMENDED,
      `You declared ${skillProfile.languages.known[0]} as Known, but have not yet recorded a Git workflow contribution or pull request.`,
      'No PR or Git implementation record tracked in Repology.'
    );
  }

  // 3. Encountered tech (e.g. React) without recorded practice
  for (const entry of model.skillsOverview.skillsToExplore) {
    const k = entry.name.toLowerCase();
    if (!practicedSet.has(k) && (skillProfile.frameworks?.familiar?.some((f) => f.toLowerCase() === k) || skillProfile.languages?.familiar?.some((l) => l.toLowerCase() === k) || skillProfile.languages?.known?.some((l) => l.toLowerCase() === k))) {
      addGap(
        `gap:encountered-known:${k}`,
        entry.name,
        LEARNING_GAP_STATUS.ENCOUNTERED_NOT_PRACTICED,
        `You have explored ${entry.name} repositories/issues, with no recorded ${entry.name} contribution activity yet.`,
        `Encountered via ${entry.evidenceSource}.`
      );
    }
  }

  // 4. Documentation contributor exploring testing
  const hasDocContribution = (Array.isArray(records) ? records : []).some(
    (r) => PRACTICED_RECORD_STATUSES.has(r.userStatus) && /doc/i.test([...(r.skillsUsed || []), ...(r.technologies || []), r.issueTitle || ''].join(' '))
  );
  const wantsTesting =
    skillProfile.interests?.learning?.includes('Testing') ||
    skillProfile.interests?.known?.includes('Testing');
  if (hasDocContribution && wantsTesting && !practicedSet.has('testing')) {
    addGap(
      'gap:docs-to-testing',
      'Testing',
      LEARNING_GAP_STATUS.PRACTICE_RECOMMENDED,
      'You have recorded documentation contribution activity and expressed interest in Testing without a tracked testing contribution yet.',
      'Derived from contribution records and Student Skill Profile.'
    );
  }

  if (gaps.length === 0) {
    addGap(
      'gap:insufficient-history',
      'Additional activity data',
      LEARNING_GAP_STATUS.INSUFFICIENT,
      'No clear practice gaps detected from current profile and tracked browser records.',
      'Explore additional issues or record contributions to surface new opportunities.'
    );
  }

  return gaps;
}

/**
 * Deterministic Next Learning Opportunities reusing Phase 1 Skill Match & Phase 2/3 data.
 * Strictly excludes non-actionable, archived, stale, duplicate, Hard-for-Beginner, and historical program items.
 */
export function buildLearningRecommendations({
  skillProfile = null,
  learningGaps = [],
  records = [],
  evaluatedIssues = [],
  orgEntries = [],
  skillMatchByIssueId = new Map(),
  skillMatchByOrgId = new Map(),
  suggestionStates = {},
} = {}) {
  const recs = [];
  const pushRec = (rec) => {
    if (recs.some((r) => r.id === rec.id)) return;
    recs.push({
      ...rec,
      userState: suggestionStates[rec.id]?.status || 'active',
    });
  };

  // 1. Continue an existing active contribution
  const activeRecord = (Array.isArray(records) ? records : []).find(
    (r) => r.userStatus === 'Preparing' || r.userStatus === 'In Progress' || r.userStatus === 'Changes Requested'
  );
  if (activeRecord) {
    pushRec({
      id: `rec:continue:${activeRecord.id}`,
      title: `Continue your contribution to ${activeRecord.repoFullName}`,
      why: `Your record "${activeRecord.issueTitle}" is currently ${activeRecord.userStatus}.`,
      supportingEvidence: `Contribution record (${activeRecord.repoFullName}${activeRecord.issueNumber ? `#${activeRecord.issueNumber}` : ''}) · ${activeRecord.evidenceCategory}.`,
      skillDeveloped: (activeRecord.skillsUsed || [])[0] || 'End-to-end contribution workflow',
      nextAction: activeRecord.pathwayIssueId
        ? 'Resume its Guided Contribution Pathway or update status in My Contributions.'
        : 'Open My Contributions to record progress or link a pull request.',
      targetTab: 'contributions',
      targetIssueId: activeRecord.pathwayIssueId || '',
    });
  }

  // 2. Gap-driven actionable workflow suggestions
  for (const gap of learningGaps) {
    if (gap.classification === LEARNING_GAP_STATUS.INSUFFICIENT) continue;
    if (gap.id === 'gap:git-workflow') {
      pushRec({
        id: 'rec:git-basics',
        title: 'Practice Git basics & PR workflow',
        why: gap.reasoning,
        supportingEvidence: gap.evidenceNote,
        skillDeveloped: 'Git',
        nextAction: 'Save a beginner-friendly issue, open its Guided Contribution Pathway, and review CONTRIBUTING.md before making a fork and PR.',
        targetTab: 'issues',
      });
    } else if (gap.id === 'gap:docs-to-testing') {
      pushRec({
        id: 'rec:practice-testing',
        title: 'Practice testing on a beginner issue',
        why: gap.reasoning,
        supportingEvidence: gap.evidenceNote,
        skillDeveloped: 'Testing',
        nextAction: 'Filter Beginner Issues for testing-related tasks or review a repository test folder.',
        targetTab: 'issues',
      });
    }
  }

  // 3. Eligible current-season beginner-friendly issues (strictly respecting Phase 1–3 exclusions!)
  const isBeginner = skillProfile?.experienceLevel === 'beginner';
  const eligibleIssues = (Array.isArray(evaluatedIssues) ? evaluatedIssues : []).filter((ev) => {
    if (!ev || !ev.isActionable) return false;
    if (ev.repoArchiveStatus === 'archived') return false;
    if (ev.freshness?.status === ISSUE_FRESHNESS.STALE) return false;
    if (
      ev.duplicateInfo?.status === ISSUE_DUPLICATE_STATUS.VERIFIED_DUPLICATE ||
      ev.duplicateInfo?.status === ISSUE_DUPLICATE_STATUS.LIKELY_DUPLICATE
    ) {
      return false;
    }
    if (isBeginner && ev.difficulty === 'Hard') return false;
    const match = skillMatchByIssueId.get?.(ev.id);
    if (match?.classification === SKILL_MATCH_STATUS.NOT_RECOMMENDED) return false;
    return true;
  });

  for (const ev of eligibleIssues.slice(0, 3)) {
    const match = skillMatchByIssueId.get?.(ev.id) || null;
    const isDoc = /doc|readme|typo/i.test(`${ev.title} ${(ev.labels || []).join(' ')}`);
    const isLearning = match?.classification === SKILL_MATCH_STATUS.LEARNING;
    pushRec({
      id: `rec:issue:${ev.id}`,
      title: isDoc
        ? `Complete a documentation contribution (${ev.repoFullName}#${ev.number})`
        : isLearning
          ? `Explore learning issue (${ev.repoFullName}#${ev.number})`
          : `Explore beginner-friendly issue (${ev.repoFullName}#${ev.number})`,
      why: match
        ? `Reuses Phase 1 Skill Match (${match.classification}): ${match.why}`
        : `Actionable ${ev.difficulty} issue in ${ev.repoFullName} (${ev.confidence} confidence).`,
      supportingEvidence: `Open & unassigned · Freshness: ${ev.freshness?.statusLabel || 'Verified'} · Difficulty: ${ev.difficulty}.`,
      skillDeveloped: (match?.learnableSkills || [])[0] || (match?.matchedSkills || [])[0] || (isDoc ? 'Documentation' : 'Open-source collaboration'),
      nextAction: 'Open Prepare to Contribute to inspect setup docs and prerequisites before editing code.',
      targetTab: 'issues',
      targetIssueId: ev.id,
    });
  }

  // 4. Strictly CURRENT (never historical, archived, or Hard-for-Beginner!) organization recommendations
  const currentOrgs = (Array.isArray(orgEntries) ? orgEntries : []).filter((entry) => {
    if (!entry || entry.seasonStatus !== SEASON_STATUS.CURRENT || entry.isCurrentRecommendation !== true) return false;
    const repos = entry.assessment?.inspectedRepoScope?.contributingRepos || [];
    if (repos.length > 0 && repos.every((r) => r.archiveStatus === 'archived')) return false;
    if (isBeginner && entry.assessment?.difficulty === 'Hard') return false;
    return true;
  });
  for (const entry of currentOrgs) {
    const match = skillMatchByOrgId.get?.(entry.id) || null;
    if (match && (match.classification === SKILL_MATCH_STATUS.LEARNING || match.classification === SKILL_MATCH_STATUS.STRONG)) {
      pushRec({
        id: `rec:org:${entry.id}`,
        title: `Read repository contribution guidelines for ${entry.name}`,
        why: `Current ${entry.programLabel} organization matching your profile (${match.classification}).`,
        supportingEvidence: `${entry.seasonBadgeLabel || 'CURRENT'} · ${match.why}`,
        skillDeveloped: (match.learnableSkills || [])[0] || (entry.languages || [])[0] || 'Repository onboarding',
        nextAction: 'Open the Organization Profile and inspect README & CONTRIBUTING docs.',
        targetTab: 'orgs',
        targetOrgId: entry.id,
      });
      if (recs.length >= 8) break;
    }
  }

  // 5. General learning preference fallback when no matching issue/org is loaded yet
  if (recs.length === 0 && hasConfiguredSkillProfile(skillProfile)) {
    const firstLearn =
      skillProfile.frameworks?.learning?.[0] ||
      skillProfile.languages?.learning?.[0] ||
      skillProfile.interests?.learning?.[0] ||
      '';
    if (firstLearn) {
      pushRec({
        id: `rec:explore-goal:${firstLearn.toLowerCase()}`,
        title: `Explore a repository using ${firstLearn}`,
        why: `You listed ${firstLearn} under skills you want to learn.`,
        supportingEvidence: 'Declared in Student Skill Profile (no eligible cached issues loaded yet).',
        skillDeveloped: firstLearn,
        nextAction: 'Filter Organizations & Repos by language/topic or fetch Beginner Issues for a chosen repo.',
        targetTab: 'orgs',
      });
    } else {
      pushRec({
        id: 'rec:explore-beginner-issues',
        title: 'Explore a beginner-friendly issue',
        why: 'No active contributions or eligible cached issues are loaded yet.',
        supportingEvidence: 'Student Skill Profile is configured; search Beginner Issues explicitly when ready.',
        skillDeveloped: 'Open-source contribution workflow',
        nextAction: 'Open the Beginner Issues tab and scan one repository you are interested in.',
        targetTab: 'issues',
      });
    }
  }

  return recs;
}
