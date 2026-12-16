/**
 * Strict Open Source Program Repository Verification & Normalization Model.
 * Enforces three mutually exclusive repository verification statuses and guarantees
 * that unverified, stale-year, or unsourced records never masquerade as official
 * program participants.
 */

import { sanitizeExternalUrl } from '../core/formatters.js';

export const VERIFICATION_STATUS = Object.freeze({
  OFFICIALLY_PARTICIPATING: 'OFFICIALLY_PARTICIPATING',
  ORGANIZATION_REPOSITORY: 'ORGANIZATION_REPOSITORY',
  COMMUNITY_DISCOVERY: 'COMMUNITY_DISCOVERY',
});

export const VERIFICATION_STATUS_ORDER = Object.freeze([
  VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
  VERIFICATION_STATUS.ORGANIZATION_REPOSITORY,
  VERIFICATION_STATUS.COMMUNITY_DISCOVERY,
]);

export const VERIFICATION_STATUS_META = Object.freeze({
  [VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING]: Object.freeze({
    status: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
    label: 'OFFICIALLY_PARTICIPATING',
    displayLabel: 'Official participant',
    shortLabel: 'OFFICIAL_PARTICIPANT',
    tone: 'nominal',
    priority: 3,
    description: 'Explicitly confirmed by an official program source.',
  }),
  [VERIFICATION_STATUS.ORGANIZATION_REPOSITORY]: Object.freeze({
    status: VERIFICATION_STATUS.ORGANIZATION_REPOSITORY,
    label: 'ORGANIZATION_REPOSITORY',
    displayLabel: 'Org repo (project unconfirmed)',
    shortLabel: 'ORG_REPO // UNCONFIRMED_PROJECT',
    tone: 'info',
    priority: 2,
    description: 'Belongs to a participating organization, but individual project participation is unconfirmed.',
  }),
  [VERIFICATION_STATUS.COMMUNITY_DISCOVERY]: Object.freeze({
    status: VERIFICATION_STATUS.COMMUNITY_DISCOVERY,
    label: 'COMMUNITY_DISCOVERY',
    displayLabel: 'Community match (unverified)',
    shortLabel: 'COMMUNITY // UNVERIFIED',
    tone: 'warning',
    priority: 1,
    description: 'Relevant open-source repository without verified program association.',
  }),
});

const OWNER_SEGMENT_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const REPO_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;
const MIN_VERIFIED_EPOCH_MS = Date.UTC(2015, 0, 1);

function cleanUrlString(raw) {
  if (typeof raw !== 'string') return '';
  if (/[\x00-\x1f\x7f]/.test(raw)) return '';
  return raw.trim();
}

/**
 * Normalizes a GitHub repository URL or owner/repo into canonical `https://github.com/owner/repo`.
 * Rejects org-only URLs, wiki/blob/profile meta paths, and unsafe schemes.
 * @param {string} rawUrl
 * @param {{ allowSubpaths?: boolean, allowShorthand?: boolean }} [options]
 * @returns {{ owner: string, repo: string, fullName: string, repositoryUrl: string } | null}
 */
export function normalizeGitHubRepoUrl(rawUrl, { allowSubpaths = false, allowShorthand = false } = {}) {
  const cleaned = cleanUrlString(rawUrl);
  if (!cleaned) return null;

  let owner = '';
  let repo = '';

  if (allowShorthand && /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+(?:\.git)?\/?$/.test(cleaned)) {
    const parts = cleaned.replace(/\/+$/, '').split('/');
    owner = parts[0];
    repo = parts[1];
  } else {
    let parsed;
    try {
      parsed = new URL(cleaned);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') return null;

    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length < 2) return null;
    if (!allowSubpaths && segments.length > 2) return null;
    if (allowSubpaths && segments.length > 2) {
      const sub = segments[2].toLowerCase();
      if (!['branches', 'tree', 'pull', 'issues', 'commit', 'releases'].includes(sub)) {
        return null;
      }
    }
    owner = segments[0];
    repo = segments[1];
  }

  repo = repo.replace(/\.git$/i, '');
  if (
    !owner ||
    !repo ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..' ||
    repo.toLowerCase() === '.github' ||
    !OWNER_SEGMENT_RE.test(owner) ||
    !REPO_SEGMENT_RE.test(repo)
  ) {
    return null;
  }

  const fullName = `${owner}/${repo}`;
  return {
    owner,
    repo,
    fullName,
    repositoryUrl: `https://github.com/${fullName}`,
  };
}

/**
 * Extracts a GitHub organization/owner login from an org or repo URL.
 * @param {string} rawUrl
 * @returns {string | null}
 */
