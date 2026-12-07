/**
 * Shared validation, strict allowlists, safe URL guards, and canonical cache-key builders
 * for Repology Hub serverless endpoints.
 */

export const MAX_QUERY_LENGTH = 120;
export const MAX_REPO_PER_PAGE = 30;
export const MAX_REPO_PAGE = 33; // 33 * 30 = 990 <= GitHub Search 1,000-result cap
export const MAX_ISSUE_PER_PAGE = 25;
export const MAX_SEARCH_RESULTS = 1000;

export const ALLOWED_LANGUAGES = Object.freeze([
  'JavaScript',
  'TypeScript',
  'Python',
  'Go',
  'Rust',
  'Java',
  'C++',
  'C#',
  'Ruby',
  'PHP',
  'Swift',
  'Kotlin',
  'Shell',
]);

const LANGUAGE_LOOKUP = new Map(ALLOWED_LANGUAGES.map((lang) => [lang.toLowerCase(), lang]));

export const ALLOWED_TOPICS = Object.freeze([
  'cli',
  'web',
  'devtools',
  'testing',
  'documentation',
  'api',
  'frontend',
  'backend',
  'security',
  'ai',
  'machine-learning',
  'hacktoberfest',
]);

export const ALLOWED_MIN_STARS = Object.freeze([0, 50, 100, 500, 1000, 5000]);
export const ALLOWED_REPO_ACTIVITY = Object.freeze(['any', '30d', '90d', '365d']);
export const ALLOWED_REPO_SORTS = Object.freeze(['best-match', 'stars', 'forks', 'help-wanted-issues', 'updated']);
export const ALLOWED_ORDERS = Object.freeze(['desc', 'asc']);

export const ALLOWED_ISSUE_CATEGORIES = Object.freeze([
  'good-first-issue',
  'help-wanted',
  'documentation',
  'bug',
  'enhancement',
  'all',
]);
export const ALLOWED_ISSUE_ACTIVITY = Object.freeze(['any', '30d', '90d', '180d']);
export const ALLOWED_ISSUE_SORTS = Object.freeze(['updated', 'created', 'comments', 'reactions']);

const ALLOWED_REPO_QUERY_KEYS = new Set([
  'q',
  'language',
  'topic',
  'minStars',
  'activity',
  'beginnerFriendly',
  'sort',
  'order',
  'page',
  'perPage',
]);

const ALLOWED_ISSUE_QUERY_KEYS = new Set([
  'q',
  'category',
  'language',
  'repo',
  'unassigned',
  'activity',
  'sort',
  'perPage',
  'cursor',
]);

const OWNER_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9_-]*[a-zA-Z0-9])?$/;
const REPO_REGEX = /^[a-zA-Z0-9_.-]+$/;
const CURSOR_REGEX = /^[A-Za-z0-9_=:-]{1,120}$/;

const GITHUB_API_ORIGIN = 'https://api.github.com';
const ALLOWED_GITHUB_API_PATHS = new Set([
  '/search/repositories',
  '/search/issues',
]);

/**
 * Ensures unknown query parameters are rejected rather than fragmented across CDN caches.
 * @param {URLSearchParams} searchParams
 * @param {Set<string>} allowedKeys
 * @returns {string | null}
 */
function findUnexpectedParam(searchParams, allowedKeys) {
  for (const key of searchParams.keys()) {
    if (!allowedKeys.has(key)) {
      return key;
    }
  }
  return null;
}

