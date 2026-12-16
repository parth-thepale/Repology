/**
 * Batch 2D Hub Repositories View (`/hub/repos`).
 * URL is the source of truth for shareable filters; bare `/hub/repos` stays in zero-fetch idle mode.
 * All filter controls update draft state only; network fetches run strictly on explicit submit,
 * pagination navigation, manual retry/refresh, or intentional query URL load.
 */

import { defaultHubClient } from './hub-api.js';
import {
  ALLOWED_LANGUAGES,
  ALLOWED_MIN_STARS,
  ALLOWED_ORDERS,
  ALLOWED_REPO_ACTIVITY,
  ALLOWED_REPO_SORTS,
  ALLOWED_TOPICS,
  REPO_ACTIVITY_LABELS,
  REPO_SORT_LABELS,
} from './hub-constants.js';
import { createHubFilterBar } from './hub-filters.js';
import { mapRepoPaginationMeta } from './hub-pagination.js';
import {
  buildRepoActiveChips,
  buildRepoCardProps,
  renderHubSearchOutcome,
  toShareableIssueUrl,
  toShareableRepoUrl,
} from './hub-presenters.js';
import { renderHubEmptyState, renderHubLoadingState } from './hub-states.js';
import {
  applyRepoKeywordTransition,
  getRepoDefaultFilters,
  getRepoInputHints,
  normalizeRepoFilters,
  parseRepoFiltersFromSearch,
} from './hub-url.js';

function hasExplicitSearchParams(search = '') {
  if (typeof search !== 'string' || !search) return false;
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  return [...params.keys()].length > 0;
}

function buildCoreReturnLink() {
  const link = document.createElement('a');
  link.href = '/';
  link.className = 'btn btn-secondary btn-sm';
  link.dataset.coreHomeLink = 'true';
  link.textContent = '← Analyzer';
  return link;
}

function buildRepoFilterControls(filters) {
  return [
    {
      type: 'select',
      name: 'language',
      label: 'Language',
      value: filters.language,
      options: [{ value: '', label: 'Any Language' }, ...ALLOWED_LANGUAGES.map((l) => ({ value: l, label: l }))],
    },
    {
      type: 'toggle',
      name: 'beginnerFriendly',
      label: 'Has good first issues',
      checked: Boolean(filters.beginnerFriendly),
    },
    {
      type: 'select',
      name: 'topic',
      label: 'Topic',
      value: filters.topic,
      secondary: true,
      options: [{ value: '', label: 'Any Topic' }, ...ALLOWED_TOPICS.map((t) => ({ value: t, label: t }))],
    },
    {
      type: 'select',
      name: 'minStars',
      label: 'Min Stars',
      value: String(filters.minStars),
      secondary: true,
      options: ALLOWED_MIN_STARS.map((stars) => ({
        value: String(stars),
        label: stars === 0 ? 'Any Stars' : `${stars.toLocaleString()}+ Stars`,
      })),
    },
    {
      type: 'select',
      name: 'activity',
      label: 'Last Updated',
      value: filters.activity,
      secondary: true,
      options: ALLOWED_REPO_ACTIVITY.map((a) => ({ value: a, label: REPO_ACTIVITY_LABELS[a] || a })),
    },
    {
      type: 'select',
      name: 'sort',
      label: 'Sort By',
      value: filters.sort,
      secondary: true,
      options: ALLOWED_REPO_SORTS.map((s) => ({ value: s, label: REPO_SORT_LABELS[s] || s })),
    },
    {
      type: 'select',
      name: 'order',
      label: 'Order',
      value: filters.order,
      secondary: true,
      options: ALLOWED_ORDERS.map((o) => ({
        value: o,
        label: o === 'desc' ? 'High to low' : 'Low to high',
      })),
    },
    {
      type: 'select',
      name: 'perPage',
      label: 'Per Page',
      value: String(filters.perPage),
      secondary: true,
      options: [10, 20, 30].map((n) => ({ value: String(n), label: `${n} / page` })),
    },
  ];
}

/**
 * Mounts the Hub Repositories view inside the shared Hub shell.
 * @param {object} shell
 * @param {object} [options]
 */
