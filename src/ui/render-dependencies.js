/**
 * INDUSTRIAL MODERNIST DEPENDENCY & SUPPLY CHAIN AUDIT
 * Renders module 07 // DEPENDENCIES
 * Technology signature bento, categorized ecosystem breakdown, and searchable dependency registry.
 */

import { escapeHtml, sanitizeExternalUrl, buildGithubFileUrl } from '../core/formatters.js';

/**
 * Render the Dependency & Supply Chain module into the provided panel container.
 * @param {HTMLElement} container
 * @param {object} params
 * @param {object} params.depData - Output from dependency-scanner.js
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {string} [params.defaultBranch='main']
 */
export function renderDependencies(
  container,
  {
    depData,
    owner,
    repo,
    defaultBranch = 'main',
    detection = null,
    manifestError = null,
    manifestSkippedReason = null,
    onRetryRefresh = null,
  }
) {
  container.innerHTML = '';

  const {
    hasManifest = false,
    manifestType = 'package.json',
    totalCount = 0,
    prodCount = 0,
    devCount = 0,
    peerCount = 0,
    signatures = {},
    signatureEvidence = {},
    categories = {},
    allDependencies = [],
  } = depData || {};

  const depConsole = document.createElement('div');
  depConsole.className = 'dep-console';

  const manifestFile = manifestType && !manifestType.startsWith('malformed_') ? manifestType : detection?.manifests?.[0] || '';
  const manifestUrl =
    manifestFile && owner && repo ? buildGithubFileUrl(owner, repo, defaultBranch, manifestFile) : '';

  // 1. Panel Header Bar
  const headerBar = document.createElement('div');
  headerBar.className = 'panel-header-bar';
  headerBar.innerHTML = `
    <div class="panel-header-left">
      <span class="panel-id-label">Dependencies & Supply Chain</span>
      ${
        hasManifest
          ? `<span class="badge-tag badge-tag-nominal">Parsed: ${escapeHtml(manifestType)}</span>`
          : '<span class="badge-tag">No manifest detected</span>'
      }
      <span class="badge-tag badge-tag-nominal">Total: ${totalCount}</span>
      <span class="badge-tag">Prod: ${prodCount}</span>
      <span class="badge-tag">Dev: ${devCount}</span>
      ${peerCount > 0 ? `<span class="badge-tag">Peer: ${peerCount}</span>` : ''}
    </div>
    <div class="panel-header-right">
      ${
        manifestUrl
          ? `<a href="${escapeHtml(sanitizeExternalUrl(manifestUrl))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">Open ${escapeHtml(manifestType)} <span aria-hidden="true">↗</span></a>`
          : ''
      }
    </div>
  `;
  depConsole.appendChild(headerBar);

  if (!hasManifest || totalCount === 0) {
    const manifestUnavailable = Boolean(
      (manifestError || manifestSkippedReason) && ((detection?.manifests?.length || 0) > 0 || !hasManifest)
    );
    const detectedManifestList = (detection?.manifests || [])
      .slice(0, 4)
      .map((m) => {
        const url = owner && repo ? buildGithubFileUrl(owner, repo, defaultBranch, m) : '';
        return url
          ? `<a href="${escapeHtml(sanitizeExternalUrl(url))}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(m)}</code> ↗</a>`
          : `<code>${escapeHtml(m)}</code>`;
      })
      .join(', ');

    const emptyState = document.createElement('div');
    emptyState.className = 'dep-empty-state';
    if (manifestUnavailable) {
      emptyState.innerHTML = `
        <div class="dep-empty-icon" aria-hidden="true">⚠</div>
        <div class="dep-empty-title">Dependencies could not be loaded</div>
        <p class="dep-empty-desc">
          ${detectedManifestList ? `Found a package file (${detectedManifestList}), but could not load its contents. ` : ''}
          ${escapeHtml(manifestSkippedReason || manifestError?.message || 'GitHub did not return the package file.')}
        </p>
        ${
          typeof onRetryRefresh === 'function'
            ? '<div style="margin-top:0.75rem;"><button type="button" class="btn btn-secondary btn-sm" id="btn-retry-deps">Retry Full Analysis</button></div>'
            : ''
        }
      `;
      const retryBtn = emptyState.querySelector('#btn-retry-deps');
      if (retryBtn && typeof onRetryRefresh === 'function') {
        retryBtn.addEventListener('click', () => {
          retryBtn.disabled = true;
          retryBtn.textContent = 'Retrying...';
          onRetryRefresh();
        });
      }
    } else {
      emptyState.innerHTML = `
        <div class="dep-empty-icon" aria-hidden="true">○</div>
        <div class="dep-empty-title">No packages found</div>
        <p class="dep-empty-desc">
          ${
            hasManifest
              ? `Found <code>${escapeHtml(manifestType)}</code>, but no external packages were listed in it.`
              : 'No supported package list (manifest file like <code>package.json</code>, <code>requirements.txt</code>, <code>pyproject.toml</code>, <code>go.mod</code>, or <code>Cargo.toml</code>) was found in the top folder.'
          }
        </p>
      `;
    }
    depConsole.appendChild(emptyState);
    container.appendChild(depConsole);
    return;
  }

  // Provenance strip distinguishing inferred signatures from parsed manifest table
  const provStrip = document.createElement('div');
  provStrip.className = 'safety-strip';
  provStrip.style.flexWrap = 'wrap';
  provStrip.innerHTML = `
    <span class="badge-tag badge-tag-nominal">From files</span>
    <span>Package names and versions are read directly from ${
      manifestUrl
        ? `<a href="${escapeHtml(sanitizeExternalUrl(manifestUrl))}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(manifestType)}</code> ↗</a>`
        : `<code>${escapeHtml(manifestType)}</code>`
    } (the project's dependency list).</span>
    <span class="badge-tag badge-tag-info">Estimated</span>
    <span>Framework and tool categories are guessed from package names.</span>
  `;
  depConsole.appendChild(provStrip);

  // 2. Technology Signatures Bento Grid
  const formatSigEvidence = (ev, fallback) => {
    const pkgName = ev?.matchedPackage || ev?.package;
    if (!pkgName) return `<div class="dep-sig-evidence">${escapeHtml(fallback)}</div>`;
    const section = ev?.section || ev?.sourceSection;
    const srcUrl = owner && repo && ev.manifestFile ? buildGithubFileUrl(owner, repo, defaultBranch, ev.manifestFile) : '';
    const srcText = section ? `${ev.manifestFile} -> ${section}` : ev.manifestFile;
    return `<div class="dep-sig-evidence">Matched <code>${escapeHtml(pkgName)}</code> in ${
      srcUrl
        ? `<a href="${escapeHtml(sanitizeExternalUrl(srcUrl))}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(srcText)}</code> ↗</a>`
        : `<code>${escapeHtml(srcText)}</code>`
    }</div>`;
  };

  const signaturesGrid = document.createElement('div');
  signaturesGrid.className = 'dep-signatures-grid';
  signaturesGrid.innerHTML = `
    <div class="dep-sig-card">
      <div class="dep-sig-label">Framework (estimated)</div>
      <div class="dep-sig-val ${signatures.framework ? 'text-primary' : 'text-muted'}">
        ${escapeHtml(signatures.framework || 'Vanilla / Library')}
      </div>
      ${formatSigEvidence(signatureEvidence.framework, 'No signature framework package matched')}
    </div>
    <div class="dep-sig-card">
      <div class="dep-sig-label">Build Tool / Bundler (estimated)</div>
      <div class="dep-sig-val ${signatures.bundler ? 'text-primary' : 'text-muted'}">
        ${escapeHtml(signatures.bundler || 'Standard / Unbundled')}
      </div>
      ${formatSigEvidence(signatureEvidence.bundler, 'No explicit bundler package matched')}
    </div>
    <div class="dep-sig-card">
      <div class="dep-sig-label">Test Tool (estimated)</div>
      <div class="dep-sig-val ${signatures.testRunner ? 'text-primary' : 'text-muted'}">
        ${escapeHtml(signatures.testRunner || 'None declared')}
      </div>
      ${formatSigEvidence(signatureEvidence.testRunner, 'No test framework package matched')}
    </div>
    <div class="dep-sig-card">
      <div class="dep-sig-label">Styling (estimated)</div>
      <div class="dep-sig-val ${signatures.styling ? 'text-primary' : 'text-muted'}">
        ${escapeHtml(signatures.styling || 'Standard CSS / None')}
      </div>
      ${formatSigEvidence(signatureEvidence.styling, 'No utility/CSS-in-JS package matched')}
    </div>
  `;
  depConsole.appendChild(signaturesGrid);

  // 3. Categorized Clusters
  const clustersWrapper = document.createElement('div');
  clustersWrapper.className = 'dep-clusters-grid';

  const clusterKeys = ['frameworks', 'build', 'testing', 'data', 'styling'];
  clusterKeys.forEach((catKey) => {
    const cat = categories[catKey];
    if (!cat || cat.packages.length === 0) return;

    const clusterCard = document.createElement('div');
    clusterCard.className = 'dep-cluster-card';
    clusterCard.innerHTML = `
      <div class="dep-cluster-header">
        <span class="dep-cluster-title">${escapeHtml(cat.label)}</span>
        <span class="badge-tag ${escapeHtml(cat.badge)}">[${cat.packages.length}]</span>
      </div>
      <div class="dep-cluster-tags">
        ${cat.packages
          .map(
            (p) => {
              const pkgHref = p.npmUrl || `https://www.npmjs.com/package/${String(p.name).split('/').map(encodeURIComponent).join('/')}`;
              const sourceHint = p.manifestFile ? `${p.manifestFile}${p.sourceSection ? ` -> ${p.sourceSection}` : ''}` : '';
              return `
          <a href="${escapeHtml(sanitizeExternalUrl(pkgHref))}" target="_blank" rel="noopener noreferrer" class="dep-pkg-chip" title="${escapeHtml(p.name)}@${escapeHtml(p.version)}${sourceHint ? ` (${escapeHtml(sourceHint)})` : ''}">
            <span class="pkg-name">${escapeHtml(p.name)}</span>
            <span class="pkg-ver">${escapeHtml(p.version)}</span>
            ${p.isDev ? '<span class="pkg-scope-tag">DEV</span>' : ''}
          </a>
        `;
            }
          )
          .join('')}
      </div>
    `;
    clustersWrapper.appendChild(clusterCard);
  });

  if (clustersWrapper.children.length > 0) {
    depConsole.appendChild(clustersWrapper);
  }

  // 4. Interactive Search & All Dependencies Table
  const tableSection = document.createElement('div');
  tableSection.className = 'dep-table-section';

  const tableHeader = document.createElement('div');
  tableHeader.className = 'dep-table-header-row';
  tableHeader.innerHTML = `
    <div class="dep-table-title-group">
      <span class="dep-table-title">All packages</span>
      <span class="badge-tag">${allDependencies.length} total</span>
    </div>
    <div class="dep-search-box">
      <input
        type="search"
        id="dep-search-input"
        class="dep-search-input"
        placeholder="Filter packages (e.g. react, vite, test)..."
        aria-label="Filter dependencies by package name"
      />
    </div>
  `;
  tableSection.appendChild(tableHeader);

  const tableWrapper = document.createElement('div');
  tableWrapper.className = 'dep-table-wrapper';

  const table = document.createElement('table');
  table.className = 'dep-matrix-table';
  table.innerHTML = `
    <thead>
      <tr>
        <th>Package</th>
        <th>Version</th>
        <th>Used for</th>
        <th>Declared in</th>
        <th style="text-align: right;">Registry</th>
      </tr>
    </thead>
    <tbody id="dep-table-body">
      ${allDependencies
        .map(
          (dep) => {
            const depManifest = dep.manifestFile || manifestFile || 'manifest';
            const depSourceLabel = dep.sourceSection ? `${depManifest} -> ${dep.sourceSection}` : depManifest;
            const depManifestUrl = owner && repo && dep.manifestFile ? buildGithubFileUrl(owner, repo, defaultBranch, dep.manifestFile) : manifestUrl;
            const scopeLabel = dep.type === 'prod' ? 'Runtime' : dep.type === 'dev' ? 'Dev' : dep.type === 'peer' ? 'Peer' : String(dep.type);
            return `
        <tr data-name="${escapeHtml(dep.name.toLowerCase())}">
          <td class="dep-name-cell">
            <a href="${escapeHtml(sanitizeExternalUrl(dep.npmUrl))}" target="_blank" rel="noopener noreferrer" class="dep-registry-link">
              <code>${escapeHtml(dep.name)}</code> ↗
            </a>
          </td>
          <td class="dep-version-cell">
            <code>${escapeHtml(dep.version)}</code>
          </td>
          <td>
            <span class="badge-tag ${dep.type === 'prod' ? 'badge-tag-nominal' : 'badge-tag'}">
              ${escapeHtml(scopeLabel)}
            </span>
          </td>
          <td class="dep-source-cell">
            ${
              depManifestUrl
                ? `<a href="${escapeHtml(sanitizeExternalUrl(depManifestUrl))}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(depSourceLabel)}</code> ↗</a>`
                : `<code>${escapeHtml(depSourceLabel)}</code>`
            }
          </td>
          <td style="text-align: right;">
            <span class="text-muted">${escapeHtml(dep.registry || 'npmjs.com')}</span>
          </td>
        </tr>
      `;
          }
        )
        .join('')}
    </tbody>
  `;
  tableWrapper.appendChild(table);
  tableSection.appendChild(tableWrapper);
  depConsole.appendChild(tableSection);

  const methodDisclosure = document.createElement('details');
  methodDisclosure.className = 'how-determined-disclosure';
  methodDisclosure.innerHTML = `
    <summary>How dependencies & signatures were determined</summary>
    <div class="how-determined-body">
      <p><strong>Repository-confirmed / Directly observed:</strong> Package names, version specifiers, and dependency sections are parsed directly from root manifest files (such as <code>${escapeHtml(manifestType)}</code>). External registry links point to the package ecosystem registry without fetching package metadata.</p>
      <p><strong>Inferred:</strong> Technology signatures and domain clusters are pattern-matched deterministically against package names only. Security audits, transitive lockfile trees, and license checks are not performed.</p>
    </div>
  `;
  depConsole.appendChild(methodDisclosure);

  // Live client-side search filter
  const searchInput = tableSection.querySelector('#dep-search-input');
  const tbody = tableSection.querySelector('#dep-table-body');
  if (searchInput && tbody) {
    searchInput.addEventListener('input', () => {
      const q = searchInput.value.trim().toLowerCase();
      const rows = tbody.querySelectorAll('tr');
      rows.forEach((row) => {
        const name = row.getAttribute('data-name') || '';
        row.style.display = !q || name.includes(q) ? '' : 'none';
      });
    });
  }

  container.appendChild(depConsole);
}
