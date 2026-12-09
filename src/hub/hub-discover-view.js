/**
 * Batch 2D Hub Discover View (`/hub`).
 * Renders static entry points and curated discovery presets (`CURATED_DISCOVERY_PRESETS`)
 * with zero automatic API calls on mount. Previews run strictly on explicit user clicks.
 */

import { defaultHubClient } from './hub-api.js';
import { createHubCard, createHubList } from './hub-cards.js';
import {
  CURATED_DISCOVERY_PRESETS,
  ISSUE_ACTIVITY_LABELS,
  ISSUE_CATEGORY_LABELS,
  REPO_ACTIVITY_LABELS,
  REPO_SORT_LABELS,
} from './hub-constants.js';
import {
  buildIssueCardProps,
  buildRepoCardProps,
  renderHubSearchOutcome,
  toShareableIssueUrl,
  toShareableRepoUrl,
} from './hub-presenters.js';
import { renderHubEmptyState, renderHubLoadingState } from './hub-states.js';
import { normalizeIssueFilters, normalizeRepoFilters } from './hub-url.js';
import { mountHubProgramsSection } from './hub-programs-view.js';

const PREVIEW_MAX_ITEMS = 6;

function describePresetFilters(preset) {
  const f = preset.filters || {};
  const tags = [preset.target === 'repos' ? 'TARGET: REPOSITORIES' : 'TARGET: ISSUES'];
  if (f.language) tags.push(`LANG: ${f.language}`);
  if (f.topic) tags.push(`TOPIC: ${f.topic}`);
  if (f.category) tags.push(`CATEGORY: ${ISSUE_CATEGORY_LABELS[f.category] || f.category}`);
  if (f.minStars) tags.push(`STARS >= ${f.minStars}`);
  if (f.beginnerFriendly) tags.push('GOOD_FIRST_ISSUES > 0');
  if (f.unassigned) tags.push('UNASSIGNED');
  if (f.activity) {
    const labelMap = preset.target === 'repos' ? REPO_ACTIVITY_LABELS : ISSUE_ACTIVITY_LABELS;
    tags.push(labelMap[f.activity] || f.activity);
  }
  if (f.sort && preset.target === 'repos') {
    tags.push(`SORT: ${REPO_SORT_LABELS[f.sort] || f.sort}`);
  }
  return tags;
}

function buildPresetFullUrl(preset) {
  if (preset.target === 'issues') {
    return toShareableIssueUrl(normalizeIssueFilters(preset.filters));
  }
  return toShareableRepoUrl(normalizeRepoFilters(preset.filters));
}

function buildCoreReturnLink() {
  const link = document.createElement('a');
  link.href = '/';
  link.className = 'btn btn-secondary btn-sm';
  link.dataset.coreHomeLink = 'true';
  link.textContent = '← RETURN_TO_ANALYZER';
  return link;
}

/**
 * Mounts the Hub Discover view into the shared Hub shell.
 * Zero network requests occur until the user explicitly triggers a preset preview.
 * @param {object} shell
 * @param {object} [options]
 */
