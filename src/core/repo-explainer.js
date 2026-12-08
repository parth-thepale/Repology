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
import { encodePathSegments, toGithubHeadingAnchor, buildGithubFileUrl } from './formatters.js';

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

function parsePyprojectMetadata(tomlText = '') {
  if (!tomlText || typeof tomlText !== 'string') return null;
  const projectBlock = tomlText.match(/\[project\]([\s\S]*?)(?:\n\[|$)/i)?.[1] || '';
  const poetryBlock = tomlText.match(/\[tool\.poetry\]([\s\S]*?)(?:\n\[|$)/i)?.[1] || '';
  const headerBlock = projectBlock || poetryBlock || '';
  const name = headerBlock.match(/^\s*name\s*=\s*["']([^"']+)["']/m)?.[1] || null;
  const description = headerBlock.match(/^\s*description\s*=\s*["']([^"']+)["']/m)?.[1] || null;
  const buildBackend = tomlText.match(/^\s*build-backend\s*=\s*["']([^"']+)["']/m)?.[1] || null;

  const scripts = [];
  const scriptsMatch = tomlText.match(/\[(?:project\.scripts|tool\.poetry\.scripts)\]([\s\S]*?)(?:\n\[|$)/i);
  if (scriptsMatch) {
    for (const line of scriptsMatch[1].split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z0-9_.-]+)\s*=\s*["']([^"']+)["']/);
      if (m) scripts.push({ name: m[1], target: m[2] });
    }
  }

  const hasPytest = /\[tool\.pytest(?:\.ini_options)?\]|\bpytest\b/i.test(tomlText);
  const hasPoetry = /\[tool\.poetry\]/i.test(tomlText);
  return {
    name,
    description,
    buildBackend,
    scripts: scripts.slice(0, 8),
    hasPytest,
    hasPoetry,
  };
}

function parseRequirementsSummary(reqText = '') {
  if (!reqText || typeof reqText !== 'string') return null;
  const pkgs = [];
  for (const raw of reqText.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line || line.startsWith('-')) continue;
    const pkgName = line.split(/[=<>!~;[\s]/)[0].trim();
    if (pkgName) pkgs.push(pkgName);
  }
  if (pkgs.length === 0) return null;
  const lowerSet = new Set(pkgs.map((p) => p.toLowerCase()));
  return {
    count: pkgs.length,
    packages: pkgs.slice(0, 8),
    hasPytest: lowerSet.has('pytest'),
    frameworks: ['fastapi', 'flask', 'django', 'click', 'typer'].filter((f) => lowerSet.has(f)),
  };
}

/**
 * Resolves the README section heading that backs extracted overview & feature claims.
 * @param {string} rawMarkdown
 * @returns {{ overviewHeading: string | null, overviewFromReadme: boolean, featuresHeading: string | null }}
 */
