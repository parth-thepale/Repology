/**
 * INDUSTRIAL MODERNIST STATES
 * Terminal radar loading stream, telemetry exception cards, and hairline banners.
 */

import { escapeHtml } from '../core/formatters.js';

/**
 * @param {HTMLElement} container
 * @param {Object} params
 * @param {import('../services/github-api.js').ApiError} params.error
 * @param {() => void} [params.onRetry]
 * @param {() => void} [params.onReset]
 * @param {() => void} [params.onLoadDemo]
 */
export function renderErrorState(container, { error, onRetry, onReset, onLoadDemo }) {
  container.innerHTML = '';

  const card = document.createElement('div');
  card.className = 'radar-telemetry-error';
  card.setAttribute('role', 'alert');
  if (error.kind === 'rate-limit') {
    card.dataset.rateLimitError = 'true';
    card.dataset.rateLimitKind = error.limitType === 'secondary' ? 'secondary' : 'primary';
  }

  let codeBadge = 'ERR_API_EXCEPTION';
  let nextStepGuidance = 'Check the repository URL and retry.';
  let isRateLimit = false;
  let isTokenAuthError = false;
  let showRetry = Boolean(onRetry);
  let showDemoFallback = false;

  if (error.kind === 'private-repo') {
    codeBadge = '403_PRIVATE_REPOSITORY_UNSUPPORTED';
    nextStepGuidance =
      'Repology analyzes public GitHub repositories only. Even with a Personal Access Token configured, private repositories are intentionally blocked.';
    showRetry = false;
  } else if (error.kind === 'not-found') {
    codeBadge = '404_REPOSITORY_NOT_FOUND_OR_PRIVATE';
    nextStepGuidance =
      'Verify the owner/repo spelling on github.com and confirm the repository is public (GitHub returns 404 for private repos without access).';
  } else if (error.kind === 'empty-repo') {
    codeBadge = 'EMPTY_REPOSITORY';
    nextStepGuidance = 'This repository has no commits or files yet. Check back after an initial push.';
    showRetry = false;
  } else if (error.kind === 'rate-limit') {
    const isSecondaryLimit = error.limitType === 'secondary';
    codeBadge = isSecondaryLimit
      ? `${error.status || 429}_SECONDARY_RATE_LIMIT`
      : `${error.status || 403}_IP_RATE_LIMIT_EXCEEDED`;
    isRateLimit = !isSecondaryLimit;
    showRetry = isSecondaryLimit && Boolean(onRetry);
    showDemoFallback = Boolean(onLoadDemo);
    nextStepGuidance = isSecondaryLimit
      ? `Secondary burst protection triggered${Number.isFinite(error.retryAfterSeconds) ? ` (${error.retryAfterSeconds}s cooldown)` : ''}. Primary hourly quota may still have remaining requests; pause briefly and retry.`
      : 'Unauthenticated GitHub REST requests share a 60/hr per-IP quota. Wait for the reset window, configure an optional PAT (5,000/hr), or open the offline demo snapshot.';
  } else if (error.kind === 'forbidden') {
    codeBadge = error.status === 401 ? '401_UNAUTHORIZED_TOKEN' : '403_FORBIDDEN_ACCESS';
    isTokenAuthError = error.status === 401;
    nextStepGuidance = isTokenAuthError
      ? 'Your session PAT was rejected by GitHub. Clear or replace it in the quota dialog before retrying.'
      : 'GitHub denied access to this resource. Verify repository visibility or token permissions.';
  } else if (error.kind === 'network') {
    codeBadge = 'NET_CONNECTION_FAILURE';
    showDemoFallback = Boolean(onLoadDemo);
    nextStepGuidance = 'Check your network connection or firewall access to api.github.com and retry, or preview the offline demo snapshot.';
  } else if (error.kind === 'server') {
    codeBadge = `${error.status || 500}_GITHUB_SERVER_ERROR`;
    nextStepGuidance = 'GitHub returned a transient 5xx error. Wait a few seconds and retry.';
  } else if (error.kind === 'invalid-response') {
    codeBadge = `${error.status || 422}_INVALID_API_REQUEST`;
    nextStepGuidance = 'Check the repository path or default branch reference and try again.';
  }

  const badgeRow = document.createElement('div');
  badgeRow.className = 'error-badge-row';
  badgeRow.innerHTML = `<span class="badge-tag badge-tag-critical">[${escapeHtml(codeBadge)}]</span>`;
  card.appendChild(badgeRow);

  const headline = document.createElement('h2');
  headline.className = 'error-headline';
  headline.textContent = 'TELEMETRY EXCEPTION DETECTED';
  card.appendChild(headline);

  const logBox = document.createElement('div');
  logBox.className = 'error-log-stream';
  logBox.innerHTML = `
    <div>&gt; STATUS_CODE: ${escapeHtml(error.status || 0)}</div>
    <div>&gt; MESSAGE: ${escapeHtml(error.message)}</div>
    <div>&gt; NEXT_STEP: ${escapeHtml(nextStepGuidance)}</div>
    ${error.resetTimeFormatted ? `<div>&gt; RATE_LIMIT_RESET: ~${escapeHtml(error.resetTimeFormatted)}</div>` : ''}
  `;
  card.appendChild(logBox);

  const actions = document.createElement('div');
  actions.style.display = 'flex';
  actions.style.justifyContent = 'center';
  actions.style.flexWrap = 'wrap';
  actions.style.gap = '0.5rem';

  if (isRateLimit || isTokenAuthError) {
    const patBtn = document.createElement('button');
    patBtn.type = 'button';
    patBtn.id = 'btn-error-configure-pat';
    patBtn.className = 'btn btn-primary btn-sm';
    patBtn.textContent = isTokenAuthError ? 'UPDATE_OR_CLEAR_PAT ⚙' : 'CONFIGURE_PAT_TOKEN [5000/HR] ⚙';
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
      badgeRow.innerHTML = '<span class="badge-tag badge-tag-nominal">[QUOTA_RECOVERED // READY]</span>';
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
 */
export function renderPartialAlert(container, message) {
  const alert = document.createElement('div');
  alert.className = 'partial-telemetry-banner';
  alert.setAttribute('role', 'status');
  alert.innerHTML = `
    <span class="badge-tag badge-tag-warning">[ALERT]</span>
    <span>${escapeHtml(message)}</span>
  `;
  container.prepend(alert);
}