export function mountHubReposView(
  shell,
  {
    search = '',
    hubClient = defaultHubClient,
    onSyncHubUrl,
    onNavigateHub,
    onNavigateCore,
    onInspectRepo,
  } = {}
) {
  const viewAbort = new AbortController();
  let activeRequestAbort = null;
  let requestSeq = 0;
  let hasRenderedResults = false;

  const cancelViewRequests = () => {
    requestSeq += 1;
    if (activeRequestAbort) {
      activeRequestAbort.abort();
      activeRequestAbort = null;
    }
  };

  shell.registerCleanup(() => {
    cancelViewRequests();
    viewAbort.abort();
  });

  if (shell.slots.headerActions) {
    shell.slots.headerActions.replaceChildren(buildCoreReturnLink());
  }

  let committedFilters = parseRepoFiltersFromSearch(search);
  let draftBaseFilters = { ...committedFilters };

  const reconcileRepoDraft = (baseFilters, rawValues) => {
    const transitioned = applyRepoKeywordTransition(baseFilters, rawValues.q);
    const qChanged = baseFilters.q !== transitioned.q;
    return normalizeRepoFilters({
      ...rawValues,
      minStars:
        qChanged && Number(rawValues.minStars) === baseFilters.minStars
          ? transitioned.minStars
          : rawValues.minStars,
      activity:
        qChanged && rawValues.activity === baseFilters.activity
          ? transitioned.activity
          : rawValues.activity,
      sort: qChanged && rawValues.sort === baseFilters.sort ? transitioned.sort : rawValues.sort,
      q: transitioned.q,
      page: 1,
    });
  };

  const toFormValues = (f) => ({
    q: f.q,
    language: f.language,
    topic: f.topic,
    minStars: String(f.minStars),
    activity: f.activity,
    sort: f.sort,
    order: f.order,
    perPage: String(f.perPage),
    beginnerFriendly: Boolean(f.beginnerFriendly),
  });

  const renderIdle = ({ announceReset = false } = {}) => {
    hasRenderedResults = false;
    shell.setBusy(false);
    shell.slots.banner.replaceChildren();
    shell.slots.pagination.replaceChildren();
    const idleHandle = renderHubEmptyState(shell.slots.content, {
      kind: 'idle',
      badgeLabel: 'Ready to search',
      title: 'Search public GitHub repositories',
      description:
        'Pick your filters above and click Search. Changing filters does not use GitHub search quota until you submit.',
      details: [
        'Without keywords: shows 100+ star repos updated in the last 90 days, sorted by stars.',
        'With keywords: searches by best match across all star counts unless you customize it.',
      ],
      signal: viewAbort.signal,
    });
    shell.registerCleanup(idleHandle.destroy);
    if (announceReset) {
      shell.announce('Repository filters reset to defaults.');
    }
  };

  const executeFetch = async (
    filters,
    { bypassCache = false, preserveExistingOnRefreshError = false, focusResults = false } = {}
  ) => {
    cancelViewRequests();
    const mySeq = requestSeq;
    const reqAbort = new AbortController();
    activeRequestAbort = reqAbort;
    committedFilters = filters;

    if (!preserveExistingOnRefreshError || !hasRenderedResults) {
      shell.slots.banner.replaceChildren();
      shell.slots.pagination.replaceChildren();
      const loadHandle = renderHubLoadingState(shell.slots.content, {
        message: filters.q
          ? `Searching repositories for "${filters.q}"...`
          : 'Searching public GitHub repositories...',
        variant: 'cards',
        count: 4,
        onCancel: () => {
          cancelViewRequests();
          filterBar.setBusy(false);
          renderIdle();
          shell.announce('Repository search cancelled.');
        },
        signal: viewAbort.signal,
      });
      shell.registerCleanup(loadHandle.destroy);
    }

    shell.setBusy(true);
    filterBar.setBusy(true);
    shell.announce('Searching public repositories...');

    const result = await hubClient.fetchRepos(filters, {
      lane: 'repos',
      bypassCache,
      signal: reqAbort.signal,
    });

    if (viewAbort.signal.aborted || reqAbort.signal.aborted || mySeq !== requestSeq) {
      return;
    }

    if (activeRequestAbort === reqAbort) {
      activeRequestAbort = null;
    }
    shell.setBusy(false);
    filterBar.setBusy(false);

    if (result.aborted) return;

    const outcome = renderHubSearchOutcome({
      slots: shell.slots,
      announce: shell.announce,
      registerCleanup: shell.registerCleanup,
      result,
      mapCardProps: (item) =>
        buildRepoCardProps(item, {
          onInspectRepo,
          onFindRepoIssues: (fullName) => onNavigateHub?.(toShareableIssueUrl({ repo: fullName })),
        }),
      mapPaginationMeta: mapRepoPaginationMeta,
      listLayout: 'grid',
      listAriaLabel: 'Public GitHub repositories',
      resultsHeadingText: `Repositories · Page ${result.meta?.page ?? filters.page}`,
      preserveExistingOnRefreshError,
      hasRenderedResults,
      wasRefreshed: bypassCache,
      emptyOptions: {
        title: 'No matching repositories found',
        description:
          'No active public repositories matched your filters. Try lowering minimum stars, widening the update window, or changing keywords.',
        primaryAction: {
          label: 'Reset Filters',
          onClick: handleReset,
          variant: 'primary',
        },
      },
      onRetry: () => executeFetch(filters),
      onRefresh: () => executeFetch(filters, { bypassCache: true, preserveExistingOnRefreshError: true }),
      onResetFilters: handleReset,
      onOpenAnalyzer: onNavigateCore,
      onNavigatePage: ({ page }) => {
        if (!page) return;
        const nextFilters = normalizeRepoFilters({ ...committedFilters, page });
        draftBaseFilters = { ...nextFilters };
        filterBar.setValues(toFormValues(nextFilters));
        filterBar.setActiveChips(buildRepoActiveChips(nextFilters));
        onSyncHubUrl?.(toShareableRepoUrl(nextFilters), { state: { hubSearched: true } });
        executeFetch(nextFilters, { focusResults: true });
      },
      signal: viewAbort.signal,
    });

    hasRenderedResults = outcome.renderedResults;
    if (focusResults && outcome.renderedResults) {
      shell.focusContent({ target: 'results' });
    }
  };

  function handleReset() {
    cancelViewRequests();
    const defaults = getRepoDefaultFilters(false);
    committedFilters = defaults;
    draftBaseFilters = { ...defaults };
    filterBar.setValues(toFormValues(defaults));
    filterBar.setHints({});
    filterBar.setActiveChips([]);
    filterBar.setBusy(false);
    onSyncHubUrl?.('/hub/repos', { state: { hubSearched: false } });
    renderIdle({ announceReset: true });
  }

  const repoDefaultsForInit = getRepoDefaultFilters(Boolean(committedFilters.q));
  const hasSecondaryRepoFilter =
    Boolean(committedFilters.topic) ||
    committedFilters.minStars !== repoDefaultsForInit.minStars ||
    committedFilters.activity !== repoDefaultsForInit.activity ||
    committedFilters.sort !== repoDefaultsForInit.sort ||
    committedFilters.order !== repoDefaultsForInit.order ||
    committedFilters.perPage !== repoDefaultsForInit.perPage;

  const filterBar = createHubFilterBar({
    id: 'hub-repos-filter-form',
    ariaLabel: 'Repository search filters',
    search: {
      id: 'hub-search-input',
      name: 'q',
      label: 'Keywords',
      placeholder: 'Search public repos (e.g. vite, react, cli)...',
      value: committedFilters.q,
    },
    controls: buildRepoFilterControls(committedFilters),
    activeChips: buildRepoActiveChips(committedFilters),
    submitLabel: 'Search',
    resetLabel: 'Reset',
    moreLabel: 'More filters',
    moreOpenByDefault: hasSecondaryRepoFilter,
    onControlChange: (_name, _val, allValues) => {
      const nextDraft = reconcileRepoDraft(draftBaseFilters, allValues);
      draftBaseFilters = { ...nextDraft };
      filterBar.setValues(toFormValues(nextDraft));
      filterBar.setActiveChips(buildRepoActiveChips(nextDraft));
    },
    onChipRemove: (key) => {
      const current = filterBar.getValues();
      const base = reconcileRepoDraft(draftBaseFilters, current);
      const nextQ = key === 'q' ? '' : base.q;
      const activeDefaults = getRepoDefaultFilters(Boolean(nextQ));
      const nextDraft =
        key === 'q'
          ? applyRepoKeywordTransition(base, '')
          : normalizeRepoFilters({ ...base, [key]: activeDefaults[key], page: 1 });
      draftBaseFilters = { ...nextDraft };
      filterBar.setValues(toFormValues(nextDraft));
      filterBar.setActiveChips(buildRepoActiveChips(nextDraft));
      shell.announce(`Cleared ${key} draft filter. Submit search to apply.`);
    },
    onReset: handleReset,
    onSubmit: (draftValues) => {
      const hinted = getRepoInputHints({ q: draftValues.q });
      if (!hinted.valid) {
        filterBar.setHints(hinted.hints);
        shell.announce(hinted.hints.q || 'Search input exceeds length limit.');
        shell.slots.toolbar.querySelector('#hub-search-input')?.focus();
        return;
      }

      filterBar.setHints({});
      const nextFilters = reconcileRepoDraft(draftBaseFilters, draftValues);

      draftBaseFilters = { ...nextFilters };
      filterBar.setValues(toFormValues(nextFilters));
      filterBar.setActiveChips(buildRepoActiveChips(nextFilters));
      onSyncHubUrl?.(toShareableRepoUrl(nextFilters), { state: { hubSearched: true } });
      executeFetch(nextFilters);
    },
  });

  shell.registerCleanup(filterBar.destroy);
  shell.slots.toolbar.replaceChildren(filterBar.element);

  const shouldFetchOnMount = hasExplicitSearchParams(search);
  if (shouldFetchOnMount) {
    executeFetch(committedFilters);
  } else {
    renderIdle();
  }
}
