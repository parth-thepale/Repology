/**
 * INDUSTRIAL MODERNIST FILE EXPLORER
 * High-density monospace table, sharp [+] / [-] folder toggles,
 * extension filter chips, entry node indicators, and lazy child directory expansion.
 */

import { formatFileSize, getFileIconInfo, escapeHtml, encodePathSegments, announceLiveStatus } from '../core/formatters.js';
import { getRepoContents } from '../services/repository-service.js';

/**
 * Creates a technical file or directory row.
 * @param {import('../core/detect-project.js').RootFileEntry} entry
 * @param {string} owner
 * @param {string} repo
 * @param {string} defaultBranch
 * @param {number} [level=0]
 * @returns {HTMLElement}
 */
function createFileRow(entry, owner, repo, defaultBranch, level = 0, options = {}) {
  const { demoMode = false, treeEntries = [], treeTruncated = false, signal } = options;
  const row = document.createElement('div');
  row.className = 'file-row-item';
  row.style.paddingLeft = `${level * 1.25 + 1}rem`;
  row.dataset.name = entry.name.toLowerCase();

  const iconInfo = getFileIconInfo(entry);

  const leftGroup = document.createElement('div');
  leftGroup.className = 'file-item-left';

  let expandToggle = null;
  if (entry.type === 'dir') {
    expandToggle = document.createElement('button');
    expandToggle.type = 'button';
    expandToggle.className = 'folder-tree-toggle';
    expandToggle.setAttribute('aria-expanded', 'false');
    expandToggle.setAttribute('aria-label', `Expand folder ${entry.name}`);
    expandToggle.innerHTML = '<span aria-hidden="true">+</span>';
    leftGroup.appendChild(expandToggle);
  } else {
    const spacer = document.createElement('span');
    spacer.className = 'file-spacer';
    leftGroup.appendChild(spacer);
  }

  const link = document.createElement('a');
  link.className = 'file-item-name';
  link.textContent = entry.type === 'dir' ? `${entry.name}/` : entry.name;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';

  const basePath = entry.path || entry.name;
  const githubType = entry.type === 'dir' ? 'tree' : 'blob';
  link.href = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${githubType}/${encodePathSegments(defaultBranch)}/${encodePathSegments(basePath)}`;
  leftGroup.appendChild(link);

  const isEntryPoint = [
    'index.js',
    'index.ts',
    'main.js',
    'main.ts',
    'main.py',
    'main.rs',
    'main.go',
    'app.py',
    'src',
    'packages',
  ].includes(entry.name.toLowerCase());

  if (isEntryPoint) {
    const entryBadge = document.createElement('span');
    entryBadge.className = 'badge-tag badge-tag-nominal';
    entryBadge.style.fontSize = '9px';
    entryBadge.style.padding = '0 0.3rem';
    entryBadge.style.marginLeft = '0.35rem';
    entryBadge.textContent = '[ENTRY_NODE]';
    leftGroup.appendChild(entryBadge);
  }

  row.appendChild(leftGroup);

  const rightGroup = document.createElement('div');
  rightGroup.className = 'file-item-right';

  const badge = document.createElement('span');
  badge.className = 'badge-tag';
  badge.textContent = `[${iconInfo.label.toUpperCase().replace(/\s+/g, '_')}]`;
  rightGroup.appendChild(badge);

  const sizeEl = document.createElement('span');
  sizeEl.className = 'file-size-val';
  sizeEl.textContent = entry.type === 'dir' ? '—' : formatFileSize(entry.size);
  rightGroup.appendChild(sizeEl);

  row.appendChild(rightGroup);

  // Lazy directory expansion container
  if (entry.type === 'dir') {
    const childrenContainer = document.createElement('div');
    childrenContainer.className = 'folder-children-stack';
    childrenContainer.style.display = 'none';

    let isLoaded = false;
    let isLoading = false;
    let isExpanded = false;

    expandToggle.addEventListener('click', async (e) => {
      e.stopPropagation();
      isExpanded = !isExpanded;
      expandToggle.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
      expandToggle.setAttribute(
        'aria-label',
        isExpanded ? `Collapse folder ${entry.name}` : `Expand folder ${entry.name}`
      );
      expandToggle.innerHTML = `<span aria-hidden="true">${isExpanded ? '−' : '+'}</span>`;
      wrapper.dataset.expanded = isExpanded ? 'true' : 'false';
      wrapper.classList.toggle('is-expanded', isExpanded);
      row.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');

      if (isExpanded) {
        childrenContainer.style.display = 'block';

        if (!isLoaded && !isLoading) {
          isLoading = true;
          childrenContainer.innerHTML = '';
          const loadingRow = document.createElement('div');
          loadingRow.className = 'file-row-item';
          loadingRow.style.paddingLeft = `${(level + 1) * 1.25 + 1}rem`;
          loadingRow.innerHTML =
            '<span class="text-muted" style="font-size: 12px;">Loading folder contents...</span>';
          childrenContainer.appendChild(loadingRow);

          const res = await getRepoContents(owner, repo, defaultBranch, basePath, {
            demoMode,
            treeEntries,
            treeTruncated,
            ...(signal ? { signal } : {}),
          });
          childrenContainer.innerHTML = '';
          isLoading = false;

          if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
            isLoaded = true;
            const sortedChildren = [...res.data].sort((a, b) => {
              if (a.type === 'dir' && b.type !== 'dir') return -1;
              if (a.type !== 'dir' && b.type === 'dir') return 1;
              return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
            });

            sortedChildren.forEach((child) => {
              childrenContainer.appendChild(
                createFileRow(child, owner, repo, defaultBranch, level + 1, options)
              );
            });
          } else if (res.ok && Array.isArray(res.data) && res.data.length === 0) {
            isLoaded = true;
            const emptyRow = document.createElement('div');
            emptyRow.className = 'file-row-item';
            emptyRow.style.paddingLeft = `${(level + 1) * 1.25 + 1}rem`;
            emptyRow.innerHTML =
              '<span class="text-muted" style="font-size: 12px;">Empty directory</span>';
            childrenContainer.appendChild(emptyRow);
          } else {
            const errRow = document.createElement('div');
            errRow.className = 'file-row-item';
            errRow.style.paddingLeft = `${(level + 1) * 1.25 + 1}rem`;
            const errMsg = res?.error?.message || 'Could not load folder contents.';
            errRow.innerHTML =
              `<span style="color: var(--color-critical); font-size: 12px;">[ERR_FETCHING_CHILDREN] ${escapeHtml(errMsg)}</span>`;
            const retryBtn = document.createElement('button');
            retryBtn.type = 'button';
            retryBtn.className = 'btn btn-secondary btn-sm';
            retryBtn.textContent = 'Retry';
            retryBtn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              isExpanded = false;
              expandToggle.click();
            });
            errRow.appendChild(retryBtn);
            childrenContainer.appendChild(errRow);
          }
        }
      } else {
        childrenContainer.style.display = 'none';
      }
    });

    const wrapper = document.createElement('div');
    wrapper.className = 'file-folder-wrapper';
    wrapper.dataset.expanded = 'false';
    wrapper.appendChild(row);
    wrapper.appendChild(childrenContainer);
    return wrapper;
  }

  return row;
}

/**
 * @param {HTMLElement} container
 * @param {Object} params
 * @param {import('../core/detect-project.js').RootFileEntry[]} params.entries
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {string} [params.defaultBranch='main']
 * @param {import('../services/github-api.js').ApiError | null} [params.error]
 */
export function renderFiles(
  container,
  {
    entries = [],
    owner,
    repo,
    defaultBranch = 'main',
    error = null,
    treeError = null,
    demoMode = false,
    treeEntries = [],
    treeTruncated = false,
    isEmptyRepo = false,
    onRetryRefresh = null,
    signal,
  }
) {
  container.innerHTML = '';

  const panel = document.createElement('div');
  panel.className = 'file-matrix-container';

  const dirCount = entries.filter((e) => e.type === 'dir').length;
  const fileCount = entries.filter((e) => e.type !== 'dir').length;

  // Header Bar
  const header = document.createElement('div');
  header.className = 'panel-header-bar';
  header.innerHTML = `
    <div class="panel-header-left">
      <span class="panel-id-label">File Explorer</span>
      <span class="badge-tag">${dirCount} folders</span>
      <span class="badge-tag">${fileCount} files</span>
      ${treeTruncated ? '<span class="badge-tag badge-tag-warning">Tree Truncated</span>' : ''}
      ${!treeTruncated && treeError ? '<span class="badge-tag badge-tag-warning">Root Only</span>' : ''}
    </div>
    <div class="panel-header-right">
      <button type="button" id="btn-collapse-all-folders" class="btn btn-secondary btn-sm">Collapse Folders</button>
      <a href="https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tree/${encodePathSegments(defaultBranch)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">
        Open Tree on GitHub <span aria-hidden="true">↗</span>
      </a>
    </div>
  `;
  panel.appendChild(header);

  // Distinct Incomplete Tree Notice (Truncated tree or Recursive tree API failure with root fallback)
  if (!error && (treeTruncated || treeError)) {
    const incompleteBanner = document.createElement('div');
    incompleteBanner.className = 'incomplete-tree-banner';
    incompleteBanner.setAttribute('role', 'status');
    incompleteBanner.innerHTML = `
      <span class="badge-tag badge-tag-warning">[${treeTruncated ? 'INCOMPLETE_TREE // TRUNCATED' : 'INCOMPLETE_TREE // ROOT_ONLY'}]</span>
      <span>${
        treeTruncated
          ? 'GitHub truncated the recursive file tree due to repository size. Root entries are listed below; expand individual folders to fetch nested paths on demand.'
          : `Recursive file tree could not be retrieved (${escapeHtml(treeError.message || 'API error')}). Showing root-level directory entries only; expand folders to fetch children.`
      }</span>
    `;
    if (treeError && typeof onRetryRefresh === 'function') {
      const retryBannerBtn = document.createElement('button');
      retryBannerBtn.type = 'button';
      retryBannerBtn.id = 'btn-retry-tree';
      retryBannerBtn.className = 'btn btn-secondary btn-sm';
      retryBannerBtn.textContent = 'RETRY_FULL_TREE ↻';
      retryBannerBtn.addEventListener('click', onRetryRefresh);
      incompleteBanner.appendChild(retryBannerBtn);
    }
    panel.appendChild(incompleteBanner);
  }

  // Search filter bar
  const filterBar = document.createElement('div');
  filterBar.className = 'file-filter-bar';

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'matrix-search-input';
  searchInput.placeholder = 'Filter files by name or extension...';
  searchInput.setAttribute('aria-label', 'Filter root files by name or extension');

  const countDisplay = document.createElement('span');
  countDisplay.className = 'text-dim';
  countDisplay.style.fontFamily = 'var(--font-mono)';
  countDisplay.style.fontSize = '12px';
  countDisplay.textContent = `${entries.length} / ${entries.length} NODES`;

  const rowsContainer = document.createElement('div');
  rowsContainer.className = 'file-rows-stack';

  // Compute extension counts
  const extCounts = {};
  entries.forEach((e) => {
    if (e.type !== 'dir') {
      const match = e.name.match(/\.([a-z0-9_-]+)$/i);
      const ext = match ? `.${match[1].toLowerCase()}` : 'no-ext';
      extCounts[ext] = (extCounts[ext] || 0) + 1;
    }
  });

  const topExts = Object.entries(extCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);

  const chipsContainer = document.createElement('div');
  chipsContainer.className = 'file-ext-chips';
  chipsContainer.style.display = 'flex';
  chipsContainer.style.alignItems = 'center';
  chipsContainer.style.gap = '0.35rem';
  chipsContainer.style.flexWrap = 'wrap';

  topExts.forEach(([ext, count]) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'preset-chip';
    chip.style.fontSize = '10px';
    chip.style.height = '24px';
    chip.style.padding = '0 0.45rem';
    chip.textContent = `${ext} (${count})`;
    chip.title = `Filter by ${ext}`;
    chip.addEventListener('click', () => {
      searchInput.value = ext === 'no-ext' ? '' : ext;
      searchInput.dispatchEvent(new Event('input'));
    });
    chipsContainer.appendChild(chip);
  });

  searchInput.addEventListener('input', (e) => {
    const term = e.target.value.toLowerCase().trim();
    const rootChildren = Array.from(rowsContainer.children);
    let visible = 0;
    rootChildren.forEach((node) => {
      const row = node.classList.contains('file-folder-wrapper')
        ? node.querySelector(':scope > .file-row-item')
        : node;
      if (!row) return;
      const name = row.dataset.name || '';
      const matches = !term || name.includes(term);
      row.style.display = matches ? 'flex' : 'none';
      if (node.classList.contains('file-folder-wrapper')) {
        const sub = node.querySelector(':scope > .folder-children-stack');
        if (sub) {
          const toggle = row.querySelector('.folder-tree-toggle');
          const expanded = toggle?.getAttribute('aria-expanded') === 'true';
          sub.style.display = matches && expanded ? 'block' : 'none';
        }
      }
      if (matches) visible++;
    });
    countDisplay.textContent = `${visible} / ${entries.length} NODES`;
  });

  filterBar.appendChild(searchInput);
  if (topExts.length > 0) {
    filterBar.appendChild(chipsContainer);
  }
  filterBar.appendChild(countDisplay);
  panel.appendChild(filterBar);

  if (error) {
    const errorBox = document.createElement('div');
    errorBox.className = 'radar-telemetry-error';
    const treeErrBadge =
      error.kind === 'rate-limit'
        ? 'ERR_TREE_RATE_LIMITED'
        : error.kind === 'network'
        ? 'ERR_TREE_NETWORK_FAILURE'
        : error.kind === 'server'
        ? 'ERR_TREE_GITHUB_UNAVAILABLE'
        : 'ERR_FETCH_TREE';
    errorBox.innerHTML = `
      <div class="error-badge-row"><span class="badge-tag badge-tag-critical">[${escapeHtml(treeErrBadge)}]</span></div>
      <div class="error-headline">Incomplete Repository Tree</div>
      <div class="error-log-stream">${escapeHtml(error.message || 'Could not load root directory entries from GitHub.')}</div>
    `;
    if (typeof onRetryRefresh === 'function') {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.id = 'btn-retry-tree';
      retryBtn.className = 'btn btn-primary btn-sm';
      retryBtn.textContent = 'RETRY_TREE_FETCH ↵';
      retryBtn.addEventListener('click', onRetryRefresh);
      errorBox.appendChild(retryBtn);
    }
    panel.appendChild(errorBox);
  } else if (entries.length === 0) {
    const emptyBox = document.createElement('div');
    emptyBox.className = 'radar-telemetry-error';
    emptyBox.innerHTML = `
      <div class="error-headline">${isEmptyRepo ? 'Empty Repository' : 'Root Directory Empty'}</div>
      <p style="color: var(--text-muted); font-size: 13px;">${
        isEmptyRepo
          ? 'This repository has no commits or files yet.'
          : 'No files returned from GitHub API for this repository root.'
      }</p>
    `;
    panel.appendChild(emptyBox);
  } else {
    // Sort directories first, then alphabetical
    const sorted = [...entries].sort((a, b) => {
      if (a.type === 'dir' && b.type !== 'dir') return -1;
      if (a.type !== 'dir' && b.type === 'dir') return 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });

    sorted.forEach((entry) => {
      rowsContainer.appendChild(
        createFileRow(entry, owner, repo, defaultBranch, 0, {
          demoMode,
          treeEntries,
          treeTruncated,
          signal,
        })
      );
    });

    const treeDrawer = document.createElement('details');
    treeDrawer.className = 'file-tree-drawer';
    treeDrawer.open = true;
    const treeSummary = document.createElement('summary');
    treeSummary.className = 'file-tree-drawer-summary';
    treeSummary.textContent = `File tree (${entries.length} root entries)`;
    treeDrawer.appendChild(treeSummary);
    treeDrawer.appendChild(rowsContainer);
    panel.appendChild(treeDrawer);

    header.querySelector('#btn-collapse-all-folders')?.addEventListener('click', () => {
      const expanded = rowsContainer.querySelectorAll('.folder-tree-toggle[aria-expanded="true"]');
      expanded.forEach((toggle) => {
        toggle.click();
      });
      announceLiveStatus(`Collapsed ${expanded.length} expanded folders.`);
    });
  }

  container.appendChild(panel);
}
