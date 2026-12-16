
export function saveRecentRepo(fullName) {
  try {
    const raw = localStorage.getItem('repology_recent_repos') || '[]';
    const list = JSON.parse(raw).filter((r) => r.toLowerCase() !== fullName.toLowerCase());
    list.unshift(fullName);
    localStorage.setItem('repology_recent_repos', JSON.stringify(list.slice(0, 4)));
  } catch {}
}

export function getRecentRepos() {
  try {
    const parsed = JSON.parse(localStorage.getItem('repology_recent_repos') || '[]');
    return Array.isArray(parsed) ? parsed.filter((r) => typeof r === 'string' && r.includes('/')) : [];
  } catch {
    return [];
  }
}
/**
 * Main application wiring and state manager:
 * - URL state synchronization (?target=owner/repo or ?repo=owner/repo)
 * - Live mission-control rate telemetry engine with live second-by-second countdown
 * - Ephemeral PAT token dialog integration (60/hr -> 5000/hr)
 * - Global keyboard shortcuts (1-5 tabs, / or ⌘K search, ESC reset)
 * - Instant 0ms offline demo mode snapshot
 * - Race-condition guard for in-flight requests (QA-18)
 */

import { parseRepoUrl } from './core/parse-repo-url.js';
import { analyzeRepository, getCachedAnalysis, listCachedAnalyses } from './services/repository-service.js';
import {
  sessionRateLimit,
  formatResetCountdown,
  formatResetTime,
  probeInitialRateLimit,
  setEphemeralToken,
  clearEphemeralToken,
  getEphemeralToken,
  getAuthState,
  validateEphemeralToken,
  activateValidatedToken,
  subscribeRateLimitChange,
  recheckRateLimitRecovery,
  pauseRateLimitRecovery,
  cancelScheduledRateLimitRecovery,
} from './services/github-api.js';
import { DEMO_SNAPSHOT } from './services/demo-snapshot.js';
import { renderLanding } from './ui/render-landing.js';
import { renderResults } from './ui/render-results.js';
import { renderCompare } from './ui/render-compare.js';
import { setupCommandPalette } from './ui/render-palette.js';
import { renderLoadingSkeleton, renderErrorState } from './ui/render-states.js';
import { parseHubRoute, isHubPath, mountHubRoute, unmountHub } from './hub/hub-router.js';

const getAppContainer = () => document.getElementById('app');

let currentRequestId = 0;
let lastSearchedRepo = '';
let activeComparePair = null;
let activeAbortController = null;
let inFlightExploreTarget = '';
let activeView = { kind: 'landing', target: '' };
let coreRateLimitProbed = false;

function cancelActiveRequests() {
  inFlightExploreTarget = '';
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
}

function resetMainState() {
  currentRequestId += 1;
  lastSearchedRepo = '';
  activeComparePair = null;
  inFlightExploreTarget = '';
  activeView = { kind: 'landing', target: '' };
  coreRateLimitProbed = false;
}

function isHubRouteActive() {
  return activeView.kind === 'hub' || isHubPath(window.location.pathname);
}

function ensureCoreRateLimitProbed() {
  if (coreRateLimitProbed) return;
  coreRateLimitProbed = true;
  probeInitialRateLimit()
    .then(() => updateHeaderTelemetry())
    .catch(() => {});
}

function syncHeaderModeState(mode, hubSubroute = '') {
  const isHub = mode === 'hub';
  const activeKey = !isHub
    ? 'analyzer'
    : hubSubroute === 'repos'
      ? 'repos'
      : hubSubroute === 'issues'
        ? 'issues'
        : hubSubroute === 'programs' || hubSubroute === 'program-repositories' || hubSubroute === 'program-beginner'
          ? 'programs'
          : 'hub';

  const navTargets = [
    { id: 'nav-analyzer', key: 'analyzer' },
    { id: 'nav-repos', key: 'repos' },
    { id: 'nav-issues', key: 'issues' },
    { id: 'nav-programs', key: 'programs' },
    { id: 'nav-hub', key: 'hub' },
  ];

  for (const item of navTargets) {
    const el = document.getElementById(item.id);
    if (!el) continue;
    const isActive = item.key === activeKey;
    el.classList.toggle('active', isActive);
    if (isActive) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  }

  document.querySelectorAll('[data-mobile-nav]').forEach((el) => {
    const isActive = el.getAttribute('data-mobile-nav') === activeKey;
    el.classList.toggle('active', isActive);
    if (isActive) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });

  const telemetryBtn = document.getElementById('header-rate-telemetry');
  if (telemetryBtn) {
    telemetryBtn.hidden = isHub;
  }

  const sysStatusEl = document.getElementById('header-system-status');
  if (sysStatusEl) {
    sysStatusEl.hidden = isHub;
  }

  const escBtn = document.getElementById('header-btn-esc');
  if (escBtn) {
    const nextEscLabel = isHub && hubSubroute !== 'discover' ? 'Hub Home' : 'Home';
    if (escBtn.textContent !== nextEscLabel) {
      escBtn.textContent = nextEscLabel;
    }
    escBtn.title = isHub && hubSubroute !== 'discover' ? 'Return to Open Source Hub overview' : 'Return to Analyzer home';
  }

  const appContainer = getAppContainer();
  if (appContainer) {
    appContainer.setAttribute('aria-live', isHub ? 'off' : 'polite');
  }
}

function activateCoreSurface({ probeQuota = true, resumeRateLimit = true } = {}) {
  unmountHub();
  syncHeaderModeState('core');
  if (probeQuota) {
    ensureCoreRateLimitProbed();
  }
  if (resumeRateLimit) {
    recheckRateLimitRecovery({ resume: true });
  }
}

function syncTokenDialogQuota() {
  const quotaBox = document.getElementById('token-dialog-quota');
  if (!quotaBox) return;

  const limit = sessionRateLimit.limit || (sessionRateLimit.hasCustomToken ? 5000 : 60);
  const rem = sessionRateLimit.remaining;
  const remainingText = rem !== null ? `${rem}/${limit}` : `--/${limit}`;
  const resetText =
    sessionRateLimit.resetEpoch !== null
      ? `${formatResetCountdown(sessionRateLimit.resetEpoch)} (at ${formatResetTime(sessionRateLimit.resetEpoch)})`
      : 'Awaiting first GitHub API response header';

  const lines = [
    `<div><strong>Requests left:</strong> <code>${remainingText}</code> (${sessionRateLimit.hasCustomToken ? 'with your GitHub token' : 'shared IP limit'})</div>`,
    `<div><strong>Resets:</strong> <code>${resetText}</code></div>`,
  ];

  if (sessionRateLimit.limitType === 'secondary' && sessionRateLimit.isLimited) {
    const secCd =
      sessionRateLimit.secondaryResetEpoch !== null
        ? formatResetCountdown(sessionRateLimit.secondaryResetEpoch)
        : 'Paused';
    lines.push(
      `<div><strong>Temporary cooldown:</strong> <code>${secCd}</code>${sessionRateLimit.retryAfterSeconds ? ` (${sessionRateLimit.retryAfterSeconds}s wait)` : ''}</div>`
    );
  }

  quotaBox.innerHTML = lines.join('');
}

