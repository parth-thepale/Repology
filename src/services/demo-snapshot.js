/**
 * Pre-cached offline telemetry snapshot for millisecond-zero demo mode.
 * Allows visitors and automated auditors to experience the full radar console
 * instantly with 0 API calls or network latency.
 */

export const DEMO_SNAPSHOT = {
  owner: 'vitejs',
  repo: 'vite',
  isDemo: true,
  isCacheHit: true,
  defaultBranch: 'main',
  metadata: {
    name: 'vite',
    full_name: 'vitejs/vite',
    owner: { login: 'vitejs' },
    html_url: 'https://github.com/vitejs/vite',
    description: 'Next generation frontend tooling. It\'s fast!',
    fork: false,
    stargazers_count: 73200,
    watchers_count: 73200,
    forks_count: 6350,
    open_issues_count: 148,
    language: 'TypeScript',
    license: { spdx_id: 'MIT', name: 'MIT License' },
    default_branch: 'main',
    pushed_at: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
    updated_at: new Date(Date.now() - 3600 * 1000).toISOString(),
    archived: false,
  },
  languages: {
    TypeScript: 884000,
    JavaScript: 64200,
    HTML: 28900,
    CSS: 15400,
  },
  contents: [
    { name: '.github', type: 'dir', path: '.github' },
    { name: 'docs', type: 'dir', path: 'docs' },
    { name: 'packages', type: 'dir', path: 'packages' },
    { name: 'playground', type: 'dir', path: 'playground' },
    { name: 'scripts', type: 'dir', path: 'scripts' },
    { name: '.editorconfig', type: 'file', size: 382, path: '.editorconfig' },
    { name: '.gitignore', type: 'file', size: 512, path: '.gitignore' },
    { name: 'CONTRIBUTING.md', type: 'file', size: 4890, path: 'CONTRIBUTING.md' },
    { name: 'LICENSE.md', type: 'file', size: 1072, path: 'LICENSE.md' },
    { name: 'README.md', type: 'file', size: 8420, path: 'README.md' },
    { name: 'package.json', type: 'file', size: 3120, path: 'package.json' },
    { name: 'pnpm-lock.yaml', type: 'file', size: 489200, path: 'pnpm-lock.yaml' },
    { name: 'pnpm-workspace.yaml', type: 'file', size: 180, path: 'pnpm-workspace.yaml' },
    { name: 'tsconfig.json', type: 'file', size: 1240, path: 'tsconfig.json' },
  ],
  contentsError: null,
  readmeText: `# Vite ⚡

> Next Generation Frontend Tooling

- 💡 Instant Server Start
- ⚡️ Lightning Fast HMR
- 🛠️ Rich Features
- 📦 Optimized Build
- 🔩 Universal Plugin Interface
- 🔑 Fully Typed APIs

Vite (French word for "quick", pronounced \`/vit/\`, like "veet") is a build tool that aims to provide a faster and leaner development experience for modern web projects.

## Packages

- **vite**: The core library.
- **@vitejs/plugin-vue**: Vue 3 SFC support.
- **@vitejs/plugin-react**: React Fast Refresh support.

## Getting Started

With NPM:
\`\`\`bash
npm create vite@latest
\`\`\`

With PNPM:
\`\`\`bash
pnpm create vite
\`\`\`
`,
  readmeError: null,
  detection: {
    ecosystems: ['Node.js / JavaScript / TypeScript', 'TypeScript'],
    manifests: ['package.json', 'tsconfig.json'],
    lockfiles: ['pnpm-lock.yaml'],
    packageManager: 'pnpm',
    hasConflictingLockfiles: false,
    conflictingLockfiles: [],
    readmeFile: 'README.md',
    contributingFile: 'CONTRIBUTING.md',
    licenseFile: 'LICENSE.md',
    hasDocker: false,
    hasCi: true,
    rootFiles: [],
  },
  setupGuides: [
    {
      title: 'Install Dependencies',
      command: 'pnpm install',
      confidence: 'Suggested',
      evidence: 'pnpm-lock.yaml + package.json',
      note: 'Derived from detected pnpm-lock.yaml.',
      sourceUrl: 'https://github.com/vitejs/vite/blob/main/pnpm-lock.yaml',
    },
    {
      title: 'Run Script: dev',
      command: 'pnpm run dev',
      confidence: 'Repository-confirmed',
      evidence: 'package.json -> scripts["dev"]',
      note: 'Executes defined script: "run-p build-check-packages dev".',
      sourceUrl: 'https://github.com/vitejs/vite/blob/main/package.json',
    },
    {
      title: 'Run Script: build',
      command: 'pnpm run build',
      confidence: 'Repository-confirmed',
      evidence: 'package.json -> scripts["build"]',
      note: 'Executes defined script: "run-s build-bundle".',
      sourceUrl: 'https://github.com/vitejs/vite/blob/main/package.json',
    },
    {
      title: 'Run Script: test',
      command: 'pnpm run test',
      confidence: 'Repository-confirmed',
      evidence: 'package.json -> scripts["test"]',
      note: 'Executes defined script: "run-s test-unit test-e2e".',
      sourceUrl: 'https://github.com/vitejs/vite/blob/main/package.json',
    },
  ],
  pulse: {
    status: 'nominal',
    label: 'ACTIVE // HIGH_CADENCE',
    color: '#10B981',
    diffDays: 0,
    relativePush: 'Today',
    licensePermissive: true,
    licenseType: 'Permissive (MIT)',
    busFactorRisk: 'LOW // Multi-team maintainers',
  },
  explainer: {
    elevatorPitch: "Next generation frontend tooling. It's fast!",
    overviewExplanation:
      'Vite (French word for "quick", pronounced /vit/, like "veet") is a build tool that aims to provide a faster and leaner development experience for modern web projects.',
    features: [
      '💡 Instant Server Start',
      '⚡️ Lightning Fast HMR',
      '🛠️ Rich Features',
      '📦 Optimized Build',
      '🔩 Universal Plugin Interface',
      '🔑 Fully Typed APIs',
    ],
    projectType: {
      id: 'monorepo',
      label: 'Monorepo Workspace',
      badge: '[TYPE: MONOREPO_WORKSPACE]',
      icon: '📦',
      description: 'Houses multiple coordinated packages, tools, or libraries in a single repository.',
    },
    entryPoint: {
      path: 'packages/',
      url: 'https://github.com/vitejs/vite/tree/main/packages',
      reason: 'Monorepo workspace root containing the core packages and plugins.',
    },
    directoryAnatomy: [
      {
        name: '.github',
        label: 'GitHub Workflows & Config',
        purpose: 'CI/CD pipeline actions, issue templates, and automated workflows.',
        badge: '[CI_CD]',
        url: 'https://github.com/vitejs/vite/tree/main/.github',
      },
      {
        name: 'docs',
        label: 'Documentation',
        purpose: 'API specifications, architectural documentation, and guides.',
        badge: '[DOCS]',
        url: 'https://github.com/vitejs/vite/tree/main/docs',
      },
      {
        name: 'packages',
        label: 'Monorepo Packages',
        purpose: 'Modular sub-packages, independent plugins, or workspace crates.',
        badge: '[PACKAGES]',
        url: 'https://github.com/vitejs/vite/tree/main/packages',
      },
      {
        name: 'playground',
        label: 'Interactive Sandbox',
        purpose: 'Development playground and test environments for manual testing.',
        badge: '[SANDBOX]',
        url: 'https://github.com/vitejs/vite/tree/main/playground',
      },
      {
        name: 'scripts',
        label: 'Automation Scripts',
        purpose: 'Build automation, release pipelines, and development helper scripts.',
        badge: '[AUTOMATION]',
        url: 'https://github.com/vitejs/vite/tree/main/scripts',
      },
    ],
    runtimeDeps: [],
    devToolchain: ['esbuild', 'rollup', 'typescript', 'vitest'],
    architecture: {
      available: true,
      treeTruncated: false,
      limitation: 'Offline demo fixture snapshot based on vitejs/vite root structure.',
      summary: 'Observed in demo fixture: Monorepo workspace centered under packages/, CI workflows in .github/workflows/, and playground/docs directories.',
      entryPoints: [
        { path: 'packages/vite', role: 'Core Vite package workspace', url: 'https://github.com/vitejs/vite/tree/main/packages/vite' },
      ],
      modules: [
        {
          area: 'Monorepo Packages',
          badge: '[CORE]',
          count: 4,
          files: [
            { path: 'packages/vite', role: 'Core bundler and dev server', url: 'https://github.com/vitejs/vite/tree/main/packages/vite' },
            { path: 'packages/create-vite', role: 'Project scaffolding CLI', url: 'https://github.com/vitejs/vite/tree/main/packages/create-vite' },
          ],
        },
        {
          area: 'CI/CD Workflows',
          badge: '[CI_CD]',
          count: 2,
          files: [
            { path: '.github/workflows/ci.yml', role: 'CI test & build workflow', url: 'https://github.com/vitejs/vite/blob/main/.github/workflows/ci.yml' },
            { path: '.github/workflows/release.yml', role: 'Release workflow', url: 'https://github.com/vitejs/vite/blob/main/.github/workflows/release.yml' },
          ],
        },
      ],
      flowSteps: [
        { step: '01', label: 'Workspace Entry', detail: 'Monorepo packages organized under packages/', paths: ['packages/vite'] },
        { step: '02', label: 'Build & Scripts', detail: 'Automation scripts and workspace tooling', paths: ['scripts/build.ts'] },
        { step: '03', label: 'Verification & CI', detail: 'GitHub Actions workflows and Vitest playground', paths: ['.github/workflows/ci.yml', 'playground/'] },
      ],
      fileResponsibilities: [
        { path: 'packages/vite', role: 'Core Vite dev server and Rollup build pipeline', url: 'https://github.com/vitejs/vite/tree/main/packages/vite' },
        { path: 'pnpm-workspace.yaml', role: 'PNPM monorepo workspace definition', url: 'https://github.com/vitejs/vite/blob/main/pnpm-workspace.yaml' },
        { path: 'package.json', role: 'Root workspace scripts and dev toolchain', url: 'https://github.com/vitejs/vite/blob/main/package.json' },
        { path: '.github/workflows/ci.yml', role: 'Automated CI verification pipeline', url: 'https://github.com/vitejs/vite/blob/main/.github/workflows/ci.yml' },
      ],
      entryInspection: null,
      confidenceBreakdown: {
        directlyObservedInFiles: ['Demo fixture root entries (14 items)', 'Demo package.json scripts & env template'],
        fromGitHubApi: ['Static snapshot of vitejs/vite metadata'],
        inferredByRepology: ['Monorepo workspace classification', 'Layer grouping from demo paths'],
        missingOrUnavailable: ['Live GitHub API telemetry (offline demo mode)'],
      },
    },
  },
  envData: {
    hasEnvFile: true,
    fileName: '.env.example',
    totalCount: 3,
    secretCount: 1,
    entries: [
      {
        key: 'PORT',
        value: '5173',
        comment: 'Local development server port',
        type: { typeId: 'port', label: 'NETWORK_PORT', isSecret: false, badgeClass: 'badge-tag-nominal' },
        required: false,
      },
      {
        key: 'VITE_API_ENDPOINT',
        value: 'http://localhost:3000/api',
        comment: 'Target backend API endpoint',
        type: { typeId: 'url', label: 'NETWORK_ENDPOINT', isSecret: false, badgeClass: 'badge-tag-info' },
        required: true,
      },
      {
        key: 'GITHUB_TOKEN',
        value: '',
        comment: 'Optional personal access token for higher release rate limits',
        type: { typeId: 'secret', label: 'SENSITIVE_SECRET', isSecret: true, badgeClass: 'badge-tag-critical' },
        required: false,
      },
    ],
  },
  depData: {
    hasManifest: true,
    manifestType: 'package.json',
    totalCount: 16,
    prodCount: 4,
    devCount: 12,
    peerCount: 0,
    signatures: {
      framework: 'Vite Core Toolchain',
      bundler: 'Rollup & esbuild',
      testRunner: 'Vitest (v2.1.0)',
      styling: 'PostCSS / Native CSS',
    },
    categories: {
      frameworks: {
        label: 'CORE_FRAMEWORKS & RUNTIMES',
        badge: 'badge-tag-nominal',
        packages: [
          { name: 'esbuild', version: '^0.24.0', isDev: false },
          { name: 'rollup', version: '^4.24.0', isDev: false },
        ],
      },
      build: {
        label: 'BUILD, BUNDLERS & COMPILERS',
        badge: 'badge-tag-info',
        packages: [
          { name: 'typescript', version: '^5.6.3', isDev: true },
          { name: 'postcss', version: '^8.4.47', isDev: false },
          { name: 'tsup', version: '^8.3.0', isDev: true },
        ],
      },
      testing: {
        label: 'TESTING & QA HARNESSES',
        badge: 'badge-tag-warning',
        packages: [
          { name: 'vitest', version: '^2.1.3', isDev: true },
          { name: 'playwright', version: '^1.48.1', isDev: true },
        ],
      },
      data: {
        label: 'STATE, ORM & VALIDATION',
        badge: 'badge-tag',
        packages: [],
      },
      styling: {
        label: 'STYLING, DESIGN & ICONS',
        badge: 'badge-tag',
        packages: [],
      },
      other: {
        label: 'GENERAL_UTILITIES & ECOSYSTEM',
        badge: 'badge-tag',
        packages: [
          { name: 'chokidar', version: '^4.0.1', isDev: false },
          { name: 'magic-string', version: '^0.30.12', isDev: false },
          { name: 'picocolors', version: '^1.1.1', isDev: false },
        ],
      },
    },
    allDependencies: [
      { name: 'esbuild', version: '^0.24.0', type: 'prod', npmUrl: 'https://www.npmjs.com/package/esbuild' },
      { name: 'rollup', version: '^4.24.0', type: 'prod', npmUrl: 'https://www.npmjs.com/package/rollup' },
      { name: 'postcss', version: '^8.4.47', type: 'prod', npmUrl: 'https://www.npmjs.com/package/postcss' },
      { name: 'chokidar', version: '^4.0.1', type: 'prod', npmUrl: 'https://www.npmjs.com/package/chokidar' },
      { name: 'typescript', version: '^5.6.3', type: 'dev', npmUrl: 'https://www.npmjs.com/package/typescript' },
      { name: 'vitest', version: '^2.1.3', type: 'dev', npmUrl: 'https://www.npmjs.com/package/vitest' },
      { name: 'playwright', version: '^1.48.1', type: 'dev', npmUrl: 'https://www.npmjs.com/package/playwright' },
      { name: 'tsup', version: '^8.3.0', type: 'dev', npmUrl: 'https://www.npmjs.com/package/tsup' },
    ],
  },
  isPartial: false,
};


