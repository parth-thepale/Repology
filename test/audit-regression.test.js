import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseRepoUrl } from '../src/core/parse-repo-url.js';
import { parseEnvFile, extractReferencedEnvKeys, generateEnvLocalBoilerplate } from '../src/core/env-decoder.js';
import { detectProject } from '../src/core/detect-project.js';
import { generateSetupGuides } from '../src/core/setup-guides.js';
import { scanDependencies } from '../src/core/dependency-scanner.js';
import { DEMO_SNAPSHOT } from '../src/services/demo-snapshot.js';
import { withAnalyzeApiBridge } from './helpers/mock-analyze-api.js';
import {
  analyzeRepository,
  calculateComparisonMetrics,
  calculatePulse,
  getRepoIssues,
} from '../src/services/repository-service.js';
import {
  clearApiCache,
  clearEphemeralToken,
  githubFetch,
  normalizeApiError,
  recordRateLimitHeaders,
  sessionRateLimit,
  setEphemeralToken,
} from '../src/services/github-api.js';
import { generateHtmlDossier } from '../src/services/dossier-generator.js';
import { renderEnv } from '../src/ui/render-env.js';
import { renderDependencies } from '../src/ui/render-dependencies.js';
import { renderContribute } from '../src/ui/render-contribute.js';
import { renderResults } from '../src/ui/render-results.js';
import { renderCompare } from '../src/ui/render-compare.js';
import { renderFiles } from '../src/ui/render-files.js';
import { renderErrorState } from '../src/ui/render-states.js';
import { sanitizeReadmeHtml, rewriteRelativeGithubLinks, renderReadme } from '../src/ui/render-readme.js';

const XSS_PAYLOAD = '<img src=x onerror=alert(1)>';

