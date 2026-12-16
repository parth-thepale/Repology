/**
 * Batch 2A Dedicated Program Repository Explorer (`/hub/programs/repositories`).
 * Central repository directory across GSoC, GSSoC, Outreachy, and optional
 * community discovery with combined filtering, search, sorting, complete pagination,
 * lazy snapshot loading, and Core Analyzer click-through (`/?repo=...`).
 */

import { formatDate } from '../core/formatters.js';
import { defaultHubClient } from './hub-api.js';
import { createHubBadge, createHubCard, createHubList } from './hub-cards.js';
import { ALLOWED_LANGUAGES } from './hub-constants.js';
import { renderHubEmptyState, renderHubLoadingState } from './hub-states.js';
import { normalizeRepoFilters } from './hub-url.js';
import {
  VERIFICATION_STATUS,
  VERIFICATION_STATUS_META,
  VERIFICATION_STATUS_ORDER,
  classifyLiveSearchRepo,
} from './program-verification.js';
import { PROGRAM_PRESETS, getAvailableProgramYears, getProgramPreset } from './programs-catalog.js';
import {
  PROGRAM_DIRECTORIES,
  PROGRAM_REPO_SORT_OPTIONS,
  areProgramSnapshotsLoaded,
  computeProgramStatus,
  ensureProgramDirectoriesLoaded,
  evaluateDirectoryFreshness,
  filterAndSortProgramRepositories,
  getAllProgramRepositories,
  getDirectoryForProgram,
  getProgramFreshnessMeta,
} from './programs-directories.js';

const ALLOWED_PER_PAGE = Object.freeze([20, 40, 80]);
const DEFAULT_PER_PAGE = 20;
const DEFAULT_SORT = 'stars-desc';
const HUB_ALLOWED_LANG_SET = new Set(ALLOWED_LANGUAGES);

const SOURCE_KEY_TO_QUERY = Object.freeze({
  gsoc: 'gsoc',
  gssoc: 'gssoc',
  outreachy: 'outreachy',
  hacktoberfest: 'hacktoberfest',
  'cncf-lfx': 'cncf lfx',
  'foss-hack': 'foss hack',
  'mlh-fellowship': 'mlh fellowship',
  'season-of-kde': 'kde',
});

function parsePositiveInt(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (!/^\d+$/.test(String(raw).trim())) return fallback;
  const n = Number.parseInt(String(raw).trim(), 10);
  return n >= 1 ? n : fallback;
}

function normalizeState(raw = {}, availableYears = []) {
  const rawProg = typeof raw.program === 'string' ? raw.program.trim().toLowerCase() : 'all';
  const program = rawProg && rawProg !== 'all' ? rawProg : 'all';

  const rawYear = raw.year === null || raw.year === undefined ? '' : String(raw.year).trim();
  const validYears = new Set(availableYears.map(String));
  const year = validYears.has(rawYear) ? rawYear : 'all';

  const rawVer = typeof raw.verification === 'string' ? raw.verification.trim().toUpperCase() : '';
  const verification = VERIFICATION_STATUS_ORDER.includes(rawVer) ? rawVer : 'all';

  const language = typeof raw.language === 'string' ? raw.language.trim() : '';
  const organization = typeof raw.organization === 'string' ? raw.organization.trim() : '';
  const query = typeof raw.q === 'string' ? raw.q.trim() : '';

  const rawSort = typeof raw.sort === 'string' ? raw.sort.trim() : '';
  const sort = PROGRAM_REPO_SORT_OPTIONS.some((o) => o.value === rawSort) ? rawSort : DEFAULT_SORT;

  const parsedPerPage = parsePositiveInt(raw.perPage, DEFAULT_PER_PAGE);
  const perPage = ALLOWED_PER_PAGE.includes(parsedPerPage) ? parsedPerPage : DEFAULT_PER_PAGE;
  const page = parsePositiveInt(raw.page, 1);

  return {
    program,
    year,
    verification,
    language,
    organization,
    q: query,
    sort,
    perPage,
    page,
  };
}

