/**
 * Student Skill Profile & Deterministic Matching Engine for Beginner-First Discovery.
 * - Strictly client-side, deterministic, and explainable (zero AI, zero percentage scores).
 * - Never fabricates missing requirements or overrides non-actionable issue states.
 * - Never infers full task compatibility from repository language alone.
 */

import {
  ASSESSMENT_CONFIDENCE,
  BEGINNER_SUITABILITY,
  ISSUE_FRESHNESS,
  ORG_DIFFICULTY_LEVELS,
} from './beginner-discovery.js';
import { evaluateOrgDocumentation } from './org-intelligence.js';

export const SKILL_PROFILE_STORAGE_KEY = 'repology_student_skill_profile_v1';
export const SKILL_PROFILE_BACKUP_KEY = 'repology_student_skill_profile_backup_v1';
export const SKILL_PROFILE_SCHEMA_VERSION = 1;

export const PROGRAMMING_LANGUAGES = Object.freeze([
  'Python',
  'JavaScript',
  'TypeScript',
  'Java',
  'C/C++',
  'Go',
  'Rust',
  'Other',
]);

export const FRAMEWORKS_AND_TECHS = Object.freeze([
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

export const CONTRIBUTION_INTERESTS = Object.freeze([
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

export const EXPERIENCE_LEVELS = Object.freeze([
  Object.freeze({
    id: 'beginner',
    label: 'Beginner',
    description: 'Learning fundamentals; limited practical experience.',
  }),
  Object.freeze({
    id: 'intermediate',
    label: 'Intermediate',
    description: 'Has built projects and can work independently on familiar tasks.',
  }),
  Object.freeze({
    id: 'advanced',
    label: 'Advanced',
    description: 'Comfortable navigating larger codebases and solving complex issues.',
  }),
]);

export const SKILL_TIERS = Object.freeze({
  KNOWN: 'known',
  FAMILIAR: 'familiar',
  LEARNING: 'learning',
});

export const SKILL_MATCH_STATUS = Object.freeze({
  STRONG: 'Strong Match',
  PARTIAL: 'Partial Match',
  LEARNING: 'Learning Opportunity',
  INSUFFICIENT: 'Not Enough Information',
  NOT_RECOMMENDED: 'Not Recommended',
});

export const SKILL_MATCH_RANK = Object.freeze({
  [SKILL_MATCH_STATUS.STRONG]: 0,
  [SKILL_MATCH_STATUS.PARTIAL]: 1,
  [SKILL_MATCH_STATUS.LEARNING]: 2,
  [SKILL_MATCH_STATUS.INSUFFICIENT]: 3,
  [SKILL_MATCH_STATUS.NOT_RECOMMENDED]: 4,
});

const EXPERIENCE_IDS = new Set(EXPERIENCE_LEVELS.map((e) => e.id));

const LANGUAGE_ALIASES = new Map([
  ['python', 'Python'],
  ['py', 'Python'],
  ['javascript', 'JavaScript'],
  ['js', 'JavaScript'],
  ['ecmascript', 'JavaScript'],
  ['typescript', 'TypeScript'],
  ['ts', 'TypeScript'],
  ['java', 'Java'],
  ['c', 'C/C++'],
  ['c++', 'C/C++'],
  ['cpp', 'C/C++'],
  ['c/c++', 'C/C++'],
  ['cxx', 'C/C++'],
  ['go', 'Go'],
  ['golang', 'Go'],
  ['rust', 'Rust'],
  ['other', 'Other'],
]);

const FRAMEWORK_ALIASES = new Map([
  ['react', 'React'],
  ['reactjs', 'React'],
  ['react-dom', 'React'],
  ['node', 'Node.js'],
  ['nodejs', 'Node.js'],
  ['node.js', 'Node.js'],
  ['express', 'Node.js'],
  ['fastify', 'Node.js'],
  ['next', 'Next.js'],
  ['nextjs', 'Next.js'],
  ['next.js', 'Next.js'],
  ['django', 'Django'],
  ['flask', 'Flask'],
  ['spring', 'Spring'],
  ['spring boot', 'Spring'],
  ['spring-boot', 'Spring'],
  ['docker', 'Docker'],
  ['docker-compose', 'Docker'],
  ['git', 'Git'],
  ['other', 'Other'],
]);

const INTEREST_ALIASES = new Map([
  ['frontend', 'Frontend'],
  ['front-end', 'Frontend'],
  ['ui', 'Frontend'],
  ['backend', 'Backend'],
  ['back-end', 'Backend'],
  ['full stack', 'Full Stack'],
  ['fullstack', 'Full Stack'],
  ['full-stack', 'Full Stack'],
  ['ai', 'AI/ML'],
  ['ml', 'AI/ML'],
  ['ai/ml', 'AI/ML'],
  ['machine learning', 'AI/ML'],
  ['data science', 'Data Science'],
  ['data', 'Data Science'],
  ['devops', 'DevOps'],
  ['ci/cd', 'DevOps'],
  ['docs', 'Documentation'],
  ['documentation', 'Documentation'],
  ['testing', 'Testing'],
  ['tests', 'Testing'],
  ['security', 'Security'],
  ['other', 'Other'],
]);

const FRAMEWORK_DETECTION_RULES = [
  { name: 'React', pkgSet: new Set(['react', 'react-dom']), re: /\b(?:react(?:\.?js)?|jsx|tsx)\b/i, treeRe: /\.(?:jsx|tsx)$/i },
  { name: 'Next.js', pkgSet: new Set(['next']), re: /\bnext\.?js\b/i, treeRe: /(?:^|\/)next\.config\.[cm]?[jt]s$/i },
  { name: 'Node.js', pkgSet: new Set(['express', 'fastify', 'hono', 'koa', 'nestjs', '@nestjs/core']), re: /\bnode\.?js\b|\bnpm\b|\bexpress\b|\bfastify\b/i, treeRe: null },
  { name: 'Django', pkgSet: new Set(['django', 'djangorestframework']), re: /\bdjango\b/i, treeRe: /(?:^|\/)manage\.py$/i },
  { name: 'Flask', pkgSet: new Set(['flask']), re: /\bflask\b/i, treeRe: null },
  { name: 'Spring', pkgSet: new Set(['spring-boot', 'spring', 'org.springframework.boot']), re: /\bspring(?:\s*boot)?\b/i, treeRe: null },
  { name: 'Docker', pkgSet: new Set([]), re: /\b(?:docker|dockerfile|docker-compose|container(?:ized)?)\b/i, treeRe: /(?:^|\/)(?:dockerfile|docker-compose\.ya?ml|compose\.ya?ml)$/i },
  { name: 'Git', pkgSet: new Set([]), re: /\b(?:git\s+(?:workflow|branch|rebase|commit|pull request)|\.github\/)\b/i, treeRe: null },
];

const AREA_DETECTION_RULES = [
  { area: 'Documentation', re: /\b(?:docs?|documentation|readme|typo|spelling|markdown|wiki|guide|changelog|docstring|broken link)\b/i },
  { area: 'Testing', re: /\b(?:test|tests|testing|unit test|integration test|e2e|pytest|vitest|jest|mocha|junit|playwright|cypress|coverage)\b/i },
  { area: 'Frontend', re: /\b(?:frontend|front-end|ui|ux|css|html|tailwind|aria|accessibility|component|button|responsive|react|next\.?js|vue|svelte)\b/i },
  { area: 'Backend', re: /\b(?:backend|back-end|api|endpoint|rest|graphql|server|router|middleware|controller|database|sql|postgres|mysql|sqlite|mongodb|redis|django|flask|spring|node\.?js|express)\b/i },
  { area: 'Full Stack', re: /\bfull[- ]?stack\b/i },
  { area: 'DevOps', re: /\b(?:devops|docker|dockerfile|docker-compose|kubernetes|k8s|helm|terraform|ci\/cd|github actions|workflow|deployment|pipeline)\b/i },
  { area: 'AI/ML', re: /\b(?:ai\/ml|machine learning|deep learning|neural|pytorch|tensorflow|keras|llm|transformer|nlp|computer vision|cuda|model training|inference)\b/i },
  { area: 'Data Science', re: /\b(?:data science|pandas|numpy|scipy|scikit|jupyter|notebook|dataset|data analysis|geoinformatics|visualization|analytics)\b/i },
  { area: 'Security', re: /\b(?:security|vulnerabilit(?:y|ies)|xss|csrf|ssrf|sqli|sql injection|cve-|oauth|jwt|cryptograph|encryption|fuzzing|sanitizer|access control|authz|authn)\b/i },
];

const LANGUAGE_TEXT_RULES = [
  { lang: 'Python', re: /\b(?:python|pytest|pip|pyproject\.toml|django|flask|fastapi|pandas|numpy)\b/i, extRe: /\.py$/i },
  { lang: 'TypeScript', re: /\b(?:typescript|tsconfig\.json|\.tsx?\b)\b/i, extRe: /\.tsx?$/i },
  { lang: 'JavaScript', re: /\b(?:javascript|ecmascript|node\.?js|eslint|prettier|package\.json)\b/i, extRe: /\.m?jsx?$/i },
  { lang: 'Java', re: /\b(?:java\b|maven|gradle|pom\.xml|spring|junit)\b/i, extRe: /\.java$/i },
  { lang: 'C/C++', re: /\b(?:c\+\+|cpp|cmake|gcc|clang|makefile|\bc\s+programming|\blibc)\b/i, extRe: /\.(?:c|cc|cpp|cxx|h|hpp)$/i },
  { lang: 'Go', re: /\b(?:golang|\bgo\b(?:\s+module|\s+test)?|go\.mod)\b/i, extRe: /\.go$/i },
  { lang: 'Rust', re: /\b(?:rust|cargo\.toml|clippy|rustc)\b/i, extRe: /\.rs$/i },
];

const EXTERNAL_LANGUAGE_RE = /\b(?:kotlin|ruby|php|dart|flutter|scala|haskell|elixir|swift|perl|r\b|fortran)\b/i;

function emptyTieredGroup() {
  return Object.freeze({
    known: Object.freeze([]),
    familiar: Object.freeze([]),
    learning: Object.freeze([]),
  });
}

function normalizeSkillArray(rawList, aliasMap, allowedSet) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const mapped = aliasMap.get(trimmed.toLowerCase()) || (allowedSet.has(trimmed) ? trimmed : null);
    if (!mapped || seen.has(mapped)) continue;
    seen.add(mapped);
    out.push(mapped);
  }
  return out;
}

function normalizeTieredGroup(rawGroup, aliasMap, allowedSet, { treatFlatArrayAsFamiliar = true } = {}) {
  // Never assume an untiered list means proficiency; map legacy flat arrays to `familiar`.
  if (Array.isArray(rawGroup)) {
    const items = normalizeSkillArray(rawGroup, aliasMap, allowedSet);
    return Object.freeze({
      known: Object.freeze(treatFlatArrayAsFamiliar ? [] : items),
      familiar: Object.freeze(treatFlatArrayAsFamiliar ? items : []),
      learning: Object.freeze([]),
    });
  }
  if (!rawGroup || typeof rawGroup !== 'object') {
    return emptyTieredGroup();
  }

  const known = normalizeSkillArray(rawGroup.known || rawGroup.preferred, aliasMap, allowedSet);
  const used = new Set(known);
  const familiar = normalizeSkillArray(rawGroup.familiar, aliasMap, allowedSet).filter((item) => {
    if (used.has(item)) return false;
    used.add(item);
    return true;
  });
  const learning = normalizeSkillArray(rawGroup.learning, aliasMap, allowedSet).filter((item) => {
    if (used.has(item)) return false;
    used.add(item);
    return true;
  });

  return Object.freeze({
    known: Object.freeze(known),
    familiar: Object.freeze(familiar),
    learning: Object.freeze(learning),
  });
}

function normalizeExperienceLevel(rawExp) {
  if (typeof rawExp !== 'string') return '';
  const clean = rawExp.trim().toLowerCase();
  return EXPERIENCE_IDS.has(clean) ? clean : '';
}

export function createEmptySkillProfile() {
  return Object.freeze({
    schemaVersion: SKILL_PROFILE_SCHEMA_VERSION,
    experienceLevel: '',
    languages: emptyTieredGroup(),
    frameworks: emptyTieredGroup(),
    interests: emptyTieredGroup(),
    updatedAt: null,
  });
}

export function hasConfiguredSkillProfile(profile) {
  if (!profile || typeof profile !== 'object') return false;
  const exp = normalizeExperienceLevel(profile.experienceLevel);
  if (!exp) return false;
  const countBucket = (g) =>
    (g?.known?.length || 0) + (g?.familiar?.length || 0) + (g?.learning?.length || 0);
  return (
    countBucket(profile.languages) +
      countBucket(profile.frameworks) +
      countBucket(profile.interests) >
    0
  );
}

/**
 * Validates and canonicalizes a Student Skill Profile strictly without retaining arbitrary keys or PII.
 */
export function normalizeSkillProfile(raw, { allowLegacyMigration = true } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, malformed: true, outdated: false, profile: null, error: 'Skill profile data must be an object.' };
  }

  const version = raw.schemaVersion;
  if (version !== undefined && version !== SKILL_PROFILE_SCHEMA_VERSION) {
    const numVer = Number(version);
    if (!Number.isInteger(numVer) || numVer < 0 || numVer > SKILL_PROFILE_SCHEMA_VERSION || !allowLegacyMigration) {
      return {
        ok: false,
        malformed: false,
        outdated: true,
        profile: null,
        error: `Saved skill profile schema version (${String(version)}) is unsupported and was safely ignored.`,
      };
    }
  }

  const langAllowed = new Set(PROGRAMMING_LANGUAGES);
  const fwAllowed = new Set(FRAMEWORKS_AND_TECHS);
  const intAllowed = new Set(CONTRIBUTION_INTERESTS);

  const experienceLevel = normalizeExperienceLevel(raw.experienceLevel);
  const languages = normalizeTieredGroup(raw.languages, LANGUAGE_ALIASES, langAllowed, {
    treatFlatArrayAsFamiliar: true,
  });
  const frameworks = normalizeTieredGroup(raw.frameworks, FRAMEWORK_ALIASES, fwAllowed, {
    treatFlatArrayAsFamiliar: true,
  });
  const interests = normalizeTieredGroup(raw.interests, INTEREST_ALIASES, intAllowed, {
    treatFlatArrayAsFamiliar: false,
  });

  const updatedAt =
    typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt))
      ? new Date(raw.updatedAt).toISOString()
      : null;

  const normalized = Object.freeze({
    schemaVersion: SKILL_PROFILE_SCHEMA_VERSION,
    experienceLevel,
    languages,
    frameworks,
    interests,
    updatedAt,
  });

  if (!hasConfiguredSkillProfile(normalized)) {
    return {
      ok: false,
      malformed: true,
      outdated: false,
      profile: null,
      error: 'Saved skill profile is incomplete (select an experience level and at least one skill or interest).',
    };
  }

  return { ok: true, malformed: false, outdated: false, profile: normalized, error: null };
}

