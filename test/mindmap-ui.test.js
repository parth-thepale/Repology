import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderMindMap } from '../src/ui/render-mindmap.js';
import { renderResults } from '../src/ui/render-results.js';
import { setupCommandPalette } from '../src/ui/render-palette.js';
import {
  clearApiCache,
  clearEphemeralToken,
  sessionRateLimit,
  setEphemeralToken,
} from '../src/services/github-api.js';
import { clearAnalysisSnapshots } from '../src/services/repository-service.js';

function makeJsonResponse(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function buildRichRepoData(overrides = {}) {
  return {
    owner: 'acme',
    repo: 'atlas',
    fullName: 'acme/atlas',
    defaultBranch: 'main',
    metadata: {
      name: 'atlas',
      owner: { login: 'acme' },
      default_branch: 'main',
      html_url: 'https://github.com/acme/atlas',
      stargazers_count: 100,
      forks_count: 10,
      open_issues_count: 2,
      pushed_at: '2026-12-10T00:00:00Z',
    },
    contents: [
      { name: 'src', path: 'src', type: 'dir' },
      { name: 'test', path: 'test', type: 'dir' },
      { name: 'docs', path: 'docs', type: 'dir' },
      { name: '.github', path: '.github', type: 'dir' },
      { name: 'README.md', path: 'README.md', type: 'file', size: 1200 },
      { name: 'package.json', path: 'package.json', type: 'file', size: 420 },
      { name: 'package-lock.json', path: 'package-lock.json', type: 'file', size: 9000 },
      { name: 'Dockerfile', path: 'Dockerfile', type: 'file', size: 220 },
    ],
    treeEntries: [
      { path: 'README.md', type: 'blob', size: 1200 },
      { path: 'package.json', type: 'blob', size: 420 },
      { path: 'package-lock.json', type: 'blob', size: 9000 },
      { path: 'Dockerfile', type: 'blob', size: 220 },
      { path: '.github', type: 'tree' },
      { path: '.github/workflows', type: 'tree' },
      { path: '.github/workflows/ci.yml', type: 'blob', size: 510 },
      { path: 'docs', type: 'tree' },
      { path: 'docs/architecture.md', type: 'blob', size: 700 },
      { path: 'src', type: 'tree' },
      { path: 'src/boot.js', type: 'blob', size: 300 },
      { path: 'src/core', type: 'tree' },
      { path: 'src/core/engine.js', type: 'blob', size: 800 },
      { path: 'test', type: 'tree' },
      { path: 'test/engine.test.js', type: 'blob', size: 400 },
    ],
    treeTruncated: false,
    treeError: null,
    contentsError: null,
    readmeText: '# Atlas\nDemo repository.',
    detection: {
      ecosystems: ['Node.js'],
      readmeFile: 'README.md',
      manifests: ['package.json'],
      lockfiles: ['package-lock.json'],
    },
    setupGuides: [],
    depData: { hasManifest: true, manifestFile: 'package.json', totalCount: 1 },
    envData: { hasEnvFile: false, entries: [], totalCount: 0 },
    explainer: {
      architecture: {
        available: true,
        entryPoints: [
          {
            path: 'src/boot.js',
            provenance: 'parsed',
            sourcePath: 'package.json',
            reason: 'Declared main in package.json',
          },
        ],
        fileResponsibilities: [{ path: 'package.json', kind: 'file', provenance: 'parsed' }],
        entryInspection: { path: 'src/boot.js', imports: ['./core/engine'], exports: [], lineCount: 12 },
      },
    },
    isEmptyRepo: false,
    isDemo: false,
    ...overrides,
  };
}

function buildAppShellMarkup() {
  return `
    <header class="app-header">
      <div class="header-left">
        <a id="brand-home-link" href="/">REPOLOGY</a>
        <nav class="header-mode-nav" aria-label="Primary sections">
          <a href="/" class="header-nav-link active" id="nav-analyzer" aria-current="page">ANALYZER</a>
          <a href="/hub" class="header-nav-link" id="nav-hub">HUB</a>
        </nav>
      </div>
      <div class="header-right">
        <button type="button" id="header-rate-telemetry">
          <span id="telemetry-rate-remaining">--/60</span>
          <span id="telemetry-rate-reset">--:--</span>
          <span id="telemetry-token-status">[NO_TOKEN]</span>
        </button>
        <button type="button" id="header-btn-search">/ SEARCH</button>
        <button type="button" id="header-btn-palette">PALETTE</button>
        <button type="button" id="header-btn-esc">ESC</button>
      </div>
    </header>
    <div id="app-live-announcer" class="sr-only" aria-live="polite" aria-atomic="true"></div>
    <main id="app" class="main-content" role="main" aria-live="polite"></main>
    <dialog id="token-dialog">
      <div class="modal-body">
        <div id="token-dialog-quota" class="token-quota-box" aria-live="polite"></div>
        <div class="token-input-wrapper"><input id="input-pat-token" type="password" /></div>
      </div>
      <button type="button" id="btn-close-dialog">CLOSE</button>
      <button type="button" id="btn-clear-token">CLEAR</button>
      <button type="button" id="btn-save-token">SAVE</button>
    </dialog>
  `;
}

describe('Batch 3C — Interactive Repository Mind Map UI', () => {
  beforeEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    sessionStorage.clear();
    clearApiCache();
    clearAnalysisSnapshots();
    clearEphemeralToken();
    sessionRateLimit.isLimited = false;
    sessionRateLimit.remaining = 60;
    sessionRateLimit.limit = 60;
    sessionRateLimit.resetEpoch = null;
    sessionRateLimit.limitType = null;
    window.history.replaceState({}, '', '/');
    document.body.innerHTML = '<div id="app-live-announcer" aria-live="polite"></div>';
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (typeof globalThis.__repologyMainCleanup === 'function') {
      globalThis.__repologyMainCleanup();
    }
    document.body.innerHTML = '';
  });

  it('mounts 9th lazy-loaded tab, preserves existing 8 tabs, and loads Mind Map only when opened', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    renderResults(container, {
      data: buildRichRepoData(),
      onChangeRepo: vi.fn(),
      onCompare: vi.fn(),
      onRetryRefresh: vi.fn(),
    });

    const tabs = container.querySelectorAll('[role="tab"]');
    expect(tabs).toHaveLength(9);
    expect(container.querySelector('#tab-mindmap')?.textContent).toContain('Mind Map');
    // Not mounted until tab is clicked
    expect(container.querySelector('#panel-mindmap')?.querySelector('[data-mindmap-root]')).toBeNull();

    // Open tab-mindmap -> dynamically imports and renders
    container.querySelector('#tab-mindmap').click();
    await vi.waitFor(() => {
      expect(container.querySelector('#panel-mindmap [data-mindmap-root]')).not.toBeNull();
    });
    expect(container.querySelector('#panel-mindmap').hidden).toBe(false);
    expect(window.location.hash).toBe('#mindmap');
    expect(container.querySelector('[data-mindmap-status]')?.textContent).toBe('[FULL_TREE]');
    // No SVG relationship overlays in Batch 3C (deferred to Batch 3D)
    expect(container.querySelector('#panel-mindmap svg')).toBeNull();
  });

  it('supports shortcut 9, preserves 1-8 shortcuts, suppresses shortcut 9 inside inputs, and includes Mind Map in command palette', async () => {
    document.body.innerHTML = buildAppShellMarkup();
    window.history.replaceState({}, '', '/?demo=1');
    vi.resetModules();
    await import('../src/main.js');

    await vi.waitFor(() => {
      expect(document.querySelector('#tab-mindmap')).not.toBeNull();
    });

    // Existing shortcut 2 switches to Architecture
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }));
    expect(document.querySelector('#tab-architecture').classList.contains('active')).toBe(true);

    // Shortcut 9 switches to Mind Map and triggers lazy mount
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '9', bubbles: true }));
    await vi.waitFor(() => {
      expect(document.querySelector('#tab-mindmap').classList.contains('active')).toBe(true);
      expect(document.querySelector('#mindmap-search-input')).not.toBeNull();
    });

    // Shortcut 2 is suppressed when typing in the Mind Map search input
    const searchInput = document.querySelector('#mindmap-search-input');
    searchInput.focus();
    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }));
    expect(document.querySelector('#tab-mindmap').classList.contains('active')).toBe(true);

    // Command palette lists 09 // Mind Map with shortcut 9
    const onSelectTab = vi.fn();
    const palette = setupCommandPalette({
      onSelectTab,
      onAction: vi.fn(),
      onExplore: vi.fn(),
    });
    palette.open();
    const input = document.querySelector('#palette-search-input');
    input.value = 'Mind Map';
    input.dispatchEvent(new Event('input'));
    const opt = document.querySelector('.palette-row');
    expect(opt?.textContent).toContain('09 // Mind Map');
    expect(opt?.textContent).toContain('9');
    opt.click();
    expect(onSelectTab).toHaveBeenCalledWith('tab-mindmap');
  });

  it('renders tree, expands/collapses, displays inspector details, jumps to related files, and supports keyboard navigation', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const cleanup = renderMindMap(host, { data: buildRichRepoData() });

    const tree = host.querySelector('[role="tree"]');
    expect(tree).not.toBeNull();
    // Complete tree makes zero network requests
    expect(fetchSpy).not.toHaveBeenCalled();

    // Select package.json (using filename containing dot — verifies selector-safe lookup)
    const pkgRow = host.querySelector('[data-node-id="file:package.json"]');
    expect(pkgRow).not.toBeNull();
    pkgRow.click();

    const inspector = host.querySelector('.mindmap-inspector');
    expect(inspector.textContent).toContain('package.json');
    expect(inspector.textContent).toContain('PARSED');
    expect(inspector.textContent).toContain('MANIFEST ↔ LOCKFILE');
    expect(inspector.textContent).toContain('MANIFEST → ENTRY');
    expect(inspector.querySelector('a[href^="https://github.com/acme/atlas/blob/main/package.json"]')?.getAttribute('rel')).toBe(
      'noopener noreferrer'
    );

    // Clicking related entry point jumps to src/boot.js, auto-expands src, and focuses treeitem
    const entryJump = inspector.querySelector('[data-related-node-id="file:src/boot.js"]');
    expect(entryJump).not.toBeNull();
    entryJump.click();
    expect(host.querySelector('[data-node-id="dir:src"]')?.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector('[data-node-id="file:src/boot.js"]')?.getAttribute('aria-selected')).toBe('true');
    expect(inspector.textContent).toContain('ENTRY → IMPORT');

    // Keyboard navigation: ArrowLeft to parent (src), ArrowLeft collapses src, ArrowRight re-expands src, ArrowDown, Home, End
    const bootRow = host.querySelector('[data-node-id="file:src/boot.js"]');
    bootRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(document.activeElement?.dataset?.nodeId).toBe('dir:src');
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(host.querySelector('[data-node-id="dir:src"]')?.getAttribute('aria-expanded')).toBe('false');
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(host.querySelector('[data-node-id="dir:src"]')?.getAttribute('aria-expanded')).toBe('true');
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement?.dataset?.nodeId).toBe('dir:src/core');
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement?.dataset?.nodeId).toBe('dir:');
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement?.dataset?.nodeId).toBe('file:README.md');

    // Clear selection shows explicit no-selected-node state
    host.querySelector('#btn-mindmap-clear-selection').click();
    expect(inspector.textContent).toContain('[NO_NODE_SELECTED]');

    // Space toggles directory expansion
    const docsRow = host.querySelector('[data-node-id="dir:docs"]');
    docsRow.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(host.querySelector('[data-node-id="dir:docs"]')?.getAttribute('aria-expanded')).toBe('true');

    // Enter selects focused node
    const archRow = host.querySelector('[data-node-id="file:docs/architecture.md"]');
    archRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(inspector.textContent).toContain('docs/architecture.md');

    // Go to parent directory button
    host.querySelector('#btn-mindmap-go-parent').click();
    expect(inspector.textContent).toContain('docs/');
    expect(fetchSpy).not.toHaveBeenCalled();

    cleanup();
  });

  it('supports debounced search (including files beyond 100-child window), clear search, no-results state, and role filters', async () => {
    const entries = [];
    for (let i = 0; i < 125; i += 1) {
      entries.push({ path: `big/item-${String(i).padStart(3, '0')}.js`, type: 'blob', size: 100 });
    }
    entries.push({ path: '.github/workflows/ci.yml', type: 'blob', size: 200 });
    entries.push({ path: 'Dockerfile', type: 'blob', size: 150 });
    entries.push({ path: 'docs/setup.md', type: 'blob', size: 300 });
    entries.push({ path: 'test/sample.test.js', type: 'blob', size: 250 });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const cleanup = renderMindMap(host, {
      data: buildRichRepoData({ treeEntries: entries, contents: [] }),
    });

    // Progressive rendering caps direct children at 100 with SHOW 25 MORE
    host.querySelector('[data-node-id="dir:big"] .mindmap-toggle-btn').click();
    expect(host.querySelectorAll('[data-node-id^="file:big/"]').length).toBe(100);
    const showMoreBtn = host.querySelector('[data-show-more-parent="dir:big"]');
    expect(showMoreBtn?.textContent).toContain('SHOW 25 MORE (25 remaining)');

    // Empty search -> Clear Search hidden
    const clearSearchBtn = host.querySelector('#btn-mindmap-clear-search');
    expect(clearSearchBtn.hidden).toBe(true);

    // Debounced search still finds item-122 outside the initial 100-child window
    vi.useFakeTimers();
    const searchInput = host.querySelector('#mindmap-search-input');
    searchInput.value = 'item-122';
    searchInput.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(120);
    expect(clearSearchBtn.hidden).toBe(false);
    expect(host.querySelector('[data-node-id="file:big/item-122.js"]')).not.toBeNull();
    expect(host.querySelector('#mindmap-search-count').textContent).toContain('1 match');

    // No-results search state
    searchInput.value = 'does-not-exist-xyz';
    searchInput.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(120);
    expect(clearSearchBtn.hidden).toBe(false);
    expect(host.textContent).toContain('[NO_SEARCH_MATCHES]');

    // Clear search restores progressive window and hides button again
    clearSearchBtn.click();
    expect(clearSearchBtn.hidden).toBe(true);
    expect(host.querySelectorAll('[data-node-id^="file:big/"]').length).toBe(100);
    host.querySelector('[data-show-more-parent="dir:big"]').click();
    expect(host.querySelectorAll('[data-node-id^="file:big/"]').length).toBe(125);

    vi.useRealTimers();

    // Role filters (CI / Build merges ci-workflow + build-deploy; Documentation merges docs + readme)
    host.querySelector('[data-mindmap-filter="ci-build"]').click();
    expect(host.querySelector('[data-node-id="file:.github/workflows/ci.yml"]')).not.toBeNull();
    expect(host.querySelector('[data-node-id="file:Dockerfile"]')).not.toBeNull();
    expect(host.querySelector('[data-node-id="file:test/sample.test.js"]')).toBeNull();

    host.querySelector('[data-mindmap-filter="tests"]').click();
    expect(host.querySelector('[data-node-id="file:test/sample.test.js"]')).not.toBeNull();
    expect(host.querySelector('[data-node-id="file:Dockerfile"]')).toBeNull();

    host.querySelector('[data-mindmap-filter="docs"]').click();
    expect(host.querySelector('[data-node-id="file:docs/setup.md"]')).not.toBeNull();

    cleanup();
  });

  it('handles truncated trees with lazy folder fetching, failure preservation, rate limits, abort, and stale PAT responses', async () => {
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes('/contents/src')) {
        return makeJsonResponse([
          { name: 'lazy-child.js', path: 'src/lazy-child.js', type: 'file', size: 111 },
        ]);
      }
      if (String(url).includes('/contents/broken')) {
        return makeJsonResponse({ message: 'Server Error' }, 500);
      }
      return makeJsonResponse([], 404);
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(fetchMock);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const cleanup = renderMindMap(host, {
      data: buildRichRepoData({
        treeTruncated: true,
        treeEntries: [
          { path: 'src', type: 'tree' },
          { path: 'broken', type: 'tree' },
          { path: 'README.md', type: 'blob', size: 500 },
        ],
      }),
    });

    expect(host.querySelector('[data-mindmap-status]')?.textContent).toBe('[TRUNCATED]');
    expect(host.textContent).toContain('≥ 2 DIRS');
    expect(host.textContent).toContain('≥ 1 FILES');
    expect(fetchMock).not.toHaveBeenCalled();

    // Expand src -> lazy fetch merges child and bumps lower-bound count
    host.querySelector('[data-node-id="dir:src"] .mindmap-toggle-btn').click();
    await vi.waitFor(() => {
      expect(host.querySelector('[data-node-id="file:src/lazy-child.js"]')).not.toBeNull();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('≥ 2 FILES');

    // Expand broken -> error preserves already-loaded nodes and shows Retry
    host.querySelector('[data-node-id="dir:broken"] .mindmap-toggle-btn').click();
    await vi.waitFor(() => {
      expect(host.textContent).toContain('[ERR_EXPAND_FOLDER]');
    });
    expect(host.querySelector('[data-node-id="file:src/lazy-child.js"]')).not.toBeNull();

    // Rate-limit exhaustion blocks new lazy request and renders cooldown banner
    sessionRateLimit.isLimited = true;
    sessionRateLimit.remaining = 0;
    const prevCalls = fetchMock.mock.calls.length;
    host.querySelector('.mindmap-inline-error button').click();
    await Promise.resolve();
    expect(fetchMock.mock.calls.length).toBe(prevCalls);
    expect(host.textContent).toContain('GitHub quota exhausted');
    cleanup();

    // Abort / PAT rotation discards stale lazy response cleanly
    sessionRateLimit.isLimited = false;
    let resolveDeferred;
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise((res) => {
          resolveDeferred = res;
        })
    );
    const staleHost = document.createElement('div');
    const abortCtrl = new AbortController();
    renderMindMap(staleHost, {
      data: buildRichRepoData({
        treeTruncated: true,
        treeEntries: [{ path: 'src', type: 'tree' }],
      }),
      signal: abortCtrl.signal,
    });
    staleHost.querySelector('[data-node-id="dir:src"] .mindmap-toggle-btn').click();
    setEphemeralToken('ghp_rotated_token_1234567890');
    abortCtrl.abort();
    resolveDeferred?.(
      makeJsonResponse([{ name: 'stale.js', path: 'src/stale.js', type: 'file', size: 10 }])
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(staleHost.querySelector('[data-node-id="file:src/stale.js"]')).toBeNull();
  });

  it('renders empty-repo, root-only fallback, and network-error states cleanly', () => {
    const emptyHost = document.createElement('div');
    renderMindMap(emptyHost, { data: buildRichRepoData({ isEmptyRepo: true, treeEntries: [], contents: [] }) });
    expect(emptyHost.querySelector('[data-mindmap-status]')?.textContent).toBe('[EMPTY_REPOSITORY]');
    expect(emptyHost.textContent).toContain('no commits or files yet');

    const rootHost = document.createElement('div');
    renderMindMap(rootHost, {
      data: buildRichRepoData({
        treeEntries: [],
        treeError: { kind: 'server', message: 'Tree unavailable' },
      }),
    });
    expect(rootHost.querySelector('[data-mindmap-status]')?.textContent).toBe('[ROOT_ONLY]');
    expect(rootHost.textContent).toContain('≥');

    const errHost = document.createElement('div');
    const retrySpy = vi.fn();
    renderMindMap(errHost, {
      data: buildRichRepoData({
        treeEntries: [],
        contents: [],
        contentsError: { kind: 'network', message: 'Offline' },
      }),
      onRetryRefresh: retrySpy,
    });
    expect(errHost.textContent).toContain('[MIND_MAP_TREE_UNAVAILABLE]');
    errHost.querySelector('#btn-mindmap-retry-error').click();
    expect(retrySpy).toHaveBeenCalledTimes(1);
  });

  it('keeps Hub routes isolated from Mind Map mounting', async () => {
    document.body.innerHTML = buildAppShellMarkup();
    window.history.replaceState({}, '', '/hub');
    vi.resetModules();
    await import('../src/main.js');
    await Promise.resolve();

    expect(document.querySelector('[data-hub-shell="true"]')).not.toBeNull();
    expect(document.querySelector('[data-mindmap-root]')).toBeNull();
    expect(document.querySelector('#tab-mindmap')).toBeNull();
  });
});

