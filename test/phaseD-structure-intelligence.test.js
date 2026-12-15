import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { explainRepository, buildStructuralOverview } from '../src/core/repo-explainer.js';
import { generateSetupGuides, summarizeRunCommands } from '../src/core/setup-guides.js';
import { renderArchitecture } from '../src/ui/render-architecture.js';
import { renderSetup } from '../src/ui/render-setup.js';
import { renderResults } from '../src/ui/render-results.js';
import {
  analyzeRepository,
  clearAnalysisSnapshots,
} from '../src/services/repository-service.js';
import {
  clearApiCache,
  clearEphemeralToken,
  cancelScheduledRateLimitRecovery,
} from '../src/services/github-api.js';
import { withAnalyzeApiBridge } from './helpers/mock-analyze-api.js';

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

describe('Phase D — Repository Structure Intelligence', () => {
  beforeEach(() => {
    clearApiCache();
    clearAnalysisSnapshots();
    clearEphemeralToken();
    cancelScheduledRateLimitRecovery();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    cancelScheduledRateLimitRecovery();
  });

  it('derives concise structural overview, file breakdown, and reading order when README is missing (Python)', () => {
    const pyprojectContent = [
      '[project]',
      'name = "py-telemetry"',
      'version = "0.2.0"',
      'description = "Lightweight hardware metric collector"',
      '',
      '[project.scripts]',
      'py-telemetry = "py_telemetry.cli:main"',
      '',
      '[tool.pytest.ini_options]',
      'testpaths = ["tests"]',
    ].join('\n');
    const requirementsTxt = 'fastapi==0.115.0\nuvicorn==0.30.0\npytest==8.3.0\n';
    const contents = [
      { name: 'pyproject.toml', type: 'file', path: 'pyproject.toml' },
      { name: 'requirements.txt', type: 'file', path: 'requirements.txt' },
      { name: 'src', type: 'dir', path: 'src' },
      { name: 'tests', type: 'dir', path: 'tests' },
      { name: 'main.py', type: 'file', path: 'main.py' },
    ];
    const treeEntries = [
      { path: 'pyproject.toml', type: 'blob' },
      { path: 'requirements.txt', type: 'blob' },
      { path: 'main.py', type: 'blob' },
      { path: 'src', type: 'tree' },
      { path: 'src/py_telemetry/cli.py', type: 'blob' },
      { path: 'tests', type: 'tree' },
      { path: 'tests/test_cli.py', type: 'blob' },
      { path: '.github/workflows/ci.yml', type: 'blob' },
    ];

    const explainer = explainRepository({
      metadata: { description: '', language: 'Python', html_url: 'https://github.com/acme/py-telemetry' },
      readmeText: null,
      contents,
      treeEntries,
      pyprojectContent,
      requirementsTxt,
      owner: 'acme',
      repo: 'py-telemetry',
      defaultBranch: 'main',
    });

    expect(explainer.structuralOverview.readmeStatus).toBe('missing');
    expect(explainer.structuralOverview.sourceMode).toBe('manifest-and-structure');
    expect(explainer.overviewExplanation).toContain('pyproject.toml');
    expect(explainer.structuralOverview.bullets.some((b) => b.evidencePath === 'pyproject.toml' && b.provenance === 'parsed')).toBe(true);
    expect(explainer.provenance.overview.kind).toBe('parsed');

    expect(explainer.readingOrder.length).toBeGreaterThanOrEqual(3);
    expect(explainer.readingOrder[0].step).toBe(1);
    const orderedPaths = explainer.readingOrder.map((r) => r.path);
    expect(orderedPaths).toContain('pyproject.toml');
    expect(orderedPaths.some((p) => p.includes('main.py') || p.includes('py_telemetry/cli.py'))).toBe(true);

    const fileMap = new Map(explainer.architecture.fileResponsibilities.map((f) => [f.path, f]));
    expect(fileMap.get('pyproject.toml')?.provenance).toBe('parsed');
    expect(fileMap.get('pyproject.toml')?.evidence).toContain('Parsed pyproject.toml');
    expect(fileMap.get('requirements.txt')?.provenance).toBe('parsed');
    expect(fileMap.get('src/')?.provenance).toBe('inferred');
    expect(fileMap.get('tests/')?.provenance).toBe('inferred');
  });

  it('derives structural overview when README is insufficient (title only) and links evidence scripts', () => {
    const pkgJson = JSON.stringify({
      name: 'mini-widget',
      main: 'src/index.js',
      scripts: {
        dev: 'vite',
        build: 'vite build',
        test: 'vitest run',
      },
      dependencies: { preact: '^10.20.0' },
    });

    const explainer = explainRepository({
      metadata: { description: '', language: 'JavaScript' },
      readmeText: '# mini-widget\n',
      contents: [
        { name: 'README.md', type: 'file' },
        { name: 'package.json', type: 'file' },
        { name: 'vite.config.js', type: 'file' },
        { name: 'src', type: 'dir' },
      ],
      treeEntries: [
        { path: 'README.md', type: 'blob' },
        { path: 'package.json', type: 'blob' },
        { path: 'vite.config.js', type: 'blob' },
        { path: 'src/index.js', type: 'blob' },
      ],
      packageJsonContent: pkgJson,
      owner: 'acme',
      repo: 'mini-widget',
      defaultBranch: 'main',
    });

    expect(explainer.structuralOverview.readmeStatus).toBe('insufficient');
    expect(explainer.structuralOverview.sourceMode).toBe('manifest-and-structure');
    expect(explainer.overviewExplanation).toContain('package.json');
    expect(explainer.overviewExplanation).toContain('scripts');
    expect(explainer.entryPoint.path).toBe('src/index.js');
    expect(explainer.entryPoint.provenance).toBe('parsed');
  });

  it('refuses to generate generic summaries or hallucinate unknown files when evidence is insufficient', () => {
    const explainer = explainRepository({
      metadata: { description: '', language: null },
      readmeText: null,
      contents: [
        { name: 'mystery.dat', type: 'file' },
        { name: 'notes.txt', type: 'file' },
      ],
      treeEntries: [
        { path: 'mystery.dat', type: 'blob' },
        { path: 'notes.txt', type: 'blob' },
      ],
      owner: 'acme',
      repo: 'opaque-dump',
      defaultBranch: 'main',
    });

    expect(explainer.structuralOverview.sourceMode).toBe('insufficient');
    expect(explainer.overviewExplanation).toContain('Insufficient structural evidence');
    expect(explainer.overviewExplanation).not.toMatch(/powerful|modern web application|enterprise/i);

    const mysteryEntry = explainer.architecture.fileResponsibilities.find((f) => f.path === 'mystery.dat');
    expect(mysteryEntry).toBeDefined();
    expect(mysteryEntry.provenance).toBe('inferred');
    expect(mysteryEntry.role.toLowerCase()).toContain('unverified');
  });

  it('handles monorepo workspaces, truncated trees, and empty repositories honestly', () => {
    const monorepo = explainRepository({
      metadata: { description: '', language: 'TypeScript' },
      readmeText: null,
      contents: [
        { name: 'pnpm-workspace.yaml', type: 'file' },
        { name: 'turbo.json', type: 'file' },
        { name: 'packages', type: 'dir' },
        { name: 'apps', type: 'dir' },
      ],
      treeEntries: [
        { path: 'pnpm-workspace.yaml', type: 'blob' },
        { path: 'turbo.json', type: 'blob' },
        { path: 'packages/core/package.json', type: 'blob' },
        { path: 'apps/web/package.json', type: 'blob' },
      ],
      treeTruncated: true,
      treeError: { status: 206, message: 'Git tree response truncated by GitHub.' },
      owner: 'acme',
      repo: 'mono',
      defaultBranch: 'main',
    });

    expect(monorepo.projectType.badge).toBe('[TYPE: MONOREPO_WORKSPACE]');
    expect(monorepo.overviewExplanation).toContain('truncated by GitHub');
    expect(monorepo.architecture.fileResponsibilities.some((f) => f.path === 'packages/')).toBe(true);
    expect(monorepo.architecture.fileResponsibilities.some((f) => f.path === 'apps/')).toBe(true);

    const empty = explainRepository({
      metadata: { description: '', language: null, size: 0 },
      readmeText: null,
      contents: [],
      treeEntries: [],
      owner: 'acme',
      repo: 'brand-new',
      defaultBranch: 'main',
    });

    expect(empty.structuralOverview.sourceMode).toBe('insufficient');
    expect(empty.readingOrder).toEqual([]);
    expect(empty.architecture.fileResponsibilities).toEqual([]);
  });

  it('detects evidence-backed install/dev/build/test commands without inventing missing scripts', () => {
    const nodeGuides = generateSetupGuides({
      packageJsonContent: JSON.stringify({
        name: 'web-app',
        scripts: {
          dev: 'vite',
          build: 'vite build',
          test: 'vitest run',
        },
      }),
      contents: [
        { name: 'package.json', type: 'file' },
        { name: 'package-lock.json', type: 'file' },
      ],
      treeEntries: [
        { path: 'package.json', type: 'blob' },
        { path: 'package-lock.json', type: 'blob' },
      ],
      owner: 'acme',
      repo: 'web-app',
      defaultBranch: 'main',
    });
    const nodeCmds = summarizeRunCommands(nodeGuides);
    expect(nodeCmds.install[0].command).toBe('npm install');
    expect(nodeCmds.dev[0].command).toBe('npm run dev');
    expect(nodeCmds.build[0].command).toBe('npm run build');
    expect(nodeCmds.test[0].command).toBe('npm run test');
    expect(nodeCmds.dev[0].provenance).toBe('parsed');

    const partialGuides = generateSetupGuides({
      packageJsonContent: JSON.stringify({
        name: 'test-only',
        scripts: { test: 'vitest run' },
      }),
      contents: [{ name: 'package.json', type: 'file' }],
      owner: 'acme',
      repo: 'test-only',
      defaultBranch: 'main',
    });
    const partialCmds = summarizeRunCommands(partialGuides);
    expect(partialCmds.dev).toEqual([]);
    expect(partialCmds.build).toEqual([]);
    expect(partialCmds.test[0].command).toBe('npm run test');

    const pyGuides = generateSetupGuides({
      pyprojectContent: '[project]\nname = "demo"\n[build-system]\nbuild-backend = "hatchling.build"\n[tool.pytest.ini_options]\ntestpaths = ["tests"]',
      requirementsTxt: 'httpx==0.27.0\npytest==8.2.0',
      contents: [
        { name: 'pyproject.toml', type: 'file' },
        { name: 'requirements.txt', type: 'file' },
        { name: 'tests', type: 'dir' },
      ],
      owner: 'acme',
      repo: 'py-demo',
      defaultBranch: 'main',
    });
    const pyCmds = summarizeRunCommands(pyGuides);
    expect(pyCmds.install.some((c) => c.command === 'python -m pip install -e .')).toBe(true);
    expect(pyCmds.install.some((c) => c.command === 'python -m pip install -r requirements.txt')).toBe(true);
    expect(pyCmds.test.some((c) => c.command === 'pytest')).toBe(true);

    const goGuides = generateSetupGuides({
      contents: [{ name: 'go.mod', type: 'file' }],
      treeEntries: [{ path: 'go.mod', type: 'blob' }, { path: 'main_test.go', type: 'blob' }],
      owner: 'acme',
      repo: 'go-svc',
    });
    expect(summarizeRunCommands(goGuides).test[0].command).toBe('go test ./...');

    const rustGuidesNoTests = generateSetupGuides({
      contents: [{ name: 'Cargo.toml', type: 'file' }],
      owner: 'acme',
      repo: 'rs-crate',
    });
    expect(summarizeRunCommands(rustGuidesNoTests).test).toEqual([]);

    const rustGuides = generateSetupGuides({
      contents: [{ name: 'Cargo.toml', type: 'file' }],
      treeEntries: [
        { path: 'Cargo.toml', type: 'blob' },
        { path: 'tests/integration.rs', type: 'blob' },
      ],
      owner: 'acme',
      repo: 'rs-crate',
    });
    const rustCmds = summarizeRunCommands(rustGuides);
    expect(rustCmds.build[0].command).toBe('cargo build');
    expect(rustCmds.test[0].command).toBe('cargo test');
  });

  it('renders reading order, file-by-file provenance, category badges, and copyable commands safely', async () => {
    const explainer = explainRepository({
      metadata: { description: '', language: 'Python' },
      readmeText: null,
      contents: [
        { name: 'pyproject.toml', type: 'file' },
        { name: 'src', type: 'dir' },
        { name: 'tests', type: 'dir' },
      ],
      treeEntries: [
        { path: 'pyproject.toml', type: 'blob' },
        { path: 'src/app.py', type: 'blob' },
        { path: 'tests/test_app.py', type: 'blob' },
      ],
      pyprojectContent: '[project]\nname = "svc"\n[tool.pytest.ini_options]\ntestpaths = ["tests"]',
      owner: 'acme',
      repo: 'svc',
      defaultBranch: 'main',
    });

    const archContainer = document.createElement('div');
    renderArchitecture(archContainer, {
      architecture: explainer.architecture,
      owner: 'acme',
      repo: 'svc',
      defaultBranch: 'main',
    });
    expect(archContainer.textContent).toContain('START_HERE // RECOMMENDED_READING_ORDER');
    expect(archContainer.textContent).toContain('FILE_RESPONSIBILITY_MAP');
    expect(archContainer.textContent).toContain('[PARSED]');
    expect(archContainer.textContent).toContain('[INFERRED]');
    expect(archContainer.textContent).toContain('Parsed pyproject.toml');

    const setupGuides = generateSetupGuides({
      packageJsonContent: JSON.stringify({ scripts: { dev: 'vite', test: 'vitest run' } }),
      contents: [
        { name: 'package.json', type: 'file' },
        { name: 'package-lock.json', type: 'file' },
      ],
      owner: 'acme',
      repo: 'svc',
      defaultBranch: 'main',
    });

    const setupContainer = document.createElement('div');
    renderSetup(setupContainer, { guides: setupGuides, owner: 'acme', repo: 'svc' });
    expect(setupContainer.textContent).toContain('[INSTALL]');
    expect(setupContainer.textContent).toContain('[DEV]');
    expect(setupContainer.textContent).toContain('[TEST]');

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const resultsContainer = document.createElement('div');
    renderResults(resultsContainer, {
      onChangeRepo: () => {},
      data: {
        owner: 'acme',
        repo: 'svc',
        metadata: {
          name: 'svc',
          full_name: 'acme/svc',
          description: '',
          html_url: 'https://github.com/acme/svc',
          default_branch: 'main',
          open_issues_count: 0,
          stargazers_count: 10,
          forks_count: 1,
          watchers_count: 10,
        },
        defaultBranch: 'main',
        contents: [
          { name: 'package.json', type: 'file' },
          { name: 'src', type: 'dir' },
        ],
        readmeText: null,
        detection: {
          hasReadme: false,
          manifests: ['package.json'],
          ecosystems: ['Node.js'],
          dockerFiles: [],
          ciFiles: [],
          ciWorkflows: [],
          envFiles: [],
          contributingFile: null,
        },
        setupGuides,
        explainer,
        languages: { Python: 500 },
        pulse: { label: 'ACTIVE', color: '#00ff00' },
        treeEntries: [
          { path: 'pyproject.toml', type: 'blob' },
          { path: 'src/app.py', type: 'blob' },
        ],
      },
    });

    expect(resultsContainer.textContent).toContain('STRUCTURAL_OVERVIEW // README_MISSING');
    expect(resultsContainer.textContent).toContain('RUN_COMMANDS // EVIDENCE_BACKED');
    expect(resultsContainer.textContent).toContain('RECOMMENDED_READING_ORDER');
    expect(resultsContainer.textContent).toContain('FILE_BY_FILE_EXPLANATION // KEY_FILES');

    const copyBtn = resultsContainer.querySelector('.run-command-copy-btn');
    expect(copyBtn).not.toBeNull();
    copyBtn.click();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith(copyBtn.getAttribute('data-copy-cmd'));
  });

  it('fetches secondary Python manifests in analyzeRepository while keeping zero eager /issues calls', async () => {
    const fetchedUrls = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(withAnalyzeApiBridge(async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        fetchedUrls.push(url);
        const h = {
          'x-ratelimit-limit': '60',
          'x-ratelimit-remaining': '48',
          'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1800),
        };
        if (url === 'https://api.github.com/repos/acme/py-svc') {
          return makeJsonResponse(
            {
              name: 'py-svc',
              full_name: 'acme/py-svc',
              default_branch: 'main',
              size: 120,
              language: 'Python',
              open_issues_count: 2,
              html_url: 'https://github.com/acme/py-svc',
            },
            200,
            h
          );
        }
        if (url.endsWith('/readme')) return makeJsonResponse({ message: 'Not Found' }, 404, h);
        if (url.endsWith('/contents/')) {
          return makeJsonResponse(
            [
              { name: 'pyproject.toml', type: 'file', path: 'pyproject.toml' },
              { name: 'requirements.txt', type: 'file', path: 'requirements.txt' },
              { name: 'src', type: 'dir', path: 'src' },
            ],
            200,
            h
          );
        }
        if (url.includes('/git/trees/')) {
          return makeJsonResponse(
            {
              truncated: false,
              tree: [
                { path: 'pyproject.toml', type: 'blob' },
                { path: 'requirements.txt', type: 'blob' },
                { path: 'src/server.py', type: 'blob' },
              ],
            },
            200,
            h
          );
        }
        if (url.endsWith('/languages')) return makeJsonResponse({ Python: 2400 }, 200, h);
        if (url.includes('/commits')) return makeJsonResponse([], 200, h);
        if (url.includes('/contents/pyproject.toml')) {
          return makeTextResponse('[project]\nname = "py-svc"\nversion = "0.1.0"\n[project.scripts]\nsvc = "server:run"\n', 200, h);
        }
        if (url.includes('/contents/requirements.txt')) {
          return makeTextResponse('flask==3.0.0\npytest==8.2.0\n', 200, h);
        }
        return makeJsonResponse({ message: 'Not Found' }, 404, h);
      }))
    );

    const analysis = await analyzeRepository('acme', 'py-svc');
    expect(analysis.ok).toBe(true);
    const result = analysis.data;
    expect(result.explainer.structuralOverview.readmeStatus).toBe('missing');
    expect(result.explainer.structuralOverview.sourceMode).toBe('manifest-and-structure');
    expect(result.explainer.readingOrder.some((r) => r.path === 'pyproject.toml')).toBe(true);
    expect(result.explainer.architecture.fileResponsibilities.some((f) => f.path === 'requirements.txt')).toBe(true);
    expect(fetchedUrls.some((u) => u.includes('/issues'))).toBe(false);

    const cmdSummary = summarizeRunCommands(result.setupGuides);
    expect(cmdSummary.install.some((c) => c.command === 'python -m pip install -r requirements.txt')).toBe(true);
    expect(cmdSummary.test.some((c) => c.command === 'pytest')).toBe(true);
  });
});
