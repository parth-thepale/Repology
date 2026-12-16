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
  const tags = [preset.target === 'repos' ? 'Repositories' : 'Issues'];
  if (f.language) tags.push(f.language);
  if (f.topic) tags.push(`#${f.topic}`);
  if (f.category) tags.push(ISSUE_CATEGORY_LABELS[f.category] || f.category);
  if (f.minStars) tags.push(`${f.minStars}+ stars`);
  if (f.beginnerFriendly) tags.push('Good first issues');
  if (f.unassigned) tags.push('Unassigned');
  if (f.activity) {
    const labelMap = preset.target === 'repos' ? REPO_ACTIVITY_LABELS : ISSUE_ACTIVITY_LABELS;
    tags.push(labelMap[f.activity] || f.activity);
  }
  if (f.sort && preset.target === 'repos') {
    tags.push(`Sort: ${REPO_SORT_LABELS[f.sort] || f.sort}`);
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
  link.textContent = '← Analyzer';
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
  gatewayTitle.textContent = 'Where do you want to start?';
  const gatewayNote = document.createElement('p');
  gatewayNote.className = 'hub-section-note';
  gatewayNote.textContent =
    'Pick a section below. Live searches only run when you click Search or Preview.';
  gatewayHead.append(gatewayTitle, gatewayNote);

  const gatewayList = createHubList({
    layout: 'grid',
    ariaLabel: 'Hub search directories',
    items: [
      createHubCard(
        {
          eyebrow: 'Live GitHub search',
          badges: [{ label: 'Repositories', tone: 'nominal' }],
          title: 'Browse Repositories',
          description:
            'Find active public projects by programming language, topic, stars, recent updates, and beginner-friendly issue tags.',
          actions: [
            {
              label: 'Browse Repositories',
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
          eyebrow: 'Open tasks',
          badges: [{ label: 'Issues', tone: 'info' }],
          title: 'Explore Starter Issues',
          description:
            'Browse open GitHub issues labeled good first issue, help wanted, docs, or bug, with an option to hide already-assigned tasks.',
          actions: [
            {
              label: 'Browse Issues',
              href: '/hub/issues',
              external: false,
              variant: 'primary',
            },
          ],
          accentTone: 'info',
        },
        { signal: viewAbort.signal }
      ),
      createHubCard(
        {
          eyebrow: 'Saved lists',
          badges: [{ label: 'Programs', tone: 'warning' }],
          title: 'Programs & Competitions',
          description:
            'Explore mentorship programs and competitions with timelines, eligibility, and curated organization repositories.',
          actions: [
            {
              label: 'Browse Programs',
              href: '/hub/programs',
              external: false,
              variant: 'primary',
            },
          ],
          accentTone: 'warning',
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
  presetsTitle.textContent = 'Quick searches';
  const presetsNote = document.createElement('p');
  presetsNote.className = 'hub-section-note';
  presetsNote.textContent =
    'Preview up to 6 results here, or open the full search with these filters pre-filled. Nothing loads until you click.';
  presetsHead.append(presetsTitle, presetsNote);

  // 3. Preview Host Section
  const previewSection = document.createElement('section');
  previewSection.className = 'hub-section-block';
  previewSection.setAttribute('aria-label', 'Preset preview results');

  const previewHead = document.createElement('div');
  previewHead.className = 'hub-section-head';
  const previewHeading = document.createElement('h2');
  previewHeading.className = 'hub-section-title';
  previewHeading.textContent = 'Preset preview';

  const previewHeaderActions = document.createElement('div');
  previewHeaderActions.className = 'hub-card-actions';

  const previewBannerHost = document.createElement('div');
  const previewContentHost = document.createElement('div');

  previewHead.append(previewHeading, previewHeaderActions);
  previewSection.append(previewHead, previewBannerHost, previewContentHost);

  const renderIdlePreview = () => {
    activePreset = null;
    hasPreviewResults = false;
    previewHeading.textContent = 'Preset preview';
    previewHeaderActions.replaceChildren();
    previewBannerHost.replaceChildren();
    renderHubEmptyState(previewContentHost, {
      kind: 'idle',
      badgeLabel: 'Ready to preview',
      title: 'Pick a quick search above to preview results',
      description:
        'No search has run yet. Click Preview on any card above to load up to 6 items, or open Repositories or Issues directly.',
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
    fullLink.textContent = 'View all results';

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-secondary btn-sm';
    clearBtn.textContent = 'Clear preview';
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
    previewHeading.textContent = `Preview: ${preset.label}`;
    syncPreviewActions(preset);

    if (!preserveExistingOnRefreshError || !hasPreviewResults) {
      previewBannerHost.replaceChildren();
      renderHubLoadingState(previewContentHost, {
        message: `Loading ${preset.label}...`,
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
      resultsHeadingText: `${preset.label} (up to ${PREVIEW_MAX_ITEMS} results)`,
      maxItems: PREVIEW_MAX_ITEMS,
      preserveExistingOnRefreshError,
      hasRenderedResults: hasPreviewResults,
      wasRefreshed: bypassCache,
      emptyOptions: {
        title: `No preview matches for ${preset.label}`,
        description: 'No public GitHub items matched this quick search right now. Open the full view to adjust filters.',
        primaryAction: {
          label: 'Open full search',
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
        eyebrow: 'Quick search',
        badges: [
          {
            label: preset.target === 'repos' ? 'Repositories' : 'Issues',
            tone: preset.target === 'repos' ? 'nominal' : 'info',
          },
        ],
        title: preset.label,
        tags: describePresetFilters(preset),
        tagsLabel: `Preset filters for ${preset.label}`,
        actions: [
          {
            label: 'Preview',
            ariaLabel: `Preview ${preset.label}`,
            variant: 'primary',
            onClick: () => runPresetPreview(preset),
          },
          {
            label: 'Open full search',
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
  rootWrap.append(gatewaySection, presetsSection, previewSection, programsHost);
  shell.slots.content.replaceChildren(rootWrap);

  return {
    getActivePreset: () => activePreset,
  };
}
