/**
 * Phase C: Open Source Programs Explorer (`/hub/programs` and embedded in `/hub` above Discover).
 * Strict separation of static catalog metadata (`programs-catalog.js`) and changing organization
 * directories (`programs-directories.js`). Zero GitHub/Hub API calls on initial render, year/status
 * filtering, program switch, or local filter selection.
 */

import { sanitizeExternalUrl } from '../core/formatters.js';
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
  PROGRAM_PRESETS,
  getAvailableProgramYears,
  getProgramPreset,
} from './programs-catalog.js';
import {
  PROGRAM_STATUS_FILTERS,
  computeProgramStatus,
  evaluateDirectoryFreshness,
  filterProgramDirectory,
  filterProgramsByYearAndStatus,
  getDirectoryForProgram,
} from './programs-directories.js';

const EXTRA_DIRECTORY_LANGUAGES = ['C'];
const ALL_PROGRAM_LANGUAGES = Array.from(new Set([...ALLOWED_LANGUAGES, ...EXTRA_DIRECTORY_LANGUAGES]));
const HUB_ALLOWED_LANG_SET = new Set(ALLOWED_LANGUAGES);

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
  const validYears = new Set(availableYears.map((y) => String(y)));

  return {
    programId: params.get('program') || '',
    year: validYears.has(yearParam) ? yearParam : 'all',
    status: PROGRAM_STATUS_FILTERS.includes(statusParam) ? statusParam : 'all',
    orgId: params.get('org') || '',
    language: params.get('language') || '',
    beginnerOnly: params.get('beginnerFriendly') === 'true',
  };
}

