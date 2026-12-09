/**
 * Deterministic Dependency & Supply Chain Auditor
 * Parses package manifests, computes dependency metrics, categorizes libraries
 * into standard engineering domains, and flags framework signatures with zero API cost.
 */

/**
 * Ecosystem categorization definitions for known open-source libraries.
 */
const CATEGORY_MAP = {
  frameworks: {
    label: 'CORE_FRAMEWORKS & RUNTIMES',
    badge: 'badge-tag-nominal',
    patterns: [
      /^react(?:-dom)?$/,
      /^vue$/,
      /^@vue\//,
      /^svelte(?:-kit)?$/,
      /^next$/,
      /^nuxt$/,
      /^astro$/,
      /^@remix-run\//,
      /^solid-js$/,
      /^express$/,
      /^fastify$/,
      /^koa$/,
      /^hono$/,
      /^@nestjs\//,
      /^electron$/,
      /^react-native$/,
    ],
  },
  build: {
    label: 'BUILD, BUNDLERS & COMPILERS',
    badge: 'badge-tag-info',
    patterns: [
      /^vite$/,
      /^webpack(?:-cli)?$/,
      /^rollup$/,
      /^esbuild$/,
      /^tsup$/,
      /^swc$/,
      /^@swc\//,
      /^babel/,
      /^@babel\//,
      /^typescript$/,
      /^turbo$/,
      /^nx$/,
      /^postcss$/,
      /^autoprefixer$/,
    ],
  },
  testing: {
    label: 'TESTING & QA HARNESSES',
    badge: 'badge-tag-warning',
    patterns: [
      /^vitest$/,
      /^jest$/,
      /^@jest\//,
      /^playwright$/,
      /^@playwright\/test$/,
      /^cypress$/,
      /^mocha$/,
      /^chai$/,
      /^supertest$/,
      /^@testing-library\//,
    ],
  },
  data: {
    label: 'STATE, ORM & VALIDATION',
    badge: 'badge-tag',
    patterns: [
      /^zustand$/,
      /^@reduxjs\/toolkit$/,
      /^redux$/,
      /^mobx/,
      /^recoil$/,
      /^jotai$/,
      /^pinia$/,
      /^vuex$/,
      /^@tanstack\/(?:react|vue|svelte)-query$/,
      /^swr$/,
      /^prisma$/,
      /^@prisma\/client$/,
      /^drizzle-orm$/,
      /^drizzle-kit$/,
      /^typeorm$/,
      /^mongoose$/,
      /^zod$/,
      /^yup$/,
      /^valibot$/,
    ],
  },
  styling: {
    label: 'STYLING, DESIGN & ICONS',
    badge: 'badge-tag',
    patterns: [
      /^tailwindcss$/,
      /^@tailwindcss\//,
      /^sass$/,
      /^less$/,
      /^styled-components$/,
      /^@emotion\//,
      /^lucide-react$/,
      /^@heroicons\/react$/,
      /^@radix-ui\//,
      /^@shadcn\/ui$/,
      /^@mui\//,
      /^antd$/,
    ],
  },
};

/**
 * Parses requirements.txt, go.mod, Cargo.toml, or pyproject.toml dependencies deterministically.
 * @param {{ requirementsTxt?: string|null, pyprojectToml?: string|null, goMod?: string|null, cargoToml?: string|null }} [extra]
 */
