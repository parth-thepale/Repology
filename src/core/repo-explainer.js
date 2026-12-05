/**
 * REPOSITORY EXPLAINER & ARCHITECTURAL ANATOMY SYNTHESIZER
 * Extracts plain-English functionality explanations, key capabilities,
 * codebase anatomy (where to start reading), and foundational tech stack
 * directly from repository metadata, manifests, and README content.
 *
 * Zero hallucination: All claims are grounded directly in manifest evidence
 * and parsed README documentation.
 */

import { safeParsePackageJson } from './setup-guides.js';
import { encodePathSegments } from './formatters.js';

/**
 * Common directory roles in software engineering repositories.
 */
const DIRECTORY_ROLES = {
  src: {
    label: 'Core Source Code',
    purpose: 'Primary application logic, internal modules, and implementation files.',
    badge: 'LOGIC',
  },
  lib: {
    label: 'Library Source',
    purpose: 'Compiled or exported library code and core functional units.',
    badge: 'LIBRARY',
  },
  packages: {
    label: 'Monorepo Packages',
    purpose: 'Modular sub-packages, independent plugins, or workspace crates.',
    badge: 'PACKAGES',
  },
  cmd: {
    label: 'Command Entry Points',
    purpose: 'Main executable entry points and CLI binaries (standard Go convention).',
    badge: 'BINARIES',
  },
  pkg: {
    label: 'Public Packages',
    purpose: 'Exported packages and public APIs intended for external consumption.',
    badge: 'PUBLIC_API',
  },
  internal: {
    label: 'Private Modules',
    purpose: 'Private application packages strictly encapsulated from external imports.',
    badge: 'INTERNAL',
  },
  test: {
    label: 'Test Suite',
    purpose: 'Unit tests, end-to-end integration tests, and verification suites.',
    badge: 'TESTS',
  },
  tests: {
    label: 'Test Suite',
    purpose: 'Unit tests, regression tests, and automated test fixtures.',
    badge: 'TESTS',
  },
  __tests__: {
    label: 'Test Suite',
    purpose: 'Unit tests and behavioral test assertions.',
    badge: 'TESTS',
  },
  docs: {
    label: 'Documentation',
    purpose: 'API specifications, architectural documentation, and guides.',
    badge: 'DOCS',
  },
  documentation: {
    label: 'Documentation',
    purpose: 'Architectural documentation, user manuals, and guides.',
    badge: 'DOCS',
  },
  scripts: {
    label: 'Automation Scripts',
    purpose: 'Build automation, release pipelines, and development helper scripts.',
    badge: 'AUTOMATION',
  },
  tools: {
    label: 'Development Tooling',
    purpose: 'Internal developer utilities, generators, and linters.',
    badge: 'TOOLING',
  },
  public: {
    label: 'Static Assets',
    purpose: 'Static assets, client HTML templates, favicons, and public media.',
    badge: 'ASSETS',
  },
  assets: {
    label: 'Media Assets',
    purpose: 'Images, logos, diagrams, and illustrative documentation media.',
    badge: 'MEDIA',
  },
  examples: {
    label: 'Sample Projects',
    purpose: 'Reference implementations, tutorials, and demonstration examples.',
    badge: 'EXAMPLES',
  },
  samples: {
    label: 'Sample Projects',
    purpose: 'Reference implementations, recipes, and sample code.',
    badge: 'SAMPLES',
  },
  playground: {
    label: 'Interactive Sandbox',
    purpose: 'Development playground and test environments for manual testing.',
    badge: 'SANDBOX',
  },
  '.github': {
    label: 'GitHub Workflows & Config',
    purpose: 'CI/CD pipeline actions, issue templates, and automated workflows.',
    badge: 'CI_CD',
  },
  benchmarks: {
    label: 'Performance Benchmarks',
    purpose: 'Latency, throughput, and performance measurement benchmarks.',
    badge: 'PERF',
  },
  api: {
    label: 'API Definitions',
    purpose: 'REST endpoints, GraphQL schemas, or protobuf RPC specifications.',
    badge: 'API',
  },
  app: {
    label: 'Application Root',
    purpose: 'Top-level routing, page views, and layout containers.',
    badge: 'APP',
  },
};