/**
 * Updates sticky top-bar rate limit telemetry counters & live countdown
 */
function updateHeaderTelemetry() {
  const remainingEl = document.getElementById('telemetry-rate-remaining');
  const resetEl = document.getElementById('telemetry-rate-reset');
  const tokenBadgeEl = document.getElementById('telemetry-token-status');
  const headerBtn = document.getElementById('header-rate-telemetry');

  if (tokenBadgeEl) {
    const { hasToken, tokenError } = getAuthState();
    const nextText = !hasToken
      ? 'No Token'
      : tokenError
      ? 'Token Error'
      : 'Token 5k/hr';
    const nextColor = !hasToken ? '' : tokenError ? 'var(--color-critical)' : 'var(--color-nominal)';
    if (tokenBadgeEl.textContent !== nextText || tokenBadgeEl.style.color !== nextColor) {
      tokenBadgeEl.textContent = nextText;
      tokenBadgeEl.style.color = nextColor;
    }
  }

  const limit = sessionRateLimit.limit || (sessionRateLimit.hasCustomToken ? 5000 : 60);
  const remainingText =
    sessionRateLimit.remaining !== null ? `${sessionRateLimit.remaining}/${limit}` : `--/${limit}`;

  if (remainingEl) {
    const nextColor =
      sessionRateLimit.remaining === 0
        ? 'var(--color-critical)'
        : sessionRateLimit.limitType === 'secondary' && sessionRateLimit.isLimited
          ? 'var(--color-warning)'
          : '';
    if (remainingEl.textContent !== remainingText || remainingEl.style.color !== nextColor) {
      remainingEl.textContent = remainingText;
      remainingEl.style.color = nextColor;
    }
  }

  let resetText;
  if (sessionRateLimit.limitType === 'secondary' && sessionRateLimit.isLimited) {
    if (sessionRateLimit.secondaryResetEpoch !== null) {
      const secCd = formatResetCountdown(sessionRateLimit.secondaryResetEpoch);
      resetText = secCd === 'READY' ? 'Ready' : `Retry ${secCd}`;
    } else {
      resetText = 'Cooldown';
    }
  } else if (sessionRateLimit.resetEpoch !== null) {
    const cd = formatResetCountdown(sessionRateLimit.resetEpoch);
    resetText = cd === 'READY' ? 'Ready' : `${cd} (${formatResetTime(sessionRateLimit.resetEpoch)})`;
  } else {
    resetText = '--:--';
  }

  if (resetEl && resetEl.textContent !== resetText) {
    resetEl.textContent = resetText;
  }

  if (headerBtn) {
    headerBtn.title = `GitHub API Limit: ${remainingText} · Resets: ${resetText}. Click for details or optional token.`;
    headerBtn.setAttribute('aria-label', `GitHub API limit ${remainingText}, resets ${resetText}. Open token settings.`);
  }

  const sysStatusEl = document.getElementById('header-system-status');
  const sysStatusTextEl = document.getElementById('header-system-status-text');
  if (sysStatusEl && sysStatusTextEl) {
    const auth = getAuthState();
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    let statusKind = 'ready';
    let statusLabel = 'Ready';
    if (isOffline) {
      statusKind = 'warning';
      statusLabel = 'Offline';
    } else if (auth.tokenError) {
      statusKind = 'critical';
      statusLabel = 'Invalid Token';
    } else if (sessionRateLimit.limitType === 'secondary' && sessionRateLimit.isLimited) {
      statusKind = 'warning';
      statusLabel = 'Cooldown';
    } else if (sessionRateLimit.isLimited || sessionRateLimit.remaining === 0) {
      statusKind = 'critical';
      statusLabel = 'Limit Reached';
    }
    if (sysStatusEl.dataset.status !== statusKind) {
      sysStatusEl.dataset.status = statusKind;
    }
    if (sysStatusTextEl.textContent !== statusLabel) {
      sysStatusTextEl.textContent = statusLabel;
    }
  }

  document.querySelectorAll('#app [data-rate-limit-countdown]').forEach((el) => {
    const epoch = Number(el.dataset.resetEpoch);
    if (!Number.isFinite(epoch) || epoch <= 0) return;
    const nextCd = formatResetCountdown(epoch);
    if (el.textContent !== nextCd) {
      el.textContent = nextCd;
    }
  });

  syncTokenDialogQuota();
}

/**
 * Read repo query or hash from current location.
 * Supports both ?target=owner/repo and ?repo=owner/repo
 * @returns {string}
 */
function getRouteFromUrl() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('demo') === '1') {
    return { target: '', vs: '', demo: true };
  }
  const targetParam = (params.get('target') || params.get('repo') || '').trim();
  const vsParam = (params.get('vs') || '').trim();
  if (targetParam) {
    return { target: targetParam, vs: vsParam, demo: false };
  }

  const hash = window.location.hash.replace(/^#\/?/, '').trim();
  const KNOWN_TABS = ['overview', 'architecture', 'setup', 'deps', 'env', 'files', 'contribute', 'readme'];
  if (hash && hash.includes('/') && !KNOWN_TABS.includes(hash.toLowerCase())) {
    return { target: hash, vs: '', demo: false };
  }

  return { target: '', vs: '', demo: false };
}

/**
 * Update browser URL query string without page reload.
 */
function buildCoreUrlBase() {
  const currentUrl = new URL(window.location.href);
  if (isHubPath(currentUrl.pathname)) {
    currentUrl.pathname = '/';
    currentUrl.search = '';
  }
  return currentUrl;
}

function syncUrlWithComparison(repoA, repoB) {
  const currentUrl = buildCoreUrlBase();
  currentUrl.searchParams.set('target', repoA);
  currentUrl.searchParams.set('vs', repoB);
  currentUrl.searchParams.delete('repo');
  currentUrl.searchParams.delete('demo');
  currentUrl.hash = '';
  window.history.pushState({ target: repoA, vs: repoB }, '', currentUrl.toString());
}

function syncUrlWithDemo() {
  const currentUrl = buildCoreUrlBase();
  currentUrl.searchParams.delete('target');
  currentUrl.searchParams.delete('repo');
  currentUrl.searchParams.delete('vs');
  currentUrl.searchParams.set('demo', '1');
  currentUrl.hash = '';
  window.history.pushState({ demo: true }, '', currentUrl.toString());
}

