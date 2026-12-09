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

  let codeBadge = 'ERR_API_EXCEPTION';
  let headlineText = 'TELEMETRY EXCEPTION DETECTED';
  let nextStepGuidance = 'Check the repository URL and retry.';
  let detailLines = [];
  let isRateLimit = false;
  let isTokenAuthError = false;
  let showRetry = Boolean(onRetry);
  let showDemoFallback = false;

  if (error.kind === 'private-repo') {
    codeBadge = '403_PRIVATE_REPOSITORY_UNSUPPORTED';
    headlineText = 'PRIVATE REPOSITORY UNSUPPORTED';
    nextStepGuidance =
      'Repology analyzes public GitHub repositories only. Even with a Personal Access Token configured, private repositories are intentionally blocked.';
    showRetry = false;
  } else if (error.kind === 'invalid-repo') {
    codeBadge = 'INVALID_REPOSITORY_INPUT';
    headlineText = 'INVALID REPOSITORY TARGET';
    nextStepGuidance =
      'Enter a valid public GitHub repository as owner/repo or https://github.com/owner/repo.';
    showRetry = false;
  } else if (error.kind === 'not-found') {
    codeBadge = '404_REPOSITORY_NOT_FOUND_OR_PRIVATE';
    headlineText = 'REPOSITORY NOT FOUND OR PRIVATE';
    nextStepGuidance =
      'Verify the owner/repo spelling on github.com and confirm the repository is public (GitHub returns 404 for private repos without access).';
  } else if (error.kind === 'empty-repo') {
    codeBadge = 'EMPTY_REPOSITORY';
    headlineText = 'EMPTY REPOSITORY';
    nextStepGuidance = 'This repository has no commits or files yet. Check back after an initial push.';
    showRetry = false;
  } else if (error.kind === 'rate-limit') {
    const isSecondaryLimit = error.limitType === 'secondary';
    const hasCustomToken = Boolean(error.hasCustomToken ?? sessionRateLimit.hasCustomToken);
    const hourlyLimit = error.rateLimitLimit ?? sessionRateLimit.limit ?? (hasCustomToken ? 5000 : 60);
    const remaining = error.rateLimitRemaining ?? sessionRateLimit.remaining;

    if (isSecondaryLimit) {
      codeBadge = `${error.status || 429}_SECONDARY_RATE_LIMIT`;
      headlineText = 'GITHUB SECONDARY RATE-LIMIT COOLDOWN';
      showRetry = Boolean(onRetry);
      showDemoFallback = Boolean(onLoadDemo);
      const secEpoch = error.secondaryResetEpoch ?? sessionRateLimit.secondaryResetEpoch;
      const retrySec = Number.isFinite(error.retryAfterSeconds) ? error.retryAfterSeconds : null;
      const cooldownLive = secEpoch
        ? `<span data-rate-limit-countdown="secondary" data-reset-epoch="${secEpoch}">${escapeHtml(formatResetCountdown(secEpoch))}</span>`
        : '';
      nextStepGuidance =
        retrySec !== null
          ? `GitHub secondary abuse protection triggered a ${retrySec}s Retry-After cooldown. Wait for the cooldown timer to clear before retrying.`
          : 'GitHub secondary abuse protection was triggered without a Retry-After header. Pause briefly before retrying.';
      detailLines.push(
        `&gt; RETRY_AFTER_COOLDOWN: ${
          retrySec !== null
            ? `${retrySec}s${cooldownLive ? ` (remaining: ${cooldownLive})` : ''}`
            : 'NOT_PROVIDED_BY_GITHUB (pause 30-60s before retry)'
        }`
      );
      if (remaining !== null && hourlyLimit) {
        detailLines.push(
          `&gt; PRIMARY_QUOTA_HEADROOM: ${escapeHtml(String(remaining))}/${escapeHtml(String(hourlyLimit))} requests remaining (distinct from secondary Retry-After cooldown)`
        );
      }
    } else {
      codeBadge = hasCustomToken || hourlyLimit > 60
        ? `${error.status || 403}_TOKEN_RATE_LIMIT_EXCEEDED`
        : `${error.status || 403}_IP_RATE_LIMIT_EXCEEDED`;
      headlineText = 'GITHUB API QUOTA EXHAUSTED';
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
        ? 'Your configured PAT GitHub API quota (5,000/hr) is exhausted. Wait for the primary reset timestamp shown below, or switch tokens.'
        : 'Unauthenticated GitHub REST requests share a 60/hr per-IP quota that is now exhausted. Wait for the primary reset window, configure an optional PAT (5,000/hr), open a preserved cached analysis, or view the offline demo snapshot.';

      if (remaining !== null && hourlyLimit) {
        detailLines.push(`&gt; QUOTA_REMAINING: ${escapeHtml(String(remaining))}/${escapeHtml(String(hourlyLimit))} requests`);
      }
      if (primaryFormatted) {
        detailLines.push(
          `&gt; PRIMARY_QUOTA_RESET: ~${escapeHtml(primaryFormatted)}${countdownHtml ? ` (${countdownHtml} remaining)` : ''}`
        );
      }
    }
  } else if (error.kind === 'forbidden') {
    codeBadge = error.status === 401 ? '401_UNAUTHORIZED_TOKEN' : '403_FORBIDDEN_ACCESS';
    headlineText = error.status === 401 ? 'INVALID OR REVOKED SESSION PAT' : 'GITHUB ACCESS FORBIDDEN';
    isTokenAuthError = error.status === 401;
    nextStepGuidance = isTokenAuthError
      ? 'Your session PAT was rejected by GitHub. Clear or replace it in the quota dialog before retrying.'
      : 'GitHub denied access to this resource. Verify repository visibility or token permissions.';
  } else if (error.kind === 'network') {
    const isOffline = Boolean(error.isOffline) || (typeof navigator !== 'undefined' && navigator.onLine === false);
    codeBadge = error.isTimeout ? 'NET_REQUEST_TIMEOUT' : isOffline ? 'NET_OFFLINE' : 'NET_CONNECTION_FAILURE';
    headlineText = error.isTimeout
      ? 'GITHUB API REQUEST TIMED OUT'
      : isOffline
        ? 'OFFLINE MODE DETECTED'
        : 'NETWORK CONNECTION FAILURE';
    showDemoFallback = Boolean(onLoadDemo);
    nextStepGuidance = error.isTimeout
      ? 'The request to api.github.com timed out before GitHub finished responding. Check connectivity and retry, or inspect cached/demo data.'
      : isOffline
        ? 'Your browser reports an offline network state. Reconnect to reach GitHub, open a cached analysis below, or inspect the offline demo snapshot.'
        : 'Unable to reach api.github.com. Check your internet connection, proxy, or firewall settings and retry, or preview a preserved/demo snapshot.';
  } else if (error.kind === 'server') {
    codeBadge = `${error.status || 503}_GITHUB_API_UNAVAILABLE`;
    headlineText = 'GITHUB API TEMPORARILY UNAVAILABLE';
    showDemoFallback = Boolean(onLoadDemo);
    nextStepGuidance =
      'GitHub REST API returned a 5xx upstream error or is temporarily unavailable. Wait briefly and retry, or view preserved cached/demo data.';
  } else if (error.kind === 'invalid-response') {
    codeBadge = `${error.status || 422}_INVALID_API_REQUEST`;
    headlineText = 'INVALID GITHUB API RESPONSE';
    nextStepGuidance = 'Check the repository path or default branch reference and try again.';
  }

  const badgeRow = document.createElement('div');
  badgeRow.className = 'error-badge-row';
  badgeRow.innerHTML = `<span class="badge-tag badge-tag-critical">[${escapeHtml(codeBadge)}]</span>`;
  card.appendChild(badgeRow);

  const headline = document.createElement('h2');
  headline.className = 'error-headline';
  headline.textContent = headlineText;
  card.appendChild(headline);

  const logBox = document.createElement('div');
  logBox.className = 'error-log-stream';
  logBox.innerHTML = [
    `<div>&gt; STATUS_CODE: ${escapeHtml(error.status || 0)}</div>`,
    `<div>&gt; MESSAGE: ${escapeHtml(error.message)}</div>`,
    ...detailLines.map((line) => `<div>${line}</div>`),
    `<div>&gt; NEXT_STEP: ${escapeHtml(nextStepGuidance)}</div>`,
  ].join('');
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
      ? 'UPDATE_OR_CLEAR_PAT ⚙'
      : error.hasCustomToken
        ? 'SWITCH_OR_CLEAR_PAT ⚙'
        : 'CONFIGURE_PAT_TOKEN [5000/HR] ⚙';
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
    retryBtn.textContent = 'RETRY_STREAM ↵';
    retryBtn.addEventListener('click', onRetry);
    actions.appendChild(retryBtn);
  }

  if (error.kind === 'rate-limit') {
    card.__onRateLimitRecovered = () => {
      if (card.dataset.rateLimitRecovered === 'true') return;
      card.dataset.rateLimitRecovered = 'true';
      badgeRow.innerHTML = '<span class="badge-tag badge-tag-nominal">[QUOTA_RECOVERED // READY]</span>';
      headline.textContent = 'GITHUB API QUOTA RECOVERED';
      card.querySelectorAll('[data-rate-limit-countdown]').forEach((el) => {
        el.textContent = 'READY';
      });
      if (!logBox.querySelector('[data-recovery-notice="true"]')) {
        const notice = document.createElement('div');
        notice.dataset.recoveryNotice = 'true';
        notice.style.color = '#10B981';
        notice.textContent = '> RECOVERY_STATUS: GitHub quota recovered. Ready to retry.';
        logBox.appendChild(notice);
      }
      if (onRetry && !retryBtn) {
        retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.id = 'btn-error-retry-stream';
        retryBtn.className = 'btn btn-primary btn-sm';
        retryBtn.textContent = 'RETRY_STREAM ↵';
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
    demoBtn.textContent = '[VIEW_OFFLINE_DEMO]';
    demoBtn.title = 'Load pre-cached offline demo fixture (clearly labeled as static demo data)';
    demoBtn.addEventListener('click', onLoadDemo);
    actions.appendChild(demoBtn);
  }

  if (onReset) {
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn btn-secondary btn-sm';
    resetBtn.textContent = 'RESET_TARGET <ESC>';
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
      <div class="cached-recovery-header">[PRESERVED_CACHED_ANALYSES] :: Access previously fetched snapshots (read-only cache; live checks unavailable)</div>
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
export function renderLoadingSkeleton(container, statusMessage = 'STREAMING_GITHUB_API_TELEMETRY...') {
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
    <span class="radar-blip"></span>
    <span class="loading-status-text">&gt; ${escapeHtml(statusMessage)}</span>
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
    <span class="badge-tag badge-tag-warning">[ALERT]</span>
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
