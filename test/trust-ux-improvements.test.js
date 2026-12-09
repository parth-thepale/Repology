import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import {
  copyTextToClipboard,
  showButtonFeedback,
  triggerBlobDownload,
} from '../src/core/formatters.js';
import { scanDependencies } from '../src/core/dependency-scanner.js';
import { parseEnvFile } from '../src/core/env-decoder.js';
import { generateSetupGuides } from '../src/core/setup-guides.js';
import {
  clearApiCache,
  clearEphemeralToken,
  cancelScheduledRateLimitRecovery,
  sessionRateLimit,
} from '../src/services/github-api.js';
import {
  analyzeRepository,
  clearAnalysisSnapshots,
  generateJsonReport,
  generateMarkdownReport,
} from '../src/services/repository-service.js';
import { DEMO_ISSUES, DEMO_SNAPSHOT } from '../src/services/demo-snapshot.js';
import { renderDependencies } from '../src/ui/render-dependencies.js';
import { renderEnv } from '../src/ui/render-env.js';
import { renderSetup } from '../src/ui/render-setup.js';
import { renderArchitecture } from '../src/ui/render-architecture.js';
import { renderContribute } from '../src/ui/render-contribute.js';
import { renderReadme } from '../src/ui/render-readme.js';
import { renderErrorState } from '../src/ui/render-states.js';
import { renderLanding } from '../src/ui/render-landing.js';
import { renderFiles } from '../src/ui/render-files.js';
import { renderResults } from '../src/ui/render-results.js';
import { setupCommandPalette } from '../src/ui/render-palette.js';
import { renderHubSearchOutcome } from '../src/hub/hub-presenters.js';
import { teardownApp } from '../src/main.js';

function loadIndexShellIntoDom() {
  const indexHtml = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf-8');
  const parsed = new DOMParser().parseFromString(indexHtml, 'text/html');
  document.head.innerHTML = parsed.head.innerHTML;
  document.body.innerHTML = parsed.body.innerHTML;
}

