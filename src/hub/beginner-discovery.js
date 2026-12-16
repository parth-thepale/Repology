/**
 * GSoC & GSSoC Beginner-First Discovery Evaluators & Local Pin Store.
 * Strictly deterministic (zero AI/LLM), scoped ONLY to GSoC and GSSoC.
 * Never invents student intake counts, mentor friendliness, README quality,
 * or exact issue file counts; missing fields stay explicitly unavailable.
 */

import { VERIFICATION_STATUS } from './program-verification.js';
import { sanitizeExternalUrl } from '../core/formatters.js';
import { evaluateOrgDocumentation } from './org-intelligence.js';

export const BEGINNER_PIN_STORAGE_KEY = 'repology_beginner_pins_v1';
export const MAX_BEGINNER_PINS = 50;

export const ORG_DIFFICULTY_LEVELS = Object.freeze({
  EASY: 'Easy',
  MEDIUM: 'Medium',
  HARD: 'Hard',
  INSUFFICIENT: 'Insufficient Information',
});

export const ASSESSMENT_CONFIDENCE = Object.freeze({
  VERIFIED: 'Verified',
  ESTIMATED: 'Estimated',
  INSUFFICIENT: 'Insufficient Information',
});

export const BEGINNER_SUITABILITY = Object.freeze({
  SUITABLE: 'Suitable',
  REVIEW_NEEDED: 'Review Needed',
  NOT_SUITABLE: 'Not Suitable',
});

export const INTAKE_STATUS = Object.freeze({
  VERIFIED: 'VERIFIED',
  HISTORICAL: 'HISTORICAL',
  UNAVAILABLE: 'UNAVAILABLE',
  NOT_PUBLISHED: 'NOT_PUBLISHED',
  ESTIMATED: 'ESTIMATED',
});

export const SEASON_STATUS = Object.freeze({
  CURRENT: 'CURRENT',
  HISTORICAL: 'HISTORICAL',
  ANNOUNCED: 'ANNOUNCED',
  NOT_PUBLISHED: 'NOT_PUBLISHED',
  UNAVAILABLE: 'UNAVAILABLE',
  SOURCE_ERROR: 'SOURCE_ERROR',
});

export const ISSUE_FRESHNESS = Object.freeze({
  FRESH: 'Fresh',
  AGING: 'Aging',
  STALE: 'Stale',
  UNKNOWN: 'Unknown',
});

export const ISSUE_FRESHNESS_THRESHOLDS = Object.freeze({
  FRESH_MAX_DAYS: 30,
  AGING_MAX_DAYS: 90,
});

export const ISSUE_DUPLICATE_STATUS = Object.freeze({
  NONE: 'None detected',
  VERIFIED_DUPLICATE: 'Duplicate',
  LIKELY_DUPLICATE: 'Likely Duplicate',
  RELATED: 'Related Issue',
});

/**
 * Maps existing directory + freshness manifest metadata into canonical Batch 3 season display
 * states without mutating underlying verification enums or freshness strings.
 */
export function classifySeasonStatus({
  directory = null,
  freshnessMeta = null,
  programKey = '',
  year = 2026,
  currentYear = CURRENT_PROGRAM_SEASON_YEAR,
} = {}) {
  const numYear = Number(year);
  const numCurrentYear = Number(currentYear);
  const isPriorSeason = numYear < numCurrentYear;
  const programLabel = programKey === 'gsoc' ? `GSoC ${numYear}` : programKey === 'gssoc' ? `GSSoC ${numYear}` : String(numYear);
  const lastVerified = freshnessMeta?.lastVerified || directory?.lastVerified || directory?.lastUpdated || null;
  const expectedPublicationDate = directory?.expectedPublicationDate || null;
  const officialDirectoryUrl = sanitizeExternalUrl(directory?.officialDirectoryUrl || '', '');
  const sourceUrls = Array.isArray(freshnessMeta?.sourceUrls)
    ? freshnessMeta.sourceUrls.map((u) => sanitizeExternalUrl(u, '')).filter(Boolean)
    : officialDirectoryUrl
      ? [officialDirectoryUrl]
      : [];
  const primarySourceUrl = officialDirectoryUrl || sourceUrls[0] || '';

  // 1. Official source error or invalid directory shape
  if (
    freshnessMeta?.freshnessState === 'refresh-failed' ||
    Boolean(freshnessMeta?.lastRefreshError) ||
    (directory && directory.organizations !== undefined && !Array.isArray(directory.organizations))
  ) {
    const errMsg =
      typeof freshnessMeta?.lastRefreshError === 'string'
        ? freshnessMeta.lastRefreshError
        : freshnessMeta?.lastRefreshError?.message || 'Official source failed or returned invalid directory data.';
    return Object.freeze({
      programKey,
      year: numYear,
      programLabel,
      status: SEASON_STATUS.SOURCE_ERROR,
      lastVerified,
      expectedPublicationDate,
      sourceUrl: primarySourceUrl,
      orgCount: 0,
      reason: `${programLabel} official source error: ${errMsg}`,
    });
  }

  // 2. Missing directory / unverifiable source
  if (!directory || typeof directory !== 'object') {
    return Object.freeze({
      programKey,
      year: numYear,
      programLabel,
      status: SEASON_STATUS.UNAVAILABLE,
      lastVerified,
      expectedPublicationDate: null,
      sourceUrl: primarySourceUrl,
      orgCount: 0,
      reason: `${programLabel} official directory source could not be verified or is unavailable.`,
    });
  }

  const orgCount = Array.isArray(directory.organizations) ? directory.organizations.length : 0;

  // 3. Prior seasons stay strictly HISTORICAL (never leak into CURRENT)
  if (isPriorSeason) {
    if (orgCount > 0 || (directory.directoryAvailable && directory.totalKnownOrgs > 0)) {
      return Object.freeze({
        programKey,
        year: numYear,
        programLabel,
        status: SEASON_STATUS.HISTORICAL,
        lastVerified,
        expectedPublicationDate,
        sourceUrl: primarySourceUrl,
        orgCount,
        reason: `Verified historical snapshot for ${programLabel}. Does not confirm ${numCurrentYear} participation.`,
      });
    }
    return Object.freeze({
      programKey,
      year: numYear,
      programLabel,
      status:
        freshnessMeta?.freshnessState === 'source-unavailable'
          ? SEASON_STATUS.UNAVAILABLE
          : SEASON_STATUS.NOT_PUBLISHED,
      lastVerified,
      expectedPublicationDate,
      sourceUrl: primarySourceUrl,
      orgCount: 0,
      reason: `No verified ${programLabel} participation list is available.`,
    });
  }

  // 4. Current/active season classification
  if (
    directory.directoryAvailable &&
    orgCount > 0 &&
    freshnessMeta?.freshnessState !== 'source-unavailable' &&
    freshnessMeta?.freshnessState !== 'not-yet-published'
  ) {
    return Object.freeze({
      programKey,
      year: numYear,
      programLabel,
      status: SEASON_STATUS.CURRENT,
      lastVerified,
      expectedPublicationDate,
      sourceUrl: primarySourceUrl,
      orgCount,
      reason: `Verified ${programLabel} participant roster available (${orgCount} listed).`,
    });
  }

  if (expectedPublicationDate) {
    const pubDate = String(expectedPublicationDate).slice(0, 10);
    return Object.freeze({
      programKey,
      year: numYear,
      programLabel,
      status: SEASON_STATUS.ANNOUNCED,
      lastVerified,
      expectedPublicationDate,
      sourceUrl: primarySourceUrl,
      orgCount: 0,
      reason: `${programLabel} is officially announced (expected org publication: ${pubDate}); participation data is not published yet.`,
    });
  }

  if (
    freshnessMeta?.freshnessState === 'not-yet-published' ||
    /not yet been announced|not published|not yet published/i.test(
      `${directory.completenessNote || ''} ${freshnessMeta?.statusNote || ''}`
    )
  ) {
    return Object.freeze({
      programKey,
      year: numYear,
      programLabel,
      status: SEASON_STATUS.NOT_PUBLISHED,
      lastVerified,
      expectedPublicationDate: null,
      sourceUrl: primarySourceUrl,
      orgCount: 0,
      reason:
        freshnessMeta?.statusNote ||
        `${programLabel} official source has not published participation data yet.`,
    });
  }

  return Object.freeze({
    programKey,
    year: numYear,
    programLabel,
    status: SEASON_STATUS.UNAVAILABLE,
    lastVerified,
    expectedPublicationDate: null,
    sourceUrl: primarySourceUrl,
    orgCount: 0,
    reason:
      freshnessMeta?.statusNote ||
      `${programLabel} official source could not be verified.`,
  });
}

/**
 * Returns per-program season summaries for GSoC and/or GSSoC without modifying snapshots or making API calls.
 */
export function getBeginnerSeasonSummary({
  program = 'all',
  year = 2026,
  currentYear = CURRENT_PROGRAM_SEASON_YEAR,
  getDirectory,
  getFreshnessMeta = null,
} = {}) {
  const numYear = Number(year);
  if (numYear !== 2026 && numYear !== 2027) return [];
  const keys = program === 'gsoc' || program === 'gssoc' ? [program] : ['gsoc', 'gssoc'];
  return keys.map((programKey) => {
    const programId = `${programKey}-${numYear}`;
    const directory = typeof getDirectory === 'function' ? getDirectory(programId) : null;
    const freshnessMeta = typeof getFreshnessMeta === 'function' ? getFreshnessMeta(programId) : null;
    return classifySeasonStatus({ directory, freshnessMeta, programKey, year: numYear, currentYear });
  });
}

const OFFICIAL_PROGRAM_HOSTS = Object.freeze({
  gsoc: new Set([
    'summerofcode.withgoogle.com',
    'opensource.googleblog.com',
    'opensource.google',
    'developers.google.com',
    'www.google-melange.com',
  ]),
  gssoc: new Set([
    'gssoc.girlscript.org',
    'girlscript.tech',
    'www.girlscript.tech',
    'gssoc.tech',
    'www.gssoc.tech',
  ]),
});

const GSOC_DEFAULT_DIR_URL = 'https://summerofcode.withgoogle.com/programs/';
const GSSOC_DEFAULT_DIR_URL = 'https://gssoc.girlscript.org/projects';
const CURRENT_PROGRAM_SEASON_YEAR = 2027;

const MAX_BODY_SCAN_CHARS = 20_000;

function isArchivedProjectUrlForYear(urlStr, year) {
  if (typeof urlStr !== 'string') return false;
  const match = urlStr.match(/\/archive\/(\d{4})\/projects\//i);
  return Boolean(match && Number(match[1]) === Number(year));
}

function isOfficialProgramSourceUrl(urlStr, programKey) {
  const safe = sanitizeExternalUrl(urlStr, '');
  if (!safe || !safe.startsWith('https://')) return false;
  const allowedHosts = OFFICIAL_PROGRAM_HOSTS[programKey];
  if (!allowedHosts) return false;
  try {
    const host = new URL(safe).hostname.toLowerCase().replace(/\.$/, '');
    return allowedHosts.has(host);
  } catch {
    return false;
  }
}

function sanitizeOfficialIntakeRecord(record, { programKey, entryYear, currentYear, fieldLabel, defaultSourceUrl, defaultSourceLabel, defaultMissingStatus, defaultMissingDetail }) {
  const fallback = Object.freeze({
    label: fieldLabel,
    value: null,
    displayValue: defaultMissingStatus === INTAKE_STATUS.NOT_PUBLISHED ? 'Not published' : 'Unavailable',
    status: defaultMissingStatus,
    year: entryYear,
    sourceUrl: sanitizeExternalUrl(defaultSourceUrl || '', ''),
    sourceLabel: defaultSourceLabel,
    detail: defaultMissingDetail,
  });

  if (!record || typeof record !== 'object') {
    return { field: fallback, rejected: null };
  }

  const rawStatus = String(record.status || '').toUpperCase();
  const recordYear = Number.isInteger(Number(record.year)) ? Number(record.year) : null;
  const safeUrl = sanitizeExternalUrl(record.sourceUrl || '', '');
  const isOfficial = isOfficialProgramSourceUrl(safeUrl, programKey);
  const sourceLabel =
    typeof record.sourceLabel === 'string' && record.sourceLabel.trim()
      ? record.sourceLabel.trim().slice(0, 100)
      : isOfficial
        ? `Official ${programKey.toUpperCase()} source`
        : 'Unverified source';

  // Future-season records never contaminate an earlier season entry
  if (recordYear !== null && recordYear > entryYear) {
    return {
      field: fallback,
      rejected: {
        field: fieldLabel,
        reason: `Rejected ${recordYear} record from ${entryYear} season entry (year mismatch).`,
      },
    };
  }

  // Handle explicit official NOT_PUBLISHED status
  if (rawStatus === INTAKE_STATUS.NOT_PUBLISHED) {
    if (!isOfficial) {
      return {
        field: fallback,
        rejected: {
          field: fieldLabel,
          reason: 'Rejected unverified source for NOT_PUBLISHED status.',
        },
      };
    }
    return {
      field: Object.freeze({
        label: fieldLabel,
        value: null,
        displayValue: 'Not published',
        status: INTAKE_STATUS.NOT_PUBLISHED,
        year: recordYear ?? entryYear,
        sourceUrl: safeUrl,
        sourceLabel,
        detail:
          typeof record.detail === 'string' && record.detail.trim()
            ? record.detail.trim().slice(0, 260)
            : `Official source has not published ${fieldLabel.toLowerCase()} for ${recordYear ?? entryYear}.`,
      }),
      rejected: null,
    };
  }

  // Validate explicitly marked estimate (never shown as an actual verified figure)
  if (rawStatus === INTAKE_STATUS.ESTIMATED) {
    const count = record.count;
    const explanation = typeof record.detail === 'string' ? record.detail.trim() : '';
    if (
      typeof count !== 'number' ||
      !Number.isFinite(count) ||
      count < 0 ||
      !explanation ||
      !safeUrl.startsWith('https://')
    ) {
      return {
        field: fallback,
        rejected: {
          field: fieldLabel,
          reason: 'Rejected incomplete estimate (requires numeric count, HTTPS source, and explanation).',
        },
      };
    }
    const targetYear = recordYear ?? entryYear;
    return {
      field: Object.freeze({
        label: fieldLabel,
        value: Math.round(count),
        displayValue: `Estimate: ~${Math.round(count)} (${targetYear}, not actual intake)`,
        status: INTAKE_STATUS.ESTIMATED,
        year: targetYear,
        sourceUrl: safeUrl,
        sourceLabel,
        detail: explanation.slice(0, 260),
      }),
      rejected: null,
    };
  }

  // Strict check for actual numeric counts: MUST have valid HTTPS official source & exact/prior year
  const rawCount = record.count;
  const hasValidCount = typeof rawCount === 'number' && Number.isSafeInteger(rawCount) && rawCount >= 0;
  if (!hasValidCount) {
    return {
      field: fallback,
      rejected: record.count !== undefined && record.count !== null
        ? { field: fieldLabel, reason: 'Rejected non-integer or negative intake count.' }
        : null,
    };
  }
  if (!isOfficial) {
    return {
      field: fallback,
      rejected: {
        field: fieldLabel,
        reason: safeUrl
          ? `Rejected unverified third-party claim (${getIdeasHost(safeUrl) || 'non-official host'}).`
          : 'Rejected claim without a valid HTTPS official source URL.',
      },
    };
  }
  if (recordYear === null) {
    return {
      field: fallback,
      rejected: {
        field: fieldLabel,
        reason: 'Rejected official intake claim without an explicit program year.',
      },
    };
  }

  const isHistoricalSeason = recordYear < entryYear || recordYear < currentYear;
  const status = isHistoricalSeason ? INTAKE_STATUS.HISTORICAL : INTAKE_STATUS.VERIFIED;
  const unit = fieldLabel.toLowerCase().includes('slot')
    ? rawCount === 1 ? 'slot' : 'slots'
    : rawCount === 1 ? 'student' : 'students';
  const yearNote = recordYear < entryYear ? `from ${recordYear} · prior season` : `${recordYear}`;

  return {
    field: Object.freeze({
      label: fieldLabel,
      value: rawCount,
      displayValue: `${rawCount} ${unit} (${yearNote})`,
      status,
      year: recordYear,
      sourceUrl: safeUrl,
      sourceLabel,
      detail:
        typeof record.detail === 'string' && record.detail.trim()
          ? record.detail.trim().slice(0, 260)
          : status === INTAKE_STATUS.HISTORICAL
            ? `Verified from official ${programKey.toUpperCase()} ${recordYear} records (historical season, not a current-season guarantee).`
            : `Verified from official ${programKey.toUpperCase()} ${recordYear} source.`,
    }),
    rejected: null,
  };
}

const HARD_DOMAIN_RE =
  /\b(kernel|compiler|llvm|gcc|ebpf|fuzzing|fuzzer|cuda|gpu|quantum|genomics|biosignal|neuroscience|virtualization|hypervisor|filesystem|rtos|embedded|robotics|cryptography|zero[- ]knowledge|zkp|distributed consensus|paxos|raft|ray[- ]tracing|cad|mesh|solver|dsp|fpga|verilog|vhdl|firmware|bootloader|networking stack|packet|debugger|profiler|runtime|garbage collector|vm|bytecode|wasm|transpiler|static analysis|cfd|fluid)\b/i;

const BEGINNER_FRIENDLY_DOMAIN_RE =
  /\b(website|docs?|documentation|blog|portal|dashboard|tutorial|guide|learning|education|student|campus|beginner|quiz|flashcard|tracker|todo|portfolio|ui library|css|theme|markdown|static site|starter|beginner[- ]friendly)\b/i;

const EASY_LANGS = new Set(['javascript', 'python', 'html', 'css', 'markdown']);
const MEDIUM_LANGS = new Set(['typescript', 'java', 'kotlin', 'go', 'ruby', 'php', 'dart', 'swift', 'c#', 'shell']);
const SYSTEMS_LANGS = new Set(['c', 'c++', 'rust', 'assembly', 'zig', 'haskell', 'ocaml', 'fortran']);

const CANONICAL_GFI_LABELS = new Set(['good first issue', 'good-first-issue']);
const OTHER_BEGINNER_LABELS = new Set([
  'first-timers-only',
  'first timers only',
  'good first bug',
  'good-first-bug',
  'starter-issue',
  'beginner',
  'beginner-friendly',
  'easy',
]);

const DRAFT_LABELS = new Set([
  'draft',
  'wip',
  'work in progress',
  'work-in-progress',
  'do not merge',
  'do-not-merge',
]);

const DUPLICATE_REF_RE =
  /\b(?:duplicate(?:\s+of)?|dup(?:\s+of)?|superseded\s+by|closed\s+in\s+favor\s+of|same\s+as|replaced\s+by)\s*:?\s*(?:https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/issues\/(\d+)|(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+))/gi;
const RELATED_REF_RE =
  /\b(?:related\s+(?:to|issue)|see(?:\s+also)?|follow[- ]?up\s+(?:to|of|from)|split\s+from|part\s+of|tracked\s+in)\s*:?\s*(?:https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/issues\/(\d+)|(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+))/gi;
const TITLE_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'into', 'is', 'it',
  'of', 'on', 'or', 'the', 'this', 'to', 'with', 'fix', 'add', 'update', 'improve', 'support',
  'handle', 'make', 'allow', 'issue', 'bug', 'feature', 'enhancement', 'wip', 'draft',
]);

const BLOCKER_LABELS = new Set([
  'blocked',
  'on hold',
  'on-hold',
  'wontfix',
  'won\'t fix',
  'duplicate',
  'invalid',
  'stale',
  'epic',
  'rfc',
  'tracking',
  'meta',
  'breaking change',
  'breaking-change',
  'needs discussion',
  'needs-discussion',
]);

const CONCRETE_SMALL_SCOPE_RE =
  /\b(typo|typos|spelling|broken link|dead link|404 link|alt text|aria[- ]label|license header|missing license|formatting|prettier|eslint|wording|copyright year|missing docstring|favicon|broken badge)\b/i;
const DOC_TARGET_TITLE_RE =
  /\b(typo|typos|spelling|broken link|dead link|404|grammar|wording|badge|alt text|formatting|readme\b|docs\/[\w./-]+\.(?:md|mdx|rst|txt))\b/i;
const DOC_ONLY_VERB_RE =
  /\b(typo|typos|spelling|broken link|dead link|404|grammar|wording|alt text|formatting|readme|docs?|documentation|docstring)\b/i;
const NON_DOC_CODE_TARGET_RE =
  /\b(login|auth|middleware|handler|helper|service|controller|router|api|endpoint|database|db|sql|schema|cache|state|store|query|worker|server|backend|client|engine|pipeline|runtime|hook|component|function|class|module|algorithm|logic)\b/i;
const DOC_FILE_EXT_RE = /\.(?:md|mdx|rst|txt|adoc)$/i;
const FOCUSED_UI_TEST_RE =
  /\b(unit test|add test|test case|missing test|coverage|badge|icon|button|dark mode|contrast|css|style|spacing|alignment|responsive|mobile|label|checkbox|dropdown|validation message|empty state|pagination|tooltip)\b/i;

