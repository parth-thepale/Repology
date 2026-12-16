/**
 * Batch 2D Hub Issues View (`/hub/issues`).
 * URL is the source of truth for shareable filters; bare `/hub/issues` stays in zero-fetch idle mode.
 * Preserves opaque REST cursors verbatim (`rest_page_1` included), excludes pull requests,
 * and never fabricates unavailable repository enrichment fields.
 */

import { defaultHubClient } from './hub-api.js';
import {
  ALLOWED_ISSUE_ACTIVITY,
  ALLOWED_ISSUE_CATEGORIES,
  ALLOWED_ISSUE_SORTS,
  ALLOWED_LANGUAGES,
  ISSUE_ACTIVITY_LABELS,
  ISSUE_CATEGORY_LABELS,
  ISSUE_SORT_LABELS,
} from './hub-constants.js';
import { createHubFilterBar } from './hub-filters.js';
import { mapIssuePaginationMeta } from './hub-pagination.js';
import {
  buildIssueActiveChips,
  buildIssueCardProps,
  renderHubSearchOutcome,
  toShareableIssueUrl,
} from './hub-presenters.js';
import { renderHubEmptyState, renderHubLoadingState } from './hub-states.js';
import {
  getIssueDefaultFilters,
  getIssueInputHints,
  normalizeIssueFilters,
  parseIssueFiltersFromSearch,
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

function buildRestProvenanceDisclosure() {
  const strip = document.createElement('div');
  strip.className = 'hub-provenance-strip';

  const badge = document.createElement('span');
  badge.className = 'badge-tag';
  badge.textContent = 'Open issues only (PRs excluded)';

  const text = document.createElement('p');
  text.textContent =
    'Labels are set by repository maintainers on GitHub, so difficulty is not independently verified. Repo language and stars may be omitted to keep search fast and save GitHub quota.';

  strip.append(badge, text);
  return strip;
}

function buildIssueFilterControls(filters) {
  return [
    {
      type: 'select',
      name: 'category',
      label: 'Label Category',
      value: filters.category,
      options: ALLOWED_ISSUE_CATEGORIES.map((c) => ({
        value: c,
        label: ISSUE_CATEGORY_LABELS[c] || c,
      })),
    },
    {
      type: 'select',
      name: 'language',
      label: 'Language',
      value: filters.language,
      options: [{ value: '', label: 'Any Language' }, ...ALLOWED_LANGUAGES.map((l) => ({ value: l, label: l }))],
    },
    {
      type: 'toggle',
      name: 'unassigned',
      label: 'Unassigned only',
      checked: Boolean(filters.unassigned),
    },
    {
      type: 'text',
      name: 'repo',
      label: 'Repository (owner/repo)',
      placeholder: 'e.g. vitejs/vite',
      value: filters.repo,
      secondary: true,
    },
    {
      type: 'select',
      name: 'activity',
      label: 'Last Updated',
      value: filters.activity,
      secondary: true,
      options: ALLOWED_ISSUE_ACTIVITY.map((a) => ({
        value: a,
        label: ISSUE_ACTIVITY_LABELS[a] || a,
      })),
    },
    {
      type: 'select',
      name: 'sort',
      label: 'Sort By',
      value: filters.sort,
      secondary: true,
      options: ALLOWED_ISSUE_SORTS.map((s) => ({
        value: s,
        label: ISSUE_SORT_LABELS[s] || s,
      })),
    },
    {
      type: 'select',
      name: 'perPage',
      label: 'Per Page',
      value: String(filters.perPage),
      secondary: true,
      options: [10, 20, 25].map((n) => ({ value: String(n), label: `${n} / page` })),
    },
  ];
}

/**
 * Mounts the Hub Issues view inside the shared Hub shell.
 * @param {object} shell
 * @param {object} [options]
 */
export function mountHubIssuesView(
  shell,
  {
    search = '',
    hubClient = defaultHubClient,
    onSyncHubUrl,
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

  let committedFilters = parseIssueFiltersFromSearch(search);

  const toFormValues = (f) => ({
    q: f.q,
    category: f.category,
    language: f.language,
    repo: f.repo,
    activity: f.activity,
    sort: f.sort,
    perPage: String(f.perPage),
    unassigned: Boolean(f.unassigned),
  });

  const renderIdle = ({ announceReset = false } = {}) => {
    hasRenderedResults = false;
    shell.setBusy(false);
    shell.slots.banner.replaceChildren();
    shell.slots.pagination.replaceChildren();

    const idleWrap = document.createElement('div');
    idleWrap.appendChild(buildRestProvenanceDisclosure());

    const emptyHost = document.createElement('div');
    const idleHandle = renderHubEmptyState(emptyHost, {
      kind: 'idle',
      badgeLabel: 'Ready to search',
      title: 'Search starter and help-wanted issues',
      description:
        'Pick a label category or add keywords and click Search. Changing filters will not fetch until you submit.',
      details: [
        'Defaults: Good First Issue, unassigned, updated in the last 90 days, pull requests excluded.',
        'Issue labels come directly from GitHub maintainers (difficulty is not verified by Repology).',
      ],
      signal: viewAbort.signal,
    });
    shell.registerCleanup(idleHandle.destroy);

    idleWrap.appendChild(emptyHost);
    shell.slots.content.replaceChildren(idleWrap);

    if (announceReset) {
      shell.announce('Issue filters reset to defaults.');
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
        message: filters.repo
          ? `Searching open issues in ${filters.repo}...`
          : 'Searching open GitHub issues...',
        variant: 'list',
        count: 4,
        onCancel: () => {
          cancelViewRequests();
          filterBar.setBusy(false);
          renderIdle();
          shell.announce('Issue search cancelled.');
        },
        signal: viewAbort.signal,
      });
      shell.registerCleanup(loadHandle.destroy);
    }

    shell.setBusy(true);
    filterBar.setBusy(true);
    shell.announce('Searching public issues...');

    const result = await hubClient.fetchIssues(filters, {
      lane: 'issues',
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
        buildIssueCardProps(item, {
          onInspectRepo,
          onFilterRepo: (repoSlug) => {
            const nextFilters = normalizeIssueFilters({
              ...committedFilters,
              repo: repoSlug,
              cursor: '',
            });
            filterBar.setValues(toFormValues(nextFilters));
            filterBar.setHints({});
            filterBar.setActiveChips(buildIssueActiveChips(nextFilters));
            onSyncHubUrl?.(toShareableIssueUrl(nextFilters), { state: { hubSearched: true } });
            executeFetch(nextFilters);
          },
        }),
      mapPaginationMeta: mapIssuePaginationMeta,
      listLayout: 'stack',
      listAriaLabel: 'Open public GitHub issues',
      resultsHeadingText: `Issues · ${ISSUE_CATEGORY_LABELS[filters.category] || filters.category}`,
      headerNote: buildRestProvenanceDisclosure(),
      preserveExistingOnRefreshError,
      hasRenderedResults,
      wasRefreshed: bypassCache,
      emptyOptions: {
        title: 'No matching open issues found',
        description:
          'No open public issues matched your selected category, repository, or update window.',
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
      onNavigatePage: ({ cursor }) => {
        if (typeof cursor !== 'string' || !cursor) return;
        // Preserve backend startCursor/endCursor verbatim (including 'rest_page_1')
        const nextFilters = normalizeIssueFilters({ ...committedFilters, cursor });
        onSyncHubUrl?.(toShareableIssueUrl(nextFilters), { state: { hubSearched: true } });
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
    const defaults = getIssueDefaultFilters();
    committedFilters = defaults;
    filterBar.setValues(toFormValues(defaults));
    filterBar.setHints({});
    filterBar.setActiveChips([]);
    filterBar.setBusy(false);
    onSyncHubUrl?.('/hub/issues', { state: { hubSearched: false } });
    renderIdle({ announceReset: true });
  }

  const issueDefaultsForInit = getIssueDefaultFilters();
  const hasSecondaryIssueFilter =
    Boolean(committedFilters.repo) ||
    committedFilters.activity !== issueDefaultsForInit.activity ||
    committedFilters.sort !== issueDefaultsForInit.sort ||
    committedFilters.perPage !== issueDefaultsForInit.perPage;

  const filterBar = createHubFilterBar({
    id: 'hub-issues-filter-form',
    ariaLabel: 'Issue search filters',
    search: {
      id: 'hub-search-input',
      name: 'q',
      label: 'Keywords',
      placeholder: 'Search issue keywords (e.g. documentation, typescript)...',
      value: committedFilters.q,
    },
    controls: buildIssueFilterControls(committedFilters),
    activeChips: buildIssueActiveChips(committedFilters),
    submitLabel: 'Search',
    resetLabel: 'Reset',
    moreLabel: 'More filters',
    moreOpenByDefault: hasSecondaryIssueFilter,
    onControlChange: (_name, _val, allValues) => {
      const draft = normalizeIssueFilters({ ...allValues, cursor: '' });
      filterBar.setActiveChips(buildIssueActiveChips(draft));
    },
    onChipRemove: (key) => {
      const defaults = getIssueDefaultFilters();
      const draft = normalizeIssueFilters({
        ...filterBar.getValues(),
        [key]: defaults[key],
        cursor: '',
      });
      filterBar.setValues(toFormValues(draft));
      filterBar.setHints(getIssueInputHints(draft).hints);
      filterBar.setActiveChips(buildIssueActiveChips(draft));
      shell.announce(`Cleared ${key} draft filter. Submit search to apply.`);
    },
    onReset: handleReset,
    onSubmit: (draftValues) => {
      const hinted = getIssueInputHints({ q: draftValues.q, repo: draftValues.repo });
      if (!hinted.valid) {
        filterBar.setHints(hinted.hints);
        const firstMsg = hinted.hints.q || hinted.hints.repo || 'Check issue search inputs.';
        shell.announce(firstMsg);
        const focusName = hinted.hints.q ? 'q' : 'repo';
        shell.slots.toolbar.querySelector(`[name="${focusName}"]`)?.focus();
        return;
      }

      filterBar.setHints({});
      const nextFilters = normalizeIssueFilters({ ...draftValues, cursor: '' });
      filterBar.setValues(toFormValues(nextFilters));
      filterBar.setActiveChips(buildIssueActiveChips(nextFilters));
      onSyncHubUrl?.(toShareableIssueUrl(nextFilters), { state: { hubSearched: true } });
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