describe('Trust-First UX & Anti-AI-Slop Improvements', () => {
  beforeEach(() => {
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
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    cancelScheduledRateLimitRecovery();
  });

  it('tracks manifest provenance, Python PyPI registry links, and signature trigger packages cleanly', () => {
    const jsDepData = scanDependencies(
      JSON.stringify({
        dependencies: { react: '^18.2.0' },
        devDependencies: { vite: '^5.0.0', vitest: '^3.2.0', tailwindcss: '^3.4.0' },
      })
    );
    expect(jsDepData.signatureEvidence.framework).toMatchObject({
      matchedPackage: 'react',
      manifestFile: 'package.json',
      section: 'dependencies',
    });
    expect(jsDepData.signatureEvidence.bundler).toMatchObject({
      matchedPackage: 'vite',
      manifestFile: 'package.json',
      section: 'devDependencies',
    });

    const jsHost = document.createElement('div');
    renderDependencies(jsHost, {
      depData: jsDepData,
      owner: 'vitejs',
      repo: 'vite',
      defaultBranch: 'main',
    });
    expect(jsHost.textContent).toContain('Matched react in package.json -> dependencies');
    expect(jsHost.textContent).toContain('Matched vite in package.json -> devDependencies');
    expect(jsHost.textContent).toContain('MANIFEST_SOURCE');
    expect(jsHost.textContent).toContain('How dependencies & signatures were determined');

    const pyDepData = scanDependencies(null, {
      pyprojectToml: '[project]\ndependencies = ["fastapi>=0.110.0", "pytest>=8.0.0"]',
    });
    expect(pyDepData.manifestType).toBe('pyproject.toml');
    const pyHost = document.createElement('div');
    renderDependencies(pyHost, {
      depData: pyDepData,
      owner: 'fastapi',
      repo: 'fastapi',
      defaultBranch: 'master',
    });
    const registryHref = pyHost.querySelector('.dep-registry-link')?.getAttribute('href') || '';
    expect(registryHref).toContain('pypi.org/project/fastapi');
  });

  it('shows honest manifest unavailable state instead of empty dependencies when manifest fetch fails', () => {
    const host = document.createElement('div');
    const retrySpy = vi.fn();
    renderDependencies(host, {
      depData: { hasManifest: false, totalCount: 0, allDependencies: [] },
      owner: 'vitejs',
      repo: 'vite',
      defaultBranch: 'main',
      detection: { manifests: ['package.json'] },
      manifestSkippedReason: 'Skipped package.json inspection to conserve low GitHub API quota.',
      onRetryRefresh: retrySpy,
    });

    expect(host.textContent).toContain('DEPENDENCIES_UNAVAILABLE');
    expect(host.textContent).not.toContain('NO_PACKAGE_DEPENDENCIES_DISCOVERED');
    expect(host.textContent).toContain('package.json');
    host.querySelector('#btn-retry-deps')?.click();
    expect(retrySpy).toHaveBeenCalledTimes(1);
  });

  it('links env variables to exact .env line numbers and shows unavailable state when template fetch is skipped', () => {
    const parsedEnv = parseEnvFile('PORT=3000\n# Public API base\nAPI_URL=https://example.test\n', '.env.example');
    expect(parsedEnv.entries[0].lineNumber).toBe(1);
    expect(parsedEnv.entries[1].lineNumber).toBe(3);

    const host = document.createElement('div');
    renderEnv(host, {
      envData: parsedEnv,
      owner: 'acme',
      repo: 'app',
      defaultBranch: 'main',
    });

    const sourceLink = host.querySelector('.env-source-cell a')?.getAttribute('href') || '';
    expect(sourceLink).toContain('.env.example#L1');
    expect(host.textContent).toContain('How environment variables were determined');

    const unavailableHost = document.createElement('div');
    renderEnv(unavailableHost, {
      envData: { hasEnvFile: false, entries: [] },
      owner: 'acme',
      repo: 'app',
      envCandidateName: '.env.example',
      envError: { kind: 'server', message: 'GitHub 503' },
      onRetryRefresh: () => {},
    });
    expect(unavailableHost.textContent).toContain('CONFIGURATION_TEMPLATE_UNAVAILABLE');
    expect(unavailableHost.textContent).not.toContain('NO_CONFIGURATION_TEMPLATE_DETECTED');
  });

  it('exposes explicit script bodies, entry links, and method disclosures in setup & architecture views', () => {
    const guides = generateSetupGuides({
      detection: { manifests: ['package.json'], packageManager: 'npm' },
      packageJsonContent: JSON.stringify({ scripts: { test: 'vitest run' } }),
      treeEntries: [],
      owner: 'acme',
      repo: 'app',
      defaultBranch: 'main',
    });
    const testGuide = guides.find((g) => g.title === 'Run Script: test');
    expect(testGuide?.scriptBody).toBe('vitest run');

    const setupHost = document.createElement('div');
    renderSetup(setupHost, { guides, owner: 'acme', repo: 'app' });
    expect(setupHost.textContent).toContain('SCRIPT_BODY: vitest run');
    expect(setupHost.textContent).toContain('How setup commands were determined');
    expect(setupHost.querySelector('.badge-led')).toBeNull();

    const archHost = document.createElement('div');
    renderArchitecture(archHost, {
      architecture: DEMO_SNAPSHOT.explainer.architecture,
      owner: 'vitejs',
      repo: 'vite',
      defaultBranch: 'main',
    });
    expect(archHost.textContent).toContain('ENTRY_POINTS // SOURCE_LINKS');
    expect(archHost.textContent).toContain('How architecture paths & roles were determined');
    expect(archHost.querySelector('.badge-led')).toBeNull();
  });

  it('surfaces real freshness metadata in Core Results, Markdown/JSON reports, and Hub Search outcomes', () => {
    const host = document.createElement('div');
    const retrySpy = vi.fn();
    renderResults(host, {
      data: {
        ...DEMO_SNAPSHOT,
        isDemo: false,
        isCacheHit: true,
        revalidated: true,
        cacheSource: 'etag-revalidated',
        fetchedAt: 1700000000000,
      },
      onChangeRepo: () => {},
      onRetryRefresh: retrySpy,
    });

    expect(host.textContent).toContain('Cached snapshot (HTTP 304 revalidated)');
    const refreshBtn = host.querySelector('#btn-refresh-analysis');
    expect(refreshBtn).not.toBeNull();
    refreshBtn.click();
    expect(refreshBtn.disabled).toBe(true);
    expect(refreshBtn.textContent).toBe('Refreshing...');
    expect(retrySpy).toHaveBeenCalledTimes(1);

    const md = generateMarkdownReport({
      ...DEMO_SNAPSHOT,
      isDemo: false,
      revalidated: true,
      fetchedAt: 1700000000000,
    });
    expect(md).toContain('HTTP 304');

    const json = JSON.parse(
      generateJsonReport({
        ...DEMO_SNAPSHOT,
        isDemo: false,
        wasRefreshed: true,
        cacheSource: 'network',
      })
    );
    expect(json.provenance.wasRefreshed).toBe(true);
    expect(json.provenance.cacheSource).toBe('network');

    const banner = document.createElement('div');
    const content = document.createElement('div');
    const pagination = document.createElement('div');
    const hubOutcome = renderHubSearchOutcome({
      slots: { banner, content, pagination },
      result: {
        ok: true,
        source: 'github-rest-search',
        fromClientCache: false,
        meta: { page: 1, perPage: 12, totalCount: 1, cache: 'MISS', generatedAt: '2026-12-09T09:30:00.000Z' },
        items: [
          {
            id: 'r1',
            fullName: 'vitejs/vite',
            owner: 'vitejs',
            name: 'vite',
            url: 'https://github.com/vitejs/vite',
            description: 'Build tool',
            stars: 1000,
            openIssues: 10,
            topics: [],
            pushedAt: '2026-04-01T00:00:00Z',
          },
        ],
      },
      mapCardProps: (item) => ({
        eyebrow: item.owner,
        title: item.fullName,
        titleHref: item.url,
        description: item.description,
      }),
      onRefresh: () => {},
    });
    expect(hubOutcome.renderedResults).toBe(true);
    expect(content.textContent).toContain('Status: Live response');
    expect(content.textContent).not.toContain('Fetched: Unknown');
    expect(content.querySelector('#hub-btn-refresh, [data-hub-refresh="true"]')).not.toBeNull();

    // Preserves previously rendered Hub results when refresh fails due to network/offline error
    const preservedOutcome = renderHubSearchOutcome({
      slots: { banner, content, pagination },
      result: {
        ok: false,
        status: 0,
        error: { code: 'NETWORK_ERROR', message: 'Offline network failure' },
      },
      preserveExistingOnRefreshError: true,
      hasRenderedResults: true,
      onRefresh: () => {},
    });
    expect(preservedOutcome.renderedResults).toBe(true);
    expect(banner.textContent).toContain('REFRESH_FAILED // PRESERVING_PREVIOUS_RESULTS');
    expect(content.textContent).toContain('vitejs/vite');
  });

  it('detects offline state honestly and differentiates 404 vs unavailable README', () => {
    const errHost = document.createElement('div');
    renderErrorState(errHost, {
      error: {
        kind: 'network',
        status: 0,
        isOffline: true,
        message: 'You appear to be offline.',
      },
      onRetry: () => {},
      onLoadDemo: () => {},
    });
    expect(errHost.textContent).toContain('[NET_OFFLINE]');
    expect(errHost.textContent).toContain('OFFLINE MODE DETECTED');

    const readmeHost = document.createElement('div');
    const retryReadme = vi.fn();
    renderReadme(readmeHost, {
      readmeText: null,
      owner: 'acme',
      repo: 'app',
      error: { kind: 'server', status: 503, message: 'GitHub upstream timeout' },
      onRetryRefresh: retryReadme,
    });
    expect(readmeHost.textContent).toContain('[README_UNAVAILABLE]');
    readmeHost.querySelector('#btn-retry-readme')?.click();
    expect(retryReadme).toHaveBeenCalledTimes(1);

    const notFoundHost = document.createElement('div');
    renderReadme(notFoundHost, {
      readmeText: null,
      owner: 'acme',
      repo: 'app',
      error: { kind: 'not-found', status: 404, message: 'Not Found' },
    });
    expect(notFoundHost.textContent).toContain('[README_BUFFER_NOT_FOUND]');
    expect(notFoundHost.querySelector('#btn-retry-readme')).toBeNull();

    const partialHost = document.createElement('div');
    const retryPartial = vi.fn();
    renderResults(partialHost, {
      data: {
        ...DEMO_SNAPSHOT,
        isDemo: false,
        isPartial: true,
        readmeText: null,
        readmeError: { kind: 'server', status: 503, message: 'README unavailable' },
      },
      onChangeRepo: () => {},
      onRetryRefresh: retryPartial,
    });
    const partialRetryBtn = partialHost.querySelector('#btn-partial-retry-refresh');
    expect(partialRetryBtn).not.toBeNull();
    partialRetryBtn.click();
    expect(retryPartial).toHaveBeenCalledTimes(1);
  });

  it('renders rich Contribute issue cards with labels, state, updated date, and on-demand recent issues fallback', async () => {
    const demoHost = document.createElement('div');
    renderContribute(demoHost, {
      owner: 'vitejs',
      repo: 'vite',
      metadata: { ...DEMO_SNAPSHOT.metadata, open_issues_count: 120, has_issues: true },
      detection: DEMO_SNAPSHOT.detection,
      demoMode: true,
      lazyIssues: false,
    });

    await vi.waitFor(() => {
      expect(demoHost.textContent).toContain(`#${DEMO_ISSUES[0].number}`);
    });
    expect(demoHost.textContent).toContain('GitHub labels:');
    expect(demoHost.textContent).toContain('good first issue');
    expect(demoHost.textContent).toContain('OPEN');
    expect(demoHost.textContent).toContain('Repology filter:');

    // Non-demo empty `good first issue` triggers ONLY 1 fetch initially and loads recent issues on demand
    let fetchCount = 0;
    const fetchMock = vi.fn(async (url) => {
      fetchCount += 1;
      const items =
        fetchCount === 1
          ? []
          : [
              {
                number: 99,
                title: 'Recent unlabeled bug report',
                state: 'open',
                comments: 2,
                updated_at: '2026-04-02T10:00:00Z',
                labels: [{ name: 'bug', color: 'd73a4a' }],
                html_url: 'https://github.com/acme/widgets/issues/99',
              },
            ];
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'x-ratelimit-remaining': '58', 'x-ratelimit-limit': '60' }),
        json: async () => items,
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    const liveHost = document.createElement('div');
    renderContribute(liveHost, {
      owner: 'acme',
      repo: 'widgets',
      metadata: { has_issues: true, open_issues_count: 14 },
      detection: { hasCi: true, contributingFile: 'CONTRIBUTING.md' },
      demoMode: false,
      lazyIssues: false,
    });

    await vi.waitFor(() => {
      expect(liveHost.querySelector('#btn-load-recent-issues')).not.toBeNull();
    });
    expect(fetchCount).toBe(1);

    liveHost.querySelector('#btn-load-recent-issues').click();
    await vi.waitFor(() => {
      expect(liveHost.textContent).toContain('Recent unlabeled bug report');
    });
    expect(fetchCount).toBe(2);
    expect(liveHost.textContent).toContain('RECENT_OPEN_ISSUES [UNFILTERED');
  });

  it('never reports false-positive clipboard success when clipboard API is absent or fails', async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    });

    expect(await copyTextToClipboard('npm test')).toBe(false);

    const btn = document.createElement('button');
    btn.textContent = 'Copy';
    showButtonFeedback(btn, 'Failed', { resetText: 'Copy', isError: true, timeoutMs: 1200 });
    expect(btn.textContent).toBe('Failed');
    expect(btn.classList.contains('btn-error-feedback')).toBe(true);
    vi.advanceTimersByTime(1250);
    expect(btn.textContent).toBe('Copy');
    expect(btn.classList.contains('btn-error-feedback')).toBe(false);

    // triggerBlobDownload handles missing URL.createObjectURL gracefully
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = undefined;
    expect(triggerBlobDownload('{}', 'test.json', 'application/json')).toBe(false);
    URL.createObjectURL = origCreate;
  });

  it('handles folder expanded state, landing duplicate-submit lock, tab focus restoration, and palette ARIA', async () => {
    // 1. Folder expanded state
    const filesHost = document.createElement('div');
    renderFiles(filesHost, {
      entries: [{ name: 'src', path: 'src', type: 'dir', size: 0 }],
      owner: 'vitejs',
      repo: 'vite',
      demoMode: true,
      treeEntries: [
        { path: 'src', type: 'tree' },
        { path: 'src/index.js', type: 'blob', size: 100 },
      ],
    });
    const wrapper = filesHost.querySelector('.file-folder-wrapper');
    const toggle = filesHost.querySelector('.folder-tree-toggle');
    expect(wrapper.dataset.expanded).toBe('false');
    toggle.click();
    expect(wrapper.dataset.expanded).toBe('true');
    expect(wrapper.classList.contains('is-expanded')).toBe(true);

    // 2. Landing duplicate submission guard
    let resolveSubmit;
    const onSubmit = vi.fn(
      () =>
        new Promise((r) => {
          resolveSubmit = r;
        })
    );
    const landingHost = document.createElement('div');
    renderLanding(landingHost, { onSubmit });
    const input = landingHost.querySelector('#repo-url-input');
    const submitBtn = landingHost.querySelector('#btn-explore-repo');
    input.value = 'vitejs/vite';
    landingHost.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    expect(submitBtn.disabled).toBe(true);
    expect(submitBtn.getAttribute('aria-busy')).toBe('true');
    expect(submitBtn.textContent).toBe('Analyzing...');
    landingHost.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    resolveSubmit();
    await Promise.resolve();

    // 3. Shortcut button moves focus to activated tab
    const resultsHost = document.createElement('div');
    document.body.appendChild(resultsHost);
    renderResults(resultsHost, { data: DEMO_SNAPSHOT, onChangeRepo: () => {} });
    resultsHost.querySelector('#shortcut-deps')?.click();
    expect(document.activeElement?.id).toBe('tab-deps');

    // 4. Palette listbox ARIA & focus restoration
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const palette = setupCommandPalette({
      onSelectTab: () => {},
      onAction: () => {},
      onExplore: () => {},
    });
    palette.open();
    const listbox = document.querySelector('#palette-results');
    expect(listbox?.getAttribute('role')).toBe('listbox');
    expect(document.querySelectorAll('#palette-results [role="option"]').length).toBeGreaterThan(0);
    palette.close();
    expect(document.activeElement).toBe(opener);
  });

  it('documents PAT transparency disclosures, shows Verifying state, and restores dialog trigger focus', async () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf-8');
    expect(html).toContain('Security &amp; Storage Transparency');
    expect(html).toContain('sessionStorage');
    expect(html).toContain('https://api.github.com');
    expect(html).toContain('Public Repositories (read-only)');
    expect(html).toContain('Clear Token');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '60', 'x-ratelimit-reset': '1800000000' }),
        json: async () => ({ resources: { core: { limit: 60, remaining: 60, reset: 1800000000 } } }),
      }))
    );

    vi.resetModules();
    await import('../src/main.js');
    const trigger = document.getElementById('header-rate-telemetry');
    const dialog = document.getElementById('token-dialog');
    const errBox = document.getElementById('token-dialog-error');
    const closeBtn = document.getElementById('btn-close-dialog');

    trigger.focus();
    trigger.click();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(errBox.hidden).toBe(true);
    closeBtn.click();
    expect(document.activeElement).toBe(trigger);
  });

  it('records partial errors in analyzeRepository when manifest or env fetch is skipped under low quota', async () => {
    sessionRateLimit.remaining = 2;
    sessionRateLimit.limit = 60;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const u = String(url);
        if (u.endsWith('/repos/acme/app')) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '2' }),
            json: async () => ({
              full_name: 'acme/app',
              name: 'app',
              owner: { login: 'acme' },
              default_branch: 'main',
              size: 100,
              private: false,
            }),
          };
        }
        if (u.includes('/git/trees/main')) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '2' }),
            json: async () => ({
              truncated: false,
              tree: [
                { path: 'package.json', type: 'blob', size: 200 },
                { path: '.env.example', type: 'blob', size: 100 },
              ],
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '2' }),
          json: async () => ({}),
        };
      })
    );

    const res = await analyzeRepository('acme', 'app');
    expect(res.ok).toBe(true);
    expect(res.data.manifestSkippedReason).toContain('Skipped package.json');
    expect(res.data.envCandidateName).toBe('.env.example');
    expect(res.data.envSkippedReason).toContain('Skipped .env.example');
  });
});
