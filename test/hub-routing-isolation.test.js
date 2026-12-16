import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';
import {
  clearApiCache,
  clearEphemeralToken,
  cancelScheduledRateLimitRecovery,
} from '../src/services/github-api.js';
import { clearAnalysisSnapshots } from '../src/services/repository-service.js';
import { defaultHubClient } from '../src/hub/hub-api.js';
import * as mainMod from '../src/main.js';
import { withAnalyzeApiBridge } from './helpers/mock-analyze-api.js';

function buildHeadMarkup() {
  return `
    <title>DEFAULT</title>
    <meta name="description" content="Default description" />
    <meta property="og:title" content="Default OG Title" />
    <meta property="og:description" content="Default OG Desc" />
    <meta property="og:url" content="https://repology.vercel.app/" />
    <meta name="twitter:title" content="Default Twitter Title" />
    <meta name="twitter:description" content="Default Twitter Desc" />
    <link rel="canonical" href="https://repology.vercel.app/" />
  `;
}

function buildHeaderAndAppMarkup({ includeModeNav = true } = {}) {
  const modeNav = includeModeNav
    ? `
      <nav class="header-mode-nav" aria-label="Primary sections">
        <a href="/" class="header-nav-link active" id="nav-analyzer" aria-current="page">Analyzer</a>
        <a href="/hub/repos" class="header-nav-link" id="nav-repos">Repositories</a>
        <a href="/hub/issues" class="header-nav-link" id="nav-issues">Issues</a>
        <a href="/hub/programs" class="header-nav-link" id="nav-programs">Programs</a>
        <a href="/hub" class="header-nav-link" id="nav-hub">Hub</a>
      </nav>
    `
    : '';

  return `
    <header class="app-header">
      <div class="header-left">
        <a id="brand-home-link" href="/">REPOLOGY</a>
        ${modeNav}
      </div>
      <div class="header-right">
        <button type="button" id="header-rate-telemetry">
          <span id="telemetry-rate-remaining">READY</span>
          <span id="telemetry-rate-reset">60/HR</span>
          <span id="telemetry-token-status">[NO_TOKEN]</span>
        </button>
        <button type="button" id="header-btn-search">/ SEARCH</button>
        <button type="button" id="header-btn-palette">PALETTE</button>
        <button type="button" id="header-btn-esc">ESC</button>
      </div>
    </header>
    <main id="app" class="main-content" role="main" aria-live="polite"></main>
    <dialog id="token-dialog">
      <div class="modal-body">
        <input id="input-pat-token" type="password" />
      </div>
      <button type="button" id="btn-close-dialog">CLOSE</button>
      <button type="button" id="btn-save-token">SAVE</button>
      <button type="button" id="btn-clear-token">CLEAR</button>
    </dialog>
  `;
}