function syncUrlWithRepo(repoFullName, { preserveHash = false } = {}) {
  const currentUrl = new URL(window.location.href);
  const wasHub = isHubPath(currentUrl.pathname);
  if (repoFullName) {
    if (wasHub) {
      currentUrl.pathname = '/';
      currentUrl.search = '';
    }
    currentUrl.searchParams.set('target', repoFullName);
    currentUrl.searchParams.delete('repo');
    currentUrl.searchParams.delete('vs');
    currentUrl.searchParams.delete('demo');
    if (!preserveHash) currentUrl.hash = '';
    window.history.pushState({ target: repoFullName }, '', currentUrl.toString());
  } else if (wasHub || currentUrl.search || currentUrl.hash) {
    currentUrl.pathname = wasHub ? '/' : currentUrl.pathname;
    currentUrl.searchParams.delete('target');
    currentUrl.searchParams.delete('repo');
    currentUrl.searchParams.delete('vs');
    currentUrl.searchParams.delete('demo');
    currentUrl.hash = '';
    window.history.pushState({}, '', currentUrl.pathname);
  }
}

/**
 * Announce loading, completion, or error updates to screen readers via the dedicated live region.
 * @param {string} message
 */
function announceStatus(message) {
  const announcer = document.getElementById('app-live-announcer');
  if (announcer && typeof message === 'string') {
    announcer.textContent = message;
  }
}

/**
 * Synchronize client-side document title, meta description, and canonical URL.
 * Static crawlers receive index.html metadata and its 1200x630 og-image.png preview;
 * client-side navigation updates document title/description without claiming server-rendered per-repo OG images.
 * @param {object} params
 */
export function updateSeoMeta({ title, description, canonicalUrl, ogTitle, ogDescription }) {
  if (title) {
    document.title = title;
  }

  const descMeta = document.querySelector('meta[name="description"]');
  if (descMeta && description) {
    descMeta.setAttribute('content', description);
  }

  const ogTitleMeta = document.querySelector('meta[property="og:title"]');
  if (ogTitleMeta && (ogTitle || title)) {
    ogTitleMeta.setAttribute('content', ogTitle || title);
  }

  const ogDescMeta = document.querySelector('meta[property="og:description"]');
  if (ogDescMeta && (ogDescription || description)) {
    ogDescMeta.setAttribute('content', ogDescription || description);
  }

  const twitterTitleMeta = document.querySelector('meta[name="twitter:title"]');
  if (twitterTitleMeta && (ogTitle || title)) {
    twitterTitleMeta.setAttribute('content', ogTitle || title);
  }

  const twitterDescMeta = document.querySelector('meta[name="twitter:description"]');
  if (twitterDescMeta && (ogDescription || description)) {
    twitterDescMeta.setAttribute('content', ogDescription || description);
  }

  const canonicalLink = document.querySelector('link[rel="canonical"]');
  if (canonicalLink && canonicalUrl) {
    canonicalLink.setAttribute('href', canonicalUrl);
  }

  const ogUrlMeta = document.querySelector('meta[property="og:url"]');
  if (ogUrlMeta && canonicalUrl) {
    ogUrlMeta.setAttribute('content', canonicalUrl);
  }
}

/**
 * Transition to Landing view.
 * @param {string} [initialError='']
 */
export function showLanding(initialError = '', { pushHistory = true } = {}) {
  cancelActiveRequests();
  pauseRateLimitRecovery();
  currentRequestId++;
  activeComparePair = null;
  activeView = { kind: 'landing', target: '' };
  activateCoreSurface({ resumeRateLimit: false });
  if (pushHistory) {
    syncUrlWithRepo('');
  }
  updateSeoMeta({
    title: 'Repology - Understand Public GitHub Repositories',
    description:
      'Explore any public GitHub repository before opening the code: plain-English overviews, source-backed setup commands, codebase structure, beginner scores, and Open Source Hub.',
    canonicalUrl: 'https://repology.vercel.app/',
    ogTitle: 'Repology - Understand Public GitHub Repositories',
    ogDescription:
      'Every repository has a story. Understand it before you code: architecture, setup commands, beginner friendliness, and Open Source Hub.',
  });

  const appContainer = getAppContainer();
  if (!appContainer) return;

  renderLanding(appContainer, {
    initialValue: lastSearchedRepo,
    initialError,
    recentRepos: getRecentRepos(),
    onSubmit: (input) => {
      handleExplore(input);
    },
    onLoadDemo: () => {
      handleLoadDemo();
    },
  });
}

/**
 * Loads the 0ms pre-cached offline demo snapshot.
 */
export function handleLoadDemo({ pushHistory = true } = {}) {
  cancelActiveRequests();
  pauseRateLimitRecovery();
  currentRequestId++;
  activeComparePair = null;
  lastSearchedRepo = `${DEMO_SNAPSHOT.owner}/${DEMO_SNAPSHOT.repo}`;
  activeView = { kind: 'demo', target: lastSearchedRepo };
  activateCoreSurface({ resumeRateLimit: false });
  if (pushHistory) {
    syncUrlWithDemo();
  }
  updateSeoMeta({
    title: `${lastSearchedRepo} (Demo) - Repology`,
    description: `Offline demo fixture for ${lastSearchedRepo} on Repology.`,
    canonicalUrl: 'https://repology.vercel.app/?demo=1',
  });
  announceStatus(`Loaded offline demo repository ${lastSearchedRepo}.`);

  const appContainer = getAppContainer();
  if (!appContainer) return;

  const demoAbort = new AbortController();
  activeAbortController = demoAbort;
  inFlightExploreTarget = '';

  renderResults(appContainer, {
    data: DEMO_SNAPSHOT,
    onChangeRepo: () => showLanding(),
    onCompare: (current, vsTarget) => handleCompare(current, vsTarget),
    signal: demoAbort.signal,
  });
}

/**
 * Main exploration dispatcher.
 * @param {string} rawInput
 */

function openCachedAnalysisView(owner, repo) {
  const cached = getCachedAnalysis(owner, repo);
  if (!cached) return false;
  const appContainer = getAppContainer();
  if (!appContainer) return false;

  cancelActiveRequests();
  const abortController = new AbortController();
  activeAbortController = abortController;
  currentRequestId++;
  activeComparePair = null;
  lastSearchedRepo = cached.fullName;
  activeView = { kind: 'repo', target: cached.fullName };
  activateCoreSurface();
  syncUrlWithRepo(cached.fullName);

  renderResults(appContainer, {
    data: cached,
    staleError: sessionRateLimit.isLimited
      ? {
          kind: 'rate-limit',
          limitType: sessionRateLimit.limitType || 'primary',
          rateLimitReset: sessionRateLimit.resetEpoch,
          primaryResetEpoch: sessionRateLimit.resetEpoch,
          primaryResetFormatted: sessionRateLimit.resetEpoch ? formatResetTime(sessionRateLimit.resetEpoch) : null,
          secondaryResetEpoch: sessionRateLimit.secondaryResetEpoch,
          retryAfterSeconds: sessionRateLimit.retryAfterSeconds,
          hasCustomToken: sessionRateLimit.hasCustomToken,
        }
      : null,
    onChangeRepo: () => showLanding(),
    onCompare: (current, vsTarget) => handleCompare(current, vsTarget),
    onRetryRefresh: () => handleExplore(cached.fullName, { pushHistory: false, forceRefresh: true }),
    signal: abortController.signal,
  });
  return true;
}