describe('Audit Regression Suite: XSS Neutralization Across UI Renderers', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    window.location.hash = '';
    vi.restoreAllMocks();
  });

  it('renderEnv escapes untrusted fileName, key, value, and comment', () => {
    const container = document.createElement('div');
    renderEnv(container, {
      envData: {
        hasEnvFile: true,
        fileName: `${XSS_PAYLOAD}.env`,
        totalCount: 1,
        secretCount: 0,
        entries: [
          {
            key: `KEY_${XSS_PAYLOAD}`,
            value: `VAL_${XSS_PAYLOAD}`,
            comment: `COMMENT_${XSS_PAYLOAD}`,
            type: { typeId: 'string', label: `TYPE_${XSS_PAYLOAD}`, isSecret: false, badgeClass: 'badge-tag' },
          },
        ],
      },
      owner: 'acme',
      repo: 'demo',
    });

    expect(container.querySelectorAll('img').length).toBe(0);
    expect(container.textContent).toContain('KEY_<img src=x onerror=alert(1)>');
  });

  it('renderDependencies escapes package names, versions, signatures, and blocks unsafe npmUrl', () => {
    const container = document.createElement('div');
    const depData = scanDependencies({
      dependencies: {
        react: XSS_PAYLOAD,
        [XSS_PAYLOAD]: '^1.0.0',
      },
    });

    renderDependencies(container, { depData, owner: 'acme', repo: 'demo' });
    expect(container.querySelectorAll('img').length).toBe(0);
    expect(container.textContent).toContain('React (<img src=x onerror=alert(1)>)');

    renderDependencies(container, {
      depData: {
        hasManifest: true,
        totalCount: 1,
        prodCount: 1,
        devCount: 0,
        peerCount: 0,
        signatures: { framework: XSS_PAYLOAD },
        categories: {},
        allDependencies: [{ name: XSS_PAYLOAD, version: XSS_PAYLOAD, type: 'prod', npmUrl: 'javascript:alert(1)' }],
      },
      owner: 'acme',
      repo: 'demo',
    });
    expect(container.querySelectorAll('img').length).toBe(0);
    expect(container.querySelector('a.dep-registry-link').getAttribute('href')).toBe('#');
  });

  it('renderContribute escapes issue titles, file names, branch names, and blocks javascript: issue URLs', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            number: 42,
            title: `Fix ${XSS_PAYLOAD}`,
            comments: 2,
            html_url: 'javascript:alert(1)',
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const container = document.createElement('div');
    renderContribute(container, {
      owner: 'acme',
      repo: 'demo',
      defaultBranch: `main"${XSS_PAYLOAD}`,
      metadata: {
        open_issues_count: 1,
        license: { spdx_id: `MIT${XSS_PAYLOAD}` },
      },
      detection: {
        contributingFile: `CONTRIBUTING${XSS_PAYLOAD}.md`,
        licenseFile: `LICENSE${XSS_PAYLOAD}`,
        hasCi: true,
      },
    });

    await vi.waitFor(() => {
      expect(container.querySelector('.live-issue-link')).not.toBeNull();
    });

    expect(container.querySelectorAll('img').length).toBe(0);
    const issueLink = container.querySelector('.live-issue-link');
    expect(issueLink.getAttribute('href')).not.toContain('javascript:');
    expect(issueLink.textContent).toContain(XSS_PAYLOAD);
  });

  it('renderResults escapes manifests, ecosystems, branch, language, and pulse fields', () => {
    const container = document.createElement('div');
    renderResults(container, {
      data: {
        ...DEMO_SNAPSHOT,
        defaultBranch: `main${XSS_PAYLOAD}`,
        metadata: {
          ...DEMO_SNAPSHOT.metadata,
          language: `TS${XSS_PAYLOAD}`,
          license: { spdx_id: `MIT${XSS_PAYLOAD}`, name: `MIT${XSS_PAYLOAD}` },
        },
        detection: {
          ...DEMO_SNAPSHOT.detection,
          ecosystems: [`Node${XSS_PAYLOAD}`],
          manifests: [`${XSS_PAYLOAD}.csproj`],
          packageManager: `npm${XSS_PAYLOAD}`,
        },
        pulse: {
          ...DEMO_SNAPSHOT.pulse,
          label: `ACTIVE${XSS_PAYLOAD}`,
          relativePush: `Today${XSS_PAYLOAD}`,
          licenseType: `MIT${XSS_PAYLOAD}`,
        },
      },
      onChangeRepo: () => {},
      onCompare: () => {},
    });

    expect(container.querySelectorAll('img').length).toBe(0);
    expect(container.textContent).toContain(`${XSS_PAYLOAD}.csproj`);
  });

  it('renderCompare escapes descriptions, signatures, setup commands, and uses responsive class', () => {
    const container = document.createElement('div');
    const maliciousRepo = {
      owner: 'evil',
      repo: 'app',
      metadata: {
        stargazers_count: 10,
        forks_count: 2,
        open_issues_count: 1,
        description: `Desc ${XSS_PAYLOAD}`,
        license: { spdx_id: `MIT${XSS_PAYLOAD}` },
      },
      pulse: { diffDays: 1, label: `ACTIVE${XSS_PAYLOAD}`, color: '#10B981' },
      depData: {
        prodCount: 1,
        signatures: {
          framework: `React${XSS_PAYLOAD}`,
          bundler: `Vite${XSS_PAYLOAD}`,
          testRunner: `Vitest${XSS_PAYLOAD}`,
        },
      },
      setupGuides: [{ command: `npm run ${XSS_PAYLOAD}` }],
      explainer: { overviewExplanation: `Overview ${XSS_PAYLOAD}` },
    };

    renderCompare(container, {
      dataA: maliciousRepo,
      dataB: DEMO_SNAPSHOT,
      onBack: () => {},
    });

    expect(container.querySelectorAll('img').length).toBe(0);
    expect(container.querySelector('.compare-bento-grid')).not.toBeNull();
    expect(container.textContent).toContain(`Overview ${XSS_PAYLOAD}`);
  });

  it('renderFiles escapes error messages', () => {
    const container = document.createElement('div');
    renderFiles(container, {
      entries: [],
      owner: 'acme',
      repo: 'demo',
      error: { message: `Err ${XSS_PAYLOAD}` },
    });

    expect(container.querySelectorAll('img').length).toBe(0);
    expect(container.textContent).toContain(`Err ${XSS_PAYLOAD}`);
  });
});