const UNQUOTED_QUALIFIER_REGEX = /(?:^|[\s(])[-+!~]*[a-zA-Z][a-zA-Z0-9_-]*:(?!:)(?=\S)/;
const PREFIXED_QUALIFIER_REGEX = /(?:^|[\s(])[-+!~]+[a-zA-Z][a-zA-Z0-9_-]*:/;
const RESERVED_QUALIFIER_COLON_REGEX =
  /(?:^|[\s(])[-+!~]*(?:is|org|user|owner|repo|archived|fork|visibility|in|no|sort|order|label|topic|language|stars|forks|created|updated|pushed|state|type|status|author|assignee):(?=$|\s|:)/i;
const BOOLEAN_OPERATOR_REGEX = /\b(?:AND|OR|NOT)\b/;

const ISSUE_CATEGORY_LABEL_QUALIFIERS = Object.freeze({
  'good-first-issue': 'label:"good first issue","good-first-issue","first-timers-only"',
  'help-wanted': 'label:"help wanted","help-wanted"',
  documentation: 'label:documentation,docs',
  bug: 'label:bug',
  enhancement: 'label:enhancement,feature,"feature request"',
  all: 'label:"good first issue","good-first-issue","help wanted","help-wanted"',
});

/**
 * Splits a trimmed search string into quoted phrase segments and unquoted segments,
 * verifying quote integrity and building an unquoted-only view with quote placeholders.
 * @param {string} trimmed
 */
function parseSearchSegments(trimmed) {
  const segments = [];
  let unquotedView = '';
  let unquotedBuf = '';
  let i = 0;
  let quoteIdx = 0;

  while (i < trimmed.length) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '"') {
      return { ok: false, message: 'Search query contains unsupported escaped quotes.' };
    }
    if (ch === '"') {
      if (unquotedBuf) {
        segments.push({ quoted: false, text: unquotedBuf });
        unquotedView += unquotedBuf;
        unquotedBuf = '';
      }
      const end = trimmed.indexOf('"', i + 1);
      if (end === -1) {
        return { ok: false, message: 'Search query contains an unmatched quotation mark.' };
      }
      // Reject backslash escapes directly inside/at the end of a quoted phrase
      if (trimmed[end - 1] === '\\') {
        return { ok: false, message: 'Search query contains unsupported escaped quotes.' };
      }
      const inner = trimmed.slice(i + 1, end);
      if (!inner.trim()) {
        return { ok: false, message: 'Search query cannot contain empty quoted phrases.' };
      }
      if (inner.includes('\\')) {
        // Guard against any escaped quote sequence hidden inside the slice
        for (let k = 0; k < inner.length - 1; k++) {
          if (inner[k] === '\\' && inner[k + 1] === '"') {
            return { ok: false, message: 'Search query contains unsupported escaped quotes.' };
          }
        }
      }
      segments.push({ quoted: true, text: `"${inner}"` });
      unquotedView += `__QUOTED_${quoteIdx++}__`;
      i = end + 1;
    } else {
      unquotedBuf += ch;
      i += 1;
    }
  }

  if (unquotedBuf) {
    segments.push({ quoted: false, text: unquotedBuf });
    unquotedView += unquotedBuf;
  }

  return { ok: true, segments, unquotedView };
}

function hasBalancedParens(text) {
  let depth = 0;
  for (const ch of text) {
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

/**
 * Validates user search keywords while preserving legitimate terms, normal punctuation,
 * and balanced quoted phrases, and strictly rejecting GitHub qualifier syntax,
 * boolean override operators, and malformed delimiters.
 * @param {string | null} raw
 * @returns {{ ok: true, value: string } | { ok: false, message: string }}
 */
export function sanitizeSearchKeywords(raw) {
  if (raw === null || raw === undefined || raw === '') {
    return { ok: true, value: '' };
  }
  if (typeof raw !== 'string') {
    return { ok: false, message: 'Search query must be a string.' };
  }
  if (/[\x00-\x1f\x7f]/.test(raw)) {
    return { ok: false, message: 'Search query contains invalid control characters.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: '' };
  }
  if (trimmed.length > MAX_QUERY_LENGTH) {
    return { ok: false, message: `Search query must be at most ${MAX_QUERY_LENGTH} characters.` };
  }

  const parsed = parseSearchSegments(trimmed);
  if (!parsed.ok) {
    return parsed;
  }

  const { segments, unquotedView } = parsed;

  if (
    UNQUOTED_QUALIFIER_REGEX.test(unquotedView) ||
    PREFIXED_QUALIFIER_REGEX.test(unquotedView) ||
    RESERVED_QUALIFIER_COLON_REGEX.test(unquotedView)
  ) {
    return {
      ok: false,
      message:
        'Search query cannot contain GitHub search qualifiers (such as org:, is:, or archived:). Use the filter controls instead.',
    };
  }

  if (!hasBalancedParens(unquotedView)) {
    return { ok: false, message: 'Search query contains unmatched parentheses.' };
  }

  if (BOOLEAN_OPERATOR_REGEX.test(unquotedView)) {
    return {
      ok: false,
      message: 'Boolean operators (AND, OR, NOT) are not supported outside quotes in search queries.',
    };
  }

  // Collapse redundant whitespace only outside quoted phrases so literal phrases stay intact
  const normalized = segments
    .map((seg) => (seg.quoted ? seg.text : seg.text.replace(/\s+/g, ' ')))
    .join('')
    .trim();

  return { ok: true, value: normalized };
}

/**
 * Validates strict owner/repo repository slug.
 * @param {string | null} raw
 * @returns {{ ok: true, value: string } | { ok: false, message: string }}
 */
export function validateRepoSlug(raw) {
  if (!raw) return { ok: true, value: '' };
  const trimmed = String(raw).trim();
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, message: 'Invalid repository identifier.' };
  }
  const parts = trimmed.split('/');
  if (parts.length !== 2) {
    return { ok: false, message: 'Repository filter must use owner/repo format.' };
  }
  const [owner, repo] = parts;
  if (
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..' ||
    !OWNER_REGEX.test(owner) ||
    !REPO_REGEX.test(repo)
  ) {
    return { ok: false, message: 'Repository filter contains invalid characters.' };
  }
  return { ok: true, value: `${owner}/${repo}` };
}

/**
 * Computes a UTC YYYY-MM-DD date string N days ago for stable day-bucketed search keys.
 * @param {number} days
 * @param {number} [nowMs=Date.now()]
 * @returns {string}
 */
export function getUtcDateDaysAgo(days, nowMs = Date.now()) {
  return new Date(nowMs - days * 86_400_000).toISOString().slice(0, 10);
}

function parseStrictBoolean(raw, defaultValue) {
  if (raw === null || raw === undefined || raw === '') return { ok: true, value: defaultValue };
  if (raw === 'true') return { ok: true, value: true };
  if (raw === 'false') return { ok: true, value: false };
  return { ok: false };
}

function parseStrictInt(raw, defaultValue) {
  if (raw === null || raw === undefined || raw === '') return { ok: true, value: defaultValue };
  if (!/^\d+$/.test(String(raw))) return { ok: false };
  return { ok: true, value: Number.parseInt(String(raw), 10) };
}

function normalizeLanguage(raw) {
  if (raw === null || raw === undefined || raw === '') return { ok: true, value: '' };
  const canonical = LANGUAGE_LOOKUP.get(String(raw).trim().toLowerCase());
  return canonical ? { ok: true, value: canonical } : { ok: false };
}

/**
 * Validates and normalizes `GET /api/hub/repos` query parameters.
 * @param {URLSearchParams | string} inputParams
 * @param {number} [nowMs=Date.now()]
 * @returns {{ ok: true, data: object } | { ok: false, error: { code: string, message: string } }}
 */
export function validateRepoSearchParams(inputParams, nowMs = Date.now()) {
  const searchParams =
    inputParams instanceof URLSearchParams ? inputParams : new URLSearchParams(String(inputParams || ''));

  const unexpected = findUnexpectedParam(searchParams, ALLOWED_REPO_QUERY_KEYS);
  if (unexpected) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: `Unsupported query parameter: ${unexpected}.` } };
  }

  const qRes = sanitizeSearchKeywords(searchParams.get('q'));
  if (!qRes.ok) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: qRes.message } };
  }
  const q = qRes.value;

  const langRes = normalizeLanguage(searchParams.get('language'));
  if (!langRes.ok) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Unsupported programming language filter.' } };
  }

  const topicRaw = (searchParams.get('topic') || '').trim().toLowerCase();
  if (topicRaw && !ALLOWED_TOPICS.includes(topicRaw)) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Unsupported topic filter.' } };
  }

  const defaultMinStars = q ? 0 : 100;
  const minStarsRes = parseStrictInt(searchParams.get('minStars'), defaultMinStars);
  if (!minStarsRes.ok || !ALLOWED_MIN_STARS.includes(minStarsRes.value)) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Unsupported minimum stars tier.' } };
  }

  const defaultActivity = q ? 'any' : '90d';
  const activity = (searchParams.get('activity') || defaultActivity).trim().toLowerCase();
  if (!ALLOWED_REPO_ACTIVITY.includes(activity)) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Unsupported activity window.' } };
  }

  const beginnerRes = parseStrictBoolean(searchParams.get('beginnerFriendly'), false);
  if (!beginnerRes.ok) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'beginnerFriendly must be true or false.' } };
  }

  const defaultSort = q ? 'best-match' : 'stars';
  const sort = (searchParams.get('sort') || defaultSort).trim().toLowerCase();
  if (!ALLOWED_REPO_SORTS.includes(sort)) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Unsupported sort parameter.' } };
  }

  const order = (searchParams.get('order') || 'desc').trim().toLowerCase();
  if (!ALLOWED_ORDERS.includes(order)) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Order must be asc or desc.' } };
  }

  const perPageRes = parseStrictInt(searchParams.get('perPage'), 20);
  if (!perPageRes.ok || perPageRes.value < 1 || perPageRes.value > MAX_REPO_PER_PAGE) {
    return {
      ok: false,
      error: { code: 'INVALID_PARAMETER', message: `perPage must be between 1 and ${MAX_REPO_PER_PAGE}.` },
    };
  }

  const pageRes = parseStrictInt(searchParams.get('page'), 1);
  if (!pageRes.ok || pageRes.value < 1 || pageRes.value > MAX_REPO_PAGE) {
    return {
      ok: false,
      error: { code: 'INVALID_PARAMETER', message: `page must be between 1 and ${MAX_REPO_PAGE}.` },
    };
  }

  if (pageRes.value * perPageRes.value > MAX_SEARCH_RESULTS) {
    return {
      ok: false,
      error: {
        code: 'INVALID_PARAMETER',
        message: `Requested page exceeds GitHub Search's ${MAX_SEARCH_RESULTS}-result pagination limit.`,
      },
    };
  }

  const normalized = {
    q,
    language: langRes.value,
    topic: topicRaw,
    minStars: minStarsRes.value,
    activity,
    activityDate: activity === 'any' ? '' : getUtcDateDaysAgo(Number.parseInt(activity, 10), nowMs),
    beginnerFriendly: beginnerRes.value,
    sort,
    order,
    page: pageRes.value,
    perPage: perPageRes.value,
  };

  return {
    ok: true,
    data: {
      ...normalized,
      cacheKey: buildRepoCacheKey(normalized),
    },
  };
}