/**
 * LocalStorage-backed versioned Student Skill Profile store.
 * Fails gracefully on malformed JSON, outdated schema versions, or blocked browser storage.
 */
export function createStudentSkillProfileStore({
  storage = null,
  storageKey = SKILL_PROFILE_STORAGE_KEY,
  backupKey = SKILL_PROFILE_BACKUP_KEY,
  nowFn = () => Date.now(),
} = {}) {
  const resolveStorage = () => {
    if (storage) return storage;
    try {
      return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
    } catch {
      return null;
    }
  };

  function readKey(key) {
    const store = resolveStorage();
    if (!store) {
      return { ok: false, present: false, profile: null, warning: null, error: 'Browser storage is unavailable.' };
    }
    let raw;
    try {
      raw = store.getItem(key);
    } catch {
      return { ok: false, present: false, profile: null, warning: null, error: 'Browser storage is blocked or unavailable.' };
    }
    if (!raw) {
      return { ok: true, present: false, profile: null, warning: null, error: null };
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {
        ok: true,
        present: true,
        profile: null,
        warning: 'Saved skill profile JSON was malformed and ignored.',
        error: null,
      };
    }
    const norm = normalizeSkillProfile(parsed);
    if (!norm.ok) {
      return {
        ok: true,
        present: true,
        profile: null,
        warning: norm.error || 'Saved skill profile could not be loaded.',
        error: null,
      };
    }
    return { ok: true, present: true, profile: norm.profile, warning: null, error: null };
  }

  return {
    load() {
      return readKey(storageKey);
    },
    canRestore() {
      const backup = readKey(backupKey);
      return Boolean(backup.ok && backup.profile);
    },
    save(candidate) {
      const store = resolveStorage();
      if (!store) {
        return { ok: false, profile: null, error: 'Browser storage is blocked or unavailable.' };
      }
      const norm = normalizeSkillProfile({
        ...(candidate && typeof candidate === 'object' ? candidate : {}),
        schemaVersion: SKILL_PROFILE_SCHEMA_VERSION,
        updatedAt: new Date(nowFn()).toISOString(),
      });
      if (!norm.ok || !norm.profile) {
        return {
          ok: false,
          profile: null,
          error: norm.error || 'Select an experience level and at least one language, framework, or interest.',
        };
      }
      try {
        store.setItem(storageKey, JSON.stringify(norm.profile));
        return { ok: true, profile: norm.profile, error: null };
      } catch {
        return { ok: false, profile: null, error: 'Could not save skill profile (storage blocked or full).' };
      }
    },
    clear() {
      const store = resolveStorage();
      if (!store) {
        return { ok: false, canRestore: false, error: 'Browser storage is blocked or unavailable.' };
      }
      const current = readKey(storageKey);
      try {
        if (current.profile) {
          store.setItem(backupKey, JSON.stringify(current.profile));
        }
        store.removeItem(storageKey);
        return { ok: true, canRestore: Boolean(current.profile), error: null };
      } catch {
        return { ok: false, canRestore: false, error: 'Could not clear saved skill profile from storage.' };
      }
    },
    restore() {
      const store = resolveStorage();
      if (!store) {
        return { ok: false, profile: null, error: 'Browser storage is blocked or unavailable.' };
      }
      const backup = readKey(backupKey);
      if (!backup.profile) {
        return { ok: false, profile: null, error: 'No previously cleared profile is available to restore.' };
      }
      try {
        store.setItem(storageKey, JSON.stringify(backup.profile));
        return { ok: true, profile: backup.profile, error: null };
      } catch {
        return { ok: false, profile: null, error: 'Could not restore skill profile to storage.' };
      }
    },
  };
}