/**
 * Strips markdown badges, shields, HTML tags, and markdown links from raw text.
 * @param {string} text
 * @returns {string}
 */
export function cleanMarkdownText(text = '') {
  return text
    // Remove markdown image badges e.g. [![badge](img)](link) or ![badge](img)
    .replace(/\[\!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, '')
    .replace(/\!\[[^\]]*\]\([^)]*\)/g, '')
    // Remove HTML comments
    .replace(/<!--[\s\S]*?-->/g, '')
    // Remove HTML tags e.g. <div align="center">...</div>
    .replace(/<[^>]+>/g, '')
    // Normalize markdown links [Label](url) -> Label
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Remove blockquote arrows
    .replace(/^>\s*/gm, '')
    // Remove extra whitespace
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extracts candidate feature list items from README markdown.
 * Looks for sections like "## Features", "## Highlights", "## Why X?", or leading bullet points.
 * @param {string} rawMarkdown
 * @returns {string[]}
 */
export function extractFeaturesFromReadme(rawMarkdown = '') {
  if (!rawMarkdown) return [];

  const lines = rawMarkdown.split('\n');
  const features = [];
  let inFeatureSection = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    // Check heading for feature indicator
    if (/^#{1,3}\s+(features|highlights|key features|why|capabilities|what is|core concepts)/i.test(line)) {
      inFeatureSection = true;
      continue;
    }

    // If in feature section and hit another heading, stop
    if (inFeatureSection && /^#{1,3}\s+/.test(line)) {
      break;
    }

    // Extract bullet points
    if (inFeatureSection && /^[-*•]\s+/.test(line)) {
      const clean = cleanMarkdownText(line.replace(/^[-*•]\s+/, '')).trim();
      if (clean && clean.length > 5 && clean.length < 200) {
        features.push(clean);
      }
    }
  }

  // If no dedicated section found, check for early bullet points in the first 40 lines
  if (features.length === 0) {
    const earlyLines = lines.slice(0, 45);
    for (const line of earlyLines) {
      if (/^[-*•]\s+/.test(line.trim())) {
        const clean = cleanMarkdownText(line.replace(/^[-*•]\s+/, '')).trim();
        if (clean && clean.length > 5 && clean.length < 200 && !clean.toLowerCase().includes('http')) {
          features.push(clean);
        }
      }
    }
  }

  return features.slice(0, 8);
}

/**
 * Extracts clean introductory paragraphs from README to explain what the project does.
 * @param {string} rawMarkdown
 * @param {string} defaultDescription
 * @returns {string}
 */
export function extractOverviewExplanation(rawMarkdown = '', defaultDescription = '') {
  if (!rawMarkdown) return defaultDescription || 'No detailed overview provided.';

  const cleaned = cleanMarkdownText(rawMarkdown);
  const paragraphs = cleaned.split(/\n\s*\n/);

  // Find first substantial prose paragraph (>= 40 chars, not a title, header, or bullet list)
  for (const p of paragraphs) {
    const trimmed = p.trim();
    const startsWithBullet = /^[-*•]\s+/i.test(trimmed);
    const startsWithHeading = /^#{1,6}\s+/i.test(trimmed);
    const isCopyright =
      trimmed.toLowerCase().startsWith('copyright') || trimmed.toLowerCase().startsWith('license');

    if (trimmed.length >= 40 && !startsWithHeading && !startsWithBullet && !isCopyright) {
      // Limit to 380 chars for executive punchiness
      if (trimmed.length > 380) {
        return trimmed.slice(0, 377).trim() + '...';
      }
      return trimmed;
    }
  }

  return defaultDescription || 'No detailed overview provided.';
}

/**
 * Classifies the repository project type (e.g. Monorepo, CLI Tool, Library, Framework, etc.).
 * @param {object} params
 * @param {import('./detect-project.js').RootFileEntry[]} params.contents
 * @param {object} params.metadata
 * @param {object | null} params.pkg
 * @returns {{ id: string, label: string, badge: string, icon: string, description: string }}
 */
