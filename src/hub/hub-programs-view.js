/**
 * Phase C / Batch 1: Open Source Programs Explorer (`/hub/programs` and embedded in `/hub`).
 * Strict separation of static catalog metadata (`programs-catalog.js`), official verified
 * directories (`programs-directories.js`), and strict 3-tier repository verification
 * (`program-verification.js`). Zero GitHub/Hub API calls on initial render, year/status
 * filtering, program switch, or local filter selection.
 */

import { formatDate, sanitizeExternalUrl } from '../core/formatters.js';
import { defaultHubClient } from './hub-api.js';
import { createHubBadge, createHubCard, createHubList } from './hub-cards.js';
import { ALLOWED_LANGUAGES } from './hub-constants.js';
import {
  buildRepoCardProps,
  renderHubSearchOutcome,
  toShareableIssueUrl,
} from './hub-presenters.js';
import { renderHubEmptyState, renderHubLoadingState } from './hub-states.js';
import { normalizeRepoFilters } from './hub-url.js';
import {
  VERIFICATION_STATUS,
  VERIFICATION_STATUS_META,
  VERIFICATION_STATUS_ORDER,
  classifyLiveSearchRepo,
} from './program-verification.js';
import {
  PROGRAM_PRESETS,
  getAvailableProgramYears,
  getProgramPreset,
} from './programs-catalog.js';
import {
  PROGRAM_STATUS_FILTERS,
  areProgramSnapshotsLoaded,
  computeProgramStatus,
  ensureProgramDirectoriesLoaded,
  evaluateDirectoryFreshness,
  filterProgramDirectory,
  filterProgramsByYearAndStatus,
  getDirectoryForProgram,
} from './programs-directories.js';

const EXTRA_DIRECTORY_LANGUAGES = ['C', 'Dart', 'Svelte', 'CSS', 'HTML'];
const ALL_PROGRAM_LANGUAGES = Array.from(new Set([...ALLOWED_LANGUAGES, ...EXTRA_DIRECTORY_LANGUAGES]));
const HUB_ALLOWED_LANG_SET = new Set(ALLOWED_LANGUAGES);
const INITIAL_REPO_PAGE_SIZE = 24;
const FEATURED_ORG_IDS = [
  'the-rust-foundation',
  'python-software-foundation',
  'apache-software-foundation',
  'owasp-foundation',
  'mdanalysis',
  'kubeflow',
  'neovim',
  'sympy',
];

const STATUS_FILTER_LABELS = Object.freeze({
  all: 'All Statuses',
  upcoming: 'Upcoming',
  'applications-open': 'Applications Open',
  active: 'Active',
  completed: 'Completed',
  unannounced: 'Unannounced',
});

function parseProgramsSearchParams(search = '', availableYears = []) {
  const clean = typeof search === 'string' && search.startsWith('?') ? search.slice(1) : String(search || '');
  const params = new URLSearchParams(clean);
  const yearParam = String(params.get('year') || '').trim();
  const statusParam = String(params.get('status') || '').trim().toLowerCase();
  const verParam = String(params.get('verification') || '').trim().toUpperCase();
  const validYears = new Set(availableYears.map((y) => String(y)));

  return {
    programId: params.get('program') || '',
    year: validYears.has(yearParam) ? yearParam : 'all',
    status: PROGRAM_STATUS_FILTERS.includes(statusParam) ? statusParam : 'all',
    orgId: params.get('org') || '',
    language: params.get('language') || '',
    verificationStatus: VERIFICATION_STATUS_ORDER.includes(verParam) ? verParam : 'all',
    beginnerOnly: params.get('beginnerFriendly') === 'true',
    query: params.get('q') || '',
  };
}