function mapRepoLanguageName(rawLang) {
  if (typeof rawLang !== 'string') return { canonical: '', raw: '' };
  const raw = rawLang.trim();
  if (!raw) return { canonical: '', raw: '' };
  const mapped = LANGUAGE_ALIASES.get(raw.toLowerCase()) || '';
  return { canonical: mapped, raw };
}

function detectFrameworksFromAnalysis(analysisData, docText = '') {
  const found = new Set();
  if (!analysisData || typeof analysisData !== 'object') return found;
  const deps = Array.isArray(analysisData.depData?.allDependencies)
    ? analysisData.depData.allDependencies.map((d) => String(d?.name || '').toLowerCase()).filter(Boolean)
    : [];
  const sigFw = String(analysisData.depData?.signatureEvidence?.framework?.matchedPackage || '').toLowerCase();
  const sigSummary = String(analysisData.depData?.summary?.framework || '').toLowerCase();
  const treePaths = Array.isArray(analysisData.treeEntries)
    ? analysisData.treeEntries.map((e) => String(e?.path || '')).filter(Boolean)
    : [];
  const containerFiles = Array.isArray(analysisData.docEval?.setupReadiness?.containerFiles)
    ? analysisData.docEval.setupReadiness.containerFiles
    : [];
  if (containerFiles.length > 0) found.add('Docker');

  const combinedText = `${sigSummary} ${docText}`.trim();
  for (const rule of FRAMEWORK_DETECTION_RULES) {
    if (rule.name === 'Git') continue; // Git workflow applies to contribution process, not framework requirement
    const inPkg = deps.some((pkg) => rule.pkgSet.has(pkg)) || (sigFw && rule.pkgSet.has(sigFw));
    const inTree = Boolean(rule.treeRe && treePaths.some((p) => rule.treeRe.test(p)));
    const inText = Boolean(combinedText && rule.re.test(combinedText));
    if (inPkg || inTree || inText) {
      found.add(rule.name);
    }
  }
  return found;
}

function detectAreasFromText(text) {
  const out = new Set();
  if (!text || typeof text !== 'string') return out;
  // Mask doc file tokens like docs/security.md so documentation paths don't imply Security domain
  const masked = text.replace(/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:md|mdx|rst|txt|adoc)\b/gi, ' [doc] ');
  for (const rule of AREA_DETECTION_RULES) {
    if (rule.re.test(masked)) out.add(rule.area);
  }
  return out;
}

function buildProfileLookup(profile) {
  const norm = normalizeSkillProfile(profile);
  const active = norm.ok ? norm.profile : null;
  const bucketLookup = (group) => ({
    known: new Set(group?.known || []),
    familiar: new Set(group?.familiar || []),
    learning: new Set(group?.learning || []),
  });
  return {
    active,
    experienceLevel: active?.experienceLevel || '',
    langs: bucketLookup(active?.languages),
    fws: bucketLookup(active?.frameworks),
    interests: bucketLookup(active?.interests),
  };
}

function formatExperienceLabel(id) {
  const found = EXPERIENCE_LEVELS.find((e) => e.id === id);
  return found ? found.label : 'Unknown';
}

