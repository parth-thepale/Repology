/**
 * INDUSTRIAL MODERNIST SETUP & BUILD SIGNALS
 * Strict evidence tiers ([DETECTED], [SUGGESTED], [NOT_VERIFIED]),
 * terminal command bars with gutter numbers, and one-click copy triggers.
 */

import {
  escapeHtml,
  sanitizeExternalUrl,
  copyTextToClipboard,
  showButtonFeedback,
  announceLiveStatus,
} from '../core/formatters.js';

/**
 * @param {HTMLElement} container
 * @param {Object} params
 * @param {import('../core/setup-guides.js').SetupGuideCard[]} params.guides
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {object|null} [params.manifestError=null]
 * @param {string|null} [params.manifestSkippedReason=null]
 * @param {Function|null} [params.onRetryRefresh=null]
 */
export function renderSetup(
  container,
  { guides = [], owner, repo, manifestError = null, manifestSkippedReason = null, onRetryRefresh = null }
) {
  container.innerHTML = '';

  const panel = document.createElement('div');
  panel.className = 'setup-module-panel';

  // Panel Header Bar
  const header = document.createElement('div');
  header.className = 'panel-header-bar';
  header.innerHTML = `
    <div class="panel-header-left">
      <span class="panel-id-label">Setup & Build Commands</span>
      <span class="badge-tag">${guides.length} signals</span>
    </div>
    <div class="panel-header-right">
      <span class="badge-tag badge-tag-nominal">STATIC_ONLY // NEVER_EXECUTED</span>
    </div>
  `;
  panel.appendChild(header);

  // Safety Callout & Confidence Legend Strip
  const safetyStrip = document.createElement('div');
  safetyStrip.className = 'safety-strip';
  safetyStrip.style.flexWrap = 'wrap';
  safetyStrip.innerHTML = `
    <span class="badge-tag badge-tag-nominal">[POLICY]</span>
    <span>Commands are extracted statically from repository files. Repology never executes code or claims execution-verified status.</span>
    <span style="width: 100%; display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.25rem; font-size: 10px;">
      <span class="badge-tag badge-tag-nominal">[PARSED_FACT] Directly parsed from manifest script / CI YAML</span>
      <span class="badge-tag badge-tag-nominal">[REPOSITORY-CONFIRMED] Config / script / CI-backed</span>
      <span class="badge-tag badge-tag-info">[INFERRED] / [SUGGESTED] Structure-inferred from lockfiles or layout</span>
      <span class="badge-tag badge-tag-warning">[NOT_VERIFIED] Insufficient evidence / README-only</span>
    </span>
  `;
  panel.appendChild(safetyStrip);

  if (manifestError || manifestSkippedReason) {
    const partialNotice = document.createElement('div');
    partialNotice.className = 'partial-banner';
    partialNotice.style.marginBottom = '1rem';
    partialNotice.innerHTML = `
      <span aria-hidden="true">⚠</span>
      <span>Manifest contents were unavailable (${escapeHtml(manifestSkippedReason || manifestError?.message || 'request failed')}); commands below rely on detected root filenames, CI workflows, or README sections where available.</span>
      ${typeof onRetryRefresh === 'function' ? '<button type="button" class="btn btn-secondary btn-sm" id="btn-retry-setup" style="margin-left:auto;">Retry Refresh</button>' : ''}
    `;
    const retrySetupBtn = partialNotice.querySelector('#btn-retry-setup');
    if (retrySetupBtn && typeof onRetryRefresh === 'function') {
      retrySetupBtn.addEventListener('click', () => {
        retrySetupBtn.disabled = true;
        retrySetupBtn.textContent = 'Retrying...';
        onRetryRefresh();
      });
    }
    panel.appendChild(partialNotice);
  }

  // Cards Stack
  const stack = document.createElement('div');
  stack.className = 'setup-cards-stack';

  guides.forEach((guide) => {
    const block = document.createElement('div');
    block.className = 'setup-block';

    const blockHeader = document.createElement('div');
    blockHeader.className = 'setup-block-header';

    const titleEl = document.createElement('h2');
    titleEl.className = 'setup-block-title';
    titleEl.textContent = guide.title;
    blockHeader.appendChild(titleEl);

    // Confidence + Provenance + Category badges in technical bracketed format
    const badgeWrap = document.createElement('div');
    badgeWrap.style.display = 'flex';
    badgeWrap.style.flexWrap = 'wrap';
    badgeWrap.style.gap = '0.35rem';
    badgeWrap.style.alignItems = 'center';

    if (['install', 'dev', 'build', 'test'].includes(guide.category)) {
      const catTag = document.createElement('span');
      catTag.className = 'badge-tag';
      catTag.textContent = `[${guide.category.toUpperCase()}]`;
      badgeWrap.appendChild(catTag);
    }

    const provKind = guide.provenance || (guide.confidence === 'Not verified' ? 'unverified' : 'inferred');
    const provTag = document.createElement('span');
    provTag.className = `badge-tag ${
      provKind === 'parsed' ? 'badge-tag-nominal' : provKind === 'inferred' ? 'badge-tag-info' : 'badge-tag-warning'
    }`;
    provTag.textContent =
      provKind === 'parsed' ? '[PARSED_FACT]' : provKind === 'inferred' ? '[INFERRED]' : '[UNVERIFIED]';
    badgeWrap.appendChild(provTag);

    const confTag = document.createElement('span');
    const confClass =
      guide.confidence === 'Verified' ||
      guide.confidence === 'Repository-confirmed' ||
      guide.confidence === 'Detected'
        ? 'badge-tag-nominal'
        : guide.confidence === 'Suggested'
        ? 'badge-tag-info'
        : 'badge-tag-warning';

    confTag.className = `badge-tag ${confClass}`;
    confTag.textContent = `[${guide.confidence.toUpperCase().replace(/\s+/g, '_')}]`;
    badgeWrap.appendChild(confTag);

    blockHeader.appendChild(badgeWrap);

    block.appendChild(blockHeader);

    // Command Bar
    if (guide.command) {
      const cmdBar = document.createElement('div');
      cmdBar.className = 'terminal-cmd-bar';

      const gutter = document.createElement('span');
      gutter.className = 'cmd-gutter-num';
      gutter.textContent = '01 $';
      cmdBar.appendChild(gutter);

      const code = document.createElement('code');
      code.className = 'terminal-cmd-code';
      code.textContent = guide.command;
      cmdBar.appendChild(code);

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn-secondary btn-sm';
      copyBtn.textContent = '[COPY_CMD]';

      copyBtn.addEventListener('click', async () => {
        const ok = await copyTextToClipboard(guide.command);
        if (ok) {
          showButtonFeedback(copyBtn, '[COPIED_OK ✓]', {
            feedbackHtml: '<span style="color: #10B981;">[COPIED_OK ✓]</span>',
            resetText: '[COPY_CMD]',
          });
          announceLiveStatus(`Copied ${guide.title} command to clipboard.`);
        } else {
          showButtonFeedback(copyBtn, '[COPY_FAILED]', { resetText: '[COPY_CMD]', isError: true });
          announceLiveStatus(`Failed to copy ${guide.title} command.`);
        }
      });

      cmdBar.appendChild(copyBtn);
      block.appendChild(cmdBar);
    }

    // Metadata Row
    const metaRow = document.createElement('div');
    metaRow.className = 'setup-meta-row';

    if (guide.evidence) {
      const evSpan = document.createElement('span');
      evSpan.innerHTML = `EVIDENCE: <span class="setup-evidence-val">${escapeHtml(guide.evidence)}</span>`;
      metaRow.appendChild(evSpan);
    }

    if (guide.scriptBody) {
      const scriptSpan = document.createElement('span');
      scriptSpan.innerHTML = `SCRIPT_BODY: <code>${escapeHtml(guide.scriptBody)}</code>`;
      metaRow.appendChild(scriptSpan);
    }

    if (guide.note) {
      const noteSpan = document.createElement('span');
      noteSpan.className = 'setup-note-text';
      noteSpan.textContent = `// ${guide.note}`;
      metaRow.appendChild(noteSpan);
    }

    if (guide.sourceUrl) {
      const safeUrl = sanitizeExternalUrl(guide.sourceUrl, '');
      if (safeUrl) {
        const linkSpan = document.createElement('span');
        const link = document.createElement('a');
        link.href = safeUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.className = 'provenance-link';
        link.textContent = `${guide.sourceLabel || 'SOURCE_FILE'} ↗`;
        linkSpan.appendChild(link);
        metaRow.appendChild(linkSpan);
      }
    }

    if (Array.isArray(guide.crossCheckLinks) && guide.crossCheckLinks.length > 0) {
      guide.crossCheckLinks.forEach((chk) => {
        const safeChkUrl = sanitizeExternalUrl(chk?.url, '');
        if (!safeChkUrl) return;
        const chkSpan = document.createElement('span');
        const chkLink = document.createElement('a');
        chkLink.href = safeChkUrl;
        chkLink.target = '_blank';
        chkLink.rel = 'noopener noreferrer';
        chkLink.className = 'provenance-link';
        chkLink.textContent = `REF: ${chk.label} ↗`;
        chkSpan.appendChild(chkLink);
        metaRow.appendChild(chkSpan);
      });
    }

    block.appendChild(metaRow);
    stack.appendChild(block);
  });

  panel.appendChild(stack);

  const methodDisclosure = document.createElement('details');
  methodDisclosure.className = 'how-determined-disclosure';
  methodDisclosure.innerHTML = `
    <summary>How setup commands were determined</summary>
    <div class="how-determined-body">
      <p><strong>Repository-confirmed / Directly observed:</strong> Commands tagged <code>[PARSED_FACT]</code> come straight from manifest script entries (such as <code>package.json -> scripts</code>), CI workflow <code>run:</code> steps, or explicit build targets.</p>
      <p><strong>Inferred / Suggested:</strong> Commands tagged <code>[INFERRED]</code> or <code>[SUGGESTED]</code> combine lockfiles or detected files (like <code>Dockerfile</code>) with ecosystem conventions when explicit scripts are absent.</p>
      <p><strong>Not verified:</strong> README code blocks and fallback suggestions have not been executed locally or in CI by Repology.</p>
    </div>
  `;
  panel.appendChild(methodDisclosure);

  container.appendChild(panel);
}