export function extractGitHubOrgFromUrl(rawUrl) {
  const cleaned = cleanUrlString(rawUrl);
  if (!cleaned) return null;
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return null;
  }
  if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') return null;
  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length === 0) return null;
  const owner = segments[0];
  if (!OWNER_SEGMENT_RE.test(owner) || owner.toLowerCase() === 'orgs' || owner.toLowerCase() === 'topics') {
    return null;
  }
  return owner;
}

/**
 * Validates that a verification timestamp is a concrete date or ISO string (not empty/NaN).
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidVerificationTimestamp(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(trimmed)) {
    return false;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) && ms >= MIN_VERIFIED_EPOCH_MS;
}

function normalizeProgramNameKey(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function parseProgramYear(rawYear) {
  const n = Number(rawYear);
  if (!Number.isInteger(n) || n < 2000 || n > 2100) return null;
  return n;
}

function sanitizeOfficialSource(rawUrl) {
  const safe = sanitizeExternalUrl(rawUrl, '');
  if (!safe) return '';
  try {
    const parsed = new URL(safe);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? safe : '';
  } catch {
    return '';
  }
}

/**
 * Validates a program-repository association record strictly against required provenance fields
 * and optional expected program name / year. Never approves unverified or year-mismatched records
 * as official participation.
 * @param {object} raw
 * @param {{ expectedProgramName?: string | null, expectedProgramYear?: number | null, allowSubpaths?: boolean }} [options]
 */
export function validateProgramRepoRecord(
  raw,
  { expectedProgramName = null, expectedProgramYear = null, allowSubpaths = false } = {}
) {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, reason: 'INVALID_RECORD', errors: ['Record must be an object.'], record: null };
  }

  const errors = [];
  const programName = typeof raw.programName === 'string' ? raw.programName.trim() : '';
  const programYear = parseProgramYear(raw.programYear);
  const organizationName = typeof raw.organizationName === 'string' ? raw.organizationName.trim() : '';
  const parsedRepo =
    normalizeGitHubRepoUrl(raw.repositoryUrl, { allowSubpaths }) ||
    (raw.fullName ? normalizeGitHubRepoUrl(raw.fullName, { allowShorthand: true }) : null);
  const officialSourceUrl = sanitizeOfficialSource(raw.officialSourceUrl);
  const rawStatus = typeof raw.verificationStatus === 'string' ? raw.verificationStatus.trim() : '';
  const statusValid = Object.values(VERIFICATION_STATUS).includes(rawStatus);
  const lastVerified = typeof raw.lastVerified === 'string' ? raw.lastVerified.trim() : '';
  const timestampValid = isValidVerificationTimestamp(lastVerified);

  if (!programName) errors.push('Missing program name.');
  if (!programYear) errors.push('Missing or invalid program year.');
  if (!organizationName) errors.push('Missing organization name.');
  if (!parsedRepo) errors.push('Missing or invalid GitHub repository URL.');
  if (!statusValid) errors.push('Invalid verification status.');

  if (expectedProgramYear !== null && expectedProgramYear !== undefined) {
    const expectedYearNum = parseProgramYear(expectedProgramYear);
    if (!expectedYearNum || programYear !== expectedYearNum) {
      return {
        ok: false,
        reason: 'PROGRAM_YEAR_MISMATCH',
        errors: [...errors, `Program year ${programYear ?? 'unknown'} does not match expected ${expectedProgramYear}.`],
        record: null,
      };
    }
  }

  if (expectedProgramName) {
    if (normalizeProgramNameKey(programName) !== normalizeProgramNameKey(expectedProgramName)) {
      return {
        ok: false,
        reason: 'PROGRAM_NAME_MISMATCH',
        errors: [...errors, `Program name "${programName}" does not match expected "${expectedProgramName}".`],
        record: null,
      };
    }
  }

  const requiresOfficialEvidence =
    rawStatus === VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING ||
    rawStatus === VERIFICATION_STATUS.ORGANIZATION_REPOSITORY;

  if (requiresOfficialEvidence && !officialSourceUrl) {
    return {
      ok: false,
      reason: 'MISSING_OFFICIAL_SOURCE_URL',
      errors: [...errors, 'Official source URL is required for verified or organization-level participation claims.'],
      record: null,
    };
  }

  if (requiresOfficialEvidence && !timestampValid) {
    return {
      ok: false,
      reason: 'MISSING_VERIFICATION_TIMESTAMP',
      errors: [...errors, 'Valid lastVerified timestamp is required for verified or organization-level claims.'],
      record: null,
    };
  }

  if (errors.length > 0) {
    return {
      ok: false,
      reason: 'INVALID_ASSOCIATION_FIELDS',
      errors,
      record: null,
    };
  }

  return {
    ok: true,
    reason: null,
    errors: [],
    record: {
      ...raw,
      programName,
      programYear,
      organizationName,
      fullName: parsedRepo.fullName,
      owner: parsedRepo.owner,
      repo: parsedRepo.repo,
      repositoryUrl: parsedRepo.repositoryUrl,
      officialSourceUrl: officialSourceUrl || null,
      verificationStatus: rawStatus,
      lastVerified: timestampValid ? lastVerified : null,
    },
  };
}

