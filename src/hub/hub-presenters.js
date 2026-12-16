/**
 * Batch 2D Shared Hub Presenters & Active-Filter Chip Builders.
 * Pure mappers bridging backend `/api/hub/repos` and `/api/hub/issues` schemas
 * onto Batch 2C card, state, and chip primitives without fabricating missing fields.
 */

import { formatDate, formatTimestamp } from '../core/formatters.js';
import { createHubCard, createHubList } from './hub-cards.js';
import {
  ISSUE_ACTIVITY_LABELS,
  ISSUE_CATEGORY_LABELS,
  ISSUE_SORT_LABELS,
  REPO_ACTIVITY_LABELS,
  REPO_SORT_LABELS,
} from './hub-constants.js';
import { renderHubPagination } from './hub-pagination.js';
import {
  renderHubEmptyState,
  renderHubErrorState,
  renderHubRateLimitState,
  renderHubStaleBanner,
} from './hub-states.js';
import {
  buildIssueRouteUrl,
  buildRepoRouteUrl,
  getIssueDefaultFilters,
  getRepoDefaultFilters,
} from './hub-url.js';

const CADENCE_TONES = Object.freeze({
  ACTIVE: 'nominal',
  MODERATE: 'info',
  DORMANT: 'warning',
  UNKNOWN: 'default',
});

/**
 * Maps a normalized `GET /api/hub/repos` item into `createHubCard` props.
 * @param {object} item
 * @param {object} [callbacks]
 * @param {(fullName: string) => void} [callbacks.onInspectRepo]
 * @param {(fullName: string) => void} [callbacks.onFindRepoIssues]
 */
export function buildRepoCardProps(item, { onInspectRepo, onFindRepoIssues } = {}) {
  if (!item || typeof item !== 'object' || item.private === true) {
    return null;
  }

  const fullName = String(item.fullName || '').trim();
  if (!fullName) return null;

  const cadence = String(item.signals?.cadence || 'UNKNOWN').toUpperCase();
  const badges = [];
  if (item.primaryLanguage) {
    badges.push({ label: item.primaryLanguage, tone: 'info' });
  }
  const cadenceLabels = {
    ACTIVE: 'Active',
    MODERATE: 'Moderate',
    DORMANT: 'Inactive',
    UNKNOWN: 'Activity unknown',
  };
  badges.push({
    label: cadenceLabels[cadence] || 'Activity unknown',
    tone: CADENCE_TONES[cadence] || 'default',
  });
  if (item.isFork) {
    badges.push({ label: 'Fork', tone: 'default' });
  }
  if (item.hasIssues === false) {
    badges.push({ label: 'Issues off', tone: 'warning' });
  }
  if (item.signals?.hasBeginnerIssueFilterMatch) {
    badges.push({ label: 'Good first issues', tone: 'nominal' });
  }

  const actions = [];
  if (typeof onInspectRepo === 'function') {
    actions.push({
      label: 'Analyze Repo',
      ariaLabel: `Analyze ${fullName} in Core Analyzer`,
      variant: 'primary',
      onClick: () => onInspectRepo(fullName),
    });
  }
  if (item.hasIssues !== false && typeof onFindRepoIssues === 'function') {
    actions.push({
      label: 'Find Issues',
      ariaLabel: `Find open issues in ${fullName}`,
      variant: 'secondary',
      onClick: () => onFindRepoIssues(fullName),
    });
  }
  if (item.htmlUrl) {
    actions.push({
      label: 'GitHub ↗',
      ariaLabel: `Open ${fullName} on GitHub in a new tab`,
      href: item.htmlUrl,
      external: true,
      variant: 'secondary',
    });
  }

  return {
    eyebrow: 'Public repository',
    badges,
    title: fullName,
    titleHref: item.htmlUrl || '',
    external: true,
    description: item.description || 'No repository description provided.',
    tags: Array.isArray(item.topics) ? item.topics : [],
    tagsLabel: `Topics for ${fullName}`,
    metrics: [
      { label: 'Stars', value: item.stargazersCount, format: 'compact' },
      { label: 'Forks', value: item.forksCount, format: 'compact' },
      { label: 'Issues & PRs', value: item.openIssuesAndPrsCount, format: 'compact' },
      { label: 'License', value: item.licenseSpdx, format: 'raw' },
      { label: 'Updated', value: item.pushedAt ? formatDate(item.pushedAt) : null, format: 'raw' },
    ],
    provenance: {
      label: item.signals?.cadenceSource || 'Unavailable',
      tone: 'default',
    },
    actions,
    accentTone: cadence === 'ACTIVE' ? 'nominal' : 'default',
  };
}