/**
 * Dual telemetry benchmark comparison orchestrator ("Dogfight Mode").
 * @param {string} rawInputA
 * @param {string} rawInputB
 */
export async function handleCompare(rawInputA, rawInputB, { pushHistory = true } = {}) {
  const parsedA = parseRepoUrl(rawInputA);
  const parsedB = parseRepoUrl(rawInputB);

  if (!parsedA.ok) {
    showLanding(parsedA.error, { pushHistory });
    return;
  }
  if (!parsedB.ok) {
    showLanding(parsedB.error, { pushHistory });
    return;
  }

  const nameA = parsedA.data.fullName;
  const nameB = parsedB.data.fullName;
  lastSearchedRepo = nameA;
  activeComparePair = { a: nameA, b: nameB };
  activeView = { kind: 'compare', target: `${nameA}:${nameB}` };
  activateCoreSurface();
  if (pushHistory) {
    syncUrlWithComparison(nameA, nameB);
  }

  updateSeoMeta({
    title: `${nameA} vs ${nameB} - Comparison | Repology`,
    description: `Side-by-side repository comparison: ${nameA} versus ${nameB} on Repology.`,
    canonicalUrl: `https://repology.vercel.app/?target=${encodeURIComponent(nameA)}&vs=${encodeURIComponent(nameB)}`,
  });

  const appContainer = getAppContainer();
  if (!appContainer) return;

  cancelActiveRequests();
  const abortController = new AbortController();
  activeAbortController = abortController;
  const thisRequestId = ++currentRequestId;
  renderLoadingSkeleton(appContainer, `Comparing ${nameA} and ${nameB}...`);

  const [resA, resB] = await Promise.all([
    analyzeRepository(parsedA.data.owner, parsedA.data.repo, undefined, { signal: abortController.signal, mode: 'compare' }),
    analyzeRepository(parsedB.data.owner, parsedB.data.repo, undefined, { signal: abortController.signal, mode: 'compare' }),
  ]);

  updateHeaderTelemetry();

  if (thisRequestId !== currentRequestId) return;

  if (!resA.ok) {
    renderErrorState(appContainer, {
      error: resA.error,
      onRetry: () => handleCompare(nameA, nameB, { pushHistory: false }),
      onReset: () => showLanding(),
      onLoadDemo: () => handleLoadDemo(),
      cachedAnalyses: listCachedAnalyses(),
      onOpenCachedAnalysis: (o, r) => openCachedAnalysisView(o, r),
    });
    return;
  }
  if (!resB.ok) {
    renderErrorState(appContainer, {
      error: resB.error,
      onRetry: () => handleCompare(nameA, nameB, { pushHistory: false }),
      onReset: () => showLanding(),
      onLoadDemo: () => handleLoadDemo(),
      cachedAnalyses: listCachedAnalyses(),
      onOpenCachedAnalysis: (o, r) => openCachedAnalysisView(o, r),
    });
    return;
  }

  saveRecentRepo(nameA);
  saveRecentRepo(nameB);

  renderCompare(appContainer, {
    dataA: resA.data,
    dataB: resB.data,
    onBack: () => handleExplore(nameA),
    onSwap: () => handleCompare(nameB, nameA),
    onExploreSingle: (r) => handleExplore(r),
  });
}

export async function handleExplore(rawInput, { pushHistory = true, forceRefresh = false } = {}) {
  // 1. Client-side validation before network request (FR-02)
  const parsed = parseRepoUrl(rawInput);
  if (!parsed.ok) {
    const appContainer = getAppContainer();
    if (!document.getElementById('repo-url-input') && appContainer) {
      cancelActiveRequests();
      currentRequestId++;
      activeComparePair = null;
      activeView = { kind: 'error', target: String(rawInput || '') };
      activateCoreSurface({ resumeRateLimit: false });
      if (pushHistory) {
        syncUrlWithRepo('');
      }
      renderErrorState(appContainer, {
        error: {
          kind: 'invalid-repo',
          status: 400,
          message: parsed.error,
        },
        onReset: () => showLanding(),
        onLoadDemo: () => handleLoadDemo(),
      });
      return;
    }
    showLanding(parsed.error, { pushHistory });
    return;
  }

  const { owner, repo, fullName } = parsed.data;
  if (!forceRefresh && activeAbortController && inFlightExploreTarget.toLowerCase() === fullName.toLowerCase()) {
    return;
  }

  lastSearchedRepo = fullName;
  activeComparePair = null;
  activeView = { kind: 'repo', target: fullName };
  activateCoreSurface();
  if (pushHistory) {
    syncUrlWithRepo(fullName);
  }

  // Update initial page title & meta for loading phase
  updateSeoMeta({
    title: `Loading ${fullName} - Repology`,
    description: `Analyzing public GitHub repository ${fullName} for architecture, manifests, and setup commands.`,
    canonicalUrl: `https://repology.vercel.app/?target=${fullName}`,
  });

  const appContainer = getAppContainer();
  if (!appContainer) return;

  // Increment request ID & abort any prior in-flight requests to save API quota (QA-18)
  cancelActiveRequests();
  const abortController = new AbortController();
  activeAbortController = abortController;
  inFlightExploreTarget = fullName;
  const thisRequestId = ++currentRequestId;

  // 2. Render accessible loading state and announce politely
  renderLoadingSkeleton(appContainer, `Analyzing ${fullName} via public GitHub API...`);
  announceStatus(`Analyzing public GitHub repository ${fullName}.`);

  let result;
  try {
    // 3. Fetch data via orchestrator
    result = await analyzeRepository(
      owner,
      repo,
      (progress) => {
        if (thisRequestId === currentRequestId) {
          const statusEl = appContainer.querySelector('.loading-status-text');
          if (statusEl) {
            statusEl.textContent = progress.message;
          }
        }
      },
      { signal: abortController.signal, forceRefresh }
    );
  } finally {
    if (thisRequestId === currentRequestId) {
      inFlightExploreTarget = '';
      if (activeAbortController === abortController) {
        activeAbortController = null;
      }
    }
  }

  // Sync header rate quota telemetry
  updateHeaderTelemetry();

  // Check if user started another request while this was in-flight
  if (thisRequestId !== currentRequestId) {
    return;
  }

  // 4. Render results, preserved stale cache on transient/rate-limit failure, or error
  if (!result.ok) {
    if (result.cachedAnalysis && ['rate-limit', 'network', 'server'].includes(result.error.kind)) {
      activeView = { kind: 'repo', target: fullName };
      renderResults(appContainer, {
        data: result.cachedAnalysis,
        staleError: result.error,
        onChangeRepo: () => showLanding(),
        onCompare: (current, vsTarget) => handleCompare(current, vsTarget),
        onRetryRefresh: () => handleExplore(fullName, { pushHistory: false, forceRefresh: true }),
        signal: abortController.signal,
      });
      return;
    }

    activeView = { kind: 'error', target: fullName };
    updateSeoMeta({
      title: `${fullName} - Unavailable | Repology`,
      description: `Could not analyze ${fullName} right now on Repology.`,
      canonicalUrl: `https://repology.vercel.app/?target=${fullName}`,
    });
    announceStatus(`Error loading ${fullName}: ${result.error?.message || 'GitHub request failed'}`);
    renderErrorState(appContainer, {
      error: result.error,
      onRetry: () => handleExplore(fullName, { pushHistory: false, forceRefresh: true }),
      onReset: () => showLanding(),
      onLoadDemo: () => handleLoadDemo(),
      cachedAnalyses: listCachedAnalyses(),
      onOpenCachedAnalysis: (o, r) => openCachedAnalysisView(o, r),
    });
    return;
  }

  // Update SEO metadata with analyzed repository facts
  const repoDesc =
    result.data.explainer?.overviewExplanation ||
    result.data.metadata?.description ||
    `Explore ${fullName} repository structure, setup commands, and documentation on Repology.`;

  updateSeoMeta({
    title: `${fullName} - Repository Analysis | Repology`,
    description: repoDesc.length > 200 ? repoDesc.slice(0, 197) + '...' : repoDesc,
    canonicalUrl: `https://repology.vercel.app/?target=${fullName}`,
    ogTitle: `${fullName} - Repository Analysis | Repology`,
    ogDescription: repoDesc.length > 200 ? repoDesc.slice(0, 197) + '...' : repoDesc,
  });
  announceStatus(`Loaded analysis for ${fullName}.`);

  saveRecentRepo(fullName);
  activeView = { kind: 'repo', target: fullName };

  renderResults(appContainer, {
    data: result.data,
    onChangeRepo: () => showLanding(),
    onCompare: (current, vsTarget) => handleCompare(current, vsTarget),
    onRetryRefresh: () => handleExplore(fullName, { pushHistory: false, forceRefresh: true }),
    signal: abortController.signal,
  });
}