function evaluateLanguageSets(requiredCanonical, requiredExternal, profileLookup) {
  const matchedKnown = [];
  const matchedFamiliar = [];
  const matchedLearning = [];
  const needed = [];
  const unmappedNotices = [];

  for (const canonical of requiredCanonical) {
    if (canonical === 'Other') continue;
    if (profileLookup.langs.known.has(canonical)) {
      matchedKnown.push(canonical);
    } else if (profileLookup.langs.familiar.has(canonical)) {
      matchedFamiliar.push(`${canonical} (basic familiarity)`);
    } else if (profileLookup.langs.learning.has(canonical)) {
      matchedLearning.push(canonical);
    } else {
      needed.push(canonical);
    }
  }

  for (const ext of requiredExternal) {
    if (profileLookup.langs.known.has('Other') || profileLookup.langs.familiar.has('Other')) {
      matchedFamiliar.push(`${ext} (listed via Other language — verify directly)`);
      unmappedNotices.push(`${ext} matched only via generic 'Other' selection; verify direct experience.`);
    } else if (profileLookup.langs.learning.has('Other')) {
      matchedLearning.push(ext);
    } else {
      needed.push(ext);
    }
  }

  return { matchedKnown, matchedFamiliar, matchedLearning, needed, unmappedNotices };
}

function evaluateFrameworkSets(requiredFrameworks, profileLookup) {
  const matchedKnown = [];
  const matchedFamiliar = [];
  const matchedLearning = [];
  const needed = [];

  for (const fw of requiredFrameworks) {
    if (profileLookup.fws.known.has(fw)) {
      matchedKnown.push(fw);
    } else if (profileLookup.fws.familiar.has(fw)) {
      matchedFamiliar.push(`${fw} (basic familiarity)`);
    } else if (profileLookup.fws.learning.has(fw)) {
      matchedLearning.push(fw);
    } else {
      needed.push(fw);
    }
  }

  return { matchedKnown, matchedFamiliar, matchedLearning, needed };
}

function evaluateInterestSets(requiredAreas, profileLookup) {
  const matchedKnown = [];
  const matchedLearning = [];
  const extraAreas = [];

  const knowsArea = (area) => {
    if (profileLookup.interests.known.has(area) || profileLookup.interests.familiar.has(area)) return true;
    if ((area === 'Frontend' || area === 'Backend') && (profileLookup.interests.known.has('Full Stack') || profileLookup.interests.familiar.has('Full Stack'))) {
      return true;
    }
    return false;
  };
  const wantsArea = (area) => {
    if (profileLookup.interests.learning.has(area)) return true;
    if ((area === 'Frontend' || area === 'Backend') && profileLookup.interests.learning.has('Full Stack')) return true;
    return false;
  };

  for (const area of requiredAreas) {
    if (knowsArea(area)) matchedKnown.push(area);
    else if (wantsArea(area)) matchedLearning.push(area);
    else extraAreas.push(area);
  }

  return { matchedKnown, matchedLearning, extraAreas };
}

function assessExperienceCompatibility(expId, difficulty, hasHeavyPrereqs) {
  if (!expId) {
    return { compatible: false, gapType: 'profile-missing', note: 'Experience level not set.' };
  }
  const expLabel = formatExperienceLabel(expId);
  if (difficulty === 'Unknown' || difficulty === ORG_DIFFICULTY_LEVELS.INSUFFICIENT) {
    return {
      compatible: true,
      gapType: 'unknown',
      note: `Difficulty is unverified against your ${expLabel} experience level.`,
    };
  }
  if (expId === 'beginner') {
    if (difficulty === 'Hard' || hasHeavyPrereqs) {
      return {
        compatible: false,
        gapType: 'exceeds',
        note: `Technical difficulty (${difficulty}) or prerequisites exceed your Beginner experience level.`,
      };
    }
    if (difficulty === 'Medium') {
      return {
        compatible: true,
        gapType: 'stretch',
        note: 'Medium technical difficulty is achievable for a Beginner when core language skills match.',
      };
    }
    return {
      compatible: true,
      gapType: 'aligned',
      note: 'Easy technical difficulty aligns well with a Beginner experience level.',
    };
  }
  if (expId === 'intermediate') {
    if (difficulty === 'Hard') {
      return {
        compatible: !hasHeavyPrereqs,
        gapType: 'stretch',
        note: 'Hard difficulty requires deeper exploration; expect ramp-up beyond an Intermediate baseline.',
      };
    }
    return {
      compatible: true,
      gapType: 'aligned',
      note: `${difficulty} technical difficulty fits an Intermediate experience level.`,
    };
  }
  // advanced
  return {
    compatible: true,
    gapType: 'aligned',
    note: `${difficulty} technical difficulty is within your Advanced experience level.`,
  };
}

/**
 * Matches a GSoC/GSSoC organization suitability entry with a Student Skill Profile deterministically.
 */
