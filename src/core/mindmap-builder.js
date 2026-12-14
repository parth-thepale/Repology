/**
 * Pure, deterministic Repository Mind Map builder (Batch 3B).
 * Zero DOM dependencies, zero network requests, O(N) Map-based tree normalization.
 *
 * Reuses existing classification helpers from:
 * - `detect-project.js` (`detectProject`)
 * - `env-decoder.js` (`ENV_FILE_CANDIDATES`)
 * - `repo-explainer.js` (`buildDirectoryAnatomy`, `identifyEntryPoint`)
 * - `formatters.js` (`buildGithubFileUrl`, `getFileIconInfo`)
 *
 * Provenance levels:
 * - `parsed`: backed by inspected file contents / declarations
 * - `inferred`: derived from established path or filename conventions
 * - `observed`: directly present in repository tree metadata
 */

import { detectProject } from './detect-project.js';
import { ENV_FILE_CANDIDATES } from './env-decoder.js';
import { buildDirectoryAnatomy, identifyEntryPoint } from './repo-explainer.js';
import { buildGithubFileUrl, getFileIconInfo } from './formatters.js';

const ROOT_ID = 'dir:';

const ENV_CANDIDATE_SET = new Set(ENV_FILE_CANDIDATES.map((n) => n.toLowerCase()));

// Same-directory manifest -> compatible lockfile pairings (only emits edges when both exist in the same dir)
const MANIFEST_TO_LOCKFILES = Object.freeze({
  'package.json': Object.freeze([
    'package-lock.json',
    'npm-shrinkwrap.json',
    'yarn.lock',
    'pnpm-lock.yaml',
    'bun.lockb',
    'bun.lock',
  ]),
  'pyproject.toml': Object.freeze(['poetry.lock', 'uv.lock']),
  'pipfile': Object.freeze(['pipfile.lock']),
  'cargo.toml': Object.freeze(['cargo.lock']),
  'go.mod': Object.freeze(['go.sum']),
});

const DIR_BADGE_TO_ROLE = Object.freeze({
  '[TESTS]': 'tests',
  '[DOCS]': 'docs',
  '[CI_CD]': 'ci-workflow',
  '[ASSETS]': 'asset',
  '[MEDIA]': 'asset',
  '[BINARIES]': 'entry',
  '[LOGIC]': 'source',
  '[LIBRARY]': 'source',
  '[PACKAGES]': 'source',
  '[PUBLIC_API]': 'source',
  '[INTERNAL]': 'source',
  '[APP]': 'source',
});

const IMPORTANT_ROLES = new Set([
  'root',
  'readme',
  'manifest',
  'lockfile',
  'config',
  'env-example',
  'entry',
  'build-deploy',
  'ci-workflow',
  'tests',
  'docs',
]);

const ROLE_BADGES = Object.freeze({
  root: '[ROOT]',
  readme: '[README]',
  manifest: '[MANIFEST]',
  lockfile: '[LOCKFILE]',
  config: '[CONFIG]',
  'env-example': '[ENV_EXAMPLE]',
  entry: '[ENTRY]',
  'build-deploy': '[BUILD_DEPLOY]',
  'ci-workflow': '[CI_WORKFLOW]',
  tests: '[TESTS]',
  docs: '[DOCS]',
  source: '[SOURCE]',
  asset: '[ASSET]',
  dir: null,
  file: null,
});

const IMPORT_EXTS = Object.freeze([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.mts',
  '.cts',
  '.tsx',
  '.jsx',
  '.py',
  '.go',
  '.rs',
  '.json',
  '.css',
]);

const TEST_DIR_SEG_RE = /(?:^|\/)(?:tests?|__tests__|spec)(?:\/|$)/i;
const DOCS_DIR_SEG_RE = /(?:^|\/)(?:docs|documentation)(?:\/|$)/i;
const CI_WORKFLOW_FILE_RE = /^\.github\/workflows\/.+\.ya?ml$/i;
const CI_ROOT_FILE_RE = /^(?:\.gitlab-ci\.yml|azure-pipelines\.yml|bitbucket-pipelines\.yml|jenkinsfile)$/i;
const BUILD_DEPLOY_FILE_RE =
  /^(?:dockerfile(?:\..+)?|containerfile(?:\..+)?|docker-compose(?:\.[a-z0-9_-]+)?\.ya?ml|compose\.ya?ml|vercel\.json|netlify\.toml|fly\.toml|render\.yaml|procfile|makefile|cmakelists\.txt)$/i;
const CONFIG_FILE_RE =
  /^(?:tsconfig(?:\..+)?\.json|jsconfig\.json|pyproject\.toml|babel\.config\.[a-z0-9]+|\.babelrc(?:\.json)?|\.eslintrc(?:\.[a-z0-9]+)?|eslint\.config\.[a-z0-9]+|\.prettierrc(?:\.[a-z0-9]+)?|prettier\.config\.[a-z0-9]+|\.editorconfig|\.nvmrc|\.node-version|\.python-version|renovate\.json|dependabot\.ya?ml|\.gitignore|\.gitattributes|\.dockerignore)$/i;
const CONFIG_SUFFIX_RE = /\.config\.[a-z0-9]+$/i;
const TEST_CONFIG_RE = /^(?:vitest|jest|playwright|cypress)\.config\.[a-z0-9]+$/i;
const TEST_FILE_RE = /\.(?:test|spec)\.[a-z0-9]+$|(?:^|\/)test_[^/]+\.py$|_test\.(?:py|go)$/i;
const DOC_FILE_RE = /^(?:contributing|changelog|architecture|security|code_of_conduct|license|licence)(?:\.[a-z0-9]+)?$/i;
const CONVENTION_ENTRY_RE =
  /^(?:(?:src|lib|app)\/)?(?:main|index|app|server|cli|__main__|__init__)\.(?:js|mjs|cjs|ts|mts|tsx|jsx|py|go|rs)$|^cmd\/[^/]+\/main\.go$|^index\.html$/i;
const SOURCE_CODE_EXT_RE = /\.(?:js|mjs|cjs|ts|mts|cts|tsx|jsx|py|go|rs|java|kt|swift|rb|php|c|cc|cpp|h|hpp|cs|vue|svelte)$/i;
const CANDIDATE_MANIFEST_RE =
  /^(?:package\.json|tsconfig\.json|requirements\.txt|pyproject\.toml|pipfile|setup\.py|go\.mod|cargo\.toml|pom\.xml|build\.gradle(?:\.kts)?|gemfile|composer\.json|cmakelists\.txt|makefile|global\.json|.*\.(?:sln|csproj)|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|poetry\.lock|pipfile\.lock|uv\.lock|cargo\.lock|go\.sum|dockerfile.*|containerfile.*|compose\.ya?ml|docker-compose.*\.ya?ml)$/i;