const BODY_COMPLEXITY_RULES = [
  { label: 'Architecture / refactor', severity: 'high', re: /\b(refactor(?:ing|ed)?|rewrite|re-?architect(?:ure)?|redesign|architecture change|major overhaul|decoupl(?:e|ing)|state machine redesign|cross[- ]cutting)\b/i },
  { label: 'Concurrency / async', severity: 'high', re: /\b(race condition|deadlock|concurren(?:cy|t)|multi-?thread(?:ed|ing)?|thread[- ]safe|mutex|lock contention|async race|worker threads?|event loop blocking)\b/i },
  { label: 'Security / auth', severity: 'high', re: /\b(security|vulnerabilit(?:y|ies)|xss|csrf|ssrf|sqli|sql injection|rce|cve-\d+|authentication|oauth|jwt|token rotation|encryption|cryptograph(?:y|ic)|privilege escalation|access control|authz|authn|rbac|permissions? model)\b/i },
  { label: 'Database / schema migration', severity: 'high', re: /\b(schema migration|database migration|db migration|alter table|backfill|data migration|zero[- ]downtime|index rebuild|query plan|sql schema|foreign key migration|orm migration)\b/i },
  { label: 'Performance / memory', severity: 'high', re: /\b(memory leak|heap snapshot|garbage collect(?:or|ion)|profiling|profiler|benchmark(?:ing|s)?|latency regression|perf(?:ormance)? regression|cpu bottleneck|frame drop|high memory)\b/i },
  { label: 'Systems / compiler / runtime', severity: 'high', re: /\b(kernel|compiler|llvm|gcc|ebpf|bytecode|wasm|webassembly|transpiler|lexer|parser|ast transform|syscall|firmware|bootloader|hypervisor|segfault|use-after-free|buffer overflow)\b/i },
  { label: 'Protocol / distributed', severity: 'high', re: /\b(distributed consensus|raft|paxos|grpc|websocket protocol|wire protocol|replication|sharding|leader election|idempotenc(?:y|e)|eventual consistency|network stack|packet parsing)\b/i },
  { label: 'API / breaking change', severity: 'high', re: /\b(breaking change|backward(?:s)? compat(?:ibility|ible)|public api change|deprecat(?:e|ing) api|major version|v2 api|contract change|abi break)\b/i },
  { label: 'CI / build / infra', severity: 'moderate', re: /\b(webpack|rollup|vite config|build pipeline|bundler|docker(?:file)?|kubernetes|k8s|helm chart|terraform|ci\/cd pipeline|release pipeline|monorepo build)\b/i },
  { label: 'Dependency upgrade', severity: 'moderate', re: /\b(major upgrade|upgrade major|bump(?:ing)?\s+(?:dependency|dependencies|package|packages|react|vue|angular|node|python|django|webpack|vite|typescript|eslint|jest|vitest)|migrate\s+from\s+\S+\s+to\s+\S+|lockfile conflict|dependency upgrade|breaking dependency)\b/i },
  { label: 'State / caching', severity: 'moderate', re: /\b(cache invalidation|stale cache|state sync|hydration mismatch|distributed cache|session storage|transaction rollback)\b/i },
];

const COMPLEX_TITLE_EXTRA_RE = /\b(epic|rfc|multi[- ]repo|multi[- ]package|migration|migrate|flaky)\b/i;
const MULTI_AREA_SCOPE_RE =
  /\b(across\s+(?:multiple|several|all)|multiple\s+(?:files|modules|packages|services|repos(?:itories)?|components|layers)|all\s+packages|every\s+component|monorepo|multi[- ]step|end[- ]to[- ]end|full\s+rewrite|major\s+upgrade|phase\s+\d+|multi[- ]pr)\b/i;
const LARGE_SCOPE_COUNT_RE =
  /\b([5-9]|\d{2,})\+?\s*(?:files?|modules?|packages?|services?|components?|endpoints?|tables?|migrations?|repos(?:itories)?)\b/i;
const MINIMAL_PLACEHOLDER_RE =
  /^(?:tbd|todo|wip|n\/a|none|placeholder|details?\s+tbd|will\s+add\s+details?(?:\s+later)?|coming\s+soon|fix\s+(?:this|it)|please\s+fix|\.+|-+)$/i;
