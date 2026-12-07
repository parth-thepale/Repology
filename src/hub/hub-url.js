/**
 * Bidirectional Hub URL & Filter-State Serialization + Lightweight UX Hints.
 * Backend endpoints (api/_lib/validation.js) remain authoritative for full query sanitization;
 * client helpers normalize enum controls, preserve conditional defaults, and emit sorted canonical URLs.
 */

import {
  ALLOWED_ISSUE_ACTIVITY,
  ALLOWED_ISSUE_CATEGORIES,
  ALLOWED_ISSUE_SORTS,
  ALLOWED_LANGUAGES,
  ALLOWED_MIN_STARS,
  ALLOWED_ORDERS,
  ALLOWED_REPO_ACTIVITY,
  ALLOWED_REPO_SORTS,
  ALLOWED_TOPICS,
  HUB_API_ENDPOINTS,
  MAX_ISSUE_PER_PAGE,
  MAX_QUERY_LENGTH,
  MAX_REPO_PAGE,
  MAX_REPO_PER_PAGE,
  MAX_SEARCH_RESULTS,
} from './hub-constants.js';

const LANGUAGE_LOOKUP = new Map(ALLOWED_LANGUAGES.map((lang) => [lang.toLowerCase(), lang]));

function toSearchParams(input) {
  if (input instanceof URLSearchParams) return input;
  if (typeof input === 'string') {
    const queryPart = input.includes('?') ? input.slice(input.indexOf('?') + 1) : input;
    return new URLSearchParams(queryPart.replace(/^\?/, ''));
  }
  return new URLSearchParams();
}

function normalizeLanguage(raw) {
  if (raw === null || raw === undefined || raw === '') return '';
  return LANGUAGE_LOOKUP.get(String(raw).trim().toLowerCase()) || '';
}

function parseStrictPositiveInt(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (!/^\d+$/.test(String(raw).trim())) return null;
  return Number.parseInt(String(raw).trim(), 10);
}

/**
 * Conditional defaults for GET /api/hub/repos matching backend rules:
 * - No query: minStars=100, activity='90d', sort='stars'
 * - Keyword query: minStars=0, activity='any', sort='best-match'
 * @param {boolean} hasKeyword
 */
export function getRepoDefaultFilters(hasKeyword = false) {
  const hasQ = Boolean(hasKeyword);
  return {
    q: '',
    language: '',
    topic: '',
    minStars: hasQ ? 0 : 100,
    activity: hasQ ? 'any' : '90d',
    beginnerFriendly: false,
    sort: hasQ ? 'best-match' : 'stars',
    order: 'desc',
    perPage: 20,
    page: 1,
  };
}

/**
 * Computes the maximum allowed repo page given perPage within the 1,000-result cap.
 * @param {number} perPage
 * @returns {number}
 */
export function getMaxRepoPage(perPage = 20) {
  const safePerPage =
    Number.isInteger(perPage) && perPage >= 1 && perPage <= MAX_REPO_PER_PAGE ? perPage : 20;
  return Math.max(1, Math.min(MAX_REPO_PAGE, Math.floor(MAX_SEARCH_RESULTS / safePerPage)));
}

/**
 * Normalizes a partial repository filter object against conditional defaults & documented bounds.
 * Preserves q string verbatim (trimmed) so the backend handles authoritative query validation.
 * @param {object} [raw]
 */
