import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  githubFetch,
  clearApiCache,
  setEphemeralToken,
  clearEphemeralToken,
  normalizeApiError,
} from '../src/services/github-api.js';
import { analyzeRepository, getRepoContents, getRepoIssues } from '../src/services/repository-service.js';
import { parseRepoUrl } from '../src/core/parse-repo-url.js';
import { encodePathSegments, sanitizeExternalUrl, safeCssColor } from '../src/core/formatters.js';
import { sanitizeReadmeHtml } from '../src/ui/render-readme.js';
import { scanDependencies } from '../src/core/dependency-scanner.js';
import { generateSetupGuides } from '../src/core/setup-guides.js';
import { explainRepository } from '../src/core/repo-explainer.js';
import { renderLanding } from '../src/ui/render-landing.js';
import { renderResults } from '../src/ui/render-results.js';
import { renderArchitecture } from '../src/ui/render-architecture.js';
import { renderErrorState } from '../src/ui/render-states.js';
import { DEMO_SNAPSHOT } from '../src/services/demo-snapshot.js';

describe('Priority 1: Token Cache Isolation, ETag & Private Repo Rejection', () => {
  beforeEach(() => {
    clearApiCache();
    clearEphemeralToken();
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('isolates cache across auth tokens and never persists authenticated responses to localStorage', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 1, full_name: 'acme/pub', private: false }), {
          status: 200,
          headers: { 'content-type': 'application/json', etag: '"etag-anon"' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 2, full_name: 'acme/pub', private: false, via: 'pat-A' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 3, full_name: 'acme/pub', private: false, via: 'pat-B' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );

    // 1. Anonymous request caches in localStorage
    const anonRes = await githubFetch('/repos/acme/pub');
    expect(anonRes.ok).toBe(true);
    expect(anonRes.data.id).toBe(1);
    const keysAfterAnon = Object.keys(localStorage);
    expect(keysAfterAnon.length).toBe(1);

    // 2. Switching to PAT A must NOT return anonymous cache and must NOT write to localStorage
    setEphemeralToken('ghp_tokenA_12345');
    const resA = await githubFetch('/repos/acme/pub');
    expect(resA.ok).toBe(true);
    expect(resA.data.via).toBe('pat-A');
    expect(Object.keys(localStorage).length).toBe(1);
    expect(JSON.stringify(localStorage)).not.toContain('pat-A');
    expect(JSON.stringify(localStorage)).not.toContain('ghp_tokenA');

    // 3. Switching to PAT B must NOT return PAT A cache
    setEphemeralToken('ghp_tokenB_67890');
    const resB = await githubFetch('/repos/acme/pub');
    expect(resB.ok).toBe(true);
    expect(resB.data.via).toBe('pat-B');
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('revalidates expired localStorage entries with If-None-Match on 304 Not Modified', async () => {
    const expiredPayload = {
      data: { full_name: 'acme/etag-repo', private: false, stars: 42 },
      timestamp: Date.now() - 60 * 60 * 1000, // expired (1 hr ago)
      etag: '"v1-etag"',
    };
    localStorage.setItem(
      'repology_cache_v2_https://api.github.com/repos/acme/etag-repo:json',
      JSON.stringify(expiredPayload)
    );

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(null, {
        status: 304,
        headers: { etag: '"v1-etag"', 'x-ratelimit-remaining': '60' },
      })
    );

    const res = await githubFetch('/repos/acme/etag-repo');
    expect(res.ok).toBe(true);
    expect(res.isCacheHit).toBe(true);
    expect(res.revalidated).toBe(true);
    expect(res.data.stars).toBe(42);

    const sentHeaders = fetchSpy.mock.calls[0][1].headers;
    expect(sentHeaders.get('If-None-Match')).toBe('"v1-etag"');
  });

  it('rejects private repositories gracefully even when a PAT is configured', async () => {
    setEphemeralToken('ghp_valid_pat_for_test');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          full_name: 'acme/secret-repo',
          private: true,
          default_branch: 'main',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const res = await analyzeRepository('acme', 'secret-repo');
    expect(res.ok).toBe(false);
    expect(res.error.kind).toBe('private-repo');
    expect(res.error.message).toContain('Private repositories are not supported');
    expect(JSON.stringify(localStorage)).not.toContain('secret-repo');
  });

  it('blocks URL parser credentials, non-http schemes, foreign SSH hosts, and traversal paths', () => {
    expect(parseRepoUrl('https://user:pass@github.com/owner/repo').ok).toBe(false);
    expect(parseRepoUrl('ftp://github.com/owner/repo').ok).toBe(false);
    expect(parseRepoUrl('git@gitlab.com:owner/repo.git').ok).toBe(false);
    expect(encodePathSegments('src/../../etc/passwd')).toBe('src/etc/passwd');
    expect(sanitizeExternalUrl('https://user:pass@evil.com/path')).toBe('#');
    expect(sanitizeExternalUrl('https://example.com/\n')).toBe('#');
    expect(safeCssColor('red; background: url(evil)')).toBe('#10B981');
    expect(safeCssColor('#3178C6')).toBe('#3178C6');
    expect(sanitizeReadmeHtml('<a href="//evil.com">Phish</a>')).not.toContain('href="//evil.com"');
  });

  it('blocks .. path traversal in githubFetch endpoints', async () => {
    const res = await githubFetch('/repos/acme/demo/contents/../../orgs/secret');
    expect(res.ok).toBe(false);
    expect(res.error.kind).toBe('invalid-response');
  });
});

describe('Priority 2 & 3: Reliability, Setup Cross-Checking & Architecture', () => {
  beforeEach(() => {
    clearApiCache();
    clearEphemeralToken();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('does not intercept live vitejs/vite calls in getRepoContents or getRepoIssues without demoMode', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Offline'));
    const contentsRes = await getRepoContents('vitejs', 'vite', 'main', 'packages');
    expect(contentsRes.ok).toBe(false);
    const issuesRes = await getRepoIssues('vitejs', 'vite', { label: 'good first issue' });
    expect(issuesRes.ok).toBe(false);
  });

  it('normalizes 422, 5xx, and empty-repo 404 responses accurately', () => {
    const err422 = normalizeApiError(new Response('Unprocessable', { status: 422 }));
    expect(err422.kind).toBe('invalid-response');
    expect(err422.status).toBe(422);

    const err503 = normalizeApiError(new Response('Bad Gateway', { status: 503 }));
    expect(err503.kind).toBe('server');
    expect(err503.status).toBe(503);

    const errEmpty = normalizeApiError(new Response('Empty', { status: 404 }), '', {
      apiMessage: 'This repository is empty.',
    });
    expect(errEmpty.kind).toBe('empty-repo');
  });

  it('handles malformed non-object JSON in scanDependencies and parses requirements.txt / go.mod', () => {
    expect(scanDependencies('null').hasManifest).toBe(false);
    expect(scanDependencies('[1, 2, 3]').hasManifest).toBe(false);

    const pyDeps = scanDependencies(null, { requirementsTxt: 'fastapi>=0.110.0\n# comment\nuvicorn==0.29.0\n' });
    expect(pyDeps.hasManifest).toBe(true);
    expect(pyDeps.manifestType).toBe('requirements.txt');
    expect(pyDeps.totalCount).toBe(2);
    expect(pyDeps.allDependencies[0].registry).toBe('pypi.org');

    const goDeps = scanDependencies(null, { goMod: 'module example.com/app\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n)\n' });
    expect(goDeps.hasManifest).toBe(true);
    expect(goDeps.manifestType).toBe('go.mod');
    expect(goDeps.allDependencies[0].registry).toBe('pkg.go.dev');
  });

  it('cross-checks CI workflows while keeping README-only commands Not verified', () => {
    const guides = generateSetupGuides({
      detection: {
        manifests: ['package.json'],
        lockfiles: ['pnpm-lock.yaml'],
        packageManager: 'pnpm',
        hasConflictingLockfiles: false,
        conflictingLockfiles: [],
        hasDocker: false,
        rootFiles: [{ name: 'package.json', type: 'file' }],
        readmeFile: 'README.md',
      },
      packageJsonContent: JSON.stringify({
        scripts: { test: 'vitest run' },
      }),
      ciWorkflow: {
        path: '.github/workflows/ci.yml',
        content: 'steps:\n  - run: pnpm install\n  - run: pnpm run test\n',
      },
      readmeText: '```bash\nnpm run undocumented-magic\n```',
      owner: 'acme',
      repo: 'app',
      defaultBranch: 'main',
    });

    const installGuide = guides.find((g) => g.title === 'Install Dependencies');
    expect(installGuide.confidence).toBe('Repository-confirmed');
    expect(installGuide.crossChecks).toContain('CI (.github/workflows/ci.yml)');

    const testGuide = guides.find((g) => g.title === 'Run Script: test');
    expect(testGuide.confidence).toBe('Repository-confirmed');

    const readmeGuide = guides.find((g) => g.title === 'README Documented Command');
    expect(readmeGuide).toBeDefined();
    expect(readmeGuide.confidence).toBe('Not verified');
  });

  it('builds source-code-grounded architecture and renders roadmap + simplified landing', () => {
    const explained = explainRepository({
      metadata: { name: 'demo', description: 'Sample tool', language: 'JavaScript', stargazers_count: 10 },
      readmeText: '# Demo\n\nA deterministic CLI and service sample project for developers.',
      contents: [
        { name: 'src', type: 'dir', path: 'src' },
        { name: 'package.json', type: 'file', path: 'package.json' },
      ],
      packageJsonContent: JSON.stringify({ main: './src/main.js', dependencies: { marked: '^15.0.0' } }),
      treeEntries: [
        { path: 'src/main.js', type: 'blob', size: 320 },
        { path: 'src/core/engine.js', type: 'blob', size: 410 },
        { path: 'src/services/api.js', type: 'blob', size: 280 },
        { path: 'test/engine.test.js', type: 'blob', size: 200 },
        { path: '.github/workflows/ci.yml', type: 'blob', size: 150 },
      ],
      entrySourceText: "import { run } from './core/engine.js';\nexport function bootstrap() {}\n",
      entrySourcePath: 'src/main.js',
      ciWorkflow: { path: '.github/workflows/ci.yml', content: 'run: npm test' },
      detection: { manifests: ['package.json'], readmeFile: 'README.md' },
      owner: 'acme',
      repo: 'demo',
      defaultBranch: 'main',
    });

    expect(explained.architecture.available).toBe(true);
    expect(explained.architecture.entryInspection.imports).toContain('./core/engine.js');
    expect(explained.architecture.entryInspection.exports).toContain('bootstrap');
    expect(explained.architecture.modules.some((m) => m.area === 'Core Business Logic')).toBe(true);
    expect(explained.architecture.flowSteps.length).toBeGreaterThanOrEqual(3);

    const landingContainer = document.createElement('div');
    renderLanding(landingContainer, { onSubmit: () => {}, onLoadDemo: () => {} });
    expect(landingContainer.querySelector('#repo-url-input')).not.toBeNull();
    expect(landingContainer.querySelector('#btn-example-repo')).not.toBeNull();
    expect(landingContainer.querySelector('.hairline-grid-4')).toBeNull();

    const resultsContainer = document.createElement('div');
    renderResults(resultsContainer, { data: DEMO_SNAPSHOT, onChangeRepo: () => {}, onCompare: () => {} });
    expect(resultsContainer.textContent).toContain('Your First Contribution Path');
    expect(resultsContainer.querySelector('#tab-architecture')).not.toBeNull();

    const archContainer = document.createElement('div');
    renderArchitecture(archContainer, {
      architecture: explained.architecture,
      owner: 'acme',
      repo: 'demo',
      defaultBranch: 'main',
    });
    expect(archContainer.textContent).toContain('src/core/engine.js');
    expect(archContainer.textContent).toContain('bootstrap');

    const errContainer = document.createElement('div');
    renderErrorState(errContainer, {
      error: { kind: 'private-repo', status: 403, message: 'Private repositories are not supported.' },
      onReset: () => {},
    });
    expect(errContainer.textContent).toContain('403_PRIVATE_REPOSITORY_UNSUPPORTED');
  });
});

