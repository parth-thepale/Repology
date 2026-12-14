/**
 * Interactive Repository Mind Map UI Renderer (Batches 3C & 3D).
 * Lazy-loaded via dynamic `import('./render-mindmap.js')` only when the
 * Mind Map tab (`#tab-mindmap` / `#mindmap`) is opened.
 *
 * Reuses `src/core/mindmap-builder.js` without duplicating normalization,
 * classification, or relationship logic. Pure DOM + optional inline SVG APIs
 * (zero innerHTML interpolation of untrusted repository strings).
 */

import {
  buildRepositoryMindMap,
  filterVisibleNodes,
  mergeDirectoryChildren,
  searchMindMap,
} from '../core/mindmap-builder.js';
import {
  announceLiveStatus,
  buildGithubFileUrl,
  formatFileSize,
  sanitizeExternalUrl,
} from '../core/formatters.js';
import {
  formatResetTime,
  getAuthState,
  sessionRateLimit,
  subscribeRateLimitChange,
} from '../services/github-api.js';
import { getRepoContents } from '../services/repository-service.js';

const CHILD_WINDOW_STEP = 100;
const SEARCH_DEBOUNCE_MS = 100;
const MAX_OVERLAY_VISIBLE_NODES = 250;
const DESKTOP_MIN_WIDTH_PX = 768;
const OVERLAY_GUTTER_PX = 96;
const SVG_NS = 'http://www.w3.org/2000/svg';
const FALLBACK_ROW_HEIGHT_PX = 44;
const FALLBACK_STAGE_WIDTH_PX = 640;
let svgInstanceSeq = 0;

const ROLE_FILTERS = Object.freeze([
  Object.freeze({ id: 'all', label: 'All', roles: null }),
  Object.freeze({ id: 'important', label: 'Important', roles: ['important'] }),
  Object.freeze({ id: 'manifest', label: 'Manifests', roles: ['manifest'] }),
  Object.freeze({ id: 'entry', label: 'Entry Points', roles: ['entry'] }),
  Object.freeze({ id: 'tests', label: 'Tests', roles: ['tests'] }),
  Object.freeze({ id: 'ci-build', label: 'CI / Build', roles: ['ci-workflow', 'build-deploy'] }),
  Object.freeze({ id: 'docs', label: 'Documentation', roles: ['docs', 'readme'] }),
]);

const RELATION_LABELS = Object.freeze({
  'manifest-lockfile': 'MANIFEST ↔ LOCKFILE',
  'entry-manifest': 'MANIFEST → ENTRY',
  'entry-import': 'ENTRY → IMPORT',
  'source-test': 'SOURCE ↔ TEST',
});

function isDesktopViewport() {
  return typeof window === 'undefined' ? true : window.innerWidth >= DESKTOP_MIN_WIDTH_PX;
}

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function getCompletenessStatus(model) {
  if (model.isEmptyRepo) {
    return { label: 'EMPTY_REPOSITORY', tone: 'warning' };
  }
  if (model.treeTruncated) {
    return { label: 'TRUNCATED', tone: 'warning' };
  }
  if (model.treeError || model.treeSource === 'root-fallback' || model.treeSource === 'empty') {
    return { label: 'ROOT_ONLY', tone: 'warning' };
  }
  return { label: 'FULL_TREE', tone: 'nominal' };
}

function getToneClass(tone) {
  if (tone === 'nominal') return 'badge-tag-nominal';
  if (tone === 'warning') return 'badge-tag-warning';
  if (tone === 'critical') return 'badge-tag-critical';
  if (tone === 'info') return 'badge-tag-info';
  return '';
}

function makeBadge(text, tone = 'default') {
  const span = document.createElement('span');
  const cls = getToneClass(tone);
  span.className = cls ? `badge-tag ${cls}` : 'badge-tag';
  span.textContent = text;
  return span;
}

function getNodeKindLabel(kind) {
  if (kind === 'root') return 'ROOT';
  if (kind === 'dir') return 'DIRECTORY';
  if (kind === 'submodule') return 'SUBMODULE';
  if (kind === 'symlink') return 'SYMLINK';
  return 'FILE';
}

function getProvenanceTone(prov) {
  if (prov === 'parsed') return 'nominal';
  if (prov === 'inferred') return 'info';
  return 'default';
}

