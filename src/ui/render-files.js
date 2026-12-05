/**
 * INDUSTRIAL MODERNIST FILE EXPLORER
 * High-density monospace table, sharp [+] / [-] folder toggles,
 * extension filter chips, entry node indicators, and lazy child directory expansion.
 */

import { formatFileSize, getFileIconInfo, escapeHtml, encodePathSegments } from '../core/formatters.js';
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
    expandToggle.textContent = '+';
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
      expandToggle.textContent = isExpanded ? '-' : '+';

      if (isExpanded) {
        childrenContainer.style.display = 'block';

        if (!isLoaded && !isLoading) {
          isLoading = true;
          childrenContainer.innerHTML = '';
          const loadingRow = document.createElement('div');
          loadingRow.className = 'file-row-item';
          loadingRow.style.paddingLeft = `${(level + 1) * 1.25 + 1}rem`;
          loadingRow.innerHTML =
            '<span class="text-muted" style="color: #666; font-size: 11px;">[FETCHING_CHILD_NODES...]</span>';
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
              '<span class="text-muted" style="color: #666; font-size: 11px;">[DIRECTORY_EMPTY]</span>';
            childrenContainer.appendChild(emptyRow);
          } else {
            const errRow = document.createElement('div');
            errRow.className = 'file-row-item';
            errRow.style.paddingLeft = `${(level + 1) * 1.25 + 1}rem`;
            errRow.innerHTML =
              '<span class="text-muted" style="color: #EF4444; font-size: 11px;">[ERR_FETCHING_CHILDREN — COLLAPSE & EXPAND OR RETRY]</span>';
            const retryBtn = document.createElement('button');
            retryBtn.type = 'button';
            retryBtn.className = 'btn btn-secondary btn-sm';
            retryBtn.textContent = '[RETRY]';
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
  { entries = [], owner, repo, defaultBranch = 'main', error = null, demoMode = false, treeEntries = [], treeTruncated = false, isEmptyRepo = false, signal }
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
      <span class="panel-id-label">MODULE // 06_FILE_EXPLORER</span>
      <span class="badge-tag">[DIRS: ${dirCount}]</span>
      <span class="badge-tag">[FILES: ${fileCount}]</span>
      ${treeTruncated ? '<span class="badge-tag badge-tag-warning">[TREE_TRUNCATED]</span>' : ''}
    </div>
    <div class="panel-header-right">
      <a href="https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tree/${encodePathSegments(defaultBranch)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">
        RAW_TREE ↗
      </a>
    </div>
  `;
  panel.appendChild(header);

  // Search filter bar
  const filterBar = document.createElement('div');
  filterBar.className = 'file-filter-bar';

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'matrix-search-input';
  searchInput.placeholder = 'FILTER_FILENAME...';
  searchInput.setAttribute('aria-label', 'Filter root files by name or extension');

  const countDisplay = document.createElement('span');
  countDisplay.className = 'text-dim';
  countDisplay.style.fontFamily = 'var(--font-mono)';
  countDisplay.style.fontSize = '11px';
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
    errorBox.innerHTML = `
      <div class="error-headline">[ERR_FETCH_TREE]</div>
      <div class="error-log-stream">${escapeHtml(error.message || 'Could not load root directory entries from GitHub.')}</div>
    `;
    panel.appendChild(errorBox);
  } else if (entries.length === 0) {
    const emptyBox = document.createElement('div');
    emptyBox.className = 'radar-telemetry-error';
    emptyBox.innerHTML = `
      <div class="error-headline">${isEmptyRepo ? '[EMPTY_REPOSITORY]' : '[ROOT_DIRECTORY_EMPTY]'}</div>
      <p style="color: #737373; font-size: 13px;">${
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

    panel.appendChild(rowsContainer);
  }

  container.appendChild(panel);
}