describe('Audit Regression Suite: README Security & Link Rewriting', () => {
  it('preserves uppercase HTTPS/mailto links and strips dangerous img src schemes', () => {
    const html =
      '<a href="HTTPS://example.com/docs">Docs</a>' +
      '<a href="MAILTO:dev@example.com">Mail</a>' +
      '<img src="HTTPS://example.com/a.png">' +
      '<img src="data:text/html,<script>alert(1)</script>">';
    const rewritten = rewriteRelativeGithubLinks(html, 'vitejs', 'vite', 'main');
    expect(rewritten).toContain('href="HTTPS://example.com/docs"');
    expect(rewritten).toContain('href="MAILTO:dev@example.com"');
    expect(rewritten).toContain('src="HTTPS://example.com/a.png"');
    expect(rewritten).not.toContain('data:text/html');
  });

  it('prevents DOM clobbering of app IDs via SANITIZE_NAMED_PROPS while keeping TOC functional', () => {
    const raw = '<h1 id="app">Injected App</h1><h2>Section Two</h2><h3>Section Three</h3>';
    const sanitized = sanitizeReadmeHtml(raw);
    expect(sanitized).toContain('id="user-content-app"');
    expect(sanitized).not.toContain('id="app"');

    const container = document.createElement('div');
    document.body.appendChild(container);
    Element.prototype.scrollIntoView = vi.fn();
    renderReadme(container, {
      readmeText: raw,
      owner: 'acme',
      repo: 'demo',
    });
    const chips = container.querySelectorAll('.toc-chip');
    expect(chips.length).toBe(3);
    chips[0].click();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });
});