export function mountHubDiscoverView(
  shell,
  {
    hubClient = defaultHubClient,
    search = '',
    onNavigateHub,
    onNavigateCore,
    onInspectRepo,
  } = {}
) {
  const viewAbort = new AbortController();
  let activeRequestAbort = null;
  let requestSeq = 0;
  let activePreset = null;
  let hasPreviewResults = false;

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
  shell.slots.toolbar.replaceChildren();
  shell.slots.banner.replaceChildren();
  shell.slots.pagination.replaceChildren();

  const rootWrap = document.createElement('div');

  // 1. Gateway Routes Section
  const gatewaySection = document.createElement('section');
  gatewaySection.className = 'hub-section-block';
  gatewaySection.setAttribute('aria-label', 'Hub directories');

  const gatewayHead = document.createElement('div');
  gatewayHead.className = 'hub-section-head';
  const gatewayTitle = document.createElement('h2');
  gatewayTitle.className = 'hub-section-title';
  gatewayTitle.textContent = '01 // OPEN SOURCE HUB DIRECTORIES';
  const gatewayNote = document.createElement('p');
  gatewayNote.className = 'hub-section-note';
  gatewayNote.textContent =
    'Unauthenticated public GitHub Search. Requests run only when you preview a preset or submit a search.';
  gatewayHead.append(gatewayTitle, gatewayNote);

  const gatewayList = createHubList({
    layout: 'grid',
    ariaLabel: 'Hub search directories',
    items: [
      createHubCard(
        {
          eyebrow: 'DIRECTORY // REPOSITORIES',
          badges: [{ label: 'PUBLIC_REPOS', tone: 'nominal' }],
          title: '02 // REPOSITORIES SEARCH',
          description:
            'Filter active public GitHub repositories by keyword, language, topic, minimum stars, activity window, and beginner-friendly issue signals.',
          actions: [
            {
              label: 'OPEN_REPOSITORIES →',
              href: '/hub/repos',
              external: false,
              variant: 'primary',
            },
          ],
          accentTone: 'nominal',
        },
        { signal: viewAbort.signal }
      ),
      createHubCard(
        {
          eyebrow: 'DIRECTORY // ISSUES',
          badges: [{ label: 'REST_ISSUE_SEARCH', tone: 'info' }],
          title: '03 // CONTRIBUTION ISSUES',
          description:
            'Browse open public GitHub issues by label category (good-first-issue, help-wanted, docs, bug), language, owner/repo, and assignee status.',
          actions: [
            {
              label: 'OPEN_ISSUES →',
              href: '/hub/issues',
              external: false,
              variant: 'primary',
            },
          ],
          accentTone: 'info',
        },
        { signal: viewAbort.signal }
      ),
    ],
  });

  gatewaySection.append(gatewayHead, gatewayList);

  // 2. Curated Static Discovery Presets
  const presetsSection = document.createElement('section');
  presetsSection.className = 'hub-section-block';
  presetsSection.setAttribute('aria-label', 'Curated discovery presets');

  const presetsHead = document.createElement('div');
  presetsHead.className = 'hub-section-head';
  const presetsTitle = document.createElement('h2');
  presetsTitle.className = 'hub-section-title';
  presetsTitle.textContent = '02 // CURATED STATIC PRESETS (ZERO AUTO-FETCH)';
  const presetsNote = document.createElement('p');
  presetsNote.className = 'hub-section-note';
  presetsNote.textContent =
    'Preview up to 6 results inline or open the full searchable view with matching URL parameters.';
  presetsHead.append(presetsTitle, presetsNote);

  // 3. Preview Host Section
  const previewSection = document.createElement('section');
  previewSection.className = 'hub-section-block';
  previewSection.setAttribute('aria-label', 'Preset preview results');

  const previewHead = document.createElement('div');
  previewHead.className = 'hub-section-head';
  const previewHeading = document.createElement('h2');
  previewHeading.className = 'hub-section-title';
  previewHeading.textContent = '03 // PRESET PREVIEW';

  const previewHeaderActions = document.createElement('div');
  previewHeaderActions.className = 'hub-card-actions';

  const previewBannerHost = document.createElement('div');
  const previewContentHost = document.createElement('div');

  previewHead.append(previewHeading, previewHeaderActions);
  previewSection.append(previewHead, previewBannerHost, previewContentHost);

  const renderIdlePreview = () => {
    activePreset = null;
    hasPreviewResults = false;
    previewHeading.textContent = '03 // PRESET PREVIEW';
    previewHeaderActions.replaceChildren();
    previewBannerHost.replaceChildren();
    renderHubEmptyState(previewContentHost, {
      kind: 'idle',
      badgeLabel: '[READY // ZERO_AUTO_FETCH]',
      title: 'SELECT A PRESET ABOVE TO PREVIEW',
      description:
        'No GitHub Search requests have been made. Click PREVIEW_PRESET on any card to load a 6-item preview, or open Repositories / Issues directly.',
      signal: viewAbort.signal,
    });
  };

  const syncPreviewActions = (preset) => {
    previewHeaderActions.replaceChildren();
    if (!preset) return;

    const fullUrl = buildPresetFullUrl(preset);
    const fullLink = document.createElement('a');
    fullLink.href = fullUrl;
    fullLink.className = 'btn btn-primary btn-sm';
    fullLink.dataset.hubLink = fullUrl;
    fullLink.textContent = 'VIEW_ALL_RESULTS →';

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-secondary btn-sm';
    clearBtn.textContent = 'CLEAR_PREVIEW';
    clearBtn.addEventListener(
      'click',
      () => {
        cancelViewRequests();
        renderIdlePreview();
        shell.announce('Cleared Discover preview.');
      },
      { signal: viewAbort.signal }
    );

    previewHeaderActions.append(fullLink, clearBtn);
  };

  const runPresetPreview = async (preset, { bypassCache = false, preserveExistingOnRefreshError = false } = {}) => {
    cancelViewRequests();
    const mySeq = requestSeq;
    const reqAbort = new AbortController();
    activeRequestAbort = reqAbort;
    activePreset = preset;

    const fullUrl = buildPresetFullUrl(preset);
    previewHeading.textContent = `03 // PRESET PREVIEW // ${preset.label.toUpperCase()}`;
    syncPreviewActions(preset);

    if (!preserveExistingOnRefreshError || !hasPreviewResults) {
      previewBannerHost.replaceChildren();
      renderHubLoadingState(previewContentHost, {
        message: `LOADING PRESET: ${preset.label.toUpperCase()}...`,
        variant: preset.target === 'issues' ? 'list' : 'cards',
        count: 3,
        onCancel: () => {
          cancelViewRequests();
          renderIdlePreview();
          shell.announce('Preset preview cancelled.');
        },
        signal: viewAbort.signal,
      });
    }

    shell.setBusy(true);
    shell.announce(`Loading preview for ${preset.label}...`);

    const isIssues = preset.target === 'issues';
    const result = isIssues
      ? await hubClient.fetchIssues(normalizeIssueFilters(preset.filters), {
          lane: 'discover-preview',
          bypassCache,
          signal: reqAbort.signal,
        })
      : await hubClient.fetchRepos(normalizeRepoFilters(preset.filters), {
          lane: 'discover-preview',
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

    if (result.aborted) return;

    const mapCardProps = isIssues
      ? (item) =>
          buildIssueCardProps(item, {
            onInspectRepo,
            onFilterRepo: (repoSlug) => onNavigateHub?.(toShareableIssueUrl({ repo: repoSlug })),
          })
      : (item) =>
          buildRepoCardProps(item, {
            onInspectRepo,
            onFindRepoIssues: (repoSlug) => onNavigateHub?.(toShareableIssueUrl({ repo: repoSlug })),
          });

    const outcome = renderHubSearchOutcome({
      slots: {
        banner: previewBannerHost,
        content: previewContentHost,
        pagination: null,
      },
      announce: shell.announce,
      registerCleanup: shell.registerCleanup,
      result,
      mapCardProps,
      listLayout: isIssues ? 'stack' : 'grid',
      listAriaLabel: `${preset.label} preview results`,
      resultsHeadingText: `PREVIEW: ${preset.label.toUpperCase()} (SHOWING UP TO ${PREVIEW_MAX_ITEMS})`,
      maxItems: PREVIEW_MAX_ITEMS,
      preserveExistingOnRefreshError,
      hasRenderedResults: hasPreviewResults,
      wasRefreshed: bypassCache,
      emptyOptions: {
        title: `NO PREVIEW MATCHES FOR ${preset.label.toUpperCase()}`,
        description: 'No public GitHub entries matched this preset right now. Open the full directory to adjust filters.',
        primaryAction: {
          label: 'OPEN_FULL_VIEW',
          href: fullUrl,
          variant: 'primary',
        },
      },
      onRetry: () => runPresetPreview(preset),
      onRefresh: () => runPresetPreview(preset, { bypassCache: true, preserveExistingOnRefreshError: true }),
      onOpenAnalyzer: onNavigateCore,
      signal: viewAbort.signal,
    });

    hasPreviewResults = outcome.renderedResults;
  };

  const presetCards = CURATED_DISCOVERY_PRESETS.map((preset) => {
    const fullUrl = buildPresetFullUrl(preset);
    return createHubCard(
      {
        eyebrow: preset.target === 'repos' ? 'PRESET // REPOSITORIES' : 'PRESET // ISSUES',
        badges: [
          {
            label: preset.target === 'repos' ? 'REPOS' : 'ISSUES',
            tone: preset.target === 'repos' ? 'nominal' : 'info',
          },
        ],
        title: preset.label,
        tags: describePresetFilters(preset),
        tagsLabel: `Preset filters for ${preset.label}`,
        actions: [
          {
            label: 'PREVIEW_PRESET',
            ariaLabel: `Preview ${preset.label}`,
            variant: 'primary',
            onClick: () => runPresetPreview(preset),
          },
          {
            label: 'OPEN_FULL_VIEW →',
            ariaLabel: `Open ${preset.label} in full view`,
            href: fullUrl,
            external: false,
            variant: 'secondary',
          },
        ],
      },
      { signal: viewAbort.signal }
    );
  });

  const presetsGrid = createHubList({
    layout: 'grid',
    ariaLabel: 'Curated discovery presets',
    items: presetCards,
  });
  presetsSection.append(presetsHead, presetsGrid);

  const programsHost = document.createElement('div');
  const stopPrograms = mountHubProgramsSection(programsHost, {
    shell,
    hubClient,
    search,
    mode: 'embedded',
    onNavigateHub,
    onNavigateCore,
    onInspectRepo,
    signal: viewAbort.signal,
  });
  shell.registerCleanup(stopPrograms);

  renderIdlePreview();
  rootWrap.append(programsHost, gatewaySection, presetsSection, previewSection);
  shell.slots.content.replaceChildren(rootWrap);

  return {
    getActivePreset: () => activePreset,
  };
}
