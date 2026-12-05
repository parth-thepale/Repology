/**
 * INDUSTRIAL MODERNIST ARCHITECTURE OVERVIEW
 * Renders source-code and file-tree grounded architecture:
 * summary, entry points, execution flow, module layers, and file responsibility map.
 */

import { escapeHtml, sanitizeExternalUrl } from '../core/formatters.js';

/**
 * @param {HTMLElement} container
 * @param {object} params
 * @param {object} params.architecture - From explainer.architecture
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {string} [params.defaultBranch='main']
 */
export function renderArchitecture(container, { architecture, owner, repo, defaultBranch = 'main' }) {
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
        <span class="badge-led"></span>${arch.available ? '[TREE_GROUNDED]' : '[LIMITED_DATA]'}
      </span>
      ${arch.treeTruncated ? '<span class="badge-tag badge-tag-warning">[TREE_TRUNCATED_BY_GITHUB]</span>' : ''}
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
      <a href="https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">
        INSPECT_ON_GITHUB ↗
      </a>
    `;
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
        <span class="badge-tag badge-tag-info">[STATIC_INSPECTION]</span>
      </div>
    </div>
    <p class="explainer-pitch">${escapeHtml(arch.summary || 'Repository structure observed from available file paths.')}</p>
    ${
      arch.limitation
        ? `<div class="safety-strip" style="margin-top: 0.75rem; border: 1px solid var(--border-subtle);">
            <span class="badge-tag badge-tag-warning">[SCOPE_NOTE]</span>
            <span>${escapeHtml(arch.limitation)}</span>
          </div>`
        : ''
    }
  `;
  panel.appendChild(summaryCard);

  // Entry source inspection (if fetched)
  if (arch.entryInspection) {
    const ins = arch.entryInspection;
    const insCard = document.createElement('div');
    insCard.className = 'deps-strip-block';
    insCard.innerHTML = `
      <div class="anatomy-block-title">
        <span>ENTRY_SOURCE_SIGNALS // <code>${escapeHtml(ins.path)}</code></span>
        <span class="badge-tag">[${escapeHtml(ins.lineCount)}_LINES_INSPECTED]</span>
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

  // Execution Flow Diagram
  if (arch.flowSteps && arch.flowSteps.length > 0) {
    const flowSection = document.createElement('div');
    flowSection.className = 'deps-strip-block';
    flowSection.innerHTML = `
      <div class="anatomy-block-title">
        <span>OBSERVED_EXECUTION_&_MODULE_FLOW</span>
        <span class="badge-tag">[${arch.flowSteps.length}_STAGES]</span>
      </div>
      <div class="arch-flow-track">
        ${arch.flowSteps
          .map(
            (s) => `
          <div class="arch-flow-node">
            <div class="arch-flow-step">STAGE_${escapeHtml(s.step)}</div>
            <div class="arch-flow-title">${escapeHtml(s.label)}</div>
            <div class="arch-flow-detail">${escapeHtml(s.detail)}</div>
            ${
              s.paths && s.paths.length > 0
                ? `<div class="arch-flow-paths">${s.paths.map((p) => `<code>${escapeHtml(p)}</code>`).join(' ')}</div>`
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

  // Right: File Responsibility List
  const respBlock = document.createElement('div');
  respBlock.className = 'anatomy-block';
  respBlock.innerHTML = `
    <div class="anatomy-block-title">
      <span>FILE_RESPONSIBILITY_MAP</span>
      <span class="badge-tag">[${arch.fileResponsibilities?.length || 0}_FILES]</span>
    </div>
    ${
      arch.fileResponsibilities && arch.fileResponsibilities.length > 0
        ? `<div class="directory-anatomy-table-wrap">
            <table class="directory-anatomy-table">
              <tbody>
                ${arch.fileResponsibilities
                  .map(
                    (item) => `
                  <tr>
                    <td class="dir-cell-name">
                      <a href="${escapeHtml(sanitizeExternalUrl(item.url))}" target="_blank" rel="noopener noreferrer"><code>${escapeHtml(item.path)}</code> ↗</a>
                    </td>
                    <td class="dir-cell-purpose">${escapeHtml(item.role)}</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>`
        : '<p class="text-muted" style="font-size: 12px;">No file responsibility entries available.</p>'
    }
  `;
  grid.appendChild(respBlock);

  panel.appendChild(grid);
  container.appendChild(panel);
}