/**
 * Validates and normalizes `GET /api/hub/issues` query parameters.
 * @param {URLSearchParams | string} inputParams
 * @param {number} [nowMs=Date.now()]
 * @returns {{ ok: true, data: object } | { ok: false, error: { code: string, message: string } }}
 */
export function validateIssueSearchParams(inputParams, nowMs = Date.now()) {
  const searchParams =
    inputParams instanceof URLSearchParams ? inputParams : new URLSearchParams(String(inputParams || ''));

  const unexpected = findUnexpectedParam(searchParams, ALLOWED_ISSUE_QUERY_KEYS);
  if (unexpected) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: `Unsupported query parameter: ${unexpected}.` } };
  }

  const qRes = sanitizeSearchKeywords(searchParams.get('q'));
  if (!qRes.ok) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: qRes.message } };
  }

  const category = (searchParams.get('category') || 'good-first-issue').trim().toLowerCase();
  if (!ALLOWED_ISSUE_CATEGORIES.includes(category)) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Unsupported issue category.' } };
  }

  const langRes = normalizeLanguage(searchParams.get('language'));
  if (!langRes.ok) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Unsupported programming language filter.' } };
  }

  const repoRes = validateRepoSlug(searchParams.get('repo'));
  if (!repoRes.ok) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: repoRes.message } };
  }

  const unassignedRes = parseStrictBoolean(searchParams.get('unassigned'), true);
  if (!unassignedRes.ok) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'unassigned must be true or false.' } };
  }

  const activity = (searchParams.get('activity') || '90d').trim().toLowerCase();
  if (!ALLOWED_ISSUE_ACTIVITY.includes(activity)) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Unsupported issue activity window.' } };
  }

  const sort = (searchParams.get('sort') || 'updated').trim().toLowerCase();
  if (!ALLOWED_ISSUE_SORTS.includes(sort)) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Unsupported issue sort parameter.' } };
  }

  const perPageRes = parseStrictInt(searchParams.get('perPage'), 20);
  if (!perPageRes.ok || perPageRes.value < 1 || perPageRes.value > MAX_ISSUE_PER_PAGE) {
    return {
      ok: false,
      error: { code: 'INVALID_PARAMETER', message: `perPage must be between 1 and ${MAX_ISSUE_PER_PAGE}.` },
    };
  }

  const cursor = (searchParams.get('cursor') || '').trim();
  if (cursor && !CURSOR_REGEX.test(cursor)) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Malformed pagination cursor.' } };
  }

  const normalized = {
    q: qRes.value,
    category,
    language: langRes.value,
    repo: repoRes.value,
    unassigned: unassignedRes.value,
    activity,
    activityDate: activity === 'any' ? '' : getUtcDateDaysAgo(Number.parseInt(activity, 10), nowMs),
    sort,
    perPage: perPageRes.value,
    cursor,
  };

  return {
    ok: true,
    data: {
      ...normalized,
      cacheKey: buildIssueCacheKey(normalized),
    },
  };
}