/**
 * Setup PAT Token Dialog Interactions
 */
function setupTokenDialog(signal) {
  const dialog = document.getElementById('token-dialog');
  const triggerBtn = document.getElementById('header-rate-telemetry');
  const closeBtn = document.getElementById('btn-close-dialog');
  const saveBtn = document.getElementById('btn-save-token');
  const clearBtn = document.getElementById('btn-clear-token');
  const tokenInput = document.getElementById('input-pat-token');

  if (!dialog || !triggerBtn) return;

  const modalBody = dialog.querySelector('.modal-body');

  let tokenStatusEl = dialog.querySelector('#token-dialog-status');
  if (!tokenStatusEl && modalBody) {
    tokenStatusEl = document.createElement('div');
    tokenStatusEl.id = 'token-dialog-status';
    tokenStatusEl.className = 'badge-tag';
    tokenStatusEl.setAttribute('aria-live', 'polite');
    const anchor = modalBody.querySelector('.token-input-wrapper') || tokenInput;
    if (anchor && anchor.parentElement === modalBody) {
      modalBody.insertBefore(tokenStatusEl, anchor);
    } else {
      modalBody.appendChild(tokenStatusEl);
    }
  }

  let tokenQuotaEl = dialog.querySelector('#token-dialog-quota');
  if (!tokenQuotaEl && modalBody) {
    tokenQuotaEl = document.createElement('div');
    tokenQuotaEl.id = 'token-dialog-quota';
    tokenQuotaEl.className = 'token-quota-box';
    tokenQuotaEl.setAttribute('aria-live', 'polite');
    const anchor = modalBody.querySelector('.token-input-wrapper') || tokenInput;
    if (anchor && anchor.parentElement === modalBody) {
      modalBody.insertBefore(tokenQuotaEl, anchor);
    } else {
      modalBody.appendChild(tokenQuotaEl);
    }
  }

  let tokenErrorEl = dialog.querySelector('#token-dialog-error');
  if (!tokenErrorEl) {
    tokenErrorEl = document.createElement('div');
    tokenErrorEl.id = 'token-dialog-error';
    tokenErrorEl.className = 'radar-error';
    tokenErrorEl.setAttribute('role', 'alert');
    tokenErrorEl.setAttribute('aria-live', 'assertive');
    tokenErrorEl.hidden = true;
    modalBody?.appendChild(tokenErrorEl);
  }

  const setTokenError = (message = '') => {
    if (!tokenErrorEl) return;
    tokenErrorEl.textContent = message;
    tokenErrorEl.hidden = !message;
  };

  let isValidating = false;
  let isClearing = false;
  let validationAbort = null;
  let dialogOpSeq = 0;
  let tokenOpenerEl = null;

  const setControlsDisabled = (disabled) => {
    if (saveBtn) saveBtn.disabled = disabled;
    if (clearBtn) clearBtn.disabled = disabled;
    if (tokenInput) tokenInput.readOnly = disabled;
  };

  const syncDialogStatus = () => {
    const { hasToken, tokenError, storageError } = getAuthState();
    if (tokenStatusEl) {
      if (storageError) {
        tokenStatusEl.className = 'badge-tag badge-tag-warning';
        tokenStatusEl.textContent = 'Browser session storage is blocked or unavailable.';
      } else if (hasToken && tokenError) {
        tokenStatusEl.className = 'badge-tag badge-tag-critical';
        tokenStatusEl.textContent = 'Token rejected by GitHub (401). Enter a new token or click Clear Token.';
      } else if (hasToken) {
        tokenStatusEl.className = 'badge-tag badge-tag-nominal';
        tokenStatusEl.textContent = 'Token saved for this browser tab (hidden). Enter a new token to replace it.';
      } else {
        tokenStatusEl.className = 'badge-tag';
        tokenStatusEl.textContent = 'No token set. Using GitHub shared limit (60 requests/hr per IP).';
      }
    }
    if (tokenInput) {
      tokenInput.placeholder = hasToken
        ? 'Active token saved for this tab (enter a new token to replace)'
        : 'ghp_xxxxxxxxxxxxxxxxxxxx or github_pat_xxxx';
    }
    syncTokenDialogQuota();
  };

  const cancelPendingValidation = () => {
    dialogOpSeq += 1;
    if (validationAbort) {
      validationAbort.abort();
      validationAbort = null;
    }
    isValidating = false;
    if (!isClearing) {
      setControlsDisabled(false);
    }
  };

  signal?.addEventListener('abort', cancelPendingValidation, { once: true });

  triggerBtn.addEventListener(
    'click',
    () => {
      tokenOpenerEl = document.activeElement;
      // Never prefill raw stored PAT into the DOM input
      if (tokenInput) {
        tokenInput.value = '';
      }
      setTokenError('');
      syncDialogStatus();
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
      tokenInput?.focus();
    },
    { signal }
  );

  const closeDialog = () => {
    cancelPendingValidation();
    if (tokenInput) {
      tokenInput.value = '';
    }
    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
    if (tokenOpenerEl && typeof tokenOpenerEl.focus === 'function' && tokenOpenerEl.isConnected && !dialog.contains(tokenOpenerEl)) {
      tokenOpenerEl.focus();
    }
    tokenOpenerEl = null;
  };

  dialog.addEventListener(
    'close',
    () => {
      cancelPendingValidation();
      if (tokenInput) {
        tokenInput.value = '';
      }
    },
    { signal }
  );

  closeBtn?.addEventListener('click', closeDialog, { signal });

  // Light-dismiss backdrop click fallback for browsers without native closedby
  dialog.addEventListener(
    'click',
    (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const isInside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!isInside) {
        closeDialog();
      }
    },
    { signal }
  );

  const saveToken = async () => {
    if (!tokenInput || isValidating || isClearing) return;

    const rawVal = tokenInput.value;
    const formatCheck = validateEphemeralToken(rawVal);
    if (!formatCheck.ok) {
      setTokenError(`[ERR] ${formatCheck.message}`);
      announceStatus(`Token validation failed: ${formatCheck.message}`);
      syncDialogStatus();
      return;
    }

    const myOpSeq = ++dialogOpSeq;
    const abortCtrl = new AbortController();
    validationAbort = abortCtrl;
    isValidating = true;
    setControlsDisabled(true);
    const prevSaveText = saveBtn?.textContent || 'Save Token';
    if (saveBtn) {
      saveBtn.textContent = 'Verifying...';
      saveBtn.setAttribute('aria-busy', 'true');
    }
    setTokenError('');

    try {
      const result = await activateValidatedToken(rawVal, {
        signal: abortCtrl.signal,
        onBeforeActivate: () => {
          cancelActiveRequests();
          currentRequestId++;
        },
      });

      if (myOpSeq !== dialogOpSeq) return;

      if (!result.ok) {
        if (result.reason === 'aborted') return;
        const errMsg =
          result.reason === 'storage-unavailable' ? `[ERR_STORAGE] ${result.message}` : result.message;
        setTokenError(errMsg);
        announceStatus(`Token save failed: ${result.message}`);
        syncDialogStatus();
        updateHeaderTelemetry();
        return;
      }

      tokenInput.value = '';
      setTokenError('');
      syncDialogStatus();
      updateHeaderTelemetry();
      announceStatus('Session GitHub token verified and saved in sessionStorage for this browser tab.');
      closeDialog();
    } finally {
      if (saveBtn) {
        saveBtn.textContent = prevSaveText;
        saveBtn.removeAttribute('aria-busy');
      }
      if (validationAbort === abortCtrl) {
        validationAbort = null;
      }
      if (myOpSeq === dialogOpSeq) {
        isValidating = false;
        if (!isClearing) {
          setControlsDisabled(false);
        }
      }
    }
  };

  tokenInput?.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveToken();
      }
    },
    { signal }
  );

  saveBtn?.addEventListener('click', saveToken, { signal });

  clearBtn?.addEventListener(
    'click',
    async () => {
      if (isClearing || isValidating) return;

      isClearing = true;
      setControlsDisabled(true);
      cancelActiveRequests();
      currentRequestId++;

      try {
        const cleared = clearEphemeralToken();
        if (!cleared.ok) {
          setTokenError(`[ERR_STORAGE] ${cleared.message}`);
          announceStatus(`Could not clear token: ${cleared.message}`);
          syncDialogStatus();
          updateHeaderTelemetry();
          return;
        }

        if (tokenInput) tokenInput.value = '';
        setTokenError('');
        syncDialogStatus();
        updateHeaderTelemetry();
        announceStatus('Session GitHub token cleared.');
        closeDialog();
        const clearedGen = cleared.generation;
        await probeInitialRateLimit();
        if (signal?.aborted || getAuthState().generation !== clearedGen) {
          return;
        }
        updateHeaderTelemetry();
      } finally {
        isClearing = false;
        if (!isValidating) {
          setControlsDisabled(false);
        }
      }
    },
    { signal }
  );

  return {
    close: closeDialog,
  };
}