export function normalizeRepoFilters(raw = {}) {
  const q = typeof raw.q === 'string' ? raw.q.trim() : '';
  const defaults = getRepoDefaultFilters(Boolean(q));

  const language = normalizeLanguage(raw.language);
  const topicRaw = typeof raw.topic === 'string' ? raw.topic.trim().toLowerCase() : '';
  const topic = ALLOWED_TOPICS.includes(topicRaw) ? topicRaw : '';

  const parsedMinStars =
    typeof raw.minStars === 'number' && Number.isInteger(raw.minStars)
      ? raw.minStars
      : parseStrictPositiveInt(raw.minStars);
  const minStars =
    parsedMinStars !== null && ALLOWED_MIN_STARS.includes(parsedMinStars)
      ? parsedMinStars
      : defaults.minStars;

  const activityRaw = typeof raw.activity === 'string' ? raw.activity.trim().toLowerCase() : '';
  const activity = ALLOWED_REPO_ACTIVITY.includes(activityRaw) ? activityRaw : defaults.activity;

  const beginnerFriendly =
    raw.beginnerFriendly === true || raw.beginnerFriendly === 'true';

  const sortRaw = typeof raw.sort === 'string' ? raw.sort.trim().toLowerCase() : '';
  const sort = ALLOWED_REPO_SORTS.includes(sortRaw) ? sortRaw : defaults.sort;

  const orderRaw = typeof raw.order === 'string' ? raw.order.trim().toLowerCase() : '';
  const order = ALLOWED_ORDERS.includes(orderRaw) ? orderRaw : defaults.order;

  const parsedPerPage =
    typeof raw.perPage === 'number' && Number.isInteger(raw.perPage)
      ? raw.perPage
      : parseStrictPositiveInt(raw.perPage);
  const perPage =
    parsedPerPage !== null && parsedPerPage >= 1 && parsedPerPage <= MAX_REPO_PER_PAGE
      ? parsedPerPage
      : defaults.perPage;

  const maxPage = getMaxRepoPage(perPage);
  const parsedPage =
    typeof raw.page === 'number' && Number.isInteger(raw.page)
      ? raw.page
      : parseStrictPositiveInt(raw.page);
  const page = parsedPage !== null && parsedPage >= 1 ? Math.min(parsedPage, maxPage) : defaults.page;

  return {
    q,
    language,
    topic,
    minStars,
    activity,
    beginnerFriendly,
    sort,
    order,
    perPage,
    page,
  };
}

/**
 * Transitions repo filters cleanly when `q` changes between empty and non-empty,
 * shifting defaults automatically only if those fields are still on the prior mode's defaults.
 * @param {object} prevFilters
 * @param {string} nextQuery
 */
export function applyRepoKeywordTransition(prevFilters = {}, nextQuery = '') {
  const prev = normalizeRepoFilters(prevFilters);
  const prevDefaults = getRepoDefaultFilters(Boolean(prev.q));
  const nextQ = typeof nextQuery === 'string' ? nextQuery.trim() : '';
  const nextDefaults = getRepoDefaultFilters(Boolean(nextQ));

  return normalizeRepoFilters({
    ...prev,
    q: nextQ,
    minStars: prev.minStars === prevDefaults.minStars ? nextDefaults.minStars : prev.minStars,
    activity: prev.activity === prevDefaults.activity ? nextDefaults.activity : prev.activity,
    sort: prev.sort === prevDefaults.sort ? nextDefaults.sort : prev.sort,
    page: 1,
  });
}

/**
 * Parses URLSearchParams or a search string into normalized repository filter state.
 * @param {URLSearchParams | string} searchInput
 */
export function parseRepoFiltersFromSearch(searchInput) {
  const params = toSearchParams(searchInput);
  return normalizeRepoFilters({
    q: params.get('q') ?? '',
    language: params.get('language') ?? '',
    topic: params.get('topic') ?? '',
    minStars: params.get('minStars'),
    activity: params.get('activity') ?? '',
    beginnerFriendly: params.get('beginnerFriendly'),
    sort: params.get('sort') ?? '',
    order: params.get('order') ?? '',
    perPage: params.get('perPage'),
    page: params.get('page'),
  });
}

/**
 * Serializes normalized repository filters into canonically ordered URLSearchParams,
 * omitting values that match the active mode's defaults unless includeDefaults=true.
 * @param {object} [filters]
 * @param {{ includeDefaults?: boolean }} [options]
 * @returns {URLSearchParams}
 */