export const DEMO_DIRECTORY_CONTENTS = {
  '.github': [
    { name: 'workflows', type: 'dir', path: '.github/workflows' },
    { name: 'ISSUE_TEMPLATE.md', type: 'file', size: 1240, path: '.github/ISSUE_TEMPLATE.md' },
    { name: 'PULL_REQUEST_TEMPLATE.md', type: 'file', size: 840, path: '.github/PULL_REQUEST_TEMPLATE.md' },
  ],
  '.github/workflows': [
    { name: 'ci.yml', type: 'file', size: 2100, path: '.github/workflows/ci.yml' },
    { name: 'release.yml', type: 'file', size: 1850, path: '.github/workflows/release.yml' },
  ],
  docs: [
    { name: 'guide', type: 'dir', path: 'docs/guide' },
    { name: 'config', type: 'dir', path: 'docs/config' },
    { name: 'index.md', type: 'file', size: 3400, path: 'docs/index.md' },
  ],
  packages: [
    { name: 'vite', type: 'dir', path: 'packages/vite' },
    { name: 'create-vite', type: 'dir', path: 'packages/create-vite' },
    { name: 'plugin-vue', type: 'dir', path: 'packages/plugin-vue' },
    { name: 'plugin-react', type: 'dir', path: 'packages/plugin-react' },
  ],
  playground: [
    { name: 'vue', type: 'dir', path: 'playground/vue' },
    { name: 'react', type: 'dir', path: 'playground/react' },
    { name: 'vite.config.ts', type: 'file', size: 450, path: 'playground/vite.config.ts' },
  ],
  scripts: [
    { name: 'release.ts', type: 'file', size: 4200, path: 'scripts/release.ts' },
    { name: 'build.ts', type: 'file', size: 2800, path: 'scripts/build.ts' },
  ],
};