export function scanAdditionalManifests(extra = {}) {
  const deps = [];
  let manifestType = null;

  if (typeof extra.requirementsTxt === 'string' && extra.requirementsTxt.trim()) {
    manifestType = 'requirements.txt';
    for (const rawLine of extra.requirementsTxt.split(/\r?\n/)) {
      const line = rawLine.split('#')[0].trim();
      if (!line || line.startsWith('-')) continue;
      const m = line.match(/^([A-Za-z0-9_.-]+(?:\[[^\]]+\])?)\s*(?:([=<>!~]=?.*))?$/);
      if (m) {
        deps.push({
          name: m[1],
          version: (m[2] || '*').trim(),
          type: 'prod',
          registry: 'pypi.org',
          manifestFile: 'requirements.txt',
          sourceSection: 'requirements.txt',
          npmUrl: `https://pypi.org/project/${encodeURIComponent(m[1].replace(/\[.*\]$/, ''))}/`,
        });
      }
    }
  } else if (typeof extra.goMod === 'string' && extra.goMod.trim()) {
    manifestType = 'go.mod';
    let inRequireBlock = false;
    for (const rawLine of extra.goMod.split(/\r?\n/)) {
      const line = rawLine.split('//')[0].trim();
      if (!line) continue;
      if (/^require\s*\($/.test(line)) {
        inRequireBlock = true;
        continue;
      }
      if (inRequireBlock && line === ')') {
        inRequireBlock = false;
        continue;
      }
      const reqLine = inRequireBlock ? line : line.startsWith('require ') ? line.slice(8).trim() : '';
      if (!reqLine) continue;
      const parts = reqLine.split(/\s+/);
      if (parts.length >= 2) {
        deps.push({
          name: parts[0],
          version: parts[1],
          type: rawLine.includes('// indirect') ? 'dev' : 'prod',
          registry: 'pkg.go.dev',
          manifestFile: 'go.mod',
          sourceSection: 'require',
          npmUrl: `https://pkg.go.dev/${parts[0].split('/').map(encodeURIComponent).join('/')}`,
        });
      }
    }
  } else if (typeof extra.cargoToml === 'string' && extra.cargoToml.trim()) {
    manifestType = 'Cargo.toml';
    let section = '';
    for (const rawLine of extra.cargoToml.split(/\r?\n/)) {
      const line = rawLine.split('#')[0].trim();
      if (!line) continue;
      const secMatch = line.match(/^\[([^\]]+)\]$/);
      if (secMatch) {
        section = secMatch[1].trim();
        continue;
      }
      if (section === 'dependencies' || section === 'dev-dependencies') {
        const kv = line.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/);
        if (kv) {
          const name = kv[1];
          const val = kv[2].replace(/^["']|["']$/g, '').trim();
          const verMatch = val.match(/version\s*=\s*["']([^"']+)["']/);
          deps.push({
            name,
            version: verMatch ? verMatch[1] : val.startsWith('{') ? 'workspace/table' : val,
            type: section === 'dev-dependencies' ? 'dev' : 'prod',
            registry: 'crates.io',
            manifestFile: 'Cargo.toml',
            sourceSection: `[${section}]`,
            npmUrl: `https://crates.io/crates/${encodeURIComponent(name)}`,
          });
        }
      }
    }
  } else if (typeof extra.pyprojectToml === 'string' && extra.pyprojectToml.trim()) {
    manifestType = 'pyproject.toml';
    const depBlockMatch = extra.pyprojectToml.match(/dependencies\s*=\s*\[([\s\S]*?)\]/);
    if (depBlockMatch) {
      for (const item of depBlockMatch[1].matchAll(/["']([^"']+)["']/g)) {
        const spec = item[1].trim();
        const m = spec.match(/^([A-Za-z0-9_.-]+(?:\[[^\]]+\])?)\s*(.*)$/);
        if (m) {
          deps.push({
            name: m[1],
            version: (m[2] || '*').trim(),
            type: 'prod',
            registry: 'pypi.org',
            manifestFile: 'pyproject.toml',
            sourceSection: '[project.dependencies]',
            npmUrl: `https://pypi.org/project/${encodeURIComponent(m[1].replace(/\[.*\]$/, ''))}/`,
          });
        }
      }
    }
  }

  return { manifestType, deps };
}

/**
 * Scan raw package.json content (and optional secondary ecosystem manifests) and return categorized dependencies and metrics.
 * @param {string|object} packageJsonInput
 * @param {{ requirementsTxt?: string|null, pyprojectToml?: string|null, goMod?: string|null, cargoToml?: string|null }} [extraManifests]
 */