/**
 * Maps a normalized `GET /api/hub/issues` item into `createHubCard` props.
 * Rejects pull requests or private items defensively and never fabricates null repo enrichment.
 * @param {object} item
 * @param {object} [callbacks]
 * @param {(fullName: string) => void} [callbacks.onInspectRepo]
 * @param {(fullName: string) => void} [callbacks.onFilterRepo]
 */
export function buildIssueCardProps(item, { onInspectRepo, onFilterRepo } = {}) {
  if (!item || typeof item !== 'object' || item.pull_request || item.repository?.private === true) {
    return null;
  }

  const repoFullName = String(item.repository?.fullName || '').trim();
  const title = String(item.title || '').trim();
  const issueNumber = item.number;
  if (!repoFullName || !title || !Number.isFinite(Number(issueNumber))) {
    return null;
  }

  const isUnassigned = Boolean(item.isUnassigned);
  const stateLabel = String(item.state || 'open').toLowerCase() === 'open' ? 'Open' : String(item.state || 'Closed');
  const badges = [
    { label: isUnassigned ? 'Unassigned' : 'Assigned', tone: isUnassigned ? 'nominal' : 'warning' },
    { label: stateLabel, tone: 'info' },
  ];

  const categoryLabeling = item.provenance?.categoryLabeling || 'GitHub-labeled';
  const difficultyEstimate = item.provenance?.difficultyEstimate || 'Unverified';
  const cadenceSource = item.provenance?.repoCadenceSource || 'Unavailable in REST search';

  const actions = [];
  if (typeof onInspectRepo === 'function') {
    actions.push({
      label: 'Analyze Repo',
      ariaLabel: `Analyze ${repoFullName} in Core Analyzer`,
      variant: 'primary',
      onClick: () => onInspectRepo(repoFullName),
    });
  }
  if (typeof onFilterRepo === 'function') {
    actions.push({
      label: 'More from this repo',
      ariaLabel: `Filter issues to ${repoFullName}`,
      variant: 'secondary',
      onClick: () => onFilterRepo(repoFullName),
    });
  }
  if (item.htmlUrl) {
    actions.push({
      label: 'Open Issue ↗',
      ariaLabel: `Open issue #${issueNumber} on GitHub in a new tab`,
      href: item.htmlUrl,
      external: true,
      variant: 'secondary',
    });
  }

  return {
    eyebrow: `${repoFullName} · #${issueNumber}`,
    badges,
    title: `#${issueNumber} ${title}`,
    titleHref: item.htmlUrl || '',
    external: true,
    subtitle: `Repo: ${repoFullName} · Repo activity ${cadenceSource.toLowerCase()}`,
    tags: Array.isArray(item.labels) ? item.labels : [],
    tagsLabel: `Labels for issue #${issueNumber}`,
    metrics: [
      { label: 'Comments', value: item.commentsCount, format: 'compact' },
      { label: 'Updated', value: item.updatedAt ? formatDate(item.updatedAt) : null, format: 'raw' },
      { label: 'Repo stars', value: item.repository?.stargazersCount ?? null, format: 'compact' },
      { label: 'Language', value: item.repository?.primaryLanguage ?? null, format: 'raw' },
    ],
    provenance: {
      label: `${categoryLabeling} · Difficulty: ${difficultyEstimate}`,
      tone: 'default',
    },
    actions,
    accentTone: isUnassigned ? 'nominal' : 'default',
  };
}

/**
 * Builds removable active-filter chips comparing normalized repo filters against active defaults.
 * @param {object} filters
 */