export function matchOrganizationWithProfile(
  orgEntry,
  profile,
  { analysisData = null, setupReadiness = null } = {}
) {
  const assessment = orgEntry?.assessment || null;
  const difficulty = orgEntry?.difficulty || assessment?.difficulty || ORG_DIFFICULTY_LEVELS.INSUFFICIENT;
  const diffScore = orgEntry?.difficultyScore ?? assessment?.score ?? null;
  const confidence =
    assessment?.provenance === 'verified'
      ? ASSESSMENT_CONFIDENCE.VERIFIED
      : assessment?.provenance === 'unavailable' || difficulty === ORG_DIFFICULTY_LEVELS.INSUFFICIENT
        ? ASSESSMENT_CONFIDENCE.INSUFFICIENT
        : ASSESSMENT_CONFIDENCE.ESTIMATED;

  const difficultyContext = Object.freeze({
    difficulty,
    score: diffScore,
    confidence,
    suitability: assessment?.currentSeasonSuitability || difficulty,
  });

  const lookup = buildProfileLookup(profile);
  if (!lookup.active) {
    return Object.freeze({
      classification: SKILL_MATCH_STATUS.INSUFFICIENT,
      why: 'Create a Student Skill Profile to compare your languages, frameworks, experience, and goals.',
      matchedSkills: Object.freeze([]),
      familiarMatches: Object.freeze([]),
      neededSkills: Object.freeze([]),
      learnableSkills: Object.freeze([]),
      missingEvidence: Object.freeze(['Student Skill Profile is not configured yet.']),
      obstacles: Object.freeze([]),
      difficultyContext,
      experienceNote: 'Set an experience level to evaluate technical difficulty fit.',
      detectedTechnologies: Object.freeze({
        languages: Object.freeze(orgEntry?.languages || []),
        frameworks: Object.freeze([]),
        interests: Object.freeze([]),
        prerequisites: Object.freeze([]),
        evidenceSource: assessment?.hasInspectedRepo ? 'repo-inspected' : 'snapshot-only',
      }),
    });
  }

  const rawLanguages = Array.isArray(orgEntry?.languages) ? orgEntry.languages.filter(Boolean) : [];
  const canonicalLangs = new Set();
  const externalLangs = new Set();
  for (const l of rawLanguages) {
    const mapped = mapRepoLanguageName(l);
    if (mapped.canonical) canonicalLangs.add(mapped.canonical);
    else if (mapped.raw) externalLangs.add(mapped.raw);
  }

  const inspectedRepos = assessment?.inspectedRepoScope?.contributingRepos || [];
  const hasInspectedRepo = Boolean(assessment?.hasInspectedRepo || analysisData);
  const allArchived =
    (inspectedRepos.length > 0 && inspectedRepos.every((r) => r.archiveStatus === 'archived')) ||
    Boolean(analysisData?.metadata?.archived === true && inspectedRepos.length === 0);
  const docsClass = assessment?.dimensions?.documentationReadiness?.summary || orgEntry?.docsClarityStatus || '';
  const docsHard = assessment?.dimensions?.documentationReadiness?.rating === ORG_DIFFICULTY_LEVELS.HARD;
  const effectiveDocEval =
    !assessment && analysisData ? evaluateOrgDocumentation(analysisData) : null;
  const effectiveSetup = setupReadiness || effectiveDocEval?.setupReadiness || null;
  const setupRating = effectiveSetup?.classification || '';
  const setupHard =
    setupRating === ORG_DIFFICULTY_LEVELS.HARD ||
    inspectedRepos.some((r) => r.setupClassification === ORG_DIFFICULTY_LEVELS.HARD);
  const systemsOnly =
    canonicalLangs.size > 0 &&
    [...canonicalLangs].every((l) => l === 'Rust' || l === 'C/C++');
  const heavyPrereqs = Boolean(
    docsHard ||
      setupHard ||
      (systemsOnly && assessment?.dimensions?.codebaseComplexity?.rating === ORG_DIFFICULTY_LEVELS.HARD)
  );

  const primaryAnalysis = analysisData || assessment?.primaryRepoAnalysis || null;
  const docSummaryText = `${orgEntry?.name || ''} ${orgEntry?.summary || ''}`;
  const setupGuidesText = Array.isArray(primaryAnalysis?.setupGuides)
    ? primaryAnalysis.setupGuides.map((g) => g?.command || '').join(' ')
    : '';
  const fwSet = detectFrameworksFromAnalysis(primaryAnalysis, setupGuidesText);
  const areaSet = detectAreasFromText(docSummaryText);
  if (effectiveSetup?.containerFiles?.length > 0) fwSet.add('Docker');

  const langEval = evaluateLanguageSets([...canonicalLangs], [...externalLangs], lookup);
  const fwEval = evaluateFrameworkSets([...fwSet], lookup);
  const interestEval = evaluateInterestSets([...areaSet], lookup);
  const expCheck = assessExperienceCompatibility(lookup.experienceLevel, difficulty, heavyPrereqs);

  const matchedSkills = [
    ...langEval.matchedKnown,
    ...fwEval.matchedKnown,
    ...langEval.matchedFamiliar,
    ...fwEval.matchedFamiliar,
    ...interestEval.matchedKnown,
  ];
  const familiarMatches = [...langEval.matchedFamiliar, ...fwEval.matchedFamiliar];
  const neededSkills = [...new Set([...langEval.needed, ...fwEval.needed])];
  const learnableSkills = [...new Set([...langEval.matchedLearning, ...fwEval.matchedLearning, ...interestEval.matchedLearning])];

  const missingEvidence = [...langEval.unmappedNotices];
  if (!hasInspectedRepo) {
    missingEvidence.push(
      'Repository docs, dependencies, and setup prerequisites have not been inspected yet (open View Profile → Inspect Repository Docs).'
    );
  }
  if (rawLanguages.length === 0) {
    missingEvidence.push('Primary programming languages are unavailable in the program snapshot.');
  }
  if (!orgEntry?.isCurrentRecommendation) {
    missingEvidence.push(
      `Historical ${orgEntry?.year || 2026} organization data — does not confirm 2027 participation or projects.`
    );
  }

  const obstacles = [];
  if (allArchived) obstacles.push('All inspected linked repositories are archived on GitHub.');
  if (docsHard) obstacles.push(`Documentation obstacle: ${docsClass || 'Difficult to Get Started'}.`);
  else if (docsClass === 'Partially Documented') {
    obstacles.push('Setup or contribution documentation is only partially documented.');
  }
  if (setupHard) {
    obstacles.push(
      effectiveSetup?.summary || 'Heavy setup prerequisites or external services detected.'
    );
  }

  const hasKnownCoreSkill = langEval.matchedKnown.length > 0 || fwEval.matchedKnown.length > 0;
  const hasFamiliarCoreSkill = langEval.matchedFamiliar.length > 0 || fwEval.matchedFamiliar.length > 0;
  const hasLearningSkill = langEval.matchedLearning.length > 0 || fwEval.matchedLearning.length > 0;
  const hasAnyCoreOverlap = hasKnownCoreSkill || hasFamiliarCoreSkill;

  let classification;
  let why;

  if (allArchived) {
    classification = SKILL_MATCH_STATUS.NOT_RECOMMENDED;
    why = 'Inspected linked repositories are archived on GitHub and not accepting new contributions.';
  } else if (rawLanguages.length === 0 && !hasInspectedRepo && neededSkills.length === 0) {
    classification = SKILL_MATCH_STATUS.INSUFFICIENT;
    why = 'Programming languages, framework dependencies, and repository docs are unavailable until a linked repository is inspected.';
  } else if (!expCheck.compatible && !hasLearningSkill && neededSkills.length > 0) {
    classification = SKILL_MATCH_STATUS.NOT_RECOMMENDED;
    why = `${expCheck.note} Missing required stack: ${neededSkills.join(', ')}.`;
  } else if (neededSkills.length > 0 && !hasAnyCoreOverlap && !hasLearningSkill) {
    classification = SKILL_MATCH_STATUS.NOT_RECOMMENDED;
    why = `Organization uses ${neededSkills.join(', ')}, which ${neededSkills.length === 1 ? 'is' : 'are'} not in your selected skills or learning goals.`;
  } else if (!expCheck.compatible && lookup.experienceLevel === 'beginner') {
    classification = SKILL_MATCH_STATUS.NOT_RECOMMENDED;
    why = `${expCheck.note} Look for Easy or documented starter repositories first.`;
  } else if (!hasInspectedRepo) {
    // Never infer full Strong Match from uninspected snapshot language alone
    if (hasLearningSkill && !hasAnyCoreOverlap) {
      classification = SKILL_MATCH_STATUS.LEARNING;
      why = `Snapshot lists ${learnableSkills.join(', ')} (in your learning goals); inspect repository docs and open issues to confirm an approachable starter path.`;
    } else if (hasAnyCoreOverlap) {
      classification = SKILL_MATCH_STATUS.PARTIAL;
      why = `Snapshot matches ${[...langEval.matchedKnown, ...langEval.matchedFamiliar].join(', ')}, but repository dependencies, framework setup, and documentation remain uninspected.`;
    } else if (hasLearningSkill) {
      classification = SKILL_MATCH_STATUS.LEARNING;
      why = `Uses ${learnableSkills.join(', ')} from your learning goals; repository docs are uninspected.`;
    } else {
      classification = SKILL_MATCH_STATUS.INSUFFICIENT;
      why = 'Not enough verified technical evidence to determine compatibility.';
    }
  } else if (
    hasKnownCoreSkill &&
    langEval.needed.length === 0 &&
    fwEval.needed.length === 0 &&
    langEval.matchedLearning.length === 0 &&
    fwEval.matchedLearning.length === 0 &&
    expCheck.compatible &&
    !docsHard &&
    !setupHard
  ) {
    classification = SKILL_MATCH_STATUS.STRONG;
    why = `Matches your known skills (${[...langEval.matchedKnown, ...fwEval.matchedKnown].join(', ')}), compatible with your ${formatExperienceLabel(lookup.experienceLevel)} level and inspected documentation.`;
  } else if (hasLearningSkill && (!hasKnownCoreSkill || fwEval.matchedLearning.length > 0) && !heavyPrereqs && expCheck.compatible) {
    classification = SKILL_MATCH_STATUS.LEARNING;
    why = `${hasAnyCoreOverlap ? `Builds on ${[...langEval.matchedKnown, ...langEval.matchedFamiliar, ...fwEval.matchedKnown].join(', ')} while letting you learn ` : 'Matches your learning goal in '}${learnableSkills.join(', ')}.`;
  } else if (hasAnyCoreOverlap || (hasLearningSkill && expCheck.compatible)) {
    classification = SKILL_MATCH_STATUS.PARTIAL;
    const partialNotes = [];
    if (familiarMatches.length > 0 && langEval.matchedKnown.length === 0) {
      partialNotes.push('based on basic familiarity rather than full proficiency');
    }
    if (neededSkills.length > 0) partialNotes.push(`missing ${neededSkills.join(', ')}`);
    if (docsHard || setupHard) partialNotes.push('has documentation or setup obstacles');
    if (langEval.matchedLearning.length > 0) partialNotes.push(`includes learning skill ${langEval.matchedLearning.join(', ')}`);
    why = `Partial fit${partialNotes.length > 0 ? `: ${partialNotes.join('; ')}` : ''}.`;
  } else {
    classification = SKILL_MATCH_STATUS.INSUFFICIENT;
    why = 'Not enough verified skill evidence to classify compatibility safely.';
  }

  return Object.freeze({
    classification,
    why,
    matchedSkills: Object.freeze([...new Set(matchedSkills)]),
    familiarMatches: Object.freeze(familiarMatches),
    neededSkills: Object.freeze(neededSkills),
    learnableSkills: Object.freeze(learnableSkills),
    missingEvidence: Object.freeze(missingEvidence),
    obstacles: Object.freeze(obstacles),
    difficultyContext,
    experienceNote: expCheck.note,
    detectedTechnologies: Object.freeze({
      languages: Object.freeze(rawLanguages),
      frameworks: Object.freeze([...fwSet]),
      interests: Object.freeze([...areaSet]),
      prerequisites: Object.freeze([]),
      evidenceSource: hasInspectedRepo ? 'repo-inspected' : 'snapshot-only',
    }),
  });
}

