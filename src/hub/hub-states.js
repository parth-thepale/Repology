/**
 * Batch 2C Shared Hub State Primitives.
 * Renders loading, empty/idle, normalized error, stale-data banner, and rate-limit cooldown states.
 * Uses pure DOM APIs (zero innerHTML interpolation), preserves a single screen-reader announcement
 * source (no duplicate aria-live inside loading/empty/stale), and manages cooldown timers strictly
 * for UI countdown display without ever auto-fetching or auto-retrying.
 */

import { formatDate, sanitizeExternalUrl } from '../core/formatters.js';
import { parseHubRoute } from './hub-router.js';

const activeStateCleanupByContainer = new WeakMap();

/**
 * Cleans up any active listeners or cooldown timers registered for `container`.
 * @param {HTMLElement} container
 */
export function cleanupStateForContainer(container) {
  if (!container) return;
  const prevCleanup = activeStateCleanupByContainer.get(container);
  if (typeof prevCleanup === 'function') {
    activeStateCleanupByContainer.delete(container);
    prevCleanup();
  }
}

function attachStateMount(container, element, { signal, onDestroy } = {}) {
  if (!container) {
    return { element: null, destroy: () => {} };
  }

  cleanupStateForContainer(container);

  const stateAbort = new AbortController();
  let destroyed = false;

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    stateAbort.abort();
    if (typeof onDestroy === 'function') {
      onDestroy();
    }
    if (activeStateCleanupByContainer.get(container) === destroy) {
      activeStateCleanupByContainer.delete(container);
    }
  };

  if (signal) {
    if (signal.aborted) {
      destroy();
    } else {
      signal.addEventListener('abort', destroy, { once: true, signal: stateAbort.signal });
    }
  }

  activeStateCleanupByContainer.set(container, destroy);
  if (element) {
    container.replaceChildren(element);
  } else {
    container.replaceChildren();
  }

  return { element, destroy, stateSignal: stateAbort.signal };
}

function createBadgeSpan(text, variantClass = '') {
  const badge = document.createElement('span');
  badge.className = variantClass ? `badge-tag ${variantClass}` : 'badge-tag';
  badge.textContent = text;
  return badge;
}

function createActionControl(action, stateSignal) {
  if (!action || !action.label) return null;
  const variantClass = action.variant === 'primary' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm';

  if (typeof action.href === 'string' && action.href) {
    const isInternalHub = action.href.startsWith('/hub') && Boolean(parseHubRoute(action.href.split('?')[0]));
    const isCoreRoot = action.href === '/';
    const safeHref = isInternalHub || isCoreRoot ? action.href : sanitizeExternalUrl(action.href, '');
    if (!safeHref) return null;

    const link = document.createElement('a');
    link.href = safeHref;
    link.className = variantClass;
    link.textContent = action.label;
    if (isInternalHub) {
      link.dataset.hubLink = action.href;
    } else if (isCoreRoot) {
      link.dataset.coreHomeLink = 'true';
    } else {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    return link;
  }

  if (typeof action.onClick === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = variantClass;
    btn.textContent = action.label;
    if (action.disabled) {
      btn.disabled = true;
      btn.setAttribute('aria-disabled', 'true');
    }
    btn.addEventListener('click', action.onClick, { signal: stateSignal });
    return btn;
  }

  return null;
}

/**
 * Renders an accessible loading skeleton.
 * Intentionally omits aria-live / role="status" so callers use `shell.setBusy(true)` + `shell.announce()`
 * without triggering duplicate screen-reader announcements.
 * @param {HTMLElement} container
 * @param {object} [options]
 */
export function renderHubLoadingState(
  container,
  { message = 'Loading results...', variant = 'cards', count = 4, onCancel, signal } = {}
) {
  const safeCount = Number.isInteger(count) && count > 0 ? Math.min(count, 12) : 4;
  const panel = document.createElement('div');
  panel.className = 'hub-loading-panel';

  const bar = document.createElement('div');
  bar.className = 'hub-loading-bar';

  const statusWrap = document.createElement('span');
  statusWrap.className = 'hub-loading-status';

  const blip = document.createElement('span');
  blip.className = 'radar-blip';
  blip.setAttribute('aria-hidden', 'true');

  const msgEl = document.createElement('span');
  msgEl.className = 'hub-loading-label';
  msgEl.textContent = String(message || 'Loading results...');

  statusWrap.append(blip, msgEl);
  bar.appendChild(statusWrap);

  const grid = document.createElement('div');
  grid.className = variant === 'list' ? 'hub-skeleton-grid' : 'hub-skeleton-grid hub-skeleton-grid--cards';
  grid.setAttribute('aria-hidden', 'true');

  for (let i = 0; i < safeCount; i++) {
    const card = document.createElement('div');
    card.className = 'hub-skeleton-card';

    const lineTitle = document.createElement('div');
    lineTitle.className = 'hub-skeleton-line hub-skeleton-line--title';
    const lineWide = document.createElement('div');
    lineWide.className = 'hub-skeleton-line hub-skeleton-line--wide';
    const lineShort = document.createElement('div');
    lineShort.className = 'hub-skeleton-line hub-skeleton-line--short';

    card.append(lineTitle, lineWide, lineShort);
    grid.appendChild(card);
  }

  panel.append(bar, grid);
  const mounted = attachStateMount(container, panel, { signal });

  if (typeof onCancel === 'function' && mounted.element) {
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-secondary btn-sm';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', onCancel, { signal: mounted.stateSignal });
    bar.appendChild(cancelBtn);
  }

  return { element: mounted.element, destroy: mounted.destroy };
}