/**
 * Canonical sorted cache key for repository queries.
 * @param {object} params
 * @returns {string}
 */
export function buildRepoCacheKey(params) {
  return [
    'repos:v1',
    `activity=${params.activityDate || 'any'}`,
    `beginner=${Boolean(params.beginnerFriendly)}`,
    `lang=${(params.language || '').toLowerCase()}`,
    `minStars=${params.minStars}`,
    `order=${params.order}`,
    `page=${params.page}`,
    `perPage=${params.perPage}`,
    `q=${(params.q || '').toLowerCase()}`,
    `sort=${params.sort}`,
    `topic=${(params.topic || '').toLowerCase()}`,
  ].join('|');
}

/**
 * Canonical sorted cache key for issue queries.
 * @param {object} params
 * @returns {string}
 */
export function buildIssueCacheKey(params) {
  return [
    'issues:v1',
    `activity=${params.activityDate || 'any'}`,
    `cat=${params.category}`,
    `cursor=${params.cursor || ''}`,
    `lang=${(params.language || '').toLowerCase()}`,
    `perPage=${params.perPage}`,
    `q=${(params.q || '').toLowerCase()}`,
    `repo=${(params.repo || '').toLowerCase()}`,
    `sort=${params.sort}`,
    `unassigned=${Boolean(params.unassigned)}`,
  ].join('|');
}