export function serializeRepoParams(filters = {}, { includeDefaults = false } = {}) {
  const normalized = normalizeRepoFilters(filters);
  const defaults = getRepoDefaultFilters(Boolean(normalized.q));
  const entries = [];

  if (normalized.q) {
    entries.push(['q', normalized.q]);
  }
  if (normalized.language) {
    entries.push(['language', normalized.language]);
  }
  if (normalized.topic) {
    entries.push(['topic', normalized.topic]);
  }
  if (includeDefaults || normalized.minStars !== defaults.minStars) {
    entries.push(['minStars', String(normalized.minStars)]);
  }
  if (includeDefaults || normalized.activity !== defaults.activity) {
    entries.push(['activity', normalized.activity]);
  }
  if (includeDefaults || normalized.beginnerFriendly !== defaults.beginnerFriendly) {
    entries.push(['beginnerFriendly', String(normalized.beginnerFriendly)]);
  }
  if (includeDefaults || normalized.sort !== defaults.sort) {
    entries.push(['sort', normalized.sort]);
  }
  if (includeDefaults || normalized.order !== defaults.order) {
    entries.push(['order', normalized.order]);
  }
  if (includeDefaults || normalized.page !== defaults.page) {
    entries.push(['page', String(normalized.page)]);
  }
  if (includeDefaults || normalized.perPage !== defaults.perPage) {
    entries.push(['perPage', String(normalized.perPage)]);
  }

  entries.sort(([a], [b]) => a.localeCompare(b));
  return new URLSearchParams(entries);
}

/**
 * Builds canonical `/api/hub/repos?...` URL for requests & cache keys.
 * @param {object} [filters]
 * @returns {string}
 */
export function buildRepoApiUrl(filters = {}) {
  const qs = serializeRepoParams(filters).toString();
  return qs ? `${HUB_API_ENDPOINTS.repos}?${qs}` : HUB_API_ENDPOINTS.repos;
}

/**
 * Builds clean browser route URL `/hub/repos?...` for History state.
 * @param {object} [filters]
 * @returns {string}
 */
export function buildRepoRouteUrl(filters = {}) {
  const qs = serializeRepoParams(filters).toString();
  return qs ? `/hub/repos?${qs}` : '/hub/repos';
}

/**
 * Default filter values for GET /api/hub/issues matching backend rules.
 */
export function getIssueDefaultFilters() {
  return {
    q: '',
    category: 'good-first-issue',
    language: '',
    repo: '',
    unassigned: true,
    activity: '90d',
    sort: 'updated',
    perPage: 20,
    cursor: '',
  };
}

/**
 * Normalizes a partial issue filter object against documented bounds & defaults.
 * Preserves q, repo, and cursor strings (trimmed) for authoritative backend validation.
 * @param {object} [raw]
 */
export function normalizeIssueFilters(raw = {}) {
  const defaults = getIssueDefaultFilters();
  const q = typeof raw.q === 'string' ? raw.q.trim() : '';

  const categoryRaw = typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : '';
  const category = ALLOWED_ISSUE_CATEGORIES.includes(categoryRaw) ? categoryRaw : defaults.category;

  const language = normalizeLanguage(raw.language);
  const repo = typeof raw.repo === 'string' ? raw.repo.trim() : '';

  let unassigned = defaults.unassigned;
  if (raw.unassigned === false || raw.unassigned === 'false') {
    unassigned = false;
  } else if (raw.unassigned === true || raw.unassigned === 'true') {
    unassigned = true;
  }

  const activityRaw = typeof raw.activity === 'string' ? raw.activity.trim().toLowerCase() : '';
  const activity = ALLOWED_ISSUE_ACTIVITY.includes(activityRaw) ? activityRaw : defaults.activity;

  const sortRaw = typeof raw.sort === 'string' ? raw.sort.trim().toLowerCase() : '';
  const sort = ALLOWED_ISSUE_SORTS.includes(sortRaw) ? sortRaw : defaults.sort;

  const parsedPerPage =
    typeof raw.perPage === 'number' && Number.isInteger(raw.perPage)
      ? raw.perPage
      : parseStrictPositiveInt(raw.perPage);
  const perPage =
    parsedPerPage !== null && parsedPerPage >= 1 && parsedPerPage <= MAX_ISSUE_PER_PAGE
      ? parsedPerPage
      : defaults.perPage;

  const cursor = typeof raw.cursor === 'string' ? raw.cursor.trim() : '';

  return {
    q,
    category,
    language,
    repo,
    unassigned,
    activity,
    sort,
    perPage,
    cursor,
  };
}

/**
 * Parses URLSearchParams or a search string into normalized issue filter state.
 * @param {URLSearchParams | string} searchInput
 */