function normalizeRepoPath(rawPath) {
  if (typeof rawPath !== 'string') return '';
  const cleaned = rawPath.replace(/\\/g, '/').trim().replace(/^\.\//, '').replace(/^\/+|\/+$/g, '');
  if (!cleaned) return '';
  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0) return '';
  for (const seg of segments) {
    if (seg === '.' || seg === '..' || /[\x00-\x1f\x7f]/.test(seg)) return '';
  }
  return segments.join('/');
}

function getParentPath(normPath) {
  const idx = normPath.lastIndexOf('/');
  return idx === -1 ? '' : normPath.slice(0, idx);
}

function getBaseName(normPath) {
  const idx = normPath.lastIndexOf('/');
  return idx === -1 ? normPath : normPath.slice(idx + 1);
}

function makeNodeId(kind, normPath) {
  if (kind === 'root' || (kind === 'dir' && normPath === '')) return ROOT_ID;
  if (kind === 'dir') return `dir:${normPath}`;
  if (kind === 'submodule') return `submodule:${normPath}`;
  if (kind === 'symlink') return `symlink:${normPath}`;
  return `file:${normPath}`;
}

function normalizeEntryKind(rawEntry) {
  if (!rawEntry || typeof rawEntry !== 'object') return null;
  if (rawEntry.mode === '120000' || rawEntry.type === 'symlink') return 'symlink';
  if (rawEntry.mode === '160000' || rawEntry.type === 'commit' || rawEntry.type === 'submodule') return 'submodule';
  if (rawEntry.type === 'tree' || rawEntry.type === 'dir') return 'dir';
  if (rawEntry.type === 'blob' || rawEntry.type === 'file') return 'file';
  return null;
}

