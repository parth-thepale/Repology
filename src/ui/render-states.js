/**
 * INDUSTRIAL MODERNIST STATES
 * Terminal radar loading stream, telemetry exception cards, and hairline banners.
 */

import { escapeHtml, formatTimestamp } from '../core/formatters.js';
import { formatResetCountdown, formatResetTime, sessionRateLimit } from '../services/github-api.js';

/**
 * @param {HTMLElement} container
 * @param {Object} params
 * @param {import('../services/github-api.js').ApiError} params.error
 * @param {() => void} [params.onRetry]
 * @param {() => void} [params.onReset]
 * @param {() => void} [params.onLoadDemo]
 * @param {Array<{ key: string, owner: string, repo: string, fetchedAt: number | null, isPartial?: boolean }>} [params.cachedAnalyses]
 * @param {(owner: string, repo: string) => void} [params.onOpenCachedAnalysis]
 */
export function renderErrorState(
  container,
  { error, onRetry, onReset, onLoadDemo, cachedAnalyses = [], onOpenCachedAnalysis }
) {
  container.innerHTML = '';

  const card = document.createElement('div');
  card.className = 'radar-telemetry-error';
  card.setAttribute('role', 'alert');
  card.dataset.errorKind = error.kind || 'unknown';
  if (error.kind === 'rate-limit') {
    card.dataset.rateLimitError = 'true';
    card.dataset.rateLimitKind = error.limitType === 'secondary' ? 'secondary' : 'primary';
  }

  let codeBadge = 'API Error';
  let headlineText = 'Could not load this repository';
  let nextStepGuidance = 'Check the repository URL and try again.';
  let detailLines = [];
  let isRateLimit = false;
  let isTokenAuthError = false;
  let showRetry = Boolean(onRetry);
  let showDemoFallback = false;

  if (error.kind === 'private-repo') {
    codeBadge = 'Private Repository';
    headlineText = 'Private repositories are not supported';
    nextStepGuidance =
      'Repology only analyzes public GitHub repositories. Even with a GitHub token, private repositories are blocked by design.';
    showRetry = false;
  } else if (error.kind === 'invalid-repo') {
    codeBadge = 'Invalid Input';
    headlineText = 'Check the repository name or URL';
    nextStepGuidance =
      'Enter a valid public GitHub repository as owner/repo or https://github.com/owner/repo.';
    showRetry = false;
  } else if (error.kind === 'not-found') {
    codeBadge = 'Not Found (404)';
    headlineText = 'Repository not found or private';
    nextStepGuidance =
      'Double-check the owner/repo spelling on github.com and confirm the repository is public (GitHub returns 404 for private repos).';
  } else if (error.kind === 'empty-repo') {
    codeBadge = 'Empty Repository';
    headlineText = 'This repository has no files yet';
    nextStepGuidance = 'There are no commits or files to analyze yet. Check back after an initial push.';
    showRetry = false;
  } else if (error.kind === 'rate-limit') {
    const isSecondaryLimit = error.limitType === 'secondary';
    const hasCustomToken = Boolean(error.hasCustomToken ?? sessionRateLimit.hasCustomToken);
    const hourlyLimit = error.rateLimitLimit ?? sessionRateLimit.limit ?? (hasCustomToken ? 5000 : 60);
    const remaining = error.rateLimitRemaining ?? sessionRateLimit.remaining;

    if (isSecondaryLimit) {
      codeBadge = 'Temporary Pause';
      headlineText = 'GitHub asked us to slow down';
      showRetry = Boolean(onRetry);
      showDemoFallback = Boolean(onLoadDemo);
      const secEpoch = error.secondaryResetEpoch ?? sessionRateLimit.secondaryResetEpoch;
      const retrySec = Number.isFinite(error.retryAfterSeconds) ? error.retryAfterSeconds : null;
      const cooldownLive = secEpoch
        ? `<span data-rate-limit-countdown="secondary" data-reset-epoch="${secEpoch}">${escapeHtml(formatResetCountdown(secEpoch))}</span>`
        : '';
      nextStepGuidance =
        retrySec !== null
          ? `GitHub paused rapid requests for ${retrySec}s. Wait for the countdown to finish before clicking Retry.`
          : 'GitHub paused rapid requests temporarily. Wait about 30 to 60 seconds before trying again.';
      detailLines.push(
        `Wait time: ${
          retrySec !== null
            ? `${retrySec}s${cooldownLive ? ` (remaining: ${cooldownLive})` : ''}`
            : 'Not provided by GitHub (wait 30-60s)'
        }`
      );
      if (remaining !== null && hourlyLimit) {
        detailLines.push(
          `Hourly limit remaining: ${escapeHtml(String(remaining))}/${escapeHtml(String(hourlyLimit))} requests`
        );
      }
    } else {
      codeBadge = hasCustomToken || hourlyLimit > 60 ? 'Token Limit Reached' : 'Hourly Limit Reached';
      headlineText = 'GitHub API hourly limit reached';
      isRateLimit = !hasCustomToken;
      isTokenAuthError = false;
      showRetry = false;
      showDemoFallback = Boolean(onLoadDemo);

      const primaryEpoch = error.primaryResetEpoch ?? error.rateLimitReset ?? sessionRateLimit.resetEpoch;
      const primaryFormatted =
        error.primaryResetFormatted ||
        error.resetTimeFormatted ||
        (primaryEpoch ? formatResetTime(primaryEpoch) : null);
      const countdownHtml = primaryEpoch
        ? `<span data-rate-limit-countdown="primary" data-reset-epoch="${primaryEpoch}">${escapeHtml(formatResetCountdown(primaryEpoch))}</span>`
        : '';

      nextStepGuidance = hasCustomToken
        ? 'Your GitHub token hit its 5,000 requests/hr limit. Wait for the reset time below, or switch tokens.'
        : 'GitHub limits unauthenticated requests to 60/hr per IP. Wait for reset, add an optional read-only token (5,000/hr), open a saved analysis below, or view the offline demo.';

      if (remaining !== null && hourlyLimit) {
        detailLines.push(`Requests remaining: ${escapeHtml(String(remaining))}/${escapeHtml(String(hourlyLimit))}`);
      }
      if (primaryFormatted) {
        detailLines.push(
          `Resets around: ${escapeHtml(primaryFormatted)}${countdownHtml ? ` (${countdownHtml} left)` : ''}`
        );
      }
    }
  } else if (error.kind === 'forbidden') {
    codeBadge = error.status === 401 ? 'Invalid Token (401)' : 'Access Denied (403)';
    headlineText = error.status === 401 ? 'Your GitHub token was rejected' : 'GitHub denied access';
    isTokenAuthError = error.status === 401;
    nextStepGuidance = isTokenAuthError
      ? 'Your saved token is invalid or expired. Clear or replace it in the API Limit dialog before retrying.'
      : 'GitHub denied access to this repository. Check that it is public and your token has read-only public access.';
  } else if (error.kind === 'network') {
    const isOffline = Boolean(error.isOffline) || (typeof navigator !== 'undefined' && navigator.onLine === false);
    codeBadge = error.isTimeout ? 'Request Timed Out' : isOffline ? 'Offline' : 'Connection Error';
    headlineText = error.isTimeout
      ? 'GitHub took too long to respond'
      : isOffline
        ? 'You appear to be offline'
        : 'Could not reach GitHub';
    showDemoFallback = Boolean(onLoadDemo);
    nextStepGuidance = error.isTimeout
      ? 'The request timed out before GitHub responded. Check your connection and try again, or open saved/demo data.'
      : isOffline
        ? 'Reconnect to the internet to fetch live data, open a saved analysis below, or explore the offline demo.'
        : 'Unable to reach api.github.com. Check your internet connection or firewall and try again.';
  } else if (error.kind === 'server') {
    codeBadge = `GitHub Unavailable (${error.status || 503})`;
    headlineText = 'GitHub is temporarily unavailable';
    showDemoFallback = Boolean(onLoadDemo);
    nextStepGuidance =
      'GitHub returned a server error. Wait a moment and retry, or view saved or demo data.';
  } else if (error.kind === 'invalid-response') {
    codeBadge = `Invalid Response (${error.status || 422})`;
    headlineText = 'GitHub returned unexpected data';
    nextStepGuidance = 'Check the repository path and try again.';
  }

  const badgeRow = document.createElement('div');
  badgeRow.className = 'error-badge-row';
  badgeRow.innerHTML = `<span class="badge-tag badge-tag-critical">${escapeHtml(codeBadge)}</span>`;
  card.appendChild(badgeRow);

  const headline = document.createElement('h2');
  headline.className = 'error-headline';
  headline.textContent = headlineText;
  card.appendChild(headline);

  const logBox = document.createElement('div');
  logBox.className = 'error-log-stream';
  logBox.innerHTML = [
    `<div><strong>What happened:</strong> ${escapeHtml(error.message)}</div>`,
    `<div><strong>What to try:</strong> ${escapeHtml(nextStepGuidance)}</div>`,
    ...detailLines.map((line) => `<div>${line}</div>`),
    error.status ? `<div class="text-muted">Details: HTTP ${escapeHtml(error.status)}</div>` : '',
  ].filter(Boolean).join('');
  card.appendChild(logBox);

  const actions = document.createElement('div');
  actions.style.display = 'flex';
  actions.style.justifyContent = 'center';
  actions.style.flexWrap = 'wrap';
  actions.style.gap = '0.5rem';

  if (isRateLimit || isTokenAuthError || (error.kind === 'rate-limit' && error.limitType === 'primary')) {
    const patBtn = document.createElement('button');
    patBtn.type = 'button';
    patBtn.id = 'btn-error-configure-pat';
    patBtn.className = 'btn btn-primary btn-sm';
    patBtn.textContent = isTokenAuthError
      ? 'Update or Clear Token'
      : error.hasCustomToken
        ? 'Switch or Clear Token'
        : 'Add GitHub Token (5,000/hr)';
    patBtn.addEventListener('click', () => {
      document.getElementById('header-rate-telemetry')?.click();
    });
    actions.appendChild(patBtn);
  }

  let retryBtn = null;
  if (showRetry) {
    retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.id = 'btn-error-retry-stream';
    retryBtn.className = 'btn btn-primary btn-sm';
    retryBtn.textContent = 'Retry';
    retryBtn.addEventListener('click', onRetry);
    actions.appendChild(retryBtn);
  }

  if (error.kind === 'rate-limit') {
    card.__onRateLimitRecovered = () => {
      if (card.dataset.rateLimitRecovered === 'true') return;
      card.dataset.rateLimitRecovered = 'true';
      badgeRow.innerHTML = '<span class="badge-tag badge-tag-nominal">Limit Reset · Ready</span>';
      headline.textContent = 'GitHub API limit reset';
      card.querySelectorAll('[data-rate-limit-countdown]').forEach((el) => {
        el.textContent = 'Ready';
      });
      if (!logBox.querySelector('[data-recovery-notice="true"]')) {
        const notice = document.createElement('div');
        notice.dataset.recoveryNotice = 'true';
        notice.style.color = 'var(--color-nominal)';
        notice.textContent = 'Ready: GitHub limit reset. You can try again now.';
        logBox.appendChild(notice);
      }
      if (onRetry && !retryBtn) {
        retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.id = 'btn-error-retry-stream';
        retryBtn.className = 'btn btn-primary btn-sm';
        retryBtn.textContent = 'Retry';
        retryBtn.addEventListener('click', onRetry);
        actions.prepend(retryBtn);
      }
      if (retryBtn) {
        retryBtn.disabled = false;
      }
    };
  }

  if (showDemoFallback) {
    const demoBtn = document.createElement('button');
    demoBtn.type = 'button';
    demoBtn.id = 'btn-error-load-demo';
    demoBtn.className = 'btn btn-secondary btn-sm';
    demoBtn.textContent = 'Open Offline Demo';
    demoBtn.title = 'Load pre-cached offline sample data without calling GitHub';
    demoBtn.addEventListener('click', onLoadDemo);
    actions.appendChild(demoBtn);
  }

  if (onReset) {
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn btn-secondary btn-sm';
    resetBtn.textContent = 'Back to Analyzer';
    resetBtn.addEventListener('click', onReset);
    actions.appendChild(resetBtn);
  }

  card.appendChild(actions);

  const canRecoverCached =
    Array.isArray(cachedAnalyses) &&
    cachedAnalyses.length > 0 &&
    typeof onOpenCachedAnalysis === 'function' &&
    ['rate-limit', 'network', 'server'].includes(error.kind);

  if (canRecoverCached) {
    const cachedSection = document.createElement('div');
    cachedSection.className = 'cached-recovery-box';
    cachedSection.innerHTML = `
      <div class="cached-recovery-header">Previously loaded analyses (saved locally, read-only)</div>
      <div class="cached-recovery-list"></div>
    `;
    const listEl = cachedSection.querySelector('.cached-recovery-list');
    cachedAnalyses.slice(0, 5).forEach((entry) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary btn-sm cached-recovery-btn';
      btn.dataset.cachedRepo = `${entry.owner}/${entry.repo}`;
      const ts = entry.fetchedAt ? formatTimestamp(entry.fetchedAt) : 'Earlier in session';
      btn.textContent = `${entry.owner}/${entry.repo} · ${ts}`;
      btn.addEventListener('click', () => onOpenCachedAnalysis(entry.owner, entry.repo));
      listEl.appendChild(btn);
    });
    card.appendChild(cachedSection);
  }

  container.appendChild(card);
}