/**
 * Renders an idle (pre-search) or zero-results empty state without competing live regions.
 * @param {HTMLElement} container
 * @param {object} [options]
 */
export function renderHubEmptyState(
  container,
  {
    kind = 'empty',
    badgeLabel,
    title,
    description,
    details = [],
    primaryAction = null,
    secondaryAction = null,
    signal,
  } = {}
) {
  const isIdle = kind === 'idle';
  const section = document.createElement('section');
  section.className = 'hub-state-panel';
  section.setAttribute('aria-label', isIdle ? 'Hub search ready' : 'Empty search results');

  const badges = document.createElement('div');
  badges.className = 'hub-state-badges';
  badges.appendChild(
    createBadgeSpan(
      badgeLabel || (isIdle ? 'Ready to search' : 'No matches'),
      isIdle ? 'badge-tag-nominal' : 'badge-tag-info'
    )
  );
  section.appendChild(badges);

  const heading = document.createElement('h2');
  heading.className = 'hub-state-title';
  heading.textContent =
    title || (isIdle ? 'Ready to search GitHub' : 'No matching results');
  section.appendChild(heading);

  const descEl = document.createElement('p');
  descEl.className = 'hub-state-desc';
  descEl.textContent =
    description ||
    (isIdle
      ? 'Pick filters or enter keywords and click Search. Nothing loads until you submit.'
      : 'No public repositories or issues matched your filters. Try broadening or resetting them.');
  section.appendChild(descEl);

  if (Array.isArray(details) && details.length > 0) {
    const detailsBox = document.createElement('div');
    detailsBox.className = 'hub-state-details';
    for (const line of details) {
      if (line) {
        const lineEl = document.createElement('div');
        lineEl.textContent = String(line);
        detailsBox.appendChild(lineEl);
      }
    }
    if (detailsBox.childNodes.length > 0) {
      section.appendChild(detailsBox);
    }
  }

  const mounted = attachStateMount(container, section, { signal });
  const actionsWrap = document.createElement('div');
  actionsWrap.className = 'hub-state-actions';

  const primaryEl = createActionControl(primaryAction, mounted.stateSignal);
  const secondaryEl = createActionControl(secondaryAction, mounted.stateSignal);
  if (primaryEl) actionsWrap.appendChild(primaryEl);
  if (secondaryEl) actionsWrap.appendChild(secondaryEl);
  if (actionsWrap.childNodes.length > 0) {
    section.appendChild(actionsWrap);
  }

  return { element: mounted.element, destroy: mounted.destroy };
}

/**
 * Renders a rate-limit / upstream cooldown state in either full `'panel'` (`role="alert"`)
 * or inline `'banner'` (`role="note"`) mode.
 * Countdown timer updates display text only and enables the manual Retry button upon reaching 0s;
 * it NEVER triggers an automatic retry or network request.
 * @param {HTMLElement} container
 * @param {object} [options]
 */