function buildGithubNodeUrl(owner, repo, defaultBranch, kind, normPath) {
  if (!owner || !repo) return '';
  if (kind === 'root' || !normPath) {
    return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  }
  if (kind === 'dir') {
    const encoded = normPath.split('/').map(encodeURIComponent).join('/');
    return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tree/${encodeURIComponent(defaultBranch || 'main')}/${encoded}`;
  }
  return buildGithubFileUrl(owner, repo, defaultBranch || 'main', normPath);
}

function compareNodeIds(aId, bId, nodesById) {
  const a = nodesById.get(aId);
  const b = nodesById.get(bId);
  if (!a || !b) return 0;
  const aIsDir = a.kind === 'dir';
  const bIsDir = b.kind === 'dir';
  if (aIsDir !== bIsDir) return aIsDir ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
}

function detectKnownFilesByDir(dirFileNamesMap) {
  const manifestSetByDir = new Map();
  const lockfileSetByDir = new Map();
  const dockerSetByDir = new Map();

  for (const [dirPath, names] of dirFileNamesMap.entries()) {
    const candidates = [];
    for (const name of names) {
      if (CANDIDATE_MANIFEST_RE.test(name)) {
        candidates.push({ name, type: 'file', path: dirPath ? `${dirPath}/${name}` : name });
      }
    }
    if (candidates.length === 0) continue;

    const detected = detectProject(candidates);
    const manifests = new Set(detected.manifests.map((n) => n.toLowerCase()));
    const lockfiles = new Set(detected.lockfiles.map((n) => n.toLowerCase()));
    const dockerFiles = new Set((detected.dockerFiles || []).map((n) => n.toLowerCase()));

    // Handle coexisting mutually-exclusive npm/bun lockfiles in detectProject()
    for (const c of candidates) {
      const lower = c.name.toLowerCase();
      if (lower === 'npm-shrinkwrap.json' || lower === 'bun.lock') {
        lockfiles.add(lower);
      }
    }

    if (manifests.size > 0) manifestSetByDir.set(dirPath, manifests);
    if (lockfiles.size > 0) lockfileSetByDir.set(dirPath, lockfiles);
    if (dockerFiles.size > 0) dockerSetByDir.set(dirPath, dockerFiles);
  }

  return { manifestSetByDir, lockfileSetByDir, dockerSetByDir };
}

function resolveDirRolesViaExplainer(dirNames, owner, repo, defaultBranch) {
  const uniqueNames = Array.from(dirNames);
  if (uniqueNames.length === 0) return new Map();
  const anatomy = buildDirectoryAnatomy(
    uniqueNames.map((name) => ({ name, type: 'dir' })),
    owner,
    repo,
    defaultBranch
  );
  const roleByLowerName = new Map();
  for (const entry of anatomy) {
    if (entry.badge && entry.badge !== '[DIR]') {
      roleByLowerName.set(entry.name.toLowerCase(), {
        role: DIR_BADGE_TO_ROLE[entry.badge] || 'dir',
        evidence: `${entry.label}: ${entry.purpose} (${entry.name}/ directory convention)`,
      });
    }
  }
  return roleByLowerName;
}

function classifyFileRole({
  normPath,
  name,
  dirPath,
  manifestSetByDir,
  lockfileSetByDir,
  dockerSetByDir,
  parsedEntriesByPath,
  parsedEnvNameLower,
  readmeFileLower,
  hasParsedReadme,
  parsedManifestPaths,
}) {
  const lowerPath = normPath.toLowerCase();
  const lowerName = name.toLowerCase();

  // 1. Parsed entry point declared by inspected manifest metadata
  if (parsedEntriesByPath.has(normPath)) {
    const ep = parsedEntriesByPath.get(normPath);
    return {
      role: 'entry',
      provenance: 'parsed',
      evidence: ep.reason || `Declared entry point in ${ep.sourcePath || 'manifest'}`,
    };
  }

  // 2. README file
  if (/^readme(?:\.[a-z0-9]+)?$/i.test(lowerName)) {
    const isParsedRootReadme = dirPath === '' && hasParsedReadme && (!readmeFileLower || lowerName === readmeFileLower);
    return {
      role: 'readme',
      provenance: isParsedRootReadme ? 'parsed' : 'inferred',
      evidence: isParsedRootReadme
        ? `Parsed README content (${name})`
        : 'Standard README filename convention',
    };
  }

  // 3. Environment example templates (reusing env-decoder.js ENV_FILE_CANDIDATES)
  if (ENV_CANDIDATE_SET.has(lowerName)) {
    const isParsedEnv = dirPath === '' && parsedEnvNameLower && lowerName === parsedEnvNameLower;
    return {
      role: 'env-example',
      provenance: isParsedEnv ? 'parsed' : 'inferred',
      evidence: isParsedEnv
        ? `Parsed environment template (${name})`
        : 'Matches ENV_FILE_CANDIDATES convention',
    };
  }

  // 4. Lockfiles (via detect-project.js)
  if (lockfileSetByDir.get(dirPath)?.has(lowerName)) {
    return {
      role: 'lockfile',
      provenance: 'inferred',
      evidence: `Recognized lockfile (${name}) via project detector`,
    };
  }

  // 5. Package / build manifests (via detect-project.js)
  if (manifestSetByDir.get(dirPath)?.has(lowerName)) {
    const isDockerManifest = dockerSetByDir.get(dirPath)?.has(lowerName);
    if (isDockerManifest) {
      return {
        role: 'build-deploy',
        provenance: 'inferred',
        evidence: `Container build/deploy configuration (${name})`,
      };
    }
    const isParsedManifest = parsedManifestPaths.has(normPath);
    return {
      role: 'manifest',
      provenance: isParsedManifest ? 'parsed' : 'inferred',
      evidence: isParsedManifest
        ? `Parsed package manifest (${normPath})`
        : `Recognized manifest (${name}) via project detector`,
    };
  }

  // 6. CI/CD workflows
  if (CI_WORKFLOW_FILE_RE.test(lowerPath) || (dirPath === '' && CI_ROOT_FILE_RE.test(lowerName))) {
    return {
      role: 'ci-workflow',
      provenance: 'inferred',
      evidence: `CI/CD workflow path convention (${normPath})`,
    };
  }

  // 7. Build / deployment configs (Docker, Compose, Vercel, Netlify, Makefile, etc.)
  if (dockerSetByDir.get(dirPath)?.has(lowerName) || BUILD_DEPLOY_FILE_RE.test(lowerName)) {
    return {
      role: 'build-deploy',
      provenance: 'inferred',
      evidence: `Build/deployment configuration filename (${name})`,
    };
  }

  // 8. Test configs & test files
  if (TEST_CONFIG_RE.test(lowerName) || TEST_FILE_RE.test(lowerPath) || TEST_DIR_SEG_RE.test(lowerPath)) {
    return {
      role: 'tests',
      provenance: 'inferred',
      evidence: `Test path or filename convention (${normPath})`,
    };
  }

  // 9. Conventional entry point paths (inferred, never claimed as parsed)
  if (CONVENTION_ENTRY_RE.test(lowerPath)) {
    return {
      role: 'entry',
      provenance: 'inferred',
      evidence: `Conventional entry point path (${normPath})`,
    };
  }

  // 10. Configuration files
  if (CONFIG_FILE_RE.test(lowerName) || CONFIG_SUFFIX_RE.test(lowerName)) {
    return {
      role: 'config',
      provenance: 'inferred',
      evidence: `Configuration filename convention (${name})`,
    };
  }

  // 11. Documentation files & directories
  if (DOCS_DIR_SEG_RE.test(lowerPath) || (dirPath === '' && DOC_FILE_RE.test(lowerName))) {
    return {
      role: 'docs',
      provenance: 'inferred',
      evidence: `Documentation path or filename convention (${normPath})`,
    };
  }

  // 12. Source vs asset vs generic file (reusing formatters.js getFileIconInfo)
  const iconInfo = getFileIconInfo({ name, type: 'file' });
  if (iconInfo.category === 'asset' || iconInfo.category === 'style') {
    return {
      role: iconInfo.category === 'asset' ? 'asset' : 'source',
      provenance: 'observed',
      evidence: null,
    };
  }
  if (iconInfo.category === 'code' || iconInfo.category === 'markup' || SOURCE_CODE_EXT_RE.test(lowerName)) {
    return {
      role: 'source',
      provenance: 'observed',
      evidence: null,
    };
  }
  if (iconInfo.category === 'docs') {
    return {
      role: 'docs',
      provenance: 'inferred',
      evidence: `Documentation extension (${name})`,
    };
  }
  return {
    role: 'file',
    provenance: 'observed',
    evidence: null,
  };
}

function resolveRelativeImportPath(fromFilePath, specifier, filePathIndex) {
  if (typeof specifier !== 'string') return null;
  const raw = specifier.trim();
  if (!raw.startsWith('./') && !raw.startsWith('../')) return null;

  // Strip query/hash fragments (e.g. `./foo.js?raw`)
  const cleanSpec = raw.split(/[?#]/)[0];
  const baseDir = getParentPath(fromFilePath);
  const stack = baseDir ? baseDir.split('/') : [];

  for (const part of cleanSpec.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length === 0) return null; // Escapes repo root
      stack.pop();
    } else {
      stack.push(part);
    }
  }

  const candidate = stack.join('/');
  if (!candidate) return null;

  // 1. Exact path match
  if (filePathIndex.has(candidate)) return filePathIndex.get(candidate);

  // 2. Relative extension probes
  for (const ext of IMPORT_EXTS) {
    if (filePathIndex.has(`${candidate}${ext}`)) return filePathIndex.get(`${candidate}${ext}`);
  }

  // 3. Directory index file probes
  for (const ext of IMPORT_EXTS) {
    if (filePathIndex.has(`${candidate}/index${ext}`)) return filePathIndex.get(`${candidate}/index${ext}`);
  }

  return null;
}

function extractTestStem(normPath) {
  const base = getBaseName(normPath);
  const lower = base.toLowerCase();

  let m = lower.match(/^(.+)\.(?:test|spec)\.[a-z0-9]+$/);
  if (m) return m[1];
  m = lower.match(/^test_(.+)\.py$/);
  if (m) return m[1];
  m = lower.match(/^(.+)_test\.(?:py|go)$/);
  if (m) return m[1];
  return null;
}

function extractSourceStem(normPath) {
  const base = getBaseName(normPath);
  const lower = base.toLowerCase();
  if (TEST_FILE_RE.test(lower)) return null;
  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx <= 0) return null;
  return lower.slice(0, dotIdx);
}

function computeVerifiedEdges({
  nodesById,
  childrenByParentId,
  parsedEntriesByPath,
  entryInspection,
  filePathIndex,
  candidateNodeIds = null,
}) {
  const edges = [];
  const edgeKeys = new Set();

  const pushEdge = (fromId, toId, relation, evidence, provenance) => {
    if (!fromId || !toId || fromId === toId) return;
    if (!nodesById.has(fromId) || !nodesById.has(toId)) return;
    const key = `${relation}:${fromId}->${toId}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({
      id: key,
      fromId,
      toId,
      relation,
      evidence,
      provenance,
      verified: provenance === 'parsed',
    });
  };

  // 1. Same-directory manifest <-> lockfile
  const parentScope = candidateNodeIds
    ? new Set(
        Array.from(candidateNodeIds)
          .map((id) => nodesById.get(id)?.parentId)
          .filter((pid) => pid !== undefined && pid !== null)
      )
    : childrenByParentId.keys();

  for (const parentId of parentScope) {
    const siblingIds = childrenByParentId.get(parentId) || [];
    if (siblingIds.length < 2) continue;

    const siblingsByLowerName = new Map();
    for (const sid of siblingIds) {
      const node = nodesById.get(sid);
      if (node && node.kind === 'file') {
        siblingsByLowerName.set(node.name.toLowerCase(), node);
      }
    }

    for (const [manifestLower, lockfileList] of Object.entries(MANIFEST_TO_LOCKFILES)) {
      const manifestNode = siblingsByLowerName.get(manifestLower);
      if (!manifestNode) continue;
      for (const lockLower of lockfileList) {
        const lockNode = siblingsByLowerName.get(lockLower);
        if (lockNode) {
          pushEdge(
            manifestNode.id,
            lockNode.id,
            'manifest-lockfile',
            `Same-directory manifest and lockfile pairing (${manifestNode.path} ↔ ${lockNode.path})`,
            'inferred'
          );
        }
      }
    }
  }

  // 2. Parsed manifest -> declared entry point
  for (const [targetPath, ep] of parsedEntriesByPath.entries()) {
    const sourcePath = ep?.sourcePath ? normalizeRepoPath(ep.sourcePath) : '';
    if (!sourcePath) continue;
    const fromId = filePathIndex.get(sourcePath);
    const toId = filePathIndex.get(targetPath);
    if (fromId && toId) {
      pushEdge(
        fromId,
        toId,
        'entry-manifest',
        ep.reason || `Entry point declared in ${sourcePath}`,
        'parsed'
      );
    }
  }

  // 3. Entry point -> resolved relative imported files (only from inspected entry source)
  if (entryInspection?.path && Array.isArray(entryInspection.imports)) {
    const entryNorm = normalizeRepoPath(entryInspection.path);
    const fromId = filePathIndex.get(entryNorm);
    if (fromId) {
      for (const rawImport of entryInspection.imports) {
        const toId = resolveRelativeImportPath(entryNorm, rawImport, filePathIndex);
        if (toId && toId !== fromId) {
          const toNode = nodesById.get(toId);
          pushEdge(
            fromId,
            toId,
            'entry-import',
            `Relative import "${rawImport}" parsed from ${entryNorm} resolved to ${toNode.path}`,
            'parsed'
          );
        }
      }
    }
  }

  // 4. Source -> Test exact mirrored filename match only (unambiguous matches only)
  const sourcesByStem = new Map();
  const tests = [];
  for (const node of nodesById.values()) {
    if (node.kind !== 'file') continue;
    const testStem = extractTestStem(node.path);
    if (testStem) {
      tests.push({ node, stem: testStem });
      continue;
    }
    if (node.role === 'source' || node.role === 'entry') {
      const srcStem = extractSourceStem(node.path);
      if (!srcStem) continue;
      if (!sourcesByStem.has(srcStem)) sourcesByStem.set(srcStem, []);
      sourcesByStem.get(srcStem).push(node);
    }
  }

  for (const { node: testNode, stem } of tests) {
    if (candidateNodeIds && !candidateNodeIds.has(testNode.id)) {
      const matchesNewSource = (sourcesByStem.get(stem) || []).some((s) => candidateNodeIds.has(s.id));
      if (!matchesNewSource) continue;
    }
    const candidates = sourcesByStem.get(stem);
    if (!candidates || candidates.length === 0) continue;

    let match = null;
    if (candidates.length === 1) {
      match = candidates[0];
    } else {
      // Disambiguate only if a single candidate shares the exact same directory or trailing parent segment
      const testDir = getParentPath(testNode.path);
      const sameDir = candidates.filter((c) => getParentPath(c.path) === testDir);
      if (sameDir.length === 1) {
        match = sameDir[0];
      } else {
        const testTailDir = getBaseName(testDir).toLowerCase();
        if (testTailDir && !TEST_DIR_SEG_RE.test(testTailDir)) {
          const sameSubdir = candidates.filter(
            (c) => getBaseName(getParentPath(c.path)).toLowerCase() === testTailDir
          );
          if (sameSubdir.length === 1) match = sameSubdir[0];
        }
      }
    }

    if (match) {
      pushEdge(
        match.id,
        testNode.id,
        'source-test',
        `Exact mirrored filename match (${match.name} ↔ ${testNode.name}); does not confirm test coverage`,
        'inferred'
      );
    }
  }

  return edges;
}