function buildProgramsUrl(
  { programId, year, status, orgId, language, beginnerOnly },
  pathname = '/hub/programs'
) {
  const params = new URLSearchParams();
  if (year && year !== 'all') params.set('year', year);
  if (status && status !== 'all') params.set('status', status);
  if (programId) params.set('program', programId);
  if (orgId) params.set('org', orgId);
  if (language) params.set('language', language);
  if (beginnerOnly) params.set('beginnerFriendly', 'true');
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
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
  const initialProgram = resolveProgramFromList(catalogPresets, parsed.programId);
  let selectedProgramId = initialProgram?.id || '';
  let selectedOrgId = parsed.orgId;
  let selectedLanguage = ALL_PROGRAM_LANGUAGES.includes(parsed.language) ? parsed.language : '';
  let beginnerOnly = Boolean(parsed.beginnerOnly);
  let hasLiveResults = false;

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
    'Browse 2027 & 2026 open-source programs by year and lifecycle status with verified official sources, eligibility, timelines, and zero automatic GitHub API calls.';
  sectionHead.append(heading, headNote);
  wrapper.appendChild(sectionHead);

  // 1. Year + Status Discovery Filter Strip
  const discoveryFilterBar = document.createElement('div');
  discoveryFilterBar.className = 'hub-programs-filter-strip';
  discoveryFilterBar.setAttribute('aria-label', 'Filter programs by year and status');
  wrapper.appendChild(discoveryFilterBar);

  // 2. Dedicated Program Selector Bar
  const selectorBar = document.createElement('div');
  selectorBar.className = 'hub-programs-tabs';
  selectorBar.setAttribute('role', 'group');
  selectorBar.setAttribute('aria-label', 'Select open source program');
  wrapper.appendChild(selectorBar);

  // 3. Program Overview Host
  const overviewHost = document.createElement('div');
  wrapper.appendChild(overviewHost);

  // 4. Organization Directory + Filter Controls Host
  const directoryHost = document.createElement('div');
  wrapper.appendChild(directoryHost);

  // 5. Repository Discovery Split: Curated Directory Repos & Optional Live Search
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
    return visiblePresets[0];
  };

  const syncUrlIfNeeded = () => {
    if (mode !== 'full' || typeof onSyncHubUrl !== 'function') return;
    const nextUrl = buildProgramsUrl({
      programId: selectedProgramId,
      year: selectedYear,
      status: selectedStatus,
      orgId: selectedOrgId,
      language: selectedLanguage,
      beginnerOnly,
    });
    onSyncHubUrl(nextUrl, { replace: true });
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
        : `OPTIONAL LIVE GITHUB REPOSITORY SEARCH (${program.shortName || program.name})`,
      description: program.hubTopicFallback
        ? 'No API requests ran. Click SEARCH_HACKTOBERFEST_TOPIC_REPOS above to query public GitHub repositories self-tagged with the "hacktoberfest" topic via /api/hub/repos. Maintainer-applied tags do not prove official Hacktoberfest event eligibility.'
        : 'No GitHub API calls are made to view program info or verified org repositories. Click SEARCH_LIVE_HUB_REPOS above only if you want broader keyword-based GitHub repository discovery via /api/hub/repos.',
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
    announce(`Searching repositories related to ${program.name}...`);

    const result = await hubClient.fetchRepos(queryFilters, {
      lane: 'programs',
      bypassCache,
      signal: reqAbort.signal,
    });

    if (combinedSignal.aborted || reqAbort.signal.aborted || mySeq !== liveSeq) {
      return;
    }
    if (liveRequestAbort === reqAbort) {
      liveRequestAbort = null;
    }
    shell?.setBusy?.(false);

    if (result.aborted) return;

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
        const ownerMatchesOrg = Boolean(
          activeOrg?.githubOrg &&
            String(item.owner || '').toLowerCase() === activeOrg.githubOrg.toLowerCase()
        );
        const provenanceBadge = ownerMatchesOrg
          ? {
              label: `ORG_OWNER_MATCH (${activeOrg.cohort} ORG)`,
              tone: 'info',
            }
          : program.hubTopicFallback
          ? {
              label: 'TOPIC_MATCH // SELF_TAGGED',
              tone: 'warning',
            }
          : {
              label: 'KEYWORD_SEARCH // UNVERIFIED_PARTICIPATION',
              tone: 'warning',
            };
        return {
          ...base,
          badges: [provenanceBadge, ...(base.badges || [])],
          provenance: {
            kind: ownerMatchesOrg ? 'directory-owner-match' : 'unverified-hub-search',
            label: ownerMatchesOrg
              ? `Repository owned by ${activeOrg.name} (${activeOrg.cohort} participating org). Confirm specific project ideas on the official program page.`
              : program.hubTopicFallback
              ? 'Matched GitHub "hacktoberfest" topic tag only; participation and reward acceptance are maintainer-controlled, not centrally verified.'
              : 'Live GitHub Search result matching keyword filters; does NOT confirm official program acceptance.',
          },
        };
      },
      mapPaginationMeta: () => ({ hasPrev: false, hasNext: false }),
      listLayout: 'grid',
      listAriaLabel: `Live Hub repositories for ${program.name}`,
      resultsHeadingText: program.hubTopicFallback
        ? 'LIVE TOPIC-TAGGED REPOSITORIES (SELF-TAGGED // UNVERIFIED)'
        : 'LIVE HUB SEARCH RESULTS (KEYWORD MATCH // UNVERIFIED ELIGIBILITY)',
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
            selectedOrgId = '';
            selectedLanguage = '';
            beginnerOnly = false;
            syncUrlIfNeeded();
            renderAll();
          },
        },
      },
      onRetry: () => runLiveRepoSearch({ bypassCache: false }),
      onRefresh: () => runLiveRepoSearch({ bypassCache: true }),
      onResetFilters: () => {
        selectedOrgId = '';
        selectedLanguage = '';
        beginnerOnly = false;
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
      const isSelected = preset.id === selectedProgramId;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = isSelected ? 'switch-tab active hub-program-tab' : 'switch-tab hub-program-tab';
      btn.dataset.programId = preset.id;
      if (preset.programKey) btn.dataset.programKey = preset.programKey;
      if (preset.year) btn.dataset.programYear = String(preset.year);
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');

      const nameSpan = document.createElement('span');
      nameSpan.textContent = preset.name;
      btn.append(
        nameSpan,
        createHubBadge({
          label: status.state.toUpperCase(),
          tone: status.tone,
        })
      );

      btn.addEventListener(
        'click',
        () => {
          if (selectedProgramId === preset.id) return;
          cancelLiveSearch();
          selectedProgramId = preset.id;
          selectedOrgId = '';
          syncUrlIfNeeded();
          renderAll();
          announce(`Selected ${preset.name}.`);
        },
        { signal: combinedSignal }
      );
      selectorBar.appendChild(btn);
    }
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
    const badgeGroup = document.createElement('div');
    badgeGroup.className = 'hub-card-actions';
    badgeGroup.appendChild(createHubBadge({ label: status.label, tone: status.tone }));
    badgeGroup.appendChild(
      createHubBadge({
        label: status.state === 'unannounced'
          ? 'UNANNOUNCED_DATES'
          : status.state === 'unavailable'
            ? 'TIMELINE_UNAVAILABLE'
            : 'CONFIRMED_OFFICIAL_TIMELINE',
        tone: status.isConfirmed ? 'nominal' : 'warning',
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

    // Left: Eligibility Information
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

    // Right: Official Timeline & Milestones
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

    // Official Sources & Verification Strip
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

    // Official Website & Application Resource Links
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
    if (mode === 'embedded') {
      const fullModeUrl = buildProgramsUrl({
        programId: selectedProgramId,
        year: selectedYear,
        status: selectedStatus,
        orgId: selectedOrgId,
        language: selectedLanguage,
        beginnerOnly,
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
          label: `SHOWING ${directory.organizations.length} OF ${directory.totalKnownOrgs} OFFICIAL ORGS`,
          tone: 'info',
        })
      );
    }
    const rosterBadgeLabel = dirFreshness.available
      ? dirFreshness.isOutdated
        ? `ARCHIVE_ROSTER // UPDATED ${dirFreshness.lastUpdated}`
        : `ORG_ROSTER // UPDATED ${dirFreshness.lastUpdated}`
      : dirFreshness.officialListPublishedBySchedule
        ? 'OFFICIAL_ROSTER_PUBLISHED // CHECK_SOURCE'
        : program.edition?.announced === false
          ? '2027_ROSTER_UNANNOUNCED'
          : program.organizationsPublishedDate
            ? `ORGS_PUBLISH_${program.organizationsPublishedDate.slice(0, 10)}`
            : 'NO_CENTRAL_ORG_DIRECTORY';

    dirBadges.appendChild(
      createHubBadge({
        label: rosterBadgeLabel,
        tone: dirFreshness.available && !dirFreshness.isOutdated ? 'nominal' : 'warning',
      })
    );
    dirHead.append(dirTitle, dirBadges);
    dirWrap.appendChild(dirHead);

    const noteEl = document.createElement('p');
    noteEl.className = 'hub-program-status-reason';
    noteEl.textContent = dirFreshness.note;
    dirWrap.appendChild(noteEl);

    // Quick archive/official directory actions when 2027 org list is pending or available externally
    if (!dirFreshness.available && (directory?.archiveProgramId || program.archiveOrganizationsUrl || (dirFreshness.officialListPublishedBySchedule && directory?.officialDirectoryUrl))) {
      const dirExtraActions = document.createElement('div');
      dirExtraActions.className = 'hub-card-actions';

      if (directory?.archiveProgramId && catalogPresets.some((p) => p.id === directory.archiveProgramId)) {
        const archiveBtn = document.createElement('button');
        archiveBtn.type = 'button';
        archiveBtn.className = 'btn btn-secondary btn-sm';
        archiveBtn.dataset.switchProgramId = directory.archiveProgramId;
        archiveBtn.textContent = 'EXPLORE_2026_ORG_ARCHIVE';
        archiveBtn.addEventListener(
          'click',
          () => {
            cancelLiveSearch();
            selectedYear = 'all';
            selectedStatus = 'all';
            selectedProgramId = directory.archiveProgramId;
            selectedOrgId = '';
            syncUrlIfNeeded();
            renderAll();
            announce('Switched to 2026 past-cohort organization archive.');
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

    // Organization pills
    const orgs = directory?.organizations || [];
    if (orgs.length > 0) {
      const orgBar = document.createElement('div');
      orgBar.className = 'hub-programs-org-bar';
      orgBar.setAttribute('role', 'group');
      orgBar.setAttribute('aria-label', 'Filter by participating organization');

      const allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = !selectedOrgId ? 'preset-chip active' : 'preset-chip';
      allBtn.textContent = `All Verified (${orgs.length})`;
      allBtn.addEventListener(
        'click',
        () => {
          selectedOrgId = '';
          syncUrlIfNeeded();
          renderDirectoryAndRepos();
        },
        { signal: combinedSignal }
      );
      orgBar.appendChild(allBtn);

      for (const org of orgs) {
        const isActive = selectedOrgId === org.id;
        const orgBtn = document.createElement('button');
        orgBtn.type = 'button';
        orgBtn.className = isActive ? 'preset-chip active' : 'preset-chip';
        orgBtn.dataset.orgId = org.id;
        orgBtn.textContent = `${org.name} (${(org.languages || []).slice(0, 2).join('/')})`;
        orgBtn.addEventListener(
          'click',
          () => {
            selectedOrgId = isActive ? '' : org.id;
            syncUrlIfNeeded();
            renderDirectoryAndRepos();
          },
          { signal: combinedSignal }
        );
        orgBar.appendChild(orgBtn);
      }
      dirWrap.appendChild(orgBar);

      // Selected organization detail strip if filtered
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
        if (siteLink) linksWrap.appendChild(siteLink);
        if (srcLink) linksWrap.appendChild(srcLink);
        orgDetail.append(desc, linksWrap);
        dirWrap.appendChild(orgDetail);
      }
    }

    // Repository discovery controls (Language, Beginner-friendly, Live Search, Issues Link, Reset)
    const controlsRow = document.createElement('div');
    controlsRow.className = 'hub-programs-filters';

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
        syncUrlIfNeeded();
        renderDirectoryAndRepos();
      },
      { signal: combinedSignal }
    );
    langWrap.appendChild(langSelect);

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
        selectedOrgId = '';
        selectedLanguage = '';
        beginnerOnly = false;
        syncUrlIfNeeded();
        renderAll();
      },
      { signal: combinedSignal }
    );

    filterBtns.append(liveSearchBtn, browseIssuesLink, resetBtn);
    controlsRow.append(langWrap, begLabel, filterBtns);
    dirWrap.appendChild(controlsRow);
    directoryHost.appendChild(dirWrap);

    // Render verified curated repositories cleanly (0 API calls)
    curatedReposHost.replaceChildren();
    const curatedHead = document.createElement('div');
    curatedHead.className = 'hub-section-head';
    const curatedTitle = document.createElement('h3');
    curatedTitle.className = 'hub-program-col-title';
    curatedTitle.textContent = `VERIFIED ORGANIZATION REPOSITORIES (${filtered.matchingRepos.length})`;
    curatedHead.appendChild(curatedTitle);
    curatedReposHost.appendChild(curatedHead);

    if (filtered.matchingRepos.length === 0) {
      const emptyBadge = dirFreshness.available
        ? '[NO_MATCHING_DIRECTORY_REPOS]'
        : program.edition?.announced === false
          ? '[2027_DATES_UNANNOUNCED]'
          : program.organizationsPublishedDate
            ? '[2027_ORG_LIST_PENDING]'
            : '[NO_CENTRAL_DIRECTORY]';

      const emptyTitle = dirFreshness.available
        ? 'NO BUNDLED DIRECTORY REPOSITORIES MATCH YOUR FILTERS'
        : program.edition?.announced === false
          ? '2027 PARTICIPATING PROJECTS NOT YET ANNOUNCED'
          : program.organizationsPublishedDate
            ? '2027 MENTORING ORGANIZATIONS NOT YET PUBLISHED'
            : 'NO CENTRAL ORGANIZATION REPOSITORY ROSTER';

      const emptyDescription = dirFreshness.available
        ? 'Try clearing the language/organization filter, inspecting external hosts (e.g. Debian on salsa.debian.org), or clicking SEARCH_LIVE_HUB_REPOS above.'
        : program.edition?.announced === false
          ? `${program.unannouncedNotice || '2027 dates and application details have not yet been officially announced.'} Use SEARCH_LIVE_HUB_REPOS above only if you want unverified keyword search across public GitHub repositories.`
          : program.organizationsPublishedDate
            ? `Accepted mentoring organizations for ${program.shortName || program.name} are scheduled to be published on ${program.organizationsPublishedDate.slice(0, 10)}. Use EXPLORE_2026_ORG_ARCHIVE to inspect past-cohort repositories or click SEARCH_LIVE_HUB_REPOS above.`
            : 'This program has no closed central GitHub org roster. Click SEARCH_HACKTOBERFEST_TOPIC_REPOS / SEARCH_LIVE_HUB_REPOS above to query public GitHub repositories.';

      renderHubEmptyState(curatedReposHost, {
        kind: 'empty',
        badgeLabel: emptyBadge,
        title: emptyTitle,
        description: emptyDescription,
        primaryAction: selectedOrgId || selectedLanguage || beginnerOnly
          ? {
              label: 'RESET_FILTERS',
              variant: 'primary',
              onClick: () => {
                selectedOrgId = '';
                selectedLanguage = '';
                beginnerOnly = false;
                syncUrlIfNeeded();
                renderAll();
              },
            }
          : undefined,
        signal: combinedSignal,
      });
    } else {
      const cards = filtered.matchingRepos.map((repo) =>
        createHubCard(
          {
            eyebrow: `${repo.orgName} · ${repo.cohort}`,
            badges: [
              { label: `CONFIRMED_ORG (${repo.cohort})`, tone: 'nominal' },
              repo.language ? { label: repo.language, tone: 'info' } : null,
              repo.beginnerFriendlyHint ? { label: 'STARTER_FRIENDLY_ONBOARDING', tone: 'info' } : null,
            ].filter(Boolean),
            title: repo.fullName,
            titleHref: `https://github.com/${repo.fullName}`,
            external: true,
            description: repo.description,
            provenance: {
              kind: 'verified-cohort-org',
              label: repo.evidenceNote,
            },
            actions: [
              typeof onInspectRepo === 'function'
                ? {
                    label: 'INSPECT_IN_ANALYZER',
                    ariaLabel: `Inspect ${repo.fullName} in Core Analyzer`,
                    variant: 'primary',
                    onClick: () => onInspectRepo(repo.fullName),
                  }
                : null,
              {
                label: 'FIND_ISSUES',
                ariaLabel: `Find beginner issues for ${repo.fullName} in Hub`,
                href: toShareableIssueUrl({ repo: repo.fullName }),
                external: false,
                variant: 'secondary',
              },
              {
                label: 'GITHUB_REPO ↗',
                ariaLabel: `Open ${repo.fullName} on GitHub`,
                href: `https://github.com/${repo.fullName}`,
                external: true,
                variant: 'secondary',
              },
              {
                label: 'OFFICIAL_ORG_SOURCE ↗',
                ariaLabel: `View official ${repo.cohort} directory source`,
                href: repo.orgSourceUrl,
                external: true,
                variant: 'secondary',
              },
            ].filter(Boolean),
            accentTone: 'nominal',
          },
          { signal: combinedSignal }
        )
      );

      curatedReposHost.appendChild(
        createHubList({
          layout: 'grid',
          ariaLabel: 'Verified organization repositories',
          items: cards,
        })
      );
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
    const dirFreshness = evaluateDirectoryFreshness(directory, status, currentNow);
    const filtered = filterProgramDirectory(directory, {
      orgId: selectedOrgId,
      language: selectedLanguage,
      beginnerOnly,
    });
    renderDirectoryAndFilters(program, directory, dirFreshness, filtered);
    if (!liveRequestAbort && !hasLiveResults) {
      renderIdleLiveSearch(program);
    }
  }

  function renderAll() {
    const currentNow = nowFn();
    renderDiscoveryFilterBar(currentNow);
    const visiblePresets = getFilteredPresets(currentNow);
    const program = getActiveProgram(visiblePresets);
    renderSelectorBar(visiblePresets, currentNow);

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
