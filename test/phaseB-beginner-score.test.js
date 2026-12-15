import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { computeBeginnerFriendlinessScore, buildHubDiscoveryLinks } from '../src/core/beginner-score.js';
import { buildBeginnerScoreSection } from '../src/ui/render-beginner-score.js';
import { renderResults } from '../src/ui/render-results.js';
import {
  clearApiCache,
  clearEphemeralToken,
  cancelScheduledRateLimitRecovery,
} from '../src/services/github-api.js';
import { withAnalyzeApiBridge } from './helpers/mock-analyze-api.js';
import {
  analyzeRepository,
  clearAnalysisSnapshots,
  generateMarkdownReport,
  generateJsonReport,
} from '../src/services/repository-service.js';

function makeJsonResponse(body, status = 200, headersMap = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headersMap },
  });
}

function makeTextResponse(text, status = 200, headersMap = {}) {
  return new Response(text, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', ...headersMap },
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
        <div class="token-input-wrapper"><input id="input-pat-token" type="password" /></div>
      </div>
      <button type="button" id="btn-close-dialog">CLOSE</button>
      <button type="button" id="btn-clear-token">CLEAR</button>
      <button type="button" id="btn-save-token">SAVE</button>
    </dialog>
  `;
}

describe('Phase B — Transparent Beginner Friendliness Score', () => {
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

  it('computes consistent 10/10 scores with individual contributions, reasons, and supporting GitHub links', () => {
    const input = {
      owner: 'acme',
      repo: 'starter-kit',
      defaultBranch: 'main',
      metadata: { language: 'TypeScript', has_issues: true, open_issues_count: 12, homepage: 'https://starter.example.dev' },
      detection: {
        contributingFile: 'CONTRIBUTING.md',
        readmeFile: 'README.md',
        hasCi: true,
        ciWorkflowFiles: ['.github/workflows/ci.yml'],
      },
      contents: [
        { name: 'CONTRIBUTING.md', path: 'CONTRIBUTING.md', type: 'file' },
        { name: 'README.md', path: 'README.md', type: 'file' },
        { name: 'docs', path: 'docs', type: 'dir' },
        { name: '.github', path: '.github', type: 'dir' },
      ],
      treeEntries: [
        { path: 'CONTRIBUTING.md', type: 'blob' },
        { path: 'README.md', type: 'blob' },
        { path: 'docs', type: 'tree' },
        { path: 'docs/getting-started.md', type: 'blob' },
        { path: '.github/workflows/ci.yml', type: 'blob' },
      ],
      readmeText: '# Starter Kit\n\n## Overview\nFast toolkit.\n\n## Installation\n```bash\nnpm install\n```\n\n## Testing\n```bash\nnpm test\n```\n',
      ciWorkflow: { path: '.github/workflows/ci.yml', content: 'on: push\n' },
      issueScan: {
        status: 'loaded',
        items: [
          { number: 1, title: 'Docs fix', html_url: 'https://github.com/acme/starter-kit/issues/1' },
          { number: 2, title: 'Add test', html_url: 'https://github.com/acme/starter-kit/issues/2' },
        ],
      },
    };

    const scoreA = computeBeginnerFriendlinessScore(input);
    const scoreB = computeBeginnerFriendlinessScore(input);

    // Deterministic scoring consistency
    expect(scoreA).toEqual(scoreB);
    expect(scoreA.score).toBe(10);
    expect(scoreA.maxScore).toBe(10);
    expect(scoreA.evaluatedMax).toBe(10);
    expect(scoreA.unavailableMax).toBe(0);
    expect(scoreA.deductedPoints).toBe(0);
    expect(scoreA.tier).toBe('BEGINNER_READY');
    expect(scoreA.criteria).toHaveLength(5);

    for (const c of scoreA.criteria) {
      expect(c.points).toBe(2);
      expect(c.maxPoints).toBe(2);
      expect(c.status).toBe('passed');
      expect(c.evidenceLinks.length).toBeGreaterThan(0);
    }

    const card = buildBeginnerScoreSection(scoreA);
    expect(card.textContent).toContain('10 / 10');
    expect(card.textContent).toContain('[BEGINNER_READY]');
    expect(card.textContent).toContain('[PASS +2/2]');
    expect(card.querySelector('a.provenance-link[href*="CONTRIBUTING.md"]')).not.toBeNull();
    expect(card.querySelector('a.provenance-link[href*=".github/workflows/ci.yml"]')).not.toBeNull();
    expect(card.querySelector('a.provenance-link[href*="README.md#installation"]')).not.toBeNull();
    expect(card.querySelector('a.provenance-link[href*="/tree/main/docs"]')).not.toBeNull();
    expect(card.querySelector('a.provenance-link[href*="good+first+issue"]')).not.toBeNull();

    // Missing CONTRIBUTING.md reduces score to 8/10 with explicit -2 deduction
    const noContrib = computeBeginnerFriendlinessScore({
      ...input,
      detection: { ...input.detection, contributingFile: null },
      contents: input.contents.filter((c) => c.name !== 'CONTRIBUTING.md'),
      treeEntries: input.treeEntries.filter((t) => t.path !== 'CONTRIBUTING.md'),
    });
    expect(noContrib.score).toBe(8);
    expect(noContrib.deductedPoints).toBe(2);
    expect(noContrib.criteria.find((c) => c.id === 'contributing')?.status).toBe('failed');
    expect(noContrib.criteria.find((c) => c.id === 'contributing')?.reason).toContain('-2 pts');

    // Single labeled good first issue awards partial +1/2 (-1 deducted)
    const oneIssue = computeBeginnerFriendlinessScore({
      ...input,
      issueScan: { status: 'loaded', items: [{ number: 1, title: 'Docs fix' }] },
    });
    expect(oneIssue.score).toBe(9);
    expect(oneIssue.deductedPoints).toBe(1);
    expect(oneIssue.criteria.find((c) => c.id === 'good-first-issue')?.status).toBe('partial');
  });

  it('distinguishes unavailable data from failed checks and handles missing README, truncated trees, and stale/title-only issues honestly', () => {
    // Case 1: Missing README (404) fails setup (-2), while network/503 README error marks check unavailable (0 deducted)
    const missingReadme = computeBeginnerFriendlinessScore({
      owner: 'acme',
      repo: 'noreadme',
      metadata: { language: 'Python', has_issues: true, open_issues_count: 5 },
      detection: { contributingFile: 'CONTRIBUTING.md', hasCi: false },
      contents: [{ name: 'CONTRIBUTING.md', path: 'CONTRIBUTING.md', type: 'file' }],
      treeEntries: [{ path: 'CONTRIBUTING.md', type: 'blob' }],
      readmeText: null,
      readmeError: { kind: 'not-found', status: 404, message: 'Not Found' },
      issueScan: { status: 'loaded', items: [] },
    });
    const readmeFailCrit = missingReadme.criteria.find((c) => c.id === 'readme-setup');
    const issueFailCrit = missingReadme.criteria.find((c) => c.id === 'good-first-issue');
    expect(readmeFailCrit.status).toBe('failed');
    expect(readmeFailCrit.evaluated).toBe(true);
    expect(issueFailCrit.status).toBe('failed');
    // Unlabeled issues never assumed beginner-friendly from titles
    expect(issueFailCrit.reason).toContain('never classified as beginner-friendly by title');
    expect(missingReadme.score).toBe(2); // 2/2 from CONTRIBUTING only
    expect(missingReadme.evaluatedMax).toBe(10);
    expect(missingReadme.deductedPoints).toBe(8);

    // Case 2: Unavailable README (503) + unavailable issue scan + truncated tree hiding .github/ & docs/
    const partialUnavailable = computeBeginnerFriendlinessScore({
      owner: 'acme',
      repo: 'monorepo',
      metadata: { language: 'TypeScript', has_issues: true, open_issues_count: 10 },
      detection: { hasCi: true, ciWorkflowFiles: [] },
      contents: [{ name: '.github', path: '.github', type: 'dir' }],
      treeEntries: [],
      treeTruncated: true,
      readmeText: null,
      readmeError: { kind: 'server', status: 503, message: 'GitHub unavailable' },
      issueScan: { status: 'error', error: { kind: 'rate-limit', message: 'Quota exceeded' } },
    });
    expect(partialUnavailable.score).toBeNull(); // 0 of 5 checks cleanly evaluated -> NEVER fake 0/10 failed!
    expect(partialUnavailable.evaluatedMax).toBe(0);
    expect(partialUnavailable.unavailableMax).toBe(10);
    expect(partialUnavailable.deductedPoints).toBe(0);
    expect(partialUnavailable.caveats.some((c) => c.includes('UNAVAILABLE rather than deducted'))).toBe(true);
    expect(partialUnavailable.caveats.some((c) => c.includes('incomplete'))).toBe(true);

    const unavailCard = buildBeginnerScoreSection(partialUnavailable);
    expect(unavailCard.textContent).toContain('-- / 10');
    expect(unavailCard.textContent).toContain('[UNAVAILABLE -/2]');
    expect(unavailCard.textContent).not.toContain('[FAIL 0/2 (-2)]');

    // Case 3: Inferred partial README setup + stale cached issues
    const inferredAndStale = computeBeginnerFriendlinessScore({
      owner: 'acme',
      repo: 'partial-repo',
      metadata: { language: 'Go', has_issues: true, open_issues_count: 4 },
      detection: { contributingFile: null, readmeFile: 'README.md', hasCi: false },
      contents: [{ name: 'README.md', path: 'README.md', type: 'file' }],
      treeEntries: [{ path: 'README.md', type: 'blob' }],
      readmeText: '# Tool\n\n## Overview\nQuick overview.\n\n## Usage\nRun the binary directly.\n',
      isStaleCache: true,
    });
    const readmePartial = inferredAndStale.criteria.find((c) => c.id === 'readme-setup');
    const docsPartial = inferredAndStale.criteria.find((c) => c.id === 'docs');
    const staleIssues = inferredAndStale.criteria.find((c) => c.id === 'good-first-issue');
    expect(readmePartial.status).toBe('partial');
    expect(readmePartial.provenance).toBe('inferred');
    expect(docsPartial.status).toBe('partial');
    expect(docsPartial.provenance).toBe('inferred');
    expect(staleIssues.status).toBe('unavailable');
    expect(inferredAndStale.hasInferredCriteria).toBe(true);

    const inferredCard = buildBeginnerScoreSection(inferredAndStale);
    expect(inferredCard.textContent).toContain('[INFERRED]');
    expect(inferredCard.textContent).toContain('[INCLUDES_INFERRED_SIGNALS]');
  });

  it('connects to Hub discovery routes with zero extra API calls until clicked and respects quota guards & lazy /issues', async () => {
    document.body.innerHTML = buildCoreShellMarkup();
    const resetEpoch = Math.floor(BASE_NOW_MS / 1000) + 1200;
    const calledUrls = [];

    globalThis.fetch = vi.fn(withAnalyzeApiBridge(async (url) => {
      const u = String(url);
      calledUrls.push(u);
      const hdrs = {
        'x-ratelimit-limit': '60',
        'x-ratelimit-remaining': '48',
        'x-ratelimit-reset': String(resetEpoch),
      };
      if (u.endsWith('/rate_limit')) {
        return makeJsonResponse({ resources: { core: { limit: 60, remaining: 48, reset: resetEpoch } } }, 200, hdrs);
      }
      if (u.endsWith('/repos/acme/toolkit')) {
        return makeJsonResponse(
          {
            id: 55,
            name: 'toolkit',
            full_name: 'acme/toolkit',
            private: false,
            default_branch: 'main',
            language: 'JavaScript',
            has_issues: true,
            open_issues_count: 6,
            stargazers_count: 350,
            forks_count: 40,
            license: { spdx_id: 'MIT' },
            pushed_at: new Date(BASE_NOW_MS).toISOString(),
          },
          200,
          hdrs
        );
      }
      if (u.includes('/git/trees/')) {
        return makeJsonResponse(
          {
            truncated: false,
            tree: [
              { path: 'README.md', type: 'blob', size: 120 },
              { path: 'CONTRIBUTING.md', type: 'blob', size: 120 },
              { path: '.github/workflows/ci.yml', type: 'blob', size: 100 },
              { path: 'docs', type: 'tree' },
              { path: 'docs/guide.md', type: 'blob', size: 80 },
              { path: 'package.json', type: 'blob', size: 150 },
            ],
          },
          200,
          hdrs
        );
      }
      if (u.includes('/readme')) {
        return makeTextResponse('# Toolkit\n\n## Install\n```bash\nnpm install\n```\n\n## Usage\nUse it.\n\n## Contributing\nSee guide.\n', 200, hdrs);
      }
      if (u.includes('/contents/package.json')) {
        return makeTextResponse('{"name":"toolkit","scripts":{"test":"vitest"}}', 200, hdrs);
      }
      if (u.includes('/contents/.github/workflows/ci.yml')) {
        return makeTextResponse('name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n', 200, hdrs);
      }
      if (u.includes('/languages')) {
        return makeJsonResponse({ JavaScript: 5000 }, 200, hdrs);
      }
      if (u.includes('/issues?')) {
        return makeJsonResponse(
          [
            { number: 10, title: 'Document CLI flags', comments: 0, html_url: 'https://github.com/acme/toolkit/issues/10' },
            { number: 11, title: 'Add unit test case', comments: 1, html_url: 'https://github.com/acme/toolkit/issues/11' },
          ],
          200,
          hdrs
        );
      }
      return makeJsonResponse({ message: 'Not Found' }, 404, hdrs);
    }));

    const res = await analyzeRepository('acme', 'toolkit');
    expect(res.ok).toBe(true);
    // Deferred /issues respected: 0 /issues and 0 /api/hub calls during initial analysis
    expect(calledUrls.some((u) => u.includes('/issues'))).toBe(false);
    expect(calledUrls.some((u) => u.includes('/api/hub/'))).toBe(false);
    expect(res.data.beginnerScore.score).toBe(8);
    expect(res.data.beginnerScore.evaluatedMax).toBe(8);
    expect(res.data.beginnerScore.unavailableMax).toBe(2);

    // Report exports include transparent Beginner Friendliness Score
    const md = generateMarkdownReport(res.data);
    const json = JSON.parse(generateJsonReport(res.data));
    expect(md).toContain('## Beginner Friendliness Score (8/10)');
    expect(md).toContain('8/10 points evaluated, 2 points unavailable/pending');
    expect(json.beginnerScore.score).toBe(8);

    // Mount results in Overview: still zero /issues & zero /api/hub calls
    const appEl = document.getElementById('app');
    renderResults(appEl, { data: res.data, onChangeRepo: vi.fn() });
    expect(calledUrls.some((u) => u.includes('/issues'))).toBe(false);
    const overviewScore = document.getElementById('overview-beginner-score-slot');
    expect(overviewScore.textContent).toContain('8 / 10');
    expect(overviewScore.textContent).toContain('[2_PTS_UNAVAILABLE]');

    // Verify Hub discovery links match canonical Hub URLs
    const hubLinks = Array.from(overviewScore.querySelectorAll('a[data-core-hub-link="true"]')).map((a) =>
      a.getAttribute('href')
    );
    expect(hubLinks).toContain('/hub/issues?repo=acme%2Ftoolkit');
    expect(hubLinks).toContain('/hub/repos?beginnerFriendly=true&language=JavaScript');
    expect(hubLinks).toContain('/hub/issues?language=JavaScript');
    expect(buildHubDiscoveryLinks({ owner: 'acme', repo: 'other', language: 'UnknownLang', issuesDisabled: true }).some((l) => l.href === '/hub')).toBe(true);

    // User clicks Scan inside Overview Scorecard -> executes /issues ONCE and upgrades Overview + Contribute live to 10/10
    const scanBtn = overviewScore.querySelector('.beginner-scan-issues-btn');
    expect(scanBtn).not.toBeNull();
    scanBtn.click();
    await vi.advanceTimersByTimeAsync(10);

    const issueCalls = calledUrls.filter((u) => u.includes('/repos/acme/toolkit/issues'));
    expect(issueCalls).toHaveLength(1);
    expect(overviewScore.textContent).toContain('10 / 10');
    expect(document.getElementById('contribute-beginner-score-slot').textContent).toContain('10 / 10');
    expect(calledUrls.some((u) => u.includes('/api/hub/'))).toBe(false);
  });

  it('respects low-quota guards and preserves Hub isolation when clicking Core Hub discovery links', async () => {
    document.body.innerHTML = buildCoreShellMarkup();
    const resetEpoch = Math.floor(BASE_NOW_MS / 1000) + 1200;
    const requestedUrls = [];

    globalThis.fetch = vi.fn(withAnalyzeApiBridge(async (url) => {
      const u = String(url);
      requestedUrls.push(u);
      // Low remaining quota = 1 (below CI threshold 6 & package.json threshold 2)
      const hdrs = {
        'x-ratelimit-limit': '60',
        'x-ratelimit-remaining': '1',
        'x-ratelimit-reset': String(resetEpoch),
      };
      if (u.endsWith('/rate_limit')) {
        return makeJsonResponse({ resources: { core: { limit: 60, remaining: 1, reset: resetEpoch } } }, 200, hdrs);
      }
      if (u.endsWith('/repos/acme/lowquota')) {
        return makeJsonResponse(
          {
            id: 77,
            name: 'lowquota',
            full_name: 'acme/lowquota',
            private: false,
            default_branch: 'main',
            language: 'JavaScript',
            has_issues: true,
            open_issues_count: 3,
          },
          200,
          hdrs
        );
      }
      if (u.includes('/git/trees/')) {
        return makeJsonResponse(
          {
            truncated: false,
            tree: [
              { path: 'README.md', type: 'blob', size: 100 },
              { path: 'package.json', type: 'blob', size: 100 },
              { path: '.github/workflows/ci.yml', type: 'blob', size: 100 },
            ],
          },
          200,
          hdrs
        );
      }
      if (u.includes('/readme')) {
        return makeTextResponse('# Low Quota\n\n## Setup\n```bash\nnpm install\n```\n', 200, hdrs);
      }
      if (u.includes('/languages')) {
        return makeJsonResponse({ JavaScript: 1000 }, 200, hdrs);
      }
      return makeJsonResponse({ message: 'Should not fetch budget-guarded file' }, 404, hdrs);
    }));

    vi.resetModules();
    const mainFresh = await import('../src/main.js');
    await vi.advanceTimersByTimeAsync(10);

    await mainFresh.handleExplore('acme/lowquota');
    // Quota guard skipped /contents/package.json and /contents/.github/workflows/ci.yml cleanly
    expect(requestedUrls.some((u) => u.includes('/contents/package.json'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes('/contents/.github/workflows/ci.yml'))).toBe(false);
    // Full tree still gave honest CI workflow path evidence
    expect(document.getElementById('overview-beginner-score-slot').textContent).toContain('.github/workflows/ci.yml');
    // Zero /api/hub calls occur while staying in Core Analyzer
    expect(requestedUrls.some((u) => u.includes('/api/hub/'))).toBe(false);

    // Clicking Core -> Hub discovery link navigates SPA-style to Hub
    const hubIssueLink = document.querySelector('#overview-beginner-score-slot a[data-core-hub-link="true"]');
    expect(hubIssueLink).not.toBeNull();
    hubIssueLink.click();
    await vi.advanceTimersByTimeAsync(10);

    expect(window.location.pathname).toBe('/hub/issues');
    expect(window.location.search).toBe('?repo=acme%2Flowquota');
    // Hub mount triggered zero unprompted /api/hub calls on Core side; user explicitly clicked the repo issues link
    const hubTitle = document.getElementById('hub-shell-title');
    expect(hubTitle).not.toBeNull();
  });
});