export function renderHubRateLimitState(
  container,
  {
    error = null,
    cooldown = null,
    mode = 'panel',
    onRetry,
    onOpenAnalyzer,
    nowFn = () => Date.now(),
    enableCountdown = true,
    signal,
  } = {}
) {
  let cooldownUntilMs = 0;
  if (Number.isFinite(cooldown?.cooldownUntilMs) && cooldown.cooldownUntilMs > 0) {
    cooldownUntilMs = cooldown.cooldownUntilMs;
  } else {
    const retrySecs =
      Number.isFinite(error?.retryAfterSeconds) && error.retryAfterSeconds > 0
        ? Math.ceil(error.retryAfterSeconds)
        : Number.isFinite(cooldown?.retryAfterSeconds) && cooldown.retryAfterSeconds > 0
          ? Math.ceil(cooldown.retryAfterSeconds)
          : 0;
    if (retrySecs > 0) {
      cooldownUntilMs = nowFn() + retrySecs * 1000;
    }
  }

  const getRemainingSeconds = () => {
    if (cooldownUntilMs <= 0) return 0;
    return Math.max(0, Math.ceil((cooldownUntilMs - nowFn()) / 1000));
  };

  const isBanner = mode === 'banner';
  const rootEl = document.createElement(isBanner ? 'div' : 'section');
  rootEl.className = isBanner
    ? 'hub-banner hub-state-banner hub-banner--warning'
    : 'hub-state-panel hub-state-panel--warning';
  rootEl.setAttribute('role', isBanner ? 'note' : 'alert');
  if (isBanner) {
    rootEl.setAttribute('aria-label', 'Hub search rate-limit cooldown');
  }

  const codeLabel = String(error?.code || cooldown?.code || 'RATE_LIMITED').replace(/_/g, ' ');
  const messageText =
    error?.message ||
    cooldown?.message ||
    'Public GitHub Search needs a short break. Wait for the countdown before trying again, or analyze a repository directly.';

  const countdownEl = document.createElement(isBanner ? 'span' : 'div');
  countdownEl.className = isBanner ? 'hub-banner-text' : '';

  const formatCountdownText = (secs) =>
    secs > 0
      ? `Retry available in ${secs}s.`
      : 'Cooldown finished. Click Retry to search again.';

  let timerId = null;
  const stopTimer = () => {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  };

  const mounted = attachStateMount(container, rootEl, {
    signal,
    onDestroy: stopTimer,
  });

  const retryBtn =
    typeof onRetry === 'function'
      ? document.createElement('button')
      : null;

  if (retryBtn) {
    retryBtn.type = 'button';
    retryBtn.className = 'btn btn-primary btn-sm';
    retryBtn.dataset.hubRetry = 'true';
    retryBtn.textContent = 'Retry Search';
    retryBtn.addEventListener('click', onRetry, { signal: mounted.stateSignal });
  }

  const syncUiForRemaining = (remaining) => {
    countdownEl.textContent = formatCountdownText(remaining);
    if (retryBtn) {
      const blocked = remaining > 0;
      retryBtn.disabled = blocked;
      if (blocked) {
        retryBtn.setAttribute('aria-disabled', 'true');
      } else {
        retryBtn.removeAttribute('aria-disabled');
      }
    }
  };

  if (isBanner) {
    const body = document.createElement('div');
    body.className = 'hub-banner-body';
    body.appendChild(createBadgeSpan(codeLabel, 'badge-tag-warning'));

    const msgSpan = document.createElement('span');
    msgSpan.className = 'hub-banner-text';
    msgSpan.textContent = messageText;
    body.appendChild(msgSpan);
    body.appendChild(countdownEl);

    const actions = document.createElement('div');
    actions.className = 'hub-banner-actions';
    if (retryBtn) actions.appendChild(retryBtn);

    const analyzerControl = createActionControl(
      onOpenAnalyzer
        ? { label: 'Open Analyzer', onClick: onOpenAnalyzer, variant: 'secondary' }
        : { label: 'Open Analyzer', href: '/', variant: 'secondary' },
      mounted.stateSignal
    );
    if (analyzerControl) actions.appendChild(analyzerControl);

    rootEl.append(body, actions);
  } else {
    const badges = document.createElement('div');
    badges.className = 'hub-state-badges';
    badges.appendChild(createBadgeSpan(codeLabel, 'badge-tag-warning'));
    badges.appendChild(createBadgeSpan('Shared public search limit'));

    const heading = document.createElement('h2');
    heading.className = 'hub-state-title';
    heading.textContent = 'Search is temporarily paused';

    const descEl = document.createElement('p');
    descEl.className = 'hub-state-desc';
    descEl.textContent = messageText;

    const detailsBox = document.createElement('div');
    detailsBox.className = 'hub-state-details';
    const noteLine = document.createElement('div');
    noteLine.textContent =
      'Tip: The Hub shares GitHub public search limits across visitors. You can still analyze a specific repository URL in the Analyzer.';
    detailsBox.append(countdownEl, noteLine);

    const actions = document.createElement('div');
    actions.className = 'hub-state-actions';
    if (retryBtn) actions.appendChild(retryBtn);

    const analyzerControl = createActionControl(
      onOpenAnalyzer
        ? { label: 'Open Analyzer', onClick: onOpenAnalyzer, variant: 'secondary' }
        : { label: 'Open Analyzer', href: '/', variant: 'secondary' },
      mounted.stateSignal
    );
    if (analyzerControl) actions.appendChild(analyzerControl);

    rootEl.append(badges, heading, descEl, detailsBox, actions);
  }

  const initialRemaining = getRemainingSeconds();
  syncUiForRemaining(initialRemaining);

  if (enableCountdown && initialRemaining > 0 && mounted.element) {
    timerId = setInterval(() => {
      if (!rootEl.isConnected) {
        mounted.destroy();
        return;
      }
      const nextRemaining = getRemainingSeconds();
      syncUiForRemaining(nextRemaining);
      if (nextRemaining <= 0) {
        stopTimer();
      }
    }, 1000);
  }

  return { element: mounted.element, destroy: mounted.destroy };
}

