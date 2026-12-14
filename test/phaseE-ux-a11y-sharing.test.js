import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderLanding } from '../src/ui/render-landing.js';
import { renderFiles } from '../src/ui/render-files.js';
import { renderResults } from '../src/ui/render-results.js';
import { DEMO_SNAPSHOT } from '../src/services/demo-snapshot.js';
import { teardownApp } from '../src/main.js';
import {
  clearApiCache,
  clearEphemeralToken,
  cancelScheduledRateLimitRecovery,
  sessionRateLimit,
} from '../src/services/github-api.js';
import { clearAnalysisSnapshots } from '../src/services/repository-service.js';

function loadIndexShellIntoDom() {
  const indexHtml = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf-8');
  const parsed = new DOMParser().parseFromString(indexHtml, 'text/html');
  document.head.innerHTML = parsed.head.innerHTML;
  document.body.innerHTML = parsed.body.innerHTML;
}

describe('Phase E — UX, Accessibility & Sharing Polish', () => {
  beforeEach(() => {
    vi.resetModules();
    clearApiCache();
    clearAnalysisSnapshots();
    clearEphemeralToken();
    cancelScheduledRateLimitRecovery();
    localStorage.clear();
    loadIndexShellIntoDom();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    teardownApp();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    cancelScheduledRateLimitRecovery();
  });

  it('configures mobile viewport-fit=cover, safe areas, scrollable tabs, 44px touch targets, and reduced motion in HTML/CSS', () => {
    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf-8');
    const globalCss = fs.readFileSync(path.resolve(__dirname, '../src/styles/global.css'), 'utf-8');
    const componentsCss = fs.readFileSync(path.resolve(__dirname, '../src/styles/components.css'), 'utf-8');
    const hubCss = fs.readFileSync(path.resolve(__dirname, '../src/styles/hub.css'), 'utf-8');
    const tokensCss = fs.readFileSync(path.resolve(__dirname, '../src/styles/tokens.css'), 'utf-8');

    expect(indexHtml).toContain('viewport-fit=cover');
    expect(indexHtml).not.toContain('[v0.1.0_PROD]');
    expect(indexHtml).not.toContain('>ONLINE<');

    expect(globalCss).toContain('env(safe-area-inset-top');
    expect(globalCss).toContain('env(safe-area-inset-bottom');
    expect(globalCss).toContain('env(safe-area-inset-left');
    expect(globalCss).toContain('prefers-reduced-motion: reduce');
    expect(globalCss).toContain('outline: 2px solid');
    expect(globalCss).not.toContain('animation: led-pulse');

    expect(componentsCss).toContain('overflow-x: auto');
    expect(componentsCss).toContain('min-height: var(--touch-target-min, 44px)');
    expect(componentsCss).not.toContain('animation: bar-scan');
    expect(componentsCss).not.toContain('animation: led-pulse');

    expect(hubCss).toContain('overflow-x: auto');
    expect(hubCss).toContain('prefers-reduced-motion: reduce');
    expect(tokensCss).toContain('--touch-target-min: 44px');
  });

  it('renders plain-language landing with visible Analyze and Paste controls and graceful clipboard handling', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    let submitted = null;

    renderLanding(container, {
      onSubmit: (val) => {
        submitted = val;
      },
      onLoadDemo: () => {},
    });

    const analyzeBtn = container.querySelector('#btn-explore-repo');
    const pasteBtn = container.querySelector('#btn-paste-repo');
    const input = container.querySelector('#repo-url-input');
    const clearBtn = container.querySelector('.btn-input-clear');

    expect(analyzeBtn).not.toBeNull();
    expect(analyzeBtn.textContent).toBe('Analyze');
    expect(pasteBtn).not.toBeNull();
    expect(pasteBtn.textContent).toBe('Paste');
    expect(clearBtn.getAttribute('aria-label')).toBe('Clear search input');

    // Valid clipboard paste populates input and reveals Clear button
    Object.defineProperty(navigator, 'clipboard', {
      value: { readText: vi.fn().mockResolvedValue('  https://github.com/vitejs/vite  ') },
      configurable: true,
    });
    pasteBtn.click();
    await Promise.resolve();
    expect(input.value).toBe('https://github.com/vitejs/vite');
    expect(clearBtn.style.display).toBe('inline-flex');

    analyzeBtn.click();
    expect(submitted).toBe('https://github.com/vitejs/vite');

    // Clipboard failure shows polite inline feedback instead of throwing
    Object.defineProperty(navigator, 'clipboard', {
      value: { readText: vi.fn().mockRejectedValue(new Error('NotAllowedError')) },
      configurable: true,
    });
    pasteBtn.click();
    await Promise.resolve();
    expect(container.querySelector('[role="alert"]').textContent).toContain('Clipboard access unavailable');
  });

  it('renders collapsible file tree with dynamic folder aria-labels and Collapse Folders action', async () => {
    const container = document.createElement('div');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify([{ name: 'index.js', type: 'file', path: 'src/index.js', size: 120 }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
    );

    renderFiles(container, {
      entries: [
        { name: 'src', type: 'dir', path: 'src' },
        { name: 'package.json', type: 'file', path: 'package.json', size: 300 },
      ],
      owner: 'acme',
      repo: 'demo',
      defaultBranch: 'main',
    });

    const drawer = container.querySelector('details.file-tree-drawer');
    expect(drawer).not.toBeNull();
    expect(drawer.open).toBe(true);
    expect(drawer.querySelector('.file-tree-drawer-summary').textContent).toContain('File tree');

    const toggle = container.querySelector('.folder-tree-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toBe('Expand folder src');

    toggle.click();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-label')).toBe('Collapse folder src');

    await vi.waitFor(() => {
      expect(container.textContent).toContain('index.js');
    });

    container.querySelector('#btn-collapse-all-folders').click();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toBe('Expand folder src');
  });

  it('enforces WAI-ARIA tabpanel hidden state, keyboard navigation, and plain-language labels', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    renderResults(container, {
      data: DEMO_SNAPSHOT,
      onChangeRepo: () => {},
      onCompare: () => {},
    });

    const tablist = container.querySelector('[role="tablist"]');
    const tabs = [...tablist.querySelectorAll('[role="tab"]')];
    expect(tabs.map((t) => t.querySelector('span')?.textContent)).toEqual([
      'Overview',
      'Architecture',
      'Setup',
      'Dependencies',
      'Environment',
      'Files',
      'Contribute',
      'README',
      'Mind Map',
    ]);

    const overviewPanel = container.querySelector('#panel-overview');
    const archPanel = container.querySelector('#panel-architecture');
    expect(overviewPanel.hidden).toBe(false);
    expect(archPanel.hidden).toBe(true);

    // ArrowRight moves focus and activates Architecture panel cleanly
    tabs[0].focus();
    tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.activeElement).toBe(tabs[1]);
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    expect(overviewPanel.hidden).toBe(true);
    expect(archPanel.hidden).toBe(false);

    // End jumps to README tab and Home returns to Overview
    tabs[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement).toBe(tabs[tabs.length - 1]);
    expect(container.querySelector('#panel-mindmap').hidden).toBe(false);

    tabs[tabs.length - 1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement).toBe(tabs[0]);
    expect(overviewPanel.hidden).toBe(false);
  });

  it('prevents Escape key from destroying loaded analysis state, updates real status telemetry, and preserves Hub isolation', async () => {
    const h = {
      'x-ratelimit-limit': '60',
      'x-ratelimit-remaining': '54',
      'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1800),
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url === 'https://api.github.com/rate_limit') {
          return new Response(
            JSON.stringify({ resources: { core: { limit: 60, remaining: 54, reset: Number(h['x-ratelimit-reset']) } } }),
            { status: 200, headers: { 'content-type': 'application/json', ...h } }
          );
        }
        return new Response(JSON.stringify({ message: 'Not Found' }), {
          status: 404,
          headers: { 'content-type': 'application/json', ...h },
        });
      })
    );

    window.history.replaceState({}, '', '/?demo=1');
    const main = await import('../src/main.js');

    await vi.waitFor(() => {
      expect(document.getElementById('tab-overview')).not.toBeNull();
    });

    const statusEl = document.getElementById('header-system-status');
    const statusTextEl = document.getElementById('header-system-status-text');
    expect(statusTextEl.textContent).toBe('API Ready');
    expect(document.title).toContain('(Demo)');

    // Keyboard Escape while viewing loaded demo analysis must NOT destroy analysis state
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.getElementById('tab-overview')).not.toBeNull();
    expect(window.location.search).toBe('?demo=1');
    expect(document.getElementById('app-live-announcer').textContent).toContain('Analysis preserved');

    // Keyboard Escape STILL closes open overlays without harming the analysis underneath
    document.getElementById('header-btn-palette').click();
    expect(document.getElementById('command-palette-dialog').open).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.getElementById('command-palette-dialog').open).toBe(false);
    expect(document.getElementById('tab-overview')).not.toBeNull();

    // Real operational status updates cleanly on connectivity loss and quota exhaustion
    const origOnLineDesc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    window.dispatchEvent(new Event('offline'));
    expect(statusTextEl.textContent).toBe('Offline');
    expect(statusEl.dataset.status).toBe('warning');

    if (origOnLineDesc) {
      Object.defineProperty(navigator, 'onLine', origOnLineDesc);
    } else {
      Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    }
    const apiMod = await import('../src/services/github-api.js');
    apiMod.sessionRateLimit.isLimited = true;
    apiMod.sessionRateLimit.limitType = 'primary';
    apiMod.sessionRateLimit.remaining = 0;
    window.dispatchEvent(new Event('online'));
    expect(statusTextEl.textContent).toBe('Quota Exhausted');
    expect(statusEl.dataset.status).toBe('critical');
  });

  it('verifies Hub and Analyzer metadata stay accurate without claiming dynamic per-repo OG image rendering', () => {
    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf-8');
    expect(indexHtml).toContain('https://repology.vercel.app/og-image.png');
    expect(indexHtml).toContain('1200');
    expect(indexHtml).toContain('630');
    expect(indexHtml).not.toContain('dynamic per-repo');
    expect(indexHtml).not.toContain('dynamic preview image');
    expect(document.title).toBe('Repology — Understand Public GitHub Repositories');
  });
});