/**
 * Trusted server-side query builder for GitHub repository search.
 * Always introduces server-controlled `is:public archived:false` qualifiers and
 * re-validates user keywords so callers cannot inject qualifier overrides.
 * @param {object} params
 * @returns {{ ok: true, query: string } | { ok: false, error: { code: string, message: string } }}
 */
export function buildRepoSearchQuery(params = {}) {
  const qRes = sanitizeSearchKeywords(params.q || '');
  if (!qRes.ok) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: qRes.message } };
  }

  const langRes = normalizeLanguage(params.language || '');
  if (!langRes.ok) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Unsupported programming language filter.' } };
  }

  const topic = String(params.topic || '').trim().toLowerCase();
  if (topic && !ALLOWED_TOPICS.includes(topic)) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Unsupported topic filter.' } };
  }

  const minStars = params.minStars ?? 0;
  if (!ALLOWED_MIN_STARS.includes(minStars)) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Unsupported minimum stars tier.' } };
  }

  const activityDate = params.activityDate ? String(params.activityDate).trim() : '';
  if (activityDate && !/^\d{4}-\d{2}-\d{2}$/.test(activityDate)) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Invalid activity date bucket.' } };
  }

  const parts = ['is:public', 'archived:false'];
  if (langRes.value) parts.push(`language:${langRes.value}`);
  if (topic) parts.push(`topic:${topic}`);
  if (minStars > 0) parts.push(`stars:>=${minStars}`);
  if (activityDate) parts.push(`pushed:>=${activityDate}`);
  if (params.beginnerFriendly) parts.push('good-first-issues:>0');
  if (qRes.value) parts.push(qRes.value);

  return { ok: true, query: parts.join(' ') };
}