/**
 * Renders normalized error state (`hub-api.js` contract).
 * Delegates 429 / 503 / rate-limit errors to `renderHubRateLimitState`.
 * Uses `role="alert"` so callers must NOT duplicate announcements via `shell.announce()`.
 * @param {HTMLElement} container
 * @param {object} [options]
 */
export function renderHubErrorState(
  container,
  {
    error = null,
    status = 0,
    cooldown = null,
    onRetry,
    onResetFilters,
    onOpenAnalyzer,
    nowFn,
    enableCountdown = true,
    signal,
  } = {}
) {
  const code = String(error?.code || 'UPSTREAM_ERROR');
  const isRateLimit =
    status === 429 ||
    status === 503 ||
    code === 'RATE_LIMITED' ||
    code === 'SECONDARY_RATE_LIMIT' ||
    code === 'SERVICE_UNAVAILABLE' ||
    Boolean(cooldown?.active);

  if (isRateLimit) {
    return renderHubRateLimitState(container, {
      error,
      cooldown,
      mode: 'panel',
      onRetry,
      onOpenAnalyzer,
      nowFn,
      enableCountdown,
      signal,
    });
  }

  const isValidationError = status === 400 || code === 'INVALID_PARAMETER';
  const isOfflineError = code === 'OFFLINE';
  const isNetworkError = code === 'NETWORK_ERROR';
  const isTimeoutError = status === 504 || code === 'TIMEOUT' || code === 'UPSTREAM_TIMEOUT';
  const isInvalidResponse = code === 'INVALID_RESPONSE';

  const section = document.createElement('section');
  section.className = 'hub-state-panel hub-state-panel--error';
  section.setAttribute('role', 'alert');

  const badges = document.createElement('div');
  badges.className = 'hub-state-badges';
  badges.appendChild(
    createBadgeSpan(
      status ? `Error ${status}` : code.replace(/_/g, ' '),
      'badge-tag-critical'
    )
  );
  section.appendChild(badges);

  let titleText = 'Search could not be completed';
  let guidanceText =
    'Check your connection and try again, or analyze a specific repository in the Analyzer.';

  if (isValidationError) {
    titleText = 'Check your search filters';
    guidanceText =
      'Update the keywords or filter values above and click Search again.';
  } else if (isOfflineError) {
    titleText = 'You appear to be offline';
    guidanceText =
      'Reconnect to the internet, then click Retry Search (or open a saved analysis in the Analyzer).';
  } else if (isNetworkError) {
    titleText = 'Hub search service is unreachable';
    guidanceText =
      'Could not connect to /api/hub/*. Check your network (or run `vercel dev` locally), then click Retry Search.';
  } else if (isTimeoutError) {
    titleText = 'Search timed out';
    guidanceText =
      'GitHub Search took too long to answer. Try narrower filters and click Retry Search.';
  } else if (isInvalidResponse) {
    titleText = 'Unexpected response from server';
    guidanceText =
      'The search endpoint returned unreadable data instead of JSON. Try again in a moment.';
  }

  const heading = document.createElement('h2');
  heading.className = 'hub-state-title';
  heading.textContent = titleText;
  section.appendChild(heading);

  const descEl = document.createElement('p');
  descEl.className = 'hub-state-desc';
  descEl.textContent =
    error?.message || 'Unable to retrieve public GitHub Hub results right now.';
  section.appendChild(descEl);

  const detailsBox = document.createElement('div');
  detailsBox.className = 'hub-state-details';
  const nextStep = document.createElement('div');
  nextStep.textContent = guidanceText;
  detailsBox.appendChild(nextStep);
  section.appendChild(detailsBox);

  const mounted = attachStateMount(container, section, { signal });
  const actions = document.createElement('div');
  actions.className = 'hub-state-actions';

  if (!isValidationError && typeof onRetry === 'function') {
    const retryEl = createActionControl(
      { label: 'Retry Search', onClick: onRetry, variant: 'primary' },
      mounted.stateSignal
    );
    if (retryEl) actions.appendChild(retryEl);
  }

  if (typeof onResetFilters === 'function') {
    const resetEl = createActionControl(
      {
        label: 'Reset Filters',
        onClick: onResetFilters,
        variant: isValidationError ? 'primary' : 'secondary',
      },
      mounted.stateSignal
    );
    if (resetEl) actions.appendChild(resetEl);
  }

  const analyzerEl = createActionControl(
    onOpenAnalyzer
      ? { label: 'Open Analyzer', onClick: onOpenAnalyzer, variant: 'secondary' }
      : { label: 'Open Analyzer', href: '/', variant: 'secondary' },
    mounted.stateSignal
  );
  if (analyzerEl) actions.appendChild(analyzerEl);

  if (actions.childNodes.length > 0) {
    section.appendChild(actions);
  }

  return { element: mounted.element, destroy: mounted.destroy };
}