function resolveReadmeSectionProvenance(rawMarkdown = '') {
  if (!rawMarkdown || typeof rawMarkdown !== 'string') {
    return { overviewHeading: null, overviewFromReadme: false, featuresHeading: null };
  }

  let featuresHeading = null;
  const lines = rawMarkdown.split('\n');
  for (const raw of lines) {
    const line = raw.trim();
    const m = line.match(/^#{1,3}\s+(features|highlights|key features|why|capabilities|what is|core concepts)\b(.*)$/i);
    if (m) {
      featuresHeading = line.replace(/^#{1,3}\s+/, '').trim();
      break;
    }
  }

  const cleaned = cleanMarkdownText(rawMarkdown);
  const paragraphs = cleaned.split(/\n\s*\n/);
  let overviewFromReadme = false;
  for (const p of paragraphs) {
    const trimmed = p.trim();
    const startsWithBullet = /^[-*•]\s+/i.test(trimmed);
    const startsWithHeading = /^#{1,6}\s+/i.test(trimmed);
    const isCopyright =
      trimmed.toLowerCase().startsWith('copyright') || trimmed.toLowerCase().startsWith('license');
    if (trimmed.length >= 40 && !startsWithHeading && !startsWithBullet && !isCopyright) {
      overviewFromReadme = true;
      break;
    }
  }

  let overviewHeading = null;
  if (overviewFromReadme) {
    for (const raw of lines) {
      const h = raw.trim().match(/^#{1,3}\s+(.+?)\s*#*$/);
      if (h) {
        overviewHeading = h[1].replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim();
        break;
      }
    }
  }

  return { overviewHeading, overviewFromReadme, featuresHeading };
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
    fileNames.has('turbo.json') ||
    fileNames.has('nx.json') ||
    ((pkg && (pkg.workspaces || pkg.private)) && (fileNames.has('packages') || fileNames.has('apps')))
  ) {
    const evidencePaths = [
      fileNames.has('pnpm-workspace.yaml') ? 'pnpm-workspace.yaml' : null,
      fileNames.has('lerna.json') ? 'lerna.json' : null,
      fileNames.has('turbo.json') ? 'turbo.json' : null,
      fileNames.has('nx.json') ? 'nx.json' : null,
      pkg && (pkg.workspaces || pkg.private) ? 'package.json' : null,
      fileNames.has('packages') ? 'packages' : null,
      fileNames.has('apps') ? 'apps' : null,
    ].filter(Boolean);
    return {
      id: 'monorepo',
      label: 'Monorepo Workspace',
      badge: '[TYPE: MONOREPO_WORKSPACE]',
      icon: '📦',
      description: 'Houses multiple coordinated packages, tools, or libraries in a single repository.',
      provenance: 'inferred',
      evidencePaths,
      evidenceReason: `Inferred from ${evidencePaths.join(' + ')}`,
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
    const evidencePaths = [
      pkg && pkg.bin ? 'package.json' : null,
      fileNames.has('cmd') ? 'cmd' : null,
    ].filter(Boolean);
    return {
      id: 'cli',
      label: 'Command-Line Interface (CLI)',
      badge: '[TYPE: CLI_TOOL]',
      icon: '⌨️',
      description: 'Executes from the command line as a developer tool or terminal utility.',
      provenance: 'inferred',
      evidencePaths,
      evidenceReason: evidencePaths.length
        ? `Inferred from ${evidencePaths.join(', ')}`
        : 'Inferred from repository description/topics',
    };
  }

  // Web Framework / Frontend App
  const fwConfigs = ['next.config.js', 'vite.config.js', 'vite.config.ts', 'nuxt.config.js'].filter((f) => fileNames.has(f));
  if (desc.includes('framework') || topics.includes('framework') || fwConfigs.length > 0) {
    return {
      id: 'framework',
      label: 'Application / Framework',
      badge: '[TYPE: WEB_FRAMEWORK_OR_APP]',
      icon: '🌐',
      description: 'Provides application architecture, dev server, or full-stack web runtime.',
      provenance: 'inferred',
      evidencePaths: fwConfigs,
      evidenceReason: fwConfigs.length
        ? `Inferred from ${fwConfigs.join(', ')}`
        : 'Inferred from repository description/topics',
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
    const evidencePaths = [
      pkg && (pkg.main || pkg.module || pkg.exports) ? 'package.json' : null,
      fileNames.has('src') ? 'src' : null,
      fileNames.has('lib') ? 'lib' : null,
    ].filter(Boolean);
    return {
      id: 'library',
      label: 'Software Library / SDK',
      badge: '[TYPE: SOFTWARE_LIBRARY_SDK]',
      icon: '📚',
      description: 'Modular package designed to be imported as a dependency into other projects.',
      provenance: 'inferred',
      evidencePaths,
      evidenceReason: evidencePaths.length
        ? `Inferred from ${evidencePaths.join(', ')}`
        : 'Inferred from repository description',
    };
  }

  // Backend Service / API
  const servicePaths = ['Dockerfile', 'docker-compose.yml', 'api'].filter((f) => fileNames.has(f));
  if (servicePaths.length > 0) {
    return {
      id: 'service',
      label: 'Backend Service / Container',
      badge: '[TYPE: BACKEND_SERVICE]',
      icon: '🐳',
      description: 'Containerized service or server-side API application.',
      provenance: 'inferred',
      evidencePaths: servicePaths,
      evidenceReason: `Inferred from ${servicePaths.join(', ')}`,
    };
  }

  return {
    id: 'general',
    label: 'Open-Source Codebase',
    badge: '[TYPE: GENERAL_REPOSITORY]',
    icon: '📂',
    description: 'General open-source software project.',
    provenance: 'inferred',
    evidencePaths: [],
    evidenceReason: 'Default fallback classification',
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
 * @returns {{ path: string, url: string, reason: string, provenance?: string, sourcePath?: string, sourceUrl?: string }}
 */
export function identifyEntryPoint({
  contents = [],
  treeEntries = [],
  owner,
  repo,
  defaultBranch = 'main',
  pkg = null,
  pyprojectMeta = null,
}) {
  const fileNames = new Set(contents.map((c) => c.name));
  const baseGithub = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const branchSeg = encodePathSegments(defaultBranch || 'main');

  // 1. package.json main/exports/module/bin
  if (pkg) {
    const exportsMain =
      typeof pkg.exports === 'string'
        ? pkg.exports
        : pkg.exports && typeof pkg.exports === 'object' && typeof pkg.exports['.'] === 'string'
        ? pkg.exports['.']
        : null;
    const binEntry =
      typeof pkg.bin === 'string'
        ? pkg.bin
        : pkg.bin && typeof pkg.bin === 'object'
        ? Object.values(pkg.bin).find((v) => typeof v === 'string')
        : null;
    const entry = pkg.module || pkg.main || exportsMain || binEntry;
    const entryField = pkg.module
      ? 'module'
      : pkg.main
      ? 'main'
      : exportsMain
      ? 'exports["."]'
      : binEntry
      ? 'bin'
      : 'main';
    if (typeof entry === 'string' && entry.trim()) {
      const clean = entry.trim().replace(/^\.\//, '').replace(/^\/+/, '');
      if (clean) {
        return {
          path: clean,
          url: `${baseGithub}/blob/${branchSeg}/${encodePathSegments(clean)}`,
          reason: `Exported primary entry point declared in package.json (${entryField}).`,
          provenance: 'parsed',
          sourcePath: 'package.json',
          sourceUrl: `${baseGithub}/blob/${branchSeg}/package.json`,
        };
      }
    }
  }

  // 2. Concrete root entry files (Python, JS/TS, Rust, Go)
  const concreteRootEntry = ['main.py', 'app.py', 'cli.py', 'manage.py', 'server.py', 'index.js', 'index.ts', 'main.js', 'main.ts', 'main.go', 'index.html'].find((f) =>
    fileNames.has(f)
  );
  if (concreteRootEntry) {
    return {
      path: concreteRootEntry,
      url: `${baseGithub}/blob/${branchSeg}/${encodePathSegments(concreteRootEntry)}`,
      reason: `Conventional executable/application entry file observed in repository root (${concreteRootEntry}).`,
      provenance: 'inferred',
      sourcePath: concreteRootEntry,
      sourceUrl: `${baseGithub}/blob/${branchSeg}/${encodePathSegments(concreteRootEntry)}`,
    };
  }

  // 3. Monorepos -> packages or apps folder
  if (fileNames.has('packages')) {
    return {
      path: 'packages/',
      url: `${baseGithub}/tree/${branchSeg}/packages`,
      reason: 'Monorepo workspace root containing the core packages and plugins.',
      provenance: 'inferred',
      sourcePath: 'packages',
      sourceUrl: `${baseGithub}/tree/${branchSeg}/packages`,
    };
  }
  if (fileNames.has('apps')) {
    return {
      path: 'apps/',
      url: `${baseGithub}/tree/${branchSeg}/apps`,
      reason: 'Monorepo applications directory containing workspace apps.',
      provenance: 'inferred',
      sourcePath: 'apps',
      sourceUrl: `${baseGithub}/tree/${branchSeg}/apps`,
    };
  }

  // 4. Nested entry point discovered inside recursive tree when available
  const treeEntryFile = (treeEntries || []).find(
    (t) =>
      t?.type === 'blob' &&
      /^(?:src|lib|app)\/(?:main|index|app|server|cli|__main__|__init__)\.(?:js|mjs|ts|tsx|py|go|rs)$/i.test(t.path || '')
  )?.path;
  if (treeEntryFile) {
    return {
      path: treeEntryFile,
      url: `${baseGithub}/blob/${branchSeg}/${encodePathSegments(treeEntryFile)}`,
      reason: `Source entry file located in recursive file tree (${treeEntryFile}).`,
      provenance: 'inferred',
      sourcePath: treeEntryFile,
      sourceUrl: `${baseGithub}/blob/${branchSeg}/${encodePathSegments(treeEntryFile)}`,
    };
  }

  // 5. Go cmd directory
  if (fileNames.has('cmd')) {
    return {
      path: 'cmd/',
      url: `${baseGithub}/tree/${branchSeg}/cmd`,
      reason: 'Command entry point directory where main executables are located.',
      provenance: 'inferred',
      sourcePath: 'cmd',
      sourceUrl: `${baseGithub}/tree/${branchSeg}/cmd`,
    };
  }

  // 6. Standard src directory
  if (fileNames.has('src')) {
    return {
      path: 'src/',
      url: `${baseGithub}/tree/${branchSeg}/src`,
      reason: 'Core source code directory housing implementation modules.',
      provenance: 'inferred',
      sourcePath: 'src',
      sourceUrl: `${baseGithub}/tree/${branchSeg}/src`,
    };
  }

  // 7. Standard lib directory
  if (fileNames.has('lib')) {
    return {
      path: 'lib/',
      url: `${baseGithub}/tree/${branchSeg}/lib`,
      reason: 'Primary library modules and internal implementations.',
      provenance: 'inferred',
      sourcePath: 'lib',
      sourceUrl: `${baseGithub}/tree/${branchSeg}/lib`,
    };
  }

  // Fallback to Python CLI entry hint if declared in pyproject.toml
  if (pyprojectMeta?.scripts?.length > 0) {
    return {
      path: 'pyproject.toml',
      url: `${baseGithub}/blob/${branchSeg}/pyproject.toml`,
      reason: `CLI entrypoint script(s) declared in pyproject.toml (${pyprojectMeta.scripts.map((s) => `${s.name} -> ${s.target}`).join(', ')}).`,
      provenance: 'parsed',
      sourcePath: 'pyproject.toml',
      sourceUrl: `${baseGithub}/blob/${branchSeg}/pyproject.toml`,
    };
  }

  // Fallback to README
  return {
    path: 'README.md',
    url: `${baseGithub}#readme`,
    reason: 'Primary project overview and developer documentation.',
    provenance: 'fallback',
    sourcePath: 'README.md',
    sourceUrl: `${baseGithub}#readme`,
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
  treeError = null,
  contents = [],
  pkg = null,
  pyprojectMeta = null,
  requirementsSummary = null,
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
      readingOrder: [],
      entryInspection: null,
      confidenceBreakdown: {
        directlyObservedInFiles: [],
        fromGitHubApi: metadata?.full_name ? [`Repository metadata (${metadata.full_name})`] : [],
        inferredByRepology: [],
        missingOrUnavailable: ['Repository file tree and source files unavailable'],
        evidenceLinks: [],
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
        kind: 'file',
        role: classified.role,
        evidence: `Path convention match (${filePath})`,
        provenance: classified.area === 'ci' ? 'parsed' : 'inferred',
        url: blobUrl(filePath),
      });
    }
  }

  // Include package.json main/module/exports entry if not already in entry bucket
  if (entryPoint?.path && !entryPoint.path.endsWith('/') && entryPoint.path !== 'README.md') {
    const existingIdx = buckets.entry.findIndex((e) => e.path === entryPoint.path);
    const parsedEntryItem = {
      path: entryPoint.path,
      kind: 'file',
      role: entryPoint.reason || 'Declared package entry point',
      evidence: entryPoint.sourcePath ? `Declared in ${entryPoint.sourcePath}` : 'Repository entry pattern',
      provenance: entryPoint.provenance === 'parsed' ? 'parsed' : 'inferred',
      url: entryPoint.url || blobUrl(entryPoint.path),
    };
    if (existingIdx !== -1) {
      buckets.entry[existingIdx] = parsedEntryItem;
    } else {
      buckets.entry.unshift(parsedEntryItem);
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
      provenance: entryInspection ? 'parsed' : 'inferred',
    });
  }
  if (buckets.ui.length > 0) {
    flowSteps.push({
      step: String(flowSteps.length + 1).padStart(2, '0'),
      label: 'Interface / Presentation',
      detail: `${buckets.ui.length} UI or route module(s) handle rendering and user interaction`,
      paths: buckets.ui.slice(0, 2).map((f) => f.path),
      provenance: 'inferred',
    });
  }
  if (buckets.core.length > 0) {
    flowSteps.push({
      step: String(flowSteps.length + 1).padStart(2, '0'),
      label: 'Core Logic',
      detail: `${buckets.core.length} core/domain file(s) implement primary processing`,
      paths: buckets.core.slice(0, 2).map((f) => f.path),
      provenance: 'inferred',
    });
  }
  if (buckets.services.length > 0) {
    flowSteps.push({
      step: String(flowSteps.length + 1).padStart(2, '0'),
      label: 'Services / External I/O',
      detail: `${buckets.services.length} service/API file(s) manage data fetching or external integrations`,
      paths: buckets.services.slice(0, 2).map((f) => f.path),
      provenance: 'inferred',
    });
  }
  if (buckets.tests.length > 0 || buckets.ci.length > 0) {
    flowSteps.push({
      step: String(flowSteps.length + 1).padStart(2, '0'),
      label: 'Verification & CI',
      detail: `${buckets.tests.length} test file(s) and ${buckets.ci.length} CI workflow(s) verify builds`,
      paths: [...buckets.ci.slice(0, 1), ...buckets.tests.slice(0, 1)].map((f) => f.path),
      provenance: 'inferred',
    });
  }

  // Build file-by-file responsibility map covering manifests, entry points, dirs, workspace packages, configs, tests & fallback root files
  const respMap = new Map();
  const addResponsibility = (entry) => {
    if (!entry?.path || respMap.has(entry.path)) return;
    respMap.set(entry.path, entry);
  };

  for (const item of buckets.entry.slice(0, 3)) addResponsibility(item);

  // Parsed manifests first with concrete evidence
  const manifestDescriptions = {
    'package.json': {
      role: pkg?.description
        ? `Node.js manifest ("${pkg.name || repo}") declaring ${Object.keys(pkg?.scripts || {}).length} script(s) & dependencies`
        : 'Node.js package manifest, dependency list & scripts',
      evidence: pkg ? 'Parsed package.json' : 'package.json detected in root',
      provenance: pkg ? 'parsed' : 'inferred',
    },
    'pyproject.toml': {
      role: pyprojectMeta?.description
        ? `Python PEP 517/621 manifest (${pyprojectMeta.description})`
        : 'Python build configuration, dependencies & tool settings',
      evidence: pyprojectMeta ? 'Parsed pyproject.toml' : 'pyproject.toml detected in root',
      provenance: pyprojectMeta ? 'parsed' : 'inferred',
    },
    'requirements.txt': {
      role: requirementsSummary
        ? `Python dependency list (${requirementsSummary.count} package(s)${
            requirementsSummary.frameworks.length ? `: ${requirementsSummary.frameworks.join(', ')}` : ''
          })`
        : 'Python pip package dependencies',
      evidence: requirementsSummary ? 'Parsed requirements.txt' : 'requirements.txt detected in root',
      provenance: requirementsSummary ? 'parsed' : 'inferred',
    },
    'go.mod': { role: 'Go module path & dependency graph', evidence: 'go.mod file in root', provenance: 'inferred' },
    'Cargo.toml': { role: 'Rust Cargo crate manifest & dependencies', evidence: 'Cargo.toml file in root', provenance: 'inferred' },
  };
  const effectiveManifests = new Set(detection?.manifests || []);
  for (const m of ['package.json', 'pyproject.toml', 'requirements.txt', 'go.mod', 'Cargo.toml']) {
    if (contents.some((c) => (c.name || '').toLowerCase() === m.toLowerCase())) effectiveManifests.add(m);
  }
  if (pkg) effectiveManifests.add('package.json');
  if (pyprojectMeta) effectiveManifests.add('pyproject.toml');
  if (requirementsSummary) effectiveManifests.add('requirements.txt');

  for (const m of effectiveManifests) {
    const info = manifestDescriptions[m];
    if (info) {
      addResponsibility({ path: m, kind: 'file', ...info, url: blobUrl(m) });
    }
  }

  // Root directories (including monorepo workspaces & sub-packages when tree available)
  for (const c of contents.filter((item) => item.type === 'dir')) {
    const dirName = c.name.toLowerCase();
    const knownRole = DIRECTORY_ROLES[dirName];
    const p = `${c.name}/`;
    addResponsibility({
      path: p,
      kind: 'dir',
      role: knownRole ? `${knownRole.label}: ${knownRole.purpose}` : 'Top-level directory (contents not inspected)',
      evidence: knownRole
        ? `Standard ${c.name}/ directory name convention${
            (dirName === 'packages' || dirName === 'apps') && (pkg?.workspaces || contents.some((x) => x.name === 'pnpm-workspace.yaml'))
              ? ' + workspace config'
              : ''
          }`
        : 'Listed in root directory; subdirectories/files not parsed',
      provenance: 'inferred',
      url: treeUrl(c.name),
    });
  }

  // Monorepo sub-packages discovered in recursive tree (e.g., packages/foo, apps/web)
  if (hasTreeData) {
    const subPkgs = treeEntries
      .filter((t) => t.type === 'tree' && /^(?:packages|apps|crates|libs)\/[^/]+$/i.test(t.path || ''))
      .slice(0, 4);
    for (const sp of subPkgs) {
      addResponsibility({
        path: `${sp.path}/`,
        kind: 'dir',
        role: 'Workspace sub-package module',
        evidence: 'Direct child directory under monorepo workspace root',
        provenance: pkg?.workspaces ? 'parsed' : 'inferred',
        url: treeUrl(sp.path),
      });
    }
  }

  for (const item of [
    ...buckets.core.slice(0, 4),
    ...buckets.services.slice(0, 3),
    ...buckets.ui.slice(0, 3),
    ...buckets.config.slice(0, 4),
    ...buckets.ci.slice(0, 2),
    ...buckets.tests.slice(0, 2),
  ]) {
    addResponsibility(item);
  }

  // Remaining root files not yet covered: never guess responsibility from unknown filenames
  for (const c of contents.filter((item) => item.type !== 'dir').slice(0, 8)) {
    const p = c.path || c.name;
    const lower = p.toLowerCase();
    if (lower.startsWith('readme')) {
      addResponsibility({
        path: p,
        kind: 'file',
        role: readmeText ? 'Repository overview & usage documentation' : 'README documentation file',
        evidence: readmeText ? 'Parsed README markdown in repository' : 'README filename in root',
        provenance: readmeText ? 'parsed' : 'inferred',
        url: blobUrl(p),
      });
    } else {
      addResponsibility({
        path: p,
        kind: 'file',
        role: 'Repository root file (responsibility unverified without reading contents)',
        evidence: 'Root filename only; file contents were not parsed',
        provenance: 'inferred',
        url: blobUrl(p),
      });
    }
  }

  const fileResponsibilities = Array.from(respMap.values()).slice(0, 18);

  // Build Contributor Starting-Point / Recommended Reading Order
  const readingOrder = [];
  const addedReadPaths = new Set();
  const pushReadStep = (item) => {
    if (!item?.path || addedReadPaths.has(item.path)) return;
    addedReadPaths.add(item.path);
    readingOrder.push({ step: readingOrder.length + 1, ...item });
  };

  if (detection?.readmeFile && readmeText && readmeText.trim().length > 0) {
    pushReadStep({
      path: detection.readmeFile,
      kind: 'file',
      reason: 'Start with project overview and documented workflow.',
      evidence: 'README content parsed',
      provenance: 'parsed',
      url: blobUrl(detection.readmeFile),
    });
  }
  const primaryManifest =
    ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod'].find((m) =>
      (detection?.manifests || []).includes(m) || contents.some((c) => c.name === m)
    ) ||
    (detection?.manifests || [])[0] ||
    (pkg ? 'package.json' : pyprojectMeta ? 'pyproject.toml' : requirementsSummary ? 'requirements.txt' : null) ||
    contents.find((c) => ['package.json', 'pyproject.toml', 'requirements.txt', 'go.mod', 'Cargo.toml'].includes(c.name))?.name ||
    null;
  if (primaryManifest) {
    pushReadStep({
      path: primaryManifest,
      kind: 'file',
      reason: `Inspect declared dependencies, tooling config, and runnable scripts in ${primaryManifest}.`,
      evidence: 'Package manifest in root',
      provenance: 'parsed',
      url: blobUrl(primaryManifest),
    });
  }
  if (entryPoint?.path && entryPoint.path !== 'README.md') {
    pushReadStep({
      path: entryPoint.path,
      kind: entryPoint.path.endsWith('/') ? 'dir' : 'file',
      reason: entryPoint.reason || 'Primary code entry point to understand execution flow.',
      evidence: entryPoint.sourcePath ? `Source: ${entryPoint.sourcePath}` : 'Structural entry detection',
      provenance: entryPoint.provenance === 'parsed' ? 'parsed' : 'inferred',
      url: entryPoint.url,
    });
  }
  if (ciWorkflow?.path) {
    pushReadStep({
      path: ciWorkflow.path,
      kind: 'file',
      reason: 'Review exact automated build, lint, and test commands executed in CI.',
      evidence: 'CI workflow YAML parsed',
      provenance: 'parsed',
      url: blobUrl(ciWorkflow.path),
    });
  } else if (buckets.tests[0]) {
    pushReadStep({
      path: buckets.tests[0].path,
      kind: 'file',
      reason: 'Check existing tests to see verified behavior and test setup.',
      evidence: buckets.tests[0].evidence,
      provenance: 'inferred',
      url: buckets.tests[0].url,
    });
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
  if (!hasTreeData || treeError) {
    limitation = 'Recursive git tree was unavailable; architecture reflects root-level directory contents only.';
  } else if (treeTruncated) {
    limitation = 'GitHub truncated the recursive file tree due to repository size; deeper nested modules may be omitted.';
  } else if (!entryInspection) {
    limitation = 'Module responsibilities beyond parsed manifests/CI are inferred from observed file paths; source bodies were not parsed.';
  }

  // Confidence Breakdown (Priority 3D + Phase A Provenance Links)
  const directlyObservedInFiles = [];
  const evidenceLinks = [];
  if (hasRootData) {
    directlyObservedInFiles.push(`Root listing (${contents.length} entries)`);
    evidenceLinks.push({ label: 'Repository root', path: '', url: `https://github.com/${safeOwner}/${safeRepo}/tree/${branchSeg}`, kind: 'parsed' });
  }
  if (hasTreeData) {
    directlyObservedInFiles.push(`File tree (${treeEntries.length} paths${treeTruncated ? ', truncated' : ''})`);
  }
  if (pkg) {
    directlyObservedInFiles.push('package.json manifest & scripts');
    evidenceLinks.push({ label: 'package.json', path: 'package.json', url: blobUrl('package.json'), kind: 'parsed' });
  }
  if (ciWorkflow?.path) {
    directlyObservedInFiles.push(`CI workflow (${ciWorkflow.path})`);
    evidenceLinks.push({ label: ciWorkflow.path, path: ciWorkflow.path, url: blobUrl(ciWorkflow.path), kind: 'parsed' });
  }
  if (entryInspection?.path) {
    directlyObservedInFiles.push(`Entry source (${entryInspection.path}, ${entryInspection.lineCount} lines)`);
    evidenceLinks.push({ label: entryInspection.path, path: entryInspection.path, url: blobUrl(entryInspection.path), kind: 'parsed' });
  }
  if (readmeText) {
    const rmFile = detection.readmeFile || 'README.md';
    directlyObservedInFiles.push(`${rmFile} documentation`);
    evidenceLinks.push({ label: rmFile, path: rmFile, url: blobUrl(rmFile), kind: 'parsed' });
  }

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
    readingOrder,
    entryInspection,
    confidenceBreakdown: {
      directlyObservedInFiles,
      fromGitHubApi,
      inferredByRepology,
      missingOrUnavailable,
      evidenceLinks,
    },
  };
}

/**
 * Derives a structural overview from manifests, scripts, configs, and directory layout,
 * avoiding generic boilerplate when README is missing/insufficient or evidence is sparse.
 */
export function buildStructuralOverview({
  metadata = {},
  readmeText = null,
  readmeProv = { overviewFromReadme: false },
  contents = [],
  treeEntries = [],
  treeTruncated = false,
  pkg = null,
  pyprojectMeta = null,
  requirementsSummary = null,
  detection = {},
  projectType = {},
  entryPoint = {},
  ciWorkflow = null,
  isEmptyRepo = false,
} = {}) {
  const readmeStatus = !readmeText || !readmeText.trim()
    ? 'missing'
    : readmeProv?.overviewFromReadme
    ? 'sufficient'
    : 'insufficient';

  if (isEmptyRepo) {
    return {
      readmeStatus,
      sourceMode: 'insufficient',
      summary: 'Empty repository (no commits or files present). Add source files, a manifest, or a README to inspect its structure.',
      evidencePaths: [],
      bullets: [],
    };
  }

  if (contents.length === 0 && treeEntries.length === 0) {
    return {
      readmeStatus,
      sourceMode: 'insufficient',
      summary: 'Directory listing and file tree could not be retrieved from GitHub; only top-level repository metadata is available.',
      evidencePaths: [],
      bullets: [],
    };
  }

  const evidencePaths = [];
  const bullets = [];
  const scriptNames = pkg?.scripts && typeof pkg.scripts === 'object' ? Object.keys(pkg.scripts) : [];
  const manifestSet = new Set(detection?.manifests || []);
  for (const c of contents) {
    if (['package.json', 'pyproject.toml', 'requirements.txt', 'go.mod', 'Cargo.toml'].includes(c.name)) {
      manifestSet.add(c.name);
    }
  }
  if (pkg) manifestSet.add('package.json');
  if (pyprojectMeta) manifestSet.add('pyproject.toml');
  if (requirementsSummary) manifestSet.add('requirements.txt');
  const manifests = Array.from(manifestSet);
  const dirs = contents.filter((c) => c.type === 'dir').map((c) => c.name);
  const subPackages = (treeEntries || [])
    .filter((t) => t.type === 'tree' && /^(?:packages|apps|crates|libs)\/[^/]+$/i.test(t.path || ''))
    .map((t) => t.path);

  if (pkg) {
    evidencePaths.push('package.json');
    const pkgDetail = [
      pkg.name ? `name="${pkg.name}"` : null,
      pkg.description || null,
      scriptNames.length ? `scripts: ${scriptNames.slice(0, 6).join(', ')}` : 'no npm scripts defined',
    ]
      .filter(Boolean)
      .join(' · ');
    bullets.push({ label: 'Node.js Manifest', value: pkgDetail, evidencePath: 'package.json', provenance: 'parsed' });
  }

  if (pyprojectMeta) {
    evidencePaths.push('pyproject.toml');
    const pyDetail = [
      pyprojectMeta.name ? `name="${pyprojectMeta.name}"` : null,
      pyprojectMeta.description || null,
      pyprojectMeta.buildBackend ? `backend: ${pyprojectMeta.buildBackend}` : null,
      pyprojectMeta.scripts.length ? `CLI scripts: ${pyprojectMeta.scripts.map((s) => s.name).join(', ')}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    bullets.push({
      label: 'Python Manifest',
      value: pyDetail || 'pyproject.toml detected',
      evidencePath: 'pyproject.toml',
      provenance: 'parsed',
    });
  }

  if (requirementsSummary) {
    evidencePaths.push('requirements.txt');
    bullets.push({
      label: 'Python Dependencies',
      value: `${requirementsSummary.count} listed package(s)${
        requirementsSummary.frameworks.length ? ` (includes ${requirementsSummary.frameworks.join(', ')})` : ''
      }`,
      evidencePath: 'requirements.txt',
      provenance: 'parsed',
    });
  }

  if (dirs.length > 0 || subPackages.length > 0) {
    const layoutText = subPackages.length > 0
      ? `${dirs.map((d) => `${d}/`).join(', ')} (workspace modules: ${subPackages.slice(0, 4).join(', ')})`
      : dirs.map((d) => `${d}/`).join(', ');
    bullets.push({
      label: 'Directory Layout',
      value: layoutText,
      evidencePath: dirs[0] || '',
      provenance: 'inferred',
    });
  }

  if (entryPoint?.path && entryPoint.path !== 'README.md') {
    if (!evidencePaths.includes(entryPoint.sourcePath || entryPoint.path)) {
      evidencePaths.push(entryPoint.sourcePath || entryPoint.path);
    }
    bullets.push({
      label: 'Primary Entry',
      value: `${entryPoint.path} (${entryPoint.reason})`,
      evidencePath: entryPoint.path,
      provenance: entryPoint.provenance === 'parsed' ? 'parsed' : 'inferred',
    });
  }

  if (ciWorkflow?.path) {
    evidencePaths.push(ciWorkflow.path);
    bullets.push({ label: 'CI Workflow', value: ciWorkflow.path, evidencePath: ciWorkflow.path, provenance: 'parsed' });
  }

  const hasConcreteSignals =
    manifests.length > 0 ||
    (entryPoint?.path && entryPoint.path !== 'README.md') ||
    subPackages.length > 0 ||
    dirs.some((d) => Boolean(DIRECTORY_ROLES[d.toLowerCase()])) ||
    Boolean(ciWorkflow?.path);

  if (!hasConcreteSignals) {
    const listedNames = contents.slice(0, 5).map((c) => (c.type === 'dir' ? `${c.name}/` : c.name));
    return {
      readmeStatus,
      sourceMode: 'insufficient',
      summary: `Insufficient structural evidence: ${readmeStatus === 'missing' ? 'README is missing' : 'README lacks an overview'}, and no recognized package manifest, entry point, or standard source directory was found among ${listedNames.join(', ') || 'root entries'}.`,
      evidencePaths,
      bullets,
    };
  }

  const typePhrase = projectType?.label || 'Repository';
  const manifestPhrase = manifests.length ? `configured via ${manifests.join(', ')}` : 'without a root package manifest';
  const pkgDescClause = pkg?.description || pyprojectMeta?.description || metadata.description || '';
  const dirClause = dirs.length ? ` organized into ${dirs.slice(0, 4).map((d) => `${d}/`).join(', ')}` : '';
  const entryClause = entryPoint?.path && entryPoint.path !== 'README.md' ? ` with entry point at ${entryPoint.path}` : '';
  const scriptsClause = scriptNames.length ? ` and defined scripts (${scriptNames.slice(0, 5).join(', ')})` : '';
  const truncClause = treeTruncated ? ' (recursive tree was truncated by GitHub)' : '';

  const derivedSentence = `${typePhrase} ${manifestPhrase}${dirClause}${entryClause}${scriptsClause}${truncClause}.`;
  const summary = pkgDescClause
    ? `${pkgDescClause.replace(/\.+$/, '')}. Structural analysis: ${derivedSentence}`
    : derivedSentence;

  return {
    readmeStatus,
    sourceMode: readmeStatus === 'sufficient' ? 'readme' : manifests.length > 0 ? 'manifest-and-structure' : 'structure-only',
    summary,
    evidencePaths: Array.from(new Set(evidencePaths)),
    bullets,
  };
}

export function explainRepository({
  metadata = {},
  readmeText = null,
  contents = [],
  packageJsonContent = null,
  pyprojectContent = null,
  requirementsTxt = null,
  treeEntries = [],
  treeTruncated = false,
  treeError = null,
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
  const pyprojectMeta = parsePyprojectMetadata(pyprojectContent);
  const requirementsSummary = parseRequirementsSummary(requirementsTxt);

  const readmeProv = resolveReadmeSectionProvenance(readmeText);
  const elevatorPitch = metadata.description || pkg?.description || pyprojectMeta?.description || 'Open-source software repository.';
  const features = extractFeaturesFromReadme(readmeText);
  const projectType = classifyProjectType({ contents, metadata, pkg });
  const entryPoint = identifyEntryPoint({ contents, treeEntries, owner, repo, defaultBranch, pkg, pyprojectMeta });
  const directoryAnatomy = buildDirectoryAnatomy(contents, owner, repo, defaultBranch);
  const { runtimeDeps, devToolchain } = extractDependenciesOverview(pkg);
  const entryInspection = inspectEntrySource(entrySourceText, entrySourcePath || entryPoint.path);
  const architecture = buildArchitectureOverview({
    treeEntries,
    treeTruncated,
    treeError,
    contents,
    pkg,
    pyprojectMeta,
    requirementsSummary,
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

  const structuralOverview = buildStructuralOverview({
    metadata,
    readmeText,
    readmeProv,
    contents,
    treeEntries,
    treeTruncated,
    pkg,
    pyprojectMeta,
    requirementsSummary,
    detection,
    projectType,
    entryPoint,
    ciWorkflow,
    isEmptyRepo,
  });

  const overviewExplanation = readmeProv.overviewFromReadme
    ? extractOverviewExplanation(readmeText, elevatorPitch)
    : structuralOverview.summary;

  const readmeFile = detection?.readmeFile || 'README.md';
  const overviewUrl = readmeProv.overviewFromReadme
    ? buildGithubFileUrl(
        owner,
        repo,
        defaultBranch,
        readmeFile,
        readmeProv.overviewHeading ? toGithubHeadingAnchor(readmeProv.overviewHeading) : ''
      )
    : structuralOverview.evidencePaths[0]
    ? buildGithubFileUrl(owner, repo, defaultBranch, structuralOverview.evidencePaths[0])
    : `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const featuresUrl = features.length
    ? buildGithubFileUrl(
        owner,
        repo,
        defaultBranch,
        readmeFile,
        readmeProv.featuresHeading ? toGithubHeadingAnchor(readmeProv.featuresHeading) : ''
      )
    : null;

  const provenance = {
    overview: readmeProv.overviewFromReadme
      ? {
          kind: 'parsed',
          label: readmeProv.overviewHeading ? `${readmeFile} § ${readmeProv.overviewHeading}` : readmeFile,
          filePath: readmeFile,
          sectionHeading: readmeProv.overviewHeading,
          url: overviewUrl,
        }
      : structuralOverview.sourceMode !== 'insufficient'
      ? {
          kind: structuralOverview.sourceMode === 'manifest-and-structure' ? 'parsed' : 'inferred',
          label:
            structuralOverview.evidencePaths.length > 0
              ? `Derived from ${structuralOverview.evidencePaths.slice(0, 3).join(', ')} (README ${structuralOverview.readmeStatus})`
              : `Derived from repository structure (README ${structuralOverview.readmeStatus})`,
          url: overviewUrl,
        }
      : {
          kind: 'fallback',
          label: 'Insufficient structural or README evidence',
          url: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        },
    features: features.length
      ? {
          kind: 'parsed',
          label: readmeProv.featuresHeading ? `${readmeFile} § ${readmeProv.featuresHeading}` : readmeFile,
          filePath: readmeFile,
          sectionHeading: readmeProv.featuresHeading,
          url: featuresUrl,
        }
      : null,
    projectType: {
      kind: 'inferred',
      label: projectType.evidenceReason || 'Inferred from repository signals',
      links: (projectType.evidencePaths || []).map((p) => ({
        label: p,
        url: buildGithubFileUrl(owner, repo, defaultBranch, p),
      })),
    },
    entryPoint: {
      kind: entryPoint.provenance || 'inferred',
      label:
        entryPoint.provenance === 'parsed'
          ? `Declared in ${entryPoint.sourcePath || 'manifest'}`
          : entryPoint.provenance === 'fallback'
          ? 'Fallback documentation entry'
          : 'Inferred from directory structure',
      filePath: entryPoint.sourcePath || entryPoint.path,
      url: entryPoint.sourceUrl || entryPoint.url,
    },
    directoryAnatomy: {
      kind: 'inferred',
      label: 'Directory names from GitHub tree; roles inferred from standard conventions',
    },
  };

  return {
    elevatorPitch,
    overviewExplanation,
    structuralOverview,
    readingOrder: architecture.readingOrder || [],
    features,
    projectType,
    entryPoint,
    directoryAnatomy,
    runtimeDeps,
    devToolchain,
    architecture,
    provenance,
  };
}