function buildParsedEntriesMap(analysisData) {
  const map = new Map();
  const candidates = [];
  if (Array.isArray(analysisData?.explainer?.architecture?.entryPoints)) {
    candidates.push(...analysisData.explainer.architecture.entryPoints);
  }
  if (analysisData?.explainer?.entryPoint) {
    candidates.push(analysisData.explainer.entryPoint);
  }

  for (const ep of candidates) {
    if (!ep || ep.provenance !== 'parsed' || typeof ep.path !== 'string') continue;
    const norm = normalizeRepoPath(ep.path);
    if (!norm || norm.endsWith('/') || map.has(norm)) continue;
    map.set(norm, ep);
  }
  return map;
}

function extractParsedManifestPaths(analysisData) {
  const paths = new Set();
  const fileResps = analysisData?.explainer?.architecture?.fileResponsibilities;
  if (Array.isArray(fileResps)) {
    for (const item of fileResps) {
      if (item?.provenance === 'parsed' && item.kind === 'file' && typeof item.path === 'string') {
        const norm = normalizeRepoPath(item.path);
        if (norm) paths.add(norm);
      }
    }
  }
  if (analysisData?.depData?.hasManifest && typeof analysisData.depData.manifestFile === 'string') {
    const norm = normalizeRepoPath(analysisData.depData.manifestFile);
    if (norm) paths.add(norm);
  }
  return paths;
}

function buildSearchIndexEntry(node) {
  return {
    id: node.id,
    pathLower: node.path.toLowerCase(),
    nameLower: node.name.toLowerCase(),
    roleTag: node.role,
  };
}

function computeSubtreeCounts(rootId, nodesById, childrenByParentId, isPartialTree) {
  // Iterative post-order traversal (safe on arbitrarily deep trees; no stack overflow)
  const order = [];
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop();
    order.push(id);
    const children = childrenByParentId.get(id);
    if (children && children.length > 0) {
      for (let i = 0; i < children.length; i += 1) {
        stack.push(children[i]);
      }
    }
  }

  const fileTotals = new Map();
  for (let i = order.length - 1; i >= 0; i -= 1) {
    const id = order[i];
    const node = nodesById.get(id);
    if (!node) continue;
    if (node.kind !== 'dir' && node.kind !== 'root') {
      fileTotals.set(id, node.kind === 'file' ? 1 : 0);
      continue;
    }

    const children = childrenByParentId.get(id) || [];
    let directDirs = 0;
    let directFiles = 0;
    let subtreeFiles = 0;
    for (let j = 0; j < children.length; j += 1) {
      const child = nodesById.get(children[j]);
      if (!child) continue;
      if (child.kind === 'dir') directDirs += 1;
      else if (child.kind === 'file') directFiles += 1;
      subtreeFiles += fileTotals.get(child.id) || 0;
    }
    fileTotals.set(id, subtreeFiles);

    if (isPartialTree && !node.childrenLoaded && children.length === 0) {
      node.childDirCount = null;
      node.childFileCount = null;
      node.subtreeFileCount = null;
    } else {
      node.childDirCount = directDirs;
      node.childFileCount = directFiles;
      node.subtreeFileCount = subtreeFiles;
    }
  }
}

