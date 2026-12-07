/**
 * INDUSTRIAL MODERNIST RESULTS CONTROL CONSOLE
 * Flight deck telemetry, language composition bar, maintenance pulse,
 * report exports ([COPY_MARKDOWN], [EXPORT_JSON]), and hardware switchboard tabs.
 */

import {
  formatCompactNumber,
  formatNullable,
  formatDate,
  escapeHtml,
  sanitizeExternalUrl,
  encodePathSegments,
  safeCssColor,
} from '../core/formatters.js';
import { generateMarkdownReport, generateJsonReport } from '../services/repository-service.js';
import { generateHtmlDossier } from '../services/dossier-generator.js';
import { explainRepository } from '../core/repo-explainer.js';
import { renderArchitecture } from './render-architecture.js';
import { renderFiles } from './render-files.js';
import { renderSetup } from './render-setup.js';
import { renderContribute } from './render-contribute.js';
import { renderEnv } from './render-env.js';
import { renderDependencies } from './render-dependencies.js';
import { renderPartialAlert } from './render-states.js';

/**
 * Calculates language percentage shares.
 * @param {Record<string, number>} languages
 * @returns {{ name: string, percent: number, color: string }[]}
 */
function getLanguageShares(languages = {}) {
  const entries = Object.entries(languages);
  const total = entries.reduce((acc, [, val]) => acc + val, 0);
  if (total === 0) return [];

  const langColors = {
    TypeScript: '#3178C6',
    JavaScript: '#F7DF1E',
    Python: '#3572A5',
    Go: '#00ADD8',
    Rust: '#DEA584',
    HTML: '#E34C26',
    CSS: '#563D7C',
    C: '#555555',
    'C++': '#F34B7D',
    Ruby: '#701516',
    Java: '#B07219',
  };

  return entries.slice(0, 5).map(([name, bytes]) => ({
    name,
    percent: Math.round((bytes / total) * 100),
    color: langColors[name] || '#888888',
  }));
}

/**
 * @param {HTMLElement} container
 * @param {Object} params
 * @param {Object} params.data - Output from analyzeRepository
 * @param {() => void} params.onChangeRepo
 */