export function buildRepoActiveChips(filters) {
  const defaults = getRepoDefaultFilters(Boolean(filters?.q));
  const chips = [];

  if (filters.q) {
    chips.push({ key: 'q', label: 'Query', value: filters.q });
  }
  if (filters.language) {
    chips.push({ key: 'language', label: 'Language', value: filters.language });
  }
  if (filters.topic) {
    chips.push({ key: 'topic', label: 'Topic', value: filters.topic });
  }
  if (filters.minStars !== defaults.minStars) {
    chips.push({
      key: 'minStars',
      label: 'Min Stars',
      value: filters.minStars === 0 ? 'Any' : `${filters.minStars}+`,
    });
  }
  if (filters.activity !== defaults.activity) {
    chips.push({
      key: 'activity',
      label: 'Activity',
      value: REPO_ACTIVITY_LABELS[filters.activity] || filters.activity,
    });
  }
  if (filters.beginnerFriendly !== defaults.beginnerFriendly) {
    chips.push({ key: 'beginnerFriendly', label: 'Beginner', value: 'Yes' });
  }
  if (filters.sort !== defaults.sort) {
    chips.push({
      key: 'sort',
      label: 'Sort',
      value: REPO_SORT_LABELS[filters.sort] || filters.sort,
    });
  }
  if (filters.order !== defaults.order) {
    chips.push({ key: 'order', label: 'Order', value: filters.order.toUpperCase() });
  }
  if (filters.perPage !== defaults.perPage) {
    chips.push({ key: 'perPage', label: 'Per Page', value: String(filters.perPage) });
  }

  return chips;
}

/**
 * Builds removable active-filter chips comparing normalized issue filters against defaults.
 * @param {object} filters
 */
export function buildIssueActiveChips(filters) {
  const defaults = getIssueDefaultFilters();
  const chips = [];

  if (filters.q) {
    chips.push({ key: 'q', label: 'Query', value: filters.q });
  }
  if (filters.category !== defaults.category) {
    chips.push({
      key: 'category',
      label: 'Category',
      value: ISSUE_CATEGORY_LABELS[filters.category] || filters.category,
    });
  }
  if (filters.language) {
    chips.push({ key: 'language', label: 'Language', value: filters.language });
  }
  if (filters.repo) {
    chips.push({ key: 'repo', label: 'Repo', value: filters.repo });
  }
  if (filters.unassigned !== defaults.unassigned) {
    chips.push({ key: 'unassigned', label: 'Assignee', value: filters.unassigned ? 'Unassigned' : 'Any' });
  }
  if (filters.activity !== defaults.activity) {
    chips.push({
      key: 'activity',
      label: 'Activity',
      value: ISSUE_ACTIVITY_LABELS[filters.activity] || filters.activity,
    });
  }
  if (filters.sort !== defaults.sort) {
    chips.push({
      key: 'sort',
      label: 'Sort',
      value: ISSUE_SORT_LABELS[filters.sort] || filters.sort,
    });
  }
  if (filters.perPage !== defaults.perPage) {
    chips.push({ key: 'perPage', label: 'Per Page', value: String(filters.perPage) });
  }

  return chips;
}


/**
 * Ensures an explicit repository search URL always carries at least one query parameter
 * so shareable search links and refresh/back actions stay distinct from bare idle `/hub/repos`.
 * @param {object} filters
 */
export function toShareableRepoUrl(filters) {
  const url = buildRepoRouteUrl(filters);
  return url.includes('?') ? url : `${url}?page=${filters?.page || 1}`;
}

/**
 * Ensures an explicit issue search URL always carries at least one query parameter
 * so shareable search links and refresh/back actions stay distinct from bare idle `/hub/issues`.
 * @param {object} filters
 */
export function toShareableIssueUrl(filters) {
  const url = buildIssueRouteUrl(filters);
  const category = filters?.category || getIssueDefaultFilters().category;
  return url.includes('?') ? url : `${url}?category=${encodeURIComponent(category)}`;
}

/**
 * Renders normalized `hub-api.js` result or error envelopes consistently into Hub slots
 * (banner, content, pagination) and emits single-source screen-reader announcements.
 */