/**
 * Fail-closed sanitizer: never promotes or keeps an unverified association as
 * `OFFICIALLY_PARTICIPATING` or `ORGANIZATION_REPOSITORY`.
 * - Rejects (`null`) records with invalid repository URLs or program/year mismatches.
 * - Downgrades records lacking an official source URL or verification timestamp to `COMMUNITY_DISCOVERY`.
 * @param {object} raw
 * @param {{ expectedProgramName?: string | null, expectedProgramYear?: number | null, allowSubpaths?: boolean }} [options]
 */
export function enforceStrictRepoStatus(
  raw,
  { expectedProgramName = null, expectedProgramYear = null, allowSubpaths = false } = {}
) {
  const checked = validateProgramRepoRecord(raw, {
    expectedProgramName,
    expectedProgramYear,
    allowSubpaths,
  });
  if (checked.ok) {
    return checked.record;
  }

  if (
    checked.reason === 'PROGRAM_YEAR_MISMATCH' ||
    checked.reason === 'PROGRAM_NAME_MISMATCH'
  ) {
    return null;
  }

  const parsedRepo =
    normalizeGitHubRepoUrl(raw?.repositoryUrl, { allowSubpaths }) ||
    (raw?.fullName ? normalizeGitHubRepoUrl(raw.fullName, { allowShorthand: true }) : null);
  const programName = typeof raw?.programName === 'string' ? raw.programName.trim() : '';
  const programYear = parseProgramYear(raw?.programYear);
  if (!parsedRepo || !programName || !programYear) {
    return null;
  }

  const lastVerified =
    typeof raw?.lastVerified === 'string' && isValidVerificationTimestamp(raw.lastVerified)
      ? raw.lastVerified.trim()
      : null;

  return {
    ...raw,
    programName,
    programYear,
    organizationName:
      typeof raw?.organizationName === 'string' && raw.organizationName.trim()
        ? raw.organizationName.trim()
        : parsedRepo.owner,
    fullName: parsedRepo.fullName,
    owner: parsedRepo.owner,
    repo: parsedRepo.repo,
    repositoryUrl: parsedRepo.repositoryUrl,
    officialSourceUrl: null,
    verificationStatus: VERIFICATION_STATUS.COMMUNITY_DISCOVERY,
    lastVerified,
    downgradedFrom: raw?.verificationStatus || null,
    downgradeReason: checked.reason,
  };
}

/**
 * Validates and deduplicates program-repository records deterministically by
 * `(programName, programYear, canonical fullName)`.
 * Higher-trust verified status wins only among valid records for the same program/year.
 * @param {Array<object>} records
 * @param {{ expectedProgramName?: string | null, expectedProgramYear?: number | null, allowSubpaths?: boolean }} [options]
 */
export function deduplicateProgramRepos(
  records = [],
  { expectedProgramName = null, expectedProgramYear = null, allowSubpaths = false } = {}
) {
  const byKey = new Map();

  for (const raw of Array.isArray(records) ? records : []) {
    const clean = enforceStrictRepoStatus(raw, {
      expectedProgramName,
      expectedProgramYear,
      allowSubpaths,
    });
    if (!clean) continue;

    const dedupeKey = `${normalizeProgramNameKey(clean.programName)}::${clean.programYear}::${clean.fullName.toLowerCase()}`;
    const existing = byKey.get(dedupeKey);
    if (!existing) {
      byKey.set(dedupeKey, clean);
      continue;
    }

    const currPri = VERIFICATION_STATUS_META[clean.verificationStatus]?.priority || 0;
    const prevPri = VERIFICATION_STATUS_META[existing.verificationStatus]?.priority || 0;
    if (currPri > prevPri) {
      byKey.set(dedupeKey, clean);
    } else if (currPri === prevPri) {
      const currMs = clean.lastVerified ? Date.parse(clean.lastVerified) : 0;
      const prevMs = existing.lastVerified ? Date.parse(existing.lastVerified) : 0;
      if (currMs > prevMs) {
        byKey.set(dedupeKey, clean);
      }
    }
  }

  return Array.from(byKey.values());
}