function createCoreApiFetchMock() {
  const githubMock = (url) => {
    const u = String(url);
    if (u.endsWith('/rate_limit')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({ resources: { core: { remaining: 58, limit: 60, reset: 1999999999 } } }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      );
    }
    const repoMatch = u.match(/\/repos\/([^/]+)\/([^/?]+)$/);
    if (repoMatch) {
      const [, owner, repo] = repoMatch;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            name: repo,
            full_name: `${owner}/${repo}`,
            owner: { login: owner },
            private: false,
            default_branch: 'main',
            stargazers_count: 120,
            forks_count: 12,
            open_issues_count: 3,
            pushed_at: new Date().toISOString(),
            description: `Mock repository ${owner}/${repo}`,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      );
    }
    if (u.includes('/contents')) {
      return Promise.resolve(
        new Response(
          JSON.stringify([{ name: 'README.md', path: 'README.md', type: 'file', size: 42 }]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      );
    }
    if (u.includes('/readme')) {
      return Promise.resolve(new Response('# Mock Repo\n\nTest README.', { status: 200 }));
    }
    if (u.includes('/languages')) {
      return Promise.resolve(
        new Response(JSON.stringify({ JavaScript: 100 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    }
    if (u.includes('/git/trees/')) {
      return Promise.resolve(
        new Response(JSON.stringify({ tree: [{ path: 'README.md', type: 'blob' }], truncated: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    }
    return Promise.resolve(new Response('{}', { status: 404 }));
  };
  return vi.spyOn(globalThis, 'fetch').mockImplementation(withAnalyzeApiBridge(githubMock));
}

async function bootAppAt(urlPath, { includeModeNav = true } = {}) {
  // Tear down prior app instance and reset caches before swapping DOM so timers/listeners never leak across boots
  mainMod.teardownApp();
  clearApiCache();
  clearAnalysisSnapshots();
  clearEphemeralToken();
  cancelScheduledRateLimitRecovery({ invalidateInFlight: true });
  defaultHubClient.reset();

  document.head.innerHTML = buildHeadMarkup();
  document.body.innerHTML = buildHeaderAndAppMarkup({ includeModeNav });
  window.history.replaceState({}, '', urlPath);
  mainMod.bootApp();
  return mainMod;
}

describe('Batch 2A: Hub Route Isolation & Shared Header Navigation', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clearApiCache();
    clearAnalysisSnapshots();
    clearEphemeralToken();
    cancelScheduledRateLimitRecovery({ invalidateInFlight: true });
    defaultHubClient.reset();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    mainMod.teardownApp();
    clearApiCache();
    clearAnalysisSnapshots();
    clearEphemeralToken();
    cancelScheduledRateLimitRecovery({ invalidateInFlight: true });
    defaultHubClient.reset();
    document.body.innerHTML = '';
    window.history.replaceState({}, '', '/');
    vi.restoreAllMocks();
  });

  it('boots cleanly on all three Hub routes (/hub, /hub/repos, /hub/issues) with zero /rate_limit and zero /api/hub/* requests', async () => {
    const routes = [
      {
        path: '/hub',
        subroute: 'discover',
        title: 'Open Source Hub - Repology',
        canonical: 'https://repology.vercel.app/hub',
      },
      {
        path: '/hub/repos',
        subroute: 'repos',
        title: 'Repositories - Open Source Hub | Repology',
        canonical: 'https://repology.vercel.app/hub/repos',
      },
      {
        path: '/hub/issues',
        subroute: 'issues',
        title: 'Issues - Open Source Hub | Repology',
        canonical: 'https://repology.vercel.app/hub/issues',
      },
    ];

    for (const route of routes) {
      const fetchSpy = createCoreApiFetchMock();
      await bootAppAt(route.path);

      const shell = document.querySelector('[data-hub-shell="true"]');
      expect(shell).not.toBeNull();
      expect(shell.getAttribute('data-hub-subroute')).toBe(route.subroute);
      expect(document.getElementById('repo-url-input')).toBeNull();

      // Zero Core /rate_limit probe and zero /api/hub/* requests on Hub boot
      const calledUrls = fetchSpy.mock.calls.map(([u]) => String(u));
      expect(calledUrls).toEqual([]);

      // Header state & <main aria-live> management (specific nav link active for each Hub route)
      const expectedNavId =
        route.subroute === 'repos'
          ? 'nav-repos'
          : route.subroute === 'issues'
            ? 'nav-issues'
            : route.subroute === 'programs'
              ? 'nav-programs'
              : 'nav-hub';
      expect(document.getElementById(expectedNavId).classList.contains('active')).toBe(true);
      expect(document.getElementById(expectedNavId).getAttribute('aria-current')).toBe('page');
      expect(document.getElementById('nav-analyzer').classList.contains('active')).toBe(false);
      expect(document.getElementById('nav-analyzer').hasAttribute('aria-current')).toBe(false);
      expect(document.getElementById('header-rate-telemetry').hidden).toBe(true);
      expect(document.getElementById('app').getAttribute('aria-live')).toBe('off');

      // Route-specific SEO metadata
      expect(document.title).toBe(route.title);
      expect(document.querySelector('link[rel="canonical"]').getAttribute('href')).toBe(route.canonical);
      expect(document.querySelector('meta[property="og:url"]').getAttribute('content')).toBe(route.canonical);

      fetchSpy.mockRestore();
    }
  });

  it('preserves all four Core Analyzer boot routes (/, /?target=..., /?vs=..., /?demo=1)', async () => {
    // 1. Root '/'
    {
      const fetchSpy = createCoreApiFetchMock();
      await bootAppAt('/');
      expect(document.getElementById('repo-url-input')).not.toBeNull();
      expect(document.querySelector('[data-hub-shell="true"]')).toBeNull();
      expect(document.getElementById('nav-analyzer').classList.contains('active')).toBe(true);
      expect(document.getElementById('header-rate-telemetry').hidden).toBe(false);
      expect(document.getElementById('app').getAttribute('aria-live')).toBe('polite');
      expect(fetchSpy.mock.calls.some(([u]) => String(u).endsWith('/rate_limit'))).toBe(true);
      fetchSpy.mockRestore();
    }

    // 2. '/?demo=1'
    {
      const fetchSpy = createCoreApiFetchMock();
      await bootAppAt('/?demo=1');
      await vi.waitFor(() => {
        expect(document.getElementById('tab-overview')).not.toBeNull();
      });
      expect(document.querySelector('[data-hub-shell="true"]')).toBeNull();
      expect(document.querySelector('link[rel="canonical"]').getAttribute('href')).toBe(
        'https://repology.vercel.app/?demo=1'
      );
      fetchSpy.mockRestore();
    }

    // 3. '/?target=owner/repo'
    {
      clearApiCache();
      localStorage.clear();
      const fetchSpy = createCoreApiFetchMock();
      await bootAppAt('/?target=acme/alpha');
      await vi.waitFor(() => {
        expect(document.getElementById('tab-overview')).not.toBeNull();
      });
      expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('/api/analyze?owner=acme&repo=alpha'))).toBe(true);
      fetchSpy.mockRestore();
    }

    // 4. '/?target=acme/alpha&vs=acme/beta'
    {
      clearApiCache();
      localStorage.clear();
      const fetchSpy = createCoreApiFetchMock();
      await bootAppAt('/?target=acme/gamma&vs=acme/delta');
      await vi.waitFor(() => {
        expect(document.getElementById('btn-exit-compare')).not.toBeNull();
      });
      expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('/api/analyze?owner=acme&repo=gamma'))).toBe(true);
      expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('/api/analyze?owner=acme&repo=delta'))).toBe(true);
      fetchSpy.mockRestore();
    }
  });

  it('brand-home navigation resets URL pathname from every Hub route back to / and restores Core SEO + telemetry', async () => {
    for (const hubPath of ['/hub', '/hub/repos', '/hub/issues']) {
      const fetchSpy = createCoreApiFetchMock();
      await bootAppAt(hubPath);
      expect(window.location.pathname).toBe(hubPath);

      document.getElementById('brand-home-link').click();

      expect(window.location.pathname).toBe('/');
      expect(window.location.search).toBe('');
      expect(document.getElementById('repo-url-input')).not.toBeNull();
      expect(document.querySelector('[data-hub-shell="true"]')).toBeNull();
      expect(document.getElementById('nav-analyzer').classList.contains('active')).toBe(true);
      expect(document.getElementById('nav-hub').classList.contains('active')).toBe(false);
      expect(document.getElementById('header-rate-telemetry').hidden).toBe(false);
      expect(document.getElementById('app').getAttribute('aria-live')).toBe('polite');
      expect(document.querySelector('link[rel="canonical"]').getAttribute('href')).toBe(
        'https://repology.vercel.app/'
      );
      expect(document.querySelector('meta[property="og:url"]').getAttribute('content')).toBe(
        'https://repology.vercel.app/'
      );
      fetchSpy.mockRestore();
    }
  });

  it('supports header nav transitions and browser back/forward history between Core Analyzer and Hub routes', async () => {
    createCoreApiFetchMock();
    await bootAppAt('/?demo=1');
    await vi.waitFor(() => {
      expect(document.getElementById('tab-overview')).not.toBeNull();
    });

    // Core -> Hub Discover
    document.getElementById('nav-hub').click();
    expect(window.location.pathname).toBe('/hub');
    expect(document.querySelector('[data-hub-subroute="discover"]')).not.toBeNull();

    // Hub Discover -> Hub Repos -> Hub Issues
    document.querySelector('[data-hub-link="/hub/repos"]').click();
    expect(window.location.pathname).toBe('/hub/repos');
    expect(document.querySelector('[data-hub-subroute="repos"]')).not.toBeNull();

    document.querySelector('[data-hub-link="/hub/issues"]').click();
    expect(window.location.pathname).toBe('/hub/issues');
    expect(document.querySelector('[data-hub-subroute="issues"]')).not.toBeNull();

    // Hub Issues -> Analyzer via header nav
    document.getElementById('nav-analyzer').click();
    expect(window.location.pathname).toBe('/');
    expect(document.getElementById('repo-url-input')).not.toBeNull();

    // Simulate popstate Back -> /hub/issues -> Back -> /hub/repos -> Back -> /?demo=1
    window.history.replaceState({}, '', '/hub/issues');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(document.querySelector('[data-hub-subroute="issues"]')).not.toBeNull();
    expect(document.getElementById('app').getAttribute('aria-live')).toBe('off');

    window.history.replaceState({}, '', '/hub/repos');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(document.querySelector('[data-hub-subroute="repos"]')).not.toBeNull();

    window.history.replaceState({}, '', '/?demo=1');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.waitFor(() => {
      expect(document.getElementById('tab-overview')).not.toBeNull();
    });
    expect(document.getElementById('app').getAttribute('aria-live')).toBe('polite');
    expect(document.getElementById('nav-analyzer').classList.contains('active')).toBe(true);
  });

  it('enforces route-aware keyboard shortcuts and suppresses shortcuts when SELECT is focused', async () => {
    createCoreApiFetchMock();

    // Test on Core demo first: 1-8 tabs switch cleanly
    await bootAppAt('/?demo=1');
    await vi.waitFor(() => {
      expect(document.getElementById('tab-overview')).not.toBeNull();
    });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
    expect(document.getElementById('tab-setup').classList.contains('active')).toBe(true);

    // Focused <select> inside Core suppresses '/' and '1' shortcuts
    const testSelect = document.createElement('select');
    const opt = document.createElement('option');
    opt.value = 'js';
    testSelect.appendChild(opt);
    document.body.appendChild(testSelect);
    testSelect.focus();
    expect(document.activeElement).toBe(testSelect);

    const slashEvent = new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true });
    window.dispatchEvent(slashEvent);
    expect(slashEvent.defaultPrevented).toBe(false);
    expect(document.getElementById('command-palette-dialog').open).toBe(false);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    expect(document.getElementById('tab-setup').classList.contains('active')).toBe(true);

    // Move to /hub/repos via UI
    testSelect.remove();
    document.getElementById('nav-hub').click();
    document.querySelector('[data-hub-link="/hub/repos"]').click();
    expect(window.location.pathname).toBe('/hub/repos');

    // Escape from focused <select> inside /hub/repos must NOT eject from /hub/repos
    const hubSelect = document.createElement('select');
    document.getElementById('app').appendChild(hubSelect);
    hubSelect.focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(window.location.pathname).toBe('/hub/repos');

    // Escape outside select on /hub/repos steps up to /hub (not Core /)
    hubSelect.blur();
    document.body.focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(window.location.pathname).toBe('/hub');

    // Escape on /hub stays on /hub (does not kick to Core /)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(window.location.pathname).toBe('/hub');

    // '/' and Cmd+K open Command Palette when no Hub search bar is mounted
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
    expect(document.getElementById('command-palette-dialog').open).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.getElementById('command-palette-dialog').open).toBe(false);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    expect(document.getElementById('command-palette-dialog').open).toBe(true);
  });

  it('Command Palette transitions cleanly out of Hub to Core Analyzer (syncing pathname to /) and preserves token dialog', async () => {
    createCoreApiFetchMock();
    await bootAppAt('/hub/issues');

    // Open Command Palette from Hub and load offline demo snapshot
    document.getElementById('header-btn-palette').click();
    const paletteDialog = document.getElementById('command-palette-dialog');
    expect(paletteDialog.open).toBe(true);

    const searchInput = paletteDialog.querySelector('#palette-search-input');
    searchInput.value = 'Offline Demo';
    searchInput.dispatchEvent(new Event('input'));
    const demoRow = paletteDialog.querySelector('.palette-row');
    expect(demoRow).not.toBeNull();
    demoRow.click();

    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('?demo=1');
    expect(document.querySelector('[data-hub-shell="true"]')).toBeNull();
    expect(document.getElementById('nav-analyzer').classList.contains('active')).toBe(true);
    expect(document.getElementById('header-rate-telemetry').hidden).toBe(false);

    // Verify Token Dialog works on Core and resets pathname cleanly if invoked before Hub preset
    document.getElementById('header-rate-telemetry').click();
    const tokenDialog = document.getElementById('token-dialog');
    expect(tokenDialog.open).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(tokenDialog.open).toBe(false);

    // Go back to /hub/repos and run Preset vitejs/vite from palette
    document.getElementById('nav-hub').click();
    document.querySelector('[data-hub-link="/hub/repos"]').click();
    expect(window.location.pathname).toBe('/hub/repos');

    document.getElementById('header-btn-palette').click();
    const presetSearch = paletteDialog.querySelector('#palette-search-input');
    presetSearch.value = 'vitejs/vite';
    presetSearch.dispatchEvent(new Event('input'));
    const viteRow = paletteDialog.querySelector('.palette-row');
    expect(viteRow).not.toBeNull();
    viteRow.click();

    await vi.waitFor(() => {
      expect(window.location.pathname).toBe('/');
      expect(window.location.search).toBe('?target=vitejs%2Fvite');
      expect(document.getElementById('tab-overview')).not.toBeNull();
    });
  });

  it('prevents duplicate listeners across repeated transitions and provides idempotent Hub cleanup', async () => {
    const { mountHubPlaceholder, unmountHub, parseHubRoute } = await import('../src/hub/hub-router.js');

    const container = document.createElement('div');
    // Prevent JSDOM anchor navigation stderr after delegated listener is unmounted
    container.addEventListener('click', (e) => e.preventDefault());
    let navCount = 0;
    const stopA = mountHubPlaceholder(container, parseHubRoute('/hub'), {
      onNavigateHub: () => {
        navCount++;
      },
      onNavigateCore: () => {},
    });

    // Safe to call mount cleanup multiple times
    stopA();
    stopA();
    unmountHub();
    expect(() => stopA()).not.toThrow();

    container.querySelector('[data-hub-link="/hub/repos"]').click();
    expect(navCount).toBe(0);

    // Re-mounting clean instance works normally without leaked listeners from stopA
    const stopB = mountHubPlaceholder(container, parseHubRoute('/hub/repos'), {
      onNavigateHub: () => {
        navCount++;
      },
      onNavigateCore: () => {},
    });
    container.querySelector('[data-hub-link="/hub/issues"]').click();
    expect(navCount).toBe(1);
    stopB();
    stopB();

    // Repeated transitions on main.js pushState exactly once per route transition (zero duplicate listeners)
    createCoreApiFetchMock();
    await bootAppAt('/');
    const pushSpy = vi.spyOn(window.history, 'pushState');
    document.getElementById('nav-hub').click();
    document.querySelector('[data-hub-link="/hub/repos"]').click();
    document.getElementById('nav-analyzer').click();
    expect(pushSpy).toHaveBeenCalledTimes(3);

    // Optional chaining in main.js still boots cleanly when #nav-analyzer / #nav-hub are absent
    createCoreApiFetchMock();
    await bootAppAt('/', { includeModeNav: false });
    expect(document.getElementById('repo-url-input')).not.toBeNull();
  });

  it('verifies index.html retains required header switcher markup and Core elements', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf-8');
    const dom = new JSDOM(html);
    const doc = dom.window.document;

    expect(doc.getElementById('brand-home-link')).not.toBeNull();
    expect(doc.getElementById('nav-analyzer')?.getAttribute('href')).toBe('/');
    expect(doc.getElementById('nav-hub')?.getAttribute('href')).toBe('/hub');
    expect(doc.getElementById('header-rate-telemetry')).not.toBeNull();
    expect(doc.getElementById('app')?.getAttribute('aria-live')).toBe('polite');
  });

  it('handles unknown /hub/* paths with explicit Hub not-found state without falling through to Core Analyzer', async () => {
    const { parseHubRoute, isHubPath } = await import('../src/hub/hub-router.js');
    expect(isHubPath('/hub/unknown')).toBe(true);
    expect(isHubPath('/hub/nested/invalid')).toBe(true);
    expect(parseHubRoute('/hub/unknown')?.subroute).toBe('not-found');
    // Non-Hub prefix must still resolve to Core Analyzer
    expect(isHubPath('/hubspot')).toBe(false);
    expect(parseHubRoute('/hubspot')).toBeNull();

    // 1. Direct boot on /hub/unknown
    const fetchSpy = createCoreApiFetchMock();
    await bootAppAt('/hub/unknown');
    const notFoundShell = document.querySelector('[data-hub-shell="true"][data-hub-not-found="true"]');
    expect(notFoundShell).not.toBeNull();
    expect(notFoundShell.getAttribute('data-hub-subroute')).toBe('not-found');
    expect(notFoundShell.textContent).toContain('Hub page not found');
    expect(notFoundShell.textContent).toContain('/hub/unknown');
    expect(document.getElementById('repo-url-input')).toBeNull();
    expect(document.getElementById('nav-hub').classList.contains('active')).toBe(true);
    expect(document.getElementById('header-rate-telemetry').hidden).toBe(true);
    expect(document.getElementById('app').getAttribute('aria-live')).toBe('off');
    expect(document.querySelector('link[rel="canonical"]').getAttribute('href')).toBe(
      'https://repology.vercel.app/hub'
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    // Recovery action button returns to /hub
    notFoundShell.querySelector('[data-hub-link="/hub"]').click();
    expect(window.location.pathname).toBe('/hub');
    expect(document.querySelector('[data-hub-subroute="discover"]')).not.toBeNull();
    fetchSpy.mockRestore();

    // 2. Popstate browser navigation onto /hub/nested/invalid and back to /
    createCoreApiFetchMock();
    await bootAppAt('/');
    expect(document.getElementById('repo-url-input')).not.toBeNull();

    window.history.replaceState({}, '', '/hub/nested/invalid');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(document.querySelector('[data-hub-subroute="not-found"]')).not.toBeNull();
    expect(document.getElementById('repo-url-input')).toBeNull();

    window.history.replaceState({}, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(document.getElementById('repo-url-input')).not.toBeNull();
    expect(document.querySelector('[data-hub-shell="true"]')).toBeNull();
  });

  it('verifies direct clicks on #header-btn-search and #header-btn-esc across /, /hub, /hub/repos, and /hub/issues', async () => {
    createCoreApiFetchMock();

    // Core '/': #header-btn-search focuses #repo-url-input and does not close open #token-dialog or open palette
    await bootAppAt('/');
    const searchBtn = document.getElementById('header-btn-search');
    const escBtn = document.getElementById('header-btn-esc');
    const tokenDialog = document.getElementById('token-dialog');
    const paletteDialog = document.getElementById('command-palette-dialog');

    tokenDialog.setAttribute('open', '');
    searchBtn.click();
    expect(document.activeElement).toBe(document.getElementById('repo-url-input'));
    expect(window.location.pathname).toBe('/');
    expect(paletteDialog.open).toBe(false);
    expect(tokenDialog.open).toBe(true);
    tokenDialog.removeAttribute('open');

    // Core '/' landing: #header-btn-esc keeps '/' cleanly without pushState noise
    const landingPushSpy = vi.spyOn(window.history, 'pushState');
    escBtn.click();
    expect(window.location.pathname).toBe('/');
    expect(document.getElementById('repo-url-input')).not.toBeNull();
    expect(landingPushSpy).not.toHaveBeenCalled();
    landingPushSpy.mockRestore();

    // Core '/?demo=1': #header-btn-search opens palette when landing input is absent; #header-btn-esc returns to '/'
    await bootAppAt('/?demo=1');
    await vi.waitFor(() => {
      expect(document.getElementById('tab-overview')).not.toBeNull();
    });
    document.getElementById('header-btn-search').click();
    expect(document.getElementById('command-palette-dialog').open).toBe(true);
    // Clicking #header-btn-esc while palette is open closes palette without unexpectedly tearing down '/?demo=1' route
    document.getElementById('header-btn-esc').click();
    expect(document.getElementById('command-palette-dialog').open).toBe(false);
    expect(window.location.search).toBe('?demo=1');
    // Clicking #header-btn-esc again resets Core demo back to '/'
    document.getElementById('header-btn-esc').click();
    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('');

    // Hub '/hub' (Discover): #header-btn-search opens palette without leaving route
    await bootAppAt('/hub');
    const discoverPalette = document.getElementById('command-palette-dialog');
    document.getElementById('header-btn-search').click();
    expect(discoverPalette.open).toBe(true);
    expect(window.location.pathname).toBe('/hub');

    document.getElementById('header-btn-esc').click();
    expect(discoverPalette.open).toBe(false);
    expect(window.location.pathname).toBe('/hub');

    // Hub '/hub/repos' and '/hub/issues': #header-btn-search focuses #hub-search-input; #header-btn-palette opens palette
    for (const hubRoute of ['/hub/repos', '/hub/issues']) {
      await bootAppAt(hubRoute);
      const currentPalette = document.getElementById('command-palette-dialog');
      const hubSearchInput = document.getElementById('hub-search-input');
      expect(hubSearchInput).not.toBeNull();

      document.getElementById('header-btn-search').click();
      expect(currentPalette.open).toBe(false);
      expect(document.activeElement).toBe(hubSearchInput);
      expect(window.location.pathname).toBe(hubRoute);

      document.getElementById('header-btn-palette').click();
      expect(currentPalette.open).toBe(true);
      expect(window.location.pathname).toBe(hubRoute);

      // #header-btn-esc closes palette cleanly without changing route underneath
      document.getElementById('header-btn-esc').click();
      expect(currentPalette.open).toBe(false);
      expect(window.location.pathname).toBe(hubRoute);
    }

    // Without open dialogs: #header-btn-esc on /hub stays on /hub; on /hub/repos and /hub/issues steps up to /hub
    await bootAppAt('/hub');
    const hubEscPushSpy = vi.spyOn(window.history, 'pushState');
    document.getElementById('header-btn-esc').click();
    expect(window.location.pathname).toBe('/hub');
    expect(hubEscPushSpy).not.toHaveBeenCalled();
    hubEscPushSpy.mockRestore();

    for (const subroute of ['/hub/repos', '/hub/issues']) {
      await bootAppAt(subroute);
      document.getElementById('header-btn-esc').click();
      expect(window.location.pathname).toBe('/hub');
      expect(document.querySelector('[data-hub-subroute="discover"]')).not.toBeNull();
    }
  });

  it('tracks spies across repeated Core <-> Hub transitions and re-boots with zero duplicate listeners or intervals', async () => {
    createCoreApiFetchMock();

    const addWindowSpy = vi.spyOn(window, 'addEventListener');
    const removeWindowSpy = vi.spyOn(window, 'removeEventListener');
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

    const countType = (spy, eventType) => spy.mock.calls.filter(([type]) => type === eventType).length;

    const mod = await bootAppAt('/');
    expect(countType(addWindowSpy, 'keydown')).toBe(1);
    expect(countType(addWindowSpy, 'popstate')).toBe(1);
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);

    // Perform 8 route transitions inside a single booted app lifetime
    document.getElementById('nav-hub').click();
    document.querySelector('[data-hub-link="/hub/repos"]').click();
    const detachedHubShell = document.querySelector('.hub-shell');
    const detachedIssueLink = detachedHubShell.querySelector('[data-hub-link="/hub/issues"]');
    detachedHubShell.addEventListener('click', (e) => e.preventDefault());

    detachedIssueLink.click();
    expect(window.location.pathname).toBe('/hub/issues');
    document.getElementById('nav-analyzer').click();
    expect(window.location.pathname).toBe('/');

    // No additional global listeners or telemetry intervals registered during transitions
    expect(countType(addWindowSpy, 'keydown')).toBe(1);
    expect(countType(addWindowSpy, 'popstate')).toBe(1);
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);

    // Stale detached Hub DOM handler must remain inert after returning to Core Analyzer
    const afterCorePushSpy = vi.spyOn(window.history, 'pushState');
    detachedIssueLink.click();
    expect(window.location.pathname).toBe('/');
    expect(document.getElementById('repo-url-input')).not.toBeNull();
    expect(afterCorePushSpy).not.toHaveBeenCalled();
    afterCorePushSpy.mockRestore();

    // Transition again via popstate / clicks back and forth
    document.getElementById('nav-hub').click();
    window.history.replaceState({}, '', '/hub/unknown');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(document.querySelector('[data-hub-subroute="not-found"]')).not.toBeNull();
    document.getElementById('brand-home-link').click();
    expect(window.location.pathname).toBe('/');
    expect(countType(addWindowSpy, 'keydown')).toBe(1);
    expect(countType(addWindowSpy, 'popstate')).toBe(1);
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);

    // Idempotent teardown cleans up exact listeners & interval
    mod.teardownApp();
    mod.teardownApp();
    expect(countType(removeWindowSpy, 'keydown')).toBe(1);
    expect(countType(removeWindowSpy, 'popstate')).toBe(1);
    expect(clearIntervalSpy).toHaveBeenCalledTimes(1);

    // Re-booting cleans prior listeners and ends at net <= 1 per listener/interval
    await bootAppAt('/hub/repos');
    expect(countType(addWindowSpy, 'keydown') - countType(removeWindowSpy, 'keydown')).toBe(1);
    expect(countType(addWindowSpy, 'popstate') - countType(removeWindowSpy, 'popstate')).toBe(1);
    expect(setIntervalSpy.mock.calls.length - clearIntervalSpy.mock.calls.length).toBe(1);
  });

  it('Batch 2E.1: focuses #hub-shell-title only on user-triggered internal navigation, never on direct boot or popstate', async () => {
    createCoreApiFetchMock();

    // Direct URL boot must NOT steal focus onto #hub-shell-title
    for (const directUrl of ['/hub', '/hub/repos', '/hub/issues']) {
      const outsideBtn = document.createElement('button');
      outsideBtn.type = 'button';
      document.body.appendChild(outsideBtn);
      outsideBtn.focus();

      await bootAppAt(directUrl);
      const heading = document.getElementById('hub-shell-title');
      expect(heading).not.toBeNull();
      expect(heading.tabIndex).toBe(-1);
      expect(document.activeElement).not.toBe(heading);
    }

    // User-triggered navigation Discover -> Repositories -> Issues MUST focus #hub-shell-title
    await bootAppAt('/hub');
    const reposLink = document.querySelector('section[aria-label="Hub directories"] a[data-hub-link="/hub/repos"]');
    expect(reposLink).not.toBeNull();
    reposLink.click();

    expect(window.location.pathname).toBe('/hub/repos');
    const reposHeading = document.getElementById('hub-shell-title');
    expect(reposHeading).not.toBeNull();
    expect(reposHeading.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(reposHeading);

    // Forward Tab order from #hub-shell-title advances directly to the active view's controls (#hub-search-input, etc.)
    const hubFocusableAfterHeading = [...document.querySelector('.hub-shell').querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled])')]
      .filter((el) => Boolean(reposHeading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
    expect(hubFocusableAfterHeading.length).toBeGreaterThan(0);
    expect(hubFocusableAfterHeading.some((el) => el.id === 'hub-search-input')).toBe(true);

    const issuesTab = document.querySelector('.hub-shell nav a[data-hub-link="/hub/issues"]');
    expect(issuesTab).not.toBeNull();
    issuesTab.click();

    expect(window.location.pathname).toBe('/hub/issues');
    const issuesHeading = document.getElementById('hub-shell-title');
    expect(issuesHeading).not.toBeNull();
    expect(document.activeElement).toBe(issuesHeading);

    // Passive browser Back/Forward restoration via popstate must NOT steal focus onto #hub-shell-title
    const backControl = document.createElement('button');
    backControl.type = 'button';
    document.body.appendChild(backControl);
    backControl.focus();

    window.history.replaceState({}, '', '/hub/repos');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(window.location.pathname).toBe('/hub/repos');
    expect(document.activeElement).not.toBe(document.getElementById('hub-shell-title'));

    backControl.focus();
    window.history.replaceState({}, '', '/hub/issues');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(window.location.pathname).toBe('/hub/issues');
    expect(document.activeElement).not.toBe(document.getElementById('hub-shell-title'));
  });
});