/**
 * Builds a deterministic, DOM-free Repository Mind Map model from `analyzeRepository` output.
 * Runs in a single O(N) normalization pass over available tree entries or root fallback entries.
 *
 * @param {object} [analysisData={}]
 * @returns {object} MindMapModel
 */
export function buildRepositoryMindMap(analysisData = {}) {
  const data = analysisData && typeof analysisData === 'object' ? analysisData : {};
  const owner = String(data.owner || data.metadata?.owner?.login || '').trim();
  const repo = String(data.repo || data.metadata?.name || '').trim();
  const repoSlug = owner && repo ? `${owner}/${repo}` : String(data.fullName || 'repository');
  const defaultBranch = String(data.defaultBranch || data.metadata?.default_branch || 'main');

  const rawTree = Array.isArray(data.treeEntries) ? data.treeEntries : [];
  const rawContents = Array.isArray(data.contents) ? data.contents : [];
  const treeTruncated = Boolean(data.treeTruncated);
  const treeError = data.treeError || null;
  const isEmptyRepo = Boolean(data.isEmptyRepo);

  const treeSource = isEmptyRepo
    ? 'empty'
    : rawTree.length > 0
      ? 'recursive-tree'
      : rawContents.length > 0
        ? 'root-fallback'
        : 'empty';

  const sourceEntries = treeSource === 'recursive-tree' ? rawTree : treeSource === 'root-fallback' ? rawContents : [];
  const isLowerBound =
    !isEmptyRepo && (treeTruncated || Boolean(treeError) || treeSource === 'root-fallback');
  const fullTreeKnown = treeSource === 'recursive-tree' && !treeTruncated && !treeError;

  const nodesById = new Map();
  const childrenByParentId = new Map();
  const childSetByParentId = new Map();
  const filePathIndex = new Map();
  const dirFileNamesMap = new Map();
  const dirBaseNames = new Set();

  const ensureChildList = (parentId) => {
    let list = childrenByParentId.get(parentId);
    if (!list) {
      list = [];
      childrenByParentId.set(parentId, list);
      childSetByParentId.set(parentId, new Set());
    }
    return list;
  };

  const attachChild = (parentId, childId) => {
    const list = ensureChildList(parentId);
    const seen = childSetByParentId.get(parentId);
    if (!seen.has(childId)) {
      seen.add(childId);
      list.push(childId);
    }
  };

  const rootNode = {
    id: ROOT_ID,
    parentId: null,
    path: '',
    name: repoSlug,
    kind: 'root',
    depth: 0,
    size: null,
    role: 'root',
    roleBadge: ROLE_BADGES.root,
    roleEvidence: 'Repository root',
    provenance: 'observed',
    childDirCount: 0,
    childFileCount: 0,
    subtreeFileCount: 0,
    childrenLoaded: true,
    githubUrl: buildGithubNodeUrl(owner, repo, defaultBranch, 'root', ''),
  };
  nodesById.set(ROOT_ID, rootNode);
  ensureChildList(ROOT_ID);

  // Track non-dir leaf paths (symlinks/submodules) so malformed nested entries cannot turn them into folders
  const leafOnlyPaths = new Set();
  const normalizedEntries = [];

  for (let i = 0; i < sourceEntries.length; i += 1) {
    const raw = sourceEntries[i];
    const kind = normalizeEntryKind(raw);
    if (!kind) continue;
    const normPath = normalizeRepoPath(raw.path || raw.name);
    if (!normPath) continue;
    if (kind === 'symlink' || kind === 'submodule') {
      leafOnlyPaths.add(normPath);
    }
    normalizedEntries.push({
      kind,
      normPath,
      size: typeof raw.size === 'number' && Number.isFinite(raw.size) && raw.size >= 0 ? raw.size : null,
    });
  }

  // Synthesize missing intermediate directories & collect unique names in O(N)
  const ensureDirAncestors = (normPath) => {
    if (!normPath) return ROOT_ID;
    const parentPath = getParentPath(normPath);
    if (!parentPath) return ROOT_ID;

    const parts = parentPath.split('/');
    let currentPath = '';
    let parentId = ROOT_ID;
    for (let i = 0; i < parts.length; i += 1) {
      currentPath = currentPath ? `${currentPath}/${parts[i]}` : parts[i];
      if (leafOnlyPaths.has(currentPath)) {
        return null; // Reject malformed nested child beneath a symlink or submodule
      }
      const dirId = makeNodeId('dir', currentPath);
      if (!nodesById.has(dirId)) {
        const dirName = parts[i];
        dirBaseNames.add(dirName);
        nodesById.set(dirId, {
          id: dirId,
          parentId,
          path: currentPath,
          name: dirName,
          kind: 'dir',
          depth: i + 1,
          size: null,
          role: 'dir',
          roleBadge: null,
          roleEvidence: 'Ancestor directory from child path',
          provenance: 'observed',
          childDirCount: 0,
          childFileCount: 0,
          subtreeFileCount: 0,
          childrenLoaded: fullTreeKnown,
          githubUrl: buildGithubNodeUrl(owner, repo, defaultBranch, 'dir', currentPath),
        });
        ensureChildList(dirId);
        attachChild(parentId, dirId);
      }
      parentId = dirId;
    }
    return parentId;
  };

  // Single O(N) pass to insert all deduplicated nodes
  for (let i = 0; i < normalizedEntries.length; i += 1) {
    const { kind, normPath, size } = normalizedEntries[i];
    const id = makeNodeId(kind, normPath);
    if (nodesById.has(id)) {
      const existing = nodesById.get(id);
      if (existing.size === null && size !== null) existing.size = size;
      continue;
    }

    const parentId = ensureDirAncestors(normPath);
    if (!parentId) continue;

    const name = getBaseName(normPath);
    const depth = normPath.split('/').length;
    const dirPath = getParentPath(normPath);

    if (kind === 'dir') {
      if (leafOnlyPaths.has(normPath)) continue;
      dirBaseNames.add(name);
      nodesById.set(id, {
        id,
        parentId,
        path: normPath,
        name,
        kind: 'dir',
        depth,
        size: null,
        role: 'dir',
        roleBadge: null,
        roleEvidence: null,
        provenance: 'observed',
        childDirCount: 0,
        childFileCount: 0,
        subtreeFileCount: 0,
        childrenLoaded: fullTreeKnown,
        githubUrl: buildGithubNodeUrl(owner, repo, defaultBranch, 'dir', normPath),
      });
      ensureChildList(id);
      attachChild(parentId, id);
    } else {
      nodesById.set(id, {
        id,
        parentId,
        path: normPath,
        name,
        kind,
        depth,
        size,
        role: kind === 'file' ? 'file' : kind,
        roleBadge: null,
        roleEvidence: null,
        provenance: 'observed',
        childDirCount: null,
        childFileCount: null,
        subtreeFileCount: null,
        childrenLoaded: true,
        githubUrl: buildGithubNodeUrl(owner, repo, defaultBranch, kind, normPath),
      });
      attachChild(parentId, id);
      if (kind === 'file') {
        filePathIndex.set(normPath, id);
        let nameSet = dirFileNamesMap.get(dirPath);
        if (!nameSet) {
          nameSet = new Set();
          dirFileNamesMap.set(dirPath, nameSet);
        }
        nameSet.add(name);
      }
    }
  }

  // Classify directory roles via repo-explainer.js (memoized once across unique basenames)
  const dirRolesByLower = resolveDirRolesViaExplainer(dirBaseNames, owner, repo, defaultBranch);
  // Classify manifests, lockfiles, and Docker files via detect-project.js
  const { manifestSetByDir, lockfileSetByDir, dockerSetByDir } = detectKnownFilesByDir(dirFileNamesMap);

  const parsedEntriesByPath = buildParsedEntriesMap(data);
  const parsedManifestPaths = extractParsedManifestPaths(data);
  const parsedEnvNameLower =
    data.envData?.hasEnvFile && typeof data.envCandidateName === 'string'
      ? data.envCandidateName.toLowerCase()
      : data.envData?.hasEnvFile && typeof data.envData?.fileName === 'string'
        ? data.envData.fileName.toLowerCase()
        : null;
  const hasParsedReadme = typeof data.readmeText === 'string' && data.readmeText.trim().length > 0;
  const readmeFileLower =
    typeof data.detection?.readmeFile === 'string' ? data.detection.readmeFile.toLowerCase() : null;

  // Fallback entry point identification via repo-explainer.js when explainer wasn't precomputed
  if (parsedEntriesByPath.size === 0 && rawContents.length > 0 && !data.explainer) {
    const inferredEp = identifyEntryPoint({
      contents: rawContents,
      treeEntries: rawTree,
      owner,
      repo,
      defaultBranch,
    });
    if (inferredEp?.provenance === 'parsed' && inferredEp.path) {
      const normEp = normalizeRepoPath(inferredEp.path);
      if (normEp) parsedEntriesByPath.set(normEp, inferredEp);
    }
  }

  let observedDirs = 0;
  let observedFiles = 0;
  const searchIndex = [];

  for (const node of nodesById.values()) {
    if (node.kind === 'dir') {
      observedDirs += 1;
      const roleInfo = dirRolesByLower.get(node.name.toLowerCase());
      if (roleInfo) {
        node.role = roleInfo.role;
        node.roleBadge = ROLE_BADGES[roleInfo.role] || null;
        node.roleEvidence = roleInfo.evidence;
        node.provenance = 'inferred';
      }
    } else if (node.kind === 'file') {
      observedFiles += 1;
      const cls = classifyFileRole({
        normPath: node.path,
        name: node.name,
        dirPath: getParentPath(node.path),
        manifestSetByDir,
        lockfileSetByDir,
        dockerSetByDir,
        parsedEntriesByPath,
        parsedEnvNameLower,
        readmeFileLower,
        hasParsedReadme,
        parsedManifestPaths,
      });
      node.role = cls.role;
      node.roleBadge = ROLE_BADGES[cls.role] || null;
      node.roleEvidence = cls.evidence;
      node.provenance = cls.provenance;
    } else if (node.kind === 'submodule') {
      node.roleBadge = '[SUBMODULE]';
      node.roleEvidence = 'Git submodule entry (gitlink)';
    } else if (node.kind === 'symlink') {
      node.roleBadge = '[SYMLINK]';
      node.roleEvidence = 'Symbolic link entry';
    }
    searchIndex.push(buildSearchIndexEntry(node));
  }

  // Deterministic sort (dirs before files, case-insensitive alpha)
  for (const list of childrenByParentId.values()) {
    if (list.length > 1) {
      list.sort((a, b) => compareNodeIds(a, b, nodesById));
    }
  }

  computeSubtreeCounts(ROOT_ID, nodesById, childrenByParentId, isLowerBound);

  // Build strictly verified relationships
  const edges = computeVerifiedEdges({
    nodesById,
    childrenByParentId,
    parsedEntriesByPath,
    entryInspection: data.explainer?.architecture?.entryInspection || null,
    filePathIndex,
  });

  const limitations = [];
  if (isEmptyRepo) {
    limitations.push('Repository is empty (no commits or files observed).');
  } else if (treeTruncated) {
    limitations.push(
      'GitHub truncated the recursive git tree due to repository size. File and folder counts are lower bounds; expand folders individually to inspect missing entries.'
    );
  } else if (treeError) {
    limitations.push(
      `Recursive git tree was unavailable (${treeError.message || treeError.kind || 'API error'}). Showing root-level fallback entries only; counts are lower bounds.`
    );
  } else if (treeSource === 'root-fallback') {
    limitations.push(
      'Only root-level directory contents were available; nested counts and relationships are lower bounds.'
    );
  } else if (treeSource === 'empty') {
    limitations.push('No repository file tree or root contents were available.');
  }

  if (!data.explainer?.architecture?.entryInspection) {
    limitations.push('Entry-point relative imports were not inspected; import edges are omitted.');
  }

  return {
    rootId: ROOT_ID,
    repoSlug,
    owner,
    repo,
    defaultBranch,
    treeSource,
    treeTruncated,
    treeError,
    isEmptyRepo,
    counts: {
      observedDirs,
      observedFiles,
      isLowerBound,
    },
    nodesById,
    childrenByParentId,
    filePathIndex,
    searchIndex,
    edges,
    limitations,
    _meta: {
      parsedEntriesByPath,
      parsedManifestPaths,
      parsedEnvNameLower,
      readmeFileLower,
      hasParsedReadme,
      entryInspection: data.explainer?.architecture?.entryInspection || null,
    },
  };
}

