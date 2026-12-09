/**
 * Evaluates detected manifests, lockfiles, CI workflows, build/test configs, README commands,
 * and parsed package.json scripts to produce source-backed setup guidance with strict confidence tiers:
 *
 * - "Verified": Validated through execution in a suitable environment (not claimed by static analysis alone).
 * - "Repository-confirmed": Supported by actual project configuration, manifest scripts, or CI workflows.
 * - "Suggested": Inferred from repository structure / conventions; not execution-tested.
 * - "Not verified": Insufficient evidence, conflicting lockfiles, or README-only mention without config backing.
 */

import { encodePathSegments, toGithubHeadingAnchor } from './formatters.js';
import { detectProject } from './detect-project.js';

/**
 * @typedef {'Verified' | 'Repository-confirmed' | 'Suggested' | 'Not verified'} ConfidenceLevel
 * @typedef {'parsed' | 'inferred' | 'unverified'} ProvenanceKind
 *
 * @typedef {Object} SetupGuideCard
 * @property {string} title
 * @property {string} [command] - Safe text-only command to copy (never auto-executed)
 * @property {ConfidenceLevel} confidence
 * @property {ProvenanceKind} [provenance]
 * @property {string} evidence - Exact file or signal that provided this evidence
 * @property {string} [note] - Operational caveats (e.g., virtualenv requirement)
 * @property {string} [sourceUrl] - Link to file or section on GitHub
 * @property {string} [sourceLabel] - Short supporting file/section label
 * @property {boolean} [isWarning] - True for conflicting configurations or ambiguities
 * @property {string[]} [crossChecks] - Cross-checked sources (e.g., CI workflow, lockfile, README)
 * @property {Array<{ label: string, url: string }>} [crossCheckLinks] - Links to supporting files or README sections
 */

/**
 * Safely parses package.json text into an object, handling malformed JSON.
 * @param {string | object} content
 * @returns {object | null}
 */