/**
 * Transition into the isolated Hub router shell without issuing Core quota probes.
 * @param {string} [targetUrl='/hub']
 * @param {{ pushHistory?: boolean, restoreFocus?: boolean }} [options]
 */
export function navigateToHub(
  targetUrl = '/hub',
  { pushHistory = true, restoreFocus = Boolean(pushHistory) } = {}
) {
  const resolved = new URL(targetUrl, window.location.origin);
  const route = parseHubRoute(resolved.pathname);
  if (!route) {
    showLanding('', { pushHistory });
    return;
  }

  cancelActiveRequests();
  pauseRateLimitRecovery();
  currentRequestId++;
  activeComparePair = null;
  activeView = { kind: 'hub', target: route.subroute };

  const nextPathWithSearch = `${route.pathname}${resolved.search}`;
  const currentPathWithSearch = `${window.location.pathname}${window.location.search}`;
  if (pushHistory && (nextPathWithSearch !== currentPathWithSearch || window.location.hash)) {
    window.history.pushState({ hubSubroute: route.subroute }, '', nextPathWithSearch);
  }

  syncHeaderModeState('hub', route.subroute);
  updateSeoMeta(route.seo);

  const appContainer = getAppContainer();
  if (!appContainer) return;

  mountHubRoute(appContainer, route, {
    search: resolved.search,
    historyState: window.history.state,
    restoreFocus,
    getCachedRepoAnalysis: getCachedAnalysis,
    listCachedRepoAnalyses: listCachedAnalyses,
    onNavigateHub: (nextPath) => navigateToHub(nextPath, { pushHistory: true }),
    onNavigateCore: () => showLanding('', { pushHistory: true }),
    onInspectRepo: (repoFullName) => handleExplore(repoFullName),
    onSyncHubUrl: (nextUrl, { replace = false, state = null } = {}) => {
      const target = new URL(nextUrl, window.location.origin);
      const nextPath = `${target.pathname}${target.search}`;
      const currPath = `${window.location.pathname}${window.location.search}`;
      const nextState = { hubSubroute: route.subroute, ...(state || {}) };
      try {
        if (replace) {
          window.history.replaceState(nextState, '', nextPath);
        } else if (nextPath !== currPath || window.location.hash) {
          window.history.pushState(nextState, '', nextPath);
        }
      } catch {
        // Ignore browser history throttling errors
      }
    },
  });
}

/**
 * Tears down global listeners, timers, and mounted Hub views cleanly.
 */
export function teardownApp() {
  if (typeof globalThis.__repologyMainCleanup === 'function') {
    globalThis.__repologyMainCleanup();
  } else {
    cancelScheduledRateLimitRecovery({ invalidateInFlight: true });
    cancelActiveRequests();
    unmountHub();
    resetMainState();
  }
}

/**
 * Explicitly boots (or re-boots after teardown) the application into the current DOM.
 */
export function bootApp() {
  init();
}