function parseProgramRepoSearchParams(search = '', availableYears = []) {
  const clean = typeof search === 'string' && search.startsWith('?') ? search.slice(1) : String(search || '');
  const params = new URLSearchParams(clean);
  return normalizeState(
    {
      program: params.get('program') || 'all',
      year: params.get('year') || 'all',
      verification: params.get('verification') || 'all',
      language: params.get('language') || '',
      organization: params.get('org') || params.get('organization') || '',
      q: params.get('q') || '',
      sort: params.get('sort') || DEFAULT_SORT,
      perPage: params.get('perPage'),
      page: params.get('page'),
    },
    availableYears
  );
}

function buildProgramReposUrl(state) {
  const params = new URLSearchParams();
  if (state.program && state.program !== 'all') params.set('program', state.program);
  if (state.year && state.year !== 'all') params.set('year', state.year);
  if (state.verification && state.verification !== 'all') params.set('verification', state.verification);
  if (state.language) params.set('language', state.language);
  if (state.organization) params.set('org', state.organization);
  if (state.q) params.set('q', state.q);
  if (state.sort && state.sort !== DEFAULT_SORT) params.set('sort', state.sort);
  if (state.perPage && state.perPage !== DEFAULT_PER_PAGE) params.set('perPage', String(state.perPage));
  if (state.page && state.page > 1) params.set('page', String(state.page));
  const qs = params.toString();
  return qs ? `/hub/programs/repositories?${qs}` : '/hub/programs/repositories';
}

function buildCoreReturnLink() {
  const link = document.createElement('a');
  link.href = '/';
  link.className = 'btn btn-secondary btn-sm';
  link.dataset.coreHomeLink = 'true';
  link.textContent = '← Analyzer';
  return link;
}

function buildCoreRepoHref(repositoryUrl) {
  return `/?repo=${encodeURIComponent(repositoryUrl)}`;
}

function createProgramRepositoryCard(repo, { onInspectRepo, signal }) {
  const statusMeta =
    VERIFICATION_STATUS_META[repo.verificationStatus] ||
    VERIFICATION_STATUS_META[VERIFICATION_STATUS.COMMUNITY_DISCOVERY];

  const coreHref = buildCoreRepoHref(repo.repositoryUrl);
  const handleAnalyzeClick =
    typeof onInspectRepo === 'function' ? () => onInspectRepo(repo.repositoryUrl) : null;

  return createHubCard(
    {
      eyebrow: `${repo.programName} ${repo.programYear}`,
      badges: [
        { label: statusMeta.displayLabel || statusMeta.label, tone: statusMeta.tone },
        { label: repo.sourceIndicator || 'Public Repository', tone: 'default' },
      ],
      title: repo.fullName,
      titleHref: coreHref,
      titleCoreRepoUrl: repo.repositoryUrl,
      onTitleClick: handleAnalyzeClick,
      external: false,
      subtitle: `Organization: ${repo.organizationName}`,
      description: repo.description || 'No repository description provided.',
      metrics: [
        { label: 'Language', value: repo.language || null, format: 'raw' },
        { label: 'Stars', value: repo.stars, format: 'compact' },
        { label: 'Program', value: `${repo.programName} ${repo.programYear}`, format: 'raw' },
      ],
      actions: [
        {
          label: 'Analyze Repo',
          ariaLabel: `Analyze ${repo.fullName} in Core Analyzer`,
          href: coreHref,
          coreRepoUrl: repo.repositoryUrl,
          external: false,
          variant: 'primary',
          onClick: handleAnalyzeClick,
        },
      ],
      accentTone: statusMeta.tone,
    },
    { signal }
  );
}

/**
 * Mounts the dedicated `/hub/programs/repositories` directory inside the shared Hub shell.
 */