export function renderResults(container, { data, onChangeRepo, onCompare, signal }) {
  container.innerHTML = '';

  const {
    owner,
    repo,
    metadata,
    defaultBranch,
    contents,
    contentsError,
    readmeText,
    readmeError,
    detection,
    setupGuides,
    languages = {},
    pulse,
    explainer = data.explainer ||
      explainRepository({
        metadata,
        readmeText,
        contents,
        packageJsonContent: null,
        owner,
        repo,
        defaultBranch,
      }),
    isPartial,
    isCacheHit,
    isDemo,
    isEmptyRepo = false,
    treeEntries = [],
    treeTruncated = false,
    envData = data.envData || { hasEnvFile: false, entries: [] },
    depData = data.depData || { hasManifest: false, totalCount: 0 },
  } = data;

  const resultsConsole = document.createElement('div');
  resultsConsole.className = 'results-console';

  // 1. Partial Telemetry Alert Banner
  if (isPartial) {
    const errorDetails = [];
    if (readmeError) errorDetails.push('README_BUFFER');
    if (contentsError) errorDetails.push('ROOT_DIRECTORY_TREE');
    renderPartialAlert(
      resultsConsole,
      `[PARTIAL_TELEMETRY] ${errorDetails.join(' & ')} could not be loaded. Showing available data.`
    );
  }

  // 2. Flight-Deck Header
  const flightDeck = document.createElement('section');
  flightDeck.className = 'telemetry-deck';

  const deckTop = document.createElement('div');
  deckTop.className = 'deck-top-row';

  const coordsGroup = document.createElement('div');
  coordsGroup.className = 'deck-repo-coords';

  const breadcrumbs = document.createElement('div');
  breadcrumbs.className = 'coords-breadcrumbs';
  breadcrumbs.innerHTML = `
    <span class="badge-tag badge-tag-nominal"><span class="badge-led"></span>ACTIVE</span>
    ${isCacheHit ? '<span class="badge-tag badge-tag-info">[CACHE_HIT // 0_API_COST]</span>' : ''}
    ${isDemo ? '<span class="badge-tag badge-tag-warning">[DEMO_SNAPSHOT // 0_API_COST]</span>' : ''}
    <span class="coords-owner">${escapeHtml(metadata.owner?.login || owner)}</span>
    <span class="coords-sep">/</span>
    <h1 class="coords-repo">${escapeHtml(metadata.name || repo)}</h1>
    ${metadata.archived ? '<span class="badge-tag badge-tag-warning">[ARCHIVED]</span>' : ''}
    ${metadata.fork ? '<span class="badge-tag">[FORK]</span>' : ''}
  `;
  coordsGroup.appendChild(breadcrumbs);

  if (metadata.description) {
    const desc = document.createElement('p');
    desc.className = 'deck-desc';
    desc.textContent = metadata.description;
    coordsGroup.appendChild(desc);
  }

  deckTop.appendChild(coordsGroup);

  // Deck Action Buttons & Export Triggers
  const actionsGroup = document.createElement('div');
  actionsGroup.className = 'deck-actions';

  // Copy Markdown Report Button
  const copyMdBtn = document.createElement('button');
  copyMdBtn.type = 'button';
  copyMdBtn.id = 'btn-copy-md-report';
  copyMdBtn.className = 'btn btn-secondary btn-sm';
  copyMdBtn.textContent = '[COPY_MD_REPORT]';
  copyMdBtn.title = 'Copy executive markdown summary for PRs or documentation';
  copyMdBtn.addEventListener('click', async () => {
    try {
      const md = generateMarkdownReport(data);
      await navigator.clipboard.writeText(md);
      copyMdBtn.textContent = '[REPORT_COPIED ✓]';
      setTimeout(() => {
        copyMdBtn.textContent = '[COPY_MD_REPORT]';
      }, 2000);
    } catch {
      copyMdBtn.textContent = '[COPY_FAILED]';
    }
  });

  // Export JSON Button
  const exportJsonBtn = document.createElement('button');
  exportJsonBtn.type = 'button';
  exportJsonBtn.id = 'btn-export-json';
  exportJsonBtn.className = 'btn btn-secondary btn-sm';
  exportJsonBtn.textContent = '[EXPORT_JSON]';
  exportJsonBtn.title = 'Download structured JSON telemetry file';
  exportJsonBtn.addEventListener('click', () => {
    const jsonStr = generateJsonReport(data);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `repology-${owner}-${repo}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // Share link trigger
  const shareBtn = document.createElement('button');
  shareBtn.type = 'button';
  shareBtn.id = 'btn-share-url';
  shareBtn.className = 'btn btn-secondary btn-sm';
  shareBtn.textContent = '[SHARE_URL]';
  shareBtn.title = 'Copy direct shareable URL';
  shareBtn.addEventListener('click', async () => {
    try {
      const shareUrl = `${window.location.origin}/?target=${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
      await navigator.clipboard.writeText(shareUrl);
      shareBtn.textContent = '[URL_COPIED ✓]';
      setTimeout(() => {
        shareBtn.textContent = '[SHARE_URL]';
      }, 2000);
    } catch {
      shareBtn.textContent = '[COPY_FAILED]';
    }
  });

  const changeBtn = document.createElement('button');
  changeBtn.type = 'button';
  changeBtn.id = 'btn-change-target';
  changeBtn.className = 'btn btn-primary btn-sm';
  changeBtn.innerHTML = '← CHANGE_TARGET <span class="keycap">ESC</span>';
  changeBtn.addEventListener('click', onChangeRepo);

  const ghLink = document.createElement('a');
  ghLink.className = 'btn btn-secondary btn-sm';
  ghLink.href = sanitizeExternalUrl(
    metadata.html_url,
    `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  );
  ghLink.target = '_blank';
  ghLink.rel = 'noopener noreferrer';
  ghLink.textContent = 'GH_SOURCE ↗';

  // Standalone HTML Dossier Button
  const exportHtmlBtn = document.createElement('button');
  exportHtmlBtn.type = 'button';
  exportHtmlBtn.id = 'btn-export-dossier';
  exportHtmlBtn.className = 'btn btn-secondary btn-sm';
  exportHtmlBtn.textContent = '[HTML_DOSSIER]';
  exportHtmlBtn.title = 'Download self-contained offline HTML architecture report';
  exportHtmlBtn.addEventListener('click', () => {
    const htmlStr = generateHtmlDossier(data);
    const blob = new Blob([htmlStr], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `repology-dossier-${owner}-${repo}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // README Badge Snippet Button
  const badgeBtn = document.createElement('button');
  badgeBtn.type = 'button';
  badgeBtn.id = 'btn-readme-badge';
  badgeBtn.className = 'btn btn-secondary btn-sm';
  badgeBtn.textContent = '[README_BADGE]';
  badgeBtn.title = 'Copy dynamic Repology badge markdown for your repository README';
  badgeBtn.addEventListener('click', async () => {
    const badgeSnippet = `[![Repology Radar](https://img.shields.io/badge/REPOLOGY-RADAR_ORIENTED-000000?style=for-the-badge&logo=radar)](https://repology.vercel.app/?target=${encodeURIComponent(owner)}/${encodeURIComponent(repo)})`;
    try {
      await navigator.clipboard.writeText(badgeSnippet);
      badgeBtn.textContent = '[BADGE_COPIED ✓]';
      setTimeout(() => {
        badgeBtn.textContent = '[README_BADGE]';
      }, 2000);
    } catch {
      badgeBtn.textContent = '[COPY_FAILED]';
    }
  });

  actionsGroup.appendChild(shareBtn);
  actionsGroup.appendChild(copyMdBtn);
  actionsGroup.appendChild(exportJsonBtn);
  // Compare Button
  const vsCompareBtn = document.createElement('button');
  vsCompareBtn.type = 'button';
  vsCompareBtn.id = 'btn-vs-compare';
  vsCompareBtn.className = 'btn btn-secondary btn-sm';
  vsCompareBtn.textContent = '[VS_COMPARE]';
  vsCompareBtn.title = 'Pit this repository against an alternative in a side-by-side benchmark';
  vsCompareBtn.addEventListener('click', () => {
    const defaultAlt =
      owner === 'vitejs'
        ? 'webpack/webpack'
        : owner === 'facebook'
        ? 'vuejs/core'
        : owner === 'expressjs'
        ? 'fastify/fastify'
        : '';
    const opponent = prompt('Enter alternative repository to compare against (owner/repo):', defaultAlt);
    if (opponent && opponent.trim()) {
      onCompare?.(`${owner}/${repo}`, opponent.trim());
    }
  });

  actionsGroup.appendChild(exportHtmlBtn);
  actionsGroup.appendChild(badgeBtn);
  actionsGroup.appendChild(vsCompareBtn);
  actionsGroup.appendChild(changeBtn);
  actionsGroup.appendChild(ghLink);
  deckTop.appendChild(actionsGroup);
  flightDeck.appendChild(deckTop);

  // 3. Tabular Telemetry Matrix Strip
  const teleStrip = document.createElement('div');
  teleStrip.className = 'telemetry-strip';

  const lang = metadata.language;
  const stars = formatCompactNumber(metadata.stargazers_count);
  const forks = formatCompactNumber(metadata.forks_count);
  const issues = formatCompactNumber(metadata.open_issues_count);
  const licenseName = metadata.license?.spdx_id || metadata.license?.name || null;
  const lastUpdated = formatDate(metadata.pushed_at || metadata.updated_at);

  const safeOwner = encodeURIComponent(owner);
  const safeRepo = encodeURIComponent(repo);
  const safeRepoSlug = `${safeOwner}/${safeRepo}`;
  const cadenceWord = escapeHtml((pulse?.label || 'ACTIVE').split(' ')[0]);

  teleStrip.innerHTML = `
    ${lang ? `<div class="tele-node"><span class="tele-key">LANG:</span><span class="tele-val">${escapeHtml(lang)}</span></div>` : ''}
    <div class="tele-node"><span class="tele-key">STARS:</span><span class="tele-val">${escapeHtml(stars)}</span></div>
    <div class="tele-node"><span class="tele-key">FORKS:</span><span class="tele-val">${escapeHtml(forks)}</span></div>
    <div class="tele-node"><span class="tele-key">ISSUES_&_PRS:</span><span class="tele-val">${escapeHtml(issues)}</span></div>
    <div class="tele-node"><span class="tele-key">BRANCH:</span><span class="tele-val"><code>${escapeHtml(defaultBranch)}</code></span></div>
    <div class="tele-node"><span class="tele-key">LICENSE:</span><span class="tele-val">${escapeHtml(formatNullable(licenseName))}</span></div>
    <div class="tele-node"><span class="tele-key">CADENCE:</span><span class="tele-val" style="color: ${safeCssColor(pulse?.color)};">${cadenceWord}</span></div>
    <div class="tele-node"><span class="tele-key">LAST_PUSH:</span><span class="tele-val">${escapeHtml(lastUpdated)}</span></div>
  `;
  flightDeck.appendChild(teleStrip);

  // 3b. Instant Cloud Launchpad & Quick Clone Strip
  const launchpadStrip = document.createElement('div');
  launchpadStrip.className = 'deck-launchpad-strip';

  const launchGroup = document.createElement('div');
  launchGroup.className = 'launchpad-actions';
  launchGroup.innerHTML = `
    <span class="launchpad-label">QUICK_LAUNCH:</span>
    <a href="https://codespaces.new/${safeRepoSlug}" target="_blank" rel="noopener noreferrer" class="launch-chip" title="Launch instant cloud environment in GitHub Codespaces">CODESPACES ↗</a>
    <a href="https://gitpod.io/#https://github.com/${safeRepoSlug}" target="_blank" rel="noopener noreferrer" class="launch-chip" title="Launch instant container in Gitpod">GITPOD ↗</a>
    <a href="https://stackblitz.com/github/${safeRepoSlug}" target="_blank" rel="noopener noreferrer" class="launch-chip" title="Launch web sandbox in StackBlitz">STACKBLITZ ↗</a>
    <a href="https://github.dev/${safeRepoSlug}" target="_blank" rel="noopener noreferrer" class="launch-chip" title="Open in GitHub.dev Web Editor">GITHUB.DEV ↗</a>
    <a href="vscode://vscode.git/clone?url=https://github.com/${safeRepoSlug}.git" class="launch-chip" title="Clone directly into local VS Code">VS_CODE ↗</a>
  `;

  const cloneGroup = document.createElement('div');
  cloneGroup.className = 'clone-actions';

  const cloneCommands = {
    https: `git clone https://github.com/${owner}/${repo}.git`,
    ssh: `git clone git@github.com:${owner}/${repo}.git`,
    cli: `gh repo clone ${owner}/${repo}`,
  };

  cloneGroup.innerHTML = `
    <div class="clone-protocol-toggles" role="group" aria-label="Clone protocol selection">
      <button type="button" class="clone-proto-btn active" data-proto="https">HTTPS</button>
      <button type="button" class="clone-proto-btn" data-proto="ssh">SSH</button>
      <button type="button" class="clone-proto-btn" data-proto="cli">GH_CLI</button>
    </div>
    <div class="clone-input-wrap">
      <code class="clone-cmd-text" id="clone-cmd-display">${escapeHtml(cloneCommands.https)}</code>
      <button type="button" class="btn-copy-clone" id="btn-copy-clone-cmd" title="Copy git clone command to clipboard">[COPY]</button>
    </div>
  `;

  let activeProto = 'https';
  const protoButtons = cloneGroup.querySelectorAll('.clone-proto-btn');
  const cmdDisplay = cloneGroup.querySelector('#clone-cmd-display');
  const copyCloneBtn = cloneGroup.querySelector('#btn-copy-clone-cmd');

  protoButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      protoButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeProto = btn.getAttribute('data-proto');
      if (cmdDisplay) cmdDisplay.textContent = cloneCommands[activeProto];
    });
  });

  copyCloneBtn?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(cloneCommands[activeProto]);
      copyCloneBtn.textContent = '[COPIED ✓]';
      setTimeout(() => {
        copyCloneBtn.textContent = '[COPY]';
      }, 2000);
    } catch {
      copyCloneBtn.textContent = '[FAIL]';
    }
  });

  launchpadStrip.appendChild(launchGroup);
  launchpadStrip.appendChild(cloneGroup);
  flightDeck.appendChild(launchpadStrip);
  resultsConsole.appendChild(flightDeck);

  // 4. Hardware Switchboard Tab Navigation
  const switchboard = document.createElement('nav');
  switchboard.className = 'switchboard-nav';
  switchboard.setAttribute('role', 'tablist');
  switchboard.setAttribute('aria-label', 'Repository telemetry modules');

  const envCount = envData.totalCount || 0;
  const depCount = depData.totalCount || 0;

  const tabs = [
    { id: 'overview', label: '01 // OVERVIEW', badge: '[ROADMAP]' },
    { id: 'architecture', label: '02 // ARCHITECTURE', badge: explainer.architecture?.available ? `[${explainer.architecture.modules?.length || 0}]` : '[LTD]' },
    { id: 'setup', label: '03 // SETUP', badge: `[${setupGuides.length}]` },
    { id: 'deps', label: '04 // DEPENDENCIES', badge: `[${depCount}]` },
    { id: 'env', label: '05 // ENVIRONMENT', badge: `[${envCount}]` },
    { id: 'files', label: '06 // FILE_EXPLORER', badge: `[${contents.length}]` },
    { id: 'contribute', label: '07 // CONTRIBUTE', badge: '' },
    { id: 'readme', label: '08 // README', badge: readmeText ? '[OK]' : '[NONE]' },
  ];

  const panels = {};
  const tabButtons = [];

  tabs.forEach((tab, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'tab';
    btn.id = `tab-${tab.id}`;
    btn.className = `switch-tab ${index === 0 ? 'active' : ''}`;
    btn.setAttribute('aria-selected', index === 0 ? 'true' : 'false');
    btn.setAttribute('tabindex', index === 0 ? '0' : '-1');
    btn.setAttribute('aria-controls', `panel-${tab.id}`);
    btn.innerHTML = `<span>${tab.label}</span> <span class="tab-badge">${tab.badge}</span>`;

    btn.addEventListener('click', () => {
      tabButtons.forEach((b) => {
        b.classList.remove('active');
        b.setAttribute('aria-selected', 'false');
        b.setAttribute('tabindex', '-1');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
      btn.setAttribute('tabindex', '0');

      Object.keys(panels).forEach((pId) => {
        panels[pId].style.display = pId === tab.id ? 'block' : 'none';
      });
      if (tab.id === 'readme' && typeof ensureReadmeMounted === 'function') {
        ensureReadmeMounted();
      }
      if (tab.id === 'contribute' && typeof contributeController?.ensureIssuesLoaded === 'function') {
        contributeController.ensureIssuesLoaded();
      }
      if (window.location.hash !== `#${tab.id}`) {
        try {
          window.history.replaceState(window.history.state ?? null, '', `#${tab.id}`);
        } catch (_) {}
      }
    });

    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        let nextIdx = index;
        if (e.key === 'ArrowRight') nextIdx = (index + 1) % tabButtons.length;
        else if (e.key === 'ArrowLeft') nextIdx = (index - 1 + tabButtons.length) % tabButtons.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = tabButtons.length - 1;
        tabButtons[nextIdx].focus();
        tabButtons[nextIdx].click();
      }
    });

    tabButtons.push(btn);
    switchboard.appendChild(btn);
  });

  resultsConsole.appendChild(switchboard);

  // 5. Panels Container
  const panelsContainer = document.createElement('div');
  panelsContainer.className = 'panels-container';

  // --- Panel 1: Overview Matrix with Your First Contribution Path & Architecture ---
  const overviewPanel = document.createElement('div');
  overviewPanel.id = 'panel-overview';
  overviewPanel.role = 'tabpanel';
  overviewPanel.setAttribute('aria-labelledby', 'tab-overview');
  overviewPanel.style.display = 'block';

  const ovHeader = document.createElement('div');
  ovHeader.className = 'panel-header-bar';
  ovHeader.innerHTML = `
    <div class="panel-header-left">
      <span class="panel-id-label">MODULE // 01_OVERVIEW_&_CONTRIBUTION_PATH</span>
      <span class="badge-tag" style="color: ${safeCssColor(pulse?.color)};">[CADENCE: ${escapeHtml(pulse?.label || 'ACTIVE')}]</span>
      <span class="badge-tag">${escapeHtml(explainer.projectType?.badge || '[TYPE: GENERAL_REPOSITORY]')}</span>
    </div>
    <div class="panel-header-right">
      <span class="badge-tag">[KEYBINDS_ACTIVE: 1-8]</span>
    </div>
  `;
  overviewPanel.appendChild(ovHeader);

  if (isEmptyRepo) {
    renderPartialAlert(
      overviewPanel,
      '[EMPTY_REPOSITORY] This repository has no commits or files yet. Metadata is shown; file tree, setup, and README are empty.'
    );
  }

  // 1. Executive Functionality Explainer Hero Card
  const explainerCard = document.createElement('div');
  explainerCard.className = 'explainer-hero-card';

  const headlineRow = document.createElement('div');
  headlineRow.className = 'explainer-headline-row';
  headlineRow.innerHTML = `
    <div class="explainer-title-group">
      <span class="explainer-section-label">SYSTEM_MISSION // PLAIN_ENGLISH_EXPLANATION</span>
      <span class="badge-tag badge-tag-nominal"><span class="badge-led"></span>SOURCE_GROUNDED</span>
    </div>
    <span class="badge-tag badge-tag-info">${escapeHtml(explainer.projectType?.label || 'Software Repository')}</span>
  `;
  explainerCard.appendChild(headlineRow);

  const pitchPara = document.createElement('p');
  pitchPara.className = 'explainer-pitch';
  pitchPara.textContent =
    explainer.overviewExplanation ||
    explainer.elevatorPitch ||
    metadata.description ||
    'Open-source software repository.';
  explainerCard.appendChild(pitchPara);

  // Feature Capabilities Grid (if features extracted)
  if (explainer.features && explainer.features.length > 0) {
    const featHeader = document.createElement('div');
    featHeader.className = 'explainer-capabilities-heading';
    featHeader.innerHTML = `<span>CORE_CAPABILITIES & HIGHLIGHTS</span> <span class="badge-tag">[${explainer.features.length}_EXTRACTED]</span>`;
    explainerCard.appendChild(featHeader);

    const featGrid = document.createElement('div');
    featGrid.className = 'explainer-features-grid';
    explainer.features.forEach((feat) => {
      const chip = document.createElement('div');
      chip.className = 'feature-chip';
      chip.innerHTML = `
        <span class="feature-bullet">▸</span>
        <span class="feature-text">${escapeHtml(feat)}</span>
      `;
      featGrid.appendChild(chip);
    });
    explainerCard.appendChild(featGrid);
  }
  overviewPanel.appendChild(explainerCard);

  // 1b. Prominent Newcomer Roadmap: Your First Contribution Path
  const roadmapSection = document.createElement('section');
  roadmapSection.className = 'roadmap-section';
  roadmapSection.setAttribute('aria-label', 'Your First Contribution Path');

  const safeEntryUrl = sanitizeExternalUrl(
    explainer.entryPoint?.url || metadata.html_url || `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  );
  const topSetupGuide =
    setupGuides.find((g) => g.command && g.confidence === 'Repository-confirmed') ||
    setupGuides.find((g) => g.command && g.confidence === 'Suggested') ||
    setupGuides[0] ||
    null;
  const issuesDisabled = metadata?.has_issues === false;
  const ghRepoBase = `https://github.com/${safeOwner}/${safeRepo}`;
  const contribHref = detection.contributingFile
    ? `${ghRepoBase}/blob/${encodePathSegments(defaultBranch || 'main')}/${encodePathSegments(detection.contributingFile)}`
    : `${ghRepoBase}#readme`;

  roadmapSection.innerHTML = `
    <div class="roadmap-header-row">
      <h2 class="roadmap-title">Your First Contribution Path</h2>
      <span class="badge-tag badge-tag-nominal">[3_STEP_NEWCOMER_GUIDE]</span>
    </div>
    <div class="roadmap-steps-grid">
      <article class="roadmap-step-card">
        <div class="roadmap-step-eyebrow">
          <span>STEP 01 // UNDERSTAND THE PROJECT</span>
          <span class="badge-tag">${escapeHtml(explainer.projectType?.label || 'Codebase')}</span>
        </div>
        <p class="roadmap-step-desc">
          Start reading at <code>${escapeHtml(explainer.entryPoint?.path || 'README.md')}</code>.
          ${escapeHtml(explainer.architecture?.summary || explainer.entryPoint?.reason || '')}
        </p>
        <div class="roadmap-step-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="roadmap-btn-arch">VIEW_ARCHITECTURE →</button>
          <a href="${escapeHtml(safeEntryUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">OPEN_ENTRY ↗</a>
        </div>
      </article>

      <article class="roadmap-step-card">
        <div class="roadmap-step-eyebrow">
          <span>STEP 02 // SET UP & RUN</span>
          <span class="badge-tag ${
            topSetupGuide?.confidence === 'Repository-confirmed' || topSetupGuide?.confidence === 'Verified'
              ? 'badge-tag-nominal'
              : topSetupGuide?.confidence === 'Suggested'
              ? 'badge-tag-info'
              : 'badge-tag-warning'
          }">[${escapeHtml((topSetupGuide?.confidence || 'Not verified').toUpperCase().replace(/\s+/g, '_'))}]</span>
        </div>
        <p class="roadmap-step-desc">
          ${
            topSetupGuide?.command
              ? `Primary command: <code>${escapeHtml(topSetupGuide.command)}</code> (${escapeHtml(topSetupGuide.evidence || 'manifest')}).`
              : escapeHtml(topSetupGuide?.note || 'No verified setup command detected. Consult the repository README before running commands.')
          }
        </p>
        <div class="roadmap-step-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="roadmap-btn-setup">ALL_SETUP_STEPS →</button>
          ${
            topSetupGuide?.sourceUrl
              ? `<a href="${escapeHtml(sanitizeExternalUrl(topSetupGuide.sourceUrl))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">SOURCE_FILE ↗</a>`
              : ''
          }
        </div>
      </article>

      <article class="roadmap-step-card">
        <div class="roadmap-step-eyebrow">
          <span>STEP 03 // FIRST CONTRIBUTION</span>
          <span class="badge-tag">${issuesDisabled ? '[ISSUES_DISABLED]' : `${escapeHtml(issues)} OPEN_ISSUES_&_PRS`}</span>
        </div>
        <p class="roadmap-step-desc" id="roadmap-step3-status">
          ${
            issuesDisabled
              ? 'GitHub Issues are disabled on this repository. Check open Pull Requests or upstream contribution guidelines.'
              : detection.contributingFile
              ? `Contribution rules found in <code>${escapeHtml(detection.contributingFile)}</code>. Scan live "good first issue" tickets below or inspect open issues on GitHub.`
              : 'No dedicated CONTRIBUTING file detected in root. Scan live beginner-friendly issues below or check README.'
          }
        </p>
        <div id="roadmap-beginner-issues" class="roadmap-issues-box"></div>
        <div class="roadmap-step-actions">
          ${
            !issuesDisabled
              ? `<button type="button" class="btn btn-primary btn-sm" id="roadmap-btn-scan-issues">FIND_BEGINNER_ISSUES</button>`
              : ''
          }
          <a href="${escapeHtml(contribHref)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">${
    detection.contributingFile ? `READ_${escapeHtml(detection.contributingFile.toUpperCase())} ↗` : 'CHECK_README ↗'
  }</a>
          ${
            !issuesDisabled
              ? `<a href="${escapeHtml(ghRepoBase)}/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">GOOD_FIRST_ISSUE ↗</a>`
              : ''
          }
        </div>
      </article>
    </div>
  `;
  overviewPanel.appendChild(roadmapSection);

  roadmapSection.querySelector('#roadmap-btn-arch')?.addEventListener('click', () => {
    switchboard.querySelector('#tab-architecture')?.click();
  });
  roadmapSection.querySelector('#roadmap-btn-setup')?.addEventListener('click', () => {
    switchboard.querySelector('#tab-setup')?.click();
  });
  roadmapSection.querySelector('#roadmap-btn-scan-issues')?.addEventListener('click', () => {
    const statusBox = roadmapSection.querySelector('#roadmap-step3-status');
    if (statusBox) statusBox.textContent = 'Scanning GitHub for open "good first issue" tickets...';
    contributeController?.ensureIssuesLoaded?.();
  });

  // 2. Codebase Anatomy & Navigation Blueprint
  const anatomyBento = document.createElement('div');
  anatomyBento.className = 'anatomy-bento-grid';

  // Left Cell: Where to start reading code
  const entryBlock = document.createElement('div');
  entryBlock.className = 'anatomy-block';
  entryBlock.innerHTML = `
    <div class="anatomy-block-title">
      <span>WHERE_TO_START_READING</span>
      <span class="badge-tag badge-tag-nominal">START_HERE</span>
    </div>
    <div class="entry-point-card">
      <div class="entry-target-row">
        <code class="entry-target-code">${escapeHtml(explainer.entryPoint?.path || 'README.md')}</code>
        <a href="${escapeHtml(safeEntryUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">
          OPEN_IN_GITHUB ↗
        </a>
      </div>
      <p class="entry-reason-text">${escapeHtml(explainer.entryPoint?.reason || 'Primary repository entry point.')}</p>
    </div>
  `;
  anatomyBento.appendChild(entryBlock);

  // Right Cell: Directory Map Table
  const dirBlock = document.createElement('div');
  dirBlock.className = 'anatomy-block';
  let dirRowsHtml = '';
  if (explainer.directoryAnatomy && explainer.directoryAnatomy.length > 0) {
    dirRowsHtml = `
      <div class="directory-anatomy-table-wrap">
        <table class="directory-anatomy-table">
          <tbody>
            ${explainer.directoryAnatomy
              .map(
                (d) => `
              <tr>
                <td class="dir-cell-name">
                  <a href="${escapeHtml(sanitizeExternalUrl(d.url))}" target="_blank" rel="noopener noreferrer">📁 ${escapeHtml(d.name)}/</a>
                </td>
                <td class="dir-cell-badge">
                  <span class="badge-tag">${escapeHtml(d.badge)}</span>
                </td>
                <td class="dir-cell-purpose">${escapeHtml(d.purpose)}</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  } else {
    dirRowsHtml = '<p style="color: var(--text-muted); font-size: 11px;">Flat root structure. No top-level directories detected.</p>';
  }

  dirBlock.innerHTML = `
    <div class="anatomy-block-title">
      <span>ROOT_DIRECTORY_ANATOMY</span>
      <span class="badge-tag">[${explainer.directoryAnatomy?.length || 0}_DIRS]</span>
    </div>
    ${dirRowsHtml}
  `;
  anatomyBento.appendChild(dirBlock);
  overviewPanel.appendChild(anatomyBento);

  // 3. Dependencies & Toolchain (if present)
  if (
    (explainer.runtimeDeps && explainer.runtimeDeps.length > 0) ||
    (explainer.devToolchain && explainer.devToolchain.length > 0)
  ) {
    const depsBlock = document.createElement('div');
    depsBlock.className = 'deps-strip-block';
    let depsHtml = '';
    if (explainer.runtimeDeps && explainer.runtimeDeps.length > 0) {
      depsHtml += `
        <div class="deps-group">
          <span class="deps-label">RUNTIME_DEPENDENCIES:</span>
          <div class="deps-tags-list">
            ${explainer.runtimeDeps.map((d) => `<span class="dep-tag dep-tag-runtime">${escapeHtml(d)}</span>`).join('')}
          </div>
        </div>
      `;
    }
    if (explainer.devToolchain && explainer.devToolchain.length > 0) {
      depsHtml += `
        <div class="deps-group">
          <span class="deps-label">DEVELOPER_TOOLCHAIN:</span>
          <div class="deps-tags-list">
            ${explainer.devToolchain.map((d) => `<span class="dep-tag">${escapeHtml(d)}</span>`).join('')}
          </div>
        </div>
      `;
    }
    depsBlock.innerHTML = depsHtml;
    overviewPanel.appendChild(depsBlock);
  }

  // Bento Split Grid
  const overviewGrid = document.createElement('div');
  overviewGrid.className = 'overview-matrix-grid';

  // Left Cell: Structured Facts & Velocity Pulse
  const factsBlock = document.createElement('div');
  factsBlock.className = 'matrix-block';

  // Language Breakdown Progress Bar
  const langShares = getLanguageShares(languages);
  let langBarHtml = '';
  if (langShares.length > 0) {
    langBarHtml = `
      <div style="margin-bottom: 1.25rem;">
        <div style="display: flex; justify-content: space-between; flex-wrap: wrap; gap: 0.25rem; font-family: var(--font-mono); font-size: 11px; margin-bottom: 0.35rem; color: var(--text-muted);">
          <span>COMPOSITION_SPECTRUM:</span>
          <span>${langShares.map((s) => `${escapeHtml(s.name)} ${s.percent}%`).join(' • ')}</span>
        </div>
        <div style="display: flex; height: 6px; background-color: #111; overflow: hidden; border: 1px solid var(--border-subtle);">
          ${langShares
            .map(
              (s) =>
                `<div style="width: ${s.percent}%; background-color: ${safeCssColor(s.color, '#888888')};" title="${escapeHtml(s.name)}: ${s.percent}%"></div>`
            )
            .join('')}
        </div>
      </div>
    `;
  }

  factsBlock.innerHTML = `
    ${langBarHtml}
    <table class="telemetry-table">
      <tbody>
        <tr>
          <td class="td-label">PRIMARY_LANGUAGE:</td>
          <td class="td-val">${escapeHtml(formatNullable(metadata.language))}</td>
        </tr>
        <tr>
          <td class="td-label">DETECTED_ECOSYSTEMS:</td>
          <td class="td-val">${detection.ecosystems.length > 0 ? escapeHtml(detection.ecosystems.join(', ')) : 'NONE_RECOGNIZED'}</td>
        </tr>
        <tr>
          <td class="td-label">DETECTED_MANIFESTS:</td>
          <td class="td-val">${detection.manifests.length > 0 ? escapeHtml(detection.manifests.join(', ')) : 'NONE_RECOGNIZED'}</td>
        </tr>
        <tr>
          <td class="td-label">PACKAGE_MANAGER:</td>
          <td class="td-val">${escapeHtml(detection.packageManager || (detection.hasConflictingLockfiles ? 'CONFLICTING_LOCKFILES' : 'NONE_DETECTED'))}</td>
        </tr>
        <tr>
          <td class="td-label">MAINTENANCE_CADENCE:</td>
          <td class="td-val" style="color: ${safeCssColor(pulse?.color)};">${escapeHtml(pulse?.label || 'ACTIVE')} (Pushed: ${escapeHtml(pulse?.relativePush || 'Recent')})</td>
        </tr>
        <tr>
          <td class="td-label">LICENSE_COMPLIANCE:</td>
          <td class="td-val">${escapeHtml(pulse?.licenseType || formatNullable(licenseName))}</td>
        </tr>
        <tr>
          <td class="td-label">CI_PIPELINES:</td>
          <td class="td-val">${detection.hasCi ? 'YES (Workflows/CI config)' : 'NONE'}</td>
        </tr>
        <tr>
          <td class="td-label">CONTAINERIZATION:</td>
          <td class="td-val">${detection.hasDocker ? 'YES (Dockerfile/Compose)' : 'NONE'}</td>
        </tr>
      </tbody>
    </table>
  `;
  overviewGrid.appendChild(factsBlock);

  // Right Cell: Quick Module Inspection Triggers
  const triggersBlock = document.createElement('div');
  triggersBlock.className = 'matrix-block';
  triggersBlock.innerHTML = `
    <div class="inspection-trigger-list">
      <button type="button" class="inspection-trigger-btn" id="shortcut-architecture">
        <div class="trigger-left">
          <span class="trigger-title">02 // SOURCE_ARCHITECTURE <span class="keycap">2</span></span>
          <span class="trigger-desc">Entry points, module layers, flow & file responsibilities</span>
        </div>
        <span class="trigger-arrow">→</span>
      </button>

      <button type="button" class="inspection-trigger-btn" id="shortcut-setup">
        <div class="trigger-left">
          <span class="trigger-title">03 // SETUP_SIGNALS <span class="keycap">3</span></span>
          <span class="trigger-desc">${setupGuides.length} source-backed setup commands & confidence tiers</span>
        </div>
        <span class="trigger-arrow">→</span>
      </button>

      <button type="button" class="inspection-trigger-btn" id="shortcut-deps">
        <div class="trigger-left">
          <span class="trigger-title">04 // DEPENDENCIES <span class="keycap">4</span></span>
          <span class="trigger-desc">${depCount} manifest packages & toolchain signatures</span>
        </div>
        <span class="trigger-arrow">→</span>
      </button>

      <button type="button" class="inspection-trigger-btn" id="shortcut-env">
        <div class="trigger-left">
          <span class="trigger-title">05 // ENV_&_CONFIG <span class="keycap">5</span></span>
          <span class="trigger-desc">${envCount} environment parameters & secrets detection</span>
        </div>
        <span class="trigger-arrow">→</span>
      </button>

      <button type="button" class="inspection-trigger-btn" id="shortcut-files">
        <div class="trigger-left">
          <span class="trigger-title">06 // FILE_EXPLORER <span class="keycap">6</span></span>
          <span class="trigger-desc">${contents.length} top-level entries with folder expansion</span>
        </div>
        <span class="trigger-arrow">→</span>
      </button>

      <button type="button" class="inspection-trigger-btn" id="shortcut-contribute">
        <div class="trigger-left">
          <span class="trigger-title">07 // CONTRIBUTION_OPPORTUNITIES <span class="keycap">7</span></span>
          <span class="trigger-desc">Beginner issues, PRs, and contributing guidelines</span>
        </div>
        <span class="trigger-arrow">→</span>
      </button>

      <button type="button" class="inspection-trigger-btn" id="shortcut-readme">
        <div class="trigger-left">
          <span class="trigger-title">08 // README_TERMINAL <span class="keycap">8</span></span>
          <span class="trigger-desc">Sanitized markdown preview with table of contents & raw toggle</span>
        </div>
        <span class="trigger-arrow">→</span>
      </button>
    </div>
  `;
  overviewGrid.appendChild(triggersBlock);

  overviewPanel.appendChild(overviewGrid);

  // Analysis Confidence & Transparency Disclosure (Priority 3D)
  const conf = explainer.architecture?.confidenceBreakdown;
  if (conf) {
    const confDetails = document.createElement('details');
    confDetails.className = 'confidence-disclosure';
    confDetails.innerHTML = `
      <summary class="confidence-summary">
        <span>ANALYSIS_CONFIDENCE // OBSERVED_FACTS VS INFERENCES</span>
        <span class="badge-tag">[EXPAND_EVIDENCE_SCOPE]</span>
      </summary>
      <div class="confidence-grid">
        <div class="confidence-col">
          <div class="deps-label">OBSERVED_IN_FILES</div>
          <ul>${(conf.directlyObservedInFiles || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('') || '<li>None</li>'}</ul>
        </div>
        <div class="confidence-col">
          <div class="deps-label">FROM_GITHUB_API</div>
          <ul>${(conf.fromGitHubApi || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('') || '<li>None</li>'}</ul>
        </div>
        <div class="confidence-col">
          <div class="deps-label">INFERRED_BY_REPOLOGY</div>
          <ul>${(conf.inferredByRepology || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('') || '<li>None</li>'}</ul>
        </div>
        <div class="confidence-col">
          <div class="deps-label">MISSING_OR_UNAVAILABLE</div>
          <ul>${(conf.missingOrUnavailable || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('') || '<li>None identified</li>'}</ul>
        </div>
      </div>
    `;
    overviewPanel.appendChild(confDetails);
  }

  panelsContainer.appendChild(overviewPanel);
  panels['overview'] = overviewPanel;

  // Shortcut navigation (immediate, synchronous binding)
  const wireShortcut = (btnId, tabId) => {
    triggersBlock.querySelector(`#${btnId}`)?.addEventListener('click', () => {
      switchboard.querySelector(`#${tabId}`)?.click();
    });
  };
  wireShortcut('shortcut-architecture', 'tab-architecture');
  wireShortcut('shortcut-setup', 'tab-setup');
  wireShortcut('shortcut-deps', 'tab-deps');
  wireShortcut('shortcut-env', 'tab-env');
  wireShortcut('shortcut-files', 'tab-files');
  wireShortcut('shortcut-contribute', 'tab-contribute');
  wireShortcut('shortcut-readme', 'tab-readme');

  // --- Panel 2: Architecture Overview ---
  const architecturePanel = document.createElement('div');
  architecturePanel.id = 'panel-architecture';
  architecturePanel.role = 'tabpanel';
  architecturePanel.setAttribute('aria-labelledby', 'tab-architecture');
  architecturePanel.style.display = 'none';
  renderArchitecture(architecturePanel, {
    architecture: explainer.architecture,
    owner,
    repo,
    defaultBranch,
  });
  panelsContainer.appendChild(architecturePanel);
  panels['architecture'] = architecturePanel;

  // --- Panel 3: Setup Signals ---
  const setupPanel = document.createElement('div');
  setupPanel.id = 'panel-setup';
  setupPanel.role = 'tabpanel';
  setupPanel.setAttribute('aria-labelledby', 'tab-setup');
  setupPanel.style.display = 'none';
  renderSetup(setupPanel, {
    guides: setupGuides,
    owner,
    repo,
  });
  panelsContainer.appendChild(setupPanel);
  panels['setup'] = setupPanel;

  // --- Panel 4: Dependency & Supply Chain Audit ---
  const depsPanel = document.createElement('div');
  depsPanel.id = 'panel-deps';
  depsPanel.role = 'tabpanel';
  depsPanel.setAttribute('aria-labelledby', 'tab-deps');
  depsPanel.style.display = 'none';
  renderDependencies(depsPanel, {
    depData,
    owner,
    repo,
  });
  panelsContainer.appendChild(depsPanel);
  panels['deps'] = depsPanel;

  // --- Panel 5: Environment & Configuration Radar ---
  const envPanel = document.createElement('div');
  envPanel.id = 'panel-env';
  envPanel.role = 'tabpanel';
  envPanel.setAttribute('aria-labelledby', 'tab-env');
  envPanel.style.display = 'none';
  renderEnv(envPanel, {
    envData,
    owner,
    repo,
  });
  panelsContainer.appendChild(envPanel);
  panels['env'] = envPanel;

  // --- Panel 6: File Explorer ---
  const filesPanel = document.createElement('div');
  filesPanel.id = 'panel-files';
  filesPanel.role = 'tabpanel';
  filesPanel.setAttribute('aria-labelledby', 'tab-files');
  filesPanel.style.display = 'none';
  renderFiles(filesPanel, {
    entries: contents,
    owner,
    repo,
    defaultBranch,
    error: contentsError,
    demoMode: Boolean(isDemo),
    treeEntries,
    treeTruncated,
    isEmptyRepo,
    signal,
  });
  panelsContainer.appendChild(filesPanel);
  panels['files'] = filesPanel;

  // --- Panel 7: Contribute Matrix ---
  const contributePanel = document.createElement('div');
  contributePanel.id = 'panel-contribute';
  contributePanel.role = 'tabpanel';
  contributePanel.setAttribute('aria-labelledby', 'tab-contribute');
  contributePanel.style.display = 'none';
  const contributeController = renderContribute(contributePanel, {
    owner,
    repo,
    metadata,
    detection,
    defaultBranch,
    lazyIssues: true,
    demoMode: Boolean(isDemo),
    signal,
    onIssuesLoaded: ({ ok, issues: loadedIssues, error: issuesErr, disabled }) => {
      const box = roadmapSection.querySelector('#roadmap-beginner-issues');
      const statusBox = roadmapSection.querySelector('#roadmap-step3-status');
      const scanBtn = roadmapSection.querySelector('#roadmap-btn-scan-issues');
      if (disabled) {
        if (scanBtn) scanBtn.style.display = 'none';
        if (statusBox) statusBox.textContent = 'GitHub Issues are disabled on this repository.';
        return;
      }
      if (!ok) {
        if (scanBtn) scanBtn.textContent = 'RETRY_BEGINNER_ISSUES';
        if (statusBox) statusBox.textContent = `Could not fetch beginner issues: ${issuesErr?.message || 'API unavailable'}`;
        return;
      }
      if (scanBtn) scanBtn.style.display = 'none';
      if (!box) return;
      if (Array.isArray(loadedIssues) && loadedIssues.length > 0) {
        if (statusBox) statusBox.textContent = `Found ${loadedIssues.length} open issue(s) labeled "good first issue":`;
        box.innerHTML = loadedIssues
          .slice(0, 3)
          .map((item) => {
            const safeUrl = escapeHtml(sanitizeExternalUrl(item.html_url, `${ghRepoBase}/issues`));
            return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" class="roadmap-issue-chip">#${escapeHtml(item.number)} ${escapeHtml(item.title)} ↗</a>`;
          })
          .join('');
      } else {
        if (statusBox) statusBox.textContent = 'No open issues labeled "good first issue" were found. Browse all open issues on GitHub.';
      }
    },
  });
  panelsContainer.appendChild(contributePanel);
  panels['contribute'] = contributePanel;

  // --- Panel 8: README Terminal (lazy-loaded to keep marked/DOMPurify out of initial bundle) ---
  const readmePanel = document.createElement('div');
  readmePanel.id = 'panel-readme';
  readmePanel.role = 'tabpanel';
  readmePanel.setAttribute('aria-labelledby', 'tab-readme');
  readmePanel.style.display = 'none';

  let readmeMounted = false;
  let readmeLoading = false;
  function ensureReadmeMounted() {
    if (readmeMounted || readmeLoading) return;
    readmeLoading = true;
    readmePanel.innerHTML = '<div class="skeleton-terminal" role="status"><div class="skeleton-stream-bar"><span class="radar-blip"></span><span class="loading-status-text">&gt; LOADING_README_SANITIZER...</span></div></div>';
    import('./render-readme.js')
      .then(({ renderReadme }) => {
        readmeMounted = true;
        renderReadme(readmePanel, {
          readmeText,
          owner,
          repo,
          defaultBranch,
          error: readmeError,
        });
      })
      .catch(() => {
        readmeLoading = false;
        readmePanel.innerHTML = '<div class="radar-telemetry-error" role="alert"><div class="error-headline">[README_RENDERER_LOAD_FAILED]</div></div>';
      });
  }
  if (window.location.hash === '#readme') {
    ensureReadmeMounted();
  }
  panelsContainer.appendChild(readmePanel);
  panels['readme'] = readmePanel;

  resultsConsole.appendChild(panelsContainer);
  container.appendChild(resultsConsole);

  // Deep-link anchor initialization: #architecture, #env, #setup, #files, etc.
  const initialHash = (window.location.hash || '').replace(/^#\/?/, '').replace(/^tab-/, '');
  if (initialHash && tabs.some((t) => t.id === initialHash)) {
    const targetTabBtn = switchboard.querySelector(`#tab-${initialHash}`);
    if (targetTabBtn) {
      targetTabBtn.click();
    }
  }
}