/**
 * Matches an evaluated GitHub issue with a Student Skill Profile using deterministic rules.
 * - Never lets skill overlap override non-actionable status or insufficient issue evidence.
 */
export function matchIssueWithProfile(
  issueEval,
  profile,
  { repoMeta = null, repoAnalysis = null, orgEntry = null } = {}
) {
  const difficultyContext = Object.freeze({
    difficulty: issueEval?.difficulty || 'Unknown',
    score: issueEval?.difficultyScore ?? null,
    confidence: issueEval?.confidence || ASSESSMENT_CONFIDENCE.INSUFFICIENT,
    suitability: issueEval?.beginnerSuitability || BEGINNER_SUITABILITY.REVIEW_NEEDED,
  });

  const lookup = buildProfileLookup(profile);
  if (!lookup.active) {
    return Object.freeze({
      classification: SKILL_MATCH_STATUS.INSUFFICIENT,
      why: 'Create a Student Skill Profile to match this issue against your skills and experience level.',
      matchedSkills: Object.freeze([]),
      familiarMatches: Object.freeze([]),
      neededSkills: Object.freeze([]),
      learnableSkills: Object.freeze([]),
      missingEvidence: Object.freeze(['Student Skill Profile has not been configured yet.']),
      obstacles: Object.freeze(issueEval?.isActionable === false ? [`Not actionable: ${issueEval.availabilityStatus}`] : []),
      difficultyContext,
      experienceNote: 'Create a skill profile to check experience fit.',
      detectedTechnologies: Object.freeze({
        languages: Object.freeze([]),
        frameworks: Object.freeze([]),
        interests: Object.freeze([]),
        prerequisites: Object.freeze(issueEval?.prerequisites?.items || []),
        evidenceSource: 'unavailable',
      }),
    });
  }

  // Extract issue-specific technologies separately from repo-level language metadata
  const titleText = String(issueEval?.title || '');
  const labelText = Array.isArray(issueEval?.labels) ? issueEval.labels.join(' ') : '';
  const refFiles = Array.isArray(issueEval?.taskScope?.referencedFiles) ? issueEval.taskScope.referencedFiles : [];
  const reqSkillsList = Array.isArray(issueEval?.requiredSkills) ? issueEval.requiredSkills : [];
  const issueText = `${titleText} ${labelText} ${reqSkillsList.join(' ')} ${(issueEval?.prerequisites?.items || []).join(' ')}`;

  const issueLangCanonical = new Set();
  const issueExternalLangs = new Set();
  for (const rule of LANGUAGE_TEXT_RULES) {
    if (rule.re.test(issueText) || refFiles.some((f) => rule.extRe.test(f))) {
      issueLangCanonical.add(rule.lang);
    }
  }
  for (const skill of reqSkillsList) {
    if (skill === 'Rust') issueLangCanonical.add('Rust');
    if (skill === 'C++') issueLangCanonical.add('C/C++');
    if (skill === 'Go') issueLangCanonical.add('Go');
    if (skill === 'Java') issueLangCanonical.add('Java');
    if (skill === 'Python') issueLangCanonical.add('Python');
    if (skill === 'TypeScript') issueLangCanonical.add('TypeScript');
    if (skill === 'JavaScript' || skill === 'JavaScript / React' || skill === 'JavaScript / Vue') {
      issueLangCanonical.add('JavaScript');
    }
    if (skill === 'Kotlin / Android') issueExternalLangs.add('Kotlin');
  }
  const extMatch = issueText.match(EXTERNAL_LANGUAGE_RE);
  if (extMatch && !issueLangCanonical.size) {
    issueExternalLangs.add(extMatch[0]);
  }

  const issueFrameworks = new Set();
  for (const rule of FRAMEWORK_DETECTION_RULES) {
    if (rule.re.test(issueText) || (rule.treeRe && refFiles.some((f) => rule.treeRe.test(f)))) {
      issueFrameworks.add(rule.name);
    }
  }
  const prereqs = Array.isArray(issueEval?.prerequisites?.items)
    ? issueEval.prerequisites.items.filter((p) => p && !/^None explicitly stated/i.test(p))
    : [];
  if (prereqs.some((p) => /docker/i.test(p))) issueFrameworks.add('Docker');

  const issueAreas = detectAreasFromText(`${issueText} ${refFiles.join(' ')}`);
  if (issueEval?.taskScope?.hasSmallDocEditOnly) issueAreas.add('Documentation');
  if (issueEval?.testingRequirements?.status === 'explicit') issueAreas.add('Testing');

  // Repo context (checked without inventing issue requirements from language alone)
  const rawRepoLangs = new Set();
  if (repoMeta?.language) rawRepoLangs.add(repoMeta.language);
  if (repoAnalysis?.metadata?.language) rawRepoLangs.add(repoAnalysis.metadata.language);
  if (Array.isArray(orgEntry?.languages)) {
    for (const l of orgEntry.languages) if (l) rawRepoLangs.add(l);
  }
  if (repoAnalysis?.languages && typeof repoAnalysis.languages === 'object') {
    for (const l of Object.keys(repoAnalysis.languages)) if (l) rawRepoLangs.add(l);
  }

  const repoLangCanonical = new Set();
  const repoExternalLangs = new Set();
  for (const rl of rawRepoLangs) {
    const mapped = mapRepoLanguageName(rl);
    if (mapped.canonical) repoLangCanonical.add(mapped.canonical);
    else if (mapped.raw) repoExternalLangs.add(mapped.raw);
  }
  const repoFrameworks = detectFrameworksFromAnalysis(repoAnalysis, '');

  const isDocOnlyIssue =
    issueAreas.has('Documentation') &&
    issueLangCanonical.size === 0 &&
    !issueEval?.technicalComplexity?.hasSubstantialComplexity &&
    !issueEval?.technicalComplexity?.hasModerateComplexity;

  // Determine combined requirements carefully:
  // If issue is doc-only, do NOT require full repo programming languages unless issue asks for code!
  const effectiveLangCanonical = new Set(issueLangCanonical);
  const effectiveExternalLangs = new Set(issueExternalLangs);
  if (!isDocOnlyIssue) {
    if (effectiveLangCanonical.size === 0 && repoLangCanonical.size > 0) {
      for (const l of repoLangCanonical) effectiveLangCanonical.add(l);
    }
    if (effectiveExternalLangs.size === 0 && repoExternalLangs.size > 0) {
      for (const l of repoExternalLangs) effectiveExternalLangs.add(l);
    }
  }
  const effectiveFrameworks = new Set([...issueFrameworks, ...(isDocOnlyIssue ? [] : repoFrameworks)]);

  const hasConcreteIssueEvidence =
    issueEval?.bodyStatus === 'present' &&
    Boolean(
      reqSkillsList.length > 0 ||
        issueAreas.size > 0 ||
        issueFrameworks.size > 0 ||
        issueLangCanonical.size > 0 ||
        refFiles.length > 0 ||
        issueEval?.taskScope?.hasClearSteps
    ) &&
    issueEval?.difficulty !== 'Unknown';

  const langEval = evaluateLanguageSets([...effectiveLangCanonical], [...effectiveExternalLangs], lookup);
  const fwEval = evaluateFrameworkSets([...effectiveFrameworks], lookup);
  const interestEval = evaluateInterestSets([...issueAreas], lookup);

  const matchedSkills = [
    ...langEval.matchedKnown,
    ...fwEval.matchedKnown,
    ...langEval.matchedFamiliar,
    ...fwEval.matchedFamiliar,
    ...interestEval.matchedKnown,
  ];
  const familiarMatches = [...langEval.matchedFamiliar, ...fwEval.matchedFamiliar];
  const neededSkills = [...new Set([...langEval.needed, ...fwEval.needed])];
  if (prereqs.includes('Local database setup') && !lookup.interests.known.has('Backend') && !lookup.interests.known.has('Full Stack')) {
    neededSkills.push('Local database setup');
  }
  if (prereqs.includes('External API credentials')) {
    neededSkills.push('External API credentials');
  }
  const learnableSkills = [...new Set([...langEval.matchedLearning, ...fwEval.matchedLearning, ...interestEval.matchedLearning])];

  const missingEvidence = [...langEval.unmappedNotices];
  if (!hasConcreteIssueEvidence) {
    missingEvidence.push(
      'Issue description lacks concrete task, file, or technology requirements (never inferred from repo language alone).'
    );
  }
  if (issueEval?.repoContextStatus !== 'rich') {
    missingEvidence.push('Repository docs, dependencies, and setup complexity were not verified from Core analysis.');
  }

  const obstacles = [];
  if (issueEval?.isActionable === false) {
    obstacles.push(`${issueEval.availabilityStatus || 'Not actionable'}: ${issueEval.actionabilityReason || 'Unavailable on GitHub.'}`);
  }
  if (issueEval?.freshness?.status === ISSUE_FRESHNESS.STALE) {
    obstacles.push(`Freshness caution: Stale (${issueEval.freshness.ageDays}d without updates).`);
  } else if (issueEval?.freshness?.status === ISSUE_FRESHNESS.UNKNOWN) {
    obstacles.push('Issue activity timestamp is Unknown.');
  }
  if (issueEval?.duplicateInfo?.status && issueEval.duplicateInfo.status !== 'No duplicate noted') {
    obstacles.push(issueEval.duplicateInfo.reason || issueEval.duplicateInfo.status);
  }
  if (prereqs.length > 0) {
    obstacles.push(`Prerequisites: ${prereqs.join(', ')}.`);
  }
  const effectiveDocEval =
    repoAnalysis && typeof repoAnalysis === 'object'
      ? repoAnalysis.docEval || evaluateOrgDocumentation(repoAnalysis)
      : null;
  const docReadiness = effectiveDocEval?.classification || null;
  if (docReadiness === 'Difficult to Get Started') {
    obstacles.push('Repository documentation is rated Difficult to Get Started.');
  }
  const repoSetupHard = effectiveDocEval?.setupReadiness?.classification === ORG_DIFFICULTY_LEVELS.HARD;
  if (repoSetupHard) {
    obstacles.push(
      effectiveDocEval.setupReadiness.summary || 'Heavy repository setup prerequisites detected.'
    );
  }

  const heavyPrereqs = Boolean(
    issueEval?.technicalComplexity?.hasSubstantialComplexity ||
      prereqs.some((p) => /prior codebase familiarity|specialized domain/i.test(p)) ||
      (effectiveLangCanonical.has('Rust') && (issueEval?.difficulty === 'Hard' || issueEval?.difficultyScore >= 7))
  );
  const expCheck = assessExperienceCompatibility(
    lookup.experienceLevel,
    issueEval?.difficulty || 'Unknown',
    heavyPrereqs || (repoSetupHard && !isDocOnlyIssue)
  );

  const hasKnownLang = langEval.matchedKnown.length > 0;
  const hasFamiliarLang = langEval.matchedFamiliar.length > 0;
  const hasKnownFw = fwEval.matchedKnown.length > 0;
  const hasKnownInterest = interestEval.matchedKnown.length > 0;
  const hasLearningGoal = learnableSkills.length > 0;
  const missingLanguageOrFw = langEval.needed.length > 0 || fwEval.needed.length > 0;

  const matchesRepoEcosystemForDoc =
    isDocOnlyIssue &&
    [...repoLangCanonical].some((l) => lookup.langs.known.has(l) || lookup.langs.familiar.has(l));
  if (matchesRepoEcosystemForDoc) {
    for (const l of repoLangCanonical) {
      if (lookup.langs.known.has(l)) matchedSkills.push(`${l} (repo ecosystem)`);
      else if (lookup.langs.familiar.has(l)) matchedSkills.push(`${l} (basic, repo ecosystem)`);
    }
  }

  let classification;
  let why;

  // Rule 1: Non-actionable issues MUST NEVER be recommended regardless of skill match
  if (issueEval?.isActionable === false) {
    classification = SKILL_MATCH_STATUS.NOT_RECOMMENDED;
    why = `Not actionable on GitHub (${issueEval.availabilityStatus}): ${issueEval.actionabilityReason || 'Unavailable.'} Skill match never overrides closed, assigned, archived, or blocked status.`;
  } else if (!hasConcreteIssueEvidence) {
    // Rule 2: Unknown/missing issue requirements -> Not Enough Information (even when repo language matches)
    classification = SKILL_MATCH_STATUS.INSUFFICIENT;
    const repoNote =
      hasKnownLang || hasFamiliarLang
        ? `Repository uses ${[...langEval.matchedKnown, ...langEval.matchedFamiliar].join(', ')}, but issue-specific task requirements are missing or too vague.`
        : 'Issue-specific skill and task requirements could not be verified from the description.';
    why = `${repoNote} Never infer task fit from repository language alone.`;
  } else if (!expCheck.compatible && !hasLearningGoal) {
    classification = SKILL_MATCH_STATUS.NOT_RECOMMENDED;
    why = `${expCheck.note}${neededSkills.length > 0 ? ` Missing skills: ${neededSkills.join(', ')}.` : ''}`;
  } else if (!expCheck.compatible && lookup.experienceLevel === 'beginner') {
    classification = SKILL_MATCH_STATUS.NOT_RECOMMENDED;
    why = `${expCheck.note} Advanced/systems prerequisites make this risky for a Beginner first task.`;
  } else if (missingLanguageOrFw && !hasKnownLang && !hasFamiliarLang && !hasKnownFw && !isDocOnlyIssue && !hasLearningGoal) {
    classification = SKILL_MATCH_STATUS.NOT_RECOMMENDED;
    why = `Requires ${[...langEval.needed, ...fwEval.needed].join(', ')}, which ${neededSkills.length === 1 ? 'is' : 'are'} outside your current skill profile and learning goals.`;
  } else if (
    !missingLanguageOrFw &&
    langEval.matchedLearning.length === 0 &&
    fwEval.matchedLearning.length === 0 &&
    (hasKnownLang || (isDocOnlyIssue && (hasKnownInterest || lookup.fws.known.has('Git')))) &&
    expCheck.compatible &&
    issueEval?.freshness?.status !== ISSUE_FRESHNESS.STALE &&
    issueEval?.duplicateInfo?.status !== 'Likely Duplicate' &&
    docReadiness !== 'Difficult to Get Started' &&
    (!repoSetupHard || isDocOnlyIssue) &&
    (familiarMatches.length === 0 || isDocOnlyIssue)
  ) {
    classification = SKILL_MATCH_STATUS.STRONG;
    why = `Strong fit: matches your known ${isDocOnlyIssue && hasKnownInterest ? `${[...interestEval.matchedKnown, ...langEval.matchedKnown].join(', ')}` : [...langEval.matchedKnown, ...fwEval.matchedKnown].join(', ')} skills cleanly with ${issueEval.difficulty} technical difficulty and actionable status.`;
  } else if (
    hasLearningGoal &&
    expCheck.compatible &&
    (langEval.matchedLearning.length > 0 || fwEval.matchedLearning.length > 0 || ((hasKnownLang || matchesRepoEcosystemForDoc) && interestEval.matchedLearning.length > 0))
  ) {
    classification = SKILL_MATCH_STATUS.LEARNING;
    why = `${hasKnownLang || hasFamiliarLang ? `Uses ${[...langEval.matchedKnown, ...langEval.matchedFamiliar].join(', ')} alongside ` : 'Offers hands-on practice in '}${learnableSkills.join(', ')} from your learning goals.`;
  } else if (hasKnownLang || hasFamiliarLang || hasKnownFw || (isDocOnlyIssue && (hasKnownInterest || matchesRepoEcosystemForDoc))) {
    classification = SKILL_MATCH_STATUS.PARTIAL;
    const reasons = [];
    if (familiarMatches.length > 0 && !hasKnownLang && !isDocOnlyIssue) {
      reasons.push('you selected basic familiarity rather than proficiency');
    }
    if (neededSkills.length > 0) reasons.push(`requires ${neededSkills.join(', ')} not yet in your profile`);
    if (matchesRepoEcosystemForDoc && !hasKnownInterest) {
      reasons.push('documentation-only task inside a matching repository stack');
    }
    if (issueEval?.freshness?.status === ISSUE_FRESHNESS.STALE) reasons.push('issue is stale (>90d)');
    if (docReadiness === 'Difficult to Get Started') reasons.push('repository onboarding docs are limited');
    if (reasons.length === 0) reasons.push('some setup or domain familiarity gaps remain');
    why = `Partial match (${reasons.join('; ')}).`;
  } else if (hasLearningGoal) {
    classification = SKILL_MATCH_STATUS.LEARNING;
    why = `Touches ${learnableSkills.join(', ')} in your learning goals.`;
  } else {
    classification = SKILL_MATCH_STATUS.NOT_RECOMMENDED;
    why = `Required skills (${neededSkills.join(', ') || 'unmatched stack'}) do not match your selected profile.`;
  }

  return Object.freeze({
    classification,
    why,
    matchedSkills: Object.freeze([...new Set(matchedSkills)]),
    familiarMatches: Object.freeze(familiarMatches),
    neededSkills: Object.freeze([...new Set(neededSkills)]),
    learnableSkills: Object.freeze(learnableSkills),
    missingEvidence: Object.freeze(missingEvidence),
    obstacles: Object.freeze(obstacles),
    difficultyContext,
    experienceNote: expCheck.note,
    detectedTechnologies: Object.freeze({
      languages: Object.freeze([...effectiveLangCanonical, ...effectiveExternalLangs]),
      frameworks: Object.freeze([...effectiveFrameworks]),
      interests: Object.freeze([...issueAreas]),
      prerequisites: Object.freeze(prereqs),
      evidenceSource:
        hasConcreteIssueEvidence && repoAnalysis
          ? 'issue-and-repo'
          : hasConcreteIssueEvidence
            ? 'issue-only'
            : repoAnalysis
              ? 'repo-inspected'
              : 'unavailable',
    }),
  });
}

export function matchesSkillFilter(matchResult, filterValue = 'all') {
  const f = String(filterValue || 'all').toLowerCase();
  const c = matchResult?.classification || SKILL_MATCH_STATUS.INSUFFICIENT;
  if (f === 'all') return true;
  if (f === 'strong') return c === SKILL_MATCH_STATUS.STRONG;
  if (f === 'partial') return c === SKILL_MATCH_STATUS.PARTIAL;
  if (f === 'strong-partial') return c === SKILL_MATCH_STATUS.STRONG || c === SKILL_MATCH_STATUS.PARTIAL;
  if (f === 'learning') return c === SKILL_MATCH_STATUS.LEARNING;
  if (f === 'insufficient') return c === SKILL_MATCH_STATUS.INSUFFICIENT;
  if (f === 'hide-not-recommended') return c !== SKILL_MATCH_STATUS.NOT_RECOMMENDED;
  return true;
}

export function compareBySkillMatch(aMatch, bMatch) {
  const ar = SKILL_MATCH_RANK[aMatch?.classification] ?? 99;
  const br = SKILL_MATCH_RANK[bMatch?.classification] ?? 99;
  return ar - br;
}