function buildProgramsUrl(
  { programId, year, status, orgId, language, verificationStatus, beginnerOnly, query },
  pathname = '/hub/programs'
) {
  const params = new URLSearchParams();
  if (year && year !== 'all') params.set('year', year);
  if (status && status !== 'all') params.set('status', status);
  if (programId) params.set('program', programId);
  if (orgId) params.set('org', orgId);
  if (language) params.set('language', language);
  if (verificationStatus && verificationStatus !== 'all') params.set('verification', verificationStatus);
  if (beginnerOnly) params.set('beginnerFriendly', 'true');
  if (query) params.set('q', query);
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

function buildExploreAllRepositoriesUrl(program) {
  const params = new URLSearchParams();
  if (program?.programKey) params.set('program', program.programKey);
  if (program?.year) params.set('year', String(program.year));
  const qs = params.toString();
  return qs ? `/hub/programs/repositories?${qs}` : '/hub/programs/repositories';
}

function buildCoreReturnLink() {
  const link = document.createElement('a');
  link.href = '/';
  link.className = 'btn btn-secondary btn-sm';
  link.dataset.coreHomeLink = 'true';
  link.textContent = '← RETURN_TO_ANALYZER';
  return link;
}

function createSafeExternalLink(href, label, variant = 'btn btn-secondary btn-sm') {
  const safeHref = sanitizeExternalUrl(href, '');
  if (!safeHref) return null;
  const link = document.createElement('a');
  link.href = safeHref;
  link.className = variant;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = `${label} ↗`;
  return link;
}

function resolveProgramFromList(presets, programId) {
  if (!Array.isArray(presets) || presets.length === 0) return null;
  if (presets === PROGRAM_PRESETS) {
    return getProgramPreset(programId);
  }
  const clean = typeof programId === 'string' ? programId.trim().toLowerCase() : '';
  return presets.find((p) => p?.id === clean) || presets[0];
}

function getFeaturedDirectoryOrgs(orgs, selectedOrgId) {
  if (orgs.length <= 12) return orgs;
  const byId = new Map(orgs.map((o) => [o.id, o]));
  const picked = [];
  const seen = new Set();

  for (const id of [selectedOrgId, ...FEATURED_ORG_IDS]) {
    if (id && byId.has(id) && !seen.has(id)) {
      seen.add(id);
      picked.push(byId.get(id));
    }
  }
  for (const org of orgs) {
    if (picked.length >= 8) break;
    if (!seen.has(org.id) && Array.isArray(org.representativeRepos) && org.representativeRepos.length > 0) {
      seen.add(org.id);
      picked.push(org);
    }
  }
  return picked;
}

/**
 * Shared card-props builder enforcing all 7 required program-repository provenance fields
 * across both curated official directories and optional live Hub searches.
 */
function buildProgramRepoCardProps(
  repo,
  { onInspectRepo, extraBadges = [], extraMetrics = [], findIssuesAction = null } = {}
) {
  const statusMeta =
    VERIFICATION_STATUS_META[repo.verificationStatus] ||
    VERIFICATION_STATUS_META[VERIFICATION_STATUS.COMMUNITY_DISCOVERY];
  const safeSourceUrl = sanitizeExternalUrl(repo.officialSourceUrl, '');
  const safeRepoUrl = sanitizeExternalUrl(repo.repositoryUrl || `https://github.com/${repo.fullName}`, '');

  const badges = [
    { label: statusMeta.label, tone: statusMeta.tone },
    repo.language ? { label: repo.language, tone: 'info' } : null,
    repo.beginnerFriendlyHint ? { label: 'STARTER_FRIENDLY_ONBOARDING', tone: 'info' } : null,
    ...extraBadges,
  ].filter(Boolean);

  const actions = [
    typeof onInspectRepo === 'function'
      ? {
          label: 'INSPECT_IN_ANALYZER',
          ariaLabel: `Inspect ${repo.fullName} in Core Analyzer`,
          variant: 'primary',
          onClick: () => onInspectRepo(repo.fullName),
        }
      : null,
    findIssuesAction || {
      label: 'FIND_ISSUES',
      ariaLabel: `Find beginner issues for ${repo.fullName} in Hub`,
      href: toShareableIssueUrl({ repo: repo.fullName }),
      external: false,
      variant: 'secondary',
    },
    safeRepoUrl
      ? {
          label: 'GITHUB_REPO ↗',
          ariaLabel: `Open ${repo.fullName} on GitHub`,
          href: safeRepoUrl,
          external: true,
          variant: 'secondary',
        }
      : null,
    safeSourceUrl
      ? {
          label: 'OFFICIAL_SOURCE ↗',
          ariaLabel: `View official ${repo.programName} ${repo.programYear} source`,
          href: safeSourceUrl,
          external: true,
          variant: 'secondary',
        }
      : null,
  ].filter(Boolean);

  return {
    eyebrow: `${repo.programName} · ${repo.programYear} · ${repo.organizationName}`,
    badges,
    title: repo.fullName,
    titleHref: safeRepoUrl,
    external: true,
    description: repo.description || 'No repository description provided.',
    metrics: [
      { label: 'PROGRAM', value: `${repo.programName} ${repo.programYear}`, format: 'raw' },
      { label: 'ORG', value: repo.organizationName, format: 'raw' },
      { label: 'VERIFICATION', value: repo.verificationStatus, format: 'raw' },
      { label: 'LAST_VERIFIED', value: repo.lastVerified ? formatDate(repo.lastVerified) : 'Unavailable', format: 'raw' },
      ...extraMetrics,
    ],
    provenance: {
      label: repo.evidenceNote || statusMeta.description,
      tone: statusMeta.tone,
    },
    actions,
    accentTone: statusMeta.tone,
  };
}

/**
 * Mounts the interactive Programs Explorer into any container host.
 * Issues zero network calls unless the user explicitly clicks live repository search.
 */
export function mountHubProgramsSection(
  host,
  {
    shell = null,
    hubClient = defaultHubClient,
    presets = PROGRAM_PRESETS,
    search = '',
    mode = 'full',
    nowFn = () => Date.now(),
    onSyncHubUrl,
    onNavigateHub,
    onNavigateCore,
    onInspectRepo,
    signal,
  } = {}
) {
  if (!host) return () => {};

  const catalogPresets = Array.isArray(presets) ? presets : PROGRAM_PRESETS;
  const availableYears = getAvailableProgramYears(catalogPresets);

  const localAbort = new AbortController();
  let liveRequestAbort = null;
  let liveSeq = 0;

  const abortSignals = [localAbort.signal, signal].filter(Boolean);
  const combinedSignal =
    typeof AbortSignal.any === 'function' && abortSignals.length > 1
      ? AbortSignal.any(abortSignals)
      : localAbort.signal;

  if (signal) {
    signal.addEventListener('abort', () => localAbort.abort(), { once: true });
  }

  const parsed = parseProgramsSearchParams(search, availableYears);
  let selectedYear = parsed.year;
  let selectedStatus = parsed.status;
  const hasExplicitProgram = Boolean(parsed.programId);
  const initialProgram = hasExplicitProgram
    ? resolveProgramFromList(catalogPresets, parsed.programId)
    : null;
  let selectedProgramId = initialProgram?.id || '';
  let viewMode = hasExplicitProgram && initialProgram ? 'detail' : 'list';
  let selectedOrgId = parsed.orgId;
  let selectedLanguage = ALL_PROGRAM_LANGUAGES.includes(parsed.language) ? parsed.language : '';
  let selectedVerification = parsed.verificationStatus;
  let beginnerOnly = Boolean(parsed.beginnerOnly);
  let localQuery = parsed.query;
  let visibleLimit = INITIAL_REPO_PAGE_SIZE;
  let hasLiveResults = false;
  let snapshotLoadStarted = false;
  let snapshotLoadError = false;

  const ensureSnapshotsLoadedIfNeeded = (directory) => {
    if (presets !== PROGRAM_PRESETS || areProgramSnapshotsLoaded() || snapshotLoadStarted) return;
    if (mode !== 'full' && directory?.snapshotLoaded !== false) return;
    snapshotLoadStarted = true;
    snapshotLoadError = false;
    ensureProgramDirectoriesLoaded()
      .then(() => {
        if (combinedSignal.aborted || viewMode !== 'detail') return;
        const currentNow = nowFn();
        const visiblePresets = getFilteredPresets(currentNow);
        const active = getActiveProgram(visiblePresets);
        const activeDir = active ? getDirectoryForProgram(active.id) : null;
        if (activeDir?.directoryAvailable) {
          renderDirectoryAndRepos();
        }
      })
      .catch(() => {
        snapshotLoadStarted = false;
        snapshotLoadError = true;
        if (!combinedSignal.aborted && viewMode === 'detail') {
          renderDirectoryAndRepos();
        }
      });
  };

  const cancelLiveSearch = () => {
    liveSeq += 1;
    if (liveRequestAbort) {
      liveRequestAbort.abort();
      liveRequestAbort = null;
    }
  };

  const wrapper = document.createElement('section');
  wrapper.className = 'hub-section-block hub-programs-section';
  wrapper.setAttribute('aria-label', 'Open Source Programs Explorer');

  const sectionHead = document.createElement('div');
  sectionHead.className = 'hub-section-head';
  const heading = document.createElement('h2');
  heading.className = 'hub-section-title';
  heading.textContent =
    mode === 'embedded'
      ? '00 // OPEN SOURCE PROGRAMS EXPLORER (ZERO AUTO-FETCH)'
      : '01 // OPEN SOURCE PROGRAMS EXPLORER';
  const headNote = document.createElement('p');
  headNote.className = 'hub-section-note';
  headNote.textContent =
    'Discover verified open-source mentorship programs and competitions by year and status. Open any card for timeline, eligibility, application steps, sources, and verified repositories.';
  sectionHead.append(heading, headNote);
  wrapper.appendChild(sectionHead);

  const discoveryFilterBar = document.createElement('div');
  discoveryFilterBar.className = 'hub-programs-filter-strip';
  discoveryFilterBar.setAttribute('aria-label', 'Filter programs by year and status');
  wrapper.appendChild(discoveryFilterBar);

  const selectorBar = document.createElement('div');
  selectorBar.className = 'hub-program-cards-grid';
  selectorBar.setAttribute('role', 'list');
  selectorBar.setAttribute('aria-label', 'Open source competitions and mentorship programs');
  wrapper.appendChild(selectorBar);

  const backBar = document.createElement('div');
  backBar.className = 'hub-programs-back-row';
  backBar.hidden = true;
  wrapper.appendChild(backBar);

  const overviewHost = document.createElement('div');
  wrapper.appendChild(overviewHost);

  const directoryHost = document.createElement('div');
  wrapper.appendChild(directoryHost);

  const curatedReposHost = document.createElement('div');
  curatedReposHost.id = 'programs-curated-repos';
  wrapper.appendChild(curatedReposHost);

  const liveSearchHost = document.createElement('div');
  liveSearchHost.className = 'hub-programs-live-wrap';
  const liveBannerHost = document.createElement('div');
  const liveResultsHost = document.createElement('div');
  liveResultsHost.id = 'programs-live-repos';
  liveSearchHost.append(liveBannerHost, liveResultsHost);
  wrapper.appendChild(liveSearchHost);

  const announce = (msg) => {
    if (shell && typeof shell.announce === 'function') {
      shell.announce(msg);
    }
  };

  const getFilteredPresets = (currentNow = nowFn()) =>
    filterProgramsByYearAndStatus(catalogPresets, {
      year: selectedYear,
      status: selectedStatus,
      nowMs: currentNow,
    });

  const getActiveProgram = (visiblePresets) => {
    if (!Array.isArray(visiblePresets) || visiblePresets.length === 0) return null;
    const match = visiblePresets.find((p) => p.id === selectedProgramId);
    if (match) return match;
    selectedProgramId = visiblePresets[0].id;
    selectedOrgId = '';
    visibleLimit = INITIAL_REPO_PAGE_SIZE;
    return visiblePresets[0];
  };

  const syncUrlIfNeeded = () => {
    if (mode !== 'full' || typeof onSyncHubUrl !== 'function') return;
    const nextUrl = buildProgramsUrl({
      programId: viewMode === 'detail' ? selectedProgramId : '',
      year: selectedYear,
      status: selectedStatus,
      orgId: viewMode === 'detail' ? selectedOrgId : '',
      language: viewMode === 'detail' ? selectedLanguage : '',
      verificationStatus: viewMode === 'detail' ? selectedVerification : 'all',
      beginnerOnly: viewMode === 'detail' ? beginnerOnly : false,
      query: viewMode === 'detail' ? localQuery : '',
    });
    onSyncHubUrl(nextUrl, { replace: true });
  };

  const resetLocalRepoFilters = () => {
    selectedOrgId = '';
    selectedLanguage = '';
    selectedVerification = 'all';
    beginnerOnly = false;
    localQuery = '';
    visibleLimit = INITIAL_REPO_PAGE_SIZE;
  };

  const renderIdleLiveSearch = (program) => {
    hasLiveResults = false;
    liveBannerHost.replaceChildren();
    if (!program) {
      liveResultsHost.replaceChildren();
      return;
    }
    renderHubEmptyState(liveResultsHost, {
      kind: 'idle',
      badgeLabel: '[LIVE_HUB_SEARCH // ZERO_AUTO_FETCH]',
      title: program.hubTopicFallback
        ? `COMMUNITY TOPIC SEARCH: topic:${program.hubTopicFallback}`
        : `OPTIONAL COMMUNITY GITHUB SEARCH (${program.shortName || program.name})`,
      description: program.hubTopicFallback
        ? 'No API requests ran. Click SEARCH_HACKTOBERFEST_TOPIC_REPOS above to query public GitHub repositories self-tagged with "hacktoberfest". Results are classified as COMMUNITY_DISCOVERY, never OFFICIALLY_PARTICIPATING.'
        : 'GitHub search results are never treated as proof of program participation. Unless matched against this specific season\'s official directory, live results are strictly labeled COMMUNITY_DISCOVERY.',
      signal: combinedSignal,
    });
  };

  const runLiveRepoSearch = async ({ bypassCache = false } = {}) => {
    const visible = getFilteredPresets();
    const program = getActiveProgram(visible);
    if (!program) return;

    cancelLiveSearch();
    const mySeq = liveSeq;
    const reqAbort = new AbortController();
    liveRequestAbort = reqAbort;

    const directory = getDirectoryForProgram(program.id);
    const activeOrg = (directory?.organizations || []).find((o) => o.id === selectedOrgId) || null;
    const validHubLanguage = HUB_ALLOWED_LANG_SET.has(selectedLanguage) ? selectedLanguage : '';

    const rawFilters = program.hubTopicFallback
      ? {
          topic: program.hubTopicFallback,
          language: validHubLanguage,
          beginnerFriendly: beginnerOnly,
          minStars: 50,
          activity: '365d',
          sort: beginnerOnly ? 'help-wanted-issues' : 'stars',
          perPage: 10,
          page: 1,
        }
      : {
          q: activeOrg ? activeOrg.githubOrg || activeOrg.name : program.hubSearchQuery || program.shortName || program.name,
          language: validHubLanguage,
          beginnerFriendly: beginnerOnly,
          activity: '365d',
          sort: beginnerOnly ? 'help-wanted-issues' : 'best-match',
          perPage: 10,
          page: 1,
        };

    const queryFilters = normalizeRepoFilters(rawFilters);
    const displayTag = String(program.shortName || program.name || 'PROGRAM').toUpperCase();

    if (!bypassCache || !hasLiveResults) {
      renderHubLoadingState(liveResultsHost, {
        message: `SEARCHING HUB REPOSITORIES FOR ${displayTag}...`,
        variant: 'cards',
        count: 3,
        onCancel: () => {
          cancelLiveSearch();
          renderIdleLiveSearch(program);
          announce('Cancelled program repository search.');
        },
        signal: combinedSignal,
      });
      liveBannerHost.replaceChildren();
    }
    shell?.setBusy?.(true);
    announce(`Searching community GitHub repositories related to ${program.name}...`);

    const result = await hubClient.fetchRepos(queryFilters, {
      lane: 'programs',
      bypassCache,
      signal: reqAbort.signal,
    });

    if (combinedSignal.aborted || reqAbort.signal.aborted || mySeq !== liveSeq) {
      if (mySeq === liveSeq) {
        shell?.setBusy?.(false);
      }
      return;
    }
    if (liveRequestAbort === reqAbort) {
      liveRequestAbort = null;
    }
    shell?.setBusy?.(false);

    if (result.aborted) return;

    const searchedAt = result.meta?.generatedAt || new Date(nowFn()).toISOString();
    const slots = {
      banner: liveBannerHost,
      content: liveResultsHost,
      pagination: document.createElement('div'),
    };

    const outcome = renderHubSearchOutcome({
      slots,
      announce,
      registerCleanup: shell?.registerCleanup || (() => () => {}),
      result,
      mapCardProps: (item) => {
        const base = buildRepoCardProps(item, {
          onInspectRepo,
          onFindRepoIssues: (fullName) => onNavigateHub?.(toShareableIssueUrl({ repo: fullName })),
        });
        if (!base) return null;

        const classified = classifyLiveSearchRepo(item, {
          program,
          directory,
          activeOrg,
          searchedAt,
        });
        if (!classified) return null;

        const secondaryBadge =
          classified.verificationStatus === VERIFICATION_STATUS.COMMUNITY_DISCOVERY
            ? program.hubTopicFallback
              ? { label: 'TOPIC_MATCH // SELF_TAGGED', tone: 'warning' }
              : { label: 'KEYWORD_SEARCH // UNVERIFIED_PARTICIPATION', tone: 'warning' }
            : null;

        const liveMetrics = [
          { label: 'STARS', value: item.stargazersCount, format: 'compact' },
          { label: 'PUSHED', value: item.pushedAt ? formatDate(item.pushedAt) : null, format: 'raw' },
        ];

        return buildProgramRepoCardProps(
          {
            ...classified,
            language: item.primaryLanguage || null,
            description: item.description || 'No repository description provided.',
            beginnerFriendlyHint: Boolean(item.signals?.hasBeginnerIssueFilterMatch),
          },
          {
            onInspectRepo,
            extraBadges: [secondaryBadge].filter(Boolean),
            extraMetrics: liveMetrics,
            findIssuesAction:
              item.hasIssues !== false
                ? {
                    label: 'FIND_ISSUES',
                    ariaLabel: `Find open issues in ${classified.fullName}`,
                    variant: 'secondary',
                    onClick: () => onNavigateHub?.(toShareableIssueUrl({ repo: classified.fullName })),
                  }
                : null,
          }
        );
      },
      mapPaginationMeta: () => ({ hasPrev: false, hasNext: false }),
      listLayout: 'grid',
      listAriaLabel: `Live Hub repositories for ${program.name}`,
      resultsHeadingText: program.hubTopicFallback
        ? 'LIVE TOPIC-TAGGED REPOSITORIES (COMMUNITY_DISCOVERY // SELF_TAGGED)'
        : 'LIVE GITHUB SEARCH RESULTS (STRICTLY CLASSIFIED BY OFFICIAL DIRECTORY)',
      hasRenderedResults: hasLiveResults,
      preserveExistingOnRefreshError: Boolean(bypassCache),
      wasRefreshed: Boolean(bypassCache),
      emptyOptions: {
        title: 'NO LIVE HUB REPOSITORIES MATCHED',
        description: `No public repositories matched ${program.shortName || program.name} search filters${validHubLanguage ? ` for ${validHubLanguage}` : ''}. Broaden language or beginner-friendly filters and retry.`,
        primaryAction: {
          label: 'RESET_FILTERS',
          variant: 'primary',
          onClick: () => {
            resetLocalRepoFilters();
            syncUrlIfNeeded();
            renderAll();
          },
        },
      },
      onRetry: () => runLiveRepoSearch({ bypassCache: false }),
      onRefresh: () => runLiveRepoSearch({ bypassCache: true }),
      onResetFilters: () => {
        resetLocalRepoFilters();
        syncUrlIfNeeded();
        renderAll();
      },
      onOpenAnalyzer: onNavigateCore,
      signal: combinedSignal,
    });
    hasLiveResults = outcome.renderedResults;
  };

  function renderDiscoveryFilterBar(currentNow) {
    discoveryFilterBar.replaceChildren();

    const yearGroup = document.createElement('div');
    yearGroup.className = 'hub-programs-filter-group';
    yearGroup.setAttribute('role', 'group');
    yearGroup.setAttribute('aria-label', 'Filter programs by year');

    const yearLabel = document.createElement('span');
    yearLabel.className = 'hub-programs-filter-label';
    yearLabel.textContent = 'SEASON_YEAR';
    yearGroup.appendChild(yearLabel);

    for (const yr of ['all', ...availableYears.map(String)]) {
      const active = selectedYear === yr;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = active ? 'preset-chip active' : 'preset-chip';
      btn.dataset.yearFilter = yr;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.textContent = yr === 'all' ? 'All Years' : yr;
      btn.addEventListener(
        'click',
        () => {
          if (selectedYear === yr) return;
          cancelLiveSearch();
          selectedYear = yr;
          viewMode = 'list';
          selectedProgramId = '';
          syncUrlIfNeeded();
          renderAll();
          announce(`Filtered programs to ${yr === 'all' ? 'all years' : `${yr} season`}.`);
        },
        { signal: combinedSignal }
      );
      yearGroup.appendChild(btn);
    }

    const statusGroup = document.createElement('div');
    statusGroup.className = 'hub-programs-filter-group';
    statusGroup.setAttribute('role', 'group');
    statusGroup.setAttribute('aria-label', 'Filter programs by status');

    const statusLabel = document.createElement('span');
    statusLabel.className = 'hub-programs-filter-label';
    statusLabel.textContent = 'STATUS';
    statusGroup.appendChild(statusLabel);

    const yearScopedPresets = filterProgramsByYearAndStatus(catalogPresets, {
      year: selectedYear,
      status: 'all',
      nowMs: currentNow,
    });
    const statusCounts = new Map();
    for (const p of yearScopedPresets) {
      const st = computeProgramStatus(p, currentNow).state;
      statusCounts.set(st, (statusCounts.get(st) || 0) + 1);
    }

    for (const stKey of PROGRAM_STATUS_FILTERS) {
      const active = selectedStatus === stKey;
      const count = stKey === 'all' ? yearScopedPresets.length : statusCounts.get(stKey) || 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = active ? 'preset-chip active' : 'preset-chip';
      btn.dataset.statusFilter = stKey;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.textContent = `${STATUS_FILTER_LABELS[stKey] || stKey} (${count})`;
      btn.addEventListener(
        'click',
        () => {
          if (selectedStatus === stKey) return;
          cancelLiveSearch();
          selectedStatus = stKey;
          viewMode = 'list';
          selectedProgramId = '';
          syncUrlIfNeeded();
          renderAll();
          announce(`Filtered programs by status: ${STATUS_FILTER_LABELS[stKey] || stKey}.`);
        },
        { signal: combinedSignal }
      );
      statusGroup.appendChild(btn);
    }

    discoveryFilterBar.append(yearGroup, statusGroup);
  }

  function renderSelectorBar(visiblePresets, currentNow) {
    selectorBar.replaceChildren();
    for (const preset of visiblePresets) {
      const status = computeProgramStatus(preset, currentNow);
      const compStatus = status.competitionStatus || 'UNCONFIRMED';
      const cardTone =
        compStatus === 'OPEN'
          ? 'nominal'
          : compStatus === 'UPCOMING' || compStatus === 'ANNOUNCED'
            ? 'info'
            : 'warning';

      const card = document.createElement('article');
      card.className = 'hub-program-card';
      card.setAttribute('role', 'listitem');
      card.dataset.programCard = preset.id;
      card.dataset.competitionStatus = compStatus;

      const cardTop = document.createElement('div');
      cardTop.className = 'hub-program-card-top';

      const title = document.createElement('h3');
      title.className = 'hub-program-card-title';
      title.textContent = preset.name;

      const statusBadge = createHubBadge({
        label: compStatus,
        tone: cardTone,
      });
      cardTop.append(title, statusBadge);

      const cohort = document.createElement('p');
      cohort.className = 'hub-program-card-meta';
      cohort.textContent = `${preset.edition?.label || preset.year || 'Edition TBD'}${preset.isHistorical ? ' · Historical Archive' : ''}`;

      const desc = document.createElement('p');
      desc.className = 'hub-program-card-desc';
      desc.textContent =
        preset.shortDescription ||
        preset.summary ||
        'Program overview currently unavailable.';

      const detailUrl = buildProgramsUrl({ programId: preset.id }, '/hub/programs');
      const viewBtn = document.createElement('a');
      viewBtn.href = detailUrl;
      viewBtn.className = 'btn btn-secondary btn-sm hub-program-tab';
      viewBtn.dataset.programId = preset.id;
      if (preset.programKey) viewBtn.dataset.programKey = preset.programKey;
      if (preset.year) viewBtn.dataset.programYear = String(preset.year);
      viewBtn.setAttribute('aria-label', `View details for ${preset.name}`);
      viewBtn.textContent = 'VIEW DETAILS →';
      viewBtn.addEventListener(
        'click',
        (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          if (mode === 'embedded' && typeof onNavigateHub === 'function') {
            onNavigateHub(detailUrl);
            return;
          }
          cancelLiveSearch();
          selectedProgramId = preset.id;
          selectedOrgId = '';
          visibleLimit = INITIAL_REPO_PAGE_SIZE;
          viewMode = 'detail';
          syncUrlIfNeeded();
          renderAll();
          announce(`Opened details for ${preset.name}.`);
        },
        { signal: combinedSignal }
      );

      card.append(cardTop, cohort, desc, viewBtn);
      selectorBar.appendChild(card);
    }
  }

  function renderBackBar(program) {
    backBar.replaceChildren();
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.id = 'btn-programs-back';
    backBtn.className = 'btn btn-secondary btn-sm';
    backBtn.textContent = '← ALL PROGRAMS';
    backBtn.addEventListener(
      'click',
      () => {
        cancelLiveSearch();
        viewMode = 'list';
        selectedProgramId = '';
        resetLocalRepoFilters();
        syncUrlIfNeeded();
        renderAll();
        announce('Returned to all open source programs.');
      },
      { signal: combinedSignal }
    );
    const crumb = document.createElement('span');
    crumb.className = 'hub-program-organizer';
    crumb.textContent = program ? `Viewing: ${program.name}` : '';
    backBar.append(backBtn, crumb);
  }

  function renderOverviewCard(program, status, directory, dirFreshness) {
    overviewHost.replaceChildren();

    const card = document.createElement('article');
    card.className = 'hub-program-overview-card';
    card.dataset.programOverview = program.id;
    card.dataset.programState = status.state;
    if (program.programKey) card.dataset.programKey = program.programKey;

    const topRow = document.createElement('div');
    topRow.className = 'hub-program-top-row';

    const titleWrap = document.createElement('div');
    const title = document.createElement('h3');
    title.className = 'hub-program-title';
    title.textContent = program.name || 'Program Name Unavailable';
    const organizer = document.createElement('p');
    organizer.className = 'hub-program-organizer';
    const editionText = program.edition?.label || 'Unavailable';
    const yearText = program.year ? ` · Season: ${program.year}` : '';
    organizer.textContent = `Organizer: ${program.organizer || 'Unavailable'} · Edition: ${editionText}${yearText}`;
    titleWrap.append(title, organizer);

    const verifiedDate = program.lastVerified || program.lastUpdated || null;
    const isHistorical = Boolean(program.isHistorical || status.state === 'completed');
    const badgeGroup = document.createElement('div');
    badgeGroup.className = 'hub-card-actions';
    badgeGroup.appendChild(
      createHubBadge({
        label: status.competitionStatus || status.state.toUpperCase(),
        tone:
          status.competitionStatus === 'OPEN'
            ? 'nominal'
            : status.competitionStatus === 'UPCOMING' || status.competitionStatus === 'ANNOUNCED'
              ? 'info'
              : 'warning',
      })
    );
    badgeGroup.appendChild(createHubBadge({ label: status.label, tone: status.tone }));
    badgeGroup.appendChild(
      createHubBadge({
        label: isHistorical
          ? `HISTORICAL_RECORD // ${program.year || 'PAST'}`
          : status.state === 'unannounced'
            ? 'UNANNOUNCED_DATES'
            : status.state === 'unavailable'
              ? 'TIMELINE_UNAVAILABLE'
              : 'CURRENT_OR_UPCOMING',
        tone: isHistorical || !status.isConfirmed ? 'warning' : 'nominal',
      })
    );
    badgeGroup.appendChild(
      createHubBadge({
        label: verifiedDate ? `LAST_VERIFIED: ${verifiedDate}` : 'LAST_VERIFIED: UNAVAILABLE',
        tone: status.isOutdated || !verifiedDate ? 'warning' : 'default',
      })
    );

    topRow.append(titleWrap, badgeGroup);
    card.appendChild(topRow);

    const summary = document.createElement('p');
    summary.className = 'hub-program-summary';
    summary.textContent = program.summary || 'Program description is currently unavailable.';
    card.appendChild(summary);

    const statusReason = document.createElement('p');
    statusReason.className = 'hub-program-status-reason';
    statusReason.textContent = `Current status: ${status.reason}`;
    card.appendChild(statusReason);

    if (status.isUnannounced || program.unannouncedNotice) {
      const unannouncedBox = document.createElement('div');
      unannouncedBox.className = 'hub-program-unannounced-box';
      unannouncedBox.setAttribute('role', 'note');
      unannouncedBox.textContent =
        program.unannouncedNotice || status.reason || 'Dates and application details have not yet been officially announced.';
      card.appendChild(unannouncedBox);
    }

    if (program.distinctProgramWarning) {
      const notice = document.createElement('div');
      notice.className = 'hub-program-notice';
      notice.setAttribute('role', 'note');
      notice.textContent = program.distinctProgramWarning;
      card.appendChild(notice);
    }

    const metaGrid = document.createElement('div');
    metaGrid.className = 'hub-program-meta-grid';

    const eligCol = document.createElement('div');
    eligCol.className = 'hub-program-meta-col';
    const eligTitle = document.createElement('h4');
    eligTitle.className = 'hub-program-col-title';
    eligTitle.textContent = 'ELIGIBILITY INFORMATION';
    eligCol.appendChild(eligTitle);
    if (Array.isArray(program.eligibility) && program.eligibility.length > 0) {
      const eligList = document.createElement('ul');
      eligList.className = 'hub-program-list';
      for (const rule of program.eligibility) {
        const li = document.createElement('li');
        li.textContent = rule;
        eligList.appendChild(li);
      }
      eligCol.appendChild(eligList);
    } else {
      const eligNote = document.createElement('p');
      eligNote.className = 'hub-program-unavailable-note';
      eligNote.textContent =
        program.eligibilityUnavailableNote ||
        'Verified eligibility criteria have not yet been officially published.';
      eligCol.appendChild(eligNote);
    }

    const datesCol = document.createElement('div');
    datesCol.className = 'hub-program-meta-col';
    const datesTitle = document.createElement('h4');
    datesTitle.className = 'hub-program-col-title';
    datesTitle.textContent = 'OFFICIAL TIMELINE & MILESTONES';
    datesCol.appendChild(datesTitle);
    if (Array.isArray(program.milestones) && program.milestones.length > 0) {
      const datesList = document.createElement('dl');
      datesList.className = 'hub-program-milestones';
      for (const item of program.milestones) {
        const row = document.createElement('div');
        row.className = 'hub-milestone-row';
        const dt = document.createElement('dt');
        dt.textContent = item.phase;
        const dd = document.createElement('dd');
        dd.textContent = item.window;
        row.append(dt, dd);
        datesList.appendChild(row);
      }
      datesCol.appendChild(datesList);
    } else {
      const timelineNote = document.createElement('p');
      timelineNote.className = 'hub-program-unavailable-note';
      timelineNote.textContent =
        program.timelineUnavailableNote ||
        program.unannouncedNotice ||
        'Official timeline dates have not yet been published.';
      datesCol.appendChild(timelineNote);
    }

    metaGrid.append(eligCol, datesCol);
    card.appendChild(metaGrid);

    const processCol = document.createElement('div');
    processCol.className = 'hub-program-meta-col hub-program-process-block';
    const processTitle = document.createElement('h4');
    processTitle.className = 'hub-program-col-title';
    processTitle.textContent = 'APPLICATION PROCESS';
    processCol.appendChild(processTitle);
    if (Array.isArray(program.applicationProcess) && program.applicationProcess.length > 0) {
      const procList = document.createElement('ol');
      procList.className = 'hub-program-list hub-program-process-list';
      for (const step of program.applicationProcess) {
        const li = document.createElement('li');
        li.textContent = step;
        procList.appendChild(li);
      }
      processCol.appendChild(procList);
    } else {
      const procNote = document.createElement('p');
      procNote.className = 'hub-program-unavailable-note';
      procNote.textContent =
        program.applicationUnavailableNote ||
        'Verified application instructions are available on the official program portal.';
      processCol.appendChild(procNote);
    }
    card.appendChild(processCol);

    const sourcesWrap = document.createElement('div');
    sourcesWrap.className = 'hub-programs-sources';
    sourcesWrap.setAttribute('aria-label', 'Official source references');

    const sourcesMeta = document.createElement('div');
    sourcesMeta.className = 'hub-programs-sources-meta';
    sourcesMeta.textContent = `Source References · Last Verified: ${verifiedDate || 'Unavailable'} · ${status.isConfirmed ? 'Confirmed Official Schedule' : 'Unannounced / Pending Confirmation'}`;
    sourcesWrap.appendChild(sourcesMeta);

    const validSources = (Array.isArray(program.sourceUrls) ? program.sourceUrls : [])
      .map((u) => sanitizeExternalUrl(u, ''))
      .filter(Boolean);

    if (validSources.length > 0) {
      const srcList = document.createElement('div');
      srcList.className = 'hub-programs-sources-links';
      for (const srcUrl of validSources) {
        const a = createSafeExternalLink(srcUrl, srcUrl.replace(/^https?:\/\//, ''), 'hub-source-ref-link');
        if (a) srcList.appendChild(a);
      }
      sourcesWrap.appendChild(srcList);
    } else {
      const noSrc = document.createElement('p');
      noSrc.className = 'hub-program-unavailable-note';
      noSrc.textContent = 'Official source references are unavailable.';
      sourcesWrap.appendChild(noSrc);
    }
    card.appendChild(sourcesWrap);

    const actions = document.createElement('div');
    actions.className = 'hub-card-actions';

    const dynamicOrgUrl =
      program.organizationsDirectoryUrl ||
      (dirFreshness?.officialListPublishedBySchedule && directory?.officialDirectoryUrl
        ? directory.officialDirectoryUrl
        : null);

    for (const [href, label, variant] of [
      [program.officialUrl, 'OFFICIAL_WEBSITE', 'btn btn-primary btn-sm'],
      [program.applicationUrl, 'APPLICATION_PORTAL', 'btn btn-secondary btn-sm'],
      [program.programDocsUrl, 'OFFICIAL_DOCS', 'btn btn-secondary btn-sm'],
      [program.timelineUrl, 'OFFICIAL_TIMELINE', 'btn btn-secondary btn-sm'],
      [program.eligibilityUrl, 'ELIGIBILITY_RULES', 'btn btn-secondary btn-sm'],
      [dynamicOrgUrl, 'OFFICIAL_ORG_DIRECTORY', 'btn btn-secondary btn-sm'],
    ]) {
      const a = createSafeExternalLink(href, label, variant);
      if (a) actions.appendChild(a);
    }
    if (directory?.directoryAvailable) {
      const exploreAllUrl = buildExploreAllRepositoriesUrl(program);
      const exploreAllLink = document.createElement('a');
      exploreAllLink.id = 'btn-explore-all-repositories';
      exploreAllLink.href = exploreAllUrl;
      exploreAllLink.className = 'btn btn-primary btn-sm';
      exploreAllLink.dataset.hubLink = exploreAllUrl;
      exploreAllLink.textContent = 'EXPLORE ALL REPOSITORIES';
      actions.appendChild(exploreAllLink);
    }

    if (mode === 'embedded') {
      const fullModeUrl = buildProgramsUrl({
        programId: selectedProgramId,
        year: selectedYear,
        status: selectedStatus,
        orgId: selectedOrgId,
        language: selectedLanguage,
        verificationStatus: selectedVerification,
        beginnerOnly,
        query: localQuery,
      });
      const fullModeLink = document.createElement('a');
      fullModeLink.href = fullModeUrl;
      fullModeLink.className = 'btn btn-secondary btn-sm';
      fullModeLink.dataset.hubLink = fullModeUrl;
      fullModeLink.textContent = 'FULL_PROGRAMS_MODE →';
      actions.appendChild(fullModeLink);
    }
    card.appendChild(actions);

    if (!sanitizeExternalUrl(program.applicationUrl, '')) {
      const appNote = document.createElement('p');
      appNote.className = 'hub-program-unavailable-note';
      appNote.textContent =
        program.applicationUnavailableNote ||
        'Application link is unavailable until the organizer opens registration.';
      card.appendChild(appNote);
    }

    overviewHost.appendChild(card);
  }

  function renderDirectoryAndFilters(program, directory, dirFreshness, filtered) {
    directoryHost.replaceChildren();

    const dirWrap = document.createElement('div');
    dirWrap.className = 'hub-programs-directory-card';

    const dirHead = document.createElement('div');
    dirHead.className = 'hub-program-top-row';

    const dirTitle = document.createElement('h3');
    dirTitle.className = 'hub-program-col-title';
    dirTitle.textContent = `PARTICIPATING ORGANIZATIONS (${directory?.cohort || 'UNAVAILABLE'})`;

    const dirBadges = document.createElement('div');
    dirBadges.className = 'hub-card-actions';
    if (directory?.totalKnownOrgs) {
      dirBadges.appendChild(
        createHubBadge({
          label: `VERIFIED ROSTER: ${directory.totalKnownOrgs} OFFICIAL ENTRIES`,
          tone: 'info',
        })
      );
    }
    const rosterBadgeLabel = dirFreshness.available
      ? dirFreshness.isOutdated
        ? `ARCHIVE_ROSTER // VERIFIED ${dirFreshness.lastUpdated}`
        : `ORG_ROSTER // VERIFIED ${dirFreshness.lastUpdated}`
      : dirFreshness.officialListPublishedBySchedule
        ? 'OFFICIAL_ROSTER_PUBLISHED // CHECK_SOURCE'
        : program.edition?.announced === false
          ? '2027_ROSTER_UNANNOUNCED'
          : program.organizationsPublishedDate
            ? dirFreshness.freshnessState === 'not-yet-published'
              ? `UPCOMING // ORGS_PUBLISH_${program.organizationsPublishedDate.slice(0, 10)}`
              : `ORGS_PUBLISH_${program.organizationsPublishedDate.slice(0, 10)}`
            : 'NO_CENTRAL_ORG_DIRECTORY';

    const rosterBadgeTone =
      dirFreshness.available && !dirFreshness.isOutdated
        ? 'nominal'
        : dirFreshness.freshnessState === 'not-yet-published'
          ? 'info'
          : 'warning';

    dirBadges.appendChild(
      createHubBadge({
        label: rosterBadgeLabel,
        tone: rosterBadgeTone,
      })
    );
    if (dirFreshness.freshnessLabel) {
      dirBadges.appendChild(
        createHubBadge({
          label: dirFreshness.freshnessLabel,
          tone: dirFreshness.freshnessTone || 'default',
        })
      );
    }
    dirHead.append(dirTitle, dirBadges);
    dirWrap.appendChild(dirHead);

    const timestampsEl = document.createElement('p');
    timestampsEl.className = 'hub-program-status-reason';
    const fetchLabel = dirFreshness.lastSourceFetch ? formatDate(dirFreshness.lastSourceFetch) : 'Unavailable';
    const refreshLabel = dirFreshness.lastSnapshotRefresh
      ? formatDate(dirFreshness.lastSnapshotRefresh)
      : dirFreshness.freshnessState === 'not-yet-published'
        ? 'Not yet published'
        : 'Unavailable';
    const verifiedLabel = dirFreshness.lastVerified || dirFreshness.lastUpdated || 'Unavailable';
    const modeLabel = dirFreshness.ingestionMode === 'manual' ? 'Manual Snapshot' : dirFreshness.ingestionMode === 'automated' ? 'Automated Official API' : 'No Central Roster';
    timestampsEl.textContent = `Freshness: ${dirFreshness.freshnessLabel} · Mode: ${modeLabel} · Last Source Fetch: ${fetchLabel} · Last Snapshot Refresh: ${refreshLabel} · Last Verified: ${verifiedLabel}`;
    dirWrap.appendChild(timestampsEl);

    const noteEl = document.createElement('p');
    noteEl.className = 'hub-program-status-reason';
    noteEl.textContent = dirFreshness.note;
    dirWrap.appendChild(noteEl);

    if (!dirFreshness.available && (directory?.archiveProgramId || program.archiveOrganizationsUrl || (dirFreshness.officialListPublishedBySchedule && directory?.officialDirectoryUrl))) {
      const dirExtraActions = document.createElement('div');
      dirExtraActions.className = 'hub-card-actions';

      if (directory?.archiveProgramId && catalogPresets.some((p) => p.id === directory.archiveProgramId)) {
        const archiveBtn = document.createElement('button');
        archiveBtn.type = 'button';
        archiveBtn.className = 'btn btn-secondary btn-sm';
        archiveBtn.dataset.switchProgramId = directory.archiveProgramId;
        archiveBtn.textContent =
          directory.archiveProgramId === 'gssoc-2026'
            ? 'EXPLORE_2026_GSSOC_ARCHIVE'
            : directory.archiveProgramId === 'cncf-lfx-2026'
              ? 'EXPLORE_2026_CNCF_ARCHIVE'
              : directory.archiveProgramId === 'foss-hack-2026'
                ? 'EXPLORE_2026_FOSS_HACK_ARCHIVE'
                : 'EXPLORE_2026_ORG_ARCHIVE';
        archiveBtn.addEventListener(
          'click',
          () => {
            cancelLiveSearch();
            selectedYear = 'all';
            selectedStatus = 'all';
            selectedProgramId = directory.archiveProgramId;
            resetLocalRepoFilters();
            syncUrlIfNeeded();
            renderAll();
            announce(`Switched to ${directory.archiveProgramId} historical archive.`);
          },
          { signal: combinedSignal }
        );
        dirExtraActions.appendChild(archiveBtn);
      }

      if (dirFreshness.officialListPublishedBySchedule && directory?.officialDirectoryUrl) {
        const liveOrgLink = createSafeExternalLink(directory.officialDirectoryUrl, 'OPEN_OFFICIAL_2027_ORGS');
        if (liveOrgLink) dirExtraActions.appendChild(liveOrgLink);
      }
      if (program.archiveOrganizationsUrl) {
        const archiveExtLink = createSafeExternalLink(program.archiveOrganizationsUrl, 'OFFICIAL_PAST_ARCHIVE');
        if (archiveExtLink) dirExtraActions.appendChild(archiveExtLink);
      }

      if (dirExtraActions.childNodes.length > 0) {
        dirWrap.appendChild(dirExtraActions);
      }
    }

    const orgs = directory?.organizations || [];
    if (orgs.length > 0) {
      const orgBar = document.createElement('div');
      orgBar.className = 'hub-programs-org-bar';
      orgBar.setAttribute('role', 'group');
      orgBar.setAttribute('aria-label', 'Filter by participating organization');

      const allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = !selectedOrgId ? 'preset-chip active' : 'preset-chip';
      allBtn.textContent = `All (${orgs.length})`;
      allBtn.addEventListener(
        'click',
        () => {
          selectedOrgId = '';
          visibleLimit = INITIAL_REPO_PAGE_SIZE;
          syncUrlIfNeeded();
          renderDirectoryAndRepos();
        },
        { signal: combinedSignal }
      );
      orgBar.appendChild(allBtn);

      const chipOrgs = getFeaturedDirectoryOrgs(orgs, selectedOrgId);
      for (const org of chipOrgs) {
        const isActive = selectedOrgId === org.id;
        const orgBtn = document.createElement('button');
        orgBtn.type = 'button';
        orgBtn.className = isActive ? 'preset-chip active' : 'preset-chip';
        orgBtn.dataset.orgId = org.id;
        const langPreview = (org.languages || []).slice(0, 2).join('/');
        orgBtn.textContent = langPreview ? `${org.name} (${langPreview})` : org.name;
        orgBtn.addEventListener(
          'click',
          () => {
            selectedOrgId = isActive ? '' : org.id;
            visibleLimit = INITIAL_REPO_PAGE_SIZE;
            syncUrlIfNeeded();
            renderDirectoryAndRepos();
          },
          { signal: combinedSignal }
        );
        orgBar.appendChild(orgBtn);
      }

      if (orgs.length > 12) {
        const orgSelect = document.createElement('select');
        orgSelect.id = 'programs-filter-org';
        orgSelect.className = 'hub-select hub-programs-org-select';
        orgSelect.setAttribute('aria-label', 'Select any organization from full roster');

        const anyOrgOpt = document.createElement('option');
        anyOrgOpt.value = '';
        anyOrgOpt.textContent = `Browse all ${orgs.length} entries...`;
        orgSelect.appendChild(anyOrgOpt);

        const sortedOrgs = [...orgs].sort((a, b) => a.name.localeCompare(b.name));
        for (const org of sortedOrgs) {
          const opt = document.createElement('option');
          opt.value = org.id;
          opt.textContent = org.name;
          orgSelect.appendChild(opt);
        }
        orgSelect.value = selectedOrgId;
        orgSelect.addEventListener(
          'change',
          () => {
            selectedOrgId = orgSelect.value;
            visibleLimit = INITIAL_REPO_PAGE_SIZE;
            syncUrlIfNeeded();
            renderDirectoryAndRepos();
          },
          { signal: combinedSignal }
        );
        orgBar.appendChild(orgSelect);
      }

      dirWrap.appendChild(orgBar);

      const activeOrg = orgs.find((o) => o.id === selectedOrgId);
      if (activeOrg) {
        const orgDetail = document.createElement('div');
        orgDetail.className = 'hub-program-org-detail';
        const desc = document.createElement('span');
        desc.textContent = `${activeOrg.name} (${activeOrg.cohort} cohort): ${activeOrg.summary}${activeOrg.externalHostNote ? ` Note: ${activeOrg.externalHostNote}` : ''}`;
        const linksWrap = document.createElement('div');
        linksWrap.className = 'hub-card-actions';
        const siteLink = createSafeExternalLink(activeOrg.officialUrl, 'ORG_SITE');
        const srcLink = createSafeExternalLink(activeOrg.sourceUrl, 'COHORT_SOURCE');
        const ideasLink = activeOrg.ideasUrl ? createSafeExternalLink(activeOrg.ideasUrl, 'IDEAS_LIST') : null;
        if (siteLink) linksWrap.appendChild(siteLink);
        if (srcLink) linksWrap.appendChild(srcLink);
        if (ideasLink) linksWrap.appendChild(ideasLink);
        orgDetail.append(desc, linksWrap);
        dirWrap.appendChild(orgDetail);
      }
    }

    const controlsRow = document.createElement('div');
    controlsRow.className = 'hub-programs-filters';

    const queryWrap = document.createElement('label');
    queryWrap.className = 'hub-program-filter-field';
    queryWrap.textContent = 'Local Filter ';
    const queryInput = document.createElement('input');
    queryInput.type = 'search';
    queryInput.id = 'programs-filter-query';
    queryInput.className = 'hub-select';
    queryInput.placeholder = 'Filter repo or org (0 API calls)';
    queryInput.value = localQuery;
    queryInput.setAttribute('aria-label', 'Filter program repositories locally');
    queryInput.addEventListener(
      'input',
      () => {
        localQuery = queryInput.value;
        visibleLimit = INITIAL_REPO_PAGE_SIZE;
        syncUrlIfNeeded();
        renderCuratedReposOnly(program, directory, dirFreshness);
      },
      { signal: combinedSignal }
    );
    queryWrap.appendChild(queryInput);

    const langWrap = document.createElement('label');
    langWrap.className = 'hub-program-filter-field';
    langWrap.textContent = 'Language ';
    const langSelect = document.createElement('select');
    langSelect.id = 'programs-filter-language';
    langSelect.className = 'hub-select';
    langSelect.setAttribute('aria-label', 'Filter program repositories by language');
    const anyOpt = document.createElement('option');
    anyOpt.value = '';
    anyOpt.textContent = 'Any Language';
    langSelect.appendChild(anyOpt);
    for (const lang of ALL_PROGRAM_LANGUAGES) {
      const opt = document.createElement('option');
      opt.value = lang;
      opt.textContent = lang;
      langSelect.appendChild(opt);
    }
    langSelect.value = selectedLanguage;
    langSelect.addEventListener(
      'change',
      () => {
        selectedLanguage = langSelect.value;
        visibleLimit = INITIAL_REPO_PAGE_SIZE;
        syncUrlIfNeeded();
        renderDirectoryAndRepos();
      },
      { signal: combinedSignal }
    );
    langWrap.appendChild(langSelect);

    const verWrap = document.createElement('label');
    verWrap.className = 'hub-program-filter-field';
    verWrap.textContent = 'Verification ';
    const verSelect = document.createElement('select');
    verSelect.id = 'programs-filter-verification';
    verSelect.className = 'hub-select';
    verSelect.setAttribute('aria-label', 'Filter repositories by verification status');
    const allVerOpt = document.createElement('option');
    allVerOpt.value = 'all';
    allVerOpt.textContent = 'All Verification Tiers';
    verSelect.appendChild(allVerOpt);
    for (const statusKey of VERIFICATION_STATUS_ORDER) {
      const opt = document.createElement('option');
      opt.value = statusKey;
      opt.textContent = statusKey;
      verSelect.appendChild(opt);
    }
    verSelect.value = selectedVerification;
    verSelect.addEventListener(
      'change',
      () => {
        selectedVerification = verSelect.value;
        visibleLimit = INITIAL_REPO_PAGE_SIZE;
        syncUrlIfNeeded();
        renderDirectoryAndRepos();
      },
      { signal: combinedSignal }
    );
    verWrap.appendChild(verSelect);

    const begLabel = document.createElement('label');
    begLabel.className = 'hub-checkbox-label';
    const begCheckbox = document.createElement('input');
    begCheckbox.type = 'checkbox';
    begCheckbox.id = 'programs-filter-beginner';
    begCheckbox.checked = beginnerOnly;
    begCheckbox.addEventListener(
      'change',
      () => {
        beginnerOnly = begCheckbox.checked;
        visibleLimit = INITIAL_REPO_PAGE_SIZE;
        syncUrlIfNeeded();
        renderDirectoryAndRepos();
      },
      { signal: combinedSignal }
    );
    const begText = document.createElement('span');
    begText.textContent = 'Beginner-friendly repositories / starter issues';
    begLabel.append(begCheckbox, begText);

    const filterBtns = document.createElement('div');
    filterBtns.className = 'hub-card-actions';

    const liveSearchBtn = document.createElement('button');
    liveSearchBtn.type = 'button';
    liveSearchBtn.id = 'btn-programs-live-search';
    liveSearchBtn.className = 'btn btn-primary btn-sm';
    liveSearchBtn.textContent = program.hubTopicFallback
      ? 'SEARCH_HACKTOBERFEST_TOPIC_REPOS'
      : 'SEARCH_LIVE_HUB_REPOS';
    liveSearchBtn.addEventListener(
      'click',
      () => {
        runLiveRepoSearch({ bypassCache: false });
      },
      { signal: combinedSignal }
    );

    const issuesFilters = {
      category: beginnerOnly ? 'good-first-issue' : 'all',
      ...(HUB_ALLOWED_LANG_SET.has(selectedLanguage) ? { language: selectedLanguage } : {}),
    };
    const issuesHubUrl = toShareableIssueUrl(issuesFilters);
    const browseIssuesLink = document.createElement('a');
    browseIssuesLink.href = issuesHubUrl;
    browseIssuesLink.className = 'btn btn-secondary btn-sm';
    browseIssuesLink.dataset.hubLink = issuesHubUrl;
    browseIssuesLink.textContent = 'FIND_STARTER_ISSUES →';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.id = 'btn-programs-reset';
    resetBtn.className = 'btn btn-secondary btn-sm';
    resetBtn.textContent = 'RESET_FILTERS';
    resetBtn.addEventListener(
      'click',
      () => {
        cancelLiveSearch();
        resetLocalRepoFilters();
        syncUrlIfNeeded();
        renderAll();
      },
      { signal: combinedSignal }
    );

    filterBtns.append(liveSearchBtn, browseIssuesLink, resetBtn);
    controlsRow.append(queryWrap, langWrap, verWrap, begLabel, filterBtns);
    dirWrap.appendChild(controlsRow);
    directoryHost.appendChild(dirWrap);

    renderCuratedReposOnly(program, directory, dirFreshness, filtered);
  }

  function renderCuratedReposOnly(program, directory, dirFreshness, precomputedFiltered = null) {
    const filtered =
      precomputedFiltered ||
      filterProgramDirectory(directory, {
        orgId: selectedOrgId,
        language: selectedLanguage,
        verificationStatus: selectedVerification,
        beginnerOnly,
        query: localQuery,
      });

    curatedReposHost.replaceChildren();
    const curatedHead = document.createElement('div');
    curatedHead.className = 'hub-section-head';
    const curatedTitle = document.createElement('h3');
    curatedTitle.className = 'hub-program-col-title';
    curatedTitle.textContent = `PROGRAM REPOSITORY DIRECTORY (${filtered.matchingRepos.length})`;

    const statusStrip = document.createElement('div');
    statusStrip.className = 'hub-card-actions';
    for (const stKey of VERIFICATION_STATUS_ORDER) {
      const count = filtered.countsByStatus?.[stKey] || 0;
      if (count > 0 || dirFreshness.available) {
        statusStrip.appendChild(
          createHubBadge({
            label: `${stKey}: ${count}`,
            tone: VERIFICATION_STATUS_META[stKey].tone,
          })
        );
      }
    }
    curatedHead.append(curatedTitle, statusStrip);
    curatedReposHost.appendChild(curatedHead);

    if (filtered.matchingRepos.length === 0) {
      if (
        directory?.directoryAvailable &&
        directory?.snapshotLoaded === false &&
        !areProgramSnapshotsLoaded() &&
        !snapshotLoadError
      ) {
        renderHubLoadingState(curatedReposHost, {
          message: 'LOADING OFFICIAL PROGRAM SNAPSHOT DIRECTORY...',
          variant: 'cards',
          count: 3,
          signal: combinedSignal,
        });
        return;
      }

      if (snapshotLoadError && !areProgramSnapshotsLoaded()) {
        renderHubEmptyState(curatedReposHost, {
          badge: '[SNAPSHOT_LOAD_FAILED]',
          title: 'Could not load official program snapshot data',
          message: 'Retry to fetch the lazy program directory chunk without making GitHub API calls.',
          action: {
            label: 'RETRY_SNAPSHOT_LOAD',
            onClick: () => {
              snapshotLoadError = false;
              renderDirectoryAndRepos();
            },
          },
        });
        return;
      }

      const isExternalPlatformHost =
        !dirFreshness.available &&
        !program.organizationsPublishedDate &&
        program.edition?.announced !== false &&
        /\b(gitlab|invent\.kde\.org|salsa\.debian\.org)\b/i.test(directory?.completenessNote || '');

      const emptyBadge = dirFreshness.available
        ? '[NO_MATCHING_DIRECTORY_REPOS]'
        : program.edition?.announced === false
          ? '[2027_DATES_UNANNOUNCED]'
          : program.organizationsPublishedDate
            ? '[2027_ORG_LIST_PENDING]'
            : isExternalPlatformHost
              ? '[EXTERNAL_HOST // NON_GITHUB]'
              : '[NO_CENTRAL_DIRECTORY]';

      const emptyTitle = dirFreshness.available
        ? 'NO BUNDLED DIRECTORY REPOSITORIES MATCH YOUR FILTERS'
        : program.edition?.announced === false
          ? '2027 PARTICIPATING PROJECTS NOT YET ANNOUNCED'
          : program.organizationsPublishedDate
            ? '2027 MENTORING ORGANIZATIONS NOT YET PUBLISHED'
            : isExternalPlatformHost
              ? 'HOSTED OUTSIDE GITHUB — NO GITHUB ROSTER'
              : program.hubTopicFallback
                ? 'NO CENTRAL ORGANIZATION REPOSITORY ROSTER'
                : 'NO VERIFIED REPOSITORY LISTING AVAILABLE';

      const emptyDescription = dirFreshness.available
        ? program.id === 'outreachy'
          ? 'Try clearing the language, organization, verification tier, or search filter, or inspect external hosts (e.g. Debian on salsa.debian.org).'
          : 'Try clearing the language, organization, verification tier, or search filter, or open the full repository explorer.'
        : program.edition?.announced === false
          ? `${program.unannouncedNotice || '2027 dates and application details have not yet been officially announced.'} Verified repository listings are not yet available. Optional live GitHub search below returns unverified COMMUNITY_DISCOVERY results only.`
          : program.organizationsPublishedDate
            ? `Accepted mentoring organizations for ${program.shortName || program.name} are scheduled to be published on ${program.organizationsPublishedDate.slice(0, 10)}. Use EXPLORE_2026_ORG_ARCHIVE to inspect historical 2026 repositories separately.`
            : program.hubTopicFallback
              ? `${directory?.completenessNote || 'This program has no closed central GitHub org roster.'} Click SEARCH_${program.hubTopicFallback.toUpperCase()}_TOPIC_REPOS above to browse unverified COMMUNITY_DISCOVERY repositories.`
              : `${directory?.completenessNote || 'Verified GitHub repository listings are not currently available for this program.'} Optional live GitHub search below returns unverified COMMUNITY_DISCOVERY results only and never confirms official participation.`;

      const hasLocalFilter = Boolean(
        selectedOrgId || selectedLanguage || selectedVerification !== 'all' || beginnerOnly || localQuery
      );

      const emptyPrimaryAction = hasLocalFilter
        ? {
            label: 'RESET_FILTERS',
            variant: 'primary',
            onClick: () => {
              resetLocalRepoFilters();
              syncUrlIfNeeded();
              renderAll();
            },
          }
        : isExternalPlatformHost && directory?.officialDirectoryUrl
          ? {
              label: 'VIEW_OFFICIAL_IDEAS →',
              href: directory.officialDirectoryUrl,
              variant: 'primary',
            }
          : dirFreshness.available
            ? {
                label: 'EXPLORE_ALL_REPOSITORIES →',
                href: buildExploreAllRepositoriesUrl(program),
                variant: 'primary',
              }
            : undefined;

      const emptySecondaryAction =
        hasLocalFilter && dirFreshness.available
          ? {
              label: 'EXPLORE_ALL_REPOSITORIES →',
              href: buildExploreAllRepositoriesUrl(program),
              variant: 'secondary',
            }
          : undefined;

      renderHubEmptyState(curatedReposHost, {
        kind: 'empty',
        badgeLabel: emptyBadge,
        title: emptyTitle,
        description: emptyDescription,
        primaryAction: emptyPrimaryAction,
        secondaryAction: emptySecondaryAction,
        signal: combinedSignal,
      });
      return;
    }

    const visibleRepos = filtered.matchingRepos.slice(0, visibleLimit);
    const cards = visibleRepos.map((repo) =>
      createHubCard(buildProgramRepoCardProps(repo, { onInspectRepo }), { signal: combinedSignal })
    );

    curatedReposHost.appendChild(
      createHubList({
        layout: 'grid',
        ariaLabel: 'Program repository directory',
        items: cards,
      })
    );

    if (filtered.matchingRepos.length > visibleRepos.length) {
      const moreWrap = document.createElement('div');
      moreWrap.className = 'hub-programs-more-row';
      const remaining = filtered.matchingRepos.length - visibleRepos.length;
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.id = 'btn-programs-show-more';
      moreBtn.className = 'btn btn-secondary btn-sm';
      moreBtn.textContent = `SHOW_MORE_REPOS (${visibleRepos.length} / ${filtered.matchingRepos.length}, +${Math.min(INITIAL_REPO_PAGE_SIZE, remaining)})`;
      moreBtn.addEventListener(
        'click',
        () => {
          visibleLimit += INITIAL_REPO_PAGE_SIZE;
          renderCuratedReposOnly(program, directory, dirFreshness, filtered);
        },
        { signal: combinedSignal }
      );
      moreWrap.appendChild(moreBtn);
      curatedReposHost.appendChild(moreWrap);
    }
  }

  function renderDirectoryAndRepos() {
    const currentNow = nowFn();
    const visiblePresets = getFilteredPresets(currentNow);
    const program = getActiveProgram(visiblePresets);
    if (!program) {
      directoryHost.replaceChildren();
      curatedReposHost.replaceChildren();
      renderIdleLiveSearch(null);
      return;
    }
    const status = computeProgramStatus(program, currentNow);
    const directory = getDirectoryForProgram(program.id);
    ensureSnapshotsLoadedIfNeeded(directory);
    const dirFreshness = evaluateDirectoryFreshness(directory, status, currentNow);
    const filtered = filterProgramDirectory(directory, {
      orgId: selectedOrgId,
      language: selectedLanguage,
      verificationStatus: selectedVerification,
      beginnerOnly,
      query: localQuery,
    });
    renderDirectoryAndFilters(program, directory, dirFreshness, filtered);
    if (!liveRequestAbort && !hasLiveResults && liveResultsHost.childNodes.length === 0) {
      renderIdleLiveSearch(program);
    }
  }

  function renderAll() {
    const currentNow = nowFn();
    renderDiscoveryFilterBar(currentNow);
    const visiblePresets = getFilteredPresets(currentNow);

    if (viewMode === 'list') {
      selectorBar.hidden = false;
      backBar.hidden = true;
      backBar.replaceChildren();
      overviewHost.replaceChildren();
      directoryHost.replaceChildren();
      curatedReposHost.replaceChildren();
      renderIdleLiveSearch(null);

      if (visiblePresets.length === 0) {
        selectorBar.replaceChildren();
        renderHubEmptyState(overviewHost, {
          kind: 'empty',
          badgeLabel: '[0_MATCHING_PROGRAMS]',
          title: 'NO PROGRAMS MATCH SELECTED YEAR AND STATUS',
          description:
            'No open-source programs matched the current season year and status filter combination.',
          primaryAction: {
            label: 'RESET_PROGRAM_FILTERS',
            variant: 'primary',
            onClick: () => {
              selectedYear = 'all';
              selectedStatus = 'all';
              syncUrlIfNeeded();
              renderAll();
            },
          },
          signal: combinedSignal,
        });
        return;
      }

      renderSelectorBar(visiblePresets, currentNow);
      return;
    }

    // Detail mode
    const program = getActiveProgram(visiblePresets);
    selectorBar.hidden = true;
    selectorBar.replaceChildren();
    backBar.hidden = false;
    renderBackBar(program);

    if (!program) {
      renderHubEmptyState(overviewHost, {
        kind: 'empty',
        badgeLabel: '[0_MATCHING_PROGRAMS]',
        title: 'NO PROGRAMS MATCH SELECTED YEAR AND STATUS',
        description:
          'No open-source programs matched the current season year and status filter combination.',
        primaryAction: {
          label: 'RESET_PROGRAM_FILTERS',
          variant: 'primary',
          onClick: () => {
            selectedYear = 'all';
            selectedStatus = 'all';
            syncUrlIfNeeded();
            renderAll();
          },
        },
        signal: combinedSignal,
      });
      directoryHost.replaceChildren();
      curatedReposHost.replaceChildren();
      renderIdleLiveSearch(null);
      return;
    }

    const status = computeProgramStatus(program, currentNow);
    const directory = getDirectoryForProgram(program.id);
    ensureSnapshotsLoadedIfNeeded(directory);
    const dirFreshness = evaluateDirectoryFreshness(directory, status, currentNow);
    renderOverviewCard(program, status, directory, dirFreshness);
    renderDirectoryAndRepos();
    renderIdleLiveSearch(program);
  }

  renderAll();
  host.appendChild(wrapper);

  return () => {
    cancelLiveSearch();
    localAbort.abort();
  };
}

/**
 * Dedicated `/hub/programs` route mount inside shared Hub shell.
 */
export function mountHubProgramsView(
  shell,
  {
    hubClient = defaultHubClient,
    presets = PROGRAM_PRESETS,
    search = '',
    onSyncHubUrl,
    onNavigateHub,
    onNavigateCore,
    onInspectRepo,
    nowFn,
  } = {}
) {
  const viewAbort = new AbortController();

  if (shell.slots.headerActions) {
    shell.slots.headerActions.replaceChildren(buildCoreReturnLink());
  }
  shell.slots.toolbar.replaceChildren();
  shell.slots.banner.replaceChildren();
  shell.slots.pagination.replaceChildren();

  const stopPrograms = mountHubProgramsSection(shell.slots.content, {
    shell,
    hubClient,
    presets,
    search,
    mode: 'full',
    nowFn,
    onSyncHubUrl,
    onNavigateHub,
    onNavigateCore,
    onInspectRepo,
    signal: viewAbort.signal,
  });

  shell.registerCleanup(() => {
    stopPrograms();
    viewAbort.abort();
  });

  return () => {
    stopPrograms();
    viewAbort.abort();
  };
}