export function parseIssueFiltersFromSearch(searchInput) {
  const params = toSearchParams(searchInput);
  return normalizeIssueFilters({
    q: params.get('q') ?? '',
    category: params.get('category') ?? '',
    language: params.get('language') ?? '',
    repo: params.get('repo') ?? '',
    unassigned: params.get('unassigned'),
    activity: params.get('activity') ?? '',
    sort: params.get('sort') ?? '',
    perPage: params.get('perPage'),
    cursor: params.get('cursor') ?? '',
  });
}

/**
 * Serializes normalized issue filters into canonically ordered URLSearchParams,
 * omitting defaults unless includeDefaults=true.
 * @param {object} [filters]
 * @param {{ includeDefaults?: boolean }} [options]
 * @returns {URLSearchParams}
 */
export function serializeIssueParams(filters = {}, { includeDefaults = false } = {}) {
  const normalized = normalizeIssueFilters(filters);
  const defaults = getIssueDefaultFilters();
  const entries = [];

  if (normalized.q) {
    entries.push(['q', normalized.q]);
  }
  if (includeDefaults || normalized.category !== defaults.category) {
    entries.push(['category', normalized.category]);
  }
  if (normalized.language) {
    entries.push(['language', normalized.language]);
  }
  if (normalized.repo) {
    entries.push(['repo', normalized.repo]);
  }
  if (includeDefaults || normalized.unassigned !== defaults.unassigned) {
    entries.push(['unassigned', String(normalized.unassigned)]);
  }
  if (includeDefaults || normalized.activity !== defaults.activity) {
    entries.push(['activity', normalized.activity]);
  }
  if (includeDefaults || normalized.sort !== defaults.sort) {
    entries.push(['sort', normalized.sort]);
  }
  if (includeDefaults || normalized.perPage !== defaults.perPage) {
    entries.push(['perPage', String(normalized.perPage)]);
  }
  if (normalized.cursor) {
    entries.push(['cursor', normalized.cursor]);
  }

  entries.sort(([a], [b]) => a.localeCompare(b));
  return new URLSearchParams(entries);
}

/**
 * Builds canonical `/api/hub/issues?...` URL for requests & cache keys.
 * @param {object} [filters]
 * @returns {string}
 */
export function buildIssueApiUrl(filters = {}) {
  const qs = serializeIssueParams(filters).toString();
  return qs ? `${HUB_API_ENDPOINTS.issues}?${qs}` : HUB_API_ENDPOINTS.issues;
}

/**
 * Builds clean browser route URL `/hub/issues?...` for History state.
 * @param {object} [filters]
 * @returns {string}
 */
export function buildIssueRouteUrl(filters = {}) {
  const qs = serializeIssueParams(filters).toString();
  return qs ? `/hub/issues?${qs}` : '/hub/issues';
}

/**
 * Lightweight client UX hints only (backend remains authoritative sanitizer).
 * @param {object} [filters]
 * @returns {{ valid: boolean, hints: { q?: string } }}
 */
export function getRepoInputHints(filters = {}) {
  const hints = {};
  const q = typeof filters.q === 'string' ? filters.q.trim() : '';
  if (q.length > MAX_QUERY_LENGTH) {
    hints.q = `Query exceeds ${MAX_QUERY_LENGTH} characters (${q.length}/${MAX_QUERY_LENGTH}).`;
  }
  return {
    valid: Object.keys(hints).length === 0,
    hints,
  };
}

/**
 * Lightweight client UX hints for Issues filter inputs (backend remains authoritative).
 * @param {object} [filters]
 * @returns {{ valid: boolean, hints: { q?: string, repo?: string } }}
 */
export function getIssueInputHints(filters = {}) {
  const hints = {};
  const q = typeof filters.q === 'string' ? filters.q.trim() : '';
  const repo = typeof filters.repo === 'string' ? filters.repo.trim() : '';

  if (q.length > MAX_QUERY_LENGTH) {
    hints.q = `Query exceeds ${MAX_QUERY_LENGTH} characters (${q.length}/${MAX_QUERY_LENGTH}).`;
  }
  if (repo && !/^[^/\s]+\/[^/\s]+$/.test(repo)) {
    hints.repo = 'Use owner/repo format (for example, vitejs/vite).';
  }
  return {
    valid: Object.keys(hints).length === 0,
    hints,
  };
}
