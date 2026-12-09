/**
 * INDUSTRIAL MODERNIST ARCHITECTURE OVERVIEW
 * Renders source-code and file-tree grounded architecture:
 * summary, entry points, execution flow, module layers, and file responsibility map.
 */

import { escapeHtml, sanitizeExternalUrl, buildGithubFileUrl } from '../core/formatters.js';

/**
 * @param {HTMLElement} container
 * @param {object} params
 * @param {object} params.architecture - From explainer.architecture
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {string} [params.defaultBranch='main']
 * @param {object | null} [params.treeError=null]
 * @param {Function | null} [params.onRetryRefresh=null]
 */
export function renderArchitecture(
  container,
  { architecture, owner, repo, defaultBranch = 'main', treeError = null, onRetryRefresh = null }
) {
  container.innerHTML = '';

  const panel = document.createElement('div');
  panel.className = 'arch-module-panel';

  const arch = architecture || { available: false, limitation: 'Architecture details were not generated.' };

  const header = document.createElement('div');
  header.className = 'panel-header-bar';
  header.innerHTML = `
    <div class="panel-header-left">
      <span class="panel-id-label">MODULE // 02_SOURCE_ARCHITECTURE</span>
      <span class="badge-tag ${arch.available ? 'badge-tag-nominal' : 'badge-tag-warning'}">
        ${arch.available ? '[TREE_GROUNDED]' : '[LIMITED_DATA]'}
      </span>
      ${arch.treeTruncated ? '<span class="badge-tag badge-tag-warning">[INCOMPLETE_TREE // TRUNCATED_BY_GITHUB]</span>' : ''}
      ${!arch.treeTruncated && treeError ? '<span class="badge-tag badge-tag-warning">[INCOMPLETE_TREE // ROOT_ONLY_FALLBACK]</span>' : ''}
    </div>
    <div class="panel-header-right">
      <span class="badge-tag">[BRANCH: ${escapeHtml(defaultBranch)}]</span>
    </div>
  `;
  panel.appendChild(header);

  if (!arch.available) {
    const empty = document.createElement('div');
    empty.className = 'radar-telemetry-error';
    empty.innerHTML = `
      <div class="error-headline">[ARCHITECTURE_DATA_UNAVAILABLE]</div>
      <p style="color: var(--text-secondary); font-size: 13px; margin-bottom: 1rem;">
        ${escapeHtml(arch.limitation || 'Source file tree could not be retrieved from GitHub.')}
      </p>
      <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
        ${
          typeof onRetryRefresh === 'function'
            ? '<button type="button" class="btn btn-secondary btn-sm" id="btn-retry-arch">Retry Tree Scan</button>'
            : ''
        }
        <a href="https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">
          INSPECT_ON_GITHUB ↗
        </a>
      </div>
    `;
    const retryArchBtn = empty.querySelector('#btn-retry-arch');
    if (retryArchBtn && typeof onRetryRefresh === 'function') {
      retryArchBtn.addEventListener('click', () => {
        retryArchBtn.disabled = true;
        retryArchBtn.textContent = 'Retrying...';
        onRetryRefresh();
      });
    }
    panel.appendChild(empty);
    container.appendChild(panel);
    return;
  }

  // Summary + Honest Limitation Banner
  const summaryCard = document.createElement('div');
  summaryCard.className = 'explainer-hero-card';
  summaryCard.innerHTML = `
    <div class="explainer-headline-row">
      <div class="explainer-title-group">
        <span class="explainer-section-label">ARCHITECTURE_SUMMARY // FILE_TREE_INSPECTION</span>
        <span class="badge-tag badge-tag-nominal">[PARSED_PATHS]</span>
        <span class="badge-tag badge-tag-info">[INFERRED_ROLES]</span>
      </div>
    </div>
    <p class="explainer-pitch">${escapeHtml(arch.summary || 'Repository structure observed from available file paths.')}</p>
    ${
      treeError && !arch.treeTruncated
        ? `<div class="safety-strip" style="margin-top: 0.75rem; border: 1px solid var(--color-warning-border); color: var(--color-warning);">
            <span class="badge-tag badge-tag-warning">[INCOMPLETE_TREE]</span>
            <span>Recursive git tree failed (${escapeHtml(treeError.message || 'GitHub tree API unavailable')}). Showing root-level fallback only.</span>
            ${typeof onRetryRefresh === 'function' ? '<button type="button" class="btn btn-secondary btn-sm" id="btn-retry-arch-partial" style="margin-left:auto;">Retry Refresh</button>' : ''}
          </div>`
        : ''
    }
    ${
      arch.limitation
        ? `<div class="safety-strip" style="margin-top: 0.75rem; border: 1px solid var(--border-subtle);">
            <span class="badge-tag badge-tag-warning">[SCOPE_NOTE]</span>
            <span>${escapeHtml(arch.limitation)}</span>
          </div>`
        : ''
    }
  `;
  const retryArchPartialBtn = summaryCard.querySelector('#btn-retry-arch-partial');
  if (retryArchPartialBtn && typeof onRetryRefresh === 'function') {
    retryArchPartialBtn.addEventListener('click', () => {
      retryArchPartialBtn.disabled = true;
      retryArchPartialBtn.textContent = 'Retrying...';
      onRetryRefresh();
    });
  }
  panel.appendChild(summaryCard);

  // Entry Points Links Block
  if (Array.isArray(arch.entryPoints) && arch.entryPoints.length > 0) {
    const epBlock = document.createElement('div');
    epBlock.className = 'deps-strip-block';
    epBlock.innerHTML = `
      <div class="anatomy-block-title">
        <span>ENTRY_POINTS // SOURCE_LINKS</span>
        <span class="badge-tag">[${arch.entryPoints.length}_DETECTED]</span>
      </div>
      <div class="arch-entry-links-list" style="display:flex;flex-direction:column;gap:0.4rem;">
        ${arch.entryPoints
          .map((ep) => {
            const safeEpUrl = sanitizeExternalUrl(ep.url || buildGithubFileUrl(owner, repo, defaultBranch, ep.path), '');
            return `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap;padding:0.4rem 0.6rem;border:1px solid var(--border-subtle);background:var(--bg-surface-2);">
                <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                  ${
                    safeEpUrl
                      ? `<a href="${escapeHtml(safeEpUrl)}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(ep.path)}</code> ↗</a>`
                      : `<code>${escapeHtml(ep.path)}</code>`
                  }
                  <span style="font-size:12px;color:var(--text-secondary);">${escapeHtml(ep.reason || 'Detected entry candidate')}</span>
                </div>
                <span class="badge-tag ${ep.provenance === 'parsed' ? 'badge-tag-nominal' : 'badge-tag-info'}">[${ep.provenance === 'parsed' ? 'PARSED' : 'INFERRED'}]</span>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
    panel.appendChild(epBlock);
  }

  // Entry source inspection (if fetched)
  if (arch.entryInspection) {
    const ins = arch.entryInspection;
    const insUrl = sanitizeExternalUrl(buildGithubFileUrl(owner, repo, defaultBranch, ins.path));
    const insCard = document.createElement('div');
    insCard.className = 'deps-strip-block';
    insCard.innerHTML = `
      <div class="anatomy-block-title">
        <span>ENTRY_SOURCE_SIGNALS // <a href="${escapeHtml(insUrl)}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(ins.path)}</code> ↗</a></span>
        <span style="display: flex; gap: 0.35rem; flex-wrap: wrap;">
          <span class="badge-tag badge-tag-nominal">[PARSED_FROM_SOURCE]</span>
          <span class="badge-tag">[${escapeHtml(ins.lineCount)}_LINES_INSPECTED]</span>
        </span>
      </div>
      <div class="arch-entry-signals-grid">
        <div>
          <span class="deps-label">OBSERVED_IMPORTS (${ins.imports.length}):</span>
          <div class="deps-tags-list" style="margin-top: 0.35rem;">
            ${
              ins.imports.length > 0
                ? ins.imports.map((imp) => `<span class="dep-tag dep-tag-runtime">${escapeHtml(imp)}</span>`).join('')
                : '<span class="text-muted" style="font-size: 11px;">No static import statements matched.</span>'
            }
          </div>
        </div>
        <div>
          <span class="deps-label">TOP_LEVEL_SYMBOLS (${ins.exports.length}):</span>
          <div class="deps-tags-list" style="margin-top: 0.35rem;">
            ${
              ins.exports.length > 0
                ? ins.exports.map((sym) => `<span class="dep-tag">${escapeHtml(sym)}</span>`).join('')
                : '<span class="text-muted" style="font-size: 11px;">No exported declarations matched.</span>'
            }
          </div>
        </div>
      </div>
    `;
    panel.appendChild(insCard);
  }

  // Execution Flow Diagram (Inferred from path layers)
  if (arch.flowSteps && arch.flowSteps.length > 0) {
    const flowSection = document.createElement('div');
    flowSection.className = 'deps-strip-block';
    flowSection.innerHTML = `
      <div class="anatomy-block-title">
        <span>INFERRED_MODULE_FLOW // PATH_HEURISTIC</span>
        <span style="display: flex; gap: 0.35rem; flex-wrap: wrap;">
          <span class="badge-tag badge-tag-info">[INFERRED_FROM_PATHS]</span>
          <span class="badge-tag">[${arch.flowSteps.length}_STAGES]</span>
        </span>
      </div>
      <div class="arch-flow-track">
        ${arch.flowSteps
          .map(
            (s) => `
          <div class="arch-flow-node">
            <div class="arch-flow-step">STAGE_${escapeHtml(s.step)} ${s.provenance === 'parsed' ? '[PARSED]' : '[INFERRED]'}</div>
            <div class="arch-flow-title">${escapeHtml(s.label)}</div>
            <div class="arch-flow-detail">${escapeHtml(s.detail)}</div>
            ${
              s.paths && s.paths.length > 0
                ? `<div class="arch-flow-paths">${s.paths
                    .map((p) => {
                      const pUrl = sanitizeExternalUrl(buildGithubFileUrl(owner, repo, defaultBranch, p));
                      return `<a href="${escapeHtml(pUrl)}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(p)}</code> ↗</a>`;
                    })
                    .join(' ')}</div>`
                : ''
            }
          </div>
        `
          )
          .join('')}
      </div>
    `;
    panel.appendChild(flowSection);
  }

  // Module Layers + File Responsibility Table
  const grid = document.createElement('div');
  grid.className = 'anatomy-bento-grid';

  // Left: Module Clusters
  const layersBlock = document.createElement('div');
  layersBlock.className = 'anatomy-block';
  layersBlock.innerHTML = `
    <div class="anatomy-block-title">
      <span>ARCHITECTURAL_LAYERS</span>
      <span class="badge-tag">[${arch.modules?.length || 0}_GROUPS]</span>
    </div>
    ${
      arch.modules && arch.modules.length > 0
        ? `<div class="arch-layers-stack">
            ${arch.modules
              .map(
                (mod) => `
              <div class="arch-layer-card">
                <div class="arch-layer-header">
                  <span class="arch-layer-name">${escapeHtml(mod.area)}</span>
                  <span class="badge-tag">${escapeHtml(mod.badge)} (${mod.count})</span>
                </div>
                <div class="deps-tags-list">
                  ${mod.files
                    .map(
                      (f) =>
                        `<a href="${escapeHtml(sanitizeExternalUrl(f.url))}" target="_blank" rel="noopener noreferrer" class="dep-pkg-chip"><span>${escapeHtml(f.path)}</span></a>`
                    )
                    .join('')}
                </div>
              </div>
            `
              )
              .join('')}
          </div>`
        : '<p class="text-muted" style="font-size: 12px;">No multi-layer directory pattern observed.</p>'
    }
  `;
  grid.appendChild(layersBlock);

  // Right: File Responsibility List + Starting-Point Reading Order
  const respBlock = document.createElement('div');
  respBlock.className = 'anatomy-block';
  const readingOrderItems = Array.isArray(arch.readingOrder) ? arch.readingOrder : [];
  respBlock.innerHTML = `
    <div class="anatomy-block-title">
      <span>FILE_RESPONSIBILITY_MAP</span>
      <span style="display: flex; gap: 0.35rem; flex-wrap: wrap;">
        <span class="badge-tag badge-tag-info">[PARSED_&_INFERRED]</span>
        <span class="badge-tag">[${arch.fileResponsibilities?.length || 0}_ENTRIES]</span>
      </span>
    </div>
    ${
      readingOrderItems.length > 0
        ? `<div class="arch-reading-order">
            <div class="arch-reading-order-title">START_HERE // RECOMMENDED_READING_ORDER</div>
            <ol class="reading-order-list">
              ${readingOrderItems
                .map((entry) => {
                  const safeUrl = sanitizeExternalUrl(entry.url, '');
                  const pathHtml = safeUrl
                    ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer"><code>${escapeHtml(entry.path)}</code> ↗</a>`
                    : `<code>${escapeHtml(entry.path)}</code>`;
                  return `<li>
                    <div class="reading-order-row">
                      <span>${pathHtml}</span>
                      <span class="badge-tag ${entry.provenance === 'parsed' ? 'badge-tag-nominal' : 'badge-tag-info'}">[${entry.provenance === 'parsed' ? 'PARSED' : 'INFERRED'}]</span>
                    </div>
                    <div class="reading-order-reason">${escapeHtml(entry.reason)}</div>
                  </li>`;
                })
                .join('')}
            </ol>
          </div>`
        : ''
    }
    ${
      arch.fileResponsibilities && arch.fileResponsibilities.length > 0
        ? `<div class="directory-anatomy-table-wrap">
            <table class="directory-anatomy-table">
              <thead>
                <tr>
                  <th>File / Directory</th>
                  <th>Likely Responsibility</th>
                  <th>Evidence</th>
                  <th>Provenance</th>
                </tr>
              </thead>
              <tbody>
                ${arch.fileResponsibilities
                  .map((item) => {
                    const safeUrl = sanitizeExternalUrl(item.url, '');
                    const labelHtml = safeUrl
                      ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer"><code>${escapeHtml(item.path)}</code> ↗</a>`
                      : `<code>${escapeHtml(item.path)}</code>`;
                    const isParsed = item.provenance === 'parsed';
                    return `
                  <tr>
                    <td class="dir-cell-name">${labelHtml}</td>
                    <td class="dir-cell-purpose">${escapeHtml(item.role)}</td>
                    <td class="dir-cell-evidence">${escapeHtml(item.evidence || 'Listed in repository tree')}</td>
                    <td class="dir-cell-provenance">
                      <span class="badge-tag ${isParsed ? 'badge-tag-nominal' : 'badge-tag-info'}">[${isParsed ? 'PARSED' : 'INFERRED'}]</span>
                    </td>
                  </tr>
                `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>`
        : '<p class="text-muted" style="font-size: 12px;">No file responsibility entries available.</p>'
    }
  `;
  grid.appendChild(respBlock);

  panel.appendChild(grid);

  const methodDisclosure = document.createElement('details');
  methodDisclosure.className = 'how-determined-disclosure';
  methodDisclosure.innerHTML = `
    <summary>How architecture paths & roles were determined</summary>
    <div class="how-determined-body">
      <p><strong>Directly observed / Parsed:</strong> File paths and directory hierarchy come from GitHub's Git Tree API (or root Contents fallback). Entry-point imports and exported symbols are regex-matched from a single fetched entry file when quota allows.</p>
      <p><strong>Inferred:</strong> Architectural layers, stage flow, responsibility labels, and reading order are deterministic heuristics derived from directory names and file extensions—not full AST compilation or call-graph analysis.</p>
    </div>
  `;
  panel.appendChild(methodDisclosure);

  container.appendChild(panel);
}

