import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { withAnalyzeApiBridge } from './helpers/mock-analyze-api.js';
import {
  clearApiCache,
  clearEphemeralToken,
  setEphemeralToken,
  cancelScheduledRateLimitRecovery,
  recordRateLimitHeaders,
  sessionRateLimit,
  formatResetTime,
} from '../src/services/github-api.js';
import {
  analyzeRepository,
  clearAnalysisSnapshots,
  getCachedAnalysis,
  listCachedAnalyses,
  recordCachedIssues,
  generateMarkdownReport,
  generateJsonReport,
} from '../src/services/repository-service.js';
import { renderErrorState } from '../src/ui/render-states.js';
import { renderResults } from '../src/ui/render-results.js';
import { renderContribute } from '../src/ui/render-contribute.js';
import { renderArchitecture } from '../src/ui/render-architecture.js';
import { renderSetup } from '../src/ui/render-setup.js';
import { renderDependencies } from '../src/ui/render-dependencies.js';
import { renderEnv } from '../src/ui/render-env.js';
import { renderFiles } from '../src/ui/render-files.js';

function makeJsonResponse(body, status = 200, headersMap = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      ...headersMap,
    },
  });
}

function makeTextResponse(text, status = 200, headersMap = {}) {
  return new Response(text, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      ...headersMap,
    },
  });
}

function buildCoreShellMarkup() {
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
    <main id="app" class="main-content" role="main" aria-live="polite"></main>
    <dialog id="token-dialog">
      <div class="modal-body">
        <div id="token-dialog-quota" class="token-quota-box" aria-live="polite"></div>
        <div class="token-input-wrapper">
          <input id="input-pat-token" type="password" />
        </div>
      </div>
      <button type="button" id="btn-close-dialog">CLOSE</button>
      <button type="button" id="btn-clear-token">CLEAR</button>
      <button type="button" id="btn-save-token">SAVE</button>
    </dialog>
  `;
}

function mockRepoFetchHandler({
  owner = 'acme',
  repo = 'widget',
  primaryResetEpoch,
  remaining = 55,
  treeTruncated = false,
  failTreeStatus = null,
} = {}) {
  const pkgJson = {
    name: `${owner}-${repo}`,
    version: '1.2.0',
    main: 'src/index.js',
    scripts: {
      dev: 'vite',
      build: 'vite build',
      test: 'vitest run',
    },
    dependencies: {
      marked: '^12.0.0',
    },
    devDependencies: {
      vitest: '^3.2.0',
    },
  };

  const readmeText = [
    `# ${repo}`,
    '',
    'A public toolkit for telemetry processing.',
    '',
    '## Installation',
    '',
    '```bash',
    'npm install',
    '```',
    '',
    '## Development',
    '',
    '```bash',
    'npm run dev',
    'npm test',
    '```',
  ].join('\n');

  const envExampleText = 'API_BASE_URL=https://example.invalid\nPUBLIC_APP_NAME=widget\n';

  return vi.fn(async (url) => {
    const u = String(url);
    const hdrs = {
      'x-ratelimit-limit': '60',
      'x-ratelimit-remaining': String(remaining),
      'x-ratelimit-reset': String(primaryResetEpoch),
      etag: `"etag-${u.length}"`,
    };

    if (u.endsWith('/rate_limit')) {
      return makeJsonResponse(
        { resources: { core: { limit: 60, remaining, reset: primaryResetEpoch } } },
        200,
        hdrs
      );
    }
    if (u.endsWith(`/repos/${owner}/${repo}`)) {
      return makeJsonResponse(
        {
          id: 101,
          name: repo,
          full_name: `${owner}/${repo}`,
          private: false,
          default_branch: 'main',
          stargazers_count: 1200,
          forks_count: 140,
          open_issues_count: 18,
          language: 'JavaScript',
          description: 'Telemetry toolkit repository',
          license: { spdx_id: 'MIT' },
          has_issues: true,
          pushed_at: new Date().toISOString(),
        },
        200,
        hdrs
      );
    }
    if (u.includes('/git/trees/')) {
      if (failTreeStatus) {
        return makeJsonResponse({ message: 'Git tree temporarily unavailable' }, failTreeStatus, hdrs);
      }
      return makeJsonResponse(
        {
          truncated: treeTruncated,
          tree: [
            { path: 'README.md', type: 'blob', size: readmeText.length },
            { path: 'package.json', type: 'blob', size: 220 },
            { path: '.env.example', type: 'blob', size: envExampleText.length },
            { path: '.github/workflows/ci.yml', type: 'blob', size: 150 },
            { path: 'src', type: 'tree', size: 0 },
            { path: 'src/index.js', type: 'blob', size: 300 },
            { path: 'src/utils/format.js', type: 'blob', size: 120 },
          ],
        },
        200,
        hdrs
      );
    }
    if (u.includes(`/repos/${owner}/${repo}/contents?`)) {
      return makeJsonResponse(
        [
          { name: 'README.md', path: 'README.md', type: 'file', size: readmeText.length },
          { name: 'package.json', path: 'package.json', type: 'file', size: 220 },
          { name: '.env.example', path: '.env.example', type: 'file', size: envExampleText.length },
          { name: 'src', path: 'src', type: 'dir', size: 0 },
        ],
        200,
        hdrs
      );
    }
    if (u.includes('/readme')) {
      return makeTextResponse(readmeText, 200, hdrs);
    }
    if (u.includes('/contents/package.json')) {
      return makeTextResponse(JSON.stringify(pkgJson), 200, hdrs);
    }
    if (u.includes('/contents/.env.example')) {
      return makeTextResponse(envExampleText, 200, hdrs);
    }
    if (u.includes('/contents/.github/workflows/ci.yml')) {
      return makeTextResponse(
        'name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm install\n      - run: npm test\n',
        200,
        hdrs
      );
    }
    if (u.includes('/languages')) {
      return makeJsonResponse({ JavaScript: 12000, CSS: 2000 }, 200, hdrs);
    }
    if (u.includes('/contributors')) {
      return makeJsonResponse([{ login: 'alice', contributions: 42 }], 200, hdrs);
    }
    if (u.includes('/commits')) {
      return makeJsonResponse(
        [{ sha: 'abc1234', commit: { message: 'feat: initial commit', author: { name: 'Alice', date: new Date().toISOString() } } }],
        200,
        hdrs
      );
    }
    if (u.includes('/issues?')) {
      return makeJsonResponse(
        [{ number: 7, title: 'Improve rate limit banner docs', comments: 2, html_url: `https://github.com/${owner}/${repo}/issues/7` }],
        200,
        hdrs
      );
    }
    return makeJsonResponse({ message: 'Not Found' }, 404, hdrs);
  });
}

