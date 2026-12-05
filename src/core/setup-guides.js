/**
 * Evaluates detected manifests, lockfiles, CI workflows, build/test configs, README commands,
 * and parsed package.json scripts to produce source-backed setup guidance with strict confidence tiers:
 *
 * - "Verified": Validated through execution in a suitable environment (not claimed by static analysis alone).
 * - "Repository-confirmed": Supported by actual project configuration, manifest scripts, or CI workflows.
 * - "Suggested": Inferred from repository structure / conventions; not execution-tested.
 * - "Not verified": Insufficient evidence, conflicting lockfiles, or README-only mention without config backing.
 */

import { encodePathSegments } from './formatters.js';

/**
 * @typedef {'Verified' | 'Repository-confirmed' | 'Suggested' | 'Not verified'} ConfidenceLevel
 *
 * @typedef {Object} SetupGuideCard
 * @property {string} title
 * @property {string} [command] - Safe text-only command to copy (never auto-executed)
 * @property {ConfidenceLevel} confidence
 * @property {string} evidence - Exact file or signal that provided this evidence
 * @property {string} [note] - Operational caveats (e.g., virtualenv requirement)
 * @property {string} [sourceUrl] - Link to file or section on GitHub
 * @property {boolean} [isWarning] - True for conflicting configurations or ambiguities
 * @property {string[]} [crossChecks] - Cross-checked sources (e.g., CI workflow, lockfile, README)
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
 * Extracts shell-like commands from fenced README code blocks for cross-checking only.
 * Never elevates a README command to Verified by itself.
 * @param {string | null} readmeText
 * @returns {string[]}
 */
