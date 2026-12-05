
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
import { analyzeRepository } from './services/repository-service.js';
import {
  sessionRateLimit,
  formatResetCountdown,
  probeInitialRateLimit,
  setEphemeralToken,
  clearEphemeralToken,
  getEphemeralToken,
} from './services/github-api.js';
import { DEMO_SNAPSHOT } from './services/demo-snapshot.js';
import { renderLanding } from './ui/render-landing.js';
import { renderResults } from './ui/render-results.js';
import { renderCompare } from './ui/render-compare.js';
import { setupCommandPalette } from './ui/render-palette.js';
import { renderLoadingSkeleton, renderErrorState } from './ui/render-states.js';

const getAppContainer = () => document.getElementById('app');

let currentRequestId = 0;
let lastSearchedRepo = '';
let activeComparePair = null;
let activeAbortController = null;
let activeView = { kind: 'landing', target: '' };

function cancelActiveRequests() {
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
}

/**
 * Updates sticky top-bar rate limit telemetry counters & live countdown
 */
function updateHeaderTelemetry() {
  const remainingEl = document.getElementById('telemetry-rate-remaining');
  const resetEl = document.getElementById('telemetry-rate-reset');
  const tokenBadgeEl = document.getElementById('telemetry-token-status');

  if (tokenBadgeEl) {
    const hasToken = Boolean(getEphemeralToken());
    const nextText = !hasToken
      ? '[NO_TOKEN]'
      : sessionRateLimit.tokenError
      ? '[TOKEN_ERR_401]'
      : '[TOKEN_5K]';
    const nextColor = !hasToken ? '' : sessionRateLimit.tokenError ? '#EF4444' : '#10B981';
    if (tokenBadgeEl.textContent !== nextText || tokenBadgeEl.style.color !== nextColor) {
      tokenBadgeEl.textContent = nextText;
      tokenBadgeEl.style.color = nextColor;
    }
  }

  if (remainingEl) {
    const nextText =
      sessionRateLimit.remaining !== null
        ? `${sessionRateLimit.remaining}/${sessionRateLimit.limit || (sessionRateLimit.hasCustomToken ? 5000 : 60)}`
        : 'READY';
    if (remainingEl.textContent !== nextText) {
      remainingEl.textContent = nextText;
      remainingEl.style.color = sessionRateLimit.remaining === 0 ? '#EF4444' : '';
    }
  }

  if (resetEl) {
    const nextText =
      sessionRateLimit.resetEpoch !== null
        ? formatResetCountdown(sessionRateLimit.resetEpoch)
        : sessionRateLimit.hasCustomToken
          ? '5K/HR'
          : '60/HR';
    if (resetEl.textContent !== nextText) {
      resetEl.textContent = nextText;
    }
  }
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
function syncUrlWithComparison(repoA, repoB) {
  const currentUrl = new URL(window.location.href);
  currentUrl.searchParams.set('target', repoA);
  currentUrl.searchParams.set('vs', repoB);
  currentUrl.searchParams.delete('repo');
  currentUrl.searchParams.delete('demo');
  currentUrl.hash = '';
  window.history.pushState({ target: repoA, vs: repoB }, '', currentUrl.toString());
}

function syncUrlWithDemo() {
  const currentUrl = new URL(window.location.href);
  currentUrl.searchParams.delete('target');
  currentUrl.searchParams.delete('repo');
  currentUrl.searchParams.delete('vs');
  currentUrl.searchParams.set('demo', '1');
  currentUrl.hash = '';
  window.history.pushState({ demo: true }, '', currentUrl.toString());
}

function syncUrlWithRepo(repoFullName, { preserveHash = false } = {}) {
  const currentUrl = new URL(window.location.href);
  if (repoFullName) {
    currentUrl.searchParams.set('target', repoFullName);
    currentUrl.searchParams.delete('repo');
    currentUrl.searchParams.delete('vs');
    currentUrl.searchParams.delete('demo');
    if (!preserveHash) currentUrl.hash = '';
    window.history.pushState({ target: repoFullName }, '', currentUrl.toString());
  } else if (currentUrl.search || currentUrl.hash) {
    currentUrl.searchParams.delete('target');
    currentUrl.searchParams.delete('repo');
    currentUrl.searchParams.delete('vs');
    currentUrl.searchParams.delete('demo');
    currentUrl.hash = '';
    window.history.pushState({}, '', currentUrl.pathname);
  }
}

/**
 * Synchronize document title, meta description, and OpenGraph tags dynamically for SEO.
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
  currentRequestId++;
  activeComparePair = null;
  activeView = { kind: 'landing', target: '' };
  if (pushHistory) {
    syncUrlWithRepo('');
  }
  updateSeoMeta({
    title: 'REPOLOGY // REPOSITORY_ORIENTATION_CONTROL_PLANE',
    description:
      'High-density industrial orientation control plane for public GitHub repositories. Instant plain-English functionality explanations, verified manifests, setup signals, file tree architecture, and safe contribution vectors.',
    canonicalUrl: 'https://repology.vercel.app/',
    ogTitle: 'REPOLOGY // REPOSITORY_ORIENTATION_CONTROL_PLANE',
    ogDescription:
      'Every repository has a story. Understand it before you open the code. High-density GitHub orientation radar.',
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
  currentRequestId++;
  activeComparePair = null;
  lastSearchedRepo = `${DEMO_SNAPSHOT.owner}/${DEMO_SNAPSHOT.repo}`;
  activeView = { kind: 'demo', target: lastSearchedRepo };
  if (pushHistory) {
    syncUrlWithDemo();
  }
  updateSeoMeta({
    title: `${lastSearchedRepo.toUpperCase()} // OFFLINE_DEMO // REPOLOGY`,
    description: `Offline demo fixture for ${lastSearchedRepo} on Repology.`,
    canonicalUrl: 'https://repology.vercel.app/?demo=1',
  });

  const appContainer = getAppContainer();
  if (!appContainer) return;

  renderResults(appContainer, {
    data: DEMO_SNAPSHOT,
    onChangeRepo: () => showLanding(),
    onCompare: (current, vsTarget) => handleCompare(current, vsTarget),
  });
}

/**
 * Main exploration dispatcher.
 * @param {string} rawInput
 */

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
  if (pushHistory) {
    syncUrlWithComparison(nameA, nameB);
  }

  updateSeoMeta({
    title: `${nameA.toUpperCase()} VS ${nameB.toUpperCase()} // RADAR_DOGFIGHT`,
    description: `Comparative telemetry benchmark: ${nameA} versus ${nameB} on Repology.`,
    canonicalUrl: `https://repology.vercel.app/?target=${encodeURIComponent(nameA)}&vs=${encodeURIComponent(nameB)}`,
  });

  const appContainer = getAppContainer();
  if (!appContainer) return;

  cancelActiveRequests();
  const abortController = new AbortController();
  activeAbortController = abortController;
  const thisRequestId = ++currentRequestId;
  renderLoadingSkeleton(appContainer, `BENCHMARKING DUAL TARGETS: ${nameA} VS ${nameB}...`);

  const [resA, resB] = await Promise.all([
    analyzeRepository(parsedA.data.owner, parsedA.data.repo, undefined, { signal: abortController.signal }),
    analyzeRepository(parsedB.data.owner, parsedB.data.repo, undefined, { signal: abortController.signal }),
  ]);

  updateHeaderTelemetry();

  if (thisRequestId !== currentRequestId) return;

  if (!resA.ok) {
    renderErrorState(appContainer, {
      error: resA.error,
      onRetry: () => handleCompare(nameA, nameB, { pushHistory: false }),
      onReset: () => showLanding(),
      onLoadDemo: () => handleLoadDemo(),
    });
    return;
  }
  if (!resB.ok) {
    renderErrorState(appContainer, {
      error: resB.error,
      onRetry: () => handleCompare(nameA, nameB, { pushHistory: false }),
      onReset: () => showLanding(),
      onLoadDemo: () => handleLoadDemo(),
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

export async function handleExplore(rawInput, { pushHistory = true } = {}) {
  // 1. Client-side validation before network request (FR-02)
  const parsed = parseRepoUrl(rawInput);
  if (!parsed.ok) {
    showLanding(parsed.error, { pushHistory });
    return;
  }

  const { owner, repo, fullName } = parsed.data;
  lastSearchedRepo = fullName;
  activeComparePair = null;
  if (pushHistory) {
    syncUrlWithRepo(fullName);
  }

  // Update initial page title & meta for loading phase
  updateSeoMeta({
    title: `${fullName.toUpperCase()} // PROBING_TELEMETRY // REPOLOGY`,
    description: `Probing repository ${fullName} for architecture, manifests, and setup signals.`,
    canonicalUrl: `https://repology.vercel.app/?target=${fullName}`,
  });

  const appContainer = getAppContainer();
  if (!appContainer) return;

  // Increment request ID & abort any prior in-flight requests to save API quota (QA-18)
  cancelActiveRequests();
  const abortController = new AbortController();
  activeAbortController = abortController;
  const thisRequestId = ++currentRequestId;

  // 2. Render accessible radar loading state
  renderLoadingSkeleton(appContainer, `PROBING_GITHUB_API [TARGET: ${fullName}]...`);

  // 3. Fetch data via orchestrator
  const result = await analyzeRepository(
    owner,
    repo,
    (progress) => {
      if (thisRequestId === currentRequestId) {
        const statusEl = appContainer.querySelector('.loading-status-text');
        if (statusEl) {
          statusEl.textContent = `> ${progress.message.toUpperCase()}`;
        }
      }
    },
    { signal: abortController.signal }
  );

  // Sync header rate quota telemetry
  updateHeaderTelemetry();

  // Check if user started another request while this was in-flight
  if (thisRequestId !== currentRequestId) {
    return;
  }

  // 4. Render results or error
  if (!result.ok) {
    activeView = { kind: 'error', target: fullName };
    renderErrorState(appContainer, {
      error: result.error,
      onRetry: () => handleExplore(fullName, { pushHistory: false }),
      onReset: () => showLanding(),
      onLoadDemo: () => handleLoadDemo(),
    });
    return;
  }

  // Update SEO metadata dynamically with analyzed repository facts
  const repoDesc =
    result.data.explainer?.overviewExplanation ||
    result.data.metadata?.description ||
    `Explore ${fullName} repository architecture, setup guides, and telemetry on Repology.`;

  updateSeoMeta({
    title: `${fullName.toUpperCase()} // REPOLOGY_TELEMETRY`,
    description: repoDesc.length > 200 ? repoDesc.slice(0, 197) + '...' : repoDesc,
    canonicalUrl: `https://repology.vercel.app/?target=${fullName}`,
    ogTitle: `${fullName} // Repository Orientation Telemetry`,
    ogDescription: repoDesc.length > 200 ? repoDesc.slice(0, 197) + '...' : repoDesc,
  });

  saveRecentRepo(fullName);
  activeView = { kind: 'repo', target: fullName };

  renderResults(appContainer, {
    data: result.data,
    onChangeRepo: () => showLanding(),
    onCompare: (current, vsTarget) => handleCompare(current, vsTarget),
    signal: abortController.signal,
  });
}

/**
 * Setup PAT Token Dialog Interactions
 */
function setupTokenDialog() {
  const dialog = document.getElementById('token-dialog');
  const triggerBtn = document.getElementById('header-rate-telemetry');
  const closeBtn = document.getElementById('btn-close-dialog');
  const saveBtn = document.getElementById('btn-save-token');
  const clearBtn = document.getElementById('btn-clear-token');
  const tokenInput = document.getElementById('input-pat-token');

  if (!dialog || !triggerBtn) return;

  let tokenErrorEl = dialog.querySelector('#token-dialog-error');
  if (!tokenErrorEl) {
    tokenErrorEl = document.createElement('div');
    tokenErrorEl.id = 'token-dialog-error';
    tokenErrorEl.className = 'radar-error';
    tokenErrorEl.setAttribute('aria-live', 'polite');
    dialog.querySelector('.modal-body')?.appendChild(tokenErrorEl);
  }

  triggerBtn.addEventListener('click', () => {
    if (tokenInput) {
      tokenInput.value = getEphemeralToken() || '';
    }
    tokenErrorEl.textContent = '';
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  });

  const closeDialog = () => {
    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  };

  closeBtn?.addEventListener('click', closeDialog);

  // Light-dismiss backdrop click fallback for browsers without native closedby
  dialog.addEventListener('click', (event) => {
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
  });

  const saveToken = async () => {
    if (tokenInput) {
      const rawVal = tokenInput.value.trim();
      setEphemeralToken(rawVal);
      if (rawVal && !getEphemeralToken()) {
        tokenErrorEl.textContent = '[ERR] Token contains invalid whitespace or control characters.';
        return;
      }
      tokenErrorEl.textContent = '';
      const probe = await probeInitialRateLimit();
      updateHeaderTelemetry();
      if (probe.status === 401) {
        tokenErrorEl.textContent = '[ERR_401] GitHub rejected this token. Check or clear it.';
        return;
      }
      if (!probe.ok && rawVal) {
        tokenErrorEl.textContent = `[WARN] Token saved in sessionStorage, but quota verification failed (${probe.status ? `HTTP ${probe.status}` : 'network error'}).`;
        return;
      }
      closeDialog();
    }
  };

  tokenInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveToken();
    }
  });

  saveBtn?.addEventListener('click', saveToken);

  clearBtn?.addEventListener('click', async () => {
    clearEphemeralToken();
    if (tokenInput) tokenInput.value = '';
    tokenErrorEl.textContent = '';
    closeDialog();
    await probeInitialRateLimit();
    updateHeaderTelemetry();
  });
}

/**
 * Initialize app on page load
 */
function init() {
  const appContainer = getAppContainer();
  if (!appContainer) return;

  // Setup Ephemeral Token Dialog
  setupTokenDialog();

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
    getCurrentRepo: () => lastSearchedRepo,
  });

  // Brand header logo click returns to landing
  const brandLink = document.getElementById('brand-home-link');
  if (brandLink) {
    brandLink.addEventListener('click', (e) => {
      e.preventDefault();
      showLanding();
    });
  }

  // Header quick navigation buttons
  document.getElementById('header-btn-search')?.addEventListener('click', () => {
    const input = document.getElementById('repo-url-input');
    if (input) {
      input.focus();
      input.select();
    } else {
      palette.open();
    }
  });

  document.getElementById('header-btn-palette')?.addEventListener('click', () => {
    palette.open();
  });

  document.getElementById('header-btn-esc')?.addEventListener('click', () => {
    const exitCompare = document.getElementById('btn-exit-compare');
    if (exitCompare) {
      exitCompare.click();
    } else {
      showLanding();
    }
  });

  // Global Keyboard shortcuts:
  // - '/' or 'Cmd+K' to focus search
  // - 'ESC' to return home / close dialog
  // - '1'-'5' to switch tabs in results
  window.addEventListener('keydown', (e) => {
    const dialog = document.getElementById('token-dialog');
    const paletteDialog = document.getElementById('command-palette-dialog');
    const isModalOpen = Boolean(dialog?.open);
    const isPaletteOpen = Boolean(paletteDialog?.open);
    const isInputFocused =
      document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA';

    if (e.key === 'Escape') {
      if (isPaletteOpen) {
        palette.close();
      } else if (isModalOpen) {
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
      } else {
        const exitCompareBtn = document.getElementById('btn-exit-compare');
        if (exitCompareBtn) {
          exitCompareBtn.click();
        } else {
          showLanding();
        }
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
      const input = document.getElementById('repo-url-input');
      if (input) {
        input.focus();
        input.select();
      } else {
        palette.open();
      }
    } else if (
      ['1', '2', '3', '4', '5', '6', '7', '8'].includes(e.key) &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !isModalOpen &&
      !isPaletteOpen &&
      !isInputFocused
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
      };
      const tabBtn = document.getElementById(tabMap[e.key]);
      if (tabBtn) {
        tabBtn.click();
      }
    }
  });

  // Handle browser back/forward navigation without corrupting history
  window.addEventListener('popstate', () => {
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

    if (
      activeView.kind !== 'repo' ||
      target !== activeView.target ||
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
  });

  // Second-by-second live countdown telemetry ticker
  setInterval(updateHeaderTelemetry, 1000);

  // Proactively probe GitHub rate limit quota on boot
  probeInitialRateLimit()
    .then(() => updateHeaderTelemetry())
    .catch(() => {});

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
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