/**
 * Case-insensitive substring search over pre-indexed filenames and paths.
 * Returns matching node IDs (bounded by `limit`) plus all ancestor IDs for auto-expansion.
 *
 * @param {object} model
 * @param {string} query
 * @param {{ limit?: number, role?: string }} [options]
 */
export function searchMindMap(model, query, { limit = 50, role = 'all' } = {}) {
  const emptyResult = {
    query: '',
    totalMatches: 0,
    matches: [],
    matchingIds: new Set(),
    ancestorIds: new Set(),
    truncated: false,
  };
  if (!model?.nodesById || !Array.isArray(model.searchIndex)) return emptyResult;

  const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!q) return emptyResult;

  const maxResults = Number.isInteger(limit) && limit > 0 ? limit : 50;
  const cleanRole = typeof role === 'string' && role.trim() ? role.trim().toLowerCase() : 'all';

  const matches = [];
  const matchingIds = new Set();
  const ancestorIds = new Set();
  let totalMatches = 0;

  for (let i = 0; i < model.searchIndex.length; i += 1) {
    const rec = model.searchIndex[i];
    if (rec.id === model.rootId) continue;
    if (cleanRole === 'important') {
      if (!IMPORTANT_ROLES.has(rec.roleTag)) continue;
    } else if (cleanRole !== 'all' && rec.roleTag !== cleanRole) {
      continue;
    }
    if (!rec.nameLower.includes(q) && !rec.pathLower.includes(q)) continue;

    totalMatches += 1;
    if (matches.length < maxResults) {
      const node = model.nodesById.get(rec.id);
      if (node) {
        matches.push(node);
        matchingIds.add(node.id);
        let pid = node.parentId;
        while (pid) {
          if (ancestorIds.has(pid)) break;
          ancestorIds.add(pid);
          pid = model.nodesById.get(pid)?.parentId || null;
        }
      }
    }
  }

  return {
    query: q,
    totalMatches,
    matches,
    matchingIds,
    ancestorIds,
    truncated: totalMatches > matches.length,
  };
}