const EXTERNAL_ONLY_REF_RE =
  /\b(?:see|check|ask\s+in|details?\s+(?:in|on)|discussed?\s+(?:in|on)|refer\s+to)\s+(?:slack|discord|zulip|matrix|email|notion|jira|meeting|call|zoom|issue\s*#?\d+|pr\s*#?\d+|thread|comment)/i;
const CLEAR_STEPS_RE =
  /(?:steps to reproduce|acceptance criteria|what to do|how to fix|expected behavior|actual behavior|proposed solution|to reproduce|tasks?:|changes? needed|requirements?:|location:|file:)/i;
const EXPECTED_BEHAVIOR_RE = /\b(expected(?:\s+behavior|\s+output|\s+result)?|should\s+(?:return|render|show|link|throw|ignore|use|be)|instead\s+of|currently\s+)/i;
const CHECKLIST_ITEM_RE = /^\s*[-*]\s+\[[ xX]\]\s+/gm;
const FILE_PATH_RE =
  /(?:^|[\s(`"'[])((?:\.github\/|src\/|api\/|docs\/|test\/|tests\/|packages\/|scripts\/|lib\/|app\/|config\/)?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\.[A-Za-z0-9]{1,8}|(?:README|CONTRIBUTING|CHANGELOG|LICENSE|Dockerfile|Makefile|package\.json|pyproject\.toml|Cargo\.toml|go\.mod|tsconfig\.json)(?:\.[A-Za-z0-9]{1,5})?)(?=$|[\s)`"',:;\]])/g;
const DOC_FILE_TOKEN_RE = /(?:^|[\s(`"'[])(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:md|mdx|rst|txt|adoc)(?=$|[\s)`"',:;\]])/gi;
const BLOCKER_REF_RE =
  /\b(?:blocked\s+by|depends\s+on|waiting\s+(?:on|for)|requires|after)\s+(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#\d+\b/gi;
const EXTERNAL_BLOCKER_PHRASE_RE =
  /\b(blocked\s+by|waiting\s+(?:on|for)\s+(?:upstream|review|design|rfc|pr|issue|decision|maintainer)|needs\s+(?:design|rfc|discussion|decision|consensus|upstream)|cannot\s+start\s+until|once\s+#\d+\s+(?:merges|lands|is\s+merged))\b/i;
const EXPLICIT_PREREQ_RE =
  /\b(prerequisites?|requirements?|familiar(?:ity)?\s+with|knowledge\s+of|experience\s+with|must\s+understand|requires?\s+(?:understanding|knowledge|docker|postgres|redis|local\s+db|api\s+key))\b/i;
const TEST_REQUIREMENT_RE = /\b(test|tests|testing|pytest|vitest|jest|mocha|cypress|playwright|junit|spec|coverage|ci)\b/i;
const BUG_DEBUG_RE = /\b(bug|fix|crash|error|exception|regression|panic|segfault|broken|fails?|failing|issue|timeout|leak|freeze|hang|incorrect|wrong)\b/i;
const COMPLEX_VERB_RE =
  /\b(refactor|rewrite|implement|migrate|debug|patch|upgrade|redesign|reproduce|investigate|optimi[sz]e|architect|modify|change\s+(?:the\s+)?(?:schema|api|protocol|middleware|logic))\b/i;

const SKILL_RULES = [
  { re: /\b(docs?|documentation|readme|typo|spelling|markdown|wiki|guide|changelog|blog)\b/i, skill: 'Markdown / Technical writing' },
  { re: /\b(css|tailwind|scss|style|layout|responsive|mobile|dark mode|spacing|theme)\b/i, skill: 'HTML / CSS' },
  { re: /\b(a11y|accessibility|aria|alt text|keyboard|screen reader|contrast)\b/i, skill: 'Accessibility (HTML / ARIA)' },
  { re: /\b(react|jsx|next\.?js|vite|redux|hooks)\b/i, skill: 'JavaScript / React' },
  { re: /\b(vue|nuxt)\b/i, skill: 'JavaScript / Vue' },
  { re: /\b(typescript|\.ts|tsx|types?|type definition)\b/i, skill: 'TypeScript' },
  { re: /\b(javascript|node\.?js|npm|eslint|prettier)\b/i, skill: 'JavaScript' },
  { re: /\b(python|django|flask|fastapi|pytest|pip|pandas|numpy)\b/i, skill: 'Python' },
  { re: /\b(java|spring|maven|gradle|junit)\b/i, skill: 'Java' },
  { re: /\b(kotlin|android)\b/i, skill: 'Kotlin / Android' },
  { re: /\b(rust|cargo|clippy)\b/i, skill: 'Rust' },
  { re: /\b(c\+\+|cmake|gcc|clang)\b/i, skill: 'C++' },
  { re: /\b(golang|\bgo\b|go\.mod)\b/i, skill: 'Go' },
  { re: /\b(sql|postgres|mysql|sqlite|database|schema|migration)\b/i, skill: 'SQL / Databases' },
  { re: /\b(docker|dockerfile|kubernetes|k8s|helm|github actions|workflow|ci\/cd)\b/i, skill: 'CI / Docker basics' },
  { re: /\b(test|tests|unit test|vitest|jest|pytest|spec)\b/i, skill: 'Writing tests' },
  { re: /\b(pytorch|tensorflow|ml|machine learning|cuda|gpu|model training)\b/i, skill: 'Machine Learning' },
];

function getIdeasHost(urlStr) {
  const safe = sanitizeExternalUrl(urlStr, '');
  if (!safe) return '';
  try {
    return new URL(safe).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function classifyDifficultyBand(score) {
  if (score <= 3) return 'Easy';
  if (score <= 6) return 'Medium';
  return 'Hard';
}

function makeOrgDimension(rating, provenance, summary, detail) {
  return Object.freeze({ rating, provenance, summary, detail });
}

function collectRepoLanguages(orgEntry, analysisData, extraAnalyses = []) {
  const byLower = new Map();
  const add = (lang) => {
    const clean = typeof lang === 'string' ? lang.trim() : '';
    if (!clean) return;
    const key = clean.toLowerCase();
    const prev = byLower.get(key);
    // Preserve existing canonical/capitalized casing over all-lowercase keys
    if (!prev || (prev === prev.toLowerCase() && clean !== clean.toLowerCase())) {
      byLower.set(key, clean);
    }
  };
  for (const l of orgEntry?.languages || []) add(l);
  const inspectOne = (data) => {
    if (!data || typeof data !== 'object') return;
    if (typeof data.metadata?.language === 'string') add(data.metadata.language);
    if (Array.isArray(data.languages)) {
      for (const l of data.languages) add(typeof l === 'string' ? l : l?.name);
    } else if (data.languages && typeof data.languages === 'object') {
      for (const l of Object.keys(data.languages)) add(l);
    }
  };
  inspectOne(analysisData);
  if (Array.isArray(extraAnalyses)) {
    for (const extra of extraAnalyses) inspectOne(extra);
  }
  return [...byLower.values()];
}

function resolveRepoRelationship(orgEntry, rawFullName) {
  const clean = typeof rawFullName === 'string' ? rawFullName.trim() : '';
  const lower = clean.toLowerCase();
  if (!clean || !clean.includes('/')) return null;
  const primaryLower = String(orgEntry?.primaryRepoFullName || '').toLowerCase();
  if (primaryLower && lower === primaryLower) return 'primary';
  const repList = Array.isArray(orgEntry?.representativeRepos) ? orgEntry.representativeRepos : [];
  if (repList.some((r) => String(r?.fullName || '').toLowerCase() === lower)) {
    return 'secondary';
  }
  const ownerLower = lower.split('/')[0];
  const orgOwnerLower = String(orgEntry?.githubOrg || '').trim().toLowerCase();
  if (orgOwnerLower && ownerLower === orgOwnerLower) {
    return 'org-member';
  }
  return null;
}

function isFatalFailedAnalysis(analysisData) {
  if (!analysisData || typeof analysisData !== 'object') return true;
  const treeEntries = Array.isArray(analysisData.treeEntries) ? analysisData.treeEntries : [];
  const hasTree = treeEntries.length > 0 && !analysisData.contentsError && !(analysisData.treeError && treeEntries.length === 0);
  const hasReadme = typeof analysisData.readmeText === 'string' && analysisData.readmeText.trim().length > 0;
  const hasGuides = Array.isArray(analysisData.setupGuides) && analysisData.setupGuides.length > 0;
  const readmeFailed = Boolean(
    analysisData.readmeError && analysisData.readmeError.kind !== 'not-found' && analysisData.readmeError.status !== 404
  );
  return !hasTree && !hasReadme && !hasGuides && Boolean(analysisData.contentsError || analysisData.treeError || readmeFailed);
}

function getAnalysisArchiveStatus(analysisData) {
  if (analysisData?.metadata?.archived === true) return 'archived';
  if (analysisData?.metadata?.archived === false) return 'active';
  return 'unknown';
}

function normalizeInspectedRepoEntries(orgEntry, { analysisData = null, inspectedRepos = null, nowMs = Date.now() }) {
  const candidates = [];
  const seen = new Set();
  const addCandidate = (fullName, data, explicitRole = null) => {
    if (!data || typeof data !== 'object' || isFatalFailedAnalysis(data)) return;
    const rawSlug =
      typeof fullName === 'string' && fullName.includes('/')
        ? fullName.trim()
        : data.owner && data.repo
          ? `${data.owner}/${data.repo}`
          : typeof data.metadata?.full_name === 'string'
            ? data.metadata.full_name
            : '';
    if (!rawSlug) return;
    const key = rawSlug.toLowerCase();
    if (seen.has(key)) return;
    const inferredRole = resolveRepoRelationship(orgEntry, rawSlug);
    const role = explicitRole === 'primary' || explicitRole === 'secondary' || explicitRole === 'org-member'
      ? (inferredRole || explicitRole)
      : inferredRole;
    if (!role) return;
    seen.add(key);

    const docEval = evaluateOrgDocumentation(data, { nowMs });
    const treeEntries = Array.isArray(data.treeEntries) ? data.treeEntries : [];
    const treePaths = treeEntries.map((e) => (typeof e?.path === 'string' ? e.path : '')).filter(Boolean);
    const treeReadable = Boolean(
      !data.contentsError && !(data.treeError && treePaths.length === 0) && (treePaths.length > 0 || data.treeTruncated)
    );
    const prodDeps = Number.isFinite(Number(data.depData?.prodCount)) ? Number(data.depData.prodCount) : null;
    const fileCount = treePaths.length;
    const codebaseRating = !treeReadable
      ? ORG_DIFFICULTY_LEVELS.INSUFFICIENT
      : data.treeTruncated || fileCount >= 400 || (prodDeps !== null && prodDeps >= 35)
        ? ORG_DIFFICULTY_LEVELS.HARD
        : fileCount > 0 && fileCount < 60 && (prodDeps === null || prodDeps < 15)
          ? ORG_DIFFICULTY_LEVELS.EASY
          : ORG_DIFFICULTY_LEVELS.MEDIUM;

    const repoLangs = collectRepoLanguages(null, data);
    candidates.push(
      Object.freeze({
        fullName: rawSlug,
        role,
        analysisData: data,
        docEval,
        docsClassification: docEval.classification,
        setupClassification: docEval.setupReadiness?.classification || ORG_DIFFICULTY_LEVELS.INSUFFICIENT,
        codebaseRating,
        archiveStatus: getAnalysisArchiveStatus(data),
        languages: Object.freeze(repoLangs),
      })
    );
  };

  if (Array.isArray(inspectedRepos)) {
    for (const item of inspectedRepos) {
      if (item && typeof item === 'object' && item.analysisData) {
        addCandidate(item.fullName, item.analysisData, item.role || null);
      }
    }
  }
  if (analysisData) {
    const inferred =
      orgEntry?.primaryRepoFullName ||
      (analysisData.owner && analysisData.repo ? `${analysisData.owner}/${analysisData.repo}` : analysisData.metadata?.full_name) ||
      orgEntry?.representativeRepos?.[0]?.fullName ||
      '';
    if (inferred) {
      addCandidate(inferred, analysisData, resolveRepoRelationship(orgEntry, inferred) || 'primary');
    } else if (!isFatalFailedAnalysis(analysisData)) {
      const docEval = evaluateOrgDocumentation(analysisData, { nowMs });
      candidates.push(
        Object.freeze({
          fullName: 'Inspected repository',
          role: 'primary',
          analysisData,
          docEval,
          docsClassification: docEval.classification,
          setupClassification: docEval.setupReadiness?.classification || ORG_DIFFICULTY_LEVELS.INSUFFICIENT,
          codebaseRating: ORG_DIFFICULTY_LEVELS.INSUFFICIENT,
          archiveStatus: getAnalysisArchiveStatus(analysisData),
          languages: Object.freeze(collectRepoLanguages(null, analysisData)),
        })
      );
    }
  }

  return candidates;
}

/**
 * Deterministically evaluates an organization across 6 independent dimensions:
 * technologyDifficulty, codebaseComplexity, contributionDifficulty,
 * documentationReadiness, beginnerIssueAvailability, and overallSuitability.
 * Keeps repository-level evidence explicitly scoped; secondary/org-member repos never falsely upgrade org to Easy.
 */
export function evaluateOrganizationAssessment(
  orgEntry,
  { analysisData = null, inspectedRepos = null, issuesSample = null, nowMs = Date.now() } = {}
) {
  if (!orgEntry || (orgEntry.programKey !== 'gsoc' && orgEntry.programKey !== 'gssoc')) return null;

  const belongingRepos = normalizeInspectedRepoEntries(orgEntry, { analysisData, inspectedRepos, nowMs });
  const primaryInspectedEntry = belongingRepos.find((r) => r.role === 'primary') || null;
  const secondaryEntries = belongingRepos.filter((r) => r.role !== 'primary');
  const linkedRepoCount = Array.isArray(orgEntry.representativeRepos) ? orgEntry.representativeRepos.length : 0;

  let scopeMode = 'none';
  if (primaryInspectedEntry && secondaryEntries.length > 0) {
    scopeMode = 'multi-repo';
  } else if (primaryInspectedEntry) {
    scopeMode = 'primary';
  } else if (secondaryEntries.some((r) => r.role === 'secondary')) {
    scopeMode = 'secondary-only';
  } else if (secondaryEntries.length > 0) {
    scopeMode = 'org-member';
  }

  // Primary repo anchors direct org checks when inspected; if only a secondary/org-member repo is inspected,
  // use its analysis cleanly while strictly capping any Easy org-level upgrade.
  const activeAnalysisEntry = primaryInspectedEntry || belongingRepos[0] || null;
  const effectiveAnalysisData = activeAnalysisEntry?.analysisData || null;
  const extraAnalyses = belongingRepos
    .filter((r) => r !== activeAnalysisEntry)
    .map((r) => r.analysisData);

  const year = Number(orgEntry.year || 2026);
  const currentYear = Number(orgEntry.currentSeasonYear || CURRENT_PROGRAM_SEASON_YEAR);
  const seasonStatus = orgEntry.seasonStatus || (year < currentYear ? SEASON_STATUS.HISTORICAL : SEASON_STATUS.CURRENT);
  const isCurrentSeason = seasonStatus === SEASON_STATUS.CURRENT;
  const languages = collectRepoLanguages(orgEntry, effectiveAnalysisData, extraAnalyses);
  const lowerLangs = languages.map((l) => l.toLowerCase());
  const summaryText = `${orgEntry.name || ''} ${orgEntry.summary || ''} ${effectiveAnalysisData?.readmeText ? effectiveAnalysisData.readmeText.slice(0, 1500) : ''}`;

  const hasEasyLang = lowerLangs.some((l) => EASY_LANGS.has(l));
  const hasMedLang = lowerLangs.some((l) => MEDIUM_LANGS.has(l));
  const hasSystems = lowerLangs.some((l) => SYSTEMS_LANGS.has(l));
  const onlySystems = lowerLangs.length > 0 && lowerLangs.every((l) => SYSTEMS_LANGS.has(l));
  const hasHardDomain = HARD_DOMAIN_RE.test(summaryText);
  const hasFriendlyDomain = BEGINNER_FRIENDLY_DOMAIN_RE.test(`${orgEntry.name || ''} ${orgEntry.summary || ''}`);
  const hasGithubLink = Boolean(orgEntry.primaryRepoFullName || orgEntry.githubOrg);
  const hasGithubIdeas = Boolean(orgEntry.hasGithubIdeas);
  const hasIdeasUrl = Boolean(orgEntry.hasMentorshipLink || orgEntry.ideasUrl);
  const hasBeginnerFlag = Boolean(orgEntry.hasBeginnerFlag);
  const hasSummary = Boolean(orgEntry.hasSummary || (orgEntry.summary && orgEntry.summary.length >= 25));

  const influencingEvidence = [];
  const skillsSet = new Set(languages);
  const challenges = [];
  const unavailable = [];

  // 1. Technology difficulty (languages & specialized domain — never sufficient on its own for Easy overall)
  let technologyDifficulty;
  if (lowerLangs.length === 0 && !hasHardDomain) {
    technologyDifficulty = makeOrgDimension(
      ORG_DIFFICULTY_LEVELS.INSUFFICIENT,
      'unavailable',
      'Languages unavailable',
      'No programming languages were reported in the snapshot or repository analysis.'
    );
    unavailable.push('Primary programming languages are not listed in the snapshot or repository analysis.');
  } else if (onlySystems || hasHardDomain) {
    const prov = onlySystems ? 'verified' : 'estimate';
    technologyDifficulty = makeOrgDimension(
      ORG_DIFFICULTY_LEVELS.HARD,
      prov,
      onlySystems ? `Systems stack (${languages.join(', ')})` : `Specialized domain (${languages.join(', ') || 'unlisted stack'})`,
      onlySystems
        ? `Core languages (${languages.join(', ')}) require lower-level tooling and memory/build familiarity.`
        : 'Project summary or README references specialized systems, math, or domain concepts.'
    );
    influencingEvidence.push(
      `[${onlySystems ? 'Verified' : 'Estimate'}] ${technologyDifficulty.summary} (${year}).`
    );
    challenges.push(
      onlySystems
        ? `Systems-level stack (${languages.join(', ')}) increases compiler/tooling setup friction.`
        : 'Specialized domain concepts require prior background or ramp-up time.'
    );
  } else if (hasEasyLang && !hasSystems && !hasMedLang) {
    technologyDifficulty = makeOrgDimension(
      ORG_DIFFICULTY_LEVELS.EASY,
      'verified',
      `Accessible stack (${languages.join(', ')})`,
      `Uses widely taught languages (${languages.join(', ')}), though codebase complexity and docs still decide overall suitability.`
    );
    influencingEvidence.push(`[Verified] Snapshot/repo stack uses ${languages.join(', ')} (language alone does not make an org Easy).`);
  } else {
    technologyDifficulty = makeOrgDimension(
      ORG_DIFFICULTY_LEVELS.MEDIUM,
      'verified',
      `General-purpose stack (${languages.join(', ')})`,
      `Uses ${languages.join(', ')}; expect type systems, build tools, or multi-language setup.`
    );
    influencingEvidence.push(`[Verified] Technology stack includes ${languages.join(', ')}.`);
  }

  // 2. Codebase complexity (repository structure, size, dependencies when inspected)
  const treeEntries = Array.isArray(effectiveAnalysisData?.treeEntries) ? effectiveAnalysisData.treeEntries : [];
  const treePaths = treeEntries.map((e) => (typeof e?.path === 'string' ? e.path : '')).filter(Boolean);
  const treeReadable = Boolean(
    effectiveAnalysisData &&
      !effectiveAnalysisData.contentsError &&
      !(effectiveAnalysisData.treeError && treePaths.length === 0) &&
      (treePaths.length > 0 || effectiveAnalysisData.treeTruncated)
  );
  const prodDeps = Number.isFinite(Number(effectiveAnalysisData?.depData?.prodCount)) ? Number(effectiveAnalysisData.depData.prodCount) : null;
  let codebaseComplexity;
  if (treeReadable) {
    const fileCount = treePaths.length;
    const isVeryLarge = Boolean(effectiveAnalysisData.treeTruncated || fileCount >= 400 || (prodDeps !== null && prodDeps >= 35));
    const isSmall = !effectiveAnalysisData.treeTruncated && fileCount > 0 && fileCount < 60 && (prodDeps === null || prodDeps < 15) && !hasHardDomain;
    if (isVeryLarge || hasHardDomain) {
      const sizeText = effectiveAnalysisData.treeTruncated
        ? 'Large repository (GitHub file tree truncated)'
        : `${fileCount} tree entries${prodDeps !== null ? `, ${prodDeps} prod dependencies` : ''}`;
      codebaseComplexity = makeOrgDimension(
        ORG_DIFFICULTY_LEVELS.HARD,
        'verified',
        effectiveAnalysisData.treeTruncated || fileCount >= 400 ? 'Large / complex codebase' : 'Complex domain architecture',
        `${sizeText}. Navigating a large or specialized codebase takes significant onboarding time.`
      );
      influencingEvidence.push(`[Verified] Repository structure: ${sizeText}.`);
      challenges.push(`Large or specialized codebase (${sizeText}) increases code navigation difficulty.`);
    } else if (isSmall && languages.length <= 2) {
      const sizeText = `${fileCount} files${prodDeps !== null ? `, ${prodDeps} prod dependencies` : ''}`;
      codebaseComplexity = makeOrgDimension(
        ORG_DIFFICULTY_LEVELS.EASY,
        'verified',
        `Small repository (${fileCount} files)`,
        `Compact repository layout (${sizeText}) makes it easier to locate relevant files.`
      );
      influencingEvidence.push(`[Verified] Small repository tree (${sizeText}).`);
    } else {
      const sizeText = `${fileCount} files${prodDeps !== null ? `, ${prodDeps} prod dependencies` : ''}`;
      codebaseComplexity = makeOrgDimension(
        ORG_DIFFICULTY_LEVELS.MEDIUM,
        'verified',
        `Moderate repository (${fileCount} files)`,
        `Mid-sized repository structure (${sizeText}).`
      );
      influencingEvidence.push(`[Verified] Moderate repository tree (${sizeText}).`);
    }
  } else if (hasHardDomain) {
    codebaseComplexity = makeOrgDimension(
      ORG_DIFFICULTY_LEVELS.HARD,
      'estimate',
      'Complex domain implied',
      'Repository tree has not been inspected yet, but project summary indicates complex systems architecture.'
    );
    unavailable.push('Repository file count and dependency manifest have not been inspected yet.');
  } else {
    codebaseComplexity = makeOrgDimension(
      ORG_DIFFICULTY_LEVELS.INSUFFICIENT,
      'unavailable',
      'Not inspected yet',
      'Repository structure, file count, and dependencies have not been inspected (avoids bulk GitHub API calls).'
    );
    unavailable.push('Repository file count, structure, and dependency complexity are unavailable until inspected.');
  }

  // 3. Documentation quality & static setup readiness (reusing Batch 5 Feature 3 evaluator)
  const docEval = activeAnalysisEntry?.docEval || evaluateOrgDocumentation(effectiveAnalysisData, { nowMs });
  const contribCheck = docEval.checks.find((c) => c.id === 'contributing');
  const setupCheck = docEval.checks.find((c) => c.id === 'setupClarity');
  const testCheck = docEval.checks.find((c) => c.id === 'testing');
  const missingContributing = contribCheck?.status === 'missing';
  const missingSetup = setupCheck?.status === 'missing';
  const missingTesting = testCheck?.status === 'missing';
  const setupReadiness = docEval.setupReadiness;
  const setupHard = setupReadiness?.classification === ORG_DIFFICULTY_LEVELS.HARD;

  let documentationReadiness;
  if (docEval.classification === 'Beginner Friendly' && !setupHard) {
    documentationReadiness = makeOrgDimension(
      ORG_DIFFICULTY_LEVELS.EASY,
      docEval.documentationQuality?.provenance === 'verified' ? 'verified' : 'estimate',
      'Beginner Friendly docs',
      docEval.summary
    );
    influencingEvidence.push(`[Verified] Documentation audit: ${docEval.summary}`);
  } else if (docEval.classification === 'Partially Documented' || (docEval.classification === 'Beginner Friendly' && setupHard)) {
    documentationReadiness = makeOrgDimension(
      ORG_DIFFICULTY_LEVELS.MEDIUM,
      'estimate',
      missingContributing ? 'Partially Documented (no CONTRIBUTING.md)' : 'Partially Documented',
      docEval.summary
    );
    influencingEvidence.push(`[Estimate] Documentation audit: ${docEval.summary}`);
    if (missingContributing) challenges.push('Missing CONTRIBUTING.md guideline file in inspected repository.');
    if (missingSetup) challenges.push('Clear local setup instructions were not found.');
    if (missingTesting) challenges.push('Clear local testing instructions were not found.');
  } else if (docEval.classification === 'Difficult to Get Started') {
    documentationReadiness = makeOrgDimension(
      ORG_DIFFICULTY_LEVELS.HARD,
      'verified',
      'Difficult to Get Started (missing key docs)',
      docEval.summary
    );
    influencingEvidence.push(`[Verified] Documentation gaps detected: ${docEval.summary}`);
    challenges.push(`Onboarding documentation is incomplete (${docEval.reasons.join(' ')}).`);
  } else {
    documentationReadiness = makeOrgDimension(
      ORG_DIFFICULTY_LEVELS.INSUFFICIENT,
      'unavailable',
      'Docs not inspected',
      'README, CONTRIBUTING.md, setup, and test instructions have not been inspected yet.'
    );
    unavailable.push('README, CONTRIBUTING.md, setup, and testing instructions are unavailable until repo docs are inspected.');
  }

  if (setupReadiness && setupReadiness.classification !== ORG_DIFFICULTY_LEVELS.INSUFFICIENT) {
    influencingEvidence.push(
      `[${setupReadiness.provenance === 'verified' ? 'Verified' : 'Estimate'}] Setup readiness: ${setupReadiness.classification} — ${setupReadiness.summary}`
    );
    for (const stepGap of setupReadiness.missingOrAmbiguousSteps || []) {
      challenges.push(stepGap);
    }
    for (const tool of setupReadiness.toolsAndVersions?.items || []) {
      skillsSet.add(tool);
    }
    for (const svc of setupReadiness.externalServices?.items || []) {
      skillsSet.add(`External service: ${svc.split(' (')[0]}`);
    }
  }

  // Skills inferred from inspected setup/CI/README without inventing unverified tools
  if (Array.isArray(effectiveAnalysisData?.setupGuides) && effectiveAnalysisData.setupGuides.length > 0) {
    for (const g of effectiveAnalysisData.setupGuides) {
      if (g?.category === 'test' || g?.category === 'install') {
        const cmd = String(g.command || '').toLowerCase();
        if (/\bpytest|pip\b/.test(cmd)) skillsSet.add('Python / pytest');
        if (/\bnpm|vitest|jest\b/.test(cmd)) skillsSet.add('Node.js / npm');
        if (/\bcargo\b/.test(cmd)) skillsSet.add('Rust / Cargo');
        if (/\bcmake|make\b/.test(cmd)) skillsSet.add('C/C++ build tools');
      }
    }
  }
  if (effectiveAnalysisData?.ciWorkflowPath) skillsSet.add('Git & CI checks');
  if (effectiveAnalysisData?.envData?.hasEnvFile) skillsSet.add('Local environment configuration (.env)');

  // 4. Beginner issue availability (strictly from actual sampled issues, NEVER inferred from historical tags)
  const validSample = Array.isArray(issuesSample) ? issuesSample.filter(Boolean) : [];
  let beginnerIssueAvailability;
  let evaluatedSample = [];
  let actionableCount = 0;
  let easySuitableCount = 0;
  let simpleDocTaskCount = 0;

  if (validSample.length > 0) {
    evaluatedSample = validSample
      .map((item) => {
        const itemRepoLower = String(item?.repository?.fullName || '').toLowerCase();
        const matchingRepoAnalysis =
          belongingRepos.find((r) => r.fullName.toLowerCase() === itemRepoLower)?.analysisData ||
          effectiveAnalysisData;
        return evaluateBeginnerIssue(item, orgEntry, { repoAnalysis: matchingRepoAnalysis, nowMs });
      })
      .filter(Boolean);
    actionableCount = evaluatedSample.filter((e) => e.isActionable).length;
    easySuitableCount = evaluatedSample.filter(
      (e) => e.isActionable && e.beginnerSuitability === BEGINNER_SUITABILITY.SUITABLE && e.difficulty === 'Easy'
    ).length;
    simpleDocTaskCount = evaluatedSample.filter(
      (e) =>
        e.isActionable &&
        e.difficulty === 'Easy' &&
        (e.taskScope?.level === 'small' || e.technicalComplexity?.level === 'low')
    ).length;

    if (easySuitableCount >= 2 || (simpleDocTaskCount >= 1 && actionableCount >= 1)) {
      beginnerIssueAvailability = makeOrgDimension(
        ORG_DIFFICULTY_LEVELS.EASY,
        'verified',
        `${easySuitableCount} beginner-suitable open issue(s)`,
        `Sampled ${evaluatedSample.length} issue(s): ${actionableCount} open & unassigned, ${easySuitableCount} Easy beginner-suitable.`
      );
      influencingEvidence.push(`[Verified] Sampled open issues include ${easySuitableCount} verified/estimated Easy beginner task(s).`);
    } else if (actionableCount >= 1) {
      beginnerIssueAvailability = makeOrgDimension(
        ORG_DIFFICULTY_LEVELS.MEDIUM,
        'verified',
        `${actionableCount} actionable issue(s), 0 verified Easy`,
        `Sampled ${evaluatedSample.length} issue(s): ${actionableCount} open & unassigned, but none rated Easy & beginner-suitable.`
      );
      influencingEvidence.push(`[Verified] ${actionableCount} open issue(s) found, though none verified Easy yet.`);
      challenges.push('Sampled issues require moderate or higher technical preparation (no verified Easy tasks).');
    } else {
      beginnerIssueAvailability = makeOrgDimension(
        ORG_DIFFICULTY_LEVELS.HARD,
        'verified',
        `0 actionable beginner issues in ${evaluatedSample.length} sampled`,
        `All ${evaluatedSample.length} sampled issues were closed, assigned, blocked, or not suitable for beginners.`
      );
      influencingEvidence.push(`[Verified] 0 actionable beginner-suitable issues in sampled ${evaluatedSample.length} issue(s).`);
      challenges.push('No currently open, unassigned beginner issues were found in the sampled repository issues.');
    }
  } else {
    beginnerIssueAvailability = makeOrgDimension(
      ORG_DIFFICULTY_LEVELS.INSUFFICIENT,
      'unavailable',
      'Not sampled yet',
      'Open GitHub issues have not been sampled yet (historical beginner flags are never counted as current open issue availability).'
    );
    unavailable.push('Live beginner issue availability has not been sampled yet.');
  }

  // 5. Contribution difficulty (practical first-PR barrier: docs + guidelines + codebase + available tasks)
  const hasInspectedEvidence = Boolean(effectiveAnalysisData || evaluatedSample.length > 0);
  let contributionDifficulty;
  if (hasInspectedEvidence) {
    if (simpleDocTaskCount >= 1 && documentationReadiness.rating !== ORG_DIFFICULTY_LEVELS.HARD && !missingContributing) {
      contributionDifficulty = makeOrgDimension(
        ORG_DIFFICULTY_LEVELS.EASY,
        'verified',
        onlySystems ? 'Easy via verified docs/starter tasks' : 'Approachable first-PR path',
        onlySystems
          ? `Verified simple documentation/starter task(s) provide an approachable entry path even though the core stack (${languages.join(', ')}) is systems-level.`
          : 'Verified approachable starter tasks with onboarding documentation present.'
      );
      if (onlySystems) {
        influencingEvidence.push('[Verified] Simple documentation tasks allow a lower-friction first contribution despite systems stack.');
      }
    } else if (
      documentationReadiness.rating === ORG_DIFFICULTY_LEVELS.HARD ||
      missingContributing ||
      (codebaseComplexity.rating === ORG_DIFFICULTY_LEVELS.HARD && easySuitableCount === 0) ||
      (evaluatedSample.length > 0 && actionableCount === 0)
    ) {
      const reasonsHard = [];
      if (documentationReadiness.rating === ORG_DIFFICULTY_LEVELS.HARD) reasonsHard.push('missing key onboarding docs');
      if (missingContributing) reasonsHard.push('missing CONTRIBUTING.md');
      if (codebaseComplexity.rating === ORG_DIFFICULTY_LEVELS.HARD && easySuitableCount === 0) reasonsHard.push('large/complex codebase without Easy starter issues');
      if (evaluatedSample.length > 0 && actionableCount === 0) reasonsHard.push('no actionable open starter issues found');
      contributionDifficulty = makeOrgDimension(
        ORG_DIFFICULTY_LEVELS.HARD,
        'verified',
        'High onboarding barrier',
        `First contribution is harder due to: ${reasonsHard.join(', ')}.`
      );
    } else if (
      documentationReadiness.rating === ORG_DIFFICULTY_LEVELS.EASY &&
      (easySuitableCount >= 1 || codebaseComplexity.rating === ORG_DIFFICULTY_LEVELS.EASY)
    ) {
      contributionDifficulty = makeOrgDimension(
        ORG_DIFFICULTY_LEVELS.EASY,
        'verified',
        'Approachable onboarding path',
        'Structured documentation, CONTRIBUTING.md, and approachable scope or starter tasks verified.'
      );
    } else {
      contributionDifficulty = makeOrgDimension(
        ORG_DIFFICULTY_LEVELS.MEDIUM,
        'estimate',
        'Moderate preparation required',
        'Contributing is achievable with local setup and reading existing module patterns.'
      );
    }
  } else if (technologyDifficulty.rating === ORG_DIFFICULTY_LEVELS.HARD) {
    contributionDifficulty = makeOrgDimension(
      ORG_DIFFICULTY_LEVELS.HARD,
      isCurrentSeason ? 'estimate' : 'historical',
      'Likely steep without inspected starter path',
      'Repository docs and open issues are not inspected yet, and the core tech/domain carries steep prerequisites.'
    );
  } else {
    contributionDifficulty = makeOrgDimension(
      ORG_DIFFICULTY_LEVELS.INSUFFICIENT,
      'unavailable',
      'Not inspected yet',
      'Contribution guidelines, local setup clarity, and open beginner issues have not been inspected yet.'
    );
  }

  // Record snapshot context accurately with year labels
  if (hasIdeasUrl) {
    influencingEvidence.push(
      `[${isCurrentSeason ? 'Verified' : `Historical ${year}`}] Official ${year} ideas list linked${hasGithubIdeas ? ' on GitHub' : ''}.`
    );
  } else {
    challenges.push(`No ${year} project ideas list URL recorded in snapshot.`);
  }
  if (hasBeginnerFlag) {
    influencingEvidence.push(
      `[${isCurrentSeason ? 'Verified' : `Historical ${year}`}] Directory entry carries a ${year} beginner/primary-repo hint (does not verify Easy suitability by itself).`
    );
  }
  if (!hasGithubLink) {
    challenges.push('No GitHub repository linked in snapshot (may use GitLab or an external code host).');
  }
  if (!isCurrentSeason) {
    challenges.push(`Snapshot data is historical (${year}) and does not confirm ${currentYear} participation or beginner suitability.`);
    unavailable.push(`${currentYear} participation, current documentation state, and live ${currentYear} beginner suitability are unverified.`);
  }

  // 6. Overall beginner suitability & difficulty (NEVER Easy solely from Python/JS or historical beginner flags)
  let overallRating;
  let overallScore = null;
  let overallProvenance;

  const anyExtraRepoHard = belongingRepos.some(
    (r) =>
      r.codebaseRating === ORG_DIFFICULTY_LEVELS.HARD ||
      r.docsClassification === 'Difficult to Get Started' ||
      r.setupClassification === ORG_DIFFICULTY_LEVELS.HARD
  );
  const allLinkedArchived =
    belongingRepos.length > 0 && belongingRepos.every((r) => r.archiveStatus === 'archived');
  const cappedBySecondaryScope = scopeMode === 'secondary-only' || scopeMode === 'org-member';

  if (scopeMode !== 'none') {
    for (const r of belongingRepos) {
      influencingEvidence.push(
        `[Repo: ${r.fullName} (${r.role})] Docs: ${r.docsClassification}; Setup: ${r.setupClassification}; Codebase: ${r.codebaseRating}; Archive: ${r.archiveStatus}.`
      );
    }
  }

  const hasVerifiedPositiveMultiSignal =
    documentationReadiness.rating === ORG_DIFFICULTY_LEVELS.EASY &&
    !setupHard &&
    setupReadiness?.externalServices?.status !== 'heavy' &&
    !missingContributing &&
    codebaseComplexity.rating !== ORG_DIFFICULTY_LEVELS.HARD &&
    technologyDifficulty.rating !== ORG_DIFFICULTY_LEVELS.HARD &&
    beginnerIssueAvailability.rating !== ORG_DIFFICULTY_LEVELS.HARD &&
    !anyExtraRepoHard &&
    !allLinkedArchived &&
    !cappedBySecondaryScope &&
    (beginnerIssueAvailability.rating === ORG_DIFFICULTY_LEVELS.EASY ||
      codebaseComplexity.rating === ORG_DIFFICULTY_LEVELS.EASY);

  if (hasInspectedEvidence) {
    if (
      allLinkedArchived ||
      documentationReadiness.rating === ORG_DIFFICULTY_LEVELS.HARD ||
      (anyExtraRepoHard && simpleDocTaskCount === 0 && documentationReadiness.rating !== ORG_DIFFICULTY_LEVELS.EASY) ||
      (setupHard && simpleDocTaskCount === 0 && documentationReadiness.rating !== ORG_DIFFICULTY_LEVELS.EASY) ||
      (codebaseComplexity.rating === ORG_DIFFICULTY_LEVELS.HARD && simpleDocTaskCount === 0 && documentationReadiness.rating !== ORG_DIFFICULTY_LEVELS.EASY) ||
      (onlySystems && simpleDocTaskCount === 0)
    ) {
      overallRating = ORG_DIFFICULTY_LEVELS.HARD;
      overallScore = onlySystems && codebaseComplexity.rating === ORG_DIFFICULTY_LEVELS.HARD ? 7 : 6;
      overallProvenance = isCurrentSeason ? 'verified' : 'historical';
    } else if (hasVerifiedPositiveMultiSignal) {
      overallRating = ORG_DIFFICULTY_LEVELS.EASY;
      overallScore =
        codebaseComplexity.rating === ORG_DIFFICULTY_LEVELS.EASY &&
        beginnerIssueAvailability.rating === ORG_DIFFICULTY_LEVELS.EASY
          ? 1
          : 2;
      overallProvenance = isCurrentSeason ? 'verified' : 'historical';
    } else if (
      (scopeMode === 'org-member' && lowerLangs.length === 0) ||
      (technologyDifficulty.rating === ORG_DIFFICULTY_LEVELS.INSUFFICIENT &&
        codebaseComplexity.rating === ORG_DIFFICULTY_LEVELS.INSUFFICIENT &&
        documentationReadiness.rating === ORG_DIFFICULTY_LEVELS.INSUFFICIENT &&
        beginnerIssueAvailability.rating === ORG_DIFFICULTY_LEVELS.INSUFFICIENT)
    ) {
      overallRating = ORG_DIFFICULTY_LEVELS.INSUFFICIENT;
      overallScore = null;
      overallProvenance = 'unavailable';
    } else {
      overallRating = ORG_DIFFICULTY_LEVELS.MEDIUM;
      overallScore = codebaseComplexity.rating === ORG_DIFFICULTY_LEVELS.HARD || anyExtraRepoHard || missingContributing ? 4 : 3;
      overallProvenance = isCurrentSeason ? 'estimate' : 'historical';
    }

    if (scopeMode === 'secondary-only' || scopeMode === 'org-member') {
      challenges.push(
        `Inspected ${activeAnalysisEntry.fullName} (${activeAnalysisEntry.role} repo); primary repository (${orgEntry.primaryRepoFullName || 'not specified'}) remains uninspected, so one repo cannot establish org-wide Easy suitability.`
      );
      if (!orgEntry.summary && scopeMode === 'org-member' && evaluatedSample.length === 0) {
        overallRating = ORG_DIFFICULTY_LEVELS.INSUFFICIENT;
        overallScore = null;
        overallProvenance = 'unavailable';
      }
    }
  } else {
    // Snapshot-only baseline (0 bulk API calls): NEVER assign Easy solely from Python/JS or historical flags
    if (technologyDifficulty.rating === ORG_DIFFICULTY_LEVELS.HARD) {
      overallRating = ORG_DIFFICULTY_LEVELS.HARD;
      overallScore = onlySystems && hasHardDomain ? 6 : 5;
      overallProvenance = isCurrentSeason ? 'estimate' : 'historical';
    } else if (lowerLangs.length === 0 || (!hasGithubLink && !hasSummary && !hasIdeasUrl)) {
      overallRating = ORG_DIFFICULTY_LEVELS.INSUFFICIENT;
      overallScore = null;
      overallProvenance = 'unavailable';
    } else {
      overallRating = ORG_DIFFICULTY_LEVELS.MEDIUM;
      overallScore = hasFriendlyDomain && hasEasyLang && !hasSystems ? 3 : 4;
      overallProvenance = isCurrentSeason ? 'estimate' : 'historical';
      challenges.push('Repository docs, codebase size, and open beginner issues have not been inspected yet — cannot verify Easy.');
    }
  }

  // Historical evidence must NEVER establish current-season suitability automatically
  const currentSeasonSuitability = isCurrentSeason ? overallRating : ORG_DIFFICULTY_LEVELS.INSUFFICIENT;

  let why;
  if (overallRating === ORG_DIFFICULTY_LEVELS.EASY) {
    why = isCurrentSeason
      ? 'Rated Easy because inspected documentation, CONTRIBUTING guidelines, and codebase/issue signals confirm approachable entry paths (not solely from language).'
      : `Historical ${year} signals and inspected repository context indicate an approachable entry path; current ${currentYear} suitability remains unverified until ${currentYear} rosters are published.`;
  } else if (overallRating === ORG_DIFFICULTY_LEVELS.MEDIUM) {
    why = hasInspectedEvidence
      ? `Rated Medium: achievable with preparation (${
          onlySystems && simpleDocTaskCount >= 1
            ? 'simple documentation tasks exist despite a systems stack'
            : codebaseComplexity.rating === ORG_DIFFICULTY_LEVELS.HARD
              ? 'complex/large codebase limits first-PR ease even with accessible language'
              : missingContributing
                ? 'CONTRIBUTING.md is missing'
                : 'setup or domain ramp-up required'
        }).`
      : `Rated Medium (${year} estimate): accessible stack (${languages.join(', ')}), but repository structure, docs, and beginner issues are uninspected — never rated Easy from language or historical flags alone.`;
  } else if (overallRating === ORG_DIFFICULTY_LEVELS.HARD) {
    why = `Rated Hard due to ${
      allLinkedArchived
        ? 'all inspected linked repositories being archived on GitHub'
        : documentationReadiness.rating === ORG_DIFFICULTY_LEVELS.HARD
          ? 'missing key onboarding documentation'
          : setupHard
            ? 'heavy setup prerequisites or required external services'
            : anyExtraRepoHard
              ? 'linked repository onboarding or setup barriers'
              : codebaseComplexity.rating === ORG_DIFFICULTY_LEVELS.HARD
                ? 'large/complex codebase prerequisites'
                : 'systems-level stack or specialized domain prerequisites'
    }.`;
  } else {
    why = 'Rated Insufficient Information because primary languages, repository docs, codebase complexity, and open beginner issues lack adequate evidence.';
  }

  const overallSummary =
    overallRating === ORG_DIFFICULTY_LEVELS.INSUFFICIENT
      ? 'Insufficient Information'
      : `${overallRating}${isCurrentSeason ? '' : ` (${year} historical)`}`;

  const overallSuitability = makeOrgDimension(
    overallRating,
    overallProvenance,
    overallSummary,
    why
  );

  const repoNamesList = belongingRepos.map((r) => `${r.fullName} (${r.role})`);
  const inspectedScopeSummary =
    scopeMode === 'none'
      ? 'No linked repository inspected yet.'
      : scopeMode === 'primary'
        ? linkedRepoCount > 1
          ? `Inspected primary repo ${primaryInspectedEntry.fullName} (${belongingRepos.length} of ${linkedRepoCount} linked repos).`
          : `Inspected primary repo ${primaryInspectedEntry.fullName}.`
        : scopeMode === 'multi-repo'
          ? `Aggregated across ${belongingRepos.length} linked/org repos: ${repoNamesList.join(', ')}.`
          : scopeMode === 'secondary-only'
            ? `Partial org evidence from secondary repo ${activeAnalysisEntry.fullName} only (primary ${orgEntry.primaryRepoFullName || 'unlisted'} not inspected; capped below Easy).`
            : `Repository-scoped evidence from same-org repo ${activeAnalysisEntry.fullName} (unlisted in snapshot; cannot establish Easy on its own).`;

  const uniqueSkills = skillsSet.size > 0 ? [...skillsSet].slice(0, 8) : ['Not specified (inspect repository)'];
  const uniqueEvidence = [...new Set(influencingEvidence)];
  const uniqueChallenges = [...new Set(challenges)];
  const uniqueUnavailable = [...new Set(unavailable)];

  return Object.freeze({
    difficulty: overallRating,
    score: overallScore,
    provenance: overallProvenance,
    currentSeasonSuitability,
    hasInspectedRepo: belongingRepos.length > 0,
    hasSampledIssues: evaluatedSample.length > 0,
    inspectedLanguages: Object.freeze(languages),
    inspectedRepoScope: Object.freeze({
      mode: scopeMode,
      primaryInspected: Boolean(primaryInspectedEntry),
      contributingRepos: Object.freeze(
        belongingRepos.map((r) =>
          Object.freeze({
            fullName: r.fullName,
            role: r.role,
            archiveStatus: r.archiveStatus,
            docsClassification: r.docsClassification,
            setupClassification: r.setupClassification,
            codebaseRating: r.codebaseRating,
            languages: r.languages,
          })
        )
      ),
      summary: inspectedScopeSummary,
    }),
    dimensions: Object.freeze({
      technologyDifficulty,
      codebaseComplexity,
      contributionDifficulty,
      documentationReadiness,
      beginnerIssueAvailability,
      overallSuitability,
    }),
    explanation: Object.freeze({
      why,
      influencingEvidence: Object.freeze(uniqueEvidence),
      skillsToKnow: Object.freeze(uniqueSkills),
      challenges: Object.freeze(uniqueChallenges),
      unavailable: Object.freeze(uniqueUnavailable),
    }),
  });
}

function formatOrgDifficultyMeta(assessment, isCurrentRecommendation, numYear) {
  const difficultyStatus =
    assessment.difficulty === ORG_DIFFICULTY_LEVELS.INSUFFICIENT
      ? 'INSUFFICIENT_INFORMATION'
      : isCurrentRecommendation
        ? 'ESTIMATED_CURRENT'
        : 'ESTIMATED_HISTORICAL';
  const difficultyBasisLabel =
    assessment.difficulty === ORG_DIFFICULTY_LEVELS.INSUFFICIENT
      ? 'Insufficient Information'
      : isCurrentRecommendation
        ? `${assessment.difficulty} (${assessment.provenance === 'verified' ? 'verified' : 'estimate'})`
        : `${assessment.difficulty} (historical ${numYear} estimate)`;
  return { difficultyStatus, difficultyBasisLabel };
}

/**
 * Re-evaluates a single suitability entry cleanly using cached/inspected primary or secondary repo analyses or sampled issues (0 API calls).
 */
export function applyInspectedRepoAssessment(
  entry,
  { analysisData = null, inspectedRepos = null, issuesSample = null, nowMs = Date.now() } = {}
) {
  const hasIssues = Array.isArray(issuesSample) && issuesSample.length > 0;
  const hasRepos = Array.isArray(inspectedRepos) && inspectedRepos.length > 0;
  if (!entry || (!analysisData && !hasRepos && !hasIssues)) return entry;

  const assessment = evaluateOrganizationAssessment(entry, { analysisData, inspectedRepos, issuesSample, nowMs });
  if (!assessment) return entry;
  if (!assessment.hasInspectedRepo && !assessment.hasSampledIssues && hasRepos && !analysisData) {
    return entry;
  }

  const { difficultyStatus, difficultyBasisLabel } = formatOrgDifficultyMeta(
    assessment,
    Boolean(entry.isCurrentRecommendation),
    Number(entry.year || 2026)
  );
  const difficultyReasons =
    assessment.explanation.influencingEvidence.length > 0
      ? assessment.explanation.influencingEvidence
      : Object.freeze([assessment.explanation.why]);
  const mergedLanguages =
    Array.isArray(assessment.inspectedLanguages) && assessment.inspectedLanguages.length > 0
      ? assessment.inspectedLanguages
      : entry.languages;

  return Object.freeze({
    ...entry,
    languages: mergedLanguages,
    difficulty: assessment.difficulty,
    difficultyScore: assessment.score,
    difficultyStatus,
    difficultyBasisLabel,
    currentSeasonSuitability: assessment.currentSeasonSuitability,
    assessment,
    difficultyReasons,
    docsClarityStatus:
      assessment.dimensions?.documentationReadiness?.summary || entry.docsClarityStatus,
  });
}

/**
 * Evaluates a single GSoC 2026 or GSSoC 2026 organization entry strictly from verified
 * directory metadata without inventing intake numbers, mentor friendliness, or README quality.
 */
export function evaluateProgramOrgSuitability(
  org,
  {
    programKey,
    year = 2026,
    currentYear = CURRENT_PROGRAM_SEASON_YEAR,
    freshnessMeta = null,
    analysisData = null,
    issuesSample = null,
    nowMs = Date.now(),
  } = {}
) {
  if (!org || (programKey !== 'gsoc' && programKey !== 'gssoc')) return null;

  const isGSoC = programKey === 'gsoc';
  const numYear = Number(year);
  const numCurrentYear = Number(currentYear);
  const isHistoricalSeason = numYear < numCurrentYear;
  const programLabel = isGSoC ? `GSoC ${numYear}` : `GSSoC ${numYear}`;
  const repos = Array.isArray(org.representativeRepos) ? org.representativeRepos : [];
  const confirmedRepos = repos.filter(
    (r) => r.verificationStatus === VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING
  );
  const archivedProjects = isGSoC
    ? confirmedRepos.filter((r) => isArchivedProjectUrlForYear(r.officialSourceUrl || '', numYear))
    : [];

  const primaryRepo =
    confirmedRepos.find((r) => r.beginnerFriendlyHint) ||
    confirmedRepos[0] ||
    repos[0] ||
    null;

  const languages = Array.isArray(org.languages) ? org.languages.filter(Boolean) : [];
  const summary = String(org.summary || primaryRepo?.description || '').trim();
  const ideasUrl = sanitizeExternalUrl(org.ideasUrl || '', '');
  const sourceUrl = sanitizeExternalUrl(org.sourceUrl || '', '');
  const officialUrl = sanitizeExternalUrl(org.officialUrl || '', '');
  const ideasHost = getIdeasHost(ideasUrl);
  const hasGithubIdeas = Boolean(ideasHost && (ideasHost === 'github.com' || ideasHost.endsWith('.github.io')));
  const hasBeginnerFlag = isGSoC
    ? confirmedRepos.some((r) => Boolean(r.beginnerFriendlyHint))
    : repos.some((r) => Boolean(r.beginnerFriendlyHint));

  // Separate all 5 intake & historical participation metrics with strict source/year/status validation.
  // Never treat archived project counts or repository counts as actual accepted student counts.
  const defaultDirUrl = isGSoC
    ? sourceUrl || `${GSOC_DEFAULT_DIR_URL}${numYear}/organizations/`
    : sourceUrl || GSSOC_DEFAULT_DIR_URL;
  const defaultDirLabel = isGSoC
    ? `GSoC ${numYear} official directory`
    : `GSSoC ${numYear} official directory`;

  const rawIntake = org.officialIntake && typeof org.officialIntake === 'object' ? org.officialIntake : null;
  const slotsRes = sanitizeOfficialIntakeRecord(rawIntake?.acceptedStudentSlots, {
    programKey,
    entryYear: numYear,
    currentYear: numCurrentYear,
    fieldLabel: 'Verified accepted student slots',
    defaultSourceUrl: defaultDirUrl,
    defaultSourceLabel: defaultDirLabel,
    defaultMissingStatus: INTAKE_STATUS.NOT_PUBLISHED,
    defaultMissingDetail: isGSoC
      ? `Per-organization accepted student slot allocations are not published in the GSoC ${numYear} snapshot.`
      : `Accepted student slot counts are not published in the official GSSoC ${numYear} project directory.`,
  });
  const studentsRes = sanitizeOfficialIntakeRecord(rawIntake?.acceptedStudents, {
    programKey,
    entryYear: numYear,
    currentYear: numCurrentYear,
    fieldLabel: 'Verified accepted students',
    defaultSourceUrl: defaultDirUrl,
    defaultSourceLabel: defaultDirLabel,
    defaultMissingStatus: isGSoC ? INTAKE_STATUS.UNAVAILABLE : INTAKE_STATUS.NOT_PUBLISHED,
    defaultMissingDetail: isGSoC
      ? `Verified accepted student count is unavailable in this snapshot. Archived project records are NOT counted as accepted students.`
      : `Accepted student/contributor counts per project are not published in the official GSSoC ${numYear} project directory.`,
  });

  const rejectedClaims = [slotsRes.rejected, studentsRes.rejected].filter(Boolean);

  // Field 3: Archived project count (strictly separate from accepted students & slots)
  let verifiedProjectCount = null;
  let archivedProjectCountField;
  if (isGSoC && archivedProjects.length > 0) {
    verifiedProjectCount = archivedProjects.length;
    const firstArchiveUrl = sanitizeExternalUrl(archivedProjects[0].officialSourceUrl || '', '') || defaultDirUrl;
    const archiveOrgUrl =
      sourceUrl && /\/archive\/\d{4}\/organizations\//i.test(sourceUrl)
        ? sourceUrl
        : firstArchiveUrl;
    archivedProjectCountField = Object.freeze({
      label: 'Archived project count',
      value: verifiedProjectCount,
      displayValue: `${verifiedProjectCount} archived ${verifiedProjectCount === 1 ? 'project' : 'projects'} (${numYear})`,
      status: isHistoricalSeason ? INTAKE_STATUS.HISTORICAL : INTAKE_STATUS.VERIFIED,
      year: numYear,
      sourceUrl: archiveOrgUrl,
      sourceLabel: `GSoC ${numYear} official archive`,
      detail: `Count of ${numYear} archived project records with GitHub links in this snapshot. This is NOT an accepted student count or student slot allocation.`,
    });
  } else {
    archivedProjectCountField = Object.freeze({
      label: 'Archived project count',
      value: null,
      displayValue: 'Unavailable',
      status: INTAKE_STATUS.UNAVAILABLE,
      year: numYear,
      sourceUrl: defaultDirUrl,
      sourceLabel: defaultDirLabel,
      detail: isGSoC
        ? `No archived ${numYear} project links recorded in this snapshot (does not imply zero accepted projects or students).`
        : `The official GSSoC ${numYear} directory lists accepted project repositories, not an archived completed-project cohort.`,
    });
  }

  // Field 4: Historical participation
  let historicalParticipationField;
  const rawHist = rawIntake?.historicalParticipation;
  if (
    rawHist &&
    typeof rawHist === 'object' &&
    isOfficialProgramSourceUrl(rawHist.sourceUrl || '', programKey) &&
    Number.isInteger(Number(rawHist.year)) &&
    Number(rawHist.year) <= numYear
  ) {
    const histYear = Number(rawHist.year);
    const seasons = Array.isArray(rawHist.years)
      ? rawHist.years.map(Number).filter((y) => Number.isInteger(y) && y <= numYear).sort((a, b) => a - b)
      : [histYear];
    historicalParticipationField = Object.freeze({
      label: 'Historical participation',
      value: Object.freeze({ years: Object.freeze(seasons), cohortListed: true }),
      displayValue: seasons.length > 1 ? `Listed in ${seasons.join(', ')}` : `Listed in ${programKey.toUpperCase()} ${histYear}`,
      status: histYear < numCurrentYear ? INTAKE_STATUS.HISTORICAL : INTAKE_STATUS.VERIFIED,
      year: histYear,
      sourceUrl: sanitizeExternalUrl(rawHist.sourceUrl || '', ''),
      sourceLabel: typeof rawHist.sourceLabel === 'string' && rawHist.sourceLabel.trim() ? rawHist.sourceLabel.trim() : `Official ${programKey.toUpperCase()} archive`,
      detail:
        typeof rawHist.detail === 'string' && rawHist.detail.trim()
          ? rawHist.detail.trim().slice(0, 260)
          : `Verified participation record from official ${programKey.toUpperCase()} sources. Does not imply accepted student intake.`,
    });
  } else {
    historicalParticipationField = Object.freeze({
      label: 'Historical participation',
      value: Object.freeze({
        year: numYear,
        cohortListed: true,
        linkedRepoCount: confirmedRepos.length,
      }),
      displayValue: `Listed in ${programLabel}`,
      status: isHistoricalSeason ? INTAKE_STATUS.HISTORICAL : INTAKE_STATUS.VERIFIED,
      year: numYear,
      sourceUrl: defaultDirUrl,
      sourceLabel: defaultDirLabel,
      detail: isGSoC
        ? `Officially listed mentoring organization in GSoC ${numYear}. Organization listing does not imply student intake count.`
        : `Listed in the official GSSoC ${numYear} project directory (${confirmedRepos.length} linked ${confirmedRepos.length === 1 ? 'repository' : 'repositories'}). Repository count is NOT student intake.`,
    });
  }

  // Field 5: Intake information availability (reflects actual student slots/accepted students, NOT project counts)
  const hasActualSlots =
    slotsRes.field.value !== null &&
    (slotsRes.field.status === INTAKE_STATUS.VERIFIED || slotsRes.field.status === INTAKE_STATUS.HISTORICAL);
  const hasActualStudents =
    studentsRes.field.value !== null &&
    (studentsRes.field.status === INTAKE_STATUS.VERIFIED || studentsRes.field.status === INTAKE_STATUS.HISTORICAL);
  const hasEstimateOnly =
    !hasActualSlots &&
    !hasActualStudents &&
    (slotsRes.field.status === INTAKE_STATUS.ESTIMATED || studentsRes.field.status === INTAKE_STATUS.ESTIMATED);

  let availabilityStatus;
  let availabilityDisplay;
  let availabilityDetail;
  if (hasActualSlots && hasActualStudents) {
    availabilityStatus =
      slotsRes.field.status === INTAKE_STATUS.HISTORICAL || studentsRes.field.status === INTAKE_STATUS.HISTORICAL
        ? INTAKE_STATUS.HISTORICAL
        : INTAKE_STATUS.VERIFIED;
    availabilityDisplay =
      availabilityStatus === INTAKE_STATUS.HISTORICAL
        ? 'Historical slots & accepted students'
        : 'Verified slots & accepted students';
    availabilityDetail = 'Official student slot and accepted student figures are both available separately.';
  } else if (hasActualSlots) {
    availabilityStatus = slotsRes.field.status;
    availabilityDisplay = 'Partial (student slots only)';
    availabilityDetail = 'Official student slots are available; verified accepted student count is not available.';
  } else if (hasActualStudents) {
    availabilityStatus = studentsRes.field.status;
    availabilityDisplay = 'Partial (accepted students only)';
    availabilityDetail = 'Official accepted student count is available; allocated student slots are not published.';
  } else if (hasEstimateOnly) {
    availabilityStatus = INTAKE_STATUS.ESTIMATED;
    availabilityDisplay = 'Estimate only (actual intake unavailable)';
    availabilityDetail = 'No verified official student count is available; any estimate is shown separately and is not actual intake.';
  } else if (
    slotsRes.field.status === INTAKE_STATUS.NOT_PUBLISHED &&
    studentsRes.field.status === INTAKE_STATUS.NOT_PUBLISHED
  ) {
    availabilityStatus = INTAKE_STATUS.NOT_PUBLISHED;
    availabilityDisplay = 'Not published';
    availabilityDetail = `Official ${programLabel} sources have not published accepted student counts or slots.${
      verifiedProjectCount !== null
        ? ` ${verifiedProjectCount} archived ${numYear} project record(s) are tracked separately and are NOT student intake.`
        : ''
    }`;
  } else {
    availabilityStatus = INTAKE_STATUS.UNAVAILABLE;
    availabilityDisplay = 'Unavailable';
    availabilityDetail = `Reliable student intake data is unavailable in this snapshot.${
      verifiedProjectCount !== null
        ? ` ${verifiedProjectCount} archived ${numYear} project record(s) are tracked separately and are NOT student intake.`
        : ''
    }`;
  }

  if (rejectedClaims.length > 0) {
    availabilityDetail += ` (${rejectedClaims.length} unverified or year-mismatched claim(s) excluded.)`;
  }

  const availabilityField = Object.freeze({
    label: 'Intake information availability',
    value: availabilityStatus,
    displayValue: availabilityDisplay,
    status: availabilityStatus,
    year: numYear,
    sourceUrl: defaultDirUrl,
    sourceLabel: defaultDirLabel,
    detail: availabilityDetail,
  });

  const intake = Object.freeze({
    acceptedStudentSlots: slotsRes.field,
    acceptedStudents: studentsRes.field,
    archivedProjectCount: archivedProjectCountField,
    historicalParticipation: historicalParticipationField,
    availability: availabilityField,
    rejectedClaims: Object.freeze(rejectedClaims.map((r) => Object.freeze(r))),
  });

  const hasFivePlusArchivedProjects = isGSoC && verifiedProjectCount !== null && verifiedProjectCount >= 5;
  const intakeBand = hasFivePlusArchivedProjects
    ? '5+'
    : verifiedProjectCount !== null && verifiedProjectCount >= 2
      ? '2-4'
      : verifiedProjectCount === 1
        ? '1'
        : 'unavailable';
  const hasActualIntake = hasActualSlots || hasActualStudents;
  const intakeLabel = hasActualStudents
    ? studentsRes.field.displayValue
    : hasActualSlots
      ? slotsRes.field.displayValue
      : availabilityDisplay;
  const intakeDetail = availabilityDetail;
  const archivedProjectsLabel = archivedProjectCountField.displayValue;

  // Mentorship availability & accessibility (strictly dated by season; never implies current-season mentorship when historical)
  const hasMentorshipLink = Boolean(ideasUrl);
  const mentorshipStatus = isGSoC
    ? hasMentorshipLink
      ? isHistoricalSeason ? `Ideas list (${numYear} archive)` : 'Ideas list published'
      : 'Ideas list unavailable'
    : hasBeginnerFlag
      ? isHistoricalSeason ? `Beginner-flagged (${numYear})` : 'Beginner-flagged by maintainer'
      : 'Directory entry only';
  const mentorshipDetail = isGSoC
    ? hasMentorshipLink
      ? `Official ${numYear} ideas page linked (${ideasHost || 'external'}).${isHistoricalSeason ? ` Historical ${numYear} snapshot — does not confirm ${numCurrentYear} mentorship availability.` : ''} Mentor response time and friendliness are not measured in this snapshot.`
      : `No ${numYear} ideas list URL recorded. Mentor response time and friendliness are not measured in this snapshot.`
    : hasBeginnerFlag
      ? `Maintainer marked project beginner-friendly in the official GSSoC ${numYear} directory.${isHistoricalSeason ? ` Historical ${numYear} label — does not confirm ${numCurrentYear} eligibility or mentorship.` : ''} Mentor response time and friendliness are not measured in this snapshot.`
      : `Listed in official GSSoC ${numYear} directory without a beginner tag. Mentor response time and friendliness are not measured in this snapshot.`;

  // Documentation clarity (never claims README/CONTRIBUTING was bulk-checked)
  const hasSummary = summary.length >= 25 && !/^GSSoC 2026 accepted project repository maintainer/i.test(summary);
  const docsClarityStatus = isGSoC
    ? hasGithubIdeas
      ? 'GitHub ideas docs linked'
      : hasMentorshipLink && hasSummary
        ? 'Summary + ideas link'
        : hasSummary
          ? 'Summary only'
          : 'Limited metadata'
    : hasSummary
      ? 'Project description listed'
      : 'Short/minimal description';
  const docsClarityDetail =
    'README and CONTRIBUTING clarity are not checked in bulk (avoids extra API requests). Open a repo in Analyzer to inspect docs.';

  // Season classification & current-season recommendation safeguards
  const hasOfficialSource = isOfficialProgramSourceUrl(sourceUrl, programKey);
  const hasSourceError =
    freshnessMeta?.freshnessState === 'refresh-failed' || Boolean(freshnessMeta?.lastRefreshError);
  let seasonStatus;
  let seasonReason;
  if (hasSourceError) {
    seasonStatus = SEASON_STATUS.SOURCE_ERROR;
    seasonReason = `Official source for ${programLabel} failed or returned invalid data; participation cannot be verified as current.`;
  } else if (!hasOfficialSource) {
    seasonStatus = SEASON_STATUS.UNAVAILABLE;
    seasonReason = `Official ${programLabel} source URL is missing or unverified; participation cannot be verified.`;
  } else if (isHistoricalSeason) {
    seasonStatus = SEASON_STATUS.HISTORICAL;
    seasonReason = `Verified participation in ${programLabel} (previous season). ${numCurrentYear} participation is unverified until the official ${numCurrentYear} list is published.`;
  } else if (freshnessMeta?.freshnessState === 'not-yet-published') {
    seasonStatus = SEASON_STATUS.NOT_PUBLISHED;
    seasonReason = `Official ${programLabel} participation roster has not been published yet.`;
  } else if (freshnessMeta?.freshnessState === 'source-unavailable') {
    seasonStatus = SEASON_STATUS.UNAVAILABLE;
    seasonReason = `Official ${programLabel} source could not be verified.`;
  } else {
    seasonStatus = SEASON_STATUS.CURRENT;
    seasonReason = `Verified participation in the active ${programLabel} season.`;
  }

  const seasonBadgeLabel =
    seasonStatus === SEASON_STATUS.HISTORICAL
      ? `HISTORICAL (${numYear})`
      : seasonStatus === SEASON_STATUS.CURRENT
        ? `CURRENT (${numYear})`
        : seasonStatus;

  const isCurrentRecommendation = seasonStatus === SEASON_STATUS.CURRENT;
  const recommendationStatus =
    seasonStatus === SEASON_STATUS.CURRENT
      ? 'CURRENT'
      : seasonStatus === SEASON_STATUS.HISTORICAL
        ? 'HISTORICAL_ONLY'
        : 'UNAVAILABLE';
  const recommendationReason = isCurrentRecommendation
    ? `Verified ${programLabel} participant.`
    : seasonStatus === SEASON_STATUS.HISTORICAL
      ? `Not a current ${numCurrentYear} recommendation: only ${programLabel} historical participation is verified (missing official ${numCurrentYear} roster).`
      : `Not recommended for ${numCurrentYear}: ${seasonReason}`;

  // Historical beginner labels never establish current-season eligibility
  const currentSeasonBeginnerEligible = hasBeginnerFlag && isCurrentRecommendation;
  const beginnerLabelScope = !hasBeginnerFlag
    ? 'none'
    : isCurrentRecommendation
      ? 'current-season'
      : 'historical';

  // Beginner contribution opportunities
  const beginnerOpportunityLabel = isGSoC
    ? primaryRepo
      ? `${confirmedRepos.length} linked ${confirmedRepos.length === 1 ? 'repo' : 'repos'}${hasBeginnerFlag ? ` · primary repo listed (${numYear})` : ''}`
      : 'No GitHub repo linked'
    : hasBeginnerFlag
      ? isHistoricalSeason
        ? `Beginner-flagged in ${numYear} only (not ${numCurrentYear})`
        : 'Officially flagged beginner-friendly'
      : 'Not flagged beginner in directory';

  const assessment = evaluateOrganizationAssessment(
    {
      programKey,
      year: numYear,
      currentSeasonYear: numCurrentYear,
      seasonStatus,
      name: org.name,
      summary,
      languages,
      primaryRepoFullName: primaryRepo?.fullName || null,
      githubOrg: org.githubOrg || null,
      ideasUrl,
      hasMentorshipLink,
      hasGithubIdeas,
      hasBeginnerFlag,
      hasSummary,
    },
    { analysisData, issuesSample, nowMs }
  );

  const { difficultyStatus, difficultyBasisLabel } = formatOrgDifficultyMeta(
    assessment,
    isCurrentRecommendation,
    numYear
  );

  const historicalParticipationYears = Array.isArray(historicalParticipationField.value?.years)
    ? Object.freeze([...historicalParticipationField.value.years])
    : Object.freeze([numYear]);

  const currentSeasonBeginnerIssuesStatus = isCurrentRecommendation
    ? 'Check via Find Beginner Issues (live GitHub search)'
    : `Not verified for ${numCurrentYear} (historical ${numYear} repo only)`;
  const currentSeasonMentorshipStatus = isCurrentRecommendation
    ? hasMentorshipLink ? `Ideas page linked (${numYear})` : 'Unavailable'
    : `Not verified for ${numCurrentYear} (${hasMentorshipLink ? `latest link from ${numYear}` : 'unavailable'})`;

  const bestRepoStars = repos.reduce((max, r) => (typeof r.stars === 'number' && r.stars > max ? r.stars : max), 0);

  return Object.freeze({
    id: `${programKey}-${year}:${org.id}`,
    orgId: org.id,
    programKey,
    programLabel,
    year,
    name: org.name,
    summary,
    githubOrg: org.githubOrg || null,
    primaryRepoFullName: primaryRepo?.fullName || null,
    primaryRepoStars: bestRepoStars > 0 ? bestRepoStars : null,
    confirmedRepoCount: confirmedRepos.length,
    representativeRepos: repos.map((r) => ({
      fullName: r.fullName,
      language: r.language || null,
      stars: typeof r.stars === 'number' ? r.stars : null,
      beginnerFriendlyHint: Boolean(r.beginnerFriendlyHint),
      verificationStatus: r.verificationStatus,
      officialSourceUrl: r.officialSourceUrl || sourceUrl,
    })),
    languages,
    difficulty: assessment.difficulty,
    difficultyScore: assessment.score,
    difficultyStatus,
    difficultyBasisLabel,
    currentSeasonSuitability: assessment.currentSeasonSuitability,
    assessment,
    difficultyReasons: assessment.explanation.influencingEvidence.length > 0
      ? assessment.explanation.influencingEvidence
      : Object.freeze([assessment.explanation.why]),
    seasonStatus,
    seasonBadgeLabel,
    seasonReason,
    currentSeasonYear: numCurrentYear,
    isCurrentRecommendation,
    recommendationStatus,
    recommendationReason,
    beginnerLabelScope,
    currentSeasonBeginnerEligible,
    historicalParticipationYears,
    currentSeasonBeginnerIssuesStatus,
    currentSeasonMentorshipStatus,
    mentorshipYear: numYear,
    verifiedProjectCount,
    archivedProjectCount: verifiedProjectCount,
    archivedProjectsLabel,
    hasFivePlusArchivedProjects,
    hasActualIntake,
    intake,
    intakeBand,
    isHighIntake: hasFivePlusArchivedProjects,
    intakeLabel,
    intakeDetail,
    hasMentorshipLink,
    hasGithubIdeas,
    hasBeginnerFlag,
    mentorshipStatus,
    mentorshipDetail,
    hasSummary,
    docsClarityStatus,
    docsClarityDetail,
    beginnerOpportunityLabel,
    officialUrl,
    sourceUrl,
    ideasUrl,
    lastVerified: org.lastVerified || null,
    isHistorical: isHistoricalSeason,
  });
}

/**
 * Builds evaluated GSoC & GSSoC suitability records from already-loaded directories.
 * Keeps 2026 and 2027 strictly separated (2027 returns [] until officially published).
 */
export function buildGSoCGSSoCSuitabilityEntries({
  getDirectory,
  getFreshnessMeta = null,
  year = 2026,
  currentYear = CURRENT_PROGRAM_SEASON_YEAR,
} = {}) {
  if (typeof getDirectory !== 'function') return [];
  const numYear = Number(year);
  if (numYear !== 2026 && numYear !== 2027) return [];

  const out = [];
  for (const programKey of ['gsoc', 'gssoc']) {
    const programId = `${programKey}-${numYear}`;
    const dir = getDirectory(programId);
    if (!dir || !Array.isArray(dir.organizations) || dir.organizations.length === 0) continue;
    const freshnessMeta = typeof getFreshnessMeta === 'function' ? getFreshnessMeta(programId) : null;
    if (freshnessMeta?.freshnessState === 'refresh-failed' || freshnessMeta?.lastRefreshError) {
      continue;
    }
    for (const org of dir.organizations) {
      const evaluated = evaluateProgramOrgSuitability(org, {
        programKey,
        year: numYear,
        currentYear,
        freshnessMeta,
      });
      if (evaluated) out.push(evaluated);
    }
  }
  return out;
}

/**
 * Filters and sorts evaluated GSoC/GSSoC organization suitability records locally (0 API calls).
 */
export function filterSuitabilityEntries(entries, filters = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const program = String(filters.program || 'all').toLowerCase();
  const difficulty = String(filters.difficulty || 'all').toLowerCase();
  const language = String(filters.language || '').trim().toLowerCase();
  const intake = String(filters.intake || 'all').toLowerCase();
  const mentorship = String(filters.mentorship || 'all').toLowerCase();
  const q = String(filters.q || '').trim().toLowerCase();
  const sort = String(filters.sort || 'suitability').toLowerCase();

  const matched = list.filter((entry) => {
    if (program !== 'all' && entry.programKey !== program) return false;

    if (difficulty === 'easy' && entry.difficulty !== ORG_DIFFICULTY_LEVELS.EASY) return false;
    if (difficulty === 'medium' && entry.difficulty !== ORG_DIFFICULTY_LEVELS.MEDIUM) return false;
    if (difficulty === 'hard' && entry.difficulty !== ORG_DIFFICULTY_LEVELS.HARD) return false;
    if (
      difficulty === 'easy-medium' &&
      entry.difficulty !== ORG_DIFFICULTY_LEVELS.EASY &&
      entry.difficulty !== ORG_DIFFICULTY_LEVELS.MEDIUM
    ) {
      return false;
    }
    if (difficulty === 'insufficient' && entry.difficulty !== ORG_DIFFICULTY_LEVELS.INSUFFICIENT) return false;

    if (language && !entry.languages.some((l) => String(l).toLowerCase() === language)) {
      return false;
    }

    if (intake === '5+' && !entry.hasFivePlusArchivedProjects && !entry.isHighIntake) return false;
    if (intake === '2-4' && entry.intakeBand !== '2-4') return false;
    if (intake === '1+' && entry.verifiedProjectCount === null) return false;
    if (intake === 'unavailable' && entry.verifiedProjectCount !== null) return false;
    if (intake === 'verified-intake' && !entry.hasActualIntake) return false;

    if (mentorship === 'has-ideas' && !entry.hasMentorshipLink) return false;
    if (mentorship === 'beginner-flag' && !entry.hasBeginnerFlag) return false;
    if (mentorship === 'has-docs' && !(entry.hasSummary && (entry.hasMentorshipLink || entry.officialUrl))) {
      return false;
    }

    if (q) {
      const hay = [
        entry.name,
        entry.summary,
        entry.githubOrg || '',
        entry.primaryRepoFullName || '',
        entry.languages.join(' '),
        ...entry.representativeRepos.map((r) => r.fullName),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });

  const diffRank = {
    [ORG_DIFFICULTY_LEVELS.EASY]: 0,
    [ORG_DIFFICULTY_LEVELS.MEDIUM]: 1,
    [ORG_DIFFICULTY_LEVELS.HARD]: 2,
    [ORG_DIFFICULTY_LEVELS.INSUFFICIENT]: 3,
  };
  matched.sort((a, b) => {
    if (sort === 'intake-desc') {
      const ai = a.verifiedProjectCount ?? -1;
      const bi = b.verifiedProjectCount ?? -1;
      if (bi !== ai) return bi - ai;
      return a.name.localeCompare(b.name);
    }
    if (sort === 'name-asc') {
      return a.name.localeCompare(b.name);
    }
    // Default: Easy -> Medium -> Hard -> Insufficient Information, then high verified intake, then GitHub repo present, then name
    const dr = (diffRank[a.difficulty] ?? 4) - (diffRank[b.difficulty] ?? 4);
    if (dr !== 0) return dr;
    const ai = a.verifiedProjectCount ?? -1;
    const bi = b.verifiedProjectCount ?? -1;
    if (bi !== ai) return bi - ai;
    const ar = a.primaryRepoFullName ? 0 : 1;
    const br = b.primaryRepoFullName ? 0 : 1;
    if (ar !== br) return ar - br;
    return a.name.localeCompare(b.name);
  });

  return matched;
}

function cleanIssueBodyText(rawBody) {
  const sliced = rawBody.slice(0, MAX_BODY_SCAN_CHARS);
  return sliced
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/^>\s*.*$/gm, ' ')
    .replace(/_No response_/gi, ' ')
    .replace(/\r\n/g, '\n')
    .trim();
}

const GITHUB_REPO_SLUG_RE =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\/[A-Za-z0-9._-]{1,100}$/;
const DUPLICATE_SCOPE_LIMITATION =
  'Search-page scope only: batch duplicate/related detection inspects only issues returned in the current search page (0 per-issue GitHub API calls).';

function normalizeValidRepoSlug(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!GITHUB_REPO_SLUG_RE.test(trimmed)) return null;
  const parts = trimmed.split('/');
  if (parts.length !== 2 || !parts[1] || parts[1] === '.' || parts[1] === '..' || parts[1].endsWith('.')) {
    return null;
  }
  return trimmed;
}

function emptyBodyEvidence(status, charCount = null) {
  return {
    status,
    charCount,
    wordCount: status === 'empty' ? 0 : null,
    isMinimal: status === 'empty',
    hasActionableDetail: false,
    referencedFiles: [],
    referencedFilesCount: 0,
    checklistCount: 0,
    hasMultiAreaScope: false,
    mentionsLargeScopeNumber: false,
    estimatedFileScope: 'unknown',
    hasSmallDocEditOnly: false,
    hasCodeBlock: false,
    hasClearSteps: false,
    hasExpectedBehavior: false,
    hasOnlyExternalReference: false,
    complexityHits: [],
    highSeverityHitCount: 0,
    complexityLevel: 'none',
    prerequisiteHints: [],
    explicitPrerequisites: false,
    dependencyRefs: [],
    hasDependencyUpgrade: false,
    hasExternalBlocker: false,
    testingLevel: 'none-mentioned',
    testingHits: [],
    hasTestingDetails: false,
    skills: [],
    hasComplexVerb: false,
    duplicateRefs: [],
    relatedRefs: [],
  };
}

function isLikelyFilePath(candidate) {
  if (!candidate || candidate.length > 120) return false;
  if (/^(?:https?:|www\.|v?\d+\.\d+)/i.test(candidate)) return false;
  if (/\.(?:com|org|net|io|dev|edu|gov|png|jpg|jpeg|gif|svg|webp|pdf|zip)$/i.test(candidate)) return false;
  return true;
}

/**
 * Deterministically extracts compact, structured evidence from a GitHub issue body
 * without returning or retaining raw markdown text. Zero AI/LLM, safe bounded scan.
 * @param {unknown} rawBody
 */
export function extractIssueBodyEvidence(rawBody) {
  if (rawBody === undefined) return emptyBodyEvidence('unavailable', null);
  if (rawBody === null || typeof rawBody !== 'string') return emptyBodyEvidence('empty', 0);

  const cleaned = cleanIssueBodyText(rawBody);
  if (!cleaned) return emptyBodyEvidence('empty', 0);

  const charCount = cleaned.length;
  const words = cleaned.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const hasCodeBlock = /```[\s\S]{3,}?```/.test(cleaned);
  const hasClearSteps = CLEAR_STEPS_RE.test(cleaned);
  const hasExpectedBehavior = EXPECTED_BEHAVIOR_RE.test(cleaned);

  CHECKLIST_ITEM_RE.lastIndex = 0;
  const checklistMatches = cleaned.match(CHECKLIST_ITEM_RE) || [];
  const checklistCount = Math.min(99, checklistMatches.length);

  // Extract concrete file paths while skipping URLs & image links
  const textWithoutUrls = cleaned.replace(/https?:\/\/\S+/gi, ' ');
  const fileSet = new Set();
  FILE_PATH_RE.lastIndex = 0;
  let fm;
  while ((fm = FILE_PATH_RE.exec(textWithoutUrls)) !== null) {
    const candidate = fm[1];
    if (isLikelyFilePath(candidate)) fileSet.add(candidate);
    if (fileSet.size >= 20) break;
  }
  const allFiles = [...fileSet];
  const referencedFiles = allFiles.slice(0, 8);
  const referencedFilesCount = allFiles.length;

  // Mask markdown/text filenames before complexity checks so `docs/security.md` does not trigger Security/auth
  const complexityText = textWithoutUrls.replace(DOC_FILE_TOKEN_RE, ' [doc-file] ');
  const complexityHits = [];
  let highSeverityHitCount = 0;
  for (const rule of BODY_COMPLEXITY_RULES) {
    if (rule.re.test(complexityText)) {
      complexityHits.push(rule.label);
      if (rule.severity === 'high') highSeverityHitCount += 1;
    }
  }
  const hasDependencyUpgrade = complexityHits.includes('Dependency upgrade');
  const hasMultiAreaScope = MULTI_AREA_SCOPE_RE.test(complexityText);
  const mentionsLargeScopeNumber = LARGE_SCOPE_COUNT_RE.test(complexityText);
  const hasComplexVerb = COMPLEX_VERB_RE.test(complexityText);

  const complexityLevel =
    highSeverityHitCount > 0 || complexityHits.length >= 2 || mentionsLargeScopeNumber
      ? 'high'
      : complexityHits.length === 1 || hasMultiAreaScope
        ? 'moderate'
        : 'none';

  const estimatedFileScope =
    referencedFilesCount >= 5 || hasMultiAreaScope || mentionsLargeScopeNumber || checklistCount >= 6
      ? 'broad'
      : referencedFilesCount >= 2 || checklistCount >= 3
        ? 'few-files'
        : referencedFilesCount === 1
          ? 'single-file'
          : 'unknown';

  const onlyDocFiles =
    allFiles.length === 0 || allFiles.every((f) => DOC_FILE_EXT_RE.test(f));
  const hasSmallDocEditOnly =
    onlyDocFiles &&
    DOC_ONLY_VERB_RE.test(cleaned) &&
    complexityHits.length === 0 &&
    !hasMultiAreaScope &&
    !mentionsLargeScopeNumber &&
    !hasComplexVerb;

  // Prerequisites
  const explicitPrerequisites = EXPLICIT_PREREQ_RE.test(cleaned);
  const prerequisiteHints = [];
  if (/\bdocker|docker-compose|container\b/i.test(cleaned)) prerequisiteHints.push('Docker / container environment');
  if (/\bpostgres(?:ql)?|mysql|sqlite|mongodb|redis|database setup\b/i.test(cleaned)) prerequisiteHints.push('Local database setup');
  if (/\bapi key|credentials?|oauth app|secrets?\b/i.test(cleaned)) prerequisiteHints.push('External API credentials');
  if (/\bprior pr|internal architecture|familiar(?:ity)? with|must understand|deep knowledge\b/i.test(cleaned)) {
    prerequisiteHints.push('Prior codebase familiarity');
  }
  if (HARD_DOMAIN_RE.test(complexityText)) prerequisiteHints.push('Specialized domain knowledge');

  // Dependencies & blockers
  const depRefSet = new Set();
  BLOCKER_REF_RE.lastIndex = 0;
  let bm;
  while ((bm = BLOCKER_REF_RE.exec(cleaned)) !== null) {
    const hashMatch = bm[0].match(/(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#\d+/);
    if (hashMatch) depRefSet.add(hashMatch[0]);
    if (depRefSet.size >= 6) break;
  }
  const dependencyRefs = [...depRefSet];
  const hasExternalBlocker = dependencyRefs.length > 0 || EXTERNAL_BLOCKER_PHRASE_RE.test(cleaned);

  // Testing requirements
  const testingHits = [];
  if (/\be2e|end[- ]to[- ]end|playwright|cypress\b/i.test(cleaned)) testingHits.push('E2E tests');
  if (/\bintegration test/i.test(cleaned)) testingHits.push('Integration tests');
  if (/\bunit test|pytest|vitest|jest|mocha|junit|spec\b/i.test(cleaned)) testingHits.push('Unit tests');
  if (/\bregression test/i.test(cleaned)) testingHits.push('Regression test');
  if (/\bbenchmark/i.test(cleaned)) testingHits.push('Benchmarking');
  if (/\bmanual(?:ly)? (?:test|verify|check|repro)|screenshot|screen recording\b/i.test(cleaned)) testingHits.push('Manual verification');
  if (/\blink check|markdownlint|spell[- ]?check|prettier|eslint|lint\b/i.test(cleaned)) testingHits.push('Docs / lint check');
  if (/\bci\b|github actions|workflow/i.test(cleaned)) testingHits.push('CI checks');

  const testingLevel =
    testingHits.some((h) => h === 'E2E tests' || h === 'Integration tests' || h === 'Benchmarking')
      ? 'integration-or-e2e'
      : testingHits.some((h) => h === 'Unit tests' || h === 'Regression test')
        ? 'unit'
        : testingHits.some((h) => h === 'Manual verification' || h === 'CI checks')
          ? 'manual-and-ci'
          : testingHits.includes('Docs / lint check')
            ? 'minimal'
            : 'none-mentioned';

  const hasTestingDetails = testingLevel !== 'none-mentioned';

  // Detect placeholder/external-only bodies honestly
  const isMinimal =
    charCount < 40 ||
    wordCount < 8 ||
    MINIMAL_PLACEHOLDER_RE.test(cleaned);
  const hasOnlyExternalReference =
    wordCount < 25 && EXTERNAL_ONLY_REF_RE.test(cleaned) && !hasClearSteps && referencedFilesCount === 0;

  const hasActionableDetail =
    !isMinimal &&
    !hasOnlyExternalReference &&
    (hasClearSteps || hasExpectedBehavior || referencedFilesCount > 0 || hasTestingDetails || hasCodeBlock || checklistCount > 0 || wordCount >= 18);

  const skills = [];
  for (const rule of SKILL_RULES) {
    if (rule.re.test(complexityText)) skills.push(rule.skill);
    if (skills.length >= 4) break;
  }

  const extractIssueRefs = (re) => {
    const refs = [];
    const seenRef = new Set();
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(cleaned)) !== null) {
      const hasExplicitUrl = Boolean(m[1]);
      const rawSlug = m[1] || m[3] || null;
      const repoSlug = rawSlug ? normalizeValidRepoSlug(rawSlug) : null;
      if (rawSlug && !repoSlug) continue;
      const num = Number(m[2] || m[4]);
      if (!Number.isSafeInteger(num) || num <= 0) continue;
      const key = `${(repoSlug || '').toLowerCase()}#${num}`;
      if (seenRef.has(key)) continue;
      seenRef.add(key);
      refs.push({ repo: repoSlug, number: num, hasExplicitUrl });
      if (refs.length >= 5) break;
    }
    return refs;
  };
  const duplicateRefs = extractIssueRefs(DUPLICATE_REF_RE);
  const relatedRefs = extractIssueRefs(RELATED_REF_RE);

  return {
    status: 'present',
    charCount,
    wordCount,
    isMinimal,
    hasActionableDetail,
    referencedFiles,
    referencedFilesCount,
    checklistCount,
    hasMultiAreaScope,
    mentionsLargeScopeNumber,
    estimatedFileScope,
    hasSmallDocEditOnly,
    hasCodeBlock,
    hasClearSteps,
    hasExpectedBehavior,
    hasOnlyExternalReference,
    complexityHits: complexityHits.slice(0, 6),
    highSeverityHitCount,
    complexityLevel,
    prerequisiteHints: prerequisiteHints.slice(0, 5),
    explicitPrerequisites,
    dependencyRefs,
    hasDependencyUpgrade,
    hasExternalBlocker,
    testingLevel,
    testingHits: testingHits.slice(0, 5),
    hasTestingDetails,
    skills,
    hasComplexVerb,
    duplicateRefs,
    relatedRefs,
  };
}

function resolveBodyEvidence(issue) {
  if (typeof issue.body === 'string' || issue.body === null) {
    return extractIssueBodyEvidence(issue.body);
  }
  const raw = issue.descriptionEvidence;
  if (raw && typeof raw === 'object' && (raw.status === 'present' || raw.status === 'empty' || raw.status === 'unavailable')) {
    return {
      ...emptyBodyEvidence(raw.status, Number.isFinite(raw.charCount) ? raw.charCount : null),
      ...raw,
      referencedFiles: Array.isArray(raw.referencedFiles) ? raw.referencedFiles.slice(0, 8) : [],
      complexityHits: Array.isArray(raw.complexityHits) ? raw.complexityHits.slice(0, 6) : [],
      prerequisiteHints: Array.isArray(raw.prerequisiteHints) ? raw.prerequisiteHints.slice(0, 5) : [],
      dependencyRefs: Array.isArray(raw.dependencyRefs) ? raw.dependencyRefs.slice(0, 6) : [],
      testingHits: Array.isArray(raw.testingHits) ? raw.testingHits.slice(0, 5) : [],
      skills: Array.isArray(raw.skills) ? raw.skills.slice(0, 4) : [],
      duplicateRefs: Array.isArray(raw.duplicateRefs) ? raw.duplicateRefs.slice(0, 5) : [],
      relatedRefs: Array.isArray(raw.relatedRefs) ? raw.relatedRefs.slice(0, 5) : [],
    };
  }
  return emptyBodyEvidence('unavailable', null);
}

function resolveRepoContext(issue, repoMeta, repoAnalysis) {
  const analysisTree = Array.isArray(repoAnalysis?.treeEntries) ? repoAnalysis.treeEntries : [];
  const treePaths = analysisTree.map((e) => (typeof e?.path === 'string' ? e.path : '')).filter(Boolean);
  const treeKnownComplete = Boolean(repoAnalysis && !repoAnalysis.treeTruncated && treePaths.length > 0);
  const hasRichAnalysis = Boolean(
    repoAnalysis &&
      typeof repoAnalysis === 'object' &&
      (treePaths.length > 0 ||
        (repoAnalysis.metadata && typeof repoAnalysis.metadata === 'object') ||
        (repoAnalysis.languages && typeof repoAnalysis.languages === 'object' && Object.keys(repoAnalysis.languages).length > 0) ||
        (Array.isArray(repoAnalysis.setupGuides) && repoAnalysis.setupGuides.length > 0) ||
        Boolean(repoAnalysis.ciWorkflowPath))
  );

  const analysisPrimaryLang =
    typeof repoAnalysis?.metadata?.language === 'string' && repoAnalysis.metadata.language.trim()
      ? repoAnalysis.metadata.language.trim()
      : Array.isArray(repoAnalysis?.languages)
        ? String(repoAnalysis.languages[0]?.name || repoAnalysis.languages[0] || '').trim()
        : repoAnalysis?.languages && typeof repoAnalysis.languages === 'object'
          ? String(Object.keys(repoAnalysis.languages)[0] || '').trim()
          : '';

  const repoLanguage = String(
    analysisPrimaryLang || repoMeta?.language || issue.repository?.primaryLanguage || ''
  ).trim();
  const rawAnalysisArchived = repoAnalysis?.metadata?.archived;
  const rawIssueArchived = issue.repository?.isArchived;
  let repoArchiveStatus = 'unknown';
  let repoArchiveProvenance = 'unavailable';
  if (rawAnalysisArchived === true || rawIssueArchived === true) {
    repoArchiveStatus = 'archived';
    repoArchiveProvenance = 'verified';
  } else if (rawAnalysisArchived === false || rawIssueArchived === false) {
    repoArchiveStatus = 'active';
    repoArchiveProvenance = 'verified';
  }
  const isRepoArchived = repoArchiveStatus === 'archived';

  const hasPartialMeta = Boolean(
    repoMeta?.language ||
      repoMeta?.beginnerFriendlyHint ||
      (Array.isArray(repoMeta?.languages) && repoMeta.languages.length > 0) ||
      issue.repository?.primaryLanguage
  );

  const status = hasRichAnalysis ? 'rich' : hasPartialMeta ? 'partial' : 'missing';
  const hasTestsInRepo = hasRichAnalysis
    ? Boolean(
        repoAnalysis.ciWorkflowPath ||
          (Array.isArray(repoAnalysis.setupGuides) && repoAnalysis.setupGuides.some((g) => g?.category === 'test')) ||
          treePaths.some((p) => /(?:^|\/)(?:tests?|__tests__|spec)\//i.test(p))
      )
    : false;
  const hasSetupGuideInRepo = hasRichAnalysis
    ? Boolean(Array.isArray(repoAnalysis.setupGuides) && repoAnalysis.setupGuides.length > 0)
    : false;

  return {
    status,
    repoLanguage,
    isRepoArchived,
    repoArchiveStatus,
    repoArchiveProvenance,
    treePaths,
    treeKnownComplete,
    hasTestsInRepo,
    hasSetupGuideInRepo,
    isLargeCodebase: treeKnownComplete && treePaths.length >= 400,
    isSmallCodebase: treeKnownComplete && treePaths.length < 60,
  };
}

/**
 * Deterministically classifies issue activity freshness from `updatedAt` (never `createdAt`).
 * Thresholds: Fresh <= 30 days, Aging 31–90 days, Stale > 90 days, Unknown when missing/malformed.
 */
export function evaluateIssueFreshness(issue, { nowMs = Date.now() } = {}) {
  const rawUpdated = typeof issue?.updatedAt === 'string'
    ? issue.updatedAt.trim()
    : typeof issue?.updated_at === 'string'
      ? issue.updated_at.trim()
      : '';
  const rawCreated = typeof issue?.createdAt === 'string'
    ? issue.createdAt.trim()
    : typeof issue?.created_at === 'string'
      ? issue.created_at.trim()
      : '';

  const createdMs = rawCreated && !Number.isNaN(Date.parse(rawCreated)) ? Date.parse(rawCreated) : null;
  const createdAt = createdMs !== null ? rawCreated : null;
  const updatedMs = rawUpdated && !Number.isNaN(Date.parse(rawUpdated)) ? Date.parse(rawUpdated) : null;

  if (updatedMs === null) {
    return Object.freeze({
      status: ISSUE_FRESHNESS.UNKNOWN,
      ageDays: null,
      lastUpdatedAt: null,
      lastUpdatedDateStr: null,
      createdAt,
      provenance: 'unavailable',
      thresholds: ISSUE_FRESHNESS_THRESHOLDS,
      explanation: createdAt
        ? `Last updated timestamp is unavailable or malformed (issue creation date ${createdAt.slice(0, 10)} is not treated as recent activity).`
        : 'Last updated timestamp is unavailable or malformed.',
    });
  }

  const ageDays = Math.max(0, Math.floor((nowMs - updatedMs) / 86_400_000));
  const lastUpdatedDateStr = new Date(updatedMs).toISOString().slice(0, 10);
  let status;
  let explanation;

  if (ageDays <= ISSUE_FRESHNESS_THRESHOLDS.FRESH_MAX_DAYS) {
    status = ISSUE_FRESHNESS.FRESH;
    explanation = `Fresh: last updated ${lastUpdatedDateStr} (${ageDays}d ago, within <= ${ISSUE_FRESHNESS_THRESHOLDS.FRESH_MAX_DAYS}d active window).`;
  } else if (ageDays <= ISSUE_FRESHNESS_THRESHOLDS.AGING_MAX_DAYS) {
    status = ISSUE_FRESHNESS.AGING;
    explanation = `Aging: last updated ${lastUpdatedDateStr} (${ageDays}d ago, within ${ISSUE_FRESHNESS_THRESHOLDS.FRESH_MAX_DAYS + 1}–${ISSUE_FRESHNESS_THRESHOLDS.AGING_MAX_DAYS}d window — confirm before starting).`;
  } else {
    status = ISSUE_FRESHNESS.STALE;
    explanation = `Stale: last updated ${lastUpdatedDateStr} (${ageDays}d ago, exceeds ${ISSUE_FRESHNESS_THRESHOLDS.AGING_MAX_DAYS}d threshold — verify with maintainers).`;
  }

  return Object.freeze({
    status,
    ageDays,
    lastUpdatedAt: rawUpdated,
    lastUpdatedDateStr,
    createdAt,
    provenance: 'verified',
    thresholds: ISSUE_FRESHNESS_THRESHOLDS,
    explanation,
  });
}

function tokenizeIssueTitle(title) {
  const cleaned = String(title || '')
    .toLowerCase()
    .replace(DOC_FILE_TOKEN_RE, ' ')
    .replace(/[^a-z0-9_\s]/g, ' ');
  return new Set(cleaned.split(/\s+/).filter((t) => t.length >= 2 && !TITLE_STOPWORDS.has(t)));
}

function extractTitleFileSet(title, bodyEvidence) {
  const files = new Set((bodyEvidence?.referencedFiles || []).map((f) => f.toLowerCase()));
  FILE_PATH_RE.lastIndex = 0;
  let m;
  const raw = String(title || '');
  while ((m = FILE_PATH_RE.exec(raw)) !== null) {
    if (isLikelyFilePath(m[1])) files.add(m[1].toLowerCase());
    if (files.size >= 10) break;
  }
  return files;
}

function buildGithubIssueRefUrl(repoFullName, targetNumber, peerMap) {
  const validRepo = normalizeValidRepoSlug(repoFullName);
  if (!validRepo || !Number.isSafeInteger(targetNumber) || targetNumber <= 0) return '';
  const peer = peerMap?.get(`${validRepo.toLowerCase()}#${targetNumber}`);
  if (peer) {
    const peerUrl = sanitizeExternalUrl(peer.htmlUrl || peer.html_url || '', '');
    try {
      if (peerUrl) {
        const parsed = new URL(peerUrl);
        if (
          parsed.origin === 'https://github.com' &&
          parsed.pathname.toLowerCase() === `/${validRepo.toLowerCase()}/issues/${targetNumber}`
        ) {
          return peerUrl;
        }
      }
    } catch {
      // Fall back to canonical issue URL below
    }
  }
  return sanitizeExternalUrl(`https://github.com/${validRepo}/issues/${targetNumber}`, '');
}

function detectDuplicateOrRelated({
  issue,
  title,
  repoFullName,
  lowerLabels,
  stateReason,
  bodyEvidence,
  peers,
}) {
  const normalizedHomeRepo = normalizeValidRepoSlug(repoFullName) || '';
  const homeRepoLower = normalizedHomeRepo.toLowerCase();
  const issueNum = Number(issue.number);
  const peerList = Array.isArray(peers) ? peers.filter((p) => p && typeof p === 'object') : [];
  const peerByRepoAndNum = new Map();
  for (const p of peerList) {
    const pRepo = normalizeValidRepoSlug(String(p.repository?.fullName || normalizedHomeRepo || ''))?.toLowerCase() || '';
    if (pRepo && Number.isSafeInteger(Number(p.number))) {
      peerByRepoAndNum.set(`${pRepo}#${Number(p.number)}`, p);
    }
  }

  const filterNonSelfRefs = (refs) =>
    refs.filter((ref) => {
      const refRepo = ref.repo || normalizedHomeRepo;
      if (!refRepo) return false;
      if (refRepo.toLowerCase() === homeRepoLower && ref.number === issueNum) return false;
      return true;
    });

  // 1. Explicit duplicate reference verified in issue body (rejects self-refs; requires URL/peer proof for cross-repo)
  const validDuplicateRefs = filterNonSelfRefs(bodyEvidence.duplicateRefs);
  if (validDuplicateRefs.length > 0) {
    const ref = validDuplicateRefs[0];
    const targetRepo = ref.repo || normalizedHomeRepo;
    const isCrossRepoReference = Boolean(ref.repo && homeRepoLower && ref.repo.toLowerCase() !== homeRepoLower);
    const targetLabel = isCrossRepoReference ? `${targetRepo}#${ref.number}` : `#${ref.number}`;
    const peerExists = Boolean(targetRepo && peerByRepoAndNum.has(`${targetRepo.toLowerCase()}#${ref.number}`));
    const hasVerifiedCrossRepoProof = !isCrossRepoReference || Boolean(ref.hasExplicitUrl) || peerExists;
    const targetUrl = buildGithubIssueRefUrl(targetRepo, ref.number, peerByRepoAndNum);

    if (!hasVerifiedCrossRepoProof) {
      return Object.freeze({
        status: ISSUE_DUPLICATE_STATUS.LIKELY_DUPLICATE,
        provenance: 'estimate',
        targetNumber: ref.number,
        targetRepoFullName: targetRepo || null,
        targetLabel,
        targetUrl: null,
        isCrossRepoReference: true,
        hasVerifiedTargetUrl: false,
        scopeLimitation: DUPLICATE_SCOPE_LIMITATION,
        reason: `Unverified cross-repository reference to ${targetLabel} without an explicit GitHub issue URL — confirm ownership and duplicate status on GitHub.`,
      });
    }

    return Object.freeze({
      status: ISSUE_DUPLICATE_STATUS.VERIFIED_DUPLICATE,
      provenance: targetUrl ? 'verified' : 'estimate',
      targetNumber: ref.number,
      targetRepoFullName: targetRepo || null,
      targetLabel,
      targetUrl: targetUrl || null,
      isCrossRepoReference,
      hasVerifiedTargetUrl: Boolean(targetUrl),
      scopeLimitation: DUPLICATE_SCOPE_LIMITATION,
      reason:
        stateReason === 'duplicate'
          ? `Closed on GitHub as a duplicate of ${targetLabel}.`
          : isCrossRepoReference
            ? `Issue description cites validated cross-repository duplicate URL ${targetLabel}.`
            : `Issue description explicitly marks it as a duplicate of ${targetLabel}.`,
    });
  }

  // 2. Duplicate label / state_reason without an explicit target URL -> Likely Duplicate
  if (stateReason === 'duplicate' || lowerLabels.includes('duplicate') || /\bduplicate\b/i.test(title)) {
    return Object.freeze({
      status: ISSUE_DUPLICATE_STATUS.LIKELY_DUPLICATE,
      provenance: 'estimate',
      targetNumber: null,
      targetRepoFullName: normalizedHomeRepo || null,
      targetLabel: null,
      targetUrl: null,
      isCrossRepoReference: false,
      hasVerifiedTargetUrl: false,
      scopeLimitation: DUPLICATE_SCOPE_LIMITATION,
      reason: 'Marked duplicate in labels, title, or GitHub state, without a verified original issue link.',
    });
  }

  // 3. Explicit related issue citation in body
  const validRelatedRefs = filterNonSelfRefs(bodyEvidence.relatedRefs);
  if (validRelatedRefs.length > 0) {
    const ref = validRelatedRefs[0];
    const targetRepo = ref.repo || normalizedHomeRepo;
    const isCrossRepoReference = Boolean(ref.repo && homeRepoLower && ref.repo.toLowerCase() !== homeRepoLower);
    const targetLabel = isCrossRepoReference ? `${targetRepo}#${ref.number}` : `#${ref.number}`;
    const targetUrl = buildGithubIssueRefUrl(targetRepo, ref.number, peerByRepoAndNum);
    return Object.freeze({
      status: ISSUE_DUPLICATE_STATUS.RELATED,
      provenance: !isCrossRepoReference || ref.hasExplicitUrl ? 'verified' : 'estimate',
      targetNumber: ref.number,
      targetRepoFullName: targetRepo || null,
      targetLabel,
      targetUrl: targetUrl || null,
      isCrossRepoReference,
      hasVerifiedTargetUrl: Boolean(targetUrl),
      scopeLimitation: DUPLICATE_SCOPE_LIMITATION,
      reason: isCrossRepoReference
        ? `Description references cross-repository issue ${targetLabel} (verify relationship on GitHub).`
        : `Description references related issue ${targetLabel}.`,
    });
  }

  // 4. Same-repository peer comparison within existing search batch (never marks Verified Duplicate from titles alone)
  const myTokens = tokenizeIssueTitle(title);
  const myFiles = extractTitleFileSet(title, bodyEvidence);
  let bestPeer = null;
  let bestScore = 0;
  let bestOverlap = 0;
  let bestDisjointFiles = false;

  if (normalizedHomeRepo && myTokens.size >= 2 && peerList.length > 1) {
    for (const peer of peerList) {
      const peerRepo = normalizeValidRepoSlug(String(peer.repository?.fullName || normalizedHomeRepo))?.toLowerCase() || '';
      if (peerRepo !== homeRepoLower) continue;
      if (Number(peer.number) === issueNum) continue;

      const peerTitle = String(peer.title || '').trim();
      if (!peerTitle) continue;
      const peerTokens = tokenizeIssueTitle(peerTitle);
      if (peerTokens.size < 2) continue;

      let overlap = 0;
      for (const t of myTokens) {
        if (peerTokens.has(t)) overlap += 1;
      }
      if (overlap < 2) continue;
      const unionSize = myTokens.size + peerTokens.size - overlap;
      const jaccard = unionSize > 0 ? overlap / unionSize : 0;

      const peerBodyEvidence = resolveBodyEvidence(peer);
      const peerFiles = extractTitleFileSet(peerTitle, peerBodyEvidence);
      let sharedFile = false;
      for (const f of myFiles) {
        if (peerFiles.has(f)) sharedFile = true;
      }
      const disjointFiles = myFiles.size > 0 && peerFiles.size > 0 && !sharedFile;

      const weightedScore = sharedFile ? Math.min(1, jaccard + 0.15) : jaccard;
      if (weightedScore > bestScore) {
        bestScore = weightedScore;
        bestOverlap = overlap;
        bestPeer = peer;
        bestDisjointFiles = disjointFiles;
      }
    }
  }

  if (bestPeer) {
    const rawPeerUrl = sanitizeExternalUrl(bestPeer.htmlUrl || bestPeer.html_url || '', '');
    let targetUrl = '';
    try {
      if (rawPeerUrl) {
        const parsed = new URL(rawPeerUrl);
        if (
          parsed.origin === 'https://github.com' &&
          parsed.pathname.toLowerCase().startsWith(`/${homeRepoLower}/issues/`)
        ) {
          targetUrl = rawPeerUrl;
        }
      }
    } catch {
      targetUrl = '';
    }
    const targetLabel = `#${bestPeer.number}`;
    if (!bestDisjointFiles && bestOverlap >= 3 && bestScore >= 0.78) {
      return Object.freeze({
        status: ISSUE_DUPLICATE_STATUS.LIKELY_DUPLICATE,
        provenance: 'estimate',
        targetNumber: Number(bestPeer.number),
        targetRepoFullName: normalizedHomeRepo,
        targetLabel,
        targetUrl: targetUrl || null,
        isCrossRepoReference: false,
        hasVerifiedTargetUrl: Boolean(targetUrl),
        scopeLimitation: DUPLICATE_SCOPE_LIMITATION,
        reason: `Similar title to ${targetLabel} in the same repository — check manually (similar titles alone never prove a duplicate).`,
      });
    }
    if (bestScore >= 0.45 && bestOverlap >= 2) {
      return Object.freeze({
        status: ISSUE_DUPLICATE_STATUS.RELATED,
        provenance: 'estimate',
        targetNumber: Number(bestPeer.number),
        targetRepoFullName: normalizedHomeRepo,
        targetLabel,
        targetUrl: targetUrl || null,
        isCrossRepoReference: false,
        hasVerifiedTargetUrl: Boolean(targetUrl),
        scopeLimitation: DUPLICATE_SCOPE_LIMITATION,
        reason: bestDisjointFiles
          ? `Related wording to ${targetLabel} targeting a different file — confirm scope overlap manually.`
          : `Related topic to ${targetLabel} in the same repository.`,
      });
    }
  }

  return Object.freeze({
    status: ISSUE_DUPLICATE_STATUS.NONE,
    provenance: peerList.length > 1 || bodyEvidence.status === 'present' ? 'verified' : 'unavailable',
    targetNumber: null,
    targetRepoFullName: null,
    targetLabel: null,
    targetUrl: null,
    isCrossRepoReference: false,
    hasVerifiedTargetUrl: false,
    scopeLimitation: DUPLICATE_SCOPE_LIMITATION,
    reason: 'No duplicate or closely related issue detected in inspected text or current search page.',
  });
}

/**
 * Deterministically evaluates a GitHub issue using issue description evidence (when available)
 * plus optional repository context (`repoMeta`, Core Analyzer `repoAnalysis`, and batch `peers`).
 * Strictly separates technical difficulty, beginner suitability, freshness, availability/actionability,
 * duplicate/related detection, official GitHub labels, and evidence confidence.
 * Never defaults missing/unknown state to Open and never triggers network requests.
 */
export function evaluateBeginnerIssue(issue, repoMeta = null, options = {}) {
  if (!issue || typeof issue !== 'object') return null;

  const repoAnalysis = options?.repoAnalysis || null;
  const nowMs = Number.isFinite(Number(options?.nowMs)) ? Number(options.nowMs) : Date.now();
  const peers = options?.peers || null;
  const title = String(issue.title || '').trim();
  const labels = Array.isArray(issue.labels)
    ? issue.labels.map((l) => (typeof l === 'string' ? l : l?.name || '')).filter(Boolean)
    : [];
  const lowerLabels = labels.map((l) => l.trim().toLowerCase());
  const titleAndLabels = `${title} ${lowerLabels.join(' ')}`;

  const rawState = typeof issue.state === 'string' ? issue.state.trim().toUpperCase() : '';
  const state = rawState === 'OPEN' || rawState === 'CLOSED' ? rawState : 'UNKNOWN';
  const stateReason =
    typeof issue.stateReason === 'string'
      ? issue.stateReason
      : typeof issue.state_reason === 'string'
        ? issue.state_reason
        : null;
  const isOpen = state === 'OPEN';
  const isClosed = state === 'CLOSED';
  const isStateUnknown = state === 'UNKNOWN';

  const hasAssigneeField =
    Array.isArray(issue.assignees) ||
    (issue.assignee !== undefined && issue.assignee !== null) ||
    typeof issue.isUnassigned === 'boolean';
  const isUnassigned = Array.isArray(issue.assignees)
    ? issue.assignees.length === 0 && !issue.assignee && issue.isUnassigned !== false
    : issue.assignee
      ? false
      : issue.isUnassigned === true;

  const isDraft = Boolean(
    issue.isDraft === true ||
      issue.draft === true ||
      lowerLabels.some((l) => DRAFT_LABELS.has(l)) ||
      /^(?:\[(?:wip|draft)\]|(?:wip|draft):)/i.test(title)
  );
  const isLocked = Boolean(issue.isLocked === true || issue.locked === true);
  const activeLockReason =
    typeof issue.activeLockReason === 'string' && issue.activeLockReason.trim()
      ? issue.activeLockReason.trim()
      : typeof issue.active_lock_reason === 'string' && issue.active_lock_reason.trim()
        ? issue.active_lock_reason.trim()
        : null;
  const htmlUrl = sanitizeExternalUrl(issue.htmlUrl || issue.html_url || '', '');
  const isInaccessible = Boolean(issue.isInaccessible === true || (!htmlUrl && isStateUnknown && !title));

  const commentsCount =
    issue.commentsCount !== undefined &&
    issue.commentsCount !== null &&
    issue.commentsCount !== '' &&
    Number.isFinite(Number(issue.commentsCount)) &&
    Number(issue.commentsCount) >= 0
      ? Number(issue.commentsCount)
      : issue.comments !== undefined &&
          issue.comments !== null &&
          issue.comments !== '' &&
          Number.isFinite(Number(issue.comments)) &&
          Number(issue.comments) >= 0
        ? Number(issue.comments)
        : null;

  // 1. Official GitHub labels (preserved separately from Repology recommendations)
  const officialGoodFirstIssueLabels = labels.filter((l) => CANONICAL_GFI_LABELS.has(l.trim().toLowerCase()));
  const maintainerBeginnerLabels = labels.filter((l) => OTHER_BEGINNER_LABELS.has(l.trim().toLowerCase()));
  const hasOfficialGoodFirstIssueLabel = officialGoodFirstIssueLabels.length > 0;
  const hasDocsLabel = lowerLabels.some((l) => l === 'documentation' || l === 'docs' || l === 'doc');
  const hasBlockerLabel = lowerLabels.some((l) => BLOCKER_LABELS.has(l));

  // 2. Direct issue description & repository context
  const bodyEvidence = resolveBodyEvidence(issue);
  const repoContext = resolveRepoContext(issue, repoMeta, repoAnalysis);
  const repoLanguage = repoContext.repoLanguage;
  const isSystemsRepo = SYSTEMS_LANGS.has(repoLanguage.toLowerCase());

  const matchedFilesInRepo =
    repoContext.treePaths.length > 0 && bodyEvidence.referencedFiles.length > 0
      ? bodyEvidence.referencedFiles.filter((filePath) => {
          const norm = filePath.replace(/^\.?\//, '').toLowerCase();
          return repoContext.treePaths.some((p) => p.toLowerCase() === norm || p.toLowerCase().endsWith(`/${norm}`));
        })
      : [];

  // Mask doc filenames in title when detecting complexity (e.g. `docs/security.md`)
  const titleComplexityText = title.replace(DOC_FILE_TOKEN_RE, ' [doc-file] ');
  const titleComplexityHits = [];
  let titleHighSeverityCount = 0;
  for (const rule of BODY_COMPLEXITY_RULES) {
    if (rule.re.test(titleComplexityText)) {
      titleComplexityHits.push(rule.label);
      if (rule.severity === 'high') titleHighSeverityCount += 1;
    }
  }
  const hasComplexTitleExtra = COMPLEX_TITLE_EXTRA_RE.test(`${titleComplexityText} ${lowerLabels.join(' ')}`);
  const combinedComplexityHits = [...new Set([...titleComplexityHits, ...bodyEvidence.complexityHits])];
  const combinedHighSeverityCount = titleHighSeverityCount + bodyEvidence.highSeverityHitCount;
  const hasMultiAreaScope = bodyEvidence.hasMultiAreaScope || bodyEvidence.estimatedFileScope === 'broad';
  const hasSubstantialComplexity =
    combinedHighSeverityCount > 0 ||
    combinedComplexityHits.length >= 2 ||
    hasComplexTitleExtra ||
    bodyEvidence.mentionsLargeScopeNumber ||
    bodyEvidence.estimatedFileScope === 'broad';
  const hasModerateComplexity =
    !hasSubstantialComplexity && (combinedComplexityHits.length === 1 || bodyEvidence.hasMultiAreaScope || bodyEvidence.estimatedFileScope === 'few-files');

  const isConcreteSmallDocTitle =
    !NON_DOC_CODE_TARGET_RE.test(titleComplexityText) &&
    (CONCRETE_SMALL_SCOPE_RE.test(title) ||
      (DOC_TARGET_TITLE_RE.test(title) && (hasDocsLabel || /\b(typo|spelling|broken link|dead link|404|readme|docs\/)/i.test(title))));
  const isConcreteSmallScope =
    !hasSubstantialComplexity &&
    !hasModerateComplexity &&
    (isConcreteSmallDocTitle || bodyEvidence.hasSmallDocEditOnly);
  const isFocusedUiOrTest = FOCUSED_UI_TEST_RE.test(titleAndLabels) && !hasSubstantialComplexity;
  const isDocOnlyFix = isConcreteSmallScope && !bodyEvidence.hasComplexVerb && !bodyEvidence.hasDependencyUpgrade;

  const repoFullName = String(issue.repository?.fullName || repoMeta?.fullName || '');
  const freshness = evaluateIssueFreshness(issue, { nowMs });
  const duplicateInfo = detectDuplicateOrRelated({
    issue,
    title,
    repoFullName,
    lowerLabels,
    stateReason,
    bodyEvidence,
    peers,
  });

  // 3. Actionability check (closed, unknown status, inaccessible, archived repo, locked, draft, assigned, blocked, duplicate)
  let isActionable = true;
  let availabilityStatus = 'Actionable';
  let actionabilityReason = null;
  if (isInaccessible) {
    isActionable = false;
    availabilityStatus = 'Inaccessible';
    actionabilityReason = 'Issue record is missing or inaccessible on GitHub.';
  } else if (isClosed) {
    isActionable = false;
    availabilityStatus = 'Closed';
    actionabilityReason = `Issue is closed on GitHub${stateReason ? ` (${stateReason})` : ''}.`;
  } else if (isStateUnknown || !isOpen) {
    isActionable = false;
    availabilityStatus = 'Unknown';
    actionabilityReason = 'Issue state is Unknown; confirm open/closed status on GitHub before starting.';
  } else if (repoContext.isRepoArchived) {
    isActionable = false;
    availabilityStatus = 'Archived Repo';
    actionabilityReason = 'Repository is archived on GitHub; new contributions are not accepted.';
  } else if (isLocked) {
    isActionable = false;
    availabilityStatus = 'Locked';
    actionabilityReason = `Issue is locked on GitHub${activeLockReason ? ` (${activeLockReason})` : ''}; contributors cannot reply or claim it.`;
  } else if (isDraft) {
    isActionable = false;
    availabilityStatus = 'Draft / WIP';
    actionabilityReason = 'Issue is marked Draft / WIP and is not ready for contributors.';
  } else if (!hasAssigneeField) {
    isActionable = false;
    availabilityStatus = 'Assignee unknown';
    actionabilityReason = 'Assignee state unavailable; confirm on GitHub before starting.';
  } else if (!isUnassigned) {
    isActionable = false;
    availabilityStatus = 'Assigned';
    actionabilityReason = 'Issue is already assigned on GitHub.';
  } else if (duplicateInfo.status === ISSUE_DUPLICATE_STATUS.VERIFIED_DUPLICATE) {
    isActionable = false;
    availabilityStatus = 'Duplicate';
    actionabilityReason = `Verified duplicate of ${duplicateInfo.targetLabel || 'another issue'}.`;
  } else if (hasBlockerLabel) {
    isActionable = false;
    availabilityStatus = 'Blocked';
    actionabilityReason = 'Issue carries a blocker, meta, RFC, or discussion label.';
  } else if (bodyEvidence.hasExternalBlocker) {
    isActionable = false;
    availabilityStatus = 'Blocked';
    actionabilityReason = `Issue description indicates a blocker${bodyEvidence.dependencyRefs.length > 0 ? ` (${bodyEvidence.dependencyRefs.join(', ')})` : ''}.`;
  }

  // 4. Three strict confidence states (never pretend Verified when evidence is missing)
  let confidence;
  if (bodyEvidence.status === 'present' && bodyEvidence.hasActionableDetail && repoContext.status === 'rich') {
    confidence = ASSESSMENT_CONFIDENCE.VERIFIED;
  } else if (
    (bodyEvidence.status === 'present' && !bodyEvidence.isMinimal && !bodyEvidence.hasOnlyExternalReference) ||
    isConcreteSmallScope ||
    hasSubstantialComplexity ||
    hasBlockerLabel
  ) {
    confidence = ASSESSMENT_CONFIDENCE.ESTIMATED;
  } else {
    confidence = ASSESSMENT_CONFIDENCE.INSUFFICIENT;
  }

  // Explicit honesty disclosures
  const evidenceLimitations = [];
  if (bodyEvidence.status === 'unavailable') {
    evidenceLimitations.push('Issue description was unavailable and could not be inspected.');
  } else if (bodyEvidence.status === 'empty') {
    evidenceLimitations.push('Issue has an empty or missing description on GitHub.');
  } else if (bodyEvidence.hasOnlyExternalReference) {
    evidenceLimitations.push('Issue description only points to an external link/thread without enough task detail.');
  } else if (bodyEvidence.isMinimal) {
    evidenceLimitations.push('Issue description is too brief to confirm scope, prerequisites, or testing.');
  }
  if (repoContext.status === 'missing') {
    evidenceLimitations.push('Repository context (language, file tree, setup, tests) is unavailable.');
  } else if (repoContext.status === 'partial') {
    evidenceLimitations.push('Full repository context (file tree, setup, tests) has not been inspected yet.');
  } else if (!repoContext.treeKnownComplete) {
    evidenceLimitations.push('Repository file tree is truncated or incomplete.');
  }
  if (repoContext.repoArchiveStatus === 'unknown') {
    evidenceLimitations.push(
      'Repository archive status is unavailable from REST search metadata (never assumed active; click Analyze Repo to verify).'
    );
  }
  if (commentsCount === null) {
    evidenceLimitations.push('Discussion comment count was unavailable or malformed.');
  }
  evidenceLimitations.push('Changed-file count is unavailable until a pull request or diff exists.');

  // 5. Reasons & cautions
  const reasons = [];
  const cautions = [];

  if (bodyEvidence.status === 'present' && bodyEvidence.hasActionableDetail) {
    reasons.push('Issue description was inspected and includes concrete task details.');
  }
  if (isConcreteSmallScope) {
    reasons.push('Evidence points to a focused docs, typo, link, or formatting change.');
  }
  if (hasOfficialGoodFirstIssueLabel) {
    reasons.push('Official GitHub "good first issue" label is present (treated as a maintainer hint, not proof of difficulty).');
  } else if (maintainerBeginnerLabels.length > 0) {
    reasons.push(`Maintainer added beginner label (${maintainerBeginnerLabels.join(', ')}) on GitHub (not proof of difficulty).`);
  }
  if (matchedFilesInRepo.length > 0) {
    reasons.push(`Confirmed referenced file(s) exist in the inspected repository (${matchedFilesInRepo.slice(0, 3).join(', ')}).`);
  }
  if (isActionable && isUnassigned) {
    reasons.push('Currently open and unassigned on GitHub.');
  } else if (actionabilityReason) {
    cautions.push(actionabilityReason);
  }
  if (repoMeta?.beginnerFriendlyHint) {
    reasons.push('Listed as beginner-oriented in the program directory snapshot.');
  }

  if (hasSubstantialComplexity) {
    cautions.push(
      `Substantial complexity detected${combinedComplexityHits.length > 0 ? ` (${combinedComplexityHits.join(', ')})` : ''}${bodyEvidence.mentionsLargeScopeNumber || bodyEvidence.estimatedFileScope === 'broad' ? ' with broad multi-file scope' : ''}.`
    );
  } else if (hasModerateComplexity) {
    cautions.push(
      `Moderate complexity signals detected${combinedComplexityHits.length > 0 ? ` (${combinedComplexityHits.join(', ')})` : ''}.`
    );
  }
  if (isSystemsRepo && !isDocOnlyFix) {
    cautions.push(`Repository uses ${repoLanguage}, which can raise setup and debugging difficulty.`);
  }
  if (commentsCount >= 10) {
    cautions.push(`Long discussion (${commentsCount} comments) may hide edge cases or changing requirements.`);
  }
  if (confidence !== ASSESSMENT_CONFIDENCE.VERIFIED) {
    cautions.push(
      confidence === ASSESSMENT_CONFIDENCE.INSUFFICIENT
        ? 'Insufficient evidence to verify beginner suitability; inspect the issue on GitHub before starting.'
        : 'Heuristic estimate only — confirm scope and requirements on GitHub before starting.'
    );
  }
  for (const limit of evidenceLimitations) {
    if (!cautions.includes(limit)) cautions.push(limit);
  }

  // 6. Technical difficulty (strictly Unknown when evidence is inadequate; never Easy on substantial complexity)
  let difficultyScore = null;
  let difficulty = 'Unknown';
  if (confidence !== ASSESSMENT_CONFIDENCE.INSUFFICIENT) {
    let rawScore = 4;
    if (isConcreteSmallScope && !hasModerateComplexity && !hasSubstantialComplexity) {
      rawScore -= 2;
      if (bodyEvidence.hasSmallDocEditOnly && bodyEvidence.estimatedFileScope === 'single-file') {
        rawScore -= 0.5;
      }
    } else if (
      bodyEvidence.hasActionableDetail &&
      bodyEvidence.estimatedFileScope === 'single-file' &&
      !hasSubstantialComplexity &&
      !hasModerateComplexity
    ) {
      rawScore -= 0.5;
    }

    if (isConcreteSmallScope && !hasSubstantialComplexity && isUnassigned && commentsCount <= 3) {
      rawScore -= 0.5;
    }
    if (hasSubstantialComplexity) {
      rawScore += 3;
      if (combinedComplexityHits.length >= 2 || hasMultiAreaScope || bodyEvidence.mentionsLargeScopeNumber) {
        rawScore += 1;
      }
    } else if (hasModerateComplexity) {
      rawScore += 1;
    }
    if (bodyEvidence.testingLevel === 'integration-or-e2e') {
      rawScore += 1;
    } else if (bodyEvidence.testingLevel === 'unit' && !isConcreteSmallScope) {
      rawScore += 0.5;
    }
    if (!isDocOnlyFix && isSystemsRepo) {
      rawScore += 1;
    }
    if (!isDocOnlyFix && repoContext.isLargeCodebase) {
      rawScore += 0.5;
    }
    if (typeof commentsCount === 'number' && commentsCount >= 10) {
      rawScore += 1;
    }
    if (hasBlockerLabel || bodyEvidence.hasExternalBlocker) {
      rawScore += 2;
    }
    if (!isUnassigned && hasAssigneeField) {
      rawScore += 1;
    }

    difficultyScore = Math.max(1, Math.min(10, Math.round(rawScore)));
    // Hard floors: substantial complexity can NEVER receive an Easy score
    if (hasSubstantialComplexity) {
      const hardFloor =
        combinedComplexityHits.length >= 2 ||
        hasMultiAreaScope ||
        bodyEvidence.mentionsLargeScopeNumber ||
        isSystemsRepo ||
        (typeof commentsCount === 'number' && commentsCount >= 10) ||
        hasBlockerLabel
          ? 7
          : 5;
      difficultyScore = Math.max(hardFloor, difficultyScore);
    } else if (hasModerateComplexity) {
      difficultyScore = Math.max(4, difficultyScore);
    }

    difficulty = classifyDifficultyBand(difficultyScore);
  }

  // 7. Five structured assessment dimensions
  const skillsSet = new Set();
  if (repoLanguage && !isDocOnlyFix) {
    skillsSet.add(repoLanguage);
  }
  for (const rule of SKILL_RULES) {
    if (rule.re.test(titleAndLabels)) skillsSet.add(rule.skill);
  }
  for (const skill of bodyEvidence.skills) skillsSet.add(skill);
  for (const hint of bodyEvidence.prerequisiteHints) skillsSet.add(hint);
  const requiredSkills = skillsSet.size > 0 ? [...skillsSet].slice(0, 5) : ['Not specified (check repository)'];
  const prerequisites = Object.freeze({
    items: Object.freeze(requiredSkills),
    source:
      bodyEvidence.status === 'present' && repoContext.status !== 'missing'
        ? 'body+repo'
        : repoContext.status !== 'missing'
          ? 'repo-only'
          : bodyEvidence.status === 'present'
            ? 'title-only'
            : 'unavailable',
    detail:
      skillsSet.size > 0
        ? bodyEvidence.explicitPrerequisites
          ? 'Prerequisites drawn from issue description and available repository context.'
          : 'Estimated from issue text, labels, and available repository language.'
        : 'Prerequisites unavailable (missing description and repository language).',
  });

  const fileCountNote =
    bodyEvidence.referencedFilesCount > 0
      ? `${bodyEvidence.referencedFilesCount} file path(s) mentioned in issue description (actual PR diff count unavailable in GitHub REST issue search).`
      : 'Exact changed-file count unavailable in GitHub REST issue search; open on GitHub to confirm.';

  const scopeLevel =
    hasSubstantialComplexity || bodyEvidence.estimatedFileScope === 'broad'
      ? 'large'
      : hasModerateComplexity || bodyEvidence.estimatedFileScope === 'few-files'
        ? 'medium'
        : isConcreteSmallScope || (bodyEvidence.hasActionableDetail && bodyEvidence.estimatedFileScope === 'single-file')
          ? 'small'
          : 'unknown';

  const scopeLabel =
    scopeLevel === 'large'
      ? 'Broad / multi-area scope signaled'
      : scopeLevel === 'medium'
        ? 'Moderate scope (few files or targeted logic)'
        : scopeLevel === 'small'
          ? bodyEvidence.estimatedFileScope === 'single-file'
            ? 'Small scope (single referenced file)'
            : 'Small scope (focused docs, copy, or formatting)'
          : 'Unclear scope (insufficient issue detail)';

  const taskScope = Object.freeze({
    level: scopeLevel,
    label: scopeLabel,
    referencedFiles: Object.freeze(bodyEvidence.referencedFiles),
    matchedFilesInRepo: Object.freeze(matchedFilesInRepo),
    checklistCount: bodyEvidence.checklistCount,
    fileCountNote,
  });

  const complexityLevel = hasSubstantialComplexity
    ? 'high'
    : hasModerateComplexity
      ? 'moderate'
      : isDocOnlyFix || (bodyEvidence.hasActionableDetail && !hasModerateComplexity)
        ? 'low'
        : isSystemsRepo
          ? 'high'
          : 'unknown';

  const codebaseComplexity =
    complexityLevel === 'high'
      ? `High (${combinedComplexityHits.length > 0 ? combinedComplexityHits.join(', ') : isSystemsRepo ? `${repoLanguage} systems stack` : 'broad scope signaled'})`
      : complexityLevel === 'moderate'
        ? `Moderate (${combinedComplexityHits.join(', ') || 'targeted logic change'})`
        : complexityLevel === 'low'
          ? isDocOnlyFix
            ? 'Low (documentation/text surface)'
            : 'Low (isolated change with inspected details)'
          : repoMeta?.beginnerFriendlyHint
            ? 'Unknown (project has beginner hint, but issue details are insufficient)'
            : 'Unknown until description and repository are inspected';

  const technicalComplexity = Object.freeze({
    level: complexityLevel,
    signals: Object.freeze(combinedComplexityHits),
    label: codebaseComplexity,
  });

  const depNotes = [];
  if (hasBlockerLabel) depNotes.push('Issue carries a blocker/RFC/meta label.');
  if (bodyEvidence.dependencyRefs.length > 0) depNotes.push(`References blocker/dependency: ${bodyEvidence.dependencyRefs.join(', ')}.`);
  if (bodyEvidence.hasExternalBlocker && bodyEvidence.dependencyRefs.length === 0) depNotes.push('Issue description mentions waiting on an upstream blocker or decision.');
  if (bodyEvidence.hasDependencyUpgrade) depNotes.push('Involves dependency upgrade or library migration.');
  const depStatus =
    hasBlockerLabel || bodyEvidence.hasExternalBlocker
      ? 'blocked'
      : bodyEvidence.hasDependencyUpgrade
        ? 'detected'
        : bodyEvidence.status === 'present'
          ? 'none-mentioned'
          : 'unavailable';
  const dependencies = Object.freeze({
    status: depStatus,
    refs: Object.freeze(bodyEvidence.dependencyRefs),
    notes: Object.freeze(depNotes),
    label:
      depStatus === 'blocked'
        ? depNotes.join(' ')
        : depStatus === 'detected'
          ? depNotes.join(' ')
          : depStatus === 'none-mentioned'
            ? 'No blockers or dependencies mentioned in issue description.'
            : 'Unavailable (issue description could not be inspected).',
  });

  const testingLevel = bodyEvidence.hasTestingDetails
    ? bodyEvidence.testingLevel
    : isDocOnlyFix
      ? 'minimal'
      : TEST_REQUIREMENT_RE.test(titleAndLabels)
        ? 'unit'
        : 'unknown';
  const testingItems =
    bodyEvidence.testingHits.length > 0
      ? bodyEvidence.testingHits
      : isDocOnlyFix
        ? ['Review formatting / links']
        : repoContext.hasTestsInRepo
          ? ['Repository has tests/CI (confirm issue requirements)']
          : [];
  const testingRequired =
    bodyEvidence.testingHits.length > 0
      ? bodyEvidence.testingHits.join(', ')
      : isDocOnlyFix
        ? 'Minimal (review formatting/links)'
        : TEST_REQUIREMENT_RE.test(titleAndLabels)
          ? 'Writing or running tests likely required'
          : BUG_DEBUG_RE.test(titleAndLabels)
            ? 'Reproducing and debugging issue likely required'
            : repoContext.hasTestsInRepo
              ? 'Repository uses automated tests/CI (confirm requirement on issue)'
              : 'Not stated (check issue and CONTRIBUTING)';
  const testingRequirements = Object.freeze({
    level: testingLevel,
    items: Object.freeze(testingItems),
    label: testingRequired,
  });

  const setupRequired = isDocOnlyFix
    ? 'Light (often editable on GitHub or quick docs preview)'
    : repoContext.hasSetupGuideInRepo
      ? 'Local dev setup required (setup commands detected in Analyzer cache)'
      : 'Local dev setup likely required (use Analyze Repo > Setup)';

  const estimatedEffort =
    difficultyScore === null
      ? 'Estimate: Unavailable (insufficient information)'
      : difficultyScore <= 2
        ? 'Estimate: ~30 min – 2 hours'
        : difficultyScore === 3
          ? 'Estimate: ~2 – 4 hours'
          : difficultyScore <= 6
            ? 'Estimate: ~0.5 – 2 days'
            : difficultyScore <= 8
              ? 'Estimate: ~2 – 5 days'
              : 'Estimate: ~1+ week (or multi-PR)';

  // 8. Independent Repology beginner suitability & recommendation eligibility (NEVER inferred solely from Easy or GFI label)
  const hasIndependentBeginnerEvidence =
    isConcreteSmallScope ||
    (bodyEvidence.hasActionableDetail &&
      bodyEvidence.estimatedFileScope === 'single-file' &&
      !hasSubstantialComplexity &&
      !hasModerateComplexity);

  const exclusionReasons = [];
  if (!isActionable && actionabilityReason) {
    exclusionReasons.push(actionabilityReason);
  }
  if (freshness.status === ISSUE_FRESHNESS.STALE) {
    exclusionReasons.push(`Stale activity (${freshness.ageDays}d since last update, > ${ISSUE_FRESHNESS_THRESHOLDS.AGING_MAX_DAYS}d threshold).`);
    cautions.push(`Issue is Stale (${freshness.explanation}); confirm with maintainers before investing effort.`);
  } else if (freshness.status === ISSUE_FRESHNESS.UNKNOWN) {
    exclusionReasons.push('Last updated timestamp unavailable (freshness is Unknown).');
  }
  if (duplicateInfo.status === ISSUE_DUPLICATE_STATUS.LIKELY_DUPLICATE) {
    exclusionReasons.push(duplicateInfo.reason);
    cautions.push(duplicateInfo.reason);
  } else if (duplicateInfo.status === ISSUE_DUPLICATE_STATUS.RELATED) {
    cautions.push(duplicateInfo.reason);
  }
  if (confidence === ASSESSMENT_CONFIDENCE.INSUFFICIENT) {
    exclusionReasons.push('Insufficient evidence in description and repository context.');
  }
  if (difficulty !== 'Easy' || hasSubstantialComplexity || hasModerateComplexity) {
    exclusionReasons.push(`Technical difficulty (${difficulty}) or scope exceeds introductory starter level.`);
  }
  if (depStatus === 'blocked') {
    exclusionReasons.push('Blocked by an external issue or maintainer decision.');
  }
  if (!hasIndependentBeginnerEvidence) {
    exclusionReasons.push('Missing independent beginner-task evidence beyond GitHub label.');
  }

  const isRepologyRecommended = exclusionReasons.length === 0;

  const beginnerSuitability =
    !isActionable ||
    difficulty === 'Hard' ||
    hasSubstantialComplexity ||
    duplicateInfo.status === ISSUE_DUPLICATE_STATUS.VERIFIED_DUPLICATE
      ? BEGINNER_SUITABILITY.NOT_SUITABLE
      : isRepologyRecommended
        ? BEGINNER_SUITABILITY.SUITABLE
        : BEGINNER_SUITABILITY.REVIEW_NEEDED;

  const recommendationSource = hasOfficialGoodFirstIssueLabel && isRepologyRecommended
    ? 'both'
    : hasOfficialGoodFirstIssueLabel
      ? 'official-only'
      : isRepologyRecommended
        ? 'repology-only'
        : 'not-recommended';

  const recommendationLabel =
    recommendationSource === 'both'
      ? 'Official "good first issue" + Repology pick'
      : recommendationSource === 'official-only'
        ? !isActionable
          ? 'Official "good first issue" (not actionable)'
          : freshness.status === ISSUE_FRESHNESS.STALE
            ? 'Official "good first issue" (stale — excluded)'
            : freshness.status === ISSUE_FRESHNESS.UNKNOWN
              ? 'Official "good first issue" (activity unknown)'
              : duplicateInfo.status === ISSUE_DUPLICATE_STATUS.LIKELY_DUPLICATE
                ? 'Official "good first issue" (likely duplicate)'
                : confidence === ASSESSMENT_CONFIDENCE.INSUFFICIENT
                  ? 'Official "good first issue" (insufficient info)'
                  : 'Official "good first issue" (review scope)'
        : recommendationSource === 'repology-only'
          ? 'Repology recommendation (no official label)'
          : !isActionable
            ? 'Not actionable as a first issue'
            : freshness.status === ISSUE_FRESHNESS.STALE
              ? 'Excluded: Stale issue (> 90d)'
              : freshness.status === ISSUE_FRESHNESS.UNKNOWN
                ? 'Excluded: Activity timestamp unknown'
                : duplicateInfo.status === ISSUE_DUPLICATE_STATUS.LIKELY_DUPLICATE
                  ? 'Excluded: Likely duplicate'
                  : confidence === ASSESSMENT_CONFIDENCE.INSUFFICIENT
                    ? 'Insufficient info (review on GitHub)'
                    : 'Not recommended as a first issue';

  const recommendationEligibility = Object.freeze({
    eligible: isRepologyRecommended,
    statusLabel: isRepologyRecommended ? 'Eligible Recommendation' : !isActionable ? 'Excluded (Unavailable)' : 'Excluded (Review Needed)',
    exclusionReasons: Object.freeze([...new Set(exclusionReasons)]),
  });

  return Object.freeze({
    id: String(issue.id || `${repoFullName}#${issue.number}`),
    number: issue.number,
    title,
    htmlUrl,
    repoFullName,
    programLabel: repoMeta?.programLabel || null,
    state,
    stateReason,
    isUnassigned,
    assignmentKnown: hasAssigneeField,
    isDraft,
    isLocked,
    activeLockReason,
    isRepoArchived: repoContext.isRepoArchived,
    repoArchiveStatus: repoContext.repoArchiveStatus,
    repoArchiveProvenance: repoContext.repoArchiveProvenance,
    isInaccessible,
    availabilityStatus,
    isActionable,
    actionabilityReason,
    freshness,
    duplicateInfo,
    recommendationEligibility,
    commentsCount,
    createdAt: freshness.createdAt,
    updatedAt: freshness.lastUpdatedAt,
    labels: Object.freeze(labels),
    officialGoodFirstIssueLabels: Object.freeze(officialGoodFirstIssueLabels),
    maintainerBeginnerLabels: Object.freeze(maintainerBeginnerLabels),
    difficultyScore,
    difficulty,
    confidence,
    beginnerSuitability,
    bodyStatus: bodyEvidence.status,
    repoContextStatus: repoContext.status,
    assessmentSource: 'deterministic-rules-v2',
    hasOfficialGoodFirstIssueLabel,
    isRepologyRecommended,
    recommendationSource,
    recommendationLabel,
    requiredSkills: Object.freeze(requiredSkills),
    prerequisites,
    taskScope,
    technicalComplexity,
    dependencies,
    testingRequirements,
    scopeLabel,
    fileCountNote,
    codebaseComplexity,
    testingRequired,
    setupRequired,
    estimatedEffort,
    evidenceLimitations: Object.freeze(evidenceLimitations),
    reasons: Object.freeze(reasons.length > 0 ? reasons : ['Public issue returned by GitHub search.']),
    cautions: Object.freeze([...new Set(cautions)]),
  });
}

/**
 * Evaluates an entire fetched batch of issues together so peer relationships (Likely Duplicate / Related Issue)
 * are detected purely locally with 0 extra GitHub requests.
 */
export function evaluateBeginnerIssueBatch(rawIssues, resolveContext = null, { nowMs = Date.now() } = {}) {
  const list = Array.isArray(rawIssues) ? rawIssues.filter((i) => i && typeof i === 'object') : [];
  return list
    .map((item) => {
      const ctx = typeof resolveContext === 'function' ? resolveContext(item) || {} : resolveContext || {};
      return evaluateBeginnerIssue(item, ctx.repoMeta || null, {
        repoAnalysis: ctx.repoAnalysis || null,
        peers: list,
        nowMs,
      });
    })
    .filter(Boolean);
}

/**
 * Filters evaluated beginner issues client-side without extra GitHub requests.
 */
export function filterEvaluatedIssues(evaluatedIssues, filters = {}) {
  const list = Array.isArray(evaluatedIssues) ? evaluatedIssues : [];
  const source = String(filters.source || 'all').toLowerCase();
  const difficulty = String(filters.difficulty || 'all').toLowerCase();
  const confidence = String(filters.confidence || 'all').toLowerCase();
  const freshness = String(filters.freshness || 'all').toLowerCase();
  const actionability = String(filters.actionability || 'all').toLowerCase();

  const confidenceRank = {
    [ASSESSMENT_CONFIDENCE.VERIFIED]: 0,
    [ASSESSMENT_CONFIDENCE.ESTIMATED]: 1,
    [ASSESSMENT_CONFIDENCE.INSUFFICIENT]: 2,
  };
  const freshnessRank = {
    [ISSUE_FRESHNESS.FRESH]: 0,
    [ISSUE_FRESHNESS.AGING]: 1,
    [ISSUE_FRESHNESS.UNKNOWN]: 2,
    [ISSUE_FRESHNESS.STALE]: 3,
  };

  return list
    .filter((item) => {
      if (source === 'recommended' && !item.isRepologyRecommended) return false;
      if (source === 'official' && !item.hasOfficialGoodFirstIssueLabel) return false;
      if (source === 'repology-only' && item.recommendationSource !== 'repology-only') return false;

      if (difficulty === 'easy' && item.difficulty !== 'Easy') return false;
      if (difficulty === 'medium' && item.difficulty !== 'Medium') return false;
      if (difficulty === 'hard' && item.difficulty !== 'Hard') return false;
      if (difficulty === 'unknown' && item.difficulty !== 'Unknown') return false;
      if (difficulty === 'easy-medium' && item.difficulty !== 'Easy' && item.difficulty !== 'Medium') return false;

      if (confidence === 'verified' && item.confidence !== ASSESSMENT_CONFIDENCE.VERIFIED) return false;
      if (confidence === 'estimated' && item.confidence !== ASSESSMENT_CONFIDENCE.ESTIMATED) return false;
      if (confidence === 'insufficient' && item.confidence !== ASSESSMENT_CONFIDENCE.INSUFFICIENT) return false;

      const fStatus = item.freshness?.status || ISSUE_FRESHNESS.UNKNOWN;
      if (freshness === 'fresh' && fStatus !== ISSUE_FRESHNESS.FRESH) return false;
      if (freshness === 'aging' && fStatus !== ISSUE_FRESHNESS.AGING) return false;
      if (freshness === 'fresh-aging' && fStatus !== ISSUE_FRESHNESS.FRESH && fStatus !== ISSUE_FRESHNESS.AGING) return false;
      if (freshness === 'stale' && fStatus !== ISSUE_FRESHNESS.STALE) return false;
      if (freshness === 'unknown' && fStatus !== ISSUE_FRESHNESS.UNKNOWN) return false;

      if (actionability === 'actionable' && !item.isActionable) return false;
      if (actionability === 'excluded' && (item.isActionable && item.isRepologyRecommended)) return false;

      return true;
    })
    .sort((a, b) => {
      if (a.isRepologyRecommended !== b.isRepologyRecommended) {
        return a.isRepologyRecommended ? -1 : 1;
      }
      if (Boolean(a.isActionable) !== Boolean(b.isActionable)) {
        return a.isActionable ? -1 : 1;
      }
      const fr = (freshnessRank[a.freshness?.status] ?? 4) - (freshnessRank[b.freshness?.status] ?? 4);
      if (fr !== 0) return fr;
      const cr = (confidenceRank[a.confidence] ?? 3) - (confidenceRank[b.confidence] ?? 3);
      if (cr !== 0) return cr;
      const as = typeof a.difficultyScore === 'number' ? a.difficultyScore : 99;
      const bs = typeof b.difficultyScore === 'number' ? b.difficultyScore : 99;
      if (as !== bs) return as - bs;
      return (a.commentsCount ?? 9999) - (b.commentsCount ?? 9999);
    });
}

function normalizePinRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = raw.kind === 'org' || raw.kind === 'issue' ? raw.kind : null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 200) : null;
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 240) : null;
  if (!kind || !id || !title) return null;

  return {
    kind,
    id,
    title,
    programLabel: typeof raw.programLabel === 'string' ? raw.programLabel.slice(0, 60) : '',
    repoFullName: typeof raw.repoFullName === 'string' ? raw.repoFullName.slice(0, 140) : '',
    difficulty:
      raw.difficulty === 'Easy' ||
      raw.difficulty === 'Medium' ||
      raw.difficulty === 'Hard' ||
      raw.difficulty === 'Unknown' ||
      raw.difficulty === ORG_DIFFICULTY_LEVELS.INSUFFICIENT
        ? raw.difficulty
        : '',
    difficultyScore:
      typeof raw.difficultyScore === 'number' && Number.isFinite(raw.difficultyScore)
        ? Math.max(1, Math.min(10, Math.round(raw.difficultyScore)))
        : null,
    confidence:
      raw.confidence === ASSESSMENT_CONFIDENCE.VERIFIED ||
      raw.confidence === ASSESSMENT_CONFIDENCE.ESTIMATED ||
      raw.confidence === ASSESSMENT_CONFIDENCE.INSUFFICIENT
        ? raw.confidence
        : '',
    beginnerSuitability:
      raw.beginnerSuitability === BEGINNER_SUITABILITY.SUITABLE ||
      raw.beginnerSuitability === BEGINNER_SUITABILITY.REVIEW_NEEDED ||
      raw.beginnerSuitability === BEGINNER_SUITABILITY.NOT_SUITABLE
        ? raw.beginnerSuitability
        : '',
    repoArchiveStatus:
      raw.repoArchiveStatus === 'archived' || raw.repoArchiveStatus === 'active' || raw.repoArchiveStatus === 'unknown'
        ? raw.repoArchiveStatus
        : '',
    url: sanitizeExternalUrl(raw.url || '', ''),
    note: typeof raw.note === 'string' ? raw.note.slice(0, 200) : '',
    pinnedAt: typeof raw.pinnedAt === 'string' ? raw.pinnedAt : new Date().toISOString(),
  };
}

/**
 * Browser-only localStorage pin store for GSoC/GSSoC beginner recommendations (no database).
 * Fails cleanly when storage is blocked or quota-exceeded without throwing or faking success.
 */
export function createBeginnerPinStore({ storage = null, storageKey = BEGINNER_PIN_STORAGE_KEY } = {}) {
  const resolveStorage = () => {
    if (storage) return storage;
    try {
      return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
    } catch {
      return null;
    }
  };

  function readAll() {
    const store = resolveStorage();
    if (!store) return { ok: false, items: [], error: 'Browser storage is unavailable.' };
    try {
      const raw = store.getItem(storageKey);
      if (!raw) return { ok: true, items: [], error: null };
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return { ok: true, items: [], error: null };
      const items = parsed.map(normalizePinRecord).filter(Boolean).slice(0, MAX_BEGINNER_PINS);
      return { ok: true, items, error: null };
    } catch {
      return { ok: false, items: [], error: 'Could not read saved pins from browser storage.' };
    }
  }

  function writeAll(items) {
    const store = resolveStorage();
    if (!store) return { ok: false, items: [], error: 'Browser storage is blocked or unavailable.' };
    try {
      const bounded = items.slice(0, MAX_BEGINNER_PINS);
      store.setItem(storageKey, JSON.stringify(bounded));
      return { ok: true, items: bounded, error: null };
    } catch {
      return { ok: false, items: [], error: 'Could not save pins (browser storage blocked or full).' };
    }
  }

  return {
    list() {
      return readAll();
    },
    isPinned(id) {
      const { items } = readAll();
      return items.some((p) => p.id === id);
    },
    toggle(candidate) {
      const normalized = normalizePinRecord(candidate);
      if (!normalized) return { ok: false, pinned: false, items: readAll().items, error: 'Invalid pin item.' };
      const current = readAll();
      if (!current.ok && current.error === 'Browser storage is unavailable.') {
        return { ok: false, pinned: false, items: [], error: current.error };
      }
      const existingIdx = current.items.findIndex((p) => p.id === normalized.id);
      if (existingIdx >= 0) {
        const next = current.items.filter((_, idx) => idx !== existingIdx);
        const saved = writeAll(next);
        return saved.ok
          ? { ok: true, pinned: false, items: saved.items, error: null }
          : { ok: false, pinned: true, items: current.items, error: saved.error };
      }
      const next = [normalized, ...current.items];
      const saved = writeAll(next);
      return saved.ok
        ? { ok: true, pinned: true, items: saved.items, error: null }
        : { ok: false, pinned: false, items: current.items, error: saved.error };
    },
    update(id, patch) {
      if (!id || !patch || typeof patch !== 'object') {
        return { ok: false, updated: false, items: readAll().items, error: 'Invalid update.' };
      }
      const current = readAll();
      if (!current.ok) return { ok: false, updated: false, items: current.items, error: current.error };
      const idx = current.items.findIndex((p) => p.id === id);
      if (idx < 0) return { ok: true, updated: false, items: current.items, error: null };
      const merged = normalizePinRecord({
        ...current.items[idx],
        ...patch,
        id: current.items[idx].id,
        pinnedAt: current.items[idx].pinnedAt,
      });
      if (!merged) return { ok: false, updated: false, items: current.items, error: 'Invalid pin item.' };
      const next = current.items.map((p, i) => (i === idx ? merged : p));
      const saved = writeAll(next);
      return saved.ok
        ? { ok: true, updated: true, items: saved.items, error: null }
        : { ok: false, updated: false, items: current.items, error: saved.error };
    },
    remove(id) {
      const current = readAll();
      const next = current.items.filter((p) => p.id !== id);
      return writeAll(next);
    },
    clear() {
      return writeAll([]);
    },
  };
}
