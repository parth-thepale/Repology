/**
 * INDUSTRIAL MODERNIST RESULTS CONTROL CONSOLE
 * Flight deck telemetry, language composition bar, maintenance pulse,
 * report exports ([COPY_MARKDOWN], [EXPORT_JSON]), and hardware switchboard tabs.
 */

import {
  formatCompactNumber,
  formatNullable,
  formatDate,
  formatTimestamp,
  escapeHtml,
  sanitizeExternalUrl,
  encodePathSegments,
  safeCssColor,
  buildGithubFileUrl,
  copyTextToClipboard,
  showButtonFeedback,
  triggerBlobDownload,
  announceLiveStatus,
} from '../core/formatters.js';
import { formatResetCountdown, formatResetTime, sessionRateLimit } from '../services/github-api.js';
import { generateMarkdownReport, generateJsonReport } from '../services/repository-service.js';
import { generateHtmlDossier } from '../services/dossier-generator.js';
import { explainRepository } from '../core/repo-explainer.js';
import { summarizeRunCommands } from '../core/setup-guides.js';
import { computeBeginnerFriendlinessScore } from '../core/beginner-score.js';
import { buildBeginnerScoreSection } from './render-beginner-score.js';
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
export function renderResults(container, { data, onChangeRepo, onCompare, onRetryRefresh, staleError = null, signal }) {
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
    languagesError = null,
    manifestError = null,
    manifestSkippedReason = null,
    envCandidateName = null,
    envError = null,
    envSkippedReason = null,
    ciError = null,
    ciSkippedReason = null,
    pulse,
    explainer = data.explainer ||
      explainRepository({
        metadata,
        readmeText,
        contents,
        treeEntries: data.treeEntries || [],
        treeError: data.treeError || null,
        packageJsonContent: null,
        owner,
        repo,
        defaultBranch,
      }),
    isPartial,
    isCacheHit,
    revalidated = false,
    wasRefreshed = false,
    cacheSource = null,
    isStaleCache = false,
    fetchedAt = null,
    cachedIssues = null,
    isDemo,
    isEmptyRepo = false,
    treeEntries = [],
    treeTruncated = false,
    treeError = null,
    isIncompleteTree = false,
    ciWorkflowPath = null,
    beginnerScore = null,
    envData = data.envData || { hasEnvFile: false, entries: [] },
    depData = data.depData || { hasManifest: false, totalCount: 0 },
  } = data;

  const isCachedNonDemo = Boolean((isCacheHit || isStaleCache || staleError) && !isDemo);
  const scoreContext = {
    contents,
    contentsError,
    treeEntries,
    treeTruncated,
    treeError,
    readmeText,
    readmeError,
    ciWorkflow: ciWorkflowPath ? { path: ciWorkflowPath } : null,
    isEmptyRepo,
  };
  let currentBeginnerScore =
    beginnerScore ||
    computeBeginnerFriendlinessScore({
      owner,
      repo,
      defaultBranch,
      metadata,
      detection,
      ...scoreContext,
      isStaleCache: Boolean((isStaleCache || staleError) && !isDemo),
      isCacheHit: Boolean(isCacheHit && !isDemo),
      isDemo: Boolean(isDemo),
      issueScan: null,
    });
  const resultsConsole = document.createElement('div');
  resultsConsole.className = 'results-console';

  // 1a. Cached Results / Stale Rate-Limit Preserved Banner
  if (isCachedNonDemo) {
    const cacheBanner = document.createElement('div');
    const isRateLimitFallback = staleError?.kind === 'rate-limit';
    const isSecondaryLimit = isRateLimitFallback && staleError?.limitType === 'secondary';
    cacheBanner.className = `cached-analysis-banner ${staleError ? 'cached-analysis-banner-stale' : ''}`;
    cacheBanner.setAttribute('role', staleError ? 'alert' : 'status');
    if (isRateLimitFallback) {
      cacheBanner.dataset.rateLimitError = 'true';
      cacheBanner.dataset.rateLimitKind = isSecondaryLimit ? 'secondary' : 'primary';
    }

    const fetchedLabel = formatTimestamp(fetchedAt);
    const primaryResetEpoch = staleError?.primaryResetEpoch ?? staleError?.rateLimitReset ?? sessionRateLimit.resetEpoch;
    const secondaryResetEpoch = staleError?.secondaryResetEpoch ?? sessionRateLimit.secondaryResetEpoch;
    const retryAfterSec = staleError?.retryAfterSeconds ?? sessionRateLimit.retryAfterSeconds;

    let statusDetail = `Showing cached repository analysis (last fetched ${fetchedLabel}, 0 API calls). Cached metrics and issues may have changed since fetch.`;
    let countdownHtml = '';
    if (isRateLimitFallback) {
      if (isSecondaryLimit) {
        const secCd = secondaryResetEpoch ? formatResetCountdown(secondaryResetEpoch) : '';
        statusDetail = `GitHub secondary rate-limit cooldown active (${
          retryAfterSec !== null ? `Retry-After ${retryAfterSec}s` : 'wait briefly'
        }). Serving preserved cached analysis from ${fetchedLabel}.`;
        if (secondaryResetEpoch) {
          countdownHtml = `<span class="badge-tag badge-tag-warning">RETRY_IN: <span data-rate-limit-countdown="secondary" data-reset-epoch="${secondaryResetEpoch}">${escapeHtml(secCd)}</span></span>`;
        }
      } else {
        const priCd = primaryResetEpoch ? formatResetCountdown(primaryResetEpoch) : '';
        const priClock = staleError?.primaryResetFormatted || staleError?.resetTimeFormatted || (primaryResetEpoch ? formatResetTime(primaryResetEpoch) : null);
        statusDetail = `GitHub API quota exhausted (0/${
          staleError?.rateLimitLimit || sessionRateLimit.limit || (sessionRateLimit.hasCustomToken ? 5000 : 60)
        }). Serving preserved cached analysis from ${fetchedLabel}.${
          priClock ? ` Primary reset at ~${priClock}.` : ''
        }`;
        if (primaryResetEpoch) {
          countdownHtml = `<span class="badge-tag badge-tag-critical">RESETS_IN: <span data-rate-limit-countdown="primary" data-reset-epoch="${primaryResetEpoch}">${escapeHtml(priCd)}</span></span>`;
        }
      }
    } else if (staleError) {
      statusDetail = `Live refresh unavailable (${staleError.message || staleError.kind}). Serving preserved cached analysis from ${fetchedLabel}.`;
    }

    cacheBanner.innerHTML = `
      <div class="cached-banner-body">
        <span class="badge-tag ${staleError ? 'badge-tag-warning' : 'badge-tag-info'}" data-cache-banner-badge="true">
          [${staleError ? 'STALE_CACHE // LIVE_BLOCKED' : `CACHED_DATA // ${escapeHtml(fetchedLabel)}`}]
        </span>
        <span class="cached-banner-text" data-cache-banner-text="true">${escapeHtml(statusDetail)}</span>
        ${countdownHtml}
      </div>
      <div class="cached-banner-actions"></div>
    `;

    const bannerActions = cacheBanner.querySelector('.cached-banner-actions');
    if (isRateLimitFallback && !isSecondaryLimit) {
      const patBtn = document.createElement('button');
      patBtn.type = 'button';
      patBtn.className = 'btn btn-secondary btn-sm';
      patBtn.textContent = 'CONFIGURE_PAT_TOKEN ⚙';
      patBtn.addEventListener('click', () => {
        document.getElementById('header-rate-telemetry')?.click();
      });
      bannerActions?.appendChild(patBtn);
    }

    let refreshBtn = null;
    if (typeof onRetryRefresh === 'function') {
      refreshBtn = document.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.id = 'btn-cached-retry-refresh';
      refreshBtn.className = 'btn btn-primary btn-sm';
      const waitingPrimary = isRateLimitFallback && !isSecondaryLimit && sessionRateLimit.isLimited;
      refreshBtn.textContent = waitingPrimary ? 'WAITING_FOR_QUOTA...' : staleError ? 'RETRY_LIVE_REFRESH ↵' : 'REFRESH_LIVE ↻';
      refreshBtn.disabled = Boolean(waitingPrimary);
      refreshBtn.addEventListener('click', onRetryRefresh);
      bannerActions?.appendChild(refreshBtn);
    }

    if (isRateLimitFallback) {
      cacheBanner.__onRateLimitRecovered = () => {
        if (cacheBanner.dataset.rateLimitRecovered === 'true') return;
        cacheBanner.dataset.rateLimitRecovered = 'true';
        const b = cacheBanner.querySelector('[data-cache-banner-badge="true"]');
        if (b) {
          b.className = 'badge-tag badge-tag-nominal';
          b.textContent = '[QUOTA_RECOVERED // READY]';
        }
        const t = cacheBanner.querySelector('[data-cache-banner-text="true"]');
        if (t) {
          t.textContent = `GitHub quota recovered. Cached snapshot from ${fetchedLabel} is still displayed -- click Retry to fetch live data.`;
        }
        cacheBanner.querySelectorAll('[data-rate-limit-countdown]').forEach((el) => {
          el.textContent = 'READY';
        });
        if (refreshBtn) {
          refreshBtn.disabled = false;
          refreshBtn.textContent = 'RETRY_LIVE_REFRESH ↵';
        }
      };
    }

    resultsConsole.appendChild(cacheBanner);
  }

  // 1b. Incomplete Tree & Partial Telemetry Alert Banners
  if (!isEmptyRepo && (treeTruncated || treeError || contentsError)) {
    const treeAlert = document.createElement('div');
    treeAlert.className = 'incomplete-tree-banner';
    treeAlert.setAttribute('role', 'status');
    const badgeLabel = treeTruncated
      ? '[INCOMPLETE_TREE // TRUNCATED_BY_GITHUB]'
      : contentsError
      ? '[INCOMPLETE_TREE // TREE_UNAVAILABLE]'
      : '[INCOMPLETE_TREE // ROOT_ONLY_FALLBACK]';
    const treeMsg = treeTruncated
      ? 'GitHub truncated the recursive repository tree due to size. Root entries remain browsable via lazy folder expansion, while nested modules and CI paths may be incomplete.'
      : contentsError
      ? `Repository tree could not be loaded (${contentsError.message || 'API error'}). File Explorer and Architecture are limited.`
      : `Recursive git tree failed (${treeError?.message || 'API unavailable'}). Showing root directory contents fallback only.`;
    treeAlert.innerHTML = `
      <span class="badge-tag badge-tag-warning">${escapeHtml(badgeLabel)}</span>
      <span>${escapeHtml(treeMsg)}</span>
    `;
    resultsConsole.appendChild(treeAlert);
  }

  if (isPartial) {
    const failedParts = [];
    if (readmeError) {
      failedParts.push(`README_BUFFER (${readmeError.message || 'unavailable'})`);
    }
    if (languagesError) {
      failedParts.push(`Languages breakdown (${languagesError.message || 'unavailable'})`);
    }
    if (manifestError) {
      failedParts.push(`Package manifest (${manifestError.message || 'unavailable'})`);
    }
    if (envError) {
      failedParts.push(`Environment template (${envError.message || 'unavailable'})`);
    }
    if (ciError) {
      failedParts.push(`CI workflow (${ciError.message || 'unavailable'})`);
    }
    if (failedParts.length > 0) {
      renderPartialAlert(
        resultsConsole,
        `[PARTIAL_TELEMETRY] ${failedParts.join('; ')} could not be loaded. Showing available data.`,
        typeof onRetryRefresh === 'function' ? onRetryRefresh : null
      );
    }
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
    <span class="badge-tag badge-tag-nominal">ACTIVE</span>
    ${
      isCachedNonDemo
        ? `<span class="badge-tag ${isStaleCache || staleError ? 'badge-tag-warning' : 'badge-tag-info'}">[${
            isStaleCache || staleError ? 'STALE_CACHE' : 'CACHE_HIT'
          } // ${escapeHtml(formatTimestamp(fetchedAt))}]</span>`
        : ''
    }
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

  const freshnessBar = document.createElement('div');
  freshnessBar.className = 'freshness-status-bar';
  const freshnessStateLabel = isDemo
    ? 'Static offline demo snapshot (sample data)'
    : isStaleCache || staleError
      ? 'Stale cache fallback — refresh failed'
      : revalidated
        ? 'Cached snapshot (HTTP 304 revalidated)'
        : isCacheHit
          ? `Cached response (${cacheSource || 'local cache'})`
          : wasRefreshed
            ? 'Live GitHub REST API (Refreshed)'
            : 'Live GitHub REST API (Fresh fetch)';
  freshnessBar.innerHTML = `
    <span><strong>Source:</strong> ${escapeHtml(freshnessStateLabel)}</span>
    <span aria-hidden="true">·</span>
    <span><strong>Fetched:</strong> <span class="mono-val">${escapeHtml(isDemo ? 'Static fixture' : formatTimestamp(fetchedAt))}</span></span>
    ${
      typeof onRetryRefresh === 'function' && !isDemo
        ? '<button type="button" class="btn btn-secondary btn-sm" id="btn-refresh-analysis" aria-label="Refresh analysis from GitHub API">Refresh ↻</button>'
        : ''
    }
  `;
  const refreshAnalysisBtn = freshnessBar.querySelector('#btn-refresh-analysis');
  if (refreshAnalysisBtn && typeof onRetryRefresh === 'function') {
    refreshAnalysisBtn.addEventListener('click', () => {
      refreshAnalysisBtn.disabled = true;
      refreshAnalysisBtn.setAttribute('aria-busy', 'true');
      refreshAnalysisBtn.textContent = 'Refreshing...';
      announceLiveStatus(`Refreshing analysis for ${owner}/${repo} from GitHub API.`);
      onRetryRefresh();
    });
  }
  coordsGroup.appendChild(freshnessBar);

  deckTop.appendChild(coordsGroup);

  // Deck Action Buttons & Export Triggers
  const actionsGroup = document.createElement('div');
  actionsGroup.className = 'deck-actions';

  // Copy Markdown Report Button
  const copyMdBtn = document.createElement('button');
  copyMdBtn.type = 'button';
  copyMdBtn.id = 'btn-copy-md-report';
  copyMdBtn.className = 'btn btn-secondary btn-sm';
  copyMdBtn.textContent = 'Copy Markdown';
  copyMdBtn.title = 'Copy markdown summary for PRs or documentation';
  copyMdBtn.addEventListener('click', async () => {
    const md = generateMarkdownReport(data);
    const ok = await copyTextToClipboard(md);
    if (ok) {
      showButtonFeedback(copyMdBtn, 'Copied ✓', { resetText: 'Copy Markdown' });
      announceLiveStatus('Copied repository Markdown summary to clipboard.');
    } else {
      showButtonFeedback(copyMdBtn, 'Copy Failed', { resetText: 'Copy Markdown', isError: true });
      announceLiveStatus('Could not copy Markdown summary to clipboard.');
    }
  });

  // Export JSON Button
  const exportJsonBtn = document.createElement('button');
  exportJsonBtn.type = 'button';
  exportJsonBtn.id = 'btn-export-json';
  exportJsonBtn.className = 'btn btn-secondary btn-sm';
  exportJsonBtn.textContent = 'Export JSON';
  exportJsonBtn.title = 'Download structured JSON summary';
  exportJsonBtn.addEventListener('click', () => {
    const jsonStr = generateJsonReport(data);
    const ok = triggerBlobDownload(jsonStr, `repology-${owner}-${repo}.json`, 'application/json');
    if (ok) {
      showButtonFeedback(exportJsonBtn, 'Exported ✓', { resetText: 'Export JSON' });
      announceLiveStatus(`Exported JSON report repology-${owner}-${repo}.json.`);
    } else {
      showButtonFeedback(exportJsonBtn, 'Export Failed', { resetText: 'Export JSON', isError: true });
      announceLiveStatus('Failed to export JSON report.');
    }
  });

  // Share link trigger
  const shareBtn = document.createElement('button');
  shareBtn.type = 'button';
  shareBtn.id = 'btn-share-url';
  shareBtn.className = 'btn btn-secondary btn-sm';
  shareBtn.textContent = 'Share Link';
  shareBtn.title = 'Copy direct shareable URL for this repository';
  shareBtn.addEventListener('click', async () => {
    const shareUrl = `${window.location.origin}/?target=${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      showButtonFeedback(shareBtn, 'Link Copied ✓', { resetText: 'Share Link' });
      announceLiveStatus('Copied shareable repository URL to clipboard.');
    } else {
      showButtonFeedback(shareBtn, 'Copy Failed', { resetText: 'Share Link', isError: true });
      announceLiveStatus('Could not copy shareable URL.');
    }
  });

  const changeBtn = document.createElement('button');
  changeBtn.type = 'button';
  changeBtn.id = 'btn-change-target';
  changeBtn.className = 'btn btn-primary btn-sm';
  changeBtn.textContent = '← Change Repo';
  changeBtn.setAttribute('aria-label', 'Analyze a different repository');
  changeBtn.addEventListener('click', onChangeRepo);

  const ghLink = document.createElement('a');
  ghLink.className = 'btn btn-secondary btn-sm';
  ghLink.href = sanitizeExternalUrl(
    metadata.html_url,
    `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  );
  ghLink.target = '_blank';
  ghLink.rel = 'noopener noreferrer';
  ghLink.innerHTML = 'GitHub <span aria-hidden="true">↗</span>';
  ghLink.setAttribute('aria-label', `Open ${owner}/${repo} on GitHub`);

  // Standalone HTML Dossier Button
  const exportHtmlBtn = document.createElement('button');
  exportHtmlBtn.type = 'button';
  exportHtmlBtn.id = 'btn-export-dossier';
  exportHtmlBtn.className = 'btn btn-secondary btn-sm';
  exportHtmlBtn.textContent = 'HTML Report';
  exportHtmlBtn.title = 'Download self-contained offline HTML report';
  exportHtmlBtn.addEventListener('click', () => {
    const htmlStr = generateHtmlDossier(data);
    const ok = triggerBlobDownload(htmlStr, `repology-dossier-${owner}-${repo}.html`, 'text/html;charset=utf-8');
    if (ok) {
      showButtonFeedback(exportHtmlBtn, 'Downloaded ✓', { resetText: 'HTML Report' });
      announceLiveStatus(`Downloaded HTML report repology-dossier-${owner}-${repo}.html.`);
    } else {
      showButtonFeedback(exportHtmlBtn, 'Export Failed', { resetText: 'HTML Report', isError: true });
      announceLiveStatus('Failed to download HTML report.');
    }
  });

  // README Badge Snippet Button
  const badgeBtn = document.createElement('button');
  badgeBtn.type = 'button';
  badgeBtn.id = 'btn-readme-badge';
  badgeBtn.className = 'btn btn-secondary btn-sm';
  badgeBtn.textContent = 'README Badge';
  badgeBtn.title = 'Copy static Markdown badge linking to this repository on Repology';
  badgeBtn.addEventListener('click', async () => {
    const badgeSnippet = `[![Explore on Repology](https://img.shields.io/badge/Repology-Open_Repository_Explorer-000000?style=flat-square)](https://repology.vercel.app/?target=${encodeURIComponent(owner)}/${encodeURIComponent(repo)})`;
    const ok = await copyTextToClipboard(badgeSnippet);
    if (ok) {
      showButtonFeedback(badgeBtn, 'Badge Copied ✓', { resetText: 'README Badge' });
      announceLiveStatus('Copied README Markdown badge snippet to clipboard.');
    } else {
      showButtonFeedback(badgeBtn, 'Copy Failed', { resetText: 'README Badge', isError: true });
      announceLiveStatus('Could not copy README Markdown badge snippet.');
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
    ${lang ? `<div class="tele-node"><span class="tele-key">Language:</span><span class="tele-val">${escapeHtml(lang)}</span></div>` : ''}
    <div class="tele-node"><span class="tele-key">Stars:</span><span class="tele-val">${escapeHtml(stars)}</span></div>
    <div class="tele-node"><span class="tele-key">Forks:</span><span class="tele-val">${escapeHtml(forks)}</span></div>
    <div class="tele-node"><span class="tele-key">${isCachedNonDemo ? 'Issues & PRs (Cached):' : 'Issues & PRs:'}</span><span class="tele-val">${escapeHtml(issues)}</span></div>
    <div class="tele-node"><span class="tele-key">Branch:</span><span class="tele-val"><code>${escapeHtml(defaultBranch)}</code></span></div>
    <div class="tele-node"><span class="tele-key">License:</span><span class="tele-val">${escapeHtml(formatNullable(licenseName))}</span></div>
    <div class="tele-node"><span class="tele-key">Activity:</span><span class="tele-val" style="color: ${safeCssColor(pulse?.color)};">${cadenceWord}</span></div>
    <div class="tele-node"><span class="tele-key">Last Push:</span><span class="tele-val">${escapeHtml(lastUpdated)}</span></div>
  `;
  flightDeck.appendChild(teleStrip);

  // 3b. Instant Cloud Launchpad & Quick Clone Strip
  const launchpadStrip = document.createElement('div');
  launchpadStrip.className = 'deck-launchpad-strip';

  const launchGroup = document.createElement('div');
  launchGroup.className = 'launchpad-actions';
  launchGroup.innerHTML = `
    <span class="launchpad-label">Open In:</span>
    <a href="https://codespaces.new/${safeRepoSlug}" target="_blank" rel="noopener noreferrer" class="launch-chip" title="Launch in GitHub Codespaces">Codespaces <span aria-hidden="true">↗</span></a>
    <a href="https://gitpod.io/#https://github.com/${safeRepoSlug}" target="_blank" rel="noopener noreferrer" class="launch-chip" title="Launch in Gitpod">Gitpod <span aria-hidden="true">↗</span></a>
    <a href="https://stackblitz.com/github/${safeRepoSlug}" target="_blank" rel="noopener noreferrer" class="launch-chip" title="Open in StackBlitz">StackBlitz <span aria-hidden="true">↗</span></a>
    <a href="https://github.dev/${safeRepoSlug}" target="_blank" rel="noopener noreferrer" class="launch-chip" title="Open in github.dev Editor">github.dev <span aria-hidden="true">↗</span></a>
    <a href="vscode://vscode.git/clone?url=https://github.com/${safeRepoSlug}.git" class="launch-chip" title="Clone into VS Code">VS Code <span aria-hidden="true">↗</span></a>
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
      <button type="button" class="clone-proto-btn" data-proto="cli">GitHub CLI</button>
    </div>
    <div class="clone-input-wrap">
      <code class="clone-cmd-text" id="clone-cmd-display">${escapeHtml(cloneCommands.https)}</code>
      <button type="button" class="btn-copy-clone" id="btn-copy-clone-cmd" aria-label="Copy git clone command" title="Copy git clone command to clipboard">Copy</button>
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
    const ok = await copyTextToClipboard(cloneCommands[activeProto]);
    if (ok) {
      showButtonFeedback(copyCloneBtn, 'Copied ✓', { resetText: 'Copy' });
      announceLiveStatus(`Copied ${activeProto.toUpperCase()} clone command to clipboard.`);
    } else {
      showButtonFeedback(copyCloneBtn, 'Failed', { resetText: 'Copy', isError: true });
      announceLiveStatus('Failed to copy clone command.');
    }
  });

  launchpadStrip.appendChild(launchGroup);
  launchpadStrip.appendChild(cloneGroup);
  flightDeck.appendChild(launchpadStrip);
  resultsConsole.appendChild(flightDeck);

  // 4. Repository Section Tabs (WAI-ARIA Tablist)
  const switchboard = document.createElement('nav');
  switchboard.className = 'switchboard-nav';
  switchboard.setAttribute('role', 'tablist');
  switchboard.setAttribute('aria-label', 'Repository analysis sections');

  const envCount = envData.totalCount || 0;
  const depCount = depData.totalCount || 0;

  const tabs = [
    { id: 'overview', label: 'Overview', badge: 'Roadmap' },
    { id: 'architecture', label: 'Architecture', badge: explainer.architecture?.available ? `${explainer.architecture.modules?.length || 0}` : 'Limited' },
    { id: 'setup', label: 'Setup', badge: `${setupGuides.length}` },
    { id: 'deps', label: 'Dependencies', badge: `${depCount}` },
    { id: 'env', label: 'Environment', badge: `${envCount}` },
    { id: 'files', label: 'Files', badge: `${contents.length}` },
    { id: 'contribute', label: 'Contribute', badge: '' },
    { id: 'readme', label: 'README', badge: readmeText ? 'Available' : 'None' },
    { id: 'mindmap', label: 'Mind Map', badge: isEmptyRepo ? 'Empty' : treeTruncated ? 'Partial' : treeError || (treeEntries.length === 0 && contents.length > 0) ? 'Root' : 'Tree' },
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
    btn.innerHTML = tab.badge
      ? `<span>${tab.label}</span> <span class="tab-badge">${tab.badge}</span>`
      : `<span>${tab.label}</span>`;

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
        const isActivePanel = pId === tab.id;
        panels[pId].hidden = !isActivePanel;
        panels[pId].style.display = isActivePanel ? 'block' : 'none';
      });
      if (tab.id === 'readme' && typeof ensureReadmeMounted === 'function') {
        ensureReadmeMounted();
      }
      if (tab.id === 'mindmap' && typeof ensureMindMapMounted === 'function') {
        ensureMindMapMounted();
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
  overviewPanel.hidden = false;
  overviewPanel.style.display = 'block';

  const ovHeader = document.createElement('div');
  ovHeader.className = 'panel-header-bar';
  ovHeader.innerHTML = `
    <div class="panel-header-left">
      <span class="panel-id-label">Overview & Contribution Path</span>
      <span class="badge-tag" style="color: ${safeCssColor(pulse?.color)};">${escapeHtml(pulse?.label || 'ACTIVE')}</span>
      <span class="badge-tag">${escapeHtml(explainer.projectType?.label || 'Repository')}</span>
    </div>
    <div class="panel-header-right">
      <span class="badge-tag">${escapeHtml(defaultBranch)}</span>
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
  const prov = explainer.provenance || {};
  const explainerCard = document.createElement('div');
  explainerCard.className = 'explainer-hero-card';

  const overviewProvKind = prov.overview?.kind || 'parsed';
  const overviewProvUrl = prov.overview?.url ? sanitizeExternalUrl(prov.overview.url, '') : '';
  const structOverview = explainer.structuralOverview || null;
  const isStructuralFallback = Boolean(structOverview && structOverview.readmeStatus !== 'sufficient');
  const overviewBadgeClass = isStructuralFallback
    ? structOverview.sourceMode === 'insufficient'
      ? 'badge-tag-warning'
      : 'badge-tag-info'
    : overviewProvKind === 'parsed'
    ? 'badge-tag-nominal'
    : overviewProvKind === 'api-fact'
    ? 'badge-tag-info'
    : 'badge-tag-warning';
  const overviewBadgeText = isStructuralFallback
    ? structOverview.sourceMode === 'insufficient'
      ? 'INSUFFICIENT_EVIDENCE'
      : structOverview.readmeStatus === 'missing'
      ? 'STRUCTURAL_OVERVIEW // README_MISSING'
      : 'STRUCTURAL_OVERVIEW // README_INSUFFICIENT'
    : overviewProvKind === 'parsed'
    ? 'PARSED_FACT'
    : overviewProvKind === 'api-fact'
    ? 'GITHUB_API_FACT'
    : 'FALLBACK';
  const typeProvLinksHtml = (prov.projectType?.links || [])
    .map((l) => `<a href="${escapeHtml(sanitizeExternalUrl(l.url))}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(l.label)}</code> ↗</a>`)
    .join(' ');

  const headlineRow = document.createElement('div');
  headlineRow.className = 'explainer-headline-row';
  headlineRow.innerHTML = `
    <div class="explainer-title-group">
      <span class="explainer-section-label">SYSTEM_MISSION // PLAIN_ENGLISH_EXPLANATION</span>
      <span class="badge-tag ${overviewBadgeClass}">${overviewBadgeText}</span>
      ${
        overviewProvUrl && prov.overview?.label
          ? `<a href="${escapeHtml(overviewProvUrl)}" target="_blank" rel="noopener noreferrer" class="provenance-link">Source: ${escapeHtml(prov.overview.label)} ↗</a>`
          : ''
      }
    </div>
    <span class="badge-tag badge-tag-info" title="${escapeHtml(prov.projectType?.label || 'Inferred classification')}">[INFERRED] ${escapeHtml(explainer.projectType?.label || 'Software Repository')}</span>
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

  if (isStructuralFallback && Array.isArray(structOverview?.bullets) && structOverview.bullets.length > 0) {
    const bulletList = document.createElement('ul');
    bulletList.className = 'structure-bullets-list';
    structOverview.bullets.forEach((b) => {
      const li = document.createElement('li');
      const provBadge =
        b.provenance === 'parsed'
          ? '<span class="badge-tag badge-tag-nominal">[PARSED]</span>'
          : '<span class="badge-tag badge-tag-info">[INFERRED]</span>';
      const labelText = b.label ? `<strong>${escapeHtml(b.label)}:</strong> ` : '';
      const valText = b.value ?? b.text ?? '';
      li.innerHTML = `${provBadge} <span>${labelText}${escapeHtml(valText)}</span>`;
      bulletList.appendChild(li);
    });
    explainerCard.appendChild(bulletList);
  }

  if (typeProvLinksHtml || prov.projectType?.label) {
    const provNote = document.createElement('div');
    provNote.className = 'provenance-inline-note';
    provNote.innerHTML = `
      <span class="badge-tag badge-tag-info">[INFERRED_CLASSIFICATION]</span>
      <span>${escapeHtml(prov.projectType?.label || 'Classified from repository structure')}</span>
      ${typeProvLinksHtml ? `<span class="provenance-links-inline">(${typeProvLinksHtml})</span>` : ''}
    `;
    explainerCard.appendChild(provNote);
  }

  // Feature Capabilities Grid (if features extracted)
  if (explainer.features && explainer.features.length > 0) {
    const featProvUrl = prov.features?.url ? sanitizeExternalUrl(prov.features.url, '') : '';
    const featHeader = document.createElement('div');
    featHeader.className = 'explainer-capabilities-heading';
    featHeader.innerHTML = `
      <span>CORE_CAPABILITIES & HIGHLIGHTS</span>
      <span class="badge-tag badge-tag-nominal">[PARSED_FACT: ${explainer.features.length}]</span>
      ${
        featProvUrl && prov.features?.label
          ? `<a href="${escapeHtml(featProvUrl)}" target="_blank" rel="noopener noreferrer" class="provenance-link">${escapeHtml(prov.features.label)} ↗</a>`
          : ''
      }
    `;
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
          <span class="badge-tag ${explainer.entryPoint?.provenance === 'parsed' ? 'badge-tag-nominal' : 'badge-tag-info'}">[${
            explainer.entryPoint?.provenance === 'parsed'
              ? `PARSED: ${escapeHtml(explainer.entryPoint.sourcePath || detection?.manifests?.[0] || 'manifest')}`
              : 'INFERRED'
          }]</span>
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
              ? `<a href="${escapeHtml(sanitizeExternalUrl(topSetupGuide.sourceUrl))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">${escapeHtml(topSetupGuide.sourceLabel || 'SOURCE_FILE')} ↗</a>`
              : ''
          }
        </div>
      </article>

      <article class="roadmap-step-card">
        <div class="roadmap-step-eyebrow">
          <span>STEP 03 // FIRST CONTRIBUTION</span>
          <span class="badge-tag ${isCachedNonDemo ? 'badge-tag-warning' : ''}">${
            issuesDisabled
              ? '[ISSUES_DISABLED]'
              : isCachedNonDemo
              ? `[CACHED_COUNT: ${escapeHtml(issues)} // UNCONFIRMED]`
              : `${escapeHtml(issues)} OPEN_ISSUES_&_PRS`
          }</span>
        </div>
        <p class="roadmap-step-desc" id="roadmap-step3-status">
          ${
            issuesDisabled
              ? 'GitHub Issues are disabled on this repository. Check open Pull Requests or upstream contribution guidelines.'
              : isStaleCache
              ? `Viewing cached data from ${escapeHtml(formatTimestamp(fetchedAt))}. Open issue counts and tickets are NOT confirmed live.`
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

  const overviewScoreSlot = document.createElement('div');
  overviewScoreSlot.id = 'overview-beginner-score-slot';
  const renderOverviewBeginnerScore = (scoreObj, { isLoadingIssues = false } = {}) => {
    currentBeginnerScore = scoreObj;
    overviewScoreSlot.replaceChildren(
      buildBeginnerScoreSection(scoreObj, {
        compact: true,
        isLoadingIssues,
        onScanIssues: () => {
          renderOverviewBeginnerScore(currentBeginnerScore, { isLoadingIssues: true });
          contributeController?.ensureIssuesLoaded?.();
        },
      })
    );
  };
  renderOverviewBeginnerScore(currentBeginnerScore);
  overviewPanel.appendChild(overviewScoreSlot);

  const activateTabFromOverview = (tabId) => {
    const targetTab = switchboard.querySelector(`#${tabId}`);
    if (targetTab) {
      targetTab.click();
      targetTab.focus();
    }
  };

  roadmapSection.querySelector('#roadmap-btn-arch')?.addEventListener('click', () => {
    activateTabFromOverview('tab-architecture');
  });
  roadmapSection.querySelector('#roadmap-btn-setup')?.addEventListener('click', () => {
    activateTabFromOverview('tab-setup');
  });
  roadmapSection.querySelector('#roadmap-btn-scan-issues')?.addEventListener('click', () => {
    const statusBox = roadmapSection.querySelector('#roadmap-step3-status');
    if (statusBox) statusBox.textContent = 'Scanning GitHub for open "good first issue" tickets...';
    contributeController?.ensureIssuesLoaded?.();
  });

  // 1d. Evidence-Backed Run Commands Strip (Install, Dev, Build, Test)
  const runCmds = summarizeRunCommands(setupGuides);
  const runCategories = [
    { key: 'install', label: 'INSTALL' },
    { key: 'dev', label: 'DEV' },
    { key: 'build', label: 'BUILD' },
    { key: 'test', label: 'TEST' },
  ].filter((c) => runCmds[c.key] && runCmds[c.key].length > 0);

  const runCommandsBlock = document.createElement('section');
  runCommandsBlock.className = 'run-commands-section';
  runCommandsBlock.setAttribute('aria-label', 'Detected Run Instructions');
  runCommandsBlock.innerHTML = `
    <div class="anatomy-block-title">
      <span>RUN_COMMANDS // EVIDENCE_BACKED</span>
      <div style="display: flex; gap: 0.4rem; flex-wrap: wrap; align-items: center;">
        <span class="badge-tag ${runCategories.length > 0 ? 'badge-tag-nominal' : 'badge-tag-warning'}">[${runCategories.length}_OF_4_STAGES_DETECTED]</span>
        <button type="button" class="btn btn-secondary btn-sm" id="overview-btn-all-setup">ALL_SETUP_STEPS →</button>
      </div>
    </div>
    ${
      runCategories.length === 0
        ? '<p class="text-muted" style="font-size: 12px; margin: 0;">No evidence-backed install, dev, build, or test commands detected from manifests or configuration files.</p>'
        : `<div class="run-commands-grid">
            ${runCategories
              .map(({ key, label }) =>
                runCmds[key]
                  .slice(0, 2)
                  .map((item) => {
                    const safeSrcUrl = item.sourceUrl ? sanitizeExternalUrl(item.sourceUrl, '') : '';
                    const isParsed = item.provenance === 'parsed';
                    return `
                  <article class="run-command-card">
                    <div class="run-command-head">
                      <span style="display: flex; gap: 0.35rem; flex-wrap: wrap; align-items: center;">
                        <span class="badge-tag">[${label}]</span>
                        <span class="badge-tag ${isParsed ? 'badge-tag-nominal' : 'badge-tag-info'}">[${isParsed ? 'PARSED_FACT' : 'INFERRED'}]</span>
                      </span>
                      ${
                        safeSrcUrl
                          ? `<a href="${escapeHtml(safeSrcUrl)}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(item.sourceLabel || 'source')}</code> ↗</a>`
                          : ''
                      }
                    </div>
                    <div class="run-command-title">${escapeHtml(item.title)}</div>
                    <div class="command-bar run-command-bar">
                      <code>${escapeHtml(item.command)}</code>
                      <button type="button" class="btn btn-secondary btn-sm run-command-copy-btn" data-copy-cmd="${escapeHtml(item.command)}">[COPY_CMD]</button>
                    </div>
                    <div class="run-command-evidence">${escapeHtml(item.evidence)}</div>
                  </article>
                `;
                  })
                  .join('')
              )
              .join('')}
          </div>`
    }
  `;
  runCommandsBlock.querySelector('#overview-btn-all-setup')?.addEventListener('click', () => {
    activateTabFromOverview('tab-setup');
  });
  runCommandsBlock.querySelectorAll('.run-command-copy-btn').forEach((copyBtn) => {
    copyBtn.addEventListener('click', async () => {
      const cmd = copyBtn.getAttribute('data-copy-cmd') || '';
      if (!cmd) return;
      const orig = copyBtn.textContent;
      const ok = await copyTextToClipboard(cmd);
      if (ok) {
        showButtonFeedback(copyBtn, '[COPIED]', { resetText: orig, timeoutMs: 1400 });
        announceLiveStatus(`Copied command: ${cmd}`);
      } else {
        showButtonFeedback(copyBtn, '[FAILED]', { resetText: orig, isError: true, timeoutMs: 1400 });
        announceLiveStatus('Failed to copy command to clipboard.');
      }
    });
  });
  overviewPanel.appendChild(runCommandsBlock);

  // 2. Codebase Anatomy & Navigation Blueprint
  const anatomyBento = document.createElement('div');
  anatomyBento.className = 'anatomy-bento-grid';

  // Left Cell: Where to start reading code + Ordered Reading Path
  const entryBlock = document.createElement('div');
  entryBlock.className = 'anatomy-block';
  const entryProv = explainer.entryPoint?.provenance || 'inferred';
  const readingOrderItems = Array.isArray(explainer.readingOrder) ? explainer.readingOrder : [];
  entryBlock.innerHTML = `
    <div class="anatomy-block-title">
      <span>WHERE_TO_START_READING</span>
      <span class="badge-tag ${entryProv === 'parsed' ? 'badge-tag-nominal' : 'badge-tag-info'}">${
        entryProv === 'parsed' ? 'PARSED_FROM_MANIFEST' : entryProv === 'fallback' ? 'DEFAULT_DOCS' : 'INFERRED_ENTRY'
      }</span>
    </div>
    <div class="entry-point-card">
      <div class="entry-target-row">
        <code class="entry-target-code">${escapeHtml(explainer.entryPoint?.path || 'README.md')}</code>
        <div style="display: flex; gap: 0.4rem; flex-wrap: wrap;">
          ${
            explainer.entryPoint?.sourcePath && explainer.entryPoint?.sourceUrl && explainer.entryPoint.sourcePath !== explainer.entryPoint.path
              ? `<a href="${escapeHtml(sanitizeExternalUrl(explainer.entryPoint.sourceUrl))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">${escapeHtml(explainer.entryPoint.sourcePath)} ↗</a>`
              : ''
          }
          <a href="${escapeHtml(safeEntryUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">
            OPEN_IN_GITHUB ↗
          </a>
        </div>
      </div>
      <p class="entry-reason-text">${escapeHtml(explainer.entryPoint?.reason || 'Primary repository entry point.')}</p>
    </div>
    ${
      readingOrderItems.length > 0
        ? `<div class="arch-reading-order">
            <div class="arch-reading-order-title">RECOMMENDED_READING_ORDER</div>
            <ol class="reading-order-list">
              ${readingOrderItems
                .map((stepItem) => {
                  const safeStepUrl = sanitizeExternalUrl(stepItem.url, '');
                  const pathHtml = safeStepUrl
                    ? `<a href="${escapeHtml(safeStepUrl)}" target="_blank" rel="noopener noreferrer"><code>${escapeHtml(stepItem.path)}</code> ↗</a>`
                    : `<code>${escapeHtml(stepItem.path)}</code>`;
                  const isParsed = stepItem.provenance === 'parsed';
                  return `<li>
                    <div class="reading-order-row">
                      <span>${pathHtml}</span>
                      <span class="badge-tag ${isParsed ? 'badge-tag-nominal' : 'badge-tag-info'}">[${isParsed ? 'PARSED' : 'INFERRED'}]</span>
                    </div>
                    <div class="reading-order-reason">${escapeHtml(stepItem.reason)}</div>
                  </li>`;
                })
                .join('')}
            </ol>
          </div>`
        : ''
    }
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
      <span style="display: flex; gap: 0.35rem; flex-wrap: wrap;">
        <span class="badge-tag badge-tag-info">[ROLES_INFERRED]</span>
        <span class="badge-tag">[${explainer.directoryAnatomy?.length || 0}_DIRS]</span>
      </span>
    </div>
    ${dirRowsHtml}
  `;
  anatomyBento.appendChild(dirBlock);
  overviewPanel.appendChild(anatomyBento);

  // 2b. File-by-File Explanation Breakdown (Overview surface linking to full Architecture tab)
  const fileRespItems = explainer.architecture?.fileResponsibilities || [];
  if (fileRespItems.length > 0) {
    const fileOverviewBlock = document.createElement('section');
    fileOverviewBlock.className = 'overview-file-map-section';
    fileOverviewBlock.setAttribute('aria-label', 'File-by-File Structure Breakdown');
    fileOverviewBlock.innerHTML = `
      <div class="anatomy-block-title">
        <span>FILE_BY_FILE_EXPLANATION // KEY_FILES</span>
        <div style="display: flex; gap: 0.4rem; flex-wrap: wrap; align-items: center;">
          <span class="badge-tag badge-tag-info">[PARSED_&_INFERRED]</span>
          <button type="button" class="btn btn-secondary btn-sm" id="overview-btn-full-arch">FULL_ARCHITECTURE_MAP →</button>
        </div>
      </div>
      <div class="directory-anatomy-table-wrap">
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
            ${fileRespItems
              .slice(0, 8)
              .map((item) => {
                const safeItemUrl = sanitizeExternalUrl(item.url, '');
                const labelHtml = safeItemUrl
                  ? `<a href="${escapeHtml(safeItemUrl)}" target="_blank" rel="noopener noreferrer"><code>${escapeHtml(item.path)}</code> ↗</a>`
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
      </div>
    `;
    fileOverviewBlock.querySelector('#overview-btn-full-arch')?.addEventListener('click', () => {
      switchboard.querySelector('#tab-architecture')?.click();
    });
    overviewPanel.appendChild(fileOverviewBlock);
  }

  // 3. Dependencies & Toolchain (if present)
  if (
    (explainer.runtimeDeps && explainer.runtimeDeps.length > 0) ||
    (explainer.devToolchain && explainer.devToolchain.length > 0)
  ) {
    const manifestName = depData?.manifestType || detection?.manifests?.[0] || 'package.json';
    const manifestHref = owner && repo && manifestName ? buildGithubFileUrl(owner, repo, defaultBranch, manifestName) : '';
    const depsBlock = document.createElement('div');
    depsBlock.className = 'deps-strip-block';
    let depsHtml = `
      <div class="anatomy-block-title" style="margin-bottom:0.5rem;">
        <span>DETECTED_DEPENDENCIES // ${
          manifestHref
            ? `<a href="${escapeHtml(sanitizeExternalUrl(manifestHref))}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(manifestName)}</code> ↗</a>`
            : `<code>${escapeHtml(manifestName)}</code>`
        }</span>
        <button type="button" class="btn btn-secondary btn-sm" id="overview-btn-all-deps">FULL_DEPENDENCY_AUDIT →</button>
      </div>
    `;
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
    depsBlock.querySelector('#overview-btn-all-deps')?.addEventListener('click', () => {
      activateTabFromOverview('tab-deps');
    });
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
          <span class="trigger-title">Source Architecture <span class="keycap" aria-hidden="true">2</span></span>
          <span class="trigger-desc">Entry points, module layers, flow & file responsibilities</span>
        </div>
        <span class="trigger-arrow" aria-hidden="true">→</span>
      </button>

      <button type="button" class="inspection-trigger-btn" id="shortcut-setup">
        <div class="trigger-left">
          <span class="trigger-title">Setup Commands <span class="keycap" aria-hidden="true">3</span></span>
          <span class="trigger-desc">${setupGuides.length} source-backed setup commands & confidence tiers</span>
        </div>
        <span class="trigger-arrow" aria-hidden="true">→</span>
      </button>

      <button type="button" class="inspection-trigger-btn" id="shortcut-deps">
        <div class="trigger-left">
          <span class="trigger-title">Dependencies <span class="keycap" aria-hidden="true">4</span></span>
          <span class="trigger-desc">${depCount} manifest packages & toolchain signatures</span>
        </div>
        <span class="trigger-arrow" aria-hidden="true">→</span>
      </button>

      <button type="button" class="inspection-trigger-btn" id="shortcut-env">
        <div class="trigger-left">
          <span class="trigger-title">Environment & Config <span class="keycap" aria-hidden="true">5</span></span>
          <span class="trigger-desc">${envCount} environment parameters & secrets detection</span>
        </div>
        <span class="trigger-arrow" aria-hidden="true">→</span>
      </button>

      <button type="button" class="inspection-trigger-btn" id="shortcut-files">
        <div class="trigger-left">
          <span class="trigger-title">File Explorer <span class="keycap" aria-hidden="true">6</span></span>
          <span class="trigger-desc">${contents.length} top-level entries with collapsible folder tree</span>
        </div>
        <span class="trigger-arrow" aria-hidden="true">→</span>
      </button>

      <button type="button" class="inspection-trigger-btn" id="shortcut-contribute">
        <div class="trigger-left">
          <span class="trigger-title">Contribution Opportunities <span class="keycap" aria-hidden="true">7</span></span>
          <span class="trigger-desc">Beginner issues, PRs, and contributing guidelines</span>
        </div>
        <span class="trigger-arrow" aria-hidden="true">→</span>
      </button>

      <button type="button" class="inspection-trigger-btn" id="shortcut-readme">
        <div class="trigger-left">
          <span class="trigger-title">README Preview <span class="keycap" aria-hidden="true">8</span></span>
          <span class="trigger-desc">Sanitized markdown preview with table of contents & raw toggle</span>
        </div>
        <span class="trigger-arrow" aria-hidden="true">→</span>
      </button>
    </div>
  `;
  overviewGrid.appendChild(triggersBlock);

  overviewPanel.appendChild(overviewGrid);

  // Analysis Confidence & Transparency Disclosure (Priority 3D + Phase A Provenance Links)
  const conf = explainer.architecture?.confidenceBreakdown;
  if (conf) {
    const confDetails = document.createElement('details');
    confDetails.className = 'confidence-disclosure';
    const evidenceLinksHtml = Array.isArray(conf.evidenceLinks) && conf.evidenceLinks.length > 0
      ? `<div class="confidence-links-row">
           <span class="deps-label">SUPPORTING_FILES:</span>
           <div class="deps-tags-list">
             ${conf.evidenceLinks
               .map(
                 (item) =>
                   `<a href="${escapeHtml(sanitizeExternalUrl(item.url))}" target="_blank" rel="noopener noreferrer" class="provenance-link"><code>${escapeHtml(item.label)}</code> ↗</a>`
               )
               .join('')}
           </div>
         </div>`
      : '';
    confDetails.innerHTML = `
      <summary class="confidence-summary">
        <span>ANALYSIS_PROVENANCE // PARSED_FACTS VS INFERENCES</span>
        <span class="badge-tag">[EXPAND_EVIDENCE_SCOPE]</span>
      </summary>
      ${evidenceLinksHtml}
      <div class="confidence-grid">
        <div class="confidence-col">
          <div class="deps-label">PARSED_FROM_FILES</div>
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
      activateTabFromOverview(tabId);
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
  architecturePanel.hidden = true;
  architecturePanel.style.display = 'none';
  renderArchitecture(architecturePanel, {
    architecture: explainer.architecture,
    owner,
    repo,
    defaultBranch,
    treeError,
    onRetryRefresh,
  });
  panelsContainer.appendChild(architecturePanel);
  panels['architecture'] = architecturePanel;

  // --- Panel 3: Setup Signals ---
  const setupPanel = document.createElement('div');
  setupPanel.id = 'panel-setup';
  setupPanel.role = 'tabpanel';
  setupPanel.setAttribute('aria-labelledby', 'tab-setup');
  setupPanel.hidden = true;
  setupPanel.style.display = 'none';
  renderSetup(setupPanel, {
    guides: setupGuides,
    owner,
    repo,
    manifestError,
    manifestSkippedReason,
    onRetryRefresh,
  });
  panelsContainer.appendChild(setupPanel);
  panels['setup'] = setupPanel;

  // --- Panel 4: Dependency & Supply Chain Audit ---
  const depsPanel = document.createElement('div');
  depsPanel.id = 'panel-deps';
  depsPanel.role = 'tabpanel';
  depsPanel.setAttribute('aria-labelledby', 'tab-deps');
  depsPanel.hidden = true;
  depsPanel.style.display = 'none';
  renderDependencies(depsPanel, {
    depData,
    owner,
    repo,
    defaultBranch,
    detection,
    manifestError,
    manifestSkippedReason,
    onRetryRefresh,
  });
  panelsContainer.appendChild(depsPanel);
  panels['deps'] = depsPanel;

  // --- Panel 5: Environment & Configuration Radar ---
  const envPanel = document.createElement('div');
  envPanel.id = 'panel-env';
  envPanel.role = 'tabpanel';
  envPanel.setAttribute('aria-labelledby', 'tab-env');
  envPanel.hidden = true;
  envPanel.style.display = 'none';
  renderEnv(envPanel, {
    envData,
    owner,
    repo,
    defaultBranch,
    envError,
    envSkippedReason,
    envCandidateName,
    onRetryRefresh,
  });
  panelsContainer.appendChild(envPanel);
  panels['env'] = envPanel;

  // --- Panel 6: File Explorer ---
  const filesPanel = document.createElement('div');
  filesPanel.id = 'panel-files';
  filesPanel.role = 'tabpanel';
  filesPanel.setAttribute('aria-labelledby', 'tab-files');
  filesPanel.hidden = true;
  filesPanel.style.display = 'none';
  renderFiles(filesPanel, {
    entries: contents,
    owner,
    repo,
    defaultBranch,
    error: contentsError,
    treeError,
    demoMode: Boolean(isDemo),
    treeEntries,
    treeTruncated,
    isEmptyRepo,
    onRetryRefresh,
    signal,
  });
  panelsContainer.appendChild(filesPanel);
  panels['files'] = filesPanel;

  // --- Panel 7: Contribute Matrix ---
  const contributePanel = document.createElement('div');
  contributePanel.id = 'panel-contribute';
  contributePanel.role = 'tabpanel';
  contributePanel.setAttribute('aria-labelledby', 'tab-contribute');
  contributePanel.hidden = true;
  contributePanel.style.display = 'none';
  const contributeController = renderContribute(contributePanel, {
    owner,
    repo,
    metadata,
    detection,
    defaultBranch,
    lazyIssues: true,
    demoMode: Boolean(isDemo),
    isCacheHit: Boolean(isCacheHit && !isDemo),
    isStaleCache: Boolean((isStaleCache || staleError) && !isDemo),
    fetchedAt,
    cachedIssues,
    beginnerScore: currentBeginnerScore,
    scoreContext,
    signal,
    onIssuesLoaded: ({
      ok,
      issues: loadedIssues,
      error: issuesErr,
      disabled,
      isCached,
      isStale,
      fetchedAt: issueFetchedAt,
      beginnerScore: nextScore,
    }) => {
      if (nextScore) {
        renderOverviewBeginnerScore(nextScore);
      }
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
        if (statusBox) {
          statusBox.textContent =
            (isCached || isStale) && !isDemo
              ? `Cached ${loadedIssues.length} issue(s) from ${formatTimestamp(issueFetchedAt || fetchedAt)} (NOT confirmed currently open):`
              : `Found ${loadedIssues.length} open issue(s) labeled "good first issue":`;
        }
        box.innerHTML = loadedIssues
          .slice(0, 3)
          .map((item) => {
            const safeUrl = escapeHtml(sanitizeExternalUrl(item.html_url, `${ghRepoBase}/issues`));
            const stateSuffix = item.state ? `[${String(item.state).toUpperCase()}] ` : '';
            const updatedSuffix = item.updated_at ? ` · Updated ${formatDate(item.updated_at)}` : '';
            return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" class="roadmap-issue-chip">${escapeHtml(stateSuffix)}#${escapeHtml(item.number)} ${escapeHtml(item.title)}${escapeHtml(updatedSuffix)} ↗</a>`;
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
  readmePanel.hidden = true;
  readmePanel.style.display = 'none';

  let readmeMounted = false;
  let readmeLoading = false;
  function ensureReadmeMounted() {
    if (readmeMounted || readmeLoading) return;
    readmeLoading = true;
    readmePanel.innerHTML = '<div class="skeleton-terminal" role="status"><div class="skeleton-stream-bar"><span class="loading-status-text">Loading README preview...</span></div></div>';
    import('./render-readme.js')
      .then(({ renderReadme }) => {
        if (signal?.aborted) {
          readmeLoading = false;
          return;
        }
        readmeMounted = true;
        renderReadme(readmePanel, {
          readmeText,
          owner,
          repo,
          defaultBranch,
          error: readmeError,
          onRetryRefresh,
        });
      })
      .catch(() => {
        readmeLoading = false;
        readmePanel.innerHTML = '<div class="radar-telemetry-error" role="alert"><div class="error-headline">Could not load README viewer</div></div>';
      });
  }
  if (window.location.hash === '#readme') {
    ensureReadmeMounted();
  }
  panelsContainer.appendChild(readmePanel);
  panels['readme'] = readmePanel;

  // --- Panel 9: Repository Mind Map (lazy-loaded to keep mindmap UI/builder out of initial bundle) ---
  const mindmapPanel = document.createElement('div');
  mindmapPanel.id = 'panel-mindmap';
  mindmapPanel.role = 'tabpanel';
  mindmapPanel.setAttribute('aria-labelledby', 'tab-mindmap');
  mindmapPanel.hidden = true;
  mindmapPanel.style.display = 'none';

  let mindmapMounted = false;
  let mindmapLoading = false;
  function ensureMindMapMounted() {
    if (mindmapMounted || mindmapLoading) return;
    mindmapLoading = true;
    mindmapPanel.innerHTML = '<div class="skeleton-terminal" role="status"><div class="skeleton-stream-bar"><span class="loading-status-text">Loading Repository Mind Map...</span></div></div>';
    import('./render-mindmap.js')
      .then(({ renderMindMap }) => {
        if (signal?.aborted) {
          mindmapLoading = false;
          return;
        }
        mindmapMounted = true;
        renderMindMap(mindmapPanel, {
          data,
          signal,
          onRetryRefresh,
        });
      })
      .catch(() => {
        mindmapLoading = false;
        mindmapPanel.innerHTML = '<div class="radar-telemetry-error" role="alert"><div class="error-headline">Could not load Repository Mind Map</div></div>';
      });
  }
  if (window.location.hash === '#mindmap') {
    ensureMindMapMounted();
  }
  panelsContainer.appendChild(mindmapPanel);
  panels['mindmap'] = mindmapPanel;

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