/**
 * @param {HTMLElement} container
 * @param {string} [statusMessage='STREAMING_GITHUB_API_TELEMETRY...']
 */
export function renderLoadingSkeleton(container, statusMessage = 'Loading repository data from GitHub...') {
  container.innerHTML = '';

  const wrapper = document.createElement('div');
  wrapper.className = 'skeleton-terminal';
  wrapper.setAttribute('role', 'status');
  wrapper.setAttribute('aria-live', 'polite');

  const liveText = document.createElement('span');
  liveText.className = 'sr-only';
  liveText.textContent = statusMessage;
  wrapper.appendChild(liveText);

  // Status stream bar
  const streamBar = document.createElement('div');
  streamBar.className = 'skeleton-stream-bar';
  streamBar.innerHTML = `
    <span class="radar-blip" aria-hidden="true"></span>
    <span class="loading-status-text">${escapeHtml(statusMessage)}</span>
  `;
  wrapper.appendChild(streamBar);

  // Scanline body
  const body = document.createElement('div');
  body.className = 'skeleton-grid-body';
  body.innerHTML = `
    <div class="skeleton-bar" style="width: 45%;"></div>
    <div class="skeleton-bar" style="width: 80%;"></div>
    <div class="skeleton-bar" style="width: 60%;"></div>
    <div class="skeleton-bar" style="width: 70%;"></div>
    <div class="skeleton-bar" style="width: 35%;"></div>
  `;
  wrapper.appendChild(body);

  container.appendChild(wrapper);
}

/**
 * @param {HTMLElement} container
 * @param {string} message
 * @param {(() => void) | null} [onRetry=null]
 */
export function renderPartialAlert(container, message, onRetry = null) {
  const alert = document.createElement('div');
  alert.className = 'partial-telemetry-banner';
  alert.setAttribute('role', 'status');
  alert.innerHTML = `
    <span class="badge-tag badge-tag-warning">Notice</span>
    <span>${escapeHtml(message)}</span>
  `;
  if (typeof onRetry === 'function') {
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'btn btn-secondary btn-sm';
    retryBtn.id = 'btn-partial-retry-refresh';
    retryBtn.textContent = 'Retry Refresh';
    retryBtn.style.marginLeft = 'auto';
    retryBtn.addEventListener('click', () => {
      retryBtn.disabled = true;
      retryBtn.setAttribute('aria-busy', 'true');
      retryBtn.textContent = 'Retrying...';
      onRetry();
    });
    alert.appendChild(retryBtn);
  }
  container.prepend(alert);
}