export function safeParsePackageJson(content) {
  if (!content) return null;
  if (typeof content === 'object' && !Array.isArray(content)) return content;
  if (typeof content !== 'string') return null;
  try {
    const parsed = JSON.parse(content);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Extracts `run:` commands from a GitHub Actions YAML workflow without executing anything.
 * @param {string | null} workflowYaml
 * @param {string} [workflowPath='.github/workflows/ci.yml']
 * @returns {string[]}
 */
export function extractCiCommands(workflowYaml, workflowPath = '') {
  if (!workflowYaml || typeof workflowYaml !== 'string') return [];
  const cmds = [];
  const lines = workflowYaml.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*(?:-\s*)?run:\s*(.+)$/);
    if (!m) continue;
    const val = m[1].trim();
    if (val === '|' || val === '>') {
      const baseIndent = lines[i].search(/\S/);
      for (let j = i + 1; j < lines.length; j++) {
        const sub = lines[j];
        if (!sub.trim()) continue;
        if (sub.search(/\S/) <= baseIndent) break;
        const cleaned = sub.trim().replace(/^["']|["']$/g, '');
        if (cleaned && !cleaned.startsWith('#')) cmds.push(cleaned);
      }
    } else {
      const cleaned = val.replace(/^["']|["']$/g, '');
      if (cleaned && !cleaned.startsWith('#')) cmds.push(cleaned);
    }
  }
  return Array.from(new Set(cmds)).slice(0, 12);
}

/**
 * Extracts shell-like commands from fenced README code blocks along with their nearest heading.
 * @param {string | null} readmeText
 * @returns {Array<{ command: string, sectionHeading: string | null }>}
 */
export function extractReadmeCommandsWithSections(readmeText) {
  if (!readmeText || typeof readmeText !== 'string') return [];
  const results = [];
  const seen = new Set();
  const lines = readmeText.split(/\r?\n/);
  let currentHeading = null;
  let inFence = false;
  let isShellFence = false;

  for (const raw of lines) {
    const trimmed = raw.trim();
    const fenceOpen = trimmed.match(/^```([A-Za-z0-9_-]*)/);
    if (fenceOpen) {
      if (!inFence) {
        inFence = true;
        const lang = fenceOpen[1].toLowerCase();
        isShellFence = !lang || /^(?:bash|sh|zsh|shell|console|powershell|cmd)$/.test(lang);
      } else {
        inFence = false;
        isShellFence = false;
      }
      continue;
    }

    if (!inFence) {
      const headingMatch = trimmed.match(/^#{1,6}\s+(.+?)\s*#*$/);
      if (headingMatch) {
        currentHeading = headingMatch[1].replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim();
      }
      continue;
    }

    if (!isShellFence) continue;
    const line = trimmed.replace(/^\$\s+/, '');
    if (!line || line.startsWith('#')) continue;
    if (/^(?:npm|pnpm|yarn|bun|npx|python|pip|poetry|uv|pytest|go|cargo|make|docker|mvn|\.\/mvnw|gradle|\.\/gradlew)\b/i.test(line)) {
      if (!seen.has(line)) {
        seen.add(line);
        results.push({ command: line, sectionHeading: currentHeading });
        if (results.length >= 10) break;
      }
    }
  }
  return results;
}

/**
 * Extracts shell-like commands from fenced README code blocks for cross-checking only.
 * Never elevates a README command to Verified by itself.
 * @param {string | null} readmeText
 * @returns {string[]}
 */
export function extractReadmeCommands(readmeText) {
  return extractReadmeCommandsWithSections(readmeText).map((r) => r.command);
}

/**
 * @param {Object} params
 * @param {import('./detect-project.js').DetectionResult} params.detection
 * @param {string | object | null} [params.packageJsonContent] - Raw or parsed package.json
 * @param {string | null} [params.readmeText] - Raw README content for cross-checking
 * @param {{ path: string, content: string } | null} [params.ciWorkflow] - Primary CI workflow content
 * @param {string | null} [params.pyprojectContent] - Optional pyproject.toml content
 * @param {Array<{ path: string, type?: string }>} [params.treeEntries] - Optional recursive tree entries
 * @param {string} [params.owner]
 * @param {string} [params.repo]
 * @param {string} [params.defaultBranch='main']
 * @returns {SetupGuideCard[]}
 */
export function generateSetupGuides({
  detection = null,
  contents = [],
  packageJsonContent = null,
  readmeText = null,
  ciWorkflow = null,
  pyprojectContent = null,
  requirementsTxt = null,
  treeEntries = [],
  owner = '',
  repo = '',
  defaultBranch = 'main',
}) {
  const safeDetection = detection || detectProject(contents || []);
  detection = {
    ecosystems: [],
    manifests: [],
    lockfiles: [],
    conflictingLockfiles: [],
    hasConflictingLockfiles: false,
    rootFiles: contents || [],
    ...safeDetection,
  };
  const cards = [];
  const safeOwner = owner ? encodeURIComponent(owner) : '';
  const safeRepo = repo ? encodeURIComponent(repo) : '';
  const baseGitHubUrl = safeOwner && safeRepo ? `https://github.com/${safeOwner}/${safeRepo}` : '';
  const branchPath = encodePathSegments(defaultBranch || 'main') || 'main';

  const fileUrl = (filename, anchor = '') => {
    if (!baseGitHubUrl) return undefined;
    const base = `${baseGitHubUrl}/blob/${branchPath}/${encodePathSegments(filename)}`;
    return anchor ? `${base}#${anchor}` : base;
  };
  const readmeFile = detection.readmeFile || 'README.md';
  const readmeSectionUrl = (heading) => {
    const anchor = heading ? toGithubHeadingAnchor(heading) : '';
    return fileUrl(readmeFile, anchor) || (baseGitHubUrl ? `${baseGitHubUrl}#readme` : undefined);
  };

  const ciCommands = extractCiCommands(ciWorkflow?.content, ciWorkflow?.path);
  const readmeEntries = extractReadmeCommandsWithSections(readmeText);
  const treePaths = new Set((treeEntries || []).map((t) => t.path));
  const rootNames = new Set((detection.rootFiles || []).map((f) => f.name));

  const buildConfigPath =
    ['tsconfig.json'].find((p) => treePaths.has(p) || rootNames.has(p)) ||
    Array.from(treePaths).find((p) => /^(?:vite|webpack|rollup|tsup|next|nuxt)\.config\./i.test(p)) ||
    Array.from(rootNames).find((p) => /^(?:vite|webpack|rollup|tsup|next|nuxt)\.config\./i.test(p)) ||
    null;
  const hasBuildConfig = Boolean(buildConfigPath);

  const testConfigPath =
    Array.from(treePaths).find((p) => /^(?:vitest|jest|playwright|cypress)\.config\./i.test(p) || /^tests?\//i.test(p)) ||
    Array.from(rootNames).find((p) => /^(?:vitest|jest|playwright|cypress)\.config\./i.test(p) || /^tests?$/i.test(p)) ||
    null;
  const hasTestConfig = Boolean(testConfigPath);

  const ciMatchesCommand = (cmd) =>
    ciCommands.some((ci) => ci === cmd || ci.includes(cmd));
  const findReadmeMatch = (cmd) =>
    readmeEntries.find((rm) => rm.command === cmd || rm.command.includes(cmd)) || null;
  const readmeMatchesCommand = (cmd) => Boolean(findReadmeMatch(cmd));

  // 1. Check for conflicting lockfiles first (Ambiguity warning)
  if (detection.hasConflictingLockfiles) {
    cards.push({
      title: 'Ambiguous Package Manager (Conflicting Lockfiles)',
      confidence: 'Not verified',
      provenance: 'parsed',
      evidence: detection.conflictingLockfiles.join(', '),
      note: `Multiple package manager lockfiles were found (${detection.conflictingLockfiles.join(
        ', '
      )}). Consult the README or CONTRIBUTING guide to verify which package manager the project uses before installing.`,
      sourceUrl: baseGitHubUrl ? `${baseGitHubUrl}/tree/${branchPath}` : undefined,
      sourceLabel: 'Repository root lockfiles',
      crossCheckLinks: detection.conflictingLockfiles
        .map((lf) => ({ label: lf, url: fileUrl(lf) }))
        .filter((item) => item.url),
      isWarning: true,
    });
  }

  // 2. Node.js / package.json analysis
  if (detection.manifests.includes('package.json')) {
    const pkg = safeParsePackageJson(packageJsonContent);

    let pkgManagerCmd = 'npm';
    let pkgManagerField = null;
    if (pkg && typeof pkg.packageManager === 'string') {
      const m = pkg.packageManager.match(/^(npm|pnpm|yarn|bun)@/i);
      if (m) pkgManagerField = m[1].toLowerCase();
    }

    if (!detection.hasConflictingLockfiles) {
      if (detection.lockfiles.includes('pnpm-lock.yaml')) pkgManagerCmd = 'pnpm';
      else if (detection.lockfiles.includes('yarn.lock')) pkgManagerCmd = 'yarn';
      else if (detection.lockfiles.includes('bun.lockb') || detection.lockfiles.includes('bun.lock')) pkgManagerCmd = 'bun';
      else if (pkgManagerField) pkgManagerCmd = pkgManagerField;
    } else if (pkgManagerField) {
      pkgManagerCmd = pkgManagerField;
    }

    const installCmd = `${pkgManagerCmd} install`;
    const installCrossChecks = [];
    const installLinks = [];
    if (ciMatchesCommand(`${pkgManagerCmd} ci`) || ciMatchesCommand(installCmd)) {
      installCrossChecks.push(`CI (${ciWorkflow.path})`);
      if (fileUrl(ciWorkflow.path)) installLinks.push({ label: ciWorkflow.path, url: fileUrl(ciWorkflow.path) });
    }
    const installReadmeMatch = findReadmeMatch(installCmd);
    if (installReadmeMatch) {
      installCrossChecks.push('README');
      const rUrl = readmeSectionUrl(installReadmeMatch.sectionHeading);
      if (rUrl) {
        installLinks.push({
          label: installReadmeMatch.sectionHeading ? `${readmeFile} § ${installReadmeMatch.sectionHeading}` : readmeFile,
          url: rUrl,
        });
      }
    }

    // Install dependencies
    if (detection.hasConflictingLockfiles && !pkgManagerField) {
      cards.push({
        title: 'Install Dependencies',
        category: 'install',
        command: installCmd,
        confidence: 'Suggested',
        provenance: 'inferred',
        evidence: 'package.json (Note: conflicting lockfiles detected)',
        note: `Install command suggested, but please verify whether npm, yarn, or pnpm is preferred.`,
        sourceUrl: fileUrl('package.json'),
        sourceLabel: 'package.json',
        crossChecks: installCrossChecks,
        crossCheckLinks: installLinks,
      });
    } else {
      const lockfileName = detection.lockfiles.find((l) =>
        ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb'].includes(l)
      );
      const isConfirmedByLockOrCi = Boolean(lockfileName && ciMatchesCommand(installCmd)) || Boolean(pkgManagerField);
      cards.push({
        title: 'Install Dependencies',
        category: 'install',
        command: installCmd,
        confidence: isConfirmedByLockOrCi ? 'Repository-confirmed' : 'Suggested',
        provenance: pkgManagerField || (lockfileName && ciMatchesCommand(installCmd)) ? 'parsed' : 'inferred',
        evidence: lockfileName
          ? `${lockfileName} + package.json${pkgManagerField ? ` (packageManager: ${pkg.packageManager})` : ''}`
          : pkgManagerField
          ? `package.json -> packageManager: "${pkg.packageManager}"`
          : 'package.json',
        note: lockfileName
          ? `Derived from detected ${lockfileName}${installCrossChecks.length ? ` (cross-checked: ${installCrossChecks.join(', ')})` : ''}.`
          : 'No lockfile found in repository root; using npm convention.',
        sourceUrl: fileUrl(lockfileName || 'package.json'),
        sourceLabel: pkgManagerField ? 'package.json -> packageManager' : (lockfileName || 'package.json'),
        crossChecks: installCrossChecks,
        crossCheckLinks: installLinks,
      });
    }

    // Inspect scripts ONLY if package.json was fetched and parsed
    if (pkg && pkg.scripts && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts)) {
      const scriptEntries = Object.entries(pkg.scripts).filter(([, cmd]) => typeof cmd === 'string');
      if (scriptEntries.length > 0) {
        for (const [scriptName, scriptCmd] of scriptEntries) {
          const runCmd = `${pkgManagerCmd} run ${scriptName}`;
          const altNpmCmd = scriptName === 'test' ? `${pkgManagerCmd} test` : null;
          const crossChecks = [];
          const crossCheckLinks = [];
          if (ciMatchesCommand(runCmd) || (altNpmCmd && ciMatchesCommand(altNpmCmd))) {
            crossChecks.push(`CI (${ciWorkflow.path})`);
            if (fileUrl(ciWorkflow.path)) crossCheckLinks.push({ label: ciWorkflow.path, url: fileUrl(ciWorkflow.path) });
          }
          const scriptReadmeMatch = findReadmeMatch(runCmd) || (altNpmCmd ? findReadmeMatch(altNpmCmd) : null);
          if (scriptReadmeMatch) {
            crossChecks.push('README');
            const rUrl = readmeSectionUrl(scriptReadmeMatch.sectionHeading);
            if (rUrl) {
              crossCheckLinks.push({
                label: scriptReadmeMatch.sectionHeading ? `${readmeFile} § ${scriptReadmeMatch.sectionHeading}` : readmeFile,
                url: rUrl,
              });
            }
          }
          if (/build/i.test(scriptName) && hasBuildConfig) {
            crossChecks.push('Build config');
            if (fileUrl(buildConfigPath)) crossCheckLinks.push({ label: buildConfigPath, url: fileUrl(buildConfigPath) });
          }
          if (/test/i.test(scriptName) && hasTestConfig) {
            crossChecks.push('Test config');
            if (fileUrl(testConfigPath)) crossCheckLinks.push({ label: testConfigPath, url: fileUrl(testConfigPath) });
          }

          const lowerScript = scriptName.toLowerCase();
          const scriptCategory =
            /^(?:test|e2e|spec|lint|check|coverage|verify)(?:[:_-]|$)/.test(lowerScript)
              ? 'test'
              : /^(?:build|compile|bundle|typecheck|tsc|dist)(?:[:_-]|$)/.test(lowerScript)
              ? 'build'
              : /^(?:dev|start|serve|preview|watch|storybook)(?:[:_-]|$)/.test(lowerScript)
              ? 'dev'
              : 'script';

          cards.push({
            title: `Run Script: ${scriptName}`,
            category: scriptCategory,
            command: runCmd,
            scriptBody: scriptCmd,
            confidence: 'Repository-confirmed',
            provenance: 'parsed',
            evidence: `package.json -> scripts["${scriptName}"]`,
            note: `Executes defined script: "${scriptCmd}".${crossChecks.length ? ` Cross-checked in ${crossChecks.join(', ')}.` : ''} Never run scripts from untrusted repositories without inspecting them.`,
            sourceUrl: fileUrl('package.json'),
            sourceLabel: `package.json (scripts.${scriptName})`,
            crossChecks,
            crossCheckLinks,
          });
        }
      } else {
        cards.push({
          title: 'package.json Scripts',
          confidence: 'Repository-confirmed',
          provenance: 'parsed',
          evidence: 'package.json -> scripts object is empty',
          note: 'No npm scripts are defined in package.json.',
          sourceUrl: fileUrl('package.json'),
          sourceLabel: 'package.json',
        });
      }
    } else if (!pkg) {
      cards.push({
        title: 'Inspect package.json Scripts',
        confidence: 'Not verified',
        provenance: 'unverified',
        evidence: 'package.json detected in root',
        note: 'Open package.json on GitHub or load details to view available run scripts.',
        sourceUrl: fileUrl('package.json'),
        sourceLabel: 'package.json',
      });
    }
  }

  // 3. Python manifests
  const hasPytestInReq =
    typeof requirementsTxt === 'string' && /(?:^|\n)\s*pytest(?:[=<>!~;[\s#]|$)/i.test(requirementsTxt);
  const hasPytestInPyproject =
    typeof pyprojectContent === 'string' &&
    (/\[tool\.pytest(?:\.ini_options)?\]/i.test(pyprojectContent) || /["']pytest(?:[=<>!~;[\s"']|$)/i.test(pyprojectContent));

  const buildCrossCheckLinks = (matchKeywords = [], readmeCmd = '') => {
    const crossChecks = [];
    const crossCheckLinks = [];
    if (ciWorkflow?.path && matchKeywords.some((kw) => ciMatchesCommand(kw))) {
      crossChecks.push(`CI (${ciWorkflow.path})`);
      if (fileUrl(ciWorkflow.path)) crossCheckLinks.push({ label: ciWorkflow.path, url: fileUrl(ciWorkflow.path) });
    }
    const rmMatch = readmeCmd ? findReadmeMatch(readmeCmd) : null;
    if (rmMatch) {
      crossChecks.push('README');
      const rUrl = readmeSectionUrl(rmMatch.sectionHeading);
      if (rUrl) {
        crossCheckLinks.push({
          label: rmMatch.sectionHeading ? `${readmeFile} § ${rmMatch.sectionHeading}` : readmeFile,
          url: rUrl,
        });
      }
    }
    return { crossChecks, crossCheckLinks };
  };

  if (detection.manifests.includes('requirements.txt')) {
    const cmd = 'python -m pip install -r requirements.txt';
    const { crossChecks, crossCheckLinks } = buildCrossCheckLinks(['requirements.txt'], cmd);
    cards.push({
      title: 'Python Dependencies',
      category: 'install',
      provenance: requirementsTxt ? 'parsed' : 'inferred',
      command: cmd,
      confidence: crossChecks.some((c) => c.startsWith('CI')) ? 'Repository-confirmed' : 'Suggested',
      evidence: 'requirements.txt',
      note: 'Virtual environment strongly recommended before installing (e.g. `python -m venv .venv`).',
      sourceUrl: fileUrl('requirements.txt'),
      sourceLabel: 'requirements.txt',
      crossChecks,
      crossCheckLinks,
    });
  }

  if (detection.manifests.includes('pyproject.toml')) {
    const buildBackend =
      typeof pyprojectContent === 'string'
        ? pyprojectContent.match(/build-backend\s*=\s*["']([^"']+)["']/)?.[1] || null
        : null;
    const hasProjectTable = typeof pyprojectContent === 'string' && /\[project\]/i.test(pyprojectContent);
    const usesPoetry =
      detection.lockfiles.includes('poetry.lock') ||
      (typeof pyprojectContent === 'string' && pyprojectContent.includes('[tool.poetry]'));
    const usesUv = detection.lockfiles.includes('uv.lock');

    if (usesUv) {
      cards.push({
        title: 'Python Project (uv)',
        category: 'install',
        provenance: 'parsed',
        command: 'uv sync',
        confidence: 'Repository-confirmed',
        evidence: 'pyproject.toml + uv.lock',
        note: 'Derived from detected uv.lock and pyproject.toml.',
        sourceUrl: fileUrl('uv.lock'),
        sourceLabel: 'uv.lock',
      });
    } else if (usesPoetry) {
      cards.push({
        title: 'Python Project (Poetry)',
        category: 'install',
        provenance: 'parsed',
        command: 'poetry install',
        confidence: 'Repository-confirmed',
        evidence: detection.lockfiles.includes('poetry.lock') ? 'pyproject.toml + poetry.lock' : 'pyproject.toml ([tool.poetry])',
        note: 'Derived from Poetry lockfile/configuration in pyproject.toml.',
        sourceUrl: fileUrl('pyproject.toml'),
        sourceLabel: 'pyproject.toml',
      });
    } else if (hasProjectTable || buildBackend) {
      cards.push({
        title: 'Python Package Install (Editable)',
        category: 'install',
        provenance: 'inferred',
        command: 'python -m pip install -e .',
        confidence: 'Suggested',
        evidence: buildBackend ? `pyproject.toml (build-backend: ${buildBackend})` : 'pyproject.toml ([project])',
        note: 'Suggested editable install from parsed PEP 517/621 pyproject.toml; create a virtualenv first.',
        sourceUrl: fileUrl('pyproject.toml'),
        sourceLabel: 'pyproject.toml',
      });
    } else {
      cards.push({
        title: 'Python Project Manifest',
        category: 'info',
        provenance: 'unverified',
        confidence: 'Not verified',
        evidence: 'pyproject.toml',
        note: 'pyproject.toml detected. Build and install requirements depend on the chosen backend (Poetry, Flit, Hatch, setuptools, or uv). Follow repository README for setup.',
        sourceUrl: fileUrl('pyproject.toml'),
        sourceLabel: 'pyproject.toml',
      });
    }
  }

  if (hasPytestInPyproject || hasPytestInReq || ciMatchesCommand('pytest')) {
    const pyTestCmd = detection.lockfiles.includes('poetry.lock')
      ? 'poetry run pytest'
      : detection.lockfiles.includes('uv.lock')
      ? 'uv run pytest'
      : 'pytest';
    const evSource = hasPytestInPyproject
      ? 'pyproject.toml'
      : hasPytestInReq
      ? 'requirements.txt'
      : ciWorkflow.path;
    cards.push({
      title: 'Run Python Tests (pytest)',
      category: 'test',
      provenance: 'parsed',
      command: pyTestCmd,
      confidence: 'Repository-confirmed',
      evidence: `${evSource} references pytest`,
      note: 'Detected pytest dependency or configuration (never executed by Repology).',
      sourceUrl: fileUrl(evSource),
      sourceLabel: evSource,
    });
  }

  if (detection.manifests.includes('Pipfile')) {
    cards.push({
      title: 'Pipenv Environment',
      category: 'install',
      provenance: 'inferred',
      command: 'pipenv install',
      confidence: detection.lockfiles.includes('Pipfile.lock') ? 'Repository-confirmed' : 'Suggested',
      evidence: detection.lockfiles.includes('Pipfile.lock') ? 'Pipfile + Pipfile.lock' : 'Pipfile',
      note: 'Requires Pipenv. Creates and manages a dedicated virtualenv.',
      sourceUrl: fileUrl('Pipfile'),
      sourceLabel: 'Pipfile',
    });
  }

  // 4. Go module
  if (detection.manifests.includes('go.mod')) {
    const cmd = 'go build ./...';
    const goBuildChecks = buildCrossCheckLinks(['go build', 'go test'], cmd);
    cards.push({
      title: 'Build Go Module',
      category: 'build',
      provenance: 'inferred',
      command: cmd,
      confidence: ciMatchesCommand('go build') || ciMatchesCommand('go test') ? 'Repository-confirmed' : 'Suggested',
      evidence: detection.lockfiles.includes('go.sum') ? 'go.mod + go.sum' : 'go.mod',
      note: 'Requires Go toolchain. Refer to README for specific binary targets.',
      sourceUrl: fileUrl('go.mod'),
      sourceLabel: 'go.mod',
      ...goBuildChecks,
    });
    const hasGoTests = Array.from(treePaths).some((p) => p.endsWith('_test.go')) || ciMatchesCommand('go test');
    if (hasGoTests) {
      const goTestChecks = buildCrossCheckLinks(['go test'], 'go test ./...');
      cards.push({
        title: 'Run Go Tests',
        category: 'test',
        provenance: 'parsed',
        command: 'go test ./...',
        confidence: ciMatchesCommand('go test') ? 'Repository-confirmed' : 'Suggested',
        evidence: ciMatchesCommand('go test') ? `${ciWorkflow.path} -> go test` : '*_test.go files detected',
        note: 'Runs Go test suite across module packages.',
        sourceUrl: fileUrl(ciMatchesCommand('go test') ? ciWorkflow.path : 'go.mod'),
        sourceLabel: ciMatchesCommand('go test') ? ciWorkflow.path : 'go.mod',
        ...goTestChecks,
      });
    }
  }

  // 5. Rust Cargo
  if (detection.manifests.includes('Cargo.toml')) {
    const cargoBuildChecks = buildCrossCheckLinks(['cargo build', 'cargo test'], 'cargo build');
    cards.push({
      title: 'Build Cargo Package',
      category: 'build',
      provenance: 'inferred',
      command: 'cargo build',
      confidence: ciMatchesCommand('cargo build') || ciMatchesCommand('cargo test') ? 'Repository-confirmed' : 'Suggested',
      evidence: detection.lockfiles.includes('Cargo.lock') ? 'Cargo.toml + Cargo.lock' : 'Cargo.toml',
      note: 'Requires Rust toolchain (rustc / cargo).',
      sourceUrl: fileUrl('Cargo.toml'),
      sourceLabel: 'Cargo.toml',
      ...cargoBuildChecks,
    });
    if (ciMatchesCommand('cargo test') || Array.from(treePaths).some((p) => /^tests\/.+\.rs$/i.test(p))) {
      const cargoTestChecks = buildCrossCheckLinks(['cargo test'], 'cargo test');
      cards.push({
        title: 'Run Cargo Tests',
        category: 'test',
        provenance: 'parsed',
        command: 'cargo test',
        confidence: ciMatchesCommand('cargo test') ? 'Repository-confirmed' : 'Suggested',
        evidence: ciMatchesCommand('cargo test') ? `${ciWorkflow.path} -> cargo test` : 'tests/*.rs detected with Cargo.toml',
        note: 'Executes Cargo unit and integration tests.',
        sourceUrl: fileUrl(ciMatchesCommand('cargo test') ? ciWorkflow.path : 'Cargo.toml'),
        sourceLabel: ciMatchesCommand('cargo test') ? ciWorkflow.path : 'Cargo.toml',
        ...cargoTestChecks,
      });
    }
  }

  // 6. JVM / Java / Kotlin
  if (detection.manifests.includes('pom.xml')) {
    const hasWrapper = detection.rootFiles.some((f) => f.name === 'mvnw');
    cards.push({
      title: 'Maven Build',
      category: 'build',
      provenance: 'inferred',
      command: hasWrapper ? './mvnw clean install' : 'mvn clean install',
      confidence: hasWrapper ? 'Repository-confirmed' : 'Suggested',
      evidence: hasWrapper ? 'pom.xml + mvnw wrapper' : 'pom.xml',
      note: 'Requires Java Development Kit (JDK).',
      sourceUrl: fileUrl(hasWrapper ? 'mvnw' : 'pom.xml'),
      sourceLabel: hasWrapper ? 'mvnw' : 'pom.xml',
    });
  } else if (
    detection.manifests.includes('build.gradle') ||
    detection.manifests.includes('build.gradle.kts')
  ) {
    const hasWrapper = detection.rootFiles.some((f) => f.name === 'gradlew');
    const manifest = detection.manifests.includes('build.gradle.kts')
      ? 'build.gradle.kts'
      : 'build.gradle';
    cards.push({
      title: 'Gradle Build',
      category: 'build',
      provenance: 'inferred',
      command: hasWrapper ? './gradlew build' : 'gradle build',
      confidence: hasWrapper ? 'Repository-confirmed' : 'Suggested',
      evidence: hasWrapper ? `${manifest} + gradlew wrapper` : manifest,
      note: 'Requires JDK. Gradle wrapper automatically handles the configured Gradle runtime.',
      sourceUrl: fileUrl(hasWrapper ? 'gradlew' : manifest),
      sourceLabel: hasWrapper ? 'gradlew' : manifest,
    });
  }

  // 7. Makefile
  if (detection.manifests.includes('Makefile')) {
    cards.push({
      title: 'Make Targets',
      category: 'build',
      provenance: 'inferred',
      command: 'make',
      confidence: 'Suggested',
      evidence: 'Makefile',
      note: 'Inspect Makefile targets or README before running default make.',
      sourceUrl: fileUrl('Makefile'),
      sourceLabel: 'Makefile',
    });
  }

  // 8. Docker
  if (detection.hasDocker) {
    const dockerFiles = detection.dockerFiles?.length
      ? detection.dockerFiles
      : (detection.rootFiles || [])
          .filter((f) =>
            [
              'compose.yaml',
              'compose.yml',
              'docker-compose.yml',
              'docker-compose.yaml',
              'Dockerfile',
              'Containerfile',
            ].includes(f.name)
          )
          .map((f) => f.name);

    const primaryDocker =
      dockerFiles.find((n) => /compose/i.test(n)) || dockerFiles[0] || null;
    if (primaryDocker) {
      if (/compose/i.test(primaryDocker)) {
        cards.push({
          title: 'Docker Compose',
          category: 'dev',
          provenance: 'inferred',
          command: 'docker compose up',
          confidence: 'Suggested',
          evidence: primaryDocker,
          note: 'Starts multi-container environment defined in compose specification.',
          sourceUrl: fileUrl(primaryDocker),
          sourceLabel: primaryDocker,
        });
      } else {
        const safeTag = (repo || 'app').toLowerCase().replace(/[^a-z0-9._-]/g, '-');
        cards.push({
          title: 'Docker Container Build',
          category: 'build',
          provenance: 'inferred',
          command: `docker build -t ${safeTag} .`,
          confidence: 'Suggested',
          evidence: primaryDocker,
          note: `Builds container image according to root ${primaryDocker} instructions.`,
          sourceUrl: fileUrl(primaryDocker),
          sourceLabel: primaryDocker,
        });
      }
    }
  }

  // 9. CI workflow commands not already covered by manifest cards
  if (ciWorkflow?.path && ciCommands.length > 0) {
    const existingCmds = new Set(cards.map((c) => c.command).filter(Boolean));
    for (const ciCmd of ciCommands.slice(0, 3)) {
      if (existingCmds.has(ciCmd) || ciCmd.length > 100) continue;
      if (/^(?:npm|pnpm|yarn|bun|pytest|python|go|cargo|make|ctest)\b/i.test(ciCmd)) {
        const ciCategory = /\b(?:test|pytest|vitest|jest|check|lint)\b/i.test(ciCmd)
          ? 'test'
          : /\b(?:build|compile)\b/i.test(ciCmd)
          ? 'build'
          : /\b(?:install|ci|sync)\b/i.test(ciCmd)
          ? 'install'
          : 'ci';
        cards.push({
          title: `CI Workflow Step`,
          category: ciCategory,
          command: ciCmd,
          confidence: 'Repository-confirmed',
          provenance: 'parsed',
          evidence: `${ciWorkflow.path} -> run`,
          note: 'Command configured in repository CI workflow (cross-checked against CI YAML; not executed locally).',
          sourceUrl: fileUrl(ciWorkflow.path),
          sourceLabel: ciWorkflow.path,
          crossChecks: [`CI (${ciWorkflow.path})`],
          crossCheckLinks: fileUrl(ciWorkflow.path) ? [{ label: ciWorkflow.path, url: fileUrl(ciWorkflow.path) }] : [],
        });
        existingCmds.add(ciCmd);
      }
    }
  }

  // 10. README-only commands (explicitly never promoted beyond Not verified)
  if (readmeEntries.length > 0) {
    const existingCmds = new Set(cards.map((c) => c.command).filter(Boolean));
    for (const rmEntry of readmeEntries.slice(0, 4)) {
      const rmCmd = rmEntry.command;
      if (existingCmds.has(rmCmd) || rmCmd.length > 100) continue;
      const sectionLabel = rmEntry.sectionHeading ? `${readmeFile} § ${rmEntry.sectionHeading}` : readmeFile;
      cards.push({
        title: 'README Documented Command',
        command: rmCmd,
        confidence: 'Not verified',
        provenance: 'parsed',
        evidence: `${sectionLabel} code block`,
        note: 'Mentioned in README documentation only; not confirmed by manifest scripts or CI workflow.',
        sourceUrl: readmeSectionUrl(rmEntry.sectionHeading),
        sourceLabel: sectionLabel,
        crossChecks: ['README'],
        crossCheckLinks: readmeSectionUrl(rmEntry.sectionHeading)
          ? [{ label: sectionLabel, url: readmeSectionUrl(rmEntry.sectionHeading) }]
          : [],
      });
      existingCmds.add(rmCmd);
      if (cards.filter((c) => c.title === 'README Documented Command').length >= 2) break;
    }
  }

  // 11. If no manifests recognized, render the clear unverified fallback
  if (cards.length === 0) {
    cards.push({
      title: 'No verified setup command found',
      confidence: 'Not verified',
      provenance: 'unverified',
      evidence: 'No known package manifest or build configuration recognized in root',
      note: detection.readmeFile
        ? `No standard setup manifest was detected. Consult ${detection.readmeFile} for installation and build instructions.`
        : 'No standard setup manifest or README was detected. Inspect root files directly on GitHub.',
      sourceUrl: detection.readmeFile ? fileUrl(detection.readmeFile) : baseGitHubUrl,
      sourceLabel: detection.readmeFile || 'Repository root',
    });
  }

  return cards;
}

/**
 * Summarizes copyable commands grouped by role (install, dev, build, test),
 * strictly including only commands supported by repository evidence.
 */
export function summarizeRunCommands(setupGuides = []) {
  const buckets = { install: [], dev: [], build: [], test: [] };
  const seen = new Set();

  for (const g of setupGuides || []) {
    if (!g?.command || seen.has(g.command)) continue;
    const cat = g.category;
    if (!cat || !buckets[cat]) continue;
    seen.add(g.command);
    buckets[cat].push({
      category: cat,
      title: g.title,
      command: g.command,
      confidence: g.confidence,
      provenance: g.provenance || (g.confidence === 'Repository-confirmed' ? 'parsed' : 'inferred'),
      evidence: g.evidence,
      sourceUrl: g.sourceUrl || null,
      sourceLabel: g.sourceLabel || g.evidence || 'manifest',
    });
  }

  return buckets;
}