export function classifyProjectType({ contents = [], metadata = {}, pkg = null }) {
  const fileNames = new Set(contents.map((c) => c.name));
  const desc = (metadata.description || '').toLowerCase();
  const topics = Array.isArray(metadata.topics) ? metadata.topics.map((t) => t.toLowerCase()) : [];

  // Monorepo detection
  if (
    fileNames.has('pnpm-workspace.yaml') ||
    fileNames.has('lerna.json') ||
    (pkg && (pkg.workspaces || pkg.private)) &&
    fileNames.has('packages')
  ) {
    return {
      id: 'monorepo',
      label: 'Monorepo Workspace',
      badge: '[TYPE: MONOREPO_WORKSPACE]',
      icon: '📦',
      description: 'Houses multiple coordinated packages, tools, or libraries in a single repository.',
    };
  }

  // CLI Tool detection
  if (
    (pkg && pkg.bin) ||
    fileNames.has('cmd') ||
    desc.includes('cli') ||
    desc.includes('command line') ||
    topics.includes('cli')
  ) {
    return {
      id: 'cli',
      label: 'Command-Line Interface (CLI)',
      badge: '[TYPE: CLI_TOOL]',
      icon: '⌨️',
      description: 'Executes from the command line as a developer tool or terminal utility.',
    };
  }

  // Web Framework / Frontend App
  if (
    desc.includes('framework') ||
    topics.includes('framework') ||
    fileNames.has('next.config.js') ||
    fileNames.has('vite.config.js') ||
    fileNames.has('vite.config.ts') ||
    fileNames.has('nuxt.config.js')
  ) {
    return {
      id: 'framework',
      label: 'Application / Framework',
      badge: '[TYPE: WEB_FRAMEWORK_OR_APP]',
      icon: '🌐',
      description: 'Provides application architecture, dev server, or full-stack web runtime.',
    };
  }

  // SDK / Library
  if (
    fileNames.has('src') ||
    fileNames.has('lib') ||
    desc.includes('library') ||
    desc.includes('sdk') ||
    desc.includes('client') ||
    (pkg && (pkg.main || pkg.module || pkg.exports))
  ) {
    return {
      id: 'library',
      label: 'Software Library / SDK',
      badge: '[TYPE: SOFTWARE_LIBRARY_SDK]',
      icon: '📚',
      description: 'Modular package designed to be imported as a dependency into other projects.',
    };
  }

  // Backend Service / API
  if (fileNames.has('Dockerfile') || fileNames.has('docker-compose.yml') || fileNames.has('api')) {
    return {
      id: 'service',
      label: 'Backend Service / Container',
      badge: '[TYPE: BACKEND_SERVICE]',
      icon: '🐳',
      description: 'Containerized service or server-side API application.',
    };
  }

  return {
    id: 'general',
    label: 'Open-Source Codebase',
    badge: '[TYPE: GENERAL_REPOSITORY]',
    icon: '📂',
    description: 'General open-source software project.',
  };
}

/**
 * Identifies the prime entry point where a newcomer should start reading code.
 * @param {object} params
 * @param {import('./detect-project.js').RootFileEntry[]} params.contents
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {string} params.defaultBranch
 * @param {object | null} params.pkg
 * @returns {{ path: string, url: string, reason: string }}
 */