/**
 * Initialize app on page load
 */
function init() {
  const appContainer = getAppContainer();
  if (!appContainer) return;

  teardownApp();
  const listenerAbort = new AbortController();
  const listenerSignal = listenerAbort.signal;

  // Setup Ephemeral Token Dialog
  const tokenDialogController = setupTokenDialog(listenerSignal);

  // Setup Hardware Command Palette
  const palette = setupCommandPalette({
    onSelectTab: (tabId) => {
      document.getElementById(tabId)?.click();
    },
    onAction: (actionId) => {
      if (actionId === 'action-gen-env') {
        const envTab = document.getElementById('tab-env');
        if (envTab) {
          envTab.click();
          document.getElementById('btn-generate-env')?.click();
        }
      } else if (actionId === 'action-compare') {
        const current = lastSearchedRepo || 'vitejs/vite';
        const opponent = prompt(`Enter alternative repository to compare against ${current}:`, 'webpack/webpack');
        if (opponent && opponent.trim()) {
          handleCompare(current, opponent.trim());
        }
      } else if (actionId === 'action-copy-md') {
        const copyBtn = document.getElementById('btn-copy-compare-md') || document.getElementById('btn-copy-md-report');
        copyBtn?.click();
      } else if (actionId === 'action-export-dossier') {
        document.getElementById('btn-export-dossier')?.click();
      } else if (actionId === 'action-badge') {
        document.getElementById('btn-readme-badge')?.click();
      } else if (actionId === 'action-demo') {
        handleLoadDemo();
      }
    },
    onExplore: (repo) => {
      handleExplore(repo);
    },
    onNavigate: (path) => {
      if (path === '/') showLanding();
      else navigateToHub(path);
    },
    getCurrentRepo: () => lastSearchedRepo,
  });

  // Mobile navigation drawer wiring
  const mobileNavToggle = document.getElementById('mobile-nav-toggle');
  const mobileNavDrawer = document.getElementById('mobile-nav-drawer');
  const setMobileMenuOpen = (open) => {
    if (!mobileNavToggle || !mobileNavDrawer) return;
    mobileNavDrawer.hidden = !open;
    mobileNavToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    mobileNavToggle.textContent = open ? 'Close' : 'Menu';
  };
  mobileNavToggle?.addEventListener(
    'click',
    () => {
      setMobileMenuOpen(Boolean(mobileNavDrawer?.hidden));
    },
    { signal: listenerSignal }
  );
  mobileNavDrawer?.addEventListener(
    'click',
    (e) => {
      const actionBtn = e.target?.closest?.('[data-mobile-action="palette"]');
      if (actionBtn) {
        setMobileMenuOpen(false);
        palette.open();
        return;
      }
      const navLink = e.target?.closest?.('a[data-mobile-nav]');
      if (!navLink || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      const href = navLink.getAttribute('href') || '/';
      e.preventDefault();
      setMobileMenuOpen(false);
      if (href === '/') showLanding();
      else navigateToHub(href);
    },
    { signal: listenerSignal }
  );
  document.addEventListener(
    'click',
    (e) => {
      if (!mobileNavDrawer || mobileNavDrawer.hidden) return;
      if (e.target?.closest?.('.app-header')) return;
      setMobileMenuOpen(false);
    },
    { signal: listenerSignal }
  );
  window.addEventListener(
    'resize',
    () => {
      if (window.innerWidth > 900 && mobileNavDrawer && !mobileNavDrawer.hidden) {
        setMobileMenuOpen(false);
      }
    },
    { signal: listenerSignal }
  );

  // Brand header logo and top-level primary navigation links
  const bindTopNav = (id, targetPath) => {
    document.getElementById(id)?.addEventListener(
      'click',
      (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        setMobileMenuOpen(false);
        if (targetPath === '/') showLanding();
        else navigateToHub(targetPath);
      },
      { signal: listenerSignal }
    );
  };
  bindTopNav('brand-home-link', '/');
  bindTopNav('nav-analyzer', '/');
  bindTopNav('nav-repos', '/hub/repos');
  bindTopNav('nav-issues', '/hub/issues');
  bindTopNav('nav-programs', '/hub/programs');
  bindTopNav('nav-hub', '/hub');

  // SPA delegation for Hub discovery links surfaced inside Core Analyzer cards
  document.getElementById('app')?.addEventListener(
    'click',
    (e) => {
      if (isHubRouteActive() || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      const hubLink = e.target?.closest?.('a[data-core-hub-link="true"]');
      if (!hubLink) return;
      const href = hubLink.getAttribute('href');
      if (!href || !isHubPath(new URL(href, window.location.origin).pathname)) return;
      e.preventDefault();
      navigateToHub(href);
    },
    { signal: listenerSignal }
  );

  const handleEscapeAction = ({ allowSelectBypass = true, isKeyboard = false } = {}) => {
    if (isHubRouteActive()) {
      if (!allowSelectBypass && document.activeElement?.tagName === 'SELECT') {
        return;
      }
      const currentHub = parseHubRoute(window.location.pathname);
      if (currentHub && currentHub.subroute !== 'discover') {
        navigateToHub('/hub');
      }
      return;
    }

    // Never allow accidental keyboard Escape to destroy loaded repository / comparison state.
    if (isKeyboard) {
      const openDisclosure = document.activeElement?.closest?.('details[open]:not(.file-tree-drawer)');
      if (openDisclosure) {
        openDisclosure.open = false;
        return;
      }
      if (activeView.kind === 'repo' || activeView.kind === 'compare' || activeView.kind === 'demo' || activeView.kind === 'error') {
        announceStatus('Analysis preserved. Use Change Repo or Search to inspect another repository.');
      }
      return;
    }

    const exitCompareBtn = document.getElementById('btn-exit-compare');
    if (exitCompareBtn) {
      exitCompareBtn.click();
    } else {
      showLanding();
    }
  };

  // Header quick navigation buttons
  document.getElementById('header-btn-search')?.addEventListener(
    'click',
    () => {
      const input = isHubRouteActive()
        ? document.getElementById('hub-search-input')
        : document.getElementById('repo-url-input');
      if (input) {
        input.focus();
        if (typeof input.select === 'function') input.select();
      } else {
        palette.open();
      }
    },
    { signal: listenerSignal }
  );

  document.getElementById('header-btn-palette')?.addEventListener(
    'click',
    () => {
      palette.open();
    },
    { signal: listenerSignal }
  );

  document.getElementById('header-btn-esc')?.addEventListener(
    'click',
    () => {
      const dialog = document.getElementById('token-dialog');
      const paletteDialog = document.getElementById('command-palette-dialog');
      if (paletteDialog?.open) {
        palette.close();
        return;
      }
      if (dialog?.open || dialog?.hasAttribute?.('open')) {
        if (tokenDialogController) tokenDialogController.close();
        else if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
        return;
      }
      handleEscapeAction({ allowSelectBypass: true });
    },
    { signal: listenerSignal }
  );

  // Global Keyboard shortcuts:
  // - '/' or 'Cmd+K' to focus search / open palette
  // - 'ESC' to return home / close dialog / step up from Hub subroute
  // - '1'-'9' to switch tabs in Core Analyzer results
  const onKeyDown = (e) => {
    const dialog = document.getElementById('token-dialog');
    const paletteDialog = document.getElementById('command-palette-dialog');
    const isModalOpen = Boolean(dialog?.open || dialog?.hasAttribute?.('open'));
    const isPaletteOpen = Boolean(paletteDialog?.open);
    const activeTag = document.activeElement?.tagName;
    const isInputFocused =
      activeTag === 'INPUT' ||
      activeTag === 'TEXTAREA' ||
      activeTag === 'SELECT' ||
      Boolean(document.activeElement?.isContentEditable);

    if (e.key === 'Escape') {
      if (isPaletteOpen) {
        palette.close();
      } else if (isModalOpen) {
        if (tokenDialogController) tokenDialogController.close();
        else if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
      } else if (mobileNavDrawer && !mobileNavDrawer.hidden) {
        setMobileMenuOpen(false);
        mobileNavToggle?.focus();
      } else {
        handleEscapeAction({ allowSelectBypass: false, isKeyboard: true });
      }
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      palette.open();
    } else if (
      e.key === '/' &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !isModalOpen &&
      !isPaletteOpen &&
      !isInputFocused
    ) {
      e.preventDefault();
      const input = isHubRouteActive()
        ? document.getElementById('hub-search-input')
        : document.getElementById('repo-url-input');
      if (input) {
        input.focus();
        if (typeof input.select === 'function') input.select();
      } else {
        palette.open();
      }
    } else if (
      ['1', '2', '3', '4', '5', '6', '7', '8', '9'].includes(e.key) &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !isModalOpen &&
      !isPaletteOpen &&
      !isInputFocused &&
      !isHubRouteActive()
    ) {
      const tabMap = {
        '1': 'tab-overview',
        '2': 'tab-architecture',
        '3': 'tab-setup',
        '4': 'tab-deps',
        '5': 'tab-env',
        '6': 'tab-files',
        '7': 'tab-contribute',
        '8': 'tab-readme',
        '9': 'tab-mindmap',
      };
      const tabBtn = document.getElementById(tabMap[e.key]);
      if (tabBtn) {
        tabBtn.click();
        tabBtn.focus();
      }
    }
  };
  window.addEventListener('keydown', onKeyDown, { signal: listenerSignal });

  // Handle browser back/forward navigation without corrupting history
  const onPopState = () => {
    const hubRoute = parseHubRoute(window.location.pathname);
    if (hubRoute) {
      navigateToHub(`${hubRoute.pathname}${window.location.search}`, { pushHistory: false });
      return;
    }

    const { target, vs, demo } = getRouteFromUrl();
    if (demo) {
      handleLoadDemo({ pushHistory: false });
      return;
    }
    if (!target) {
      showLanding('', { pushHistory: false });
      return;
    }

    if (vs) {
      handleCompare(target, vs, { pushHistory: false });
      return;
    }

    const parsedPopTarget = parseRepoUrl(target);
    const normalizedPopTarget = parsedPopTarget.ok ? parsedPopTarget.data.fullName : target;
    if (
      activeView.kind !== 'repo' ||
      normalizedPopTarget.toLowerCase() !== String(activeView.target || '').toLowerCase() ||
      activeComparePair !== null ||
      !document.getElementById('tab-overview')
    ) {
      handleExplore(target, { pushHistory: false });
    } else {
      // Same repository currently mounted: switch to the requested tab without reloading
      const tabHash = (window.location.hash || '').replace(/^#\/?/, '').replace(/^tab-/, '') || 'overview';
      const tabBtn = document.getElementById(`tab-${tabHash}`);
      if (tabBtn && !tabBtn.classList.contains('active')) {
        tabBtn.click();
      }
    }
  };
  window.addEventListener('popstate', onPopState, { signal: listenerSignal });

  // Second-by-second live countdown telemetry ticker (UI text only; no polling fetches)
  const telemetryInterval = setInterval(updateHeaderTelemetry, 1000);

  const onResumeRecoveryCheck = () => {
    if (document.visibilityState === 'hidden' || isHubRouteActive()) return;
    recheckRateLimitRecovery({ resume: true });
  };
  window.addEventListener('focus', onResumeRecoveryCheck, { signal: listenerSignal });
  document.addEventListener('visibilitychange', onResumeRecoveryCheck, { signal: listenerSignal });
  window.addEventListener('online', updateHeaderTelemetry, { signal: listenerSignal });
  window.addEventListener('offline', updateHeaderTelemetry, { signal: listenerSignal });

  const unsubscribeRateLimit = subscribeRateLimitChange((event) => {
    if (isHubRouteActive()) return;
    updateHeaderTelemetry();
    const hasRecoveredQuota =
      !sessionRateLimit.isLimited &&
      !getAuthState().tokenError &&
      (event?.recovered ||
        (event?.updated && (sessionRateLimit.remaining === null || sessionRateLimit.remaining > 0)));
    if (hasRecoveredQuota) {
      document.querySelectorAll('#app [data-rate-limit-error="true"]').forEach((el) => {
        el.__onRateLimitRecovered?.(event);
      });
    }
  });

  const cleanup = () => {
    listenerAbort.abort();
    unsubscribeRateLimit();
    cancelScheduledRateLimitRecovery({ invalidateInFlight: true });
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('popstate', onPopState);
    window.removeEventListener('focus', onResumeRecoveryCheck);
    document.removeEventListener('visibilitychange', onResumeRecoveryCheck);
    clearInterval(telemetryInterval);
    cancelActiveRequests();
    unmountHub();
    resetMainState();
    if (globalThis.__repologyMainCleanup === cleanup) {
      globalThis.__repologyMainCleanup = null;
    }
  };
  globalThis.__repologyMainCleanup = cleanup;

  // Dispatch Hub routes cleanly before any Core rate-limit probe
  const initialHubRoute = parseHubRoute(window.location.pathname);
  if (initialHubRoute) {
    navigateToHub(`${initialHubRoute.pathname}${window.location.search}`, { pushHistory: false });
    return;
  }

  // Proactively probe GitHub rate limit quota on Core Analyzer boot only
  ensureCoreRateLimitProbed();

  // Check for initial demo, repository, or dual comparison in URL (preserving deep-link tab hash)
  const { target: targetRepo, vs: vsRepo, demo: isDemoRoute } = getRouteFromUrl();

  if (isDemoRoute) {
    handleLoadDemo({ pushHistory: false });
  } else if (targetRepo && vsRepo) {
    handleCompare(targetRepo, vsRepo, { pushHistory: false });
  } else if (targetRepo) {
    handleExplore(targetRepo, { pushHistory: false });
  } else {
    showLanding('', { pushHistory: false });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
