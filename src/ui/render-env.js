/**
 * INDUSTRIAL MODERNIST ENVIRONMENT & CONFIGURATION RADAR
 * Renders module 06 // ENV_&_CONFIG
 * Interactive variable matrix, sensitive secret flags, and one-click .env.local generator.
 */

import { generateEnvLocalBoilerplate } from '../core/env-decoder.js';
import {
  escapeHtml,
  sanitizeExternalUrl,
  buildGithubFileUrl,
  copyTextToClipboard,
  showButtonFeedback,
  announceLiveStatus,
} from '../core/formatters.js';

/**
 * Render the Environment & Secrets Radar into the provided panel container.
 * @param {HTMLElement} container
 * @param {object} params
 * @param {object} params.envData - Output from env-decoder.js
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {string} [params.defaultBranch='main']
 * @param {object|null} [params.envError=null]
 * @param {string|null} [params.envSkippedReason=null]
 * @param {string|null} [params.envCandidateName=null]
 * @param {Function|null} [params.onRetryRefresh=null]
 */
export function renderEnv(
  container,
  {
    envData,
    owner,
    repo,
    defaultBranch = 'main',
    envError = null,
    envSkippedReason = null,
    envCandidateName = null,
    onRetryRefresh = null,
  }
) {
  container.innerHTML = '';

  const {
    hasEnvFile = false,
    fileName = '.env.example',
    entries = [],
    secretCount = 0,
    totalCount = 0,
    isInferred = false,
    sourceFiles = [],
  } = envData || {};

  const envFileUrl =
    hasEnvFile && fileName && owner && repo
      ? buildGithubFileUrl(owner, repo, defaultBranch, fileName)
      : '';
  const inferredLinksHtml = (Array.isArray(sourceFiles) ? sourceFiles : [])
    .map((srcPath) => {
      const url = buildGithubFileUrl(owner, repo, defaultBranch, srcPath);
      return `<a href="${escapeHtml(sanitizeExternalUrl(url))}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(srcPath)}</code> ↗</a>`;
    })
    .join(' ');

  const envConsole = document.createElement('div');
  envConsole.className = 'env-console';

  // 1. Panel Header Bar
  const headerBar = document.createElement('div');
  headerBar.className = 'panel-header-bar';
  headerBar.innerHTML = `
    <div class="panel-header-left">
      <span class="panel-id-label">Environment & Configuration</span>
      <span class="badge-tag ${hasEnvFile ? 'badge-tag-nominal' : isInferred ? 'badge-tag-info' : ''}">${hasEnvFile ? `[PARSED_FROM: ${escapeHtml(fileName)}]` : isInferred ? '[INFERRED_FROM_REFS]' : '[NO_CONFIG_FILE]'}</span>
      <span class="badge-tag badge-tag-nominal">${totalCount} variables</span>
      ${secretCount > 0 ? `<span class="badge-tag badge-tag-critical">${secretCount} secrets</span>` : ''}
    </div>
    <div class="panel-header-right">
      ${
        envFileUrl
          ? `<a href="${escapeHtml(sanitizeExternalUrl(envFileUrl))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">Open ${escapeHtml(fileName)} <span aria-hidden="true">↗</span></a>`
          : ''
      }
    </div>
  `;
  envConsole.appendChild(headerBar);

  // 2. Action Toolbar & Generator Bar
  const actionCard = document.createElement('div');
  actionCard.className = 'env-action-card';

  const actionInfo = document.createElement('div');
  actionInfo.className = 'env-action-info';
  actionInfo.innerHTML = `
    <div class="env-action-title">
      <span>ENVIRONMENT_BLUEPRINT // LOCAL_DEV_ORCHESTRATION</span>
      ${hasEnvFile ? '<span class="badge-tag badge-tag-nominal">PARSED_TEMPLATE</span>' : '<span class="badge-tag badge-tag-warning">INFERRED_FROM_REFS</span>'}
    </div>
    <p class="env-action-desc">
      ${hasEnvFile
        ? `Key names and sample defaults are parsed directly from ${
            envFileUrl
              ? `<a href="${escapeHtml(sanitizeExternalUrl(envFileUrl))}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(fileName)}</code> ↗</a>`
              : `<code>${escapeHtml(fileName)}</code>`
          }; variable type flags are inferred from key names.`
        : entries.length > 0
        ? `No <code>.env.example</code> detected in root. Keys below are inferred from regex matches in ${inferredLinksHtml || 'package scripts and documentation'}.`
        : 'No <code>.env.example</code> or referenced runtime environment keys were detected in the root manifests or README.'}
    </p>
  `;
  actionCard.appendChild(actionInfo);

  const actionButtons = document.createElement('div');
  actionButtons.className = 'env-action-buttons';

  // One-Click Generate .env.local button
  const genBtn = document.createElement('button');
  genBtn.type = 'button';
  genBtn.className = 'btn btn-primary btn-sm';
  genBtn.id = 'btn-generate-env';
  genBtn.innerHTML = '⚡ GENERATE .env.local';
  genBtn.title = 'Copy complete .env.local file template with placeholders to clipboard';
  genBtn.disabled = entries.length === 0;

  genBtn.addEventListener('click', async () => {
    const boilerplate = generateEnvLocalBoilerplate(entries, `${owner}/${repo}`);
    const ok = await copyTextToClipboard(boilerplate);
    if (ok) {
      showButtonFeedback(genBtn, '✓ .env.local COPIED!', { feedbackHtml: '✓ .env.local COPIED!', resetHtml: '⚡ GENERATE .env.local', timeoutMs: 2500 });
      announceLiveStatus('Copied .env.local template to clipboard.');
    } else {
      showButtonFeedback(genBtn, 'COPY_FAILED', { resetHtml: '⚡ GENERATE .env.local', isError: true, timeoutMs: 2500 });
      announceLiveStatus('Could not copy .env.local template to clipboard.');
    }
  });
  actionButtons.appendChild(genBtn);

  // Copy Keys Only Button
  const copyKeysBtn = document.createElement('button');
  copyKeysBtn.type = 'button';
  copyKeysBtn.className = 'btn btn-secondary btn-sm';
  copyKeysBtn.id = 'btn-copy-keys';
  copyKeysBtn.textContent = '[COPY_KEY_LIST]';
  copyKeysBtn.title = 'Copy all environment variable names';
  copyKeysBtn.disabled = entries.length === 0;

  copyKeysBtn.addEventListener('click', async () => {
    const keysText = entries.map((e) => e.key).join('\n');
    const ok = await copyTextToClipboard(keysText);
    if (ok) {
      showButtonFeedback(copyKeysBtn, '[KEYS_COPIED ✓]', { resetText: '[COPY_KEY_LIST]' });
      announceLiveStatus('Copied environment variable keys to clipboard.');
    } else {
      showButtonFeedback(copyKeysBtn, '[COPY_FAILED]', { resetText: '[COPY_KEY_LIST]', isError: true });
      announceLiveStatus('Could not copy environment variable keys to clipboard.');
    }
  });
  actionButtons.appendChild(copyKeysBtn);

  actionCard.appendChild(actionButtons);
  envConsole.appendChild(actionCard);

  // 3. Variables Table or Empty State
  if (entries.length > 0) {
    const tableWrapper = document.createElement('div');
    tableWrapper.className = 'env-table-wrapper';

    const table = document.createElement('table');
    table.className = 'env-matrix-table';
    table.innerHTML = `
      <thead>
        <tr>
          <th>VARIABLE_KEY</th>
          <th>TYPE_CLASSIFICATION</th>
          <th>SAMPLE_DEFAULT</th>
          <th>SOURCE</th>
          <th>NOTES & PURPOSE</th>
          <th style="text-align: right;">QUICK_COPY</th>
        </tr>
      </thead>
      <tbody>
        ${entries
          .map((entry, idx) => {
            const isSecret = Boolean(entry.type?.isSecret);
            const displayVal = isSecret && entry.value
              ? '••••••••••••'
              : entry.value
              ? escapeHtml(entry.value)
              : '<span class="text-muted">&lt;unset&gt;</span>';

            let sourceCellHtml = '<span class="text-muted">Unknown</span>';
            if (hasEnvFile) {
              const srcFile = entry.sourceFile || fileName;
              const baseUrl = owner && repo && srcFile ? buildGithubFileUrl(owner, repo, defaultBranch, srcFile) : '';
              const lineAnchor = entry.lineNumber ? `#L${entry.lineNumber}` : '';
              const labelText = entry.lineNumber ? `${srcFile}#L${entry.lineNumber}` : srcFile;
              sourceCellHtml = baseUrl
                ? `<a href="${escapeHtml(sanitizeExternalUrl(`${baseUrl}${lineAnchor}`))}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(labelText)}</code> ↗</a>`
                : `<code>${escapeHtml(labelText)}</code>`;
            } else if (Array.isArray(entry.sources) && entry.sources.length > 0) {
              sourceCellHtml = entry.sources
                .map((src) => {
                  const url = owner && repo ? buildGithubFileUrl(owner, repo, defaultBranch, src) : '';
                  return url
                    ? `<a href="${escapeHtml(sanitizeExternalUrl(url))}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(src)}</code> ↗</a>`
                    : `<code>${escapeHtml(src)}</code>`;
                })
                .join(' ');
            }

            return `
              <tr>
                <td class="env-key-cell">
                  <code>${escapeHtml(entry.key)}</code>
                </td>
                <td>
                  <span class="badge-tag ${escapeHtml(entry.type?.badgeClass || 'badge-tag')}">${escapeHtml(entry.type?.label || 'CONFIG_STRING')}</span>
                </td>
                <td class="env-val-cell">
                  <code>${displayVal}</code>
                </td>
                <td class="env-source-cell">
                  ${sourceCellHtml}
                </td>
                <td class="env-notes-cell">
                  ${escapeHtml(entry.comment || (isSecret ? 'Required authentication secret' : 'Configuration parameter'))}
                </td>
                <td style="text-align: right;">
                  <button type="button" class="btn-copy-entry btn btn-secondary btn-sm" data-index="${idx}">
                    COPY
                  </button>
                </td>
              </tr>
            `;
          })
          .join('')}
      </tbody>
    `;

    // Attach copy handlers for individual rows (safe against special characters/quotes in values)
    table.querySelectorAll('.btn-copy-entry').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const idx = parseInt(btn.getAttribute('data-index'), 10);
        const item = entries[idx];
        if (!item) return;
        const ok = await copyTextToClipboard(`${item.key}=${item.value || ''}`);
        if (ok) {
          showButtonFeedback(btn, 'COPIED', { resetText: 'COPY', timeoutMs: 1500 });
        } else {
          showButtonFeedback(btn, 'ERR', { resetText: 'COPY', isError: true, timeoutMs: 1500 });
        }
      });
    });

    tableWrapper.appendChild(table);
    envConsole.appendChild(tableWrapper);
  } else if (envCandidateName && (envError || envSkippedReason)) {
    const candidateUrl = owner && repo ? buildGithubFileUrl(owner, repo, defaultBranch, envCandidateName) : '';
    const emptyState = document.createElement('div');
    emptyState.className = 'env-empty-state';
    emptyState.innerHTML = `
      <div class="env-empty-icon">⚠</div>
      <div class="env-empty-title">CONFIGURATION_TEMPLATE_UNAVAILABLE</div>
      <p class="env-empty-desc">
        Found ${
          candidateUrl
            ? `<a href="${escapeHtml(sanitizeExternalUrl(candidateUrl))}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(envCandidateName)}</code> ↗</a>`
            : `<code>${escapeHtml(envCandidateName)}</code>`
        } in the repository root, but could not load its contents: ${escapeHtml(
          envSkippedReason || envError?.message || 'Request did not complete.'
        )}
      </p>
      ${
        typeof onRetryRefresh === 'function'
          ? '<div style="margin-top:0.75rem;"><button type="button" class="btn btn-secondary btn-sm" id="btn-retry-env">Retry Full Analysis</button></div>'
          : ''
      }
    `;
    const retryBtn = emptyState.querySelector('#btn-retry-env');
    if (retryBtn && typeof onRetryRefresh === 'function') {
      retryBtn.addEventListener('click', () => {
        retryBtn.disabled = true;
        retryBtn.textContent = 'Retrying...';
        onRetryRefresh();
      });
    }
    envConsole.appendChild(emptyState);
  } else {
    // Clean Technical Empty State
    const emptyState = document.createElement('div');
    emptyState.className = 'env-empty-state';
    emptyState.innerHTML = `
      <div class="env-empty-icon">⚲</div>
      <div class="env-empty-title">NO_CONFIGURATION_TEMPLATE_DETECTED</div>
      <p class="env-empty-desc">
        This repository does not declare a <code>.env.example</code>, <code>.env.sample</code>, or explicit runtime environment keys in its root manifests.
      </p>
      <div class="env-empty-guidance">
        <span class="env-guidance-heading">DEVELOPER_NOTES:</span>
        <ul>
          <li>The project may run out-of-the-box using purely hardcoded internal defaults.</li>
          <li>If local startup fails with connection errors, check documentation for required database, port, or API keys.</li>
        </ul>
      </div>
    `;
    envConsole.appendChild(emptyState);
  }

  const methodDisclosure = document.createElement('details');
  methodDisclosure.className = 'how-determined-disclosure';
  methodDisclosure.innerHTML = `
    <summary>How environment variables were determined</summary>
    <div class="how-determined-body">
      <p><strong>Directly observed / Parsed:</strong> When a root template such as <code>.env.example</code> or <code>.env.sample</code> is fetched, key names, line numbers, and sample placeholders are parsed line by line.</p>
      <p><strong>Inferred:</strong> When no root template file is present, Repology scans scripts in <code>package.json</code> and commands/code blocks in the README for variable references. Secret/type classifications are heuristic from variable names only.</p>
    </div>
  `;
  envConsole.appendChild(methodDisclosure);

  container.appendChild(envConsole);
}