describe('Audit Regression Suite: Core Parsers, Detectors, and Services', () => {
  beforeEach(() => {
    clearApiCache();
    clearEphemeralToken();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('parseRepoUrl rejects schemeless foreign hosts, path traversal, and strips query before .git', () => {
    expect(parseRepoUrl('github.com.example.org/a/b').ok).toBe(false);
    expect(parseRepoUrl('gitlab.com/owner/repo').ok).toBe(false);
    expect(parseRepoUrl('owner/..').ok).toBe(false);
    expect(parseRepoUrl('owner/.').ok).toBe(false);
    expect(parseRepoUrl('https://github.com/owner/..').ok).toBe(false);

    const withQueryAndGit = parseRepoUrl('expressjs/express.git?tab=readme#top');
    expect(withQueryAndGit.ok).toBe(true);
    expect(withQueryAndGit.data.repo).toBe('express');
  });

  it('parseEnvFile preserves # inside quoted values and sanitizes boilerplate newlines', () => {
    const parsed = parseEnvFile('ACCENT_COLOR="#10B981" # Brand color\nWEBHOOK="a#b"');
    expect(parsed.totalCount).toBe(2);
    expect(parsed.entries[0].value).toBe('#10B981');
    expect(parsed.entries[0].comment).toBe('Brand color');
    expect(parsed.entries[1].value).toBe('a#b');

    expect(extractReferencedEnvKeys(null, null)).toEqual([]);

    const envFile = generateEnvLocalBoilerplate(
      [{ key: 'FOO', value: 'bar\nEVIL=1', comment: 'line1\nEVIL=2', type: { typeId: 'string' } }],
      'acme/demo'
    );
    expect(envFile).not.toContain('\nEVIL=');
  });

  it('detectProject and setup-guides support npm-shrinkwrap, LICENCE.*, and all Docker filenames', () => {
    const detection = detectProject([
      { name: 'package.json', type: 'file' },
      { name: 'npm-shrinkwrap.json', type: 'file' },
      { name: 'LICENCE.txt', type: 'file' },
      { name: 'docker-compose.yaml', type: 'file' },
    ]);
    expect(detection.packageManager).toBe('npm');
    expect(detection.licenseFile).toBe('LICENCE.txt');
    expect(detection.hasDocker).toBe(true);

    const guides = generateSetupGuides({ detection, owner: 'Acme', repo: 'MyApp' });
    const composeGuide = guides.find((g) => g.title === 'Docker Compose');
    expect(composeGuide).toBeDefined();
    expect(composeGuide.command).toBe('docker compose up');

    const containerDetection = detectProject([{ name: 'Containerfile', type: 'file' }]);
    const containerGuides = generateSetupGuides({ detection: containerDetection, owner: 'Acme', repo: 'MyApp' });
    expect(containerGuides[0].command).toBe('docker build -t myapp .');
  });

  it('scanDependencies handles malformed dependency fields and prototype keys safely', () => {
    const result = scanDependencies({
      dependencies: ['not-an-object'],
      devDependencies: { toString: '1.0.0' },
      peerDependencies: 'invalid',
    });
    expect(result.hasManifest).toBe(true);
    expect(result.prodCount).toBe(0);
    expect(result.peerCount).toBe(0);
    expect(result.devCount).toBe(1);
  });

  it('DEMO_SNAPSHOT has diffDays=0 and live analyzeRepository("vitejs", "vite") does not silently return demo data when offline', async () => {
    expect(DEMO_SNAPSHOT.pulse.diffDays).toBe(0);
    const metrics = calculateComparisonMetrics(DEMO_SNAPSHOT, {
      owner: 'other',
      repo: 'pkg',
      metadata: { stargazers_count: 10, forks_count: 1, open_issues_count: 1 },
      pulse: { diffDays: 5, label: 'ACTIVE' },
      depData: { prodCount: 2 },
    });
    expect(metrics.daysA).toBe(0);
    expect(metrics.winnerVelocity).toBe('A');

    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Offline'));
    const liveRes = await analyzeRepository('vitejs', 'vite');
    expect(liveRes.ok).toBe(false);
    expect(liveRes.error.kind).toBe('network');
  });

  it('getRepoIssues filters out pull requests and calculatePulse clamps invalid/future dates', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify([
          { number: 1, title: 'Real issue', comments: 1, html_url: 'https://github.com/a/b/issues/1' },
          { number: 2, title: 'Actually a PR', comments: 0, html_url: 'https://github.com/a/b/pull/2', pull_request: {} },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const issuesRes = await getRepoIssues('acme', 'demo', { perPage: 4 });
    expect(issuesRes.ok).toBe(true);
    expect(issuesRes.data.length).toBe(1);
    expect(issuesRes.data[0].number).toBe(1);

    const futurePulse = calculatePulse({ pushed_at: new Date(Date.now() + 86400 * 1000).toISOString() });
    expect(futurePulse.diffDays).toBe(0);
    const invalidPulse = calculatePulse({ pushed_at: 'not-a-date' });
    expect(invalidPulse.diffDays).toBe(999);
  });

  it('normalizeApiError classifies 401 as forbidden, guards NaN rate headers, and renders PAT button', () => {
    const err401 = normalizeApiError(new Response('Bad credentials', { status: 401 }));
    expect(err401.kind).toBe('forbidden');
    expect(err401.status).toBe(401);

    const prevRemaining = sessionRateLimit.remaining;
    recordRateLimitHeaders(new Headers({ 'x-ratelimit-remaining': 'not-a-num' }));
    expect(Number.isNaN(sessionRateLimit.remaining)).toBe(false);
    sessionRateLimit.remaining = prevRemaining;

    const container = document.createElement('div');
    renderErrorState(container, { error: err401, onReset: () => {} });
    expect(container.querySelector('#btn-error-configure-pat')).not.toBeNull();
  });

  it('renderFiles filters only root entries and permits retrying failed folder expansions', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('Transient failure'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ name: 'app.js', type: 'file', path: 'src/app.js', size: 120 }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );

    const container = document.createElement('div');
    renderFiles(container, {
      entries: [
        { name: 'src', type: 'dir', path: 'src' },
        { name: 'README.md', type: 'file', path: 'README.md', size: 500 },
      ],
      owner: 'acme',
      repo: 'demo',
      defaultBranch: 'main',
    });

    const toggle = container.querySelector('.folder-tree-toggle');
    // 1st click: fails
    toggle.click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Could not load folder');
    });

    // Collapse & expand again: retries and succeeds
    toggle.click();
    toggle.click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain('app.js');
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Filter to 'src' -> count must be '1 / 2 NODES', NOT counting child 'app.js'
    const searchInput = container.querySelector('.matrix-search-input');
    searchInput.value = 'src';
    searchInput.dispatchEvent(new Event('input'));
    expect(container.textContent).toContain('1 of 2 shown');
  });

  it('index.html adheres to strict CSP (no inline onload script handlers)', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf-8');
    expect(html).not.toMatch(/\sonload\s*=/i);
  });

  it('renderResults defers live issues fetch until Contribute tab is opened and supports ArrowRight tab nav', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify([{ number: 99, title: 'Good bug', comments: 0, html_url: 'https://github.com/a/b/issues/99' }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    const container = document.createElement('div');
    renderResults(container, {
      data: { ...DEMO_SNAPSHOT, owner: 'acme', repo: 'demo', isDemo: false },
      onChangeRepo: () => {},
      onCompare: () => {},
    });

    // No eager /issues API request on initial Overview render
    expect(fetchSpy).not.toHaveBeenCalled();

    // ArrowRight moves focus & activates Architecture tab (step 2 of developer journey)
    const tabOverview = container.querySelector('#tab-overview');
    tabOverview.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(container.querySelector('#tab-architecture').classList.contains('active')).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Opening Contribute tab triggers the lazy issues fetch
    container.querySelector('#tab-contribute').click();
    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain('#99 Good bug');
    });
  });

  it('main.js preserves deep-link #setup on boot and handles popstate without pushState', async () => {
    vi.resetModules();
    document.body.innerHTML = `
      <header>
        <a id="brand-home-link" href="/"></a>
        <button id="header-rate-telemetry"><span id="telemetry-rate-remaining"></span><span id="telemetry-rate-reset"></span><span id="telemetry-token-status"></span></button>
        <button id="header-btn-search"></button><button id="header-btn-palette"></button><button id="header-btn-esc"></button>
      </header>
      <main id="app"></main>
      <dialog id="token-dialog"><div class="modal-body"><input id="input-pat-token" /></div><button id="btn-close-dialog"></button><button id="btn-save-token"></button><button id="btn-clear-token"></button></dialog>
    `;

    window.history.replaceState({}, '', '/?demo=1#setup');
    const pushSpy = vi.spyOn(window.history, 'pushState');

    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Offline'));

    await import('../src/main.js');

    await vi.waitFor(() => {
      const setupTab = document.getElementById('tab-setup');
      expect(setupTab).not.toBeNull();
      expect(setupTab.classList.contains('active')).toBe(true);
    });
    expect(pushSpy).not.toHaveBeenCalled();

    // Simulate popstate back to landing URL '/'
    window.history.replaceState({}, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(document.getElementById('repo-url-input')).not.toBeNull();
    expect(pushSpy).not.toHaveBeenCalled();
  });
});

