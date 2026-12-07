/**
 * Batch 2B Hub Client Constants & Documented Backend Allowlists.
 * Strictly frontend-owned constants mirroring public API contracts without
 * importing any server files from api/_lib.
 */

export const HUB_API_ENDPOINTS = Object.freeze({
  repos: '/api/hub/repos',
  issues: '/api/hub/issues',
});

export const MAX_QUERY_LENGTH = 120;
export const MAX_REPO_PER_PAGE = 30;
export const MAX_REPO_PAGE = 33; // 33 * 30 = 990 <= GitHub Search 1,000-result cap
export const MAX_ISSUE_PER_PAGE = 25;
export const MAX_SEARCH_RESULTS = 1000;

export const CLIENT_CACHE_TTLS = Object.freeze({
  reposMs: 60_000, // Matches backend repos browser Cache-Control max-age=60
  issuesMs: 30_000, // Matches backend issues browser Cache-Control max-age=30
});

export const DEFAULT_COOLDOWN_SECONDS = 30;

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
export const ALLOWED_REPO_SORTS = Object.freeze([
  'best-match',
  'stars',
  'forks',
  'help-wanted-issues',
  'updated',
]);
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

export const ISSUE_CATEGORY_LABELS = Object.freeze({
  'good-first-issue': 'Good First Issue',
  'help-wanted': 'Help Wanted',
  documentation: 'Documentation',
  bug: 'Bug',
  enhancement: 'Enhancement',
  all: 'Beginner & Help Wanted (All)',
});

export const REPO_ACTIVITY_LABELS = Object.freeze({
  any: 'Any Activity',
  '30d': 'Updated in 30d',
  '90d': 'Updated in 90d',
  '365d': 'Updated in 365d',
});

export const ISSUE_ACTIVITY_LABELS = Object.freeze({
  any: 'Any Activity',
  '30d': 'Updated in 30d',
  '90d': 'Updated in 90d',
  '180d': 'Updated in 180d',
});

export const REPO_SORT_LABELS = Object.freeze({
  'best-match': 'Best Match',
  stars: 'Most Stars',
  forks: 'Most Forks',
  'help-wanted-issues': 'Help Wanted Issues',
  updated: 'Recently Updated',
});

export const ISSUE_SORT_LABELS = Object.freeze({
  updated: 'Recently Updated',
  created: 'Newest Created',
  comments: 'Most Discussed',
  reactions: 'Most +1 Reactions',
});

/**
 * Static Discovery Presets for Option B (zero API calls until explicitly invoked).
 */
export const CURATED_DISCOVERY_PRESETS = Object.freeze([
  Object.freeze({
    id: 'preset-beginner-ts',
    label: 'Beginner Friendly // TypeScript',
    target: 'repos',
    filters: Object.freeze({
      language: 'TypeScript',
      beginnerFriendly: true,
      minStars: 100,
      activity: '90d',
      sort: 'help-wanted-issues',
    }),
  }),
  Object.freeze({
    id: 'preset-active-rust',
    label: 'Active Rust CLI / DevTools',
    target: 'repos',
    filters: Object.freeze({
      language: 'Rust',
      topic: 'cli',
      minStars: 100,
      activity: '90d',
      sort: 'stars',
    }),
  }),
  Object.freeze({
    id: 'preset-good-first-issue',
    label: 'Unassigned Good First Issues (30d)',
    target: 'issues',
    filters: Object.freeze({
      category: 'good-first-issue',
      unassigned: true,
      activity: '30d',
      sort: 'updated',
    }),
  }),
  Object.freeze({
    id: 'preset-help-wanted-py',
    label: 'Python Help Wanted Tasks',
    target: 'issues',
    filters: Object.freeze({
      category: 'help-wanted',
      language: 'Python',
      unassigned: true,
      activity: '90d',
      sort: 'updated',
    }),
  }),
  Object.freeze({
    id: 'preset-docs-issues',
    label: 'Documentation Contributions',
    target: 'issues',
    filters: Object.freeze({
      category: 'documentation',
      unassigned: true,
      activity: '90d',
      sort: 'updated',
    }),
  }),
]);