/**
 * Returns visible nodes in deterministic tree order honoring expanded branch state and role filtering.
 * When filtering by a role or `'important'`, ancestor directories of matching descendants stay visible
 * without mutating `expandedIds`.
 *
 * @param {object} model
 * @param {Set<string> | string[] | null} [expandedIds]
 * @param {string} [activeFilter='all']
 */
export function filterVisibleNodes(model, expandedIds = null, activeFilter = 'all') {
  if (!model?.nodesById || !model?.childrenByParentId) return [];
  const root = model.nodesById.get(model.rootId);
  if (!root) return [];

  const expanded =
    expandedIds instanceof Set
      ? expandedIds
      : Array.isArray(expandedIds)
        ? new Set(expandedIds)
        : new Set([model.rootId]);

  const filter = typeof activeFilter === 'string' && activeFilter.trim() ? activeFilter.trim().toLowerCase() : 'all';
  const isFiltering = filter !== 'all';

  const matchesFilter = (node) => {
    if (!isFiltering) return true;
    if (filter === 'important') return IMPORTANT_ROLES.has(node.role);
    return node.role === filter;
  };

  let allowedIds = null;
  if (isFiltering) {
    allowedIds = new Set([model.rootId]);
    for (const node of model.nodesById.values()) {
      if (node.id === model.rootId || !matchesFilter(node)) continue;
      allowedIds.add(node.id);
      let pid = node.parentId;
      while (pid && !allowedIds.has(pid)) {
        allowedIds.add(pid);
        pid = model.nodesById.get(pid)?.parentId || null;
      }
    }
  }

  const out = [];
  const stack = [model.rootId];
  while (stack.length > 0) {
    const id = stack.pop();
    const node = model.nodesById.get(id);
    if (!node) continue;
    if (allowedIds && !allowedIds.has(id)) continue;

    const children = model.childrenByParentId.get(id) || [];
    const visibleChildren = allowedIds ? children.filter((cid) => allowedIds.has(cid)) : children;
    const isExpanded = isFiltering ? visibleChildren.length > 0 : expanded.has(id);

    out.push({
      node,
      id: node.id,
      depth: node.depth,
      hasChildren: node.kind === 'root' || node.kind === 'dir',
      isExpanded,
      childCount: visibleChildren.length,
      matchFilter: matchesFilter(node),
    });

    if (isExpanded && visibleChildren.length > 0) {
      for (let i = visibleChildren.length - 1; i >= 0; i -= 1) {
        stack.push(visibleChildren[i]);
      }
    }
  }

  return out;
}

/**
 * Incrementally merges lazily fetched children for `parentPath` into an existing MindMapModel.
 * Preserves untouched node objects, never overwrites valid metadata with missing values,
 * avoids duplicate node IDs, and updates affected counts, search index, and verified edges.
 *
 * @param {object} model
 * @param {string} parentPath
 * @param {Array<object>} [childEntries=[]]
 * @returns {object} Updated MindMapModel
 */