export const DEMO_ISSUES = [
  {
    number: 18420,
    title: 'fix(hmr): preserve state during style-only reload',
    state: 'open',
    comments: 3,
    updated_at: '2026-04-06T12:10:00Z',
    repository_url: 'https://api.github.com/repos/vitejs/vite',
    labels: [
      { name: 'good first issue', color: '7057ff' },
      { name: 'feat: hmr', color: '1d76db' },
    ],
    html_url: 'https://github.com/vitejs/vite/issues/18420',
  },
  {
    number: 18395,
    title: 'docs: clarify optimizeDeps.include pattern matching',
    state: 'open',
    comments: 5,
    updated_at: '2026-04-04T09:30:00Z',
    repository_url: 'https://api.github.com/repos/vitejs/vite',
    labels: [
      { name: 'good first issue', color: '7057ff' },
      { name: 'documentation', color: '0075ca' },
    ],
    html_url: 'https://github.com/vitejs/vite/issues/18395',
  },
  {
    number: 18312,
    title: 'feat: add support for modern browser baseline targets',
    state: 'open',
    comments: 8,
    updated_at: '2026-04-01T16:45:00Z',
    repository_url: 'https://api.github.com/repos/vitejs/vite',
    labels: [
      { name: 'good first issue', color: '7057ff' },
      { name: 'enhancement', color: 'a2eeef' },
    ],
    html_url: 'https://github.com/vitejs/vite/issues/18312',
  },
];