/**
 * Trusted server-side query builder for GitHub issue search.
 * Always introduces server-controlled `is:issue is:open is:public archived:false` qualifiers
 * and re-validates user keywords/slugs so callers cannot bypass public/open constraints.
 * @param {object} params
 * @returns {{ ok: true, query: string } | { ok: false, error: { code: string, message: string } }}
 */
export function buildIssueSearchQuery(params = {}) {
  const qRes = sanitizeSearchKeywords(params.q || '');
  if (!qRes.ok) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: qRes.message } };
  }

  const category = String(params.category || 'good-first-issue').trim().toLowerCase();
  const categoryQualifier = ISSUE_CATEGORY_LABEL_QUALIFIERS[category];
  if (!categoryQualifier) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Unsupported issue category.' } };
  }

  const langRes = normalizeLanguage(params.language || '');
  if (!langRes.ok) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Unsupported programming language filter.' } };
  }

  const repoRes = validateRepoSlug(params.repo || '');
  if (!repoRes.ok) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: repoRes.message } };
  }

  const activityDate = params.activityDate ? String(params.activityDate).trim() : '';
  if (activityDate && !/^\d{4}-\d{2}-\d{2}$/.test(activityDate)) {
    return { ok: false, error: { code: 'INVALID_PARAMETER', message: 'Invalid activity date bucket.' } };
  }

  const parts = ['is:issue', 'is:open', 'is:public', 'archived:false', categoryQualifier];
  if (params.unassigned !== false) parts.push('no:assignee');
  if (langRes.value) parts.push(`language:${langRes.value}`);
  if (repoRes.value) parts.push(`repo:${repoRes.value}`);
  if (activityDate) parts.push(`updated:>=${activityDate}`);
  if (qRes.value) parts.push(qRes.value);

  return { ok: true, query: parts.join(' ') };
}

/**
 * Guards against SSRF or arbitrary upstream URL forwarding.
 * Only fixed public GitHub Search REST endpoints are permitted.
 * @param {string} rawUrl
 * @returns {{ ok: true, url: string } | { ok: false, message: string }}
 */
export function assertAllowedGitHubEndpoint(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, message: 'Empty upstream GitHub URL.' };
  }
  const trimmed = rawUrl.trim();
  if (/[\x00-\x1f\x7f\\@]/.test(trimmed)) {
    return { ok: false, message: 'Blocked malformed upstream GitHub URL.' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, message: 'Invalid upstream GitHub URL.' };
  }
  if (parsed.origin !== GITHUB_API_ORIGIN || parsed.username || parsed.password) {
    return { ok: false, message: 'Upstream host is restricted to api.github.com.' };
  }
  if (/(?:^|\/)\.\.(?:\/|$)/.test(decodeURIComponent(parsed.pathname))) {
    return { ok: false, message: 'Path traversal is not permitted in upstream URLs.' };
  }
  if (!ALLOWED_GITHUB_API_PATHS.has(parsed.pathname)) {
    return { ok: false, message: 'Upstream GitHub endpoint is not on the Hub allowlist.' };
  }
  return { ok: true, url: parsed.toString() };
}

/**
 * Validates external HTTPS URLs returned in normalized payloads.
 * @param {unknown} rawUrl
 * @param {string | null} [fallback=null]
 * @returns {string | null}
 */
export function sanitizeHttpsUrl(rawUrl, fallback = null) {
  if (typeof rawUrl !== 'string' || /[\x00-\x1f\x7f]/.test(rawUrl)) {
    return fallback;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return fallback;
    }
    return parsed.toString();
  } catch {
    return fallback;
  }
}