function safeNodeGithubUrl(node, owner, repo, defaultBranch) {
  if (!node) return '';
  const candidate =
    node.githubUrl ||
    (node.kind === 'root'
      ? `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
      : buildGithubFileUrl(owner, repo, defaultBranch, node.path));
  return sanitizeExternalUrl(candidate, '');
}

function buildTreeItemId(nodeId) {
  return `mm-node-${encodeURIComponent(nodeId).replace(/%/g, '_')}`;
}

function buildCombinedVisibleEntries(model, expandedIds, filterDef) {
  if (!filterDef || !Array.isArray(filterDef.roles)) {
    return filterVisibleNodes(model, expandedIds, 'all');
  }
  if (filterDef.roles.length === 1) {
    return filterVisibleNodes(model, expandedIds, filterDef.roles[0]);
  }
  // Merge multiple existing builder roles (e.g., CI / Build, Documentation) in deterministic model order
  const mergedAllowed = new Set();
  const matchedIds = new Set();
  for (const roleKey of filterDef.roles) {
    const entries = filterVisibleNodes(model, expandedIds, roleKey);
    for (const entry of entries) {
      mergedAllowed.add(entry.id);
      if (entry.matchFilter) matchedIds.add(entry.id);
    }
  }
  const out = [];
  const stack = [model.rootId];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!mergedAllowed.has(id)) continue;
    const node = model.nodesById.get(id);
    if (!node) continue;
    const children = (model.childrenByParentId.get(id) || []).filter((cid) => mergedAllowed.has(cid));
    const isExpanded = children.length > 0;
    out.push({
      node,
      id: node.id,
      depth: node.depth,
      hasChildren: node.kind === 'root' || node.kind === 'dir',
      isExpanded,
      childCount: children.length,
      matchFilter: matchedIds.has(id),
    });
    for (let i = children.length - 1; i >= 0; i -= 1) {
      stack.push(children[i]);
    }
  }
  return out;
}

function computeSiblingMeta(entries) {
  const byParent = new Map();
  for (const entry of entries) {
    const pid = entry.node.parentId ?? '__root__';
    let list = byParent.get(pid);
    if (!list) {
      list = [];
      byParent.set(pid, list);
    }
    list.push(entry);
  }
  return byParent;
}

/**
 * Renders the interactive Repository Mind Map inside `container`.
 *
 * @param {HTMLElement} container
 * @param {{ data?: object, signal?: AbortSignal, onRetryRefresh?: (() => void) | null }} [params]
 */
export function renderMindMap(container, { data = {}, signal, onRetryRefresh = null } = {}) {
  if (!container) return () => {};
  container.replaceChildren();

  const viewAbort = new AbortController();
  const owner = String(data?.owner || data?.metadata?.owner?.login || '').trim();
  const repo = String(data?.repo || data?.metadata?.name || '').trim();
  const defaultBranch = String(data?.defaultBranch || data?.metadata?.default_branch || 'main');
  const demoMode = Boolean(data?.isDemo);
  const startAuthGen = getAuthState().generation;

  let model = buildRepositoryMindMap(data);
  const initialExpanded = new Set([model.rootId]);
  let expandedIds = initialExpanded;
  let selectedId = model.rootId;
  let focusedId = model.rootId;
  let activeFilterId = 'all';
  let searchQuery = '';
  let searchResult = searchMindMap(model, '');
  let searchTimer = null;
  let disposed = false;

  const childWindowByParentId = new Map();
  const loadingDirIds = new Set();
  const dirErrorsById = new Map();
  const nodeElById = new Map();
  let lastVisibleRenderedIds = [];
  let showRelationships = false;
  let edgesSvgEl = null;
  let overlayListenersActive = false;
  let overlayResizeObserver = null;
  let overlayRafId = null;
  let lastOverlaySignature = '';
  const markerPrefix = `mm-${++svgInstanceSeq}`;

  const unsubRateLimit = subscribeRateLimitChange(() => {
    if (!disposed) {
      renderRateLimitBanner();
    }
  });

  function cancelOverlayRaf() {
    if (overlayRafId !== null) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(overlayRafId);
      } else {
        clearTimeout(overlayRafId);
      }
      overlayRafId = null;
    }
  }

  function removeEdgesSvg() {
    if (edgesSvgEl && edgesSvgEl.parentNode) {
      edgesSvgEl.parentNode.removeChild(edgesSvgEl);
    }
    edgesSvgEl = null;
    lastOverlaySignature = '';
  }

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    if (searchTimer !== null) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    detachOverlayObservers();
    removeEdgesSvg();
    unsubRateLimit();
    viewAbort.abort();
  };

  if (signal) {
    if (signal.aborted) {
      cleanup();
      return cleanup;
    }
    signal.addEventListener('abort', cleanup, { once: true, signal: viewAbort.signal });
  }

  const root = document.createElement('div');
  root.className = 'mindmap-module-panel';
  root.dataset.mindmapRoot = 'true';

  // Header bar
  const headerBar = document.createElement('div');
  headerBar.className = 'panel-header-bar';

  const headerLeft = document.createElement('div');
  headerLeft.className = 'panel-header-left';

  const titleLabel = document.createElement('span');
  titleLabel.className = 'panel-id-label';
  titleLabel.textContent = 'MODULE // 09_REPOSITORY_MIND_MAP';

  const statusInfo = getCompletenessStatus(model);
  const statusBadge = makeBadge(`[${statusInfo.label}]`, statusInfo.tone);
  statusBadge.dataset.mindmapStatus = statusInfo.label;

  const countsPrefix = model.counts.isLowerBound ? '≥ ' : '';
  const dirsCountBadge = makeBadge(`${countsPrefix}${model.counts.observedDirs} DIRS`);
  const filesCountBadge = makeBadge(`${countsPrefix}${model.counts.observedFiles} FILES`);
  if (model.counts.isLowerBound) {
    dirsCountBadge.title = 'Lower bound observed from incomplete or truncated repository data';
    filesCountBadge.title = 'Lower bound observed from incomplete or truncated repository data';
  }

  headerLeft.append(titleLabel, statusBadge, dirsCountBadge, filesCountBadge);

  const headerRight = document.createElement('div');
  headerRight.className = 'panel-header-right mindmap-header-actions';
  headerRight.append(
    makeBadge(model.repoSlug),
    makeBadge(`[BRANCH: ${defaultBranch}]`)
  );

  const expandTopBtn = document.createElement('button');
  expandTopBtn.type = 'button';
  expandTopBtn.id = 'btn-mindmap-expand-top';
  expandTopBtn.className = 'btn btn-secondary btn-sm';
  expandTopBtn.textContent = 'Expand Top Level';

  const collapseAllBtn = document.createElement('button');
  collapseAllBtn.type = 'button';
  collapseAllBtn.id = 'btn-mindmap-collapse-all';
  collapseAllBtn.className = 'btn btn-secondary btn-sm';
  collapseAllBtn.textContent = 'Collapse All';

  headerRight.append(expandTopBtn, collapseAllBtn);
  headerBar.append(headerLeft, headerRight);
  root.appendChild(headerBar);

  // Banner host (rate-limit / incomplete / limitations)
  const rateLimitBannerHost = document.createElement('div');
  rateLimitBannerHost.className = 'mindmap-banner-host';
  root.appendChild(rateLimitBannerHost);

  const renderRateLimitBanner = () => {
    rateLimitBannerHost.replaceChildren();
    if (!sessionRateLimit.isLimited) return;
    const banner = document.createElement('div');
    banner.className = 'incomplete-tree-banner mindmap-rate-banner';
    banner.setAttribute('role', 'status');
    const resetLabel =
      sessionRateLimit.resetEpoch !== null ? ` Reset around ${formatResetTime(sessionRateLimit.resetEpoch)}.` : '';
    const msg =
      sessionRateLimit.limitType === 'secondary'
        ? 'GitHub secondary rate-limit cooldown active. Lazy folder expansion is temporarily paused while existing nodes remain browsable.'
        : `GitHub API quota exhausted.${resetLabel} Lazy folder expansion is paused while already-loaded nodes remain browsable.`;
    banner.append(makeBadge('[RATE_LIMIT_COOLDOWN]', 'warning'));
    const span = document.createElement('span');
    span.textContent = msg;
    banner.appendChild(span);
    rateLimitBannerHost.appendChild(banner);
  };
  renderRateLimitBanner();

  if (model.treeTruncated || model.treeError || model.treeSource === 'root-fallback') {
    const limBanner = document.createElement('div');
    limBanner.className = 'incomplete-tree-banner';
    limBanner.setAttribute('role', 'status');
    const badgeText = model.treeTruncated
      ? '[INCOMPLETE_TREE // TRUNCATED]'
      : '[INCOMPLETE_TREE // ROOT_ONLY]';
    limBanner.appendChild(makeBadge(badgeText, 'warning'));
    const msgEl = document.createElement('span');
    msgEl.textContent = model.treeTruncated
      ? 'GitHub truncated the recursive git tree. Counts are lower bounds (≥); expand folders individually to fetch children on demand.'
      : `Recursive git tree was unavailable${model.treeError?.message ? ` (${model.treeError.message})` : ''}. Showing root-level fallback entries only; counts are lower bounds (≥).`;
    limBanner.appendChild(msgEl);
    if (typeof onRetryRefresh === 'function') {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.id = 'btn-mindmap-retry-tree';
      retryBtn.className = 'btn btn-secondary btn-sm';
      retryBtn.textContent = 'Retry Refresh';
      retryBtn.addEventListener('click', onRetryRefresh, { signal: viewAbort.signal });
      limBanner.appendChild(retryBtn);
    }
    root.appendChild(limBanner);
  }

  // Handle full network failure with zero root entries or empty repo cleanly
  if (data?.contentsError && model.counts.observedDirs === 0 && model.counts.observedFiles === 0) {
    const errPanel = document.createElement('div');
    errPanel.className = 'radar-telemetry-error';
    errPanel.setAttribute('role', 'alert');
    const heading = document.createElement('div');
    heading.className = 'error-headline';
    heading.textContent =
      data.contentsError.kind === 'rate-limit'
        ? '[MIND_MAP_RATE_LIMITED]'
        : '[MIND_MAP_TREE_UNAVAILABLE]';
    const desc = document.createElement('p');
    desc.className = 'mindmap-state-desc';
    desc.textContent =
      data.contentsError.message || 'Could not load repository structure from GitHub.';
    errPanel.append(heading, desc);
    if (typeof onRetryRefresh === 'function') {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.id = 'btn-mindmap-retry-error';
      retryBtn.className = 'btn btn-primary btn-sm';
      retryBtn.textContent = 'Retry Tree Scan';
      retryBtn.addEventListener('click', onRetryRefresh, { signal: viewAbort.signal });
      errPanel.appendChild(retryBtn);
    }
    root.appendChild(errPanel);
    container.appendChild(root);
    return cleanup;
  }

  if (model.isEmptyRepo) {
    const emptyPanel = document.createElement('div');
    emptyPanel.className = 'radar-telemetry-error mindmap-empty-panel';
    const heading = document.createElement('div');
    heading.className = 'error-headline';
    heading.textContent = '[EMPTY_REPOSITORY]';
    const desc = document.createElement('p');
    desc.className = 'mindmap-state-desc';
    desc.textContent = 'This repository has no commits or files yet, so there is no directory hierarchy to map.';
    emptyPanel.append(heading, desc);
    root.appendChild(emptyPanel);
    container.appendChild(root);
    return cleanup;
  }

  // Toolbar: Search + Role Filter Chips
  const toolbar = document.createElement('div');
  toolbar.className = 'mindmap-toolbar';

  const searchRow = document.createElement('div');
  searchRow.className = 'mindmap-search-row';

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.id = 'mindmap-search-input';
  searchInput.className = 'matrix-search-input mindmap-search-input';
  searchInput.placeholder = 'Search files or full paths...';
  searchInput.setAttribute('aria-label', 'Search mind map files and paths');
  searchInput.autocomplete = 'off';
  searchInput.spellcheck = false;

  const clearSearchBtn = document.createElement('button');
  clearSearchBtn.type = 'button';
  clearSearchBtn.id = 'btn-mindmap-clear-search';
  clearSearchBtn.className = 'btn btn-secondary btn-sm';
  clearSearchBtn.textContent = 'Clear Search';
  clearSearchBtn.hidden = true;

  const searchCountEl = document.createElement('span');
  searchCountEl.id = 'mindmap-search-count';
  searchCountEl.className = 'mindmap-search-count';
  searchCountEl.textContent = `${countsPrefix}${model.counts.observedFiles} files indexed`;

  searchRow.append(searchInput, clearSearchBtn, searchCountEl);

  const filterRow = document.createElement('div');
  filterRow.className = 'mindmap-filter-chips';
  filterRow.setAttribute('role', 'group');
  filterRow.setAttribute('aria-label', 'Filter mind map by file role');

  const filterButtons = [];
  for (const def of ROLE_FILTERS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `preset-chip mindmap-filter-chip${def.id === activeFilterId ? ' active' : ''}`;
    chip.dataset.mindmapFilter = def.id;
    chip.setAttribute('aria-pressed', def.id === activeFilterId ? 'true' : 'false');
    chip.textContent = def.label;
    chip.addEventListener(
      'click',
      () => {
        activeFilterId = def.id;
        for (const b of filterButtons) {
          const isAct = b.dataset.mindmapFilter === activeFilterId;
          b.classList.toggle('active', isAct);
          b.setAttribute('aria-pressed', isAct ? 'true' : 'false');
        }
        if (searchQuery) {
          searchResult = runScopedSearch(searchQuery);
          searchCountEl.textContent = searchResult.truncated
            ? `${searchResult.matches.length} of ${searchResult.totalMatches} matches`
            : `${searchResult.totalMatches} ${searchResult.totalMatches === 1 ? 'match' : 'matches'}`;
        }
        renderAll();
        announceLiveStatus(`Filtered Mind Map to ${def.label}.`);
      },
      { signal: viewAbort.signal }
    );
    filterButtons.push(chip);
    filterRow.appendChild(chip);
  }

  const relToggleBtn = document.createElement('button');
  relToggleBtn.type = 'button';
  relToggleBtn.id = 'btn-mindmap-toggle-relationships';
  relToggleBtn.className = 'btn btn-secondary btn-sm mindmap-rel-toggle';
  relToggleBtn.setAttribute('aria-pressed', 'false');
  relToggleBtn.textContent = 'Show Relationships';
  relToggleBtn.addEventListener(
    'click',
    () => {
      showRelationships = !showRelationships;
      relToggleBtn.classList.toggle('is-active', showRelationships);
      relToggleBtn.setAttribute('aria-pressed', showRelationships ? 'true' : 'false');
      if (showRelationships) {
        attachOverlayObservers();
        syncRelationshipOverlay({ force: true });
        announceLiveStatus('Relationship overlays enabled.');
      } else {
        detachOverlayObservers();
        syncRelationshipOverlay({ force: true });
        announceLiveStatus('Relationship overlays disabled.');
      }
    },
    { signal: viewAbort.signal }
  );

  filterRow.appendChild(relToggleBtn);

  toolbar.append(searchRow, filterRow);
  root.appendChild(toolbar);

  // Batch 3D relationship legend / state panel (kept outside role="tree" for ARIA validity)
  const relPanel = document.createElement('div');
  relPanel.className = 'mindmap-rel-panel';
  relPanel.dataset.mindmapRelPanel = 'true';
  relPanel.setAttribute('role', 'region');
  relPanel.setAttribute('aria-label', 'Relationship overlay legend and status');
  relPanel.hidden = true;
  root.appendChild(relPanel);

  // Main 2-column responsive layout (Tree left, Inspector right)
  const layout = document.createElement('div');
  layout.className = 'mindmap-layout';

  const treePane = document.createElement('div');
  treePane.className = 'mindmap-tree-pane';

  const treeScroll = document.createElement('div');
  treeScroll.className = 'mindmap-tree';

  const treeStage = document.createElement('div');
  treeStage.className = 'mindmap-tree-stage';

  const treeHost = document.createElement('div');
  treeHost.className = 'mindmap-tree-list';
  treeHost.setAttribute('role', 'tree');
  treeHost.setAttribute('aria-label', `Repository Mind Map for ${model.repoSlug}`);

  treeStage.appendChild(treeHost);
  treeScroll.appendChild(treeStage);
  treePane.appendChild(treeScroll);

  const inspectorPane = document.createElement('aside');
  inspectorPane.className = 'mindmap-inspector';
  inspectorPane.setAttribute('aria-label', 'Selected node inspector');

  layout.append(treePane, inspectorPane);
  root.appendChild(layout);

  // Limitations disclosure footer
  const limFooter = document.createElement('details');
  limFooter.className = 'how-determined-disclosure';
  const limSummary = document.createElement('summary');
  limSummary.textContent = 'How Mind Map roles & verified relationships were determined';
  const limBody = document.createElement('div');
  limBody.className = 'how-determined-body';
  const p1 = document.createElement('p');
  p1.textContent =
    'PARSED entries reflect inspected manifests, READMEs, or entry-point imports. INFERRED entries reflect established filename/path conventions. OBSERVED entries reflect raw Git tree metadata without reading file contents.';
  const p2 = document.createElement('p');
  p2.textContent =
    'Relationships are shown strictly from verified builder edges (same-dir manifest↔lockfile, declared entry points, resolved relative imports, and unambiguous mirrored source↔test filenames). Toggle Show Relationships on desktop (≤250 visible nodes) to overlay inline SVG connectors; inferred edges are path/filename heuristics and do not confirm dependencies or test coverage.';
  limBody.append(p1, p2);
  if (model.limitations.length > 0) {
    const ul = document.createElement('ul');
    ul.className = 'mindmap-limitations-list';
    for (const l of model.limitations) {
      const li = document.createElement('li');
      li.textContent = l;
      ul.appendChild(li);
    }
    limBody.appendChild(ul);
  }
  limFooter.append(limSummary, limBody);
  root.appendChild(limFooter);

  container.appendChild(root);

  function getActiveFilterDef() {
    return ROLE_FILTERS.find((f) => f.id === activeFilterId) || ROLE_FILTERS[0];
  }

  function runScopedSearch(query) {
    const filterDef = getActiveFilterDef();
    if (!filterDef.roles || filterDef.roles.length === 1) {
      return searchMindMap(model, query, {
        limit: 100,
        role: filterDef.roles ? filterDef.roles[0] : 'all',
      });
    }
    // Union multiple roles (CI / Build or Documentation) while keeping exact builder output
    const mergedMatches = [];
    const matchingIds = new Set();
    const ancestorIds = new Set();
    let totalMatches = 0;
    for (const roleKey of filterDef.roles) {
      const r = searchMindMap(model, query, { limit: 100, role: roleKey });
      totalMatches += r.totalMatches;
      for (const m of r.matches) {
        if (!matchingIds.has(m.id)) {
          matchingIds.add(m.id);
          if (mergedMatches.length < 100) mergedMatches.push(m);
        }
      }
      for (const aid of r.ancestorIds) ancestorIds.add(aid);
    }
    return {
      query: query.trim().toLowerCase(),
      totalMatches,
      matches: mergedMatches,
      matchingIds,
      ancestorIds,
      truncated: totalMatches > mergedMatches.length,
    };
  }

  function refreshHeaderCounts() {
    const prefix = model.counts.isLowerBound ? '≥ ' : '';
    dirsCountBadge.textContent = `${prefix}${model.counts.observedDirs} DIRS`;
    filesCountBadge.textContent = `${prefix}${model.counts.observedFiles} FILES`;
    if (!searchQuery) {
      searchCountEl.textContent = `${prefix}${model.counts.observedFiles} files indexed`;
    }
  }

  function expandAncestorsOf(nodeId) {
    let pid = model.nodesById.get(nodeId)?.parentId || null;
    while (pid) {
      expandedIds.add(pid);
      pid = model.nodesById.get(pid)?.parentId || null;
    }
  }

  function focusTreeItemById(nodeId) {
    const el = nodeElById.get(nodeId);
    if (el && typeof el.focus === 'function') {
      const prevEl = nodeElById.get(focusedId);
      if (prevEl && prevEl !== el) prevEl.setAttribute('tabindex', '-1');
      focusedId = nodeId;
      el.setAttribute('tabindex', '0');
      el.focus();
    }
  }

  function selectNode(nodeId, { revealInTree = false, focusTree = false } = {}) {
    if (nodeId === null) {
      selectedId = null;
      renderAll();
      return;
    }
    const node = model.nodesById.get(nodeId);
    if (!node) return;
    selectedId = nodeId;
    focusedId = nodeId;
    if (revealInTree) {
      expandAncestorsOf(nodeId);
    }
    renderAll();
    if (focusTree) {
      focusTreeItemById(nodeId);
    }
    announceLiveStatus(`Selected ${getNodeKindLabel(node.kind).toLowerCase()} ${node.name}.`);
  }

  async function expandDirectoryLazy(node) {
    if (!node || node.kind !== 'dir' || node.childrenLoaded) return;
    if (loadingDirIds.has(node.id)) return;

    // Guard rate-limit exhaustion gracefully without issuing network request
    if (sessionRateLimit.isLimited) {
      const resetNote =
        sessionRateLimit.resetEpoch !== null ? ` Reset around ${formatResetTime(sessionRateLimit.resetEpoch)}.` : '';
      dirErrorsById.set(node.id, {
        kind: 'rate-limit',
        message: `GitHub quota exhausted.${resetNote} Try again once quota recovers.`,
      });
      renderAll();
      announceLiveStatus(`Could not expand ${node.name}: GitHub rate limit active.`);
      return;
    }

    loadingDirIds.add(node.id);
    dirErrorsById.delete(node.id);
    renderAll();

    const callAuthGen = getAuthState().generation;
    const res = await getRepoContents(owner, repo, defaultBranch, node.path, {
      demoMode,
      treeEntries: data?.treeEntries || [],
      treeTruncated: Boolean(data?.treeTruncated),
      signal: viewAbort.signal,
    });

    // Guard stale response after repo switch, abort, or PAT rotation
    if (
      disposed ||
      viewAbort.signal.aborted ||
      callAuthGen !== startAuthGen ||
      callAuthGen !== getAuthState().generation
    ) {
      loadingDirIds.delete(node.id);
      return;
    }

    loadingDirIds.delete(node.id);

    if (!res.ok || !Array.isArray(res.data)) {
      const errMsg = res?.error?.message || 'Could not load directory contents from GitHub.';
      dirErrorsById.set(node.id, {
        kind: res?.error?.kind || 'network',
        message: errMsg,
      });
      renderAll();
      announceLiveStatus(`Failed to expand ${node.name}: ${errMsg}`);
      return;
    }

    model = mergeDirectoryChildren(model, node.path, res.data);
    expandedIds.add(node.id);
    dirErrorsById.delete(node.id);
    if (searchQuery) {
      searchResult = runScopedSearch(searchQuery);
    }
    refreshHeaderCounts();
    renderAll();
    announceLiveStatus(`Loaded ${res.data.length} items inside ${node.name}.`);
  }

  function toggleDirectory(nodeId, { forceState = null, focusTree = false } = {}) {
    const node = model.nodesById.get(nodeId);
    if (!node || (node.kind !== 'dir' && node.kind !== 'root')) return;

    const currentlyExpanded = expandedIds.has(nodeId);
    const nextExpanded = forceState !== null ? forceState : !currentlyExpanded;
    if (nextExpanded) {
      if (node.kind === 'dir' && !node.childrenLoaded) {
        expandDirectoryLazy(node);
        return;
      }
      expandedIds.add(nodeId);
    } else {
      expandedIds.delete(nodeId);
    }
    focusedId = nodeId;
    renderAll();
    if (focusTree) {
      focusTreeItemById(nodeId);
    }
    announceLiveStatus(`${nextExpanded ? 'Expanded' : 'Collapsed'} ${node.name}.`);
  }

  function onOverlayScrollOrResize() {
    scheduleOverlaySync();
  }

  function attachOverlayObservers() {
    if (overlayListenersActive || disposed) return;
    overlayListenersActive = true;
    treeScroll.addEventListener('scroll', onOverlayScrollOrResize, { passive: true });
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', onOverlayScrollOrResize, { passive: true });
    }
    if (typeof ResizeObserver === 'function') {
      overlayResizeObserver = new ResizeObserver(() => {
        scheduleOverlaySync();
      });
      overlayResizeObserver.observe(treeStage);
    }
  }

  function detachOverlayObservers() {
    cancelOverlayRaf();
    if (!overlayListenersActive) return;
    overlayListenersActive = false;
    treeScroll.removeEventListener('scroll', onOverlayScrollOrResize);
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', onOverlayScrollOrResize);
    }
    if (overlayResizeObserver) {
      overlayResizeObserver.disconnect();
      overlayResizeObserver = null;
    }
  }

  function scheduleOverlaySync() {
    if (!showRelationships || disposed || overlayRafId !== null) return;
    const run = () => {
      overlayRafId = null;
      if (!showRelationships || disposed) return;
      syncRelationshipOverlay();
    };
    if (typeof requestAnimationFrame === 'function') {
      overlayRafId = requestAnimationFrame(run);
    } else {
      overlayRafId = setTimeout(run, 16);
    }
  }

  function buildRelLegend(visibleEdges) {
    const legend = document.createElement('div');
    legend.className = 'mindmap-rel-legend';

    const makeSwatch = (cls, label) => {
      const item = document.createElement('span');
      item.className = 'mindmap-rel-swatch-item';
      const line = document.createElement('span');
      line.className = `mindmap-rel-swatch-line ${cls}`;
      line.setAttribute('aria-hidden', 'true');
      const txt = document.createElement('span');
      txt.textContent = label;
      item.append(line, txt);
      return item;
    };

    const parsedCount = visibleEdges.filter((e) => e.provenance === 'parsed').length;
    const inferredCount = visibleEdges.filter((e) => e.provenance !== 'parsed').length;

    legend.append(
      makeSwatch('is-parsed', `PARSED solid (${parsedCount}) — declared in inspected metadata/code`),
      makeSwatch('is-inferred', `INFERRED dashed (${inferredCount}) — heuristic only, not confirmed coverage/dependency`)
    );

    const types = document.createElement('div');
    types.className = 'mindmap-rel-types';
    types.textContent =
      'Types: MANIFEST ↔ LOCKFILE (inferred) · MANIFEST → ENTRY (parsed) · ENTRY → IMPORT (parsed) · SOURCE ↔ TEST (inferred)';
    legend.appendChild(types);
    return legend;
  }

  function buildRelSummaryDisclosure(visibleEdges) {
    const details = document.createElement('details');
    details.className = 'mindmap-rel-summary';
    const summary = document.createElement('summary');
    summary.textContent = `Accessible edge list (${visibleEdges.length} visible)`;
    details.appendChild(summary);

    const ul = document.createElement('ul');
    ul.className = 'mindmap-rel-summary-list';
    for (const edge of visibleEdges) {
      const fromNode = model.nodesById.get(edge.fromId);
      const toNode = model.nodesById.get(edge.toId);
      if (!fromNode || !toNode) continue;
      const li = document.createElement('li');
      li.className = 'mindmap-rel-summary-item';

      const meta = document.createElement('span');
      meta.className = 'mindmap-rel-summary-meta';
      meta.append(
        makeBadge(RELATION_LABELS[edge.relation] || edge.relation.toUpperCase()),
        makeBadge(edge.provenance.toUpperCase(), getProvenanceTone(edge.provenance))
      );

      const fromBtn = document.createElement('button');
      fromBtn.type = 'button';
      fromBtn.className = 'mindmap-relation-link';
      fromBtn.textContent = fromNode.path || fromNode.name;
      fromBtn.addEventListener(
        'click',
        () => selectNode(fromNode.id, { revealInTree: true, focusTree: true }),
        { signal: viewAbort.signal }
      );

      const arrow = document.createElement('span');
      arrow.className = 'mindmap-meta-text';
      arrow.textContent = edge.relation === 'manifest-lockfile' || edge.relation === 'source-test' ? '↔' : '→';

      const toBtn = document.createElement('button');
      toBtn.type = 'button';
      toBtn.className = 'mindmap-relation-link';
      toBtn.textContent = toNode.path || toNode.name;
      toBtn.addEventListener(
        'click',
        () => selectNode(toNode.id, { revealInTree: true, focusTree: true }),
        { signal: viewAbort.signal }
      );

      const ev = document.createElement('span');
      ev.className = 'mindmap-relation-evidence';
      ev.textContent = edge.evidence;

      li.append(meta, fromBtn, arrow, toBtn, ev);
      ul.appendChild(li);
    }
    details.appendChild(ul);
    return details;
  }

  function renderRelPanelState({ badge, badgeTone = 'warning', message, visibleEdges = [], includeLegend = false }) {
    const prevSummaryOpen = Boolean(relPanel.querySelector('details.mindmap-rel-summary')?.open);
    relPanel.hidden = false;
    relPanel.replaceChildren();
    const row = document.createElement('div');
    row.className = 'mindmap-rel-status-row';
    if (badge) row.appendChild(makeBadge(badge, badgeTone));
    const msgEl = document.createElement('span');
    msgEl.className = 'mindmap-rel-status-text';
    msgEl.textContent = message;
    row.appendChild(msgEl);
    relPanel.appendChild(row);

    if (model.counts.isLowerBound) {
      const note = document.createElement('div');
      note.className = 'mindmap-rel-incomplete-note';
      note.textContent =
        'Incomplete tree: relationship overlays reflect only loaded/observed entries and may omit unloaded or truncated paths.';
      relPanel.appendChild(note);
    }

    if (includeLegend && visibleEdges.length > 0) {
      relPanel.appendChild(buildRelLegend(visibleEdges));
      const summaryDetails = buildRelSummaryDisclosure(visibleEdges);
      summaryDetails.open = prevSummaryOpen;
      relPanel.appendChild(summaryDetails);
    }
  }

  function syncRelationshipOverlay({ force = false } = {}) {
    if (!showRelationships || disposed) {
      relPanel.hidden = true;
      relPanel.replaceChildren();
      treeStage.classList.remove('has-edges-overlay');
      removeEdgesSvg();
      return;
    }

    if (container.closest?.('[role="tabpanel"]')?.hidden) {
      return;
    }

    if (!isDesktopViewport()) {
      treeStage.classList.remove('has-edges-overlay');
      removeEdgesSvg();
      renderRelPanelState({
        badge: '[DESKTOP_ONLY]',
        badgeTone: 'info',
        message:
          'Relationship overlays are available on desktop viewports (≥768px) to keep mobile trees readable. Use the Node Inspector below to browse verified related files.',
      });
      return;
    }

    if (lastVisibleRenderedIds.length > MAX_OVERLAY_VISIBLE_NODES) {
      treeStage.classList.remove('has-edges-overlay');
      removeEdgesSvg();
      renderRelPanelState({
        badge: '[OVERLAY_LIMIT_250]',
        badgeTone: 'warning',
        message: `Relationship overlays are paused because ${lastVisibleRenderedIds.length} nodes are currently visible (limit: ${MAX_OVERLAY_VISIBLE_NODES}). Collapse folders, filter by role, or search to view overlays.`,
      });
      return;
    }

    const visibleSet = new Set(lastVisibleRenderedIds);
    const visibleEdges = model.edges.filter(
      (e) =>
        visibleSet.has(e.fromId) &&
        visibleSet.has(e.toId) &&
        nodeElById.has(e.fromId) &&
        nodeElById.has(e.toId)
    );

    if (model.edges.length === 0) {
      treeStage.classList.remove('has-edges-overlay');
      removeEdgesSvg();
      renderRelPanelState({
        badge: '[NO_VERIFIED_EDGES]',
        badgeTone: 'default',
        message: 'No verified relationships were detected in this repository from available tree and parsed metadata.',
      });
      return;
    }

    if (visibleEdges.length === 0) {
      treeStage.classList.remove('has-edges-overlay');
      removeEdgesSvg();
      renderRelPanelState({
        badge: '[NO_VISIBLE_EDGES]',
        badgeTone: 'info',
        message: `${model.edges.length} verified ${model.edges.length === 1 ? 'relationship exists' : 'relationships exist'}, but both endpoints are not currently visible. Expand folders or adjust search/role filters.`,
      });
      return;
    }

    treeStage.classList.add('has-edges-overlay');

    const stageRect = treeStage.getBoundingClientRect();
    const useFallbackCoords = stageRect.width <= 0 || stageRect.height <= 0;
    const rowIndexById = new Map();
    if (useFallbackCoords) {
      for (let i = 0; i < lastVisibleRenderedIds.length; i += 1) {
        rowIndexById.set(lastVisibleRenderedIds[i], i);
      }
    }

    const stageWidth = useFallbackCoords
      ? FALLBACK_STAGE_WIDTH_PX
      : Math.max(OVERLAY_GUTTER_PX + 80, treeStage.scrollWidth || stageRect.width);
    const stageHeight = useFallbackCoords
      ? Math.max(FALLBACK_ROW_HEIGHT_PX, lastVisibleRenderedIds.length * FALLBACK_ROW_HEIGHT_PX)
      : Math.max(FALLBACK_ROW_HEIGHT_PX, treeStage.scrollHeight || stageRect.height);

    const anchorX = round1(Math.max(12, stageWidth - OVERLAY_GUTTER_PX + 6));
    const maxLaneSpan = Math.max(16, OVERLAY_GUTTER_PX - 16);
    const laneCount = Math.min(visibleEdges.length, 7);
    const laneStep = laneCount > 1 ? Math.min(11, maxLaneSpan / laneCount) : 0;

    const coords = visibleEdges.map((edge, idx) => {
      let y1;
      let y2;
      if (useFallbackCoords) {
        y1 = (rowIndexById.get(edge.fromId) ?? 0) * FALLBACK_ROW_HEIGHT_PX + FALLBACK_ROW_HEIGHT_PX / 2;
        y2 = (rowIndexById.get(edge.toId) ?? 0) * FALLBACK_ROW_HEIGHT_PX + FALLBACK_ROW_HEIGHT_PX / 2;
      } else {
        const fromRect = nodeElById.get(edge.fromId).getBoundingClientRect();
        const toRect = nodeElById.get(edge.toId).getBoundingClientRect();
        y1 = fromRect.top - stageRect.top + fromRect.height / 2;
        y2 = toRect.top - stageRect.top + toRect.height / 2;
      }
      const laneOffset = 10 + (idx % Math.max(1, laneCount)) * laneStep;
      const laneX = round1(Math.min(stageWidth - 6, anchorX + laneOffset));
      return { edge, y1: round1(y1), y2: round1(y2), laneX };
    });

    const hasSelectionEdge = visibleEdges.some((e) => e.fromId === selectedId || e.toId === selectedId);
    const signature = JSON.stringify({
      w: round1(stageWidth),
      h: round1(stageHeight),
      s: hasSelectionEdge ? selectedId : '',
      lb: model.counts.isLowerBound,
      e: coords.map((c) => [c.edge.id, c.y1, c.y2, c.laneX]),
    });

    if (!force && edgesSvgEl && signature === lastOverlaySignature) {
      return;
    }
    lastOverlaySignature = signature;

    renderRelPanelState({
      badge: `[RELATIONSHIPS: ${visibleEdges.length}]`,
      badgeTone: 'nominal',
      message: `Showing ${visibleEdges.length} of ${model.edges.length} verified ${model.edges.length === 1 ? 'relationship' : 'relationships'} between visible nodes.`,
      visibleEdges,
      includeLegend: true,
    });

    const svg = createSvgEl('svg', {
      class: 'mindmap-edges-svg',
      viewBox: `0 0 ${round1(stageWidth)} ${round1(stageHeight)}`,
      width: round1(stageWidth),
      height: round1(stageHeight),
      'aria-hidden': 'true',
      role: 'presentation',
      focusable: 'false',
      'data-edge-count': String(visibleEdges.length),
    });

    const parsedMarkerId = `${markerPrefix}-arrow-parsed`;
    const inferredMarkerId = `${markerPrefix}-dot-inferred`;
    const defs = createSvgEl('defs');
    const parsedMarker = createSvgEl('marker', {
      id: parsedMarkerId,
      viewBox: '0 0 8 8',
      refX: '7',
      refY: '4',
      markerWidth: '6',
      markerHeight: '6',
      orient: 'auto-start-reverse',
    });
    parsedMarker.appendChild(createSvgEl('path', { d: 'M 0 1 L 7 4 L 0 7 Z', class: 'mindmap-edge-marker-parsed' }));

    const inferredMarker = createSvgEl('marker', {
      id: inferredMarkerId,
      viewBox: '0 0 8 8',
      refX: '4',
      refY: '4',
      markerWidth: '5',
      markerHeight: '5',
    });
    inferredMarker.appendChild(createSvgEl('circle', { cx: '4', cy: '4', r: '2.5', class: 'mindmap-edge-marker-inferred' }));
    defs.append(parsedMarker, inferredMarker);
    svg.appendChild(defs);

    for (const { edge, y1, y2, laneX } of coords) {
      const isParsed = edge.provenance === 'parsed';
      const isTouch = hasSelectionEdge && (edge.fromId === selectedId || edge.toId === selectedId);
      const isBidirectional = edge.relation === 'manifest-lockfile' || edge.relation === 'source-test';
      const classes = [
        'mindmap-edge-path',
        isParsed ? 'is-parsed' : 'is-inferred',
        hasSelectionEdge ? (isTouch ? 'is-active' : 'is-dimmed') : '',
      ]
        .filter(Boolean)
        .join(' ');

      const attrs = {
        class: classes,
        d: `M ${anchorX} ${y1} H ${laneX} V ${y2} H ${anchorX}`,
        fill: 'none',
        'data-edge-id': edge.id,
        'data-from-id': edge.fromId,
        'data-to-id': edge.toId,
        'data-relation': edge.relation,
        'data-provenance': edge.provenance,
        'data-y1': String(y1),
        'data-y2': String(y2),
        'marker-end': isParsed ? `url(#${parsedMarkerId})` : `url(#${inferredMarkerId})`,
      };
      if (isBidirectional && !isParsed) {
        attrs['marker-start'] = `url(#${inferredMarkerId})`;
      }

      const path = createSvgEl('path', attrs);
      const title = createSvgEl('title');
      title.textContent = `${RELATION_LABELS[edge.relation] || edge.relation} (${edge.provenance}): ${edge.evidence}`;
      path.appendChild(title);
      svg.appendChild(path);
    }

    removeEdgesSvg();
    edgesSvgEl = svg;
    lastOverlaySignature = signature;
    treeStage.appendChild(svg);
  }

  function renderTree() {
    treeHost.replaceChildren();
    nodeElById.clear();
    lastVisibleRenderedIds = [];
    const filterDef = getActiveFilterDef();
    const hasSearch = Boolean(searchQuery);

    if (hasSearch && searchResult.totalMatches === 0) {
      const emptyBox = document.createElement('div');
      emptyBox.className = 'mindmap-empty-search';
      emptyBox.setAttribute('role', 'status');
      const badge = makeBadge('[NO_SEARCH_MATCHES]', 'warning');
      const msg = document.createElement('p');
      msg.textContent = `No files or directories matched "${searchQuery}".`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary btn-sm';
      btn.textContent = 'Clear Search';
      btn.addEventListener(
        'click',
        () => {
          searchInput.value = '';
          applySearch('');
          searchInput.focus();
        },
        { signal: viewAbort.signal }
      );
      emptyBox.append(badge, msg, btn);
      treeHost.appendChild(emptyBox);
      syncRelationshipOverlay();
      return;
    }

    let entries = [];
    if (hasSearch) {
      const searchExpanded = new Set([...expandedIds, ...searchResult.ancestorIds]);
      const allowed = new Set([model.rootId, ...searchResult.matchingIds, ...searchResult.ancestorIds]);
      const all = filterVisibleNodes(model, searchExpanded, 'all');
      entries = all
        .filter((e) => allowed.has(e.id))
        .map((e) => ({
          ...e,
          isMatch: searchResult.matchingIds.has(e.id),
          isExpanded: e.hasChildren && searchExpanded.has(e.id),
        }));
    } else {
      entries = buildCombinedVisibleEntries(model, expandedIds, filterDef);
    }

    const siblingGroups = computeSiblingMeta(entries);
    const renderedCountByParent = new Map();
    const skippedParents = new Set();
    const frag = document.createDocumentFragment();

    // Precompute matching/ancestor set for guaranteed visibility past 100-child window during search
    const guaranteedIds = hasSearch
      ? new Set([...searchResult.matchingIds, ...searchResult.ancestorIds])
      : null;

    // Track collapsed ancestors inside skipped window
    const hiddenAncestorIds = new Set();

    const visibleRenderedIds = [];
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      const { node } = entry;
      const pid = node.parentId;

      if (pid && hiddenAncestorIds.has(pid)) {
        hiddenAncestorIds.add(node.id);
        continue;
      }

      if (pid && !hasSearch) {
        const limit = childWindowByParentId.get(pid) || CHILD_WINDOW_STEP;
        const count = renderedCountByParent.get(pid) || 0;
        const totalSiblings = (siblingGroups.get(pid) || []).length;
        if (count >= limit && !(guaranteedIds && guaranteedIds.has(node.id))) {
          hiddenAncestorIds.add(node.id);
          if (!skippedParents.has(pid)) {
            skippedParents.add(pid);
            const remaining = totalSiblings - count;
            const parentNode = model.nodesById.get(pid);
            const moreBtn = document.createElement('button');
            moreBtn.type = 'button';
            moreBtn.className = 'btn btn-secondary btn-sm mindmap-show-more-btn';
            moreBtn.dataset.showMoreParent = pid;
            moreBtn.style.marginLeft = `${(parentNode ? parentNode.depth + 1 : 1) * 1.1 + 0.5}rem`;
            moreBtn.textContent = `SHOW ${Math.min(CHILD_WINDOW_STEP, remaining)} MORE (${remaining} remaining)`;
            moreBtn.addEventListener(
              'click',
              (ev) => {
                ev.stopPropagation();
                childWindowByParentId.set(pid, limit + CHILD_WINDOW_STEP);
                renderTree();
                announceLiveStatus(`Showing up to ${limit + CHILD_WINDOW_STEP} items in ${parentNode?.name || 'directory'}.`);
              },
              { signal: viewAbort.signal }
            );
            frag.appendChild(moreBtn);
          }
          continue;
        }
        renderedCountByParent.set(pid, count + 1);
      }

      visibleRenderedIds.push(node.id);

      const siblings = siblingGroups.get(pid ?? '__root__') || [];
      const posInSet = siblings.indexOf(entry) + 1;
      const isDirLike = node.kind === 'root' || node.kind === 'dir';
      const isSelected = selectedId === node.id;
      const isLoading = loadingDirIds.has(node.id);
      const dirErr = dirErrorsById.get(node.id) || null;

      const row = document.createElement('div');
      row.id = buildTreeItemId(node.id);
      row.className = `mindmap-tree-row${isSelected ? ' is-selected' : ''}${entry.isMatch ? ' is-search-match' : ''}`;
      row.setAttribute('role', 'treeitem');
      row.setAttribute('aria-level', String(node.depth + 1));
      row.setAttribute('aria-setsize', String(siblings.length || 1));
      row.setAttribute('aria-posinset', String(posInSet || 1));
      row.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      row.setAttribute('tabindex', focusedId === node.id ? '0' : '-1');
      if (isDirLike) {
        row.setAttribute('aria-expanded', entry.isExpanded ? 'true' : 'false');
      }
      row.dataset.nodeId = node.id;
      row.style.paddingLeft = `${node.depth * 1.1 + 0.5}rem`;

      const left = document.createElement('div');
      left.className = 'mindmap-row-main';

      if (isDirLike) {
        const toggleSpan = document.createElement('button');
        toggleSpan.type = 'button';
        toggleSpan.className = 'mindmap-toggle-btn';
        toggleSpan.tabIndex = -1;
        toggleSpan.setAttribute('aria-hidden', 'true');
        toggleSpan.textContent = isLoading ? '…' : entry.isExpanded ? '−' : '+';
        toggleSpan.addEventListener(
          'click',
          (ev) => {
            ev.stopPropagation();
            selectedId = node.id;
            toggleDirectory(node.id, { focusTree: true });
          },
          { signal: viewAbort.signal }
        );
        left.appendChild(toggleSpan);
      } else {
        const spacer = document.createElement('span');
        spacer.className = 'mindmap-leaf-spacer';
        spacer.setAttribute('aria-hidden', 'true');
        spacer.textContent = '·';
        left.appendChild(spacer);
      }

      const nameSpan = document.createElement('span');
      nameSpan.className = `mindmap-node-name${isDirLike ? ' is-dir' : ''}`;
      nameSpan.textContent = node.kind === 'dir' ? `${node.name}/` : node.name;
      left.appendChild(nameSpan);

      if (node.roleBadge && node.role !== 'root') {
        left.appendChild(
          makeBadge(node.roleBadge, node.provenance === 'parsed' ? 'nominal' : node.role === 'entry' ? 'info' : 'default')
        );
      }

      const right = document.createElement('div');
      right.className = 'mindmap-row-meta';
      if (isDirLike) {
        if (!node.childrenLoaded && node.childFileCount === null) {
          const unloaded = document.createElement('span');
          unloaded.className = 'mindmap-meta-text';
          unloaded.textContent = 'Expand to load';
          right.appendChild(unloaded);
        } else if (typeof node.childDirCount === 'number' || typeof node.childFileCount === 'number') {
          const countEl = document.createElement('span');
          countEl.className = 'mindmap-meta-text';
          const pfx = model.counts.isLowerBound && !node.childrenLoaded ? '≥' : '';
          countEl.textContent = `${pfx}${(node.childDirCount || 0) + (node.childFileCount || 0)}`;
          right.appendChild(countEl);
        }
      } else if (node.size !== null) {
        const sizeEl = document.createElement('span');
        sizeEl.className = 'mindmap-meta-text';
        sizeEl.textContent = formatFileSize(node.size);
        right.appendChild(sizeEl);
      }

      row.append(left, right);
      row.addEventListener(
        'click',
        () => {
          selectNode(node.id, { focusTree: true });
        },
        { signal: viewAbort.signal }
      );
      nodeElById.set(node.id, row);
      frag.appendChild(row);

      if (isLoading) {
        const loadRow = document.createElement('div');
        loadRow.className = 'mindmap-inline-state';
        loadRow.style.paddingLeft = `${(node.depth + 1) * 1.1 + 0.75}rem`;
        loadRow.textContent = `Loading ${node.name}...`;
        frag.appendChild(loadRow);
      } else if (dirErr) {
        const errRow = document.createElement('div');
        errRow.className = 'mindmap-inline-state mindmap-inline-error';
        errRow.setAttribute('role', 'status');
        errRow.style.paddingLeft = `${(node.depth + 1) * 1.1 + 0.75}rem`;
        const errMsg = document.createElement('span');
        errMsg.textContent = `[ERR_EXPAND_FOLDER] ${dirErr.message}`;
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'btn btn-secondary btn-sm';
        retryBtn.textContent = 'Retry';
        retryBtn.addEventListener(
          'click',
          (ev) => {
            ev.stopPropagation();
            expandDirectoryLazy(node);
          },
          { signal: viewAbort.signal }
        );
        errRow.append(errMsg, retryBtn);
        frag.appendChild(errRow);
      }
    }

    if (visibleRenderedIds.length > 0 && !visibleRenderedIds.includes(focusedId)) {
      focusedId = visibleRenderedIds[0];
    }

    treeHost.appendChild(frag);
    lastVisibleRenderedIds = visibleRenderedIds;
    if (visibleRenderedIds.length > 0) {
      const targetRow = nodeElById.get(focusedId);
      if (targetRow) {
        targetRow.setAttribute('tabindex', '0');
      }
    }
    syncRelationshipOverlay();
  }

  function renderInspector() {
    inspectorPane.replaceChildren();
    const node = selectedId ? model.nodesById.get(selectedId) : null;

    const head = document.createElement('div');
    head.className = 'mindmap-inspector-head';
    const title = document.createElement('h3');
    title.className = 'mindmap-inspector-title';
    title.textContent = 'NODE INSPECTOR';
    head.appendChild(title);

    if (node) {
      const deselectBtn = document.createElement('button');
      deselectBtn.type = 'button';
      deselectBtn.id = 'btn-mindmap-clear-selection';
      deselectBtn.className = 'btn btn-secondary btn-sm';
      deselectBtn.textContent = 'Clear';
      deselectBtn.addEventListener('click', () => selectNode(null), { signal: viewAbort.signal });
      head.appendChild(deselectBtn);
    }
    inspectorPane.appendChild(head);

    if (!node) {
      const empty = document.createElement('div');
      empty.className = 'mindmap-inspector-empty';
      empty.appendChild(makeBadge('[NO_NODE_SELECTED]'));
      const p = document.createElement('p');
      p.textContent = 'Select any file or directory in the tree to inspect its role, provenance, evidence, and verified relationships.';
      empty.appendChild(p);
      inspectorPane.appendChild(empty);
      return;
    }

    const nameBlock = document.createElement('div');
    nameBlock.className = 'mindmap-inspector-name';
    nameBlock.textContent = node.kind === 'dir' ? `${node.name}/` : node.name;
    inspectorPane.appendChild(nameBlock);

    const badgeRow = document.createElement('div');
    badgeRow.className = 'mindmap-inspector-badges';
    badgeRow.appendChild(makeBadge(getNodeKindLabel(node.kind)));
    badgeRow.appendChild(makeBadge(node.role.toUpperCase(), node.provenance === 'parsed' ? 'nominal' : 'info'));
    badgeRow.appendChild(makeBadge(node.provenance.toUpperCase(), getProvenanceTone(node.provenance)));
    inspectorPane.appendChild(badgeRow);

    const dl = document.createElement('dl');
    dl.className = 'mindmap-meta-dl';
    const addMeta = (k, v) => {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      dl.append(dt, dd);
    };
    addMeta('Path', node.path || '/ (repository root)');
    if (node.roleEvidence) {
      addMeta('Evidence', node.roleEvidence);
    }
    if (node.size !== null) {
      addMeta('Size', formatFileSize(node.size));
    }
    if (node.kind === 'root' || node.kind === 'dir') {
      const pfx = model.counts.isLowerBound && !node.childrenLoaded ? '≥ ' : '';
      addMeta(
        'Direct folders',
        typeof node.childDirCount === 'number' ? `${pfx}${node.childDirCount}` : 'Not loaded'
      );
      addMeta(
        'Direct files',
        typeof node.childFileCount === 'number' ? `${pfx}${node.childFileCount}` : 'Not loaded'
      );
      if (typeof node.subtreeFileCount === 'number') {
        addMeta(
          'Observed files (subtree)',
          `${model.counts.isLowerBound ? '≥ ' : ''}${node.subtreeFileCount}`
        );
      }
    }
    inspectorPane.appendChild(dl);

    const actions = document.createElement('div');
    actions.className = 'mindmap-inspector-actions';
    if (node.parentId && model.nodesById.has(node.parentId)) {
      const parentBtn = document.createElement('button');
      parentBtn.type = 'button';
      parentBtn.id = 'btn-mindmap-go-parent';
      parentBtn.className = 'btn btn-secondary btn-sm';
      parentBtn.textContent = '↑ Parent Directory';
      parentBtn.addEventListener(
        'click',
        () => selectNode(node.parentId, { revealInTree: true, focusTree: true }),
        { signal: viewAbort.signal }
      );
      actions.appendChild(parentBtn);
    }

    const safeUrl = safeNodeGithubUrl(node, owner, repo, defaultBranch);
    if (safeUrl) {
      const ghBtn = document.createElement('a');
      ghBtn.href = safeUrl;
      ghBtn.target = '_blank';
      ghBtn.rel = 'noopener noreferrer';
      ghBtn.className = 'btn btn-primary btn-sm';
      ghBtn.textContent = 'OPEN ON GITHUB ↗';
      actions.appendChild(ghBtn);
    }
    inspectorPane.appendChild(actions);

    // Verified relationships strictly supplied by builder edges
    const relatedEdges = model.edges.filter((e) => e.fromId === node.id || e.toId === node.id);
    const relBlock = document.createElement('div');
    relBlock.className = 'mindmap-relations-block';
    const relHeading = document.createElement('div');
    relHeading.className = 'mindmap-relations-heading';
    relHeading.textContent = `VERIFIED RELATED FILES (${relatedEdges.length})`;
    relBlock.appendChild(relHeading);

    if (relatedEdges.length === 0) {
      const none = document.createElement('p');
      none.className = 'mindmap-relations-empty';
      none.textContent = 'No verified relationships recorded for this node.';
      relBlock.appendChild(none);
    } else {
      const ul = document.createElement('ul');
      ul.className = 'mindmap-relations-list';
      for (const edge of relatedEdges) {
        const targetId = edge.fromId === node.id ? edge.toId : edge.fromId;
        const targetNode = model.nodesById.get(targetId);
        if (!targetNode) continue;

        const li = document.createElement('li');
        li.className = 'mindmap-relation-item';

        const relBadges = document.createElement('div');
        relBadges.className = 'mindmap-relation-badges';
        relBadges.appendChild(makeBadge(RELATION_LABELS[edge.relation] || edge.relation.toUpperCase()));
        relBadges.appendChild(makeBadge(edge.provenance.toUpperCase(), getProvenanceTone(edge.provenance)));

        const jumpBtn = document.createElement('button');
        jumpBtn.type = 'button';
        jumpBtn.className = 'mindmap-relation-link';
        jumpBtn.dataset.relatedNodeId = targetNode.id;
        jumpBtn.textContent = targetNode.path || targetNode.name;
        jumpBtn.addEventListener(
          'click',
          () => selectNode(targetNode.id, { revealInTree: true, focusTree: true }),
          { signal: viewAbort.signal }
        );

        const evEl = document.createElement('div');
        evEl.className = 'mindmap-relation-evidence';
        evEl.textContent = edge.evidence;

        li.append(relBadges, jumpBtn, evEl);
        ul.appendChild(li);
      }
      relBlock.appendChild(ul);
    }
    inspectorPane.appendChild(relBlock);
  }

  function renderAll() {
    renderTree();
    renderInspector();
  }

  function applySearch(rawValue) {
    searchQuery = String(rawValue || '').trim();
    clearSearchBtn.hidden = !searchQuery;
    if (!searchQuery) {
      searchResult = searchMindMap(model, '');
      const pfx = model.counts.isLowerBound ? '≥ ' : '';
      searchCountEl.textContent = `${pfx}${model.counts.observedFiles} files indexed`;
    } else {
      searchResult = runScopedSearch(searchQuery);
      searchCountEl.textContent = searchResult.truncated
        ? `${searchResult.matches.length} of ${searchResult.totalMatches} matches`
        : `${searchResult.totalMatches} ${searchResult.totalMatches === 1 ? 'match' : 'matches'}`;
      announceLiveStatus(`Found ${searchResult.totalMatches} mind map matches for ${searchQuery}.`);
    }
    renderTree();
  }

  searchInput.addEventListener(
    'input',
    () => {
      if (searchTimer !== null) clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        searchTimer = null;
        applySearch(searchInput.value);
      }, SEARCH_DEBOUNCE_MS);
    },
    { signal: viewAbort.signal }
  );

  clearSearchBtn.addEventListener(
    'click',
    () => {
      if (searchTimer !== null) {
        clearTimeout(searchTimer);
        searchTimer = null;
      }
      searchInput.value = '';
      applySearch('');
      searchInput.focus();
    },
    { signal: viewAbort.signal }
  );

  expandTopBtn.addEventListener(
    'click',
    () => {
      expandedIds.add(model.rootId);
      const rootChildren = model.childrenByParentId.get(model.rootId) || [];
      let count = 0;
      for (const cid of rootChildren) {
        const cNode = model.nodesById.get(cid);
        if (cNode?.kind === 'dir' && cNode.childrenLoaded) {
          expandedIds.add(cid);
          count += 1;
        }
      }
      renderTree();
      announceLiveStatus(
        count > 0
          ? `Expanded ${count} loaded top-level directories.`
          : 'Expanded repository root. Expand unloaded folders individually to fetch from GitHub.'
      );
    },
    { signal: viewAbort.signal }
  );

  collapseAllBtn.addEventListener(
    'click',
    () => {
      expandedIds = new Set([model.rootId]);
      focusedId = model.rootId;
      renderTree();
      announceLiveStatus('Collapsed all nested directories.');
    },
    { signal: viewAbort.signal }
  );

  // WAI-ARIA TreeView keyboard navigation
  treeHost.addEventListener(
    'keydown',
    (e) => {
      const targetRow = e.target.closest?.('[role="treeitem"]');
      if (!targetRow) return;
      const rows = Array.from(treeHost.querySelectorAll('[role="treeitem"]'));
      const idx = rows.indexOf(targetRow);
      if (idx === -1) return;
      const nodeId = targetRow.dataset.nodeId;
      const node = model.nodesById.get(nodeId);
      if (!node) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (idx + 1 < rows.length) focusTreeItemById(rows[idx + 1].dataset.nodeId);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (idx - 1 >= 0) focusTreeItemById(rows[idx - 1].dataset.nodeId);
      } else if (e.key === 'Home') {
        e.preventDefault();
        if (rows.length > 0) focusTreeItemById(rows[0].dataset.nodeId);
      } else if (e.key === 'End') {
        e.preventDefault();
        if (rows.length > 0) focusTreeItemById(rows[rows.length - 1].dataset.nodeId);
      } else if (e.key === 'ArrowRight') {
        if (node.kind === 'dir' || node.kind === 'root') {
          e.preventDefault();
          const visuallyExpanded =
            searchQuery || activeFilterId !== 'all'
              ? targetRow.getAttribute('aria-expanded') === 'true'
              : expandedIds.has(nodeId);
          if (!visuallyExpanded) {
            toggleDirectory(nodeId, { forceState: true, focusTree: true });
          } else if (idx + 1 < rows.length && model.nodesById.get(rows[idx + 1].dataset.nodeId)?.parentId === nodeId) {
            focusTreeItemById(rows[idx + 1].dataset.nodeId);
          }
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const visuallyExpanded =
          searchQuery || activeFilterId !== 'all'
            ? targetRow.getAttribute('aria-expanded') === 'true'
            : expandedIds.has(nodeId);
        if ((node.kind === 'dir' || node.kind === 'root') && visuallyExpanded && node.kind !== 'root') {
          if (searchQuery || activeFilterId !== 'all') {
            if (node.parentId) focusTreeItemById(node.parentId);
          } else {
            toggleDirectory(nodeId, { forceState: false, focusTree: true });
          }
        } else if (node.parentId) {
          focusTreeItemById(node.parentId);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        selectNode(nodeId, { focusTree: true });
      } else if (e.key === ' ') {
        e.preventDefault();
        selectedId = nodeId;
        if (node.kind === 'dir' || node.kind === 'root') {
          toggleDirectory(nodeId, { focusTree: true });
        } else {
          selectNode(nodeId, { focusTree: true });
        }
      }
    },
    { signal: viewAbort.signal }
  );

  renderAll();
  return cleanup;
}