describe('Batch 3D — Verified Relationship SVG Overlays', () => {
  const originalInnerWidth = window.innerWidth;

  function setViewportWidth(width) {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: width,
    });
  }

  function flushRaf() {
    return new Promise((resolve) => {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => resolve());
      } else {
        setTimeout(resolve, 20);
      }
    });
  }

  beforeEach(() => {
    setViewportWidth(1440);
    sessionRateLimit.isLimited = false;
    document.body.innerHTML = '<div id="app-live-announcer" aria-live="polite"></div>';
  });

  afterEach(() => {
    setViewportWidth(originalInnerWidth);
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('defaults OFF, creates/removes inline SVG with accurate endpoints & parsed/inferred styles, and makes zero GitHub API calls', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const cleanup = renderMindMap(host, { data: buildRichRepoData() });

    const toggle = host.querySelector('#btn-mindmap-toggle-relationships');
    const panel = host.querySelector('[data-mindmap-rel-panel]');
    expect(toggle?.textContent).toBe('Show Relationships');
    expect(toggle?.getAttribute('aria-pressed')).toBe('false');
    expect(panel?.hidden).toBe(true);
    expect(host.querySelector('svg.mindmap-edges-svg')).toBeNull();

    // Toggle ON -> root expanded only, so only manifest-lockfile (both visible) renders; hidden src/test edges excluded
    toggle.click();
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(panel.hidden).toBe(false);
    const svg = host.querySelector('svg.mindmap-edges-svg');
    expect(svg).not.toBeNull();
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.parentElement?.classList.contains('has-edges-overlay')).toBe(true);
    expect(host.querySelector('[role="tree"] svg')).toBeNull();

    let paths = Array.from(svg.querySelectorAll('path.mindmap-edge-path'));
    expect(paths).toHaveLength(1);
    expect(paths[0].dataset.relation).toBe('manifest-lockfile');
    expect(paths[0].dataset.fromId).toBe('file:package.json');
    expect(paths[0].dataset.toId).toBe('file:package-lock.json');
    expect(paths[0].dataset.provenance).toBe('inferred');
    expect(paths[0].classList.contains('is-inferred')).toBe(true);
    expect(paths[0].getAttribute('marker-end')).toContain('dot-inferred');
    expect(paths[0].querySelector('title')?.textContent).toContain('package.json');
    expect(panel.textContent).toContain('heuristic only, not confirmed coverage/dependency');

    // Expand src & test -> entry-manifest, entry-import (parsed) and source-test (inferred) appear
    host.querySelector('[data-node-id="dir:src"] .mindmap-toggle-btn').click();
    host.querySelector('[data-node-id="dir:src/core"] .mindmap-toggle-btn').click();
    host.querySelector('[data-node-id="dir:test"] .mindmap-toggle-btn').click();

    paths = Array.from(host.querySelectorAll('svg.mindmap-edges-svg path.mindmap-edge-path'));
    const byRel = new Map(paths.map((p) => [p.dataset.relation, p]));
    expect(byRel.size).toBe(4);
    expect(byRel.get('entry-manifest')?.classList.contains('is-parsed')).toBe(true);
    expect(byRel.get('entry-manifest')?.getAttribute('marker-end')).toContain('arrow-parsed');
    expect(byRel.get('entry-manifest')?.dataset.fromId).toBe('file:package.json');
    expect(byRel.get('entry-manifest')?.dataset.toId).toBe('file:src/boot.js');
    expect(byRel.get('entry-import')?.classList.contains('is-parsed')).toBe(true);
    expect(byRel.get('entry-import')?.dataset.fromId).toBe('file:src/boot.js');
    expect(byRel.get('entry-import')?.dataset.toId).toBe('file:src/core/engine.js');
    expect(byRel.get('source-test')?.classList.contains('is-inferred')).toBe(true);
    expect(byRel.get('source-test')?.dataset.fromId).toBe('file:src/core/engine.js');
    expect(byRel.get('source-test')?.dataset.toId).toBe('file:test/engine.test.js');

    // Each endpoint path d starts/ends at exact fallback row centers (rowIdx * 44 + 22)
    const rows = Array.from(host.querySelectorAll('[role="treeitem"]'));
    const idxOf = (id) => rows.findIndex((r) => r.dataset.nodeId === id);
    const entryPath = byRel.get('entry-manifest');
    expect(Number(entryPath.dataset.y1)).toBe(idxOf('file:package.json') * 44 + 22);
    expect(Number(entryPath.dataset.y2)).toBe(idxOf('file:src/boot.js') * 44 + 22);

    // Role filter hiding lockfile & entry points hides those edges and reports no visible edges
    host.querySelector('[data-mindmap-filter="docs"]').click();
    expect(host.querySelector('svg.mindmap-edges-svg')).toBeNull();
    expect(panel.textContent).toContain('[NO_VISIBLE_EDGES]');

    // Restore All filter -> SVG returns; collapse src -> hidden endpoints excluded immediately
    host.querySelector('[data-mindmap-filter="all"]').click();
    expect(host.querySelectorAll('svg.mindmap-edges-svg path.mindmap-edge-path')).toHaveLength(4);
    host.querySelector('[data-node-id="dir:src"] .mindmap-toggle-btn').click();
    const afterCollapseRels = Array.from(
      host.querySelectorAll('svg.mindmap-edges-svg path.mindmap-edge-path')
    ).map((p) => p.dataset.relation);
    expect(afterCollapseRels).toEqual(['manifest-lockfile']);

    // Selecting package.json highlights its edge as active and preserves open accessible edge list
    const summaryDetails = panel.querySelector('details.mindmap-rel-summary');
    summaryDetails.open = true;
    host.querySelector('[data-node-id="file:package.json"]').click();
    expect(
      host.querySelector('svg.mindmap-edges-svg path.mindmap-edge-path')?.classList.contains('is-active')
    ).toBe(true);
    expect(panel.querySelector('details.mindmap-rel-summary')?.open).toBe(true);

    // Keyboard navigation still works with overlay active (order: package-lock.json -> package.json -> README.md)
    const pkgRow = host.querySelector('[data-node-id="file:package.json"]');
    pkgRow.focus();
    pkgRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(document.activeElement?.dataset?.nodeId).toBe('file:package-lock.json');
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement?.dataset?.nodeId).toBe('file:package.json');
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement?.dataset?.nodeId).toBe('file:README.md');
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement?.dataset?.nodeId).toBe('dir:');
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement?.dataset?.nodeId).toBe('file:README.md');

    // Toggle OFF removes SVG, hides panel, removes gutter class, and releases listeners
    const removeWindowListener = vi.spyOn(window, 'removeEventListener');
    toggle.click();
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(host.querySelector('svg.mindmap-edges-svg')).toBeNull();
    expect(panel.hidden).toBe(true);
    expect(host.querySelector('.mindmap-tree-stage')?.classList.contains('has-edges-overlay')).toBe(false);
    expect(removeWindowListener).toHaveBeenCalledWith('resize', expect.any(Function));
    expect(fetchSpy).not.toHaveBeenCalled();

    cleanup();
  });

  it('shows honest no-edge state and incomplete-tree disclosure when truncated or lacking edges', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const cleanup = renderMindMap(host, {
      data: buildRichRepoData({
        treeTruncated: true,
        treeEntries: [
          { path: 'README.md', type: 'blob', size: 120 },
          { path: 'notes.txt', type: 'blob', size: 40 },
        ],
        contents: [],
        explainer: { architecture: { available: false, entryPoints: [], fileResponsibilities: [] } },
        depData: { hasManifest: false, totalCount: 0 },
      }),
    });

    host.querySelector('#btn-mindmap-toggle-relationships').click();
    const panel = host.querySelector('[data-mindmap-rel-panel]');
    expect(host.querySelector('svg.mindmap-edges-svg')).toBeNull();
    expect(panel.textContent).toContain('[NO_VERIFIED_EDGES]');
    expect(panel.textContent).toContain('Incomplete tree');
    cleanup();
  });

  it('pauses overlays above 250 visible nodes and restores them when filtered or collapsed', () => {
    const entries = [
      { path: 'package.json', type: 'blob', size: 300 },
      { path: 'package-lock.json', type: 'blob', size: 1000 },
    ];
    // 255 top-level directories would render immediately (>250 visible nodes) -> use nested dirs with 90 files each
    for (let d = 0; d < 3; d += 1) {
      for (let f = 0; f < 90; f += 1) {
        entries.push({ path: `group-${d}/file-${String(f).padStart(2, '0')}.js`, type: 'blob', size: 50 });
      }
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    const cleanup = renderMindMap(host, {
      data: buildRichRepoData({
        treeEntries: entries,
        contents: [],
        explainer: { architecture: { available: false, entryPoints: [], fileResponsibilities: [] } },
      }),
    });

    // Expand all 3 groups -> 1 root + 3 dirs + 2 root files + 270 group files = 276 visible (>250)
    host.querySelector('[data-node-id="dir:group-0"] .mindmap-toggle-btn').click();
    host.querySelector('[data-node-id="dir:group-1"] .mindmap-toggle-btn').click();
    host.querySelector('[data-node-id="dir:group-2"] .mindmap-toggle-btn').click();

    host.querySelector('#btn-mindmap-toggle-relationships').click();
    const panel = host.querySelector('[data-mindmap-rel-panel]');
    expect(host.querySelector('svg.mindmap-edges-svg')).toBeNull();
    expect(panel.textContent).toContain('[OVERLAY_LIMIT_250]');
    expect(panel.textContent).toContain('276 nodes');

    // Collapsing one group drops visible count to 186 (<=250) -> SVG appears
    host.querySelector('[data-node-id="dir:group-2"] .mindmap-toggle-btn').click();
    expect(host.querySelector('svg.mindmap-edges-svg')).not.toBeNull();
    cleanup();
  });

  it('disables overlays on mobile viewports and recalculates on resize and scroll events', async () => {
    setViewportWidth(390);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const cleanup = renderMindMap(host, { data: buildRichRepoData() });

    host.querySelector('#btn-mindmap-toggle-relationships').click();
    const panel = host.querySelector('[data-mindmap-rel-panel]');
    expect(host.querySelector('svg.mindmap-edges-svg')).toBeNull();
    expect(panel.textContent).toContain('[DESKTOP_ONLY]');

    // Resize up to desktop -> overlay renders automatically
    setViewportWidth(1440);
    window.dispatchEvent(new Event('resize'));
    await flushRaf();
    expect(host.querySelector('svg.mindmap-edges-svg')).not.toBeNull();

    // Mock shifting bounding rects on scroll and confirm SVG path coordinates recompute
    const stage = host.querySelector('.mindmap-tree-stage');
    const pkgRow = host.querySelector('[data-node-id="file:package.json"]');
    const lockRow = host.querySelector('[data-node-id="file:package-lock.json"]');
    let offset = 100;
    vi.spyOn(stage, 'getBoundingClientRect').mockImplementation(() => ({
      top: 0,
      left: 0,
      width: 640,
      height: 500,
      right: 640,
      bottom: 500,
    }));
    vi.spyOn(pkgRow, 'getBoundingClientRect').mockImplementation(() => ({
      top: offset,
      left: 0,
      width: 540,
      height: 40,
      right: 540,
      bottom: offset + 40,
    }));
    vi.spyOn(lockRow, 'getBoundingClientRect').mockImplementation(() => ({
      top: offset + 60,
      left: 0,
      width: 540,
      height: 40,
      right: 540,
      bottom: offset + 100,
    }));

    const scrollBox = host.querySelector('.mindmap-tree');
    scrollBox.dispatchEvent(new Event('scroll'));
    await flushRaf();
    let edgeEl = host.querySelector('svg.mindmap-edges-svg path.mindmap-edge-path');
    expect(edgeEl.dataset.y1).toBe('120');
    expect(edgeEl.dataset.y2).toBe('180');

    offset = 200;
    scrollBox.dispatchEvent(new Event('scroll'));
    await flushRaf();
    edgeEl = host.querySelector('svg.mindmap-edges-svg path.mindmap-edge-path');
    expect(edgeEl.dataset.y1).toBe('220');
    expect(edgeEl.dataset.y2).toBe('280');

    // Resize back down to mobile -> SVG removed and desktop-only notice restored
    setViewportWidth(390);
    window.dispatchEvent(new Event('resize'));
    await flushRaf();
    expect(host.querySelector('svg.mindmap-edges-svg')).toBeNull();
    expect(panel.textContent).toContain('[DESKTOP_ONLY]');

    cleanup();
  });
});
