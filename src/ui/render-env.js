/**
 * INDUSTRIAL MODERNIST ENVIRONMENT & CONFIGURATION RADAR
 * Renders module 06 // ENV_&_CONFIG
 * Interactive variable matrix, sensitive secret flags, and one-click .env.local generator.
 */

import { generateEnvLocalBoilerplate } from '../core/env-decoder.js';
import { escapeHtml, sanitizeExternalUrl, buildGithubFileUrl } from '../core/formatters.js';

/**
 * Render the Environment & Secrets Radar into the provided panel container.
 * @param {HTMLElement} container
 * @param {object} params
 * @param {object} params.envData - Output from env-decoder.js
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {string} [params.defaultBranch='main']
 */
export function renderEnv(container, { envData, owner, repo, defaultBranch = 'main' }) {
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
    try {
      const boilerplate = generateEnvLocalBoilerplate(entries, `${owner}/${repo}`);
      await navigator.clipboard.writeText(boilerplate);
      genBtn.innerHTML = '✓ .env.local COPIED!';
      setTimeout(() => {
        genBtn.innerHTML = '⚡ GENERATE .env.local';
      }, 2500);
    } catch {
      genBtn.innerHTML = 'COPY_FAILED';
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
    try {
      const keysText = entries.map((e) => e.key).join('\n');
      await navigator.clipboard.writeText(keysText);
      copyKeysBtn.textContent = '[KEYS_COPIED ✓]';
      setTimeout(() => {
        copyKeysBtn.textContent = '[COPY_KEY_LIST]';
      }, 2000);
    } catch {
      copyKeysBtn.textContent = '[COPY_FAILED]';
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
        try {
          await navigator.clipboard.writeText(`${item.key}=${item.value || ''}`);
          btn.textContent = 'COPIED';
          setTimeout(() => {
            btn.textContent = 'COPY';
          }, 1500);
        } catch {
          btn.textContent = 'ERR';
        }
      });
    });

    tableWrapper.appendChild(table);
    envConsole.appendChild(tableWrapper);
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

  container.appendChild(envConsole);
}