export function scanDependencies(packageJsonInput, extraManifests = {}) {
  const emptyResult = (manifestType = 'none') => ({
    hasManifest: false,
    manifestType,
    totalCount: 0,
    prodCount: 0,
    devCount: 0,
    peerCount: 0,
    signatures: { framework: null, bundler: null, testRunner: null, styling: null },
    signatureEvidence: { framework: null, bundler: null, testRunner: null, styling: null },
    categories: {},
    allDependencies: [],
  });

  if (!packageJsonInput) {
    const extra = scanAdditionalManifests(extraManifests);
    if (extra.manifestType) {
      const prodCount = extra.deps.filter((d) => d.type === 'prod').length;
      const devCount = extra.deps.filter((d) => d.type === 'dev').length;
      return {
        hasManifest: true,
        manifestType: extra.manifestType,
        totalCount: extra.deps.length,
        prodCount,
        devCount,
        peerCount: 0,
        signatures: { framework: null, bundler: null, testRunner: null, styling: null },
        signatureEvidence: { framework: null, bundler: null, testRunner: null, styling: null },
        categories: {},
        allDependencies: extra.deps,
      };
    }
    return emptyResult('none');
  }

  let pkg = null;
  if (typeof packageJsonInput === 'string') {
    try {
      pkg = JSON.parse(packageJsonInput);
    } catch {
      return emptyResult('malformed_package.json');
    }
  } else if (typeof packageJsonInput === 'object') {
    pkg = packageJsonInput;
  }

  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
    return emptyResult('malformed_package.json');
  }

  const isPlainObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
  const prodDeps = isPlainObj(pkg.dependencies) ? pkg.dependencies : {};
  const devDeps = isPlainObj(pkg.devDependencies) ? pkg.devDependencies : {};
  const peerDeps = isPlainObj(pkg.peerDependencies) ? pkg.peerDependencies : {};

  const toNpmUrl = (name) =>
    `https://www.npmjs.com/package/${String(name).split('/').map(encodeURIComponent).join('/')}`;
  const formatVer = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : 'declared');

  const allList = [];

  Object.entries(prodDeps).forEach(([name, version]) => {
    allList.push({
      name,
      version: formatVer(version),
      type: 'prod',
      registry: 'npmjs.com',
      manifestFile: 'package.json',
      sourceSection: 'dependencies',
      npmUrl: toNpmUrl(name),
    });
  });

  Object.entries(devDeps).forEach(([name, version]) => {
    allList.push({
      name,
      version: formatVer(version),
      type: 'dev',
      registry: 'npmjs.com',
      manifestFile: 'package.json',
      sourceSection: 'devDependencies',
      npmUrl: toNpmUrl(name),
    });
  });

  Object.entries(peerDeps).forEach(([name, version]) => {
    allList.push({
      name,
      version: formatVer(version),
      type: 'peer',
      registry: 'npmjs.com',
      manifestFile: 'package.json',
      sourceSection: 'peerDependencies',
      npmUrl: toNpmUrl(name),
    });
  });

  // Categorize
  const categorized = {
    frameworks: { label: CATEGORY_MAP.frameworks.label, badge: CATEGORY_MAP.frameworks.badge, packages: [] },
    build: { label: CATEGORY_MAP.build.label, badge: CATEGORY_MAP.build.badge, packages: [] },
    testing: { label: CATEGORY_MAP.testing.label, badge: CATEGORY_MAP.testing.badge, packages: [] },
    data: { label: CATEGORY_MAP.data.label, badge: CATEGORY_MAP.data.badge, packages: [] },
    styling: { label: CATEGORY_MAP.styling.label, badge: CATEGORY_MAP.styling.badge, packages: [] },
    other: { label: 'GENERAL_UTILITIES & ECOSYSTEM', badge: 'badge-tag', packages: [] },
  };

  const allMap = { ...prodDeps, ...devDeps, ...peerDeps };

  // Detect key technology signatures
  let detectedFramework = null;
  let detectedBundler = null;
  let detectedTestRunner = null;
  let detectedStyling = null;
  const signatureEvidence = { framework: null, bundler: null, testRunner: null, styling: null };

  const getSection = (name) =>
    Object.hasOwn(prodDeps, name)
      ? 'dependencies'
      : Object.hasOwn(devDeps, name)
      ? 'devDependencies'
      : 'peerDependencies';

  Object.entries(allMap).forEach(([name, version]) => {
    const isDev = Object.hasOwn(devDeps, name);
    const section = getSection(name);
    const pkgObj = {
      name,
      version: String(version),
      isDev,
      registry: 'npmjs.com',
      manifestFile: 'package.json',
      sourceSection: section,
      npmUrl: toNpmUrl(name),
    };

    let matchedCategory = null;

    for (const [catKey, catDef] of Object.entries(CATEGORY_MAP)) {
      if (catDef.patterns.some((re) => re.test(name))) {
        matchedCategory = catKey;
        break;
      }
    }

    if (matchedCategory) {
      categorized[matchedCategory].packages.push(pkgObj);
    } else {
      categorized.other.packages.push(pkgObj);
    }

    // Signatures
    if (!detectedFramework) {
      if (name === 'next') detectedFramework = `Next.js (${version})`;
      else if (name === 'nuxt') detectedFramework = `Nuxt (${version})`;
      else if (name === 'astro') detectedFramework = `Astro (${version})`;
      else if (name === 'react') detectedFramework = `React (${version})`;
      else if (name === 'vue') detectedFramework = `Vue (${version})`;
      else if (name === 'svelte') detectedFramework = `Svelte (${version})`;
      else if (name === 'express') detectedFramework = `Express (${version})`;
      else if (name === 'fastify') detectedFramework = `Fastify (${version})`;
      else if (name === 'hono') detectedFramework = `Hono (${version})`;
      if (detectedFramework) {
        signatureEvidence.framework = { matchedPackage: name, manifestFile: 'package.json', section };
      }
    }

    if (!detectedBundler) {
      if (name === 'vite') detectedBundler = `Vite (${version})`;
      else if (name === 'webpack') detectedBundler = `Webpack (${version})`;
      else if (name === 'rollup') detectedBundler = `Rollup (${version})`;
      else if (name === 'esbuild') detectedBundler = `esbuild (${version})`;
      else if (name === 'tsup') detectedBundler = `tsup (${version})`;
      if (detectedBundler) {
        signatureEvidence.bundler = { matchedPackage: name, manifestFile: 'package.json', section };
      }
    }

    if (!detectedTestRunner) {
      if (name === 'vitest') detectedTestRunner = `Vitest (${version})`;
      else if (name === 'jest') detectedTestRunner = `Jest (${version})`;
      else if (name === 'playwright' || name === '@playwright/test') detectedTestRunner = `Playwright (${version})`;
      else if (name === 'cypress') detectedTestRunner = `Cypress (${version})`;
      if (detectedTestRunner) {
        signatureEvidence.testRunner = { matchedPackage: name, manifestFile: 'package.json', section };
      }
    }

    if (!detectedStyling) {
      if (name === 'tailwindcss') detectedStyling = `Tailwind CSS (${version})`;
      else if (name === 'styled-components') detectedStyling = `Styled Components (${version})`;
      else if (name.startsWith('@radix-ui/')) detectedStyling = `Radix UI Primitives`;
      if (detectedStyling) {
        signatureEvidence.styling = { matchedPackage: name, manifestFile: 'package.json', section };
      }
    }
  });

  return {
    hasManifest: true,
    manifestType: 'package.json',
    totalCount: allList.length,
    prodCount: Object.keys(prodDeps).length,
    devCount: Object.keys(devDeps).length,
    peerCount: Object.keys(peerDeps).length,
    signatures: {
      framework: detectedFramework,
      bundler: detectedBundler,
      testRunner: detectedTestRunner,
      styling: detectedStyling,
    },
    signatureEvidence,
    categories: categorized,
    allDependencies: allList,
  };
}