export function identifyEntryPoint({ contents = [], owner, repo, defaultBranch = 'main', pkg = null }) {
  const fileNames = new Set(contents.map((c) => c.name));
  const baseGithub = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const branchSeg = encodePathSegments(defaultBranch || 'main');

  // 1. package.json main/exports/module
  if (pkg) {
    const exportsMain =
      typeof pkg.exports === 'string'
        ? pkg.exports
        : pkg.exports && typeof pkg.exports === 'object' && typeof pkg.exports['.'] === 'string'
        ? pkg.exports['.']
        : null;
    const entry = pkg.module || pkg.main || exportsMain;
    if (typeof entry === 'string' && entry.trim()) {
      const clean = entry.trim().replace(/^\.\//, '').replace(/^\/+/, '');
      if (clean) {
        return {
          path: clean,
          url: `${baseGithub}/blob/${branchSeg}/${encodePathSegments(clean)}`,
          reason: 'Exported primary entry point defined in package.json.',
        };
      }
    }
  }

  // 2. Monorepos -> packages folder or core package
  if (fileNames.has('packages')) {
    return {
      path: 'packages/',
      url: `${baseGithub}/tree/${branchSeg}/packages`,
      reason: 'Monorepo workspace root containing the core packages and plugins.',
    };
  }

  // 3. Go main entry point
  if (fileNames.has('cmd')) {
    return {
      path: 'cmd/',
      url: `${baseGithub}/tree/${branchSeg}/cmd`,
      reason: 'Command entry point directory where main executables are located.',
    };
  }
  if (fileNames.has('main.go')) {
    return {
      path: 'main.go',
      url: `${baseGithub}/blob/${branchSeg}/main.go`,
      reason: 'Root binary entry point where the Go runtime initializes.',
    };
  }

  // 4. Standard src directory
  if (fileNames.has('src')) {
    return {
      path: 'src/',
      url: `${baseGithub}/tree/${branchSeg}/src`,
      reason: 'Core source code directory housing implementation modules.',
    };
  }

  // 5. Standard lib directory
  if (fileNames.has('lib')) {
    return {
      path: 'lib/',
      url: `${baseGithub}/tree/${branchSeg}/lib`,
      reason: 'Primary library modules and internal implementations.',
    };
  }

  // Fallback to README
  return {
    path: 'README.md',
    url: `${baseGithub}#readme`,
    reason: 'Primary project overview and developer documentation.',
  };
}

/**
 * Maps root directories to their architectural purpose.
 * @param {import('./detect-project.js').RootFileEntry[]} contents
 * @param {string} owner
 * @param {string} repo
 * @param {string} defaultBranch
 * @returns {Array<{ name: string, label: string, purpose: string, badge: string, url: string }>}
 */
export function buildDirectoryAnatomy(contents = [], owner, repo, defaultBranch = 'main') {
  const dirs = contents.filter((c) => c.type === 'dir');
  const baseGithub = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tree/${encodePathSegments(defaultBranch || 'main')}`;

  return dirs.map((d) => {
    const role = DIRECTORY_ROLES[d.name.toLowerCase()] || {
      label: 'Directory Module',
      purpose: 'Structural repository sub-directory.',
      badge: 'DIR',
    };

    return {
      name: d.name,
      label: role.label,
      purpose: role.purpose,
      badge: `[${role.badge}]`,
      url: `${baseGithub}/${encodeURIComponent(d.name)}`,
    };
  });
}

/**
 * Extracts key dependencies and build toolchain from parsed package.json.
 * @param {object | null} pkg
 * @returns {{ runtimeDeps: string[], devToolchain: string[] }}
 */
export function extractDependenciesOverview(pkg = null) {
  if (!pkg) {
    return { runtimeDeps: [], devToolchain: [] };
  }

  const runtimeDeps = pkg.dependencies ? Object.keys(pkg.dependencies).slice(0, 8) : [];
  const devToolchain = pkg.devDependencies ? Object.keys(pkg.devDependencies).slice(0, 8) : [];

  return { runtimeDeps, devToolchain };
}

/**
 * Extracts imports and top-level symbols from an inspected entry-point source file (read-only static scan).
 * @param {string | null} sourceText
 * @param {string} [filePath='']
 * @returns {{ path: string, imports: string[], exports: string[], lineCount: number } | null}
 */
export function inspectEntrySource(sourceText, filePath = '') {
  if (!sourceText || typeof sourceText !== 'string') return null;

  const imports = new Set();
  const exports = new Set();

  for (const m of sourceText.matchAll(/import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g)) {
    imports.add(m[1]);
  }
  for (const m of sourceText.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    imports.add(m[1]);
  }
  for (const m of sourceText.matchAll(/^(?:from\s+([A-Za-z0-9_.]+)\s+import|import\s+([A-Za-z0-9_.]+))/gm)) {
    imports.add(m[1] || m[2]);
  }
  for (const m of sourceText.matchAll(/export\s+(?:async\s+)?(?:function|class|const|let)\s+([A-Za-z0-9_$]+)/g)) {
    exports.add(m[1]);
  }
  for (const m of sourceText.matchAll(/^(?:def|class|func|pub\s+fn)\s+([A-Za-z0-9_]+)/gm)) {
    exports.add(m[1]);
  }

  return {
    path: filePath,
    imports: Array.from(imports).slice(0, 12),
    exports: Array.from(exports).slice(0, 12),
    lineCount: sourceText.split(/\r?\n/).length,
  };
}

/**
 * Classifies a repository file path into an architectural layer based on observed path conventions.
 * @param {string} filePath
 */
function classifyFileLayer(filePath) {
  const lower = filePath.toLowerCase();
  const name = lower.split('/').pop() || lower;

  if (
    /^(?:src\/)?(?:main|index|app|server|cli)\.(?:js|mjs|ts|tsx|jsx|py|go|rs)$/.test(lower) ||
    /^cmd\/[^/]+\/main\.go$/.test(lower) ||
    lower === 'index.html'
  ) {
    return { area: 'entry', role: 'Application / runtime entry point' };
  }
  if (/^\.github\/workflows\/.+\.ya?ml$/.test(lower) || /^(?:\.gitlab-ci\.yml|jenkinsfile|azure-pipelines\.yml|\.travis\.yml)$/.test(lower)) {
    return { area: 'ci', role: 'CI/CD automation workflow' };
  }
  if (/(?:^|\/)(?:tests?|__tests__|spec)(?:\/|$)|\.(?:test|spec)\.[a-z]+$/.test(lower) || /^(?:vitest|jest|playwright|cypress)\.config\./.test(name)) {
    return { area: 'tests', role: 'Automated test suite / test harness' };
  }
  if (/(?:^|\/)(?:services?|api|clients?|adapters?|integrations?|providers?)(?:\/|$)/.test(lower)) {
    return { area: 'services', role: 'External services, APIs & integrations' };
  }
  if (/(?:^|\/)(?:ui|components?|views?|pages?|screens?|routes?|styles?)(?:\/|$)/.test(lower)) {
    return { area: 'ui', role: 'User interface, views & rendering' };
  }
  if (/(?:^|\/)(?:core|domain|engine|lib|pkg|internal|utils?|helpers?|models?)(?:\/|$)/.test(lower)) {
    return { area: 'core', role: 'Core business logic & domain modules' };
  }
  if (
    /^(?:package\.json|tsconfig.*\.json|pyproject\.toml|requirements.*\.txt|cargo\.toml|go\.mod|pom\.xml|build\.gradle.*|gemfile|composer\.json|dockerfile.*|containerfile.*|.*compose.*\.ya?ml|vercel\.json|netlify\.toml|makefile|cmakelists\.txt|\.env.*)$/.test(name) ||
    /\.config\.[a-z0-9]+$/.test(name)
  ) {
    return { area: 'config', role: 'Build, dependency, or runtime configuration' };
  }
  return null;
}

/**
 * Builds a source-code and file-tree grounded architecture overview.
 */
export function buildArchitectureOverview({
  treeEntries = [],
  treeTruncated = false,
  contents = [],
  pkg = null,
  entryPoint = null,
  entryInspection = null,
  ciWorkflow = null,
  detection = {},
  readmeText = null,
  metadata = {},
  owner = '',
  repo = '',
  defaultBranch = 'main',
  isEmptyRepo = false,
}) {
  const safeOwner = encodeURIComponent(owner || '');
  const safeRepo = encodeURIComponent(repo || '');
  const branchSeg = encodePathSegments(defaultBranch || 'main');
  const blobUrl = (p) => `https://github.com/${safeOwner}/${safeRepo}/blob/${branchSeg}/${encodePathSegments(p)}`;
  const treeUrl = (p) => `https://github.com/${safeOwner}/${safeRepo}/tree/${branchSeg}/${encodePathSegments(p)}`;

  const blobPaths = treeEntries.length > 0
    ? treeEntries.filter((e) => e.type === 'blob' || e.type === 'file').map((e) => e.path)
    : contents.filter((e) => e.type !== 'dir').map((e) => e.path || e.name);

  const hasTreeData = treeEntries.length > 0;
  const hasRootData = contents.length > 0;

  if (isEmptyRepo || (!hasTreeData && !hasRootData)) {
    return {
      available: false,
      treeTruncated: false,
      limitation: isEmptyRepo
        ? 'This repository is empty (no commits or files yet), so no source architecture can be inspected.'
        : 'Repository file tree could not be retrieved from GitHub API; architecture analysis is unavailable.',
      summary: 'No source tree available to summarize architecture.',
      entryPoints: [],
      modules: [],
      flowSteps: [],
      fileResponsibilities: [],
      entryInspection: null,
      confidenceBreakdown: {
        directlyObservedInFiles: [],
        fromGitHubApi: metadata?.full_name ? [`Repository metadata (${metadata.full_name})`] : [],
        inferredByRepology: [],
        missingOrUnavailable: ['Repository file tree and source files unavailable'],
      },
    };
  }

  const buckets = {
    entry: [],
    core: [],
    services: [],
    ui: [],
    config: [],
    ci: [],
    tests: [],
  };

  for (const filePath of blobPaths) {
    const classified = classifyFileLayer(filePath);
    if (classified && buckets[classified.area]) {
      buckets[classified.area].push({
        path: filePath,
        role: classified.role,
        url: blobUrl(filePath),
      });
    }
  }

  // Include package.json main/module/exports entry if not already in entry bucket
  if (entryPoint?.path && !entryPoint.path.endsWith('/') && entryPoint.path !== 'README.md') {
    if (!buckets.entry.some((e) => e.path === entryPoint.path)) {
      buckets.entry.unshift({
        path: entryPoint.path,
        role: entryPoint.reason || 'Declared package entry point',
        url: entryPoint.url || blobUrl(entryPoint.path),
      });
    }
  }

  const moduleDefs = [
    { key: 'entry', area: 'Entry Points', badge: '[ENTRY]' },
    { key: 'core', area: 'Core Business Logic', badge: '[CORE]' },
    { key: 'services', area: 'Services & Integrations', badge: '[SERVICES]' },
    { key: 'ui', area: 'UI / Views / Routes', badge: '[INTERFACE]' },
    { key: 'config', area: 'Configuration & Manifests', badge: '[CONFIG]' },
    { key: 'ci', area: 'CI/CD Workflows', badge: '[CI_CD]' },
    { key: 'tests', area: 'Build & Test Systems', badge: '[TESTS]' },
  ];

  const modules = moduleDefs
    .filter((m) => buckets[m.key].length > 0)
    .map((m) => ({
      area: m.area,
      badge: m.badge,
      count: buckets[m.key].length,
      files: buckets[m.key].slice(0, 8),
    }));

  // Build simple flow steps based on observed layers
  const flowSteps = [];
  if (buckets.entry.length > 0 || entryPoint) {
    flowSteps.push({
      step: '01',
      label: 'Bootstrap / Entry',
      detail: buckets.entry[0] ? `Starts at ${buckets.entry[0].path}` : `Starts near ${entryPoint.path}`,
      paths: buckets.entry.slice(0, 2).map((f) => f.path),
    });
  }
  if (buckets.ui.length > 0) {
    flowSteps.push({
      step: String(flowSteps.length + 1).padStart(2, '0'),
      label: 'Interface / Presentation',
      detail: `${buckets.ui.length} UI or route module(s) handle rendering and user interaction`,
      paths: buckets.ui.slice(0, 2).map((f) => f.path),
    });
  }
  if (buckets.core.length > 0) {
    flowSteps.push({
      step: String(flowSteps.length + 1).padStart(2, '0'),
      label: 'Core Logic',
      detail: `${buckets.core.length} core/domain file(s) implement primary processing`,
      paths: buckets.core.slice(0, 2).map((f) => f.path),
    });
  }
  if (buckets.services.length > 0) {
    flowSteps.push({
      step: String(flowSteps.length + 1).padStart(2, '0'),
      label: 'Services / External I/O',
      detail: `${buckets.services.length} service/API file(s) manage data fetching or external integrations`,
      paths: buckets.services.slice(0, 2).map((f) => f.path),
    });
  }
  if (buckets.tests.length > 0 || buckets.ci.length > 0) {
    flowSteps.push({
      step: String(flowSteps.length + 1).padStart(2, '0'),
      label: 'Verification & CI',
      detail: `${buckets.tests.length} test file(s) and ${buckets.ci.length} CI workflow(s) verify builds`,
      paths: [...buckets.ci.slice(0, 1), ...buckets.tests.slice(0, 1)].map((f) => f.path),
    });
  }

  // Build file responsibility list (prioritized across layers)
  const fileResponsibilities = [
    ...buckets.entry.slice(0, 3),
    ...buckets.core.slice(0, 4),
    ...buckets.services.slice(0, 3),
    ...buckets.ui.slice(0, 3),
    ...buckets.config.slice(0, 3),
    ...buckets.ci.slice(0, 2),
    ...buckets.tests.slice(0, 2),
  ].slice(0, 16);

  // If flat repo without matched layers, include root files honestly
  if (fileResponsibilities.length === 0) {
    for (const c of contents.slice(0, 10)) {
      const p = c.path || c.name;
      fileResponsibilities.push({
        path: p,
        role: c.type === 'dir' ? 'Top-level directory' : 'Repository root file',
        url: c.type === 'dir' ? treeUrl(p) : blobUrl(p),
      });
    }
  }

  const summaryParts = [];
  if (buckets.entry.length > 0) summaryParts.push(`Entry point observed at ${buckets.entry[0].path}`);
  if (buckets.core.length > 0) summaryParts.push(`${buckets.core.length} core logic module(s)`);
  if (buckets.services.length > 0) summaryParts.push(`${buckets.services.length} service/API file(s)`);
  if (buckets.ui.length > 0) summaryParts.push(`${buckets.ui.length} UI/view file(s)`);
  if (buckets.tests.length > 0) summaryParts.push(`${buckets.tests.length} test file(s)`);
  if (buckets.ci.length > 0) summaryParts.push(`${buckets.ci.length} CI workflow(s)`);

  const summary =
    summaryParts.length > 0
      ? `Observed ${hasTreeData ? 'across repository file tree' : 'in root directory'}: ${summaryParts.join(', ')}.`
      : `Observed ${contents.length} root-level entries without standard src/services/test folder conventions.`;

  let limitation = null;
  if (!hasTreeData) {
    limitation = 'Recursive git tree was unavailable; architecture reflects root-level directory contents only.';
  } else if (treeTruncated) {
    limitation = 'GitHub truncated the recursive file tree due to repository size; deeper nested modules may be omitted.';
  } else if (!entryInspection) {
    limitation = 'Module responsibilities are inferred from observed file paths and manifests; source file contents beyond manifests were not parsed.';
  }

  // Confidence Breakdown (Priority 3D)
  const directlyObservedInFiles = [];
  if (hasRootData) directlyObservedInFiles.push(`Root listing (${contents.length} entries)`);
  if (hasTreeData) directlyObservedInFiles.push(`File tree (${treeEntries.length} paths${treeTruncated ? ', truncated' : ''})`);
  if (pkg) directlyObservedInFiles.push('package.json manifest & scripts');
  if (ciWorkflow?.path) directlyObservedInFiles.push(`CI workflow (${ciWorkflow.path})`);
  if (entryInspection?.path) directlyObservedInFiles.push(`Entry source (${entryInspection.path}, ${entryInspection.lineCount} lines)`);
  if (readmeText) directlyObservedInFiles.push(`${detection.readmeFile || 'README.md'} documentation`);

  const fromGitHubApi = [];
  if (metadata?.language) fromGitHubApi.push(`Primary language: ${metadata.language}`);
  if (typeof metadata?.stargazers_count === 'number') fromGitHubApi.push('Stars, forks, open issues/PRs count, and push timestamp');
  if (metadata?.license?.spdx_id) fromGitHubApi.push(`License SPDX: ${metadata.license.spdx_id}`);

  const inferredByRepology = [
    'Project type classification and top-level directory roles',
    hasTreeData ? 'Architectural layer grouping from file paths' : 'Entry point heuristic from root files',
    'Suggested install/build commands from lockfiles and manifests (not executed)',
  ];

  const missingOrUnavailable = [];
  if (!readmeText) missingOrUnavailable.push('README file missing or unavailable');
  if (!detection?.manifests?.length) missingOrUnavailable.push('No recognized package manifest in root');
  if (!hasTreeData) missingOrUnavailable.push('Nested source tree not available');
  if (treeTruncated) missingOrUnavailable.push('Recursive tree truncated by GitHub');
  if (!ciWorkflow?.path) missingOrUnavailable.push('No CI workflow YAML inspected');
  if (!entryInspection) missingOrUnavailable.push('Source file bodies not statically parsed');

  return {
    available: true,
    treeTruncated,
    limitation,
    summary,
    entryPoints: buckets.entry.slice(0, 4),
    modules,
    flowSteps,
    fileResponsibilities,
    entryInspection,
    confidenceBreakdown: {
      directlyObservedInFiles,
      fromGitHubApi,
      inferredByRepology,
      missingOrUnavailable,
    },
  };
}

/**
 * Comprehensive repository functionality and architectural explanation generator.
 * @param {object} params
 * @param {object} params.metadata
 * @param {string | null} params.readmeText
 * @param {import('./detect-project.js').RootFileEntry[]} params.contents
 * @param {string | object | null} [params.packageJsonContent]
 * @param {Array<{ path: string, type?: string }>} [params.treeEntries]
 * @param {boolean} [params.treeTruncated]
 * @param {string | null} [params.entrySourceText]
 * @param {string | null} [params.entrySourcePath]
 * @param {{ path: string, content: string } | null} [params.ciWorkflow]
 * @param {object} [params.detection]
 * @param {boolean} [params.isEmptyRepo]
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {string} [params.defaultBranch='main']
 * @returns {object}
 */
export function explainRepository({
  metadata = {},
  readmeText = null,
  contents = [],
  packageJsonContent = null,
  treeEntries = [],
  treeTruncated = false,
  entrySourceText = null,
  entrySourcePath = null,
  ciWorkflow = null,
  detection = {},
  isEmptyRepo = false,
  owner = '',
  repo = '',
  defaultBranch = 'main',
}) {
  const pkg = safeParsePackageJson(packageJsonContent);

  const elevatorPitch = metadata.description || 'Open-source software repository.';
  const overviewExplanation = extractOverviewExplanation(readmeText, elevatorPitch);
  const features = extractFeaturesFromReadme(readmeText);
  const projectType = classifyProjectType({ contents, metadata, pkg });
  const entryPoint = identifyEntryPoint({ contents, owner, repo, defaultBranch, pkg });
  const directoryAnatomy = buildDirectoryAnatomy(contents, owner, repo, defaultBranch);
  const { runtimeDeps, devToolchain } = extractDependenciesOverview(pkg);
  const entryInspection = inspectEntrySource(entrySourceText, entrySourcePath || entryPoint.path);
  const architecture = buildArchitectureOverview({
    treeEntries,
    treeTruncated,
    contents,
    pkg,
    entryPoint,
    entryInspection,
    ciWorkflow,
    detection,
    readmeText,
    metadata,
    owner,
    repo,
    defaultBranch,
    isEmptyRepo,
  });

  return {
    elevatorPitch,
    overviewExplanation,
    features,
    projectType,
    entryPoint,
    directoryAnatomy,
    runtimeDeps,
    devToolchain,
    architecture,
  };
}