/**
 * Renders a non-blocking freshness/stale/degraded banner above preserved results.
 * Uses static `role="note"` without competing `aria-live` attributes.
 * Clears `container` when no freshness advisory applies.
 * @param {HTMLElement} container
 * @param {object} [options]
 */
export function renderHubStaleBanner(
  container,
  {
    isStaleFallback = false,
    degraded = false,
    fromClientCache = false,
    incompleteResults = false,
    generatedAt = null,
    cooldown = null,
    onRefresh,
    signal,
  } = {}
) {
  const showWarning = Boolean(isStaleFallback || degraded);
  const showAdvisory = Boolean(incompleteResults);
  const showCacheNote = Boolean(fromClientCache && !showWarning);

  if (!showWarning && !showAdvisory && !showCacheNote) {
    const cleared = attachStateMount(container, null, { signal });
    return { element: null, destroy: cleared.destroy };
  }

  const banner = document.createElement('div');
  banner.className = showWarning ? 'hub-banner hub-banner--warning' : 'hub-banner hub-banner--info';
  banner.setAttribute('role', 'note');
  banner.setAttribute('aria-label', 'Result freshness notice');

  const body = document.createElement('div');
  body.className = 'hub-banner-body';

  const badgeText = showWarning
    ? 'Cached fallback'
    : showAdvisory
      ? 'Incomplete results'
      : 'Saved locally';
  body.appendChild(createBadgeSpan(badgeText, showWarning ? 'badge-tag-warning' : 'badge-tag-info'));

  const parts = [];
  if (showWarning) {
    parts.push('GitHub search was temporarily limited, so saved public results are shown.');
  } else if (showCacheNote) {
    parts.push('Loaded from your browser session cache (no extra API call).');
  }
  if (showAdvisory) {
    parts.push('GitHub returned partial results because the search timed out.');
  }
  if (generatedAt) {
    const formatted = formatDate(generatedAt);
    if (formatted !== '—') {
      parts.push(`Snapshot: ${formatted}.`);
    }
  }

  const textSpan = document.createElement('span');
  textSpan.className = 'hub-banner-text';
  textSpan.textContent = parts.join(' ');
  body.appendChild(textSpan);
  banner.appendChild(body);

  const mounted = attachStateMount(container, banner, { signal });

  if (typeof onRefresh === 'function') {
    const actions = document.createElement('div');
    actions.className = 'hub-banner-actions';
    const isCoolingDown = Boolean(cooldown?.active);
    const refreshBtn = createActionControl(
      {
        label: isCoolingDown ? `Wait (${cooldown.retryAfterSeconds}s)` : 'Refresh',
        onClick: onRefresh,
        variant: 'secondary',
        disabled: isCoolingDown,
      },
      mounted.stateSignal
    );
    if (refreshBtn) {
      actions.appendChild(refreshBtn);
      banner.appendChild(actions);
    }
  }

  return { element: mounted.element, destroy: mounted.destroy };
}