export function extractReadmeCommands(readmeText) {
  if (!readmeText || typeof readmeText !== 'string') return [];
  const cmds = [];
  const fenceRegex = /```(?:bash|sh|zsh|shell|console|powershell|cmd)?\s*\r?\n([\s\S]*?)```/gi;
  let match;
  while ((match = fenceRegex.exec(readmeText)) !== null) {
    for (const rawLine of match[1].split(/\r?\n/)) {
      const line = rawLine.trim().replace(/^\$\s+/, '');
      if (!line || line.startsWith('#')) continue;
      if (/^(?:npm|pnpm|yarn|bun|npx|python|pip|poetry|uv|pytest|go|cargo|make|docker|mvn|\.\/mvnw|gradle|\.\/gradlew)\b/i.test(line)) {
        cmds.push(line);
      }
    }
  }
  return Array.from(new Set(cmds)).slice(0, 10);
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
  detection,
  packageJsonContent = null,
  readmeText = null,
  ciWorkflow = null,
  pyprojectContent = null,
  treeEntries = [],
  owner = '',
  repo = '',
  defaultBranch = 'main',
}) {
  const cards = [];
  const safeOwner = owner ? encodeURIComponent(owner) : '';
  const safeRepo = repo ? encodeURIComponent(repo) : '';
  const baseGitHubUrl = safeOwner && safeRepo ? `https://github.com/${safeOwner}/${safeRepo}` : '';
  const branchPath = encodePathSegments(defaultBranch || 'main') || 'main';

  const fileUrl = (filename) =>
    baseGitHubUrl ? `${baseGitHubUrl}/blob/${branchPath}/${encodePathSegments(filename)}` : undefined;

  const ciCommands = extractCiCommands(ciWorkflow?.content, ciWorkflow?.path);
  const readmeCommands = extractReadmeCommands(readmeText);
  const treePaths = new Set((treeEntries || []).map((t) => t.path));
  const rootNames = new Set((detection.rootFiles || []).map((f) => f.name));

  const hasBuildConfig =
    treePaths.has('tsconfig.json') ||
    rootNames.has('tsconfig.json') ||
    Array.from(treePaths).some((p) => /^(?:vite|webpack|rollup|tsup|next|nuxt)\.config\./i.test(p)) ||
    Array.from(rootNames).some((p) => /^(?:vite|webpack|rollup|tsup|next|nuxt)\.config\./i.test(p));

  const hasTestConfig =
    Array.from(treePaths).some((p) => /^(?:vitest|jest|playwright|cypress)\.config\./i.test(p) || /^tests?\//i.test(p)) ||
    Array.from(rootNames).some((p) => /^(?:vitest|jest|playwright|cypress)\.config\./i.test(p) || /^tests?$/i.test(p));

  const ciMatchesCommand = (cmd) =>
    ciCommands.some((ci) => ci === cmd || ci.includes(cmd));
  const readmeMatchesCommand = (cmd) =>
    readmeCommands.some((rm) => rm === cmd || rm.includes(cmd));

  // 1. Check for conflicting lockfiles first (Ambiguity warning)
  if (detection.hasConflictingLockfiles) {
    cards.push({
      title: 'Ambiguous Package Manager (Conflicting Lockfiles)',
      confidence: 'Not verified',
      evidence: detection.conflictingLockfiles.join(', '),
      note: `Multiple package manager lockfiles were found (${detection.conflictingLockfiles.join(
        ', '
      )}). Consult the README or CONTRIBUTING guide to verify which package manager the project uses before installing.`,
      sourceUrl: baseGitHubUrl ? `${baseGitHubUrl}/tree/${branchPath}` : undefined,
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
    if (ciMatchesCommand(`${pkgManagerCmd} ci`) || ciMatchesCommand(installCmd)) {
      installCrossChecks.push(`CI (${ciWorkflow.path})`);
    }
    if (readmeMatchesCommand(installCmd)) {
      installCrossChecks.push('README');
    }

    // Install dependencies
    if (detection.hasConflictingLockfiles && !pkgManagerField) {
      cards.push({
        title: 'Install Dependencies',
        command: installCmd,
        confidence: 'Suggested',
        evidence: 'package.json (Note: conflicting lockfiles detected)',
        note: `Install command suggested, but please verify whether npm, yarn, or pnpm is preferred.`,
        sourceUrl: fileUrl('package.json'),
        crossChecks: installCrossChecks,
      });
    } else {
      const lockfileName = detection.lockfiles.find((l) =>
        ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb'].includes(l)
      );
      const isConfirmedByLockOrCi = Boolean(lockfileName && ciMatchesCommand(installCmd)) || Boolean(pkgManagerField);
      cards.push({
        title: 'Install Dependencies',
        command: installCmd,
        confidence: isConfirmedByLockOrCi ? 'Repository-confirmed' : 'Suggested',
        evidence: lockfileName
          ? `${lockfileName} + package.json${pkgManagerField ? ` (packageManager: ${pkg.packageManager})` : ''}`
          : pkgManagerField
          ? `package.json -> packageManager: "${pkg.packageManager}"`
          : 'package.json',
        note: lockfileName
          ? `Derived from detected ${lockfileName}${installCrossChecks.length ? ` (cross-checked: ${installCrossChecks.join(', ')})` : ''}.`
          : 'No lockfile found in repository root; using npm convention.',
        sourceUrl: fileUrl(lockfileName || 'package.json'),
        crossChecks: installCrossChecks,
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
          if (ciMatchesCommand(runCmd) || (altNpmCmd && ciMatchesCommand(altNpmCmd))) {
            crossChecks.push(`CI (${ciWorkflow.path})`);
          }
          if (readmeMatchesCommand(runCmd) || (altNpmCmd && readmeMatchesCommand(altNpmCmd))) {
            crossChecks.push('README');
          }
          if (/build/i.test(scriptName) && hasBuildConfig) {
            crossChecks.push('Build config');
          }
          if (/test/i.test(scriptName) && hasTestConfig) {
            crossChecks.push('Test config');
          }

          cards.push({
            title: `Run Script: ${scriptName}`,
            command: runCmd,
            confidence: 'Repository-confirmed',
            evidence: `package.json -> scripts["${scriptName}"]`,
            note: `Executes defined script: "${scriptCmd}".${crossChecks.length ? ` Cross-checked in ${crossChecks.join(', ')}.` : ''} Never run scripts from untrusted repositories without inspecting them.`,
            sourceUrl: fileUrl('package.json'),
            crossChecks,
          });
        }
      } else {
        cards.push({
          title: 'package.json Scripts',
          confidence: 'Repository-confirmed',
          evidence: 'package.json -> scripts object is empty',
          note: 'No npm scripts are defined in package.json.',
          sourceUrl: fileUrl('package.json'),
        });
      }
    } else if (!pkg) {
      cards.push({
        title: 'Inspect package.json Scripts',
        confidence: 'Not verified',
        evidence: 'package.json detected in root',
        note: 'Open package.json on GitHub or load details to view available run scripts.',
        sourceUrl: fileUrl('package.json'),
      });
    }
  }

  // 3. Python manifests
  if (detection.manifests.includes('requirements.txt')) {
    const cmd = 'python -m pip install -r requirements.txt';
    const crossChecks = [];
    if (ciMatchesCommand('requirements.txt')) crossChecks.push(`CI (${ciWorkflow.path})`);
    if (readmeMatchesCommand(cmd)) crossChecks.push('README');
    cards.push({
      title: 'Python Dependencies',
      command: cmd,
      confidence: crossChecks.some((c) => c.startsWith('CI')) ? 'Repository-confirmed' : 'Suggested',
      evidence: 'requirements.txt',
      note: 'Virtual environment strongly recommended before installing (e.g. `python -m venv .venv`).',
      sourceUrl: fileUrl('requirements.txt'),
      crossChecks,
    });
  }

  if (detection.manifests.includes('pyproject.toml')) {
    const buildBackend =
      typeof pyprojectContent === 'string'
        ? pyprojectContent.match(/build-backend\s*=\s*["']([^"']+)["']/)?.[1] || null
        : null;
    const usesPoetry =
      detection.lockfiles.includes('poetry.lock') ||
      (typeof pyprojectContent === 'string' && pyprojectContent.includes('[tool.poetry]'));
    const usesUv = detection.lockfiles.includes('uv.lock');

    if (usesUv) {
      cards.push({
        title: 'Python Project (uv)',
        command: 'uv sync',
        confidence: 'Repository-confirmed',
        evidence: 'pyproject.toml + uv.lock',
        note: 'Derived from detected uv.lock and pyproject.toml.',
        sourceUrl: fileUrl('uv.lock'),
      });
    } else if (usesPoetry) {
      cards.push({
        title: 'Python Project (Poetry)',
        command: 'poetry install',
        confidence: 'Repository-confirmed',
        evidence: detection.lockfiles.includes('poetry.lock') ? 'pyproject.toml + poetry.lock' : 'pyproject.toml ([tool.poetry])',
        note: 'Derived from Poetry lockfile/configuration in pyproject.toml.',
        sourceUrl: fileUrl('pyproject.toml'),
      });
    } else {
      cards.push({
        title: 'Python Project Manifest',
        confidence: 'Not verified',
        evidence: buildBackend ? `pyproject.toml (build-backend: ${buildBackend})` : 'pyproject.toml',
        note: 'pyproject.toml detected. Build and install requirements depend on the chosen backend (Poetry, Flit, Hatch, setuptools, or uv). Follow repository README for setup.',
        sourceUrl: fileUrl('pyproject.toml'),
      });
    }
  }

  if (detection.manifests.includes('Pipfile')) {
    cards.push({
      title: 'Pipenv Environment',
      command: 'pipenv install',
      confidence: detection.lockfiles.includes('Pipfile.lock') ? 'Repository-confirmed' : 'Suggested',
      evidence: detection.lockfiles.includes('Pipfile.lock') ? 'Pipfile + Pipfile.lock' : 'Pipfile',
      note: 'Requires Pipenv. Creates and manages a dedicated virtualenv.',
      sourceUrl: fileUrl('Pipfile'),
    });
  }

  // 4. Go module
  if (detection.manifests.includes('go.mod')) {
    const cmd = 'go build ./...';
    cards.push({
      title: 'Build Go Module',
      command: cmd,
      confidence: ciMatchesCommand('go build') || ciMatchesCommand('go test') ? 'Repository-confirmed' : 'Suggested',
      evidence: detection.lockfiles.includes('go.sum') ? 'go.mod + go.sum' : 'go.mod',
      note: 'Requires Go toolchain. Run `go test ./...` for tests. Refer to README for specific binary targets.',
      sourceUrl: fileUrl('go.mod'),
    });
  }

  // 5. Rust Cargo
  if (detection.manifests.includes('Cargo.toml')) {
    cards.push({
      title: 'Build Cargo Package',
      command: 'cargo build',
      confidence: ciMatchesCommand('cargo build') || ciMatchesCommand('cargo test') ? 'Repository-confirmed' : 'Suggested',
      evidence: detection.lockfiles.includes('Cargo.lock') ? 'Cargo.toml + Cargo.lock' : 'Cargo.toml',
      note: 'Requires Rust toolchain (rustc / cargo). Run `cargo test` for test suite.',
      sourceUrl: fileUrl('Cargo.toml'),
    });
  }

  // 6. JVM / Java / Kotlin
  if (detection.manifests.includes('pom.xml')) {
    const hasWrapper = detection.rootFiles.some((f) => f.name === 'mvnw');
    cards.push({
      title: 'Maven Build',
      command: hasWrapper ? './mvnw clean install' : 'mvn clean install',
      confidence: hasWrapper ? 'Repository-confirmed' : 'Suggested',
      evidence: hasWrapper ? 'pom.xml + mvnw wrapper' : 'pom.xml',
      note: 'Requires Java Development Kit (JDK).',
      sourceUrl: fileUrl(hasWrapper ? 'mvnw' : 'pom.xml'),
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
      command: hasWrapper ? './gradlew build' : 'gradle build',
      confidence: hasWrapper ? 'Repository-confirmed' : 'Suggested',
      evidence: hasWrapper ? `${manifest} + gradlew wrapper` : manifest,
      note: 'Requires JDK. Gradle wrapper automatically handles the configured Gradle runtime.',
      sourceUrl: fileUrl(hasWrapper ? 'gradlew' : manifest),
    });
  }

  // 7. Makefile
  if (detection.manifests.includes('Makefile')) {
    cards.push({
      title: 'Make Targets',
      command: 'make',
      confidence: 'Suggested',
      evidence: 'Makefile',
      note: 'Inspect Makefile targets or README before running default make.',
      sourceUrl: fileUrl('Makefile'),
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
          command: 'docker compose up',
          confidence: 'Suggested',
          evidence: primaryDocker,
          note: 'Starts multi-container environment defined in compose specification.',
          sourceUrl: fileUrl(primaryDocker),
        });
      } else {
        const safeTag = (repo || 'app').toLowerCase().replace(/[^a-z0-9._-]/g, '-');
        cards.push({
          title: 'Docker Container Build',
          command: `docker build -t ${safeTag} .`,
          confidence: 'Suggested',
          evidence: primaryDocker,
          note: `Builds container image according to root ${primaryDocker} instructions.`,
          sourceUrl: fileUrl(primaryDocker),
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
        cards.push({
          title: `CI Workflow Step`,
          command: ciCmd,
          confidence: 'Repository-confirmed',
          evidence: `${ciWorkflow.path} -> run`,
          note: 'Command configured in repository CI workflow (cross-checked against CI YAML; not executed locally).',
          sourceUrl: fileUrl(ciWorkflow.path),
          crossChecks: [`CI (${ciWorkflow.path})`],
        });
        existingCmds.add(ciCmd);
      }
    }
  }

  // 10. README-only commands (explicitly never promoted beyond Not verified)
  if (readmeCommands.length > 0) {
    const existingCmds = new Set(cards.map((c) => c.command).filter(Boolean));
    for (const rmCmd of readmeCommands.slice(0, 2)) {
      if (existingCmds.has(rmCmd) || rmCmd.length > 100) continue;
      cards.push({
        title: 'README Documented Command',
        command: rmCmd,
        confidence: 'Not verified',
        evidence: `${detection.readmeFile || 'README.md'} code block`,
        note: 'Mentioned in README documentation only; not confirmed by manifest scripts or CI workflow.',
        sourceUrl: fileUrl(detection.readmeFile || 'README.md'),
        crossChecks: ['README'],
      });
    }
  }

  // 11. If no manifests recognized, render the clear unverified fallback
  if (cards.length === 0) {
    cards.push({
      title: 'No verified setup command found',
      confidence: 'Not verified',
      evidence: 'No known package manifest or build configuration recognized in root',
      note: detection.readmeFile
        ? `No standard setup manifest was detected. Consult ${detection.readmeFile} for installation and build instructions.`
        : 'No standard setup manifest or README was detected. Inspect root files directly on GitHub.',
      sourceUrl: detection.readmeFile ? fileUrl(detection.readmeFile) : baseGitHubUrl,
    });
  }

  return cards;
}