describe('Independent Post-Implementation Verification Regressions', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    window.location.hash = '';
    clearApiCache();
    clearEphemeralToken();
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('renderReadme rewrites relative markdown links/images without DOMPurify stripping them and strips style/svg/protocol-relative payloads', () => {
    const container = document.createElement('div');
    const md = [
      '[Docs](docs/contributing.md)',
      '![Logo](./assets/logo.png)',
      '<a href="//evil.com/phish">Phish</a>',
      '<div style="position:fixed;inset:0;background:#000">Overlay</div>',
      '<svg onload="alert(1)"><circle r="5"/></svg>',
    ].join('\n\n');

    renderReadme(container, { readmeText: md, owner: 'vitejs', repo: 'vite', defaultBranch: 'main' });
    const html = container.querySelector('.markdown-body').innerHTML;

    expect(html).toContain('https://github.com/vitejs/vite/blob/main/docs/contributing.md');
    expect(html).toContain('https://raw.githubusercontent.com/vitejs/vite/main/assets/logo.png');
    expect(html).not.toContain('//evil.com');
    expect(html).not.toContain('position:fixed');
    expect(html).not.toContain('<svg');
  });

  it('githubFetch blocks encoded backslash/double-encoded traversal, control chars, and classifies malformed 200 JSON as invalid-response', async () => {
    const blockedEndpoints = [
      '/repos/acme/demo/contents/%2e%2e%5csecret',
      '/repos/acme/demo/contents/..%5csecret',
      '/repos/acme/demo/contents/%252e%252e/secret',
      '/%2f/evil.com',
      '/repos/acme/demo\n/contents',
    ];
    for (const ep of blockedEndpoints) {
      const res = await githubFetch(ep, { bypassCache: true });
      expect(res.ok).toBe(false);
      expect(res.error.kind).toBe('invalid-response');
    }

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('{bad-json', { status: 200, headers: { 'content-type': 'application/json' } })
    );
    const badJson = await githubFetch('/repos/acme/badjson', { bypassCache: true });
    expect(badJson.ok).toBe(false);
    expect(badJson.error.kind).toBe('invalid-response');
  });

  it('githubFetch does not re-populate memory cache if token is cleared mid-flight', async () => {
    setEphemeralToken('ghp_inflight_token');
    let resolveFetch;
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        })
    );

    const pending = githubFetch('/repos/acme/inflight', { bypassCache: true });
    clearEphemeralToken();
    resolveFetch(
      new Response(JSON.stringify({ id: 9, full_name: 'acme/inflight', private: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    await pending;

    expect(JSON.stringify(localStorage)).not.toContain('inflight');
  });

  it('calculateComparisonMetrics and generateHtmlDossier neutralize malformed numeric fields', () => {
    const malicious = {
      ...DEMO_SNAPSHOT,
      metadata: {
        ...DEMO_SNAPSHOT.metadata,
        stargazers_count: '<img src=x onerror=alert(1)>',
        forks_count: '<script>alert(1)</script>',
      },
    };
    const metrics = calculateComparisonMetrics(malicious, DEMO_SNAPSHOT);
    expect(metrics.starsA).toBe(0);
    expect(metrics.forksA).toBe(0);

    const dossier = generateHtmlDossier(malicious);
    expect(dossier).not.toContain('<img src=x onerror=alert(1)>');
    expect(dossier).not.toContain('<script>alert(1)</script>');
  });

  it('main.js popstate re-renders repo when navigating forward from landing back to the same target and handles non-array recentRepos', async () => {
    vi.resetModules();
    localStorage.setItem('repology_recent_repos', '{"not":"an-array"}');
    document.body.innerHTML = `
      <header>
        <a id="brand-home-link" href="/"></a>
        <button id="header-rate-telemetry"><span id="telemetry-rate-remaining"></span><span id="telemetry-rate-reset"></span><span id="telemetry-token-status"></span></button>
        <button id="header-btn-search"></button><button id="header-btn-palette"></button><button id="header-btn-esc"></button>
      </header>
      <main id="app"></main>
      <dialog id="token-dialog"><div class="modal-body"><input id="input-pat-token" /></div><button id="btn-close-dialog"></button><button id="btn-save-token"></button><button id="btn-clear-token"></button></dialog>
    `;

    vi.spyOn(globalThis, 'fetch').mockImplementation(withAnalyzeApiBridge((url) => {
      const u = String(url);
      if (u.endsWith('/rate_limit')) {
        return Promise.resolve(new Response(JSON.stringify({ resources: { core: { remaining: 60, limit: 60, reset: 1999999999 } } }), { status: 200 }));
      }
      if (u.endsWith('/repos/acme/tool')) {
        return Promise.resolve(new Response(JSON.stringify({ name: 'tool', full_name: 'acme/tool', owner: { login: 'acme' }, private: false, default_branch: 'main', stargazers_count: 5, forks_count: 1, open_issues_count: 0, pushed_at: new Date().toISOString() }), { status: 200 }));
      }
      if (u.includes('/contents')) {
        return Promise.resolve(new Response(JSON.stringify([{ name: 'README.md', path: 'README.md', type: 'file', size: 20 }]), { status: 200 }));
      }
      if (u.includes('/readme')) {
        return Promise.resolve(new Response('# Tool\n\nA helpful tool.', { status: 200 }));
      }
      if (u.includes('/languages')) {
        return Promise.resolve(new Response(JSON.stringify({ JavaScript: 100 }), { status: 200 }));
      }
      if (u.includes('/git/trees/')) {
        return Promise.resolve(new Response(JSON.stringify({ tree: [{ path: 'README.md', type: 'blob' }], truncated: false }), { status: 200 }));
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    }));

    window.history.replaceState({}, '', '/?target=acme/tool#setup');
    const mod = await import('../src/main.js');
    expect(mod.getRecentRepos()).toEqual([]);

    await vi.waitFor(() => {
      expect(document.getElementById('tab-setup')?.classList.contains('active')).toBe(true);
    });

    // Navigate Back to '/'
    window.history.replaceState({}, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(document.getElementById('repo-url-input')).not.toBeNull();

    // Navigate Forward back to '/?target=acme/tool#setup'
    window.history.replaceState({}, '', '/?target=acme/tool#setup');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.waitFor(() => {
      const setupTab = document.getElementById('tab-setup');
      expect(setupTab).not.toBeNull();
      expect(setupTab.classList.contains('active')).toBe(true);
    });
  });
});