export function mountHubProgramReposView(
  shell,
  {
    hubClient = defaultHubClient,
    presets = PROGRAM_PRESETS,
    directories = PROGRAM_DIRECTORIES,
    search = '',
    nowFn = () => Date.now(),
    onSyncHubUrl,
    onNavigateHub,
    onNavigateCore,
    onInspectRepo,
    skipLazyLoad = false,
  } = {}
) {
  const viewAbort = new AbortController();
  const catalogPresets = Array.isArray(presets) ? presets : PROGRAM_PRESETS;
  const availableYears = getAvailableProgramYears(catalogPresets);
  let state = parseProgramRepoSearchParams(search, availableYears);
  let communityRepos = [];
  let communityAbort = null;
  let communitySeq = 0;
  let communityStatusNote = '';
  let cachedAllRepos = null;
  let cachedFacetSignature = '';
  let cachedFilterSignature = '';
  let cachedOutcome = null;

  let syncUrlTimer = null;

  const cancelCommunitySearch = () => {
    communitySeq += 1;
    if (communityAbort) {
      communityAbort.abort();
      communityAbort = null;
    }
    if (communitySearchBtn) {
      communitySearchBtn.disabled = false;
      communitySearchBtn.textContent = 'Search community repos';
    }
    shell.setBusy(false);
  };

  function resolveCatalogPresetForFilter(programKey, yearVal) {
    if (!programKey || programKey === 'all') return null;
    const matches = catalogPresets.filter((p) => p.programKey === programKey);
    if (matches.length === 0) return null;
    if (yearVal && yearVal !== 'all') {
      const exact = matches.find((p) => String(p.year) === String(yearVal));
      if (exact) return exact;
    }
    return [...matches].sort((a, b) => Number(b.year || 0) - Number(a.year || 0))[0];
  }

  shell.registerCleanup(() => {
    if (syncUrlTimer !== null) {
      clearTimeout(syncUrlTimer);
      syncUrlTimer = null;
    }
    cancelCommunitySearch();
    viewAbort.abort();
  });

  if (shell.slots.headerActions) {
    const programsBackLink = document.createElement('a');
    programsBackLink.href = '/hub/programs';
    programsBackLink.className = 'btn btn-secondary btn-sm';
    programsBackLink.dataset.hubLink = '/hub/programs';
    programsBackLink.textContent = '← Programs';
    shell.slots.headerActions.replaceChildren(programsBackLink, buildCoreReturnLink());
  }

  // Toolbar controls
  const form = document.createElement('form');
  form.id = 'hub-program-repos-filter-form';
  form.className = 'hub-filter-bar';
  form.setAttribute('aria-label', 'Program repository filters');
  form.noValidate = true;

  const primaryRow = document.createElement('div');
  primaryRow.className = 'hub-filter-primary';

  const searchField = document.createElement('div');
  searchField.className = 'hub-field hub-field--search';
  const searchLabel = document.createElement('label');
  searchLabel.className = 'hub-field-label';
  searchLabel.htmlFor = 'program-repos-search-input';
  searchLabel.textContent = 'Repository Search';

  const searchBox = document.createElement('div');
  searchBox.className = 'hub-search-box';
  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.id = 'program-repos-search-input';
  searchInput.name = 'q';
  searchInput.className = 'hub-search-input';
  searchInput.placeholder = 'Search repo, org, or description...';
  searchInput.value = state.q;
  searchInput.autocomplete = 'off';
  searchInput.spellcheck = false;
  searchBox.appendChild(searchInput);
  searchField.append(searchLabel, searchBox);

  const actionsWrap = document.createElement('div');
  actionsWrap.className = 'hub-filter-actions';

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.id = 'btn-program-repos-clear';
  clearBtn.className = 'btn btn-secondary btn-sm';
  clearBtn.textContent = 'Clear filters';

  const communitySearchBtn = document.createElement('button');
  communitySearchBtn.type = 'button';
  communitySearchBtn.id = 'btn-program-repos-community-search';
  communitySearchBtn.className = 'btn btn-secondary btn-sm';
  communitySearchBtn.textContent = 'Search community repos';
  communitySearchBtn.title = 'Run a live GitHub search for related community repos (unverified participation)';

  actionsWrap.append(clearBtn, communitySearchBtn);
  primaryRow.append(searchField, actionsWrap);

  const controlsGrid = document.createElement('div');
  controlsGrid.className = 'hub-filter-controls';

  const moreFiltersDetails = document.createElement('details');
  moreFiltersDetails.className = 'hub-filters-more';
  moreFiltersDetails.open =
    state.verification !== 'all' ||
    Boolean(state.organization) ||
    state.sort !== DEFAULT_SORT ||
    state.perPage !== DEFAULT_PER_PAGE;
  const moreFiltersSummary = document.createElement('summary');
  moreFiltersSummary.className = 'hub-filters-more-summary';
  moreFiltersSummary.innerHTML = '<span>More filters</span><span class="badge-tag">4 options</span>';
  const moreControlsGrid = document.createElement('div');
  moreControlsGrid.className = 'hub-filter-controls hub-filters-more-grid';
  moreFiltersDetails.append(moreFiltersSummary, moreControlsGrid);

  function createSelectField(id, name, labelText, targetGrid = controlsGrid) {
    const field = document.createElement('div');
    field.className = 'hub-field';
    const lbl = document.createElement('label');
    lbl.className = 'hub-field-label';
    lbl.htmlFor = id;
    lbl.textContent = labelText;
    const sel = document.createElement('select');
    sel.id = id;
    sel.name = name;
    sel.className = 'hub-select';
    field.append(lbl, sel);
    targetGrid.appendChild(field);
    return sel;
  }

  const programSelect = createSelectField('program-repos-filter-program', 'program', 'Program', controlsGrid);
  const yearSelect = createSelectField('program-repos-filter-year', 'year', 'Year', controlsGrid);
  const languageSelect = createSelectField('program-repos-filter-language', 'language', 'Language', controlsGrid);
  const verificationSelect = createSelectField('program-repos-filter-verification', 'verification', 'Verification', moreControlsGrid);
  const organizationSelect = createSelectField('program-repos-filter-org', 'organization', 'Organization', moreControlsGrid);
  const sortSelect = createSelectField('program-repos-filter-sort', 'sort', 'Sort By', moreControlsGrid);
  const perPageSelect = createSelectField('program-repos-filter-per-page', 'perPage', 'Per Page', moreControlsGrid);

  form.append(primaryRow, controlsGrid, moreFiltersDetails);
  shell.slots.toolbar.replaceChildren(form);
  shell.slots.banner.replaceChildren();

  const syncUrl = () => {
    if (syncUrlTimer !== null) {
      clearTimeout(syncUrlTimer);
      syncUrlTimer = null;
    }
    if (typeof onSyncHubUrl === 'function') {
      try {
        onSyncHubUrl(buildProgramReposUrl(state), { replace: true });
      } catch {
        // Ignore browser history rate limits (e.g. Safari SecurityError)
      }
    }
  };

  const scheduleSyncUrl = () => {
    if (syncUrlTimer !== null) clearTimeout(syncUrlTimer);
    syncUrlTimer = setTimeout(() => {
      syncUrlTimer = null;
      syncUrl();
    }, 200);
  };

  function populateSelect(selectEl, options, currentValue) {
    selectEl.replaceChildren();
    for (const optDef of options) {
      const opt = document.createElement('option');
      opt.value = optDef.value;
      opt.textContent = optDef.label;
      selectEl.appendChild(opt);
    }
    const hasMatch = options.some((o) => o.value === currentValue);
    selectEl.value = hasMatch ? currentValue : options[0]?.value || '';
  }

  function renderPagination(totalCount, totalPages) {
    shell.slots.pagination.replaceChildren();
    if (totalCount === 0) return;

    const nav = document.createElement('nav');
    nav.className = 'hub-pagination';
    nav.setAttribute('aria-label', 'Program repositories pagination');

    const meta = document.createElement('div');
    meta.className = 'hub-pagination-meta';
    const startIdx = (state.page - 1) * state.perPage + 1;
    const endIdx = Math.min(totalCount, state.page * state.perPage);
    const summary = document.createElement('p');
    summary.className = 'hub-pagination-summary';
    summary.textContent = `Page ${state.page} of ${totalPages} · Showing ${startIdx}–${endIdx} of ${totalCount.toLocaleString()} repositories`;
    meta.appendChild(summary);

    const ctrls = document.createElement('div');
    ctrls.className = 'hub-pagination-controls';

    const makePageBtn = (label, targetPage, disabled, dir) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary btn-sm';
      btn.textContent = label;
      btn.disabled = disabled;
      if (dir) btn.dataset.paginationDir = dir;
      if (!disabled) {
        btn.addEventListener(
          'click',
          () => {
            state = { ...state, page: targetPage };
            syncUrl();
            renderDirectory();
            shell.focusContent({ target: 'results' });
          },
          { signal: viewAbort.signal }
        );
      }
      return btn;
    };

    ctrls.append(
      makePageBtn('« First', 1, state.page <= 1, 'first'),
      makePageBtn('‹ Prev', Math.max(1, state.page - 1), state.page <= 1, 'prev'),
      makePageBtn('Next ›', Math.min(totalPages, state.page + 1), state.page >= totalPages, 'next'),
      makePageBtn('Last »', totalPages, state.page >= totalPages, 'last')
    );

    nav.append(meta, ctrls);
    shell.slots.pagination.appendChild(nav);
  }

  function renderDirectory() {
    if (!cachedAllRepos) {
      cachedAllRepos = getAllProgramRepositories({
        directories,
        presets: catalogPresets,
        extraCommunityRepos: communityRepos,
      });
      cachedFacetSignature = '';
      cachedFilterSignature = '';
      cachedOutcome = null;
    }
    const allRepos = cachedAllRepos;

    const facetSignature = `${state.program}|${state.year}|${state.verification}|${communityRepos.length}`;
    if (facetSignature !== cachedFacetSignature) {
      cachedFacetSignature = facetSignature;

      // Populate program & year options from catalog + dynamic repo data
      const programOptions = [{ value: 'all', label: 'All Programs' }];
      const seenProgramKeys = new Set();
      for (const p of catalogPresets) {
        if (p.programKey && !seenProgramKeys.has(p.programKey)) {
          seenProgramKeys.add(p.programKey);
          programOptions.push({
            value: p.programKey,
            label: p.programDisplayName || p.shortName || p.name,
          });
        }
      }
      populateSelect(programSelect, programOptions, state.program);

      const yearOptions = [
        { value: 'all', label: 'All Years' },
        ...availableYears.map((y) => ({ value: String(y), label: String(y) })),
      ];
      populateSelect(yearSelect, yearOptions, state.year);

      const verificationOptions = [
        { value: 'all', label: 'All Verification Statuses' },
        ...VERIFICATION_STATUS_ORDER.map((s) => ({
          value: s,
          label: VERIFICATION_STATUS_META[s]?.displayLabel || s,
        })),
      ];
      populateSelect(verificationSelect, verificationOptions, state.verification);

      // Derive available languages and organizations scoped cleanly
      const facetPool = filterAndSortProgramRepositories(allRepos, {
        program: state.program,
        year: state.year,
        verificationStatus: state.verification,
      });
      const allLangPool =
        state.program === 'all' && state.year === 'all' && state.verification === 'all'
          ? facetPool
          : filterAndSortProgramRepositories(allRepos, {});

      const languageList =
        facetPool.availableLanguages.length > 0
          ? facetPool.availableLanguages
          : allLangPool.availableLanguages;
      populateSelect(
        languageSelect,
        [{ value: '', label: 'Any Language' }, ...languageList.map((l) => ({ value: l, label: l }))],
        state.language
      );

      const orgList =
        facetPool.availableOrganizations.length > 0
          ? facetPool.availableOrganizations
          : allLangPool.availableOrganizations;
      populateSelect(
        organizationSelect,
        [{ value: '', label: `All Organizations (${orgList.length})` }, ...orgList.map((o) => ({ value: o, label: o }))],
        state.organization
      );

      populateSelect(
        sortSelect,
        PROGRAM_REPO_SORT_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
        state.sort
      );
      populateSelect(
        perPageSelect,
        ALLOWED_PER_PAGE.map((n) => ({ value: String(n), label: `${n} / page` })),
        String(state.perPage)
      );
      const nextProgram = programSelect.value;
      const nextLanguage = languageSelect.value;
      const nextOrg = organizationSelect.value;
      const clampedFacet =
        nextProgram !== state.program || nextLanguage !== state.language || nextOrg !== state.organization;
      state = {
        ...state,
        program: nextProgram,
        language: nextLanguage,
        organization: nextOrg,
      };
      if (clampedFacet) {
        syncUrl();
      }
    } else {
      programSelect.value = state.program;
      yearSelect.value = state.year;
      verificationSelect.value = state.verification;
      languageSelect.value = state.language;
      organizationSelect.value = state.organization;
      sortSelect.value = state.sort;
      perPageSelect.value = String(state.perPage);
    }
    searchInput.value = state.q;

    const filterSignature = `${state.program}|${state.year}|${state.verification}|${state.language}|${state.organization}|${state.q}|${state.sort}|${communityRepos.length}`;
    if (!cachedOutcome || filterSignature !== cachedFilterSignature) {
      cachedFilterSignature = filterSignature;
      cachedOutcome = filterAndSortProgramRepositories(allRepos, {
        program: state.program,
        year: state.year,
        verificationStatus: state.verification,
        language: state.language,
        organization: state.organization,
        query: state.q,
        sort: state.sort,
      });
    }
    const outcome = cachedOutcome;

    const totalCount = outcome.totalCount;
    const totalPages = Math.max(1, Math.ceil(totalCount / state.perPage));
    if (state.page > totalPages) {
      state = { ...state, page: totalPages };
      syncUrl();
    }

    const startIdx = (state.page - 1) * state.perPage;
    const pageItems = outcome.items.slice(startIdx, startIdx + state.perPage);

    const wrapper = document.createElement('div');

    // Results summary header
    const resultsBar = document.createElement('div');
    resultsBar.className = 'hub-results-header';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'hub-results-title-group';

    const headingEl = document.createElement('h2');
    headingEl.id = 'hub-results-heading';
    headingEl.className = 'hub-results-title';
    headingEl.tabIndex = -1;
    headingEl.textContent = `${totalCount.toLocaleString()} matching repositories (${allRepos.length.toLocaleString()} total)`;

    const statusCountsRow = document.createElement('div');
    statusCountsRow.className = 'hub-freshness-row';
    for (const stKey of VERIFICATION_STATUS_ORDER) {
      const span = document.createElement('span');
      const label = VERIFICATION_STATUS_META[stKey]?.displayLabel || stKey;
      span.textContent = `${label}: ${outcome.countsByStatus[stKey] || 0}`;
      statusCountsRow.appendChild(span);
    }
    if (communityStatusNote) {
      const noteSpan = document.createElement('span');
      noteSpan.textContent = communityStatusNote;
      statusCountsRow.appendChild(noteSpan);
    }

    const freshnessDetails = document.createElement('details');
    freshnessDetails.className = 'hub-meta-details';
    const freshnessSummary = document.createElement('summary');
    freshnessSummary.className = 'hub-meta-details-summary';
    const freshnessRow = document.createElement('div');
    freshnessRow.className = 'hub-freshness-row';
    const scopedPreset = resolveCatalogPresetForFilter(state.program, state.year);
    const scopedProgramId = scopedPreset && directories[scopedPreset.id] ? scopedPreset.id : null;
    if (scopedProgramId && directories[scopedProgramId]) {
      const scopedStatus = scopedPreset ? computeProgramStatus(scopedPreset, nowFn()) : null;
      const scopedFresh = evaluateDirectoryFreshness(directories[scopedProgramId], scopedStatus, nowFn());
      freshnessSummary.textContent = `Data freshness: ${scopedFresh.freshnessLabel} · Verified ${scopedFresh.lastVerified || 'Unavailable'}`;
      const parts = [
        `Status: ${scopedFresh.freshnessLabel}`,
        `Source mode: ${scopedFresh.ingestionMode === 'manual' ? 'Manual snapshot (automated API blocked by robots.txt)' : scopedFresh.ingestionMode === 'automated' ? 'Automated official source' : 'Unconfigured'}`,
        `Last fetch: ${scopedFresh.lastSourceFetch ? formatDate(scopedFresh.lastSourceFetch) : 'Unavailable'}`,
        `Last refresh: ${
          scopedFresh.lastSnapshotRefresh
            ? formatDate(scopedFresh.lastSnapshotRefresh)
            : scopedFresh.freshnessState === 'not-yet-published'
              ? 'Not yet published'
              : 'Unavailable'
        }`,
        `Last verified: ${scopedFresh.lastVerified || 'Unavailable'}`,
      ];
      if (scopedFresh.freshnessState === 'not-yet-published' && directories[scopedProgramId]?.expectedPublicationDate) {
        parts.push(`Expected roster date: ${directories[scopedProgramId].expectedPublicationDate.slice(0, 10)}`);
      }
      for (const p of parts) {
        const span = document.createElement('span');
        span.textContent = p;
        freshnessRow.appendChild(span);
      }
    } else {
      const gsocMeta = getProgramFreshnessMeta('gsoc-2026');
      const gssocMeta = getProgramFreshnessMeta('gssoc-2026');
      freshnessSummary.textContent = `Data freshness: GSoC verified ${gsocMeta?.lastVerified || 'Unavailable'} · GSSoC verified ${gssocMeta?.lastVerified || 'Unavailable'}`;
      const itemsSummary = [
        `GSoC snapshot: verified ${gsocMeta?.lastVerified || 'Unavailable'} (automated official API)`,
        `GSSoC snapshot: verified ${gssocMeta?.lastVerified || 'Unavailable'} (manual snapshot; robots.txt blocks automated API)`,
      ];
      for (const sText of itemsSummary) {
        const span = document.createElement('span');
        span.textContent = sText;
        freshnessRow.appendChild(span);
      }
    }
    freshnessDetails.append(freshnessSummary, freshnessRow);

    titleGroup.append(headingEl, statusCountsRow, freshnessDetails);
    resultsBar.appendChild(titleGroup);
    wrapper.appendChild(resultsBar);

    if (pageItems.length === 0) {
      const emptyBox = document.createElement('div');
      const isUpcoming2027 = state.year === '2027';
      const isCommunityFilter = state.verification === VERIFICATION_STATUS.COMMUNITY_DISCOVERY;

      const archiveProgramKey =
        ['gsoc', 'gssoc', 'cncf-lfx', 'foss-hack'].includes(state.program) ? state.program : 'all';

      renderHubEmptyState(emptyBox, {
        kind: 'empty',
        badgeLabel: isUpcoming2027
          ? '2027 list not published yet'
          : isCommunityFilter && communityRepos.length === 0
            ? 'Live search not run yet'
            : 'No matching repositories',
        title: isUpcoming2027
          ? '2027 official repository lists are not published yet'
          : isCommunityFilter && communityRepos.length === 0
            ? 'No community search results loaded yet'
            : 'No program repositories match your filters',
        description: isUpcoming2027
          ? 'Repology never reuses 2026 participants as 2027 participants. Browse the 2026 archive or run a live community search labeled as unverified.'
          : isCommunityFilter && communityRepos.length === 0
            ? 'Click Search community repos above to search GitHub. Results are marked Community match (unverified).'
            : 'Adjust or clear filters to browse repositories across GSoC, GSSoC, Outreachy, and community results.',
        primaryAction: isUpcoming2027
          ? {
              label: 'View 2026 archive',
              variant: 'primary',
              onClick: () => {
                state = { ...state, program: archiveProgramKey, year: '2026', page: 1 };
                syncUrl();
                renderDirectory();
              },
            }
          : {
              label: 'Clear filters',
              variant: 'primary',
              onClick: handleClearFilters,
            },
        secondaryAction:
          isCommunityFilter && communityRepos.length === 0
            ? {
                label: 'Search community repos',
                variant: 'secondary',
                onClick: runCommunityDiscoverySearch,
              }
            : undefined,
        signal: viewAbort.signal,
      });
      wrapper.appendChild(emptyBox);
      shell.slots.content.replaceChildren(wrapper);
      shell.slots.pagination.replaceChildren();
      return;
    }

    const cards = pageItems.map((repo) =>
      createProgramRepositoryCard(repo, {
        onInspectRepo,
        signal: viewAbort.signal,
      })
    );

    wrapper.appendChild(
      createHubList({
        layout: 'grid',
        ariaLabel: 'All program repositories',
        items: cards,
      })
    );
    shell.slots.content.replaceChildren(wrapper);
    renderPagination(totalCount, totalPages);
    shell.announce(`Showing ${pageItems.length} of ${totalCount} matching program repositories.`);
  }

  function handleClearFilters() {
    cancelCommunitySearch();
    communityRepos = [];
    communityStatusNote = '';
    cachedAllRepos = null;
    cachedFacetSignature = '';
    cachedFilterSignature = '';
    cachedOutcome = null;
    state = normalizeState({}, availableYears);
    syncUrl();
    renderDirectory();
    shell.announce('Cleared program repository filters.');
  }

  async function runCommunityDiscoverySearch() {
    cancelCommunitySearch();
    const mySeq = communitySeq;
    const reqAbort = new AbortController();
    communityAbort = reqAbort;

    const programPreset = resolveCatalogPresetForFilter(state.program, state.year);
    const directory = programPreset ? getDirectoryForProgram(programPreset.id) : null;

    const validLang = HUB_ALLOWED_LANG_SET.has(state.language) ? state.language : '';
    const queryTerm =
      state.q ||
      (state.program !== 'all' ? SOURCE_KEY_TO_QUERY[state.program] || state.program : 'open-source');

    const filters = normalizeRepoFilters({
      q: queryTerm,
      language: validLang,
      activity: '365d',
      sort: 'best-match',
      perPage: 20,
      page: 1,
    });

    communitySearchBtn.disabled = true;
    communitySearchBtn.textContent = 'Searching...';
    shell.setBusy(true);
    shell.announce(`Searching GitHub community repositories for ${queryTerm}...`);

    const res = await hubClient.fetchRepos(filters, {
      lane: 'program-repos-community',
      signal: reqAbort.signal,
    });

    if (viewAbort.signal.aborted || reqAbort.signal.aborted || mySeq !== communitySeq) {
      if (mySeq === communitySeq) {
        communityAbort = null;
        communitySearchBtn.disabled = false;
        communitySearchBtn.textContent = 'Search community repos';
        shell.setBusy(false);
      }
      return;
    }
    communityAbort = null;
    communitySearchBtn.disabled = false;
    communitySearchBtn.textContent = 'Search community repos';
    shell.setBusy(false);

    if (!res.ok) {
      communityStatusNote = `Community search failed: ${res.error?.message || 'GitHub search unavailable.'}`;
      renderDirectory();
      return;
    }

    const searchedAt = res.meta?.generatedAt || new Date(nowFn()).toISOString();
    const mapped = (Array.isArray(res.items) ? res.items : [])
      .map((item) => {
        const classified = classifyLiveSearchRepo(item, {
          program: programPreset || {
            programDisplayName: 'Community Discovery',
            year: state.year !== 'all' ? Number(state.year) : 2026,
          },
          directory,
          searchedAt,
        });
        if (!classified) return null;
        return {
          ...classified,
          programId: programPreset?.id || 'community',
          programKey: programPreset?.programKey || 'community',
          language: item.primaryLanguage || null,
          stars: typeof item.stargazersCount === 'number' ? item.stargazersCount : null,
          description: item.description || 'No repository description provided.',
        };
      })
      .filter(Boolean);

    communityRepos = mapped;
    cachedAllRepos = null;
    cachedFacetSignature = '';
    communityStatusNote = `Loaded ${mapped.length} live GitHub results (classified strictly against official directory)`;
    state = { ...state, page: 1 };
    renderDirectory();
  }

  // Wire filter events cleanly (zero GitHub API calls)
  const onFilterChange = (isSearchInput = false) => {
    state = normalizeState(
      {
        program: programSelect.value,
        year: yearSelect.value,
        verification: verificationSelect.value,
        language: languageSelect.value,
        organization: organizationSelect.value,
        q: searchInput.value,
        sort: sortSelect.value,
        perPage: perPageSelect.value,
        page: 1,
      },
      availableYears
    );
    if (isSearchInput) {
      scheduleSyncUrl();
    } else {
      syncUrl();
    }
    renderDirectory();
  };

  for (const sel of [
    programSelect,
    yearSelect,
    verificationSelect,
    languageSelect,
    organizationSelect,
    sortSelect,
    perPageSelect,
  ]) {
    sel.addEventListener('change', () => onFilterChange(false), { signal: viewAbort.signal });
  }

  searchInput.addEventListener('input', () => onFilterChange(true), { signal: viewAbort.signal });
  form.addEventListener(
    'submit',
    (e) => {
      e.preventDefault();
      onFilterChange(false);
    },
    { signal: viewAbort.signal }
  );
  clearBtn.addEventListener('click', handleClearFilters, { signal: viewAbort.signal });
  communitySearchBtn.addEventListener('click', runCommunityDiscoverySearch, {
    signal: viewAbort.signal,
  });

  if (skipLazyLoad || areProgramSnapshotsLoaded()) {
    renderDirectory();
  } else {
    renderHubLoadingState(shell.slots.content, {
      message: 'Loading saved program repository lists...',
      variant: 'cards',
      count: 4,
      signal: viewAbort.signal,
    });
    shell.setBusy(true);
    ensureProgramDirectoriesLoaded()
      .then(() => {
        if (viewAbort.signal.aborted) return;
        shell.setBusy(false);
        cachedAllRepos = null;
        cachedFacetSignature = '';
        renderDirectory();
      })
      .catch(() => {
        if (viewAbort.signal.aborted) return;
        shell.setBusy(false);
        renderDirectory();
      });
  }

  return () => {
    cancelCommunitySearch();
    viewAbort.abort();
  };
}