export function mergeDirectoryChildren(model, parentPath, childEntries = []) {
  if (!model?.nodesById || !model?.childrenByParentId) return model;
  const cleanParent = normalizeRepoPath(parentPath || '');
  const parentId = cleanParent ? makeNodeId('dir', cleanParent) : model.rootId;
  const parentNode = model.nodesById.get(parentId);
  if (!parentNode || (parentNode.kind !== 'root' && parentNode.kind !== 'dir')) {
    return model;
  }

  const rawList = Array.isArray(childEntries) ? childEntries : [];
  const nodesById = new Map(model.nodesById);
  const childrenByParentId = new Map(model.childrenByParentId);
  const filePathIndex = new Map(model.filePathIndex);
  const searchIndex = model.searchIndex.slice();
  const existingChildren = (childrenByParentId.get(parentId) || []).slice();
  const existingChildSet = new Set(existingChildren);

  const meta = model._meta || {
    parsedEntriesByPath: new Map(),
    parsedManifestPaths: new Set(),
    parsedEnvNameLower: null,
    readmeFileLower: null,
    hasParsedReadme: false,
    entryInspection: null,
  };

  const addedIds = new Set();
  const addedDirNames = new Set();
  const addedFileNames = new Set();
  let addedDirsCount = 0;
  let addedFilesCount = 0;

  // Include already-present sibling filenames for accurate manifest/lockfile detection
  for (const sid of existingChildren) {
    const sNode = nodesById.get(sid);
    if (sNode?.kind === 'file') addedFileNames.add(sNode.name);
  }

  const validIncoming = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const raw = rawList[i];
    const kind = normalizeEntryKind(raw);
    if (!kind) continue;
    const rawPath = typeof raw.path === 'string' && raw.path.trim()
      ? raw.path
      : cleanParent
        ? `${cleanParent}/${raw.name || ''}`
        : raw.name || '';
    const normPath = normalizeRepoPath(rawPath);
    if (!normPath) continue;
    // Keep strictly scoped as direct child of parentPath
    if (getParentPath(normPath) !== cleanParent) continue;
    const size = typeof raw.size === 'number' && Number.isFinite(raw.size) && raw.size >= 0 ? raw.size : null;
    validIncoming.push({ kind, normPath, size });
    if (kind === 'dir') addedDirNames.add(getBaseName(normPath));
    else if (kind === 'file') addedFileNames.add(getBaseName(normPath));
  }

  const dirFileNamesMap = new Map();
  if (addedFileNames.size > 0) dirFileNamesMap.set(cleanParent, addedFileNames);
  const { manifestSetByDir, lockfileSetByDir, dockerSetByDir } = detectKnownFilesByDir(dirFileNamesMap);
  const dirRolesByLower = resolveDirRolesViaExplainer(
    addedDirNames,
    model.owner,
    model.repo,
    model.defaultBranch
  );

  for (let i = 0; i < validIncoming.length; i += 1) {
    const { kind, normPath, size } = validIncoming[i];
    const id = makeNodeId(kind, normPath);
    const name = getBaseName(normPath);

    if (nodesById.has(id)) {
      const prev = nodesById.get(id);
      if (prev.size === null && size !== null) {
        nodesById.set(id, { ...prev, size });
      }
      if (!existingChildSet.has(id)) {
        existingChildSet.add(id);
        existingChildren.push(id);
      }
      continue;
    }

    let role = kind === 'dir' ? 'dir' : kind === 'file' ? 'file' : kind;
    let roleBadge = ROLE_BADGES[role] || null;
    let roleEvidence = null;
    let provenance = 'observed';

    if (kind === 'dir') {
      const info = dirRolesByLower.get(name.toLowerCase());
      if (info) {
        role = info.role;
        roleBadge = ROLE_BADGES[role] || null;
        roleEvidence = info.evidence;
        provenance = 'inferred';
      }
      addedDirsCount += 1;
      childrenByParentId.set(id, []);
    } else if (kind === 'file') {
      const cls = classifyFileRole({
        normPath,
        name,
        dirPath: cleanParent,
        manifestSetByDir,
        lockfileSetByDir,
        dockerSetByDir,
        parsedEntriesByPath: meta.parsedEntriesByPath,
        parsedEnvNameLower: meta.parsedEnvNameLower,
        readmeFileLower: meta.readmeFileLower,
        hasParsedReadme: meta.hasParsedReadme,
        parsedManifestPaths: meta.parsedManifestPaths,
      });
      role = cls.role;
      roleBadge = ROLE_BADGES[role] || null;
      roleEvidence = cls.evidence;
      provenance = cls.provenance;
      addedFilesCount += 1;
      filePathIndex.set(normPath, id);
    } else if (kind === 'submodule') {
      roleBadge = '[SUBMODULE]';
      roleEvidence = 'Git submodule entry (gitlink)';
    } else if (kind === 'symlink') {
      roleBadge = '[SYMLINK]';
      roleEvidence = 'Symbolic link entry';
    }

    const newNode = {
      id,
      parentId,
      path: normPath,
      name,
      kind,
      depth: parentNode.depth + 1,
      size,
      role,
      roleBadge,
      roleEvidence,
      provenance,
      childDirCount: kind === 'dir' ? (model.counts.isLowerBound ? null : 0) : null,
      childFileCount: kind === 'dir' ? (model.counts.isLowerBound ? null : 0) : null,
      subtreeFileCount: kind === 'dir' ? (model.counts.isLowerBound ? null : 0) : null,
      childrenLoaded: kind === 'dir' ? false : true,
      githubUrl: buildGithubNodeUrl(model.owner, model.repo, model.defaultBranch, kind, normPath),
    };
    nodesById.set(id, newNode);
    searchIndex.push(buildSearchIndexEntry(newNode));
    existingChildSet.add(id);
    existingChildren.push(id);
    addedIds.add(id);
  }

  existingChildren.sort((a, b) => compareNodeIds(a, b, nodesById));
  childrenByParentId.set(parentId, existingChildren);

  // Mark parent as loaded and propagate updated counts strictly along its ancestor chain
  let directDirs = 0;
  let directFiles = 0;
  for (let i = 0; i < existingChildren.length; i += 1) {
    const child = nodesById.get(existingChildren[i]);
    if (child?.kind === 'dir') directDirs += 1;
    else if (child?.kind === 'file') directFiles += 1;
  }

  const prevParentSubtree = parentNode.subtreeFileCount || 0;
  const nextParentSubtree = existingChildren.reduce((sum, cid) => {
    const c = nodesById.get(cid);
    if (!c) return sum;
    if (c.kind === 'file') return sum + 1;
    if (c.kind === 'dir') return sum + (c.subtreeFileCount || 0);
    return sum;
  }, 0);
  const deltaSubtree = nextParentSubtree - prevParentSubtree;

  nodesById.set(parentId, {
    ...parentNode,
    childrenLoaded: true,
    childDirCount: directDirs,
    childFileCount: directFiles,
    subtreeFileCount: nextParentSubtree,
  });

  if (deltaSubtree !== 0) {
    let ancId = parentNode.parentId;
    while (ancId) {
      const anc = nodesById.get(ancId);
      if (!anc) break;
      const ancChildren = childrenByParentId.get(ancId) || [];
      let aDirs = 0;
      let aFiles = 0;
      for (const cid of ancChildren) {
        const c = nodesById.get(cid);
        if (c?.kind === 'dir') aDirs += 1;
        else if (c?.kind === 'file') aFiles += 1;
      }
      nodesById.set(ancId, {
        ...anc,
        childDirCount: aDirs,
        childFileCount: aFiles,
        subtreeFileCount: (anc.subtreeFileCount || 0) + deltaSubtree,
      });
      ancId = anc.parentId;
    }
  }

  let edges = model.edges;
  if (addedIds.size > 0) {
    const newEdges = computeVerifiedEdges({
      nodesById,
      childrenByParentId,
      parsedEntriesByPath: meta.parsedEntriesByPath,
      entryInspection: meta.entryInspection,
      filePathIndex,
      candidateNodeIds: addedIds,
    });
    if (newEdges.length > 0) {
      const existingEdgeIds = new Set(model.edges.map((e) => e.id));
      edges = model.edges.slice();
      for (const e of newEdges) {
        if (!existingEdgeIds.has(e.id)) {
          existingEdgeIds.add(e.id);
          edges.push(e);
        }
      }
    }
  }

  return {
    ...model,
    counts: {
      observedDirs: model.counts.observedDirs + addedDirsCount,
      observedFiles: model.counts.observedFiles + addedFilesCount,
      isLowerBound: model.counts.isLowerBound,
    },
    nodesById,
    childrenByParentId,
    filePathIndex,
    searchIndex,
    edges,
  };
}