/**
 * Classifies a live `/api/hub/repos` GitHub search result against the active program's
 * year-scoped official directory. Never uses GitHub search results alone as proof of
 * official participation.
 * @param {object} hubItem
 * @param {{ program?: object | null, directory?: object | null, activeOrg?: object | null, searchedAt?: string | null }} [context]
 */
export function classifyLiveSearchRepo(
  hubItem,
  { program = null, directory = null, activeOrg = null, searchedAt = null } = {}
) {
  const parsedRepo =
    normalizeGitHubRepoUrl(hubItem?.htmlUrl) ||
    normalizeGitHubRepoUrl(hubItem?.fullName, { allowShorthand: true });
  if (!parsedRepo) return null;

  const programName = String(program?.programDisplayName || program?.shortName || program?.name || 'Open Source Program').replace(/\s+\d{4}$/, '').trim();
  const programYear = parseProgramYear(program?.year ?? program?.edition?.year);
  const searchedTimestamp = isValidVerificationTimestamp(searchedAt) ? searchedAt.trim() : null;

  const dirYear = parseProgramYear(directory?.cohortYear ?? directory?.year ?? directory?.cohort);
  const directoryMatchesYear = Boolean(
    directory &&
      directory.directoryAvailable === true &&
      programYear &&
      dirYear === programYear
  );

  if (directoryMatchesYear) {
    const orgs = Array.isArray(directory.organizations) ? directory.organizations : [];
    const targetFullLower = parsedRepo.fullName.toLowerCase();
    const targetOwnerLower = parsedRepo.owner.toLowerCase();

    // 1. Check whether this exact repository appears as OFFICIALLY_PARTICIPATING in this year's official directory
    for (const org of orgs) {
      for (const repo of org.representativeRepos || []) {
        if (String(repo.fullName || '').toLowerCase() !== targetFullLower) continue;
        const validated = validateProgramRepoRecord(
          {
            programName: repo.programName || programName,
            programYear: repo.programYear ?? programYear,
            organizationName: repo.organizationName || org.name,
            repositoryUrl: repo.repositoryUrl || `https://github.com/${repo.fullName}`,
            officialSourceUrl: repo.officialSourceUrl || org.sourceUrl,
            verificationStatus: repo.verificationStatus,
            lastVerified: repo.lastVerified || directory.lastUpdated,
          },
          { expectedProgramName: programName, expectedProgramYear: programYear }
        );
        if (validated.ok && validated.record.verificationStatus === VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING) {
          return {
            ...validated.record,
            evidenceNote:
              repo.evidenceNote ||
              `Explicitly confirmed in official ${programName} ${programYear} directory.`,
          };
        }
      }
    }

    // 2. Check whether repository owner matches an officially participating organization in this year's directory
    const matchingOrg =
      (activeOrg &&
        String(activeOrg.githubOrg || '').toLowerCase() === targetOwnerLower &&
        orgs.some((o) => o.id === activeOrg.id)
        ? activeOrg
        : null) ||
      orgs.find((o) => String(o.githubOrg || '').toLowerCase() === targetOwnerLower);

    if (matchingOrg) {
      const orgValidated = validateProgramRepoRecord(
        {
          programName,
          programYear,
          organizationName: matchingOrg.name,
          repositoryUrl: parsedRepo.repositoryUrl,
          officialSourceUrl: matchingOrg.sourceUrl || directory.officialDirectoryUrl,
          verificationStatus: VERIFICATION_STATUS.ORGANIZATION_REPOSITORY,
          lastVerified: matchingOrg.lastVerified || directory.lastUpdated,
        },
        { expectedProgramName: programName, expectedProgramYear: programYear }
      );
      if (orgValidated.ok) {
        return {
          ...orgValidated.record,
          evidenceNote: `Owned by ${matchingOrg.name} (${programName} ${programYear} participating org). Individual project participation is unconfirmed; check the official program source.`,
        };
      }
    }
  }

  // 3. Default: GitHub Search result without verified program association
  return {
    programName,
    programYear: programYear || new Date().getUTCFullYear(),
    organizationName: parsedRepo.owner,
    fullName: parsedRepo.fullName,
    owner: parsedRepo.owner,
    repo: parsedRepo.repo,
    repositoryUrl: parsedRepo.repositoryUrl,
    officialSourceUrl: null,
    verificationStatus: VERIFICATION_STATUS.COMMUNITY_DISCOVERY,
    lastVerified: searchedTimestamp,
    evidenceNote: program?.hubTopicFallback
      ? `GitHub "${program.hubTopicFallback}" topic tag is maintainer-applied and NOT verified by an official program directory.`
      : `GitHub Search keyword match only (${programName} ${programYear || ''}); NOT verified as an official program participant.`.trim(),
  };
}