describe('Phase A — Graceful Rate-Limit UX & Trust', () => {
  const BASE_NOW_MS = Date.UTC(2026, 6, 1, 10, 0, 0);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BASE_NOW_MS);
    localStorage.clear();
    sessionStorage.clear();
    clearApiCache();
    clearAnalysisSnapshots();
    clearEphemeralToken();
    cancelScheduledRateLimitRecovery({ invalidateInFlight: true });
    vi.restoreAllMocks();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    if (typeof globalThis.__repologyMainCleanup === 'function') {
      globalThis.__repologyMainCleanup();
    }
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('Req 1: renders distinct primary quota exhaustion vs secondary Retry-After cooldown without confusing them', () => {
    const primaryResetEpoch = Math.floor(BASE_NOW_MS / 1000) + 1800; // +30m
    const primaryClock = formatResetTime(primaryResetEpoch);
    const host = document.createElement('div');

    renderErrorState(host, {
      error: {
        kind: 'rate-limit',
        limitType: 'primary',
        status: 403,
        message: 'API rate limit exceeded',
        rateLimitLimit: 60,
        rateLimitRemaining: 0,
        rateLimitReset: primaryResetEpoch,
        primaryResetEpoch,
        primaryResetFormatted: primaryClock,
        hasCustomToken: false,
      },
      onRetry: vi.fn(),
      onReset: vi.fn(),
      onLoadDemo: vi.fn(),
    });

    expect(host.textContent).toContain('GITHUB API QUOTA EXHAUSTED');
    expect(host.textContent).toContain('[403_IP_RATE_LIMIT_EXCEEDED]');
    expect(host.textContent).toContain('0/60 requests');
    expect(host.textContent).toContain(`~${primaryClock}`);
    expect(host.querySelector('[data-rate-limit-countdown="primary"]')?.textContent).toBe('30m 00s');
    expect(host.querySelector('#btn-error-configure-pat')).not.toBeNull();
    expect(host.querySelector('#btn-error-retry-stream')).toBeNull();

    // Token exhausted differentiates PAT vs IP quota
    renderErrorState(host, {
      error: {
        kind: 'rate-limit',
        limitType: 'primary',
        status: 403,
        message: 'Token rate limit exceeded',
        rateLimitLimit: 5000,
        rateLimitRemaining: 0,
        rateLimitReset: primaryResetEpoch,
        primaryResetEpoch,
        primaryResetFormatted: primaryClock,
        hasCustomToken: true,
      },
      onRetry: vi.fn(),
    });
    expect(host.textContent).toContain('[403_TOKEN_RATE_LIMIT_EXCEEDED]');
    expect(host.textContent).toContain('0/5000 requests');

    // Secondary limit shows actual Retry-After cooldown & primary headroom separately, never showing primary clock as secondary cooldown
    const secondaryEpoch = Math.floor(BASE_NOW_MS / 1000) + 45;
    renderErrorState(host, {
      error: {
        kind: 'rate-limit',
        limitType: 'secondary',
        status: 429,
        message: 'You have exceeded a secondary rate limit',
        retryAfterSeconds: 45,
        secondaryResetEpoch: secondaryEpoch,
        rateLimitLimit: 60,
        rateLimitRemaining: 58,
        rateLimitReset: null,
        primaryResetEpoch,
        primaryResetFormatted: primaryClock,
      },
      onRetry: vi.fn(),
    });

    expect(host.textContent).toContain('GITHUB SECONDARY RATE-LIMIT COOLDOWN');
    expect(host.textContent).toContain('[429_SECONDARY_RATE_LIMIT]');
    expect(host.textContent).toContain('RETRY_AFTER_COOLDOWN: 45s');
    expect(host.querySelector('[data-rate-limit-countdown="secondary"]')?.textContent).toBe('45s');
    expect(host.textContent).toContain('PRIMARY_QUOTA_HEADROOM: 58/60');
    expect(host.textContent).not.toContain(primaryClock);
    expect(host.querySelector('#btn-error-configure-pat')).toBeNull();
    expect(host.querySelector('#btn-error-retry-stream')).not.toBeNull();

    // Missing Retry-After is explicitly reported rather than invented
    renderErrorState(host, {
      error: {
        kind: 'rate-limit',
        limitType: 'secondary',
        status: 403,
        message: 'Abuse detection triggered',
        retryAfterSeconds: null,
        secondaryResetEpoch: null,
        rateLimitLimit: 60,
        rateLimitRemaining: 57,
      },
      onRetry: vi.fn(),
    });
    expect(host.textContent).toContain('NOT_PROVIDED_BY_GITHUB');
    expect(host.textContent).toContain('[403_SECONDARY_RATE_LIMIT]');
  });

  it('Req 2: preserves loaded analysis cache across rate-limit failures and never presents stale issues as confirmed open', async () => {
    const primaryResetEpoch = Math.floor(BASE_NOW_MS / 1000) + 900;
    const primaryClock = formatResetTime(primaryResetEpoch);
    const fetchMock = mockRepoFetchHandler({
      owner: 'acme',
      repo: 'widget',
      primaryResetEpoch,
      remaining: 55,
    });
    globalThis.fetch = withAnalyzeApiBridge(fetchMock);

    // Step 1: Load and analyze acme/widget successfully (using PAT path to exercise browser sessionRateLimit banner lockout)
    setEphemeralToken('ghp_req2_browser_pat_00000000000000001');
    const liveRes = await analyzeRepository('acme', 'widget');
    expect(liveRes.ok).toBe(true);
    expect(listCachedAnalyses().map((e) => e.fullName)).toContain('acme/widget');
    recordCachedIssues('acme', 'widget', [
      { number: 7, title: 'Improve rate limit banner docs', comments: 2, html_url: 'https://github.com/acme/widget/issues/7' },
    ], BASE_NOW_MS);

    // Step 2: Simulate GitHub API primary quota exhaustion for subsequent refresh & another repo
    globalThis.fetch = withAnalyzeApiBridge(vi.fn(async () =>
      makeJsonResponse({ message: 'API rate limit exceeded' }, 403, {
        'x-ratelimit-limit': '60',
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(primaryResetEpoch),
      })
    ));

    const otherFail = await analyzeRepository('other', 'project');
    expect(otherFail.ok).toBe(false);
    expect(otherFail.error.kind).toBe('rate-limit');
    expect(otherFail.error.primaryResetFormatted).toBe(primaryClock);

    // Rate-limit error state exposes preserved cached analyses so user can still open acme/widget
    const errHost = document.createElement('div');
    let reopened = null;
    renderErrorState(errHost, {
      error: otherFail.error,
      onRetry: vi.fn(),
      cachedAnalyses: listCachedAnalyses(),
      onOpenCachedAnalysis: (o, r) => {
        reopened = getCachedAnalysis(o, r);
      },
    });
    const preservedBtn = errHost.querySelector('[data-cached-repo="acme/widget"]');
    expect(preservedBtn).not.toBeNull();
    preservedBtn.click();
    expect(reopened?.fullName).toBe('acme/widget');

    // Force-refreshing acme/widget during rate-limit preserves its cached analysis with staleError
    const staleRefresh = await analyzeRepository('acme', 'widget', undefined, { forceRefresh: true });
    expect(staleRefresh.ok).toBe(false);
    expect(staleRefresh.error.kind).toBe('rate-limit');
    expect(staleRefresh.cachedAnalysis?.isStaleCache).toBe(true);
    expect(staleRefresh.cachedAnalysis?.cachedIssues?.items?.length).toBe(1);

    const resultsHost = document.createElement('div');
    const retrySpy = vi.fn();
    renderResults(resultsHost, {
      data: staleRefresh.cachedAnalysis,
      staleError: staleRefresh.error,
      onChangeRepo: vi.fn(),
      onRetryRefresh: retrySpy,
    });

    const banner = resultsHost.querySelector('.cached-analysis-banner');
    expect(banner).not.toBeNull();
    expect(banner.textContent).toContain('[STALE_CACHE // LIVE_BLOCKED]');
    expect(banner.textContent).toContain(`Primary reset at ~${primaryClock}`);
    const retryBtn = resultsHost.querySelector('#btn-cached-retry-refresh');
    expect(retryBtn.disabled).toBe(true);

    // Trigger automatic recovery on banner
    sessionRateLimit.isLimited = false;
    banner.__onRateLimitRecovered?.();
    expect(banner.textContent).toContain('[QUOTA_RECOVERED // READY]');
    expect(retryBtn.disabled).toBe(false);
    retryBtn.click();
    expect(retrySpy).toHaveBeenCalledTimes(1);

    // Contribute tab must NOT label cached/stale issues as confirmed open
    const contributeHost = document.createElement('div');
    renderContribute(contributeHost, {
      owner: 'acme',
      repo: 'widget',
      metadata: staleRefresh.cachedAnalysis.metadata,
      detection: staleRefresh.cachedAnalysis.detection,
      isCacheHit: true,
      isStaleCache: true,
      fetchedAt: staleRefresh.cachedAnalysis.fetchedAt,
      cachedIssues: staleRefresh.cachedAnalysis.cachedIssues,
    });
    expect(contributeHost.textContent).toContain('ISSUES_&_PRS (CACHED)');
    expect(contributeHost.textContent).toContain('AT_LAST_FETCH (UNCONFIRMED)');
    expect(contributeHost.textContent).toContain('NOT CONFIRMED CURRENTLY OPEN');
    expect(contributeHost.textContent).not.toContain('LIVE_GOOD_FIRST_ISSUES');
    expect(contributeHost.querySelector('#btn-retry-issues')?.textContent).toContain('REFRESH_LIVE_ISSUES');

    // Exports include honest stale cache metadata
    const md = generateMarkdownReport(staleRefresh.cachedAnalysis);
    const json = JSON.parse(generateJsonReport(staleRefresh.cachedAnalysis));
    expect(md).toContain('Cached analysis (last fetched');
    expect(md).toContain('Status may have changed since fetch.');
    expect(json.provenance.isStaleCache).toBe(true);
    expect(json.provenance.liveIssuesConfirmed).toBe(false);
  });

  it('Req 3: synchronizes header remaining/limit + reset time and modal quota without adding polling intervals', async () => {
    document.body.innerHTML = buildCoreShellMarkup();
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const resetEpoch = Math.floor(BASE_NOW_MS / 1000) + 150;

    globalThis.fetch = vi.fn(async (url) => {
      if (String(url).endsWith('/rate_limit')) {
        return makeJsonResponse(
          { resources: { core: { limit: 60, remaining: 42, reset: resetEpoch } } },
          200,
          {
            'x-ratelimit-limit': '60',
            'x-ratelimit-remaining': '42',
            'x-ratelimit-reset': String(resetEpoch),
          }
        );
      }
      return makeJsonResponse({}, 404);
    });

    vi.resetModules();
    const ghFresh = await import('../src/services/github-api.js');
    await import('../src/main.js');
    await vi.advanceTimersByTimeAsync(10);

    // Exactly 1 ticker interval allowed (no new polling intervals)
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);

    const remainingEl = document.getElementById('telemetry-rate-remaining');
    const resetEl = document.getElementById('telemetry-rate-reset');
    const dialogQuotaEl = document.getElementById('token-dialog-quota');
    const expectedClock = ghFresh.formatResetTime(resetEpoch);

    expect(remainingEl.textContent).toBe('42/60');
    expect(resetEl.textContent).toBe(`2m 30s (${expectedClock})`);
    expect(resetEl.textContent).not.toBe('60/HR');
    expect(dialogQuotaEl.textContent).toContain('42/60 requests remaining');
    expect(dialogQuotaEl.textContent).toContain(expectedClock);

    // Secondary cooldown updates header reset text separately without erasing primary quota count
    ghFresh.recordRateLimitHeaders(
      new Headers({
        'x-ratelimit-limit': '60',
        'x-ratelimit-remaining': '41',
        'x-ratelimit-reset': String(resetEpoch),
        'retry-after': '30',
      }),
      {
        status: 429,
        apiMessage: 'You have exceeded a secondary rate limit',
        nowMs: BASE_NOW_MS,
      }
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(remainingEl.textContent).toBe('41/60');
    expect(resetEl.textContent).toMatch(/^RETRY (29|30)s$/);
    expect(dialogQuotaEl.textContent).toContain('SECONDARY_RETRY_AFTER');
    expect(dialogQuotaEl.textContent).toContain(expectedClock);
  });

  it('Req 4: separates parsed facts from inferred summaries with supporting file/README links and zero fabricated verification claims', async () => {
    const resetEpoch = Math.floor(BASE_NOW_MS / 1000) + 1200;
    globalThis.fetch = withAnalyzeApiBridge(mockRepoFetchHandler({
      owner: 'acme',
      repo: 'widget',
      primaryResetEpoch: resetEpoch,
      remaining: 50,
    }));

    const res = await analyzeRepository('acme', 'widget');
    expect(res.ok).toBe(true);
    const data = res.data;

    // Provenance model assertions: parsed overview vs inferred projectType, linked entryPoint & supporting evidence
    expect(data.explainer.provenance.overview.kind).toBe('parsed');
    expect(data.explainer.provenance.overview.url).toContain('README.md');
    expect(data.explainer.provenance.projectType.kind).toBe('inferred');
    expect(data.explainer.provenance.projectType.links.some((l) => l.label === 'package.json')).toBe(true);
    expect(data.explainer.provenance.entryPoint.kind).toBe('parsed');
    expect(data.explainer.provenance.entryPoint.url).toContain('package.json');
    expect(data.explainer.entryPoint.url).toContain('src/index.js');
    expect(data.explainer.architecture.confidenceBreakdown.evidenceLinks.some((l) => l.label === 'package.json')).toBe(true);
    expect(
      data.setupGuides.some((g) => g.provenance === 'parsed' && g.sourceUrl?.includes('package.json'))
    ).toBe(true);
    expect(
      data.setupGuides.some((g) => g.crossCheckLinks?.some((l) => l.url.includes('README.md#')))
    ).toBe(true);

    // Setup tab: links package.json / README section / CI workflow, and avoids [VERIFIED]
    const setupHost = document.createElement('div');
    renderSetup(setupHost, {
      guides: data.setupGuides,
      isPartial: data.isPartial,
      isEmptyRepo: data.isEmptyRepo,
    });
    expect(setupHost.textContent).toContain('STATIC_ONLY // NEVER_EXECUTED');
    expect(setupHost.textContent).not.toContain('[VERIFIED]');
    expect(setupHost.textContent).toContain('[PARSED_FACT]');
    expect(setupHost.querySelector('a.provenance-link[href*="package.json"]')).not.toBeNull();
    expect(setupHost.querySelector('a.provenance-link[href*="README.md#"]')).not.toBeNull();
    expect(setupHost.querySelector('a.provenance-link[href*=".github/workflows/ci.yml"]')).not.toBeNull();

    // Dependencies tab: distinguishes parsed manifest vs inferred signatures
    const depsHost = document.createElement('div');
    renderDependencies(depsHost, {
      depData: data.depData,
      owner: 'acme',
      repo: 'widget',
      defaultBranch: 'main',
    });
    expect(depsHost.textContent).toContain('[PARSED_FACT]');
    expect(depsHost.textContent).toContain('[INFERRED]');
    expect(depsHost.querySelector('a.provenance-link[href*="package.json"]')).not.toBeNull();

    // Env tab: uses PARSED_TEMPLATE for .env.example and INFERRED_FROM_REFS when inferred (never TEMPLATE_VERIFIED)
    const envParsedHost = document.createElement('div');
    renderEnv(envParsedHost, { envData: data.envData, owner: 'acme', repo: 'widget', defaultBranch: 'main' });
    expect(envParsedHost.textContent).toContain('[PARSED_FROM: .env.example]');
    expect(envParsedHost.textContent).toContain('PARSED_TEMPLATE');
    expect(envParsedHost.textContent).not.toContain('TEMPLATE_VERIFIED');
    expect(envParsedHost.querySelector('a.provenance-link[href*=".env.example"]')).not.toBeNull();

    const envInferredHost = document.createElement('div');
    renderEnv(envInferredHost, {
      envData: {
        hasEnvFile: false,
        isInferred: true,
        totalCount: 1,
        secretCount: 0,
        sourceFiles: ['package.json', 'README.md'],
        entries: [{ key: 'PORT', defaultValue: '', type: 'PORT', isSecret: false, description: 'Server port', sources: ['README.md'] }],
      },
      owner: 'acme',
      repo: 'widget',
      defaultBranch: 'main',
    });
    expect(envInferredHost.textContent).toContain('[INFERRED_FROM_REFS]');
    expect(envInferredHost.textContent).not.toContain('TEMPLATE_VERIFIED');
    expect(envInferredHost.querySelector('a.provenance-link[href*="README.md"]')).not.toBeNull();

    // Architecture & Overview: distinct parsed vs inferred sections and linked supporting paths
    const archHost = document.createElement('div');
    renderArchitecture(archHost, {
      architecture: data.explainer.architecture,
      owner: 'acme',
      repo: 'widget',
      defaultBranch: 'main',
    });
    expect(archHost.textContent).toContain('INFERRED_MODULE_FLOW // PATH_HEURISTIC');
    expect(archHost.querySelector('a[href*="src/index.js"]')).not.toBeNull();

    const overviewHost = document.createElement('div');
    renderResults(overviewHost, { data, onChangeRepo: vi.fn() });
    expect(overviewHost.textContent).toContain('[PARSED_FACT]');
    expect(overviewHost.textContent).toContain('[INFERRED_CLASSIFICATION]');
    expect(overviewHost.textContent).toContain('SUPPORTING_FILES:');
    expect(overviewHost.querySelector('a.provenance-link[href*="README.md"]')).not.toBeNull();
  });

  it('Req 5: presents distinct states for rate limit, network failure/timeout, invalid repo, private repo, unavailable API, and incomplete tree', async () => {
    const cases = [
      { error: { kind: 'rate-limit', limitType: 'primary', status: 403, message: 'Rate limit exceeded' }, badge: '[403_IP_RATE_LIMIT_EXCEEDED]' },
      { error: { kind: 'network', status: 0, message: 'Failed to fetch' }, badge: '[NET_CONNECTION_FAILURE]' },
      { error: { kind: 'network', isTimeout: true, status: 0, message: 'Timed out' }, badge: '[NET_REQUEST_TIMEOUT]' },
      { error: { kind: 'invalid-repo', status: 400, message: 'Invalid repository format' }, badge: '[INVALID_REPOSITORY_INPUT]' },
      { error: { kind: 'private-repo', status: 403, message: 'Private repository blocked' }, badge: '[403_PRIVATE_REPOSITORY_UNSUPPORTED]' },
      { error: { kind: 'server', status: 503, message: 'Service Unavailable' }, badge: '[503_GITHUB_API_UNAVAILABLE]' },
    ];

    const seenBadges = new Set();
    const seenHeadlines = new Set();
    const host = document.createElement('div');
    for (const c of cases) {
      renderErrorState(host, { error: c.error, onRetry: vi.fn(), onReset: vi.fn(), onLoadDemo: vi.fn() });
      expect(host.textContent).toContain(c.badge);
      seenBadges.add(c.badge);
      seenHeadlines.add(host.querySelector('.error-headline')?.textContent);
    }
    expect(seenBadges.size).toBe(cases.length);
    expect(seenHeadlines.size).toBe(cases.length);

    // Incomplete repository tree states: truncated tree + git tree failure fallback
    const resetEpoch = Math.floor(BASE_NOW_MS / 1000) + 1200;
    globalThis.fetch = withAnalyzeApiBridge(mockRepoFetchHandler({
      owner: 'acme',
      repo: 'bigmono',
      primaryResetEpoch: resetEpoch,
      treeTruncated: true,
    }));
    const truncRes = await analyzeRepository('acme', 'bigmono');
    expect(truncRes.ok).toBe(true);
    expect(truncRes.data.isIncompleteTree).toBe(true);
    expect(truncRes.data.isPartial).toBe(true);

    const resultsHost = document.createElement('div');
    renderResults(resultsHost, { data: truncRes.data, onChangeRepo: vi.fn() });
    expect(resultsHost.textContent).toContain('[INCOMPLETE_TREE // TRUNCATED_BY_GITHUB]');

    globalThis.fetch = withAnalyzeApiBridge(mockRepoFetchHandler({
      owner: 'acme',
      repo: 'treefail',
      primaryResetEpoch: resetEpoch,
      failTreeStatus: 503,
    }));
    const treeFailRes = await analyzeRepository('acme', 'treefail');
    expect(treeFailRes.ok).toBe(true);
    expect(treeFailRes.data.isIncompleteTree).toBe(true);
    expect(treeFailRes.data.treeError?.kind).toBe('server');

    const filesHost = document.createElement('div');
    const retrySpy = vi.fn();
    renderFiles(filesHost, {
      entries: treeFailRes.data.contents,
      owner: 'acme',
      repo: 'treefail',
      defaultBranch: 'main',
      treeTruncated: false,
      treeError: treeFailRes.data.treeError,
      onRetryRefresh: retrySpy,
    });
    expect(filesHost.textContent).toContain('[INCOMPLETE_TREE // ROOT_ONLY]');
    expect(filesHost.textContent).toContain('4 / 4 NODES');
    const retryTreeBtn = filesHost.querySelector('#btn-retry-tree');
    expect(retryTreeBtn).not.toBeNull();
    retryTreeBtn.click();
    expect(retrySpy).toHaveBeenCalledTimes(1);

    // Total tree failure also shows distinct tree error state
    renderFiles(filesHost, {
      entries: [],
      owner: 'acme',
      repo: 'treefail',
      defaultBranch: 'main',
      error: { kind: 'server', status: 503, message: 'Tree endpoint unavailable' },
      onRetryRefresh: retrySpy,
    });
    expect(filesHost.textContent).toContain('[ERR_TREE_GITHUB_UNAVAILABLE]');
    expect(filesHost.textContent).toContain('Incomplete Repository Tree');
  });

  it('Req 1-3-5 Integration: preserves cached repo on refresh rate-limit, unlocks banner on PAT activation, and handles invalid deep-link', async () => {
    document.body.innerHTML = buildCoreShellMarkup();
    const resetEpoch = Math.floor(BASE_NOW_MS / 1000) + 600;
    const baseFetch = mockRepoFetchHandler({
      owner: 'acme',
      repo: 'widget',
      primaryResetEpoch: resetEpoch,
      remaining: 10,
    });
    let failMode = false;
    globalThis.fetch = withAnalyzeApiBridge(vi.fn(async (url, fetchInit) => {
      const u = String(url);
      const authHeader = fetchInit?.headers?.get?.('Authorization') || '';
      if (u.endsWith('/rate_limit')) {
        if (authHeader.startsWith('Bearer ')) {
          return makeJsonResponse(
            { resources: { core: { limit: 5000, remaining: 4999, reset: resetEpoch + 3000 } } },
            200,
            {
              'x-ratelimit-limit': '5000',
              'x-ratelimit-remaining': '4999',
              'x-ratelimit-reset': String(resetEpoch + 3000),
            }
          );
        }
        return makeJsonResponse(
          { resources: { core: { limit: 60, remaining: failMode ? 0 : 10, reset: resetEpoch } } },
          200,
          {
            'x-ratelimit-limit': '60',
            'x-ratelimit-remaining': String(failMode ? 0 : 10),
            'x-ratelimit-reset': String(resetEpoch),
          }
        );
      }
      if (failMode) {
        return makeJsonResponse({ message: 'API rate limit exceeded' }, 403, {
          'x-ratelimit-limit': '60',
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': String(resetEpoch),
        });
      }
      return baseFetch(url, fetchInit);
    }));

    vi.resetModules();
    const ghFresh = await import('../src/services/github-api.js');
    const repoFresh = await import('../src/services/repository-service.js');
    const mainFresh = await import('../src/main.js');
    await vi.advanceTimersByTimeAsync(10);

    ghFresh.setEphemeralToken('ghp_old_limited_pat_0000000000000001');
    await mainFresh.handleExplore('acme/widget');
    expect(document.getElementById('app').textContent).toContain('Telemetry toolkit repository');

    // Trigger rate-limit on forced refresh -> cached view preserved with stale banner
    failMode = true;
    await mainFresh.handleExplore('acme/widget', { pushHistory: false, forceRefresh: true });
    const appEl = document.getElementById('app');
    const banner = appEl.querySelector('.cached-analysis-banner[data-rate-limit-error="true"]');
    expect(banner).not.toBeNull();
    expect(banner.textContent).toContain('[STALE_CACHE // LIVE_BLOCKED]');
    const retryBtn = appEl.querySelector('#btn-cached-retry-refresh');
    expect(retryBtn.disabled).toBe(true);

    // Validating and activating a PAT synchronizes header & unlocks preserved banner retry
    const patRes = await ghFresh.activateValidatedToken('ghp_1234567890abcdef1234567890abcdef1234');
    expect(patRes.ok).toBe(true);
    expect(document.getElementById('telemetry-rate-remaining').textContent).toBe('4999/5000');
    expect(banner.textContent).toContain('[QUOTA_RECOVERED // READY]');
    expect(retryBtn.disabled).toBe(false);

    // Invalid deep-link target when landing input is not mounted shows distinct invalid-repo error card
    await mainFresh.handleExplore('not a valid repo input ///', { pushHistory: false });
    expect(appEl.textContent).toContain('[INVALID_REPOSITORY_INPUT]');

    ghFresh.clearEphemeralToken();
    ghFresh.clearApiCache();
    repoFresh.clearAnalysisSnapshots();
  });
});