export function renderHubSearchOutcome({
  slots,
  announce,
  registerCleanup,
  result,
  mapCardProps,
  mapPaginationMeta,
  listLayout = 'grid',
  listAriaLabel = 'Search results',
  resultsHeadingText,
  emptyOptions = {},
  preserveExistingOnRefreshError = false,
  hasRenderedResults = false,
  wasRefreshed = false,
  maxItems = null,
  headerNote = null,
  onRetry,
  onRefresh,
  onResetFilters,
  onOpenAnalyzer,
  onNavigatePage,
  signal,
}) {
  const { banner, content, pagination } = slots;
  const trackCleanup = typeof registerCleanup === 'function' ? registerCleanup : () => {};
  const emitAnnouncement = typeof announce === 'function' ? announce : () => {};

  if (!result.ok) {
    const isCooldownOrRateLimit =
      result.fromCooldown ||
      result.status === 429 ||
      result.status === 503 ||
      result.error?.code === 'RATE_LIMITED' ||
      result.error?.code === 'SECONDARY_RATE_LIMIT' ||
      result.error?.code === 'SERVICE_UNAVAILABLE';

    if (preserveExistingOnRefreshError && hasRenderedResults && banner) {
      if (isCooldownOrRateLimit) {
        const rlBanner = renderHubRateLimitState(banner, {
          mode: 'banner',
          error: result.error,
          cooldown: result.cooldown,
          onRetry: onRefresh || onRetry,
          onOpenAnalyzer,
          signal,
        });
        trackCleanup(rlBanner.destroy);
      } else {
        const errBanner = document.createElement('div');
        errBanner.className = 'hub-state-banner hub-state-banner-warning';
        errBanner.setAttribute('role', 'alert');

        const badge = document.createElement('span');
        badge.className = 'badge-tag badge-tag-warning';
        badge.textContent = 'Refresh failed · showing previous results';

        const msg = document.createElement('span');
        msg.className = 'hub-state-banner-text';
        const errDetail = result.error?.message || 'Unable to reach Hub Search API.';
        msg.textContent = `${errDetail} Previously loaded results remain visible below.`;

        errBanner.append(badge, msg);

        const retryTarget = onRefresh || onRetry;
        if (typeof retryTarget === 'function') {
          const retryBtn = document.createElement('button');
          retryBtn.type = 'button';
          retryBtn.className = 'btn btn-secondary btn-sm';
          retryBtn.textContent = 'Retry Refresh';
          retryBtn.addEventListener(
            'click',
            () => {
              retryBtn.disabled = true;
              retryBtn.setAttribute('aria-busy', 'true');
              retryBtn.textContent = 'Refreshing...';
              retryTarget();
            },
            signal ? { signal } : undefined
          );
          errBanner.appendChild(retryBtn);
        }

        banner.replaceChildren(errBanner);
        emitAnnouncement(`Refresh failed: ${errDetail}. Showing previously loaded results.`);
      }
      return { renderedResults: hasRenderedResults };
    }

    if (banner) renderHubStaleBanner(banner, { signal });
    if (pagination) renderHubPagination(pagination, { signal });
    const errHandle = renderHubErrorState(content, {
      error: result.error,
      status: result.status,
      cooldown: result.cooldown,
      onRetry,
      onResetFilters,
      onOpenAnalyzer,
      signal,
    });
    trackCleanup(errHandle.destroy);
    return { renderedResults: false };
  }

  if (banner) {
    const staleHandle = renderHubStaleBanner(banner, {
      isStaleFallback: Boolean(result.isStaleFallback),
      degraded: Boolean(result.degraded),
      fromClientCache: Boolean(result.fromClientCache),
      incompleteResults: Boolean(result.meta?.incompleteResults),
      generatedAt: result.meta?.generatedAt || null,
      cooldown: result.cooldown,
      onRefresh,
      signal,
    });
    trackCleanup(staleHandle.destroy);
  }

  const rawItems = Array.isArray(result.items) ? result.items : [];
  const sliced = Number.isInteger(maxItems) && maxItems > 0 ? rawItems.slice(0, maxItems) : rawItems;
  const cardNodes = sliced
    .map((item) => mapCardProps(item))
    .filter(Boolean)
    .map((props) => createHubCard(props, { signal }));

  const paginationModel = typeof mapPaginationMeta === 'function' ? mapPaginationMeta(result.meta) : null;

  if (cardNodes.length === 0) {
    const emptyHandle = renderHubEmptyState(content, {
      kind: 'empty',
      ...emptyOptions,
      details: [
        ...(Array.isArray(emptyOptions.details) ? emptyOptions.details : []),
        ...(result.meta?.incompleteResults
          ? ['GitHub reported incomplete upstream search results due to query timeout.']
          : []),
      ],
      signal,
    });
    trackCleanup(emptyHandle.destroy);
    if (pagination) {
      const pagHandle = renderHubPagination(pagination, {
        pagination: paginationModel,
        disabled: Boolean(result.cooldown?.active),
        onNavigate: onNavigatePage,
        signal,
      });
      trackCleanup(pagHandle.destroy);
    }
    emitAnnouncement('No matching public results found.');
    return { renderedResults: false };
  }

  const resultsWrapper = document.createElement('div');
  if (headerNote) {
    resultsWrapper.appendChild(headerNote);
  }

  const resultsBar = document.createElement('div');
  resultsBar.className = 'hub-results-header';

  const titleGroup = document.createElement('div');
  titleGroup.className = 'hub-results-title-group';

  const headingEl = document.createElement('h2');
  headingEl.id = 'hub-results-heading';
  headingEl.className = 'hub-results-title';
  headingEl.tabIndex = -1;
  headingEl.textContent =
    resultsHeadingText ||
    `Showing ${cardNodes.length} result${cardNodes.length === 1 ? '' : 's'}`;

  const cacheCode = String(result.meta?.cache || '');
  const fetchedMs = result.clientCachedAtMs || result.meta?.generatedAt || null;
  const freshnessLabel = result.isStaleFallback
    ? 'Stale cache fallback'
    : result.fromClientCache
      ? 'Client cache'
      : cacheCode === 'L1_HIT'
        ? 'Server cache'
        : wasRefreshed
          ? 'Refreshed live response'
          : 'Live response';

  const freshnessMeta = document.createElement('div');
  freshnessMeta.className = 'hub-freshness-row';
  const sourceSpan = document.createElement('span');
  sourceSpan.textContent = `Source: ${result.source || 'GitHub REST Search (/api/hub/*)'}`;
  const statusSpan = document.createElement('span');
  statusSpan.textContent = `Status: ${freshnessLabel}`;
  const timeSpan = document.createElement('span');
  timeSpan.textContent = `Fetched: ${fetchedMs ? formatTimestamp(fetchedMs) : 'Unavailable'}`;
  freshnessMeta.append(sourceSpan, statusSpan, timeSpan);

  titleGroup.append(headingEl, freshnessMeta);
  resultsBar.appendChild(titleGroup);

  if (typeof onRefresh === 'function') {
    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'btn btn-secondary btn-sm hub-results-refresh-btn';
    refreshBtn.dataset.hubRefresh = 'true';
    refreshBtn.textContent = 'Refresh';
    refreshBtn.disabled = Boolean(result.cooldown?.active);
    refreshBtn.addEventListener(
      'click',
      () => {
        refreshBtn.disabled = true;
        refreshBtn.setAttribute('aria-busy', 'true');
        refreshBtn.textContent = 'Refreshing...';
        onRefresh();
      },
      signal ? { signal } : undefined
    );
    resultsBar.appendChild(refreshBtn);
  }

  resultsWrapper.appendChild(resultsBar);
  resultsWrapper.appendChild(
    createHubList({
      layout: listLayout,
      ariaLabel: listAriaLabel,
      items: cardNodes,
    })
  );

  content.replaceChildren(resultsWrapper);

  if (pagination) {
    if (paginationModel && typeof onNavigatePage === 'function') {
      const pagHandle = renderHubPagination(pagination, {
        pagination: paginationModel,
        disabled: Boolean(result.cooldown?.active),
        onNavigate: onNavigatePage,
        signal,
      });
      trackCleanup(pagHandle.destroy);
    } else {
      renderHubPagination(pagination, { signal });
    }
  }

  const totalText = Number.isFinite(Number(result.meta?.totalCount))
    ? ` of ${Number(result.meta.totalCount).toLocaleString()} total matches`
    : '';
  const staleNote = result.isStaleFallback ? ' Cached fallback results.' : '';
  emitAnnouncement(`Loaded ${cardNodes.length} results${totalText}.${staleNote}`);

  return { renderedResults: true };
}
