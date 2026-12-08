/**
 * Transparent Beginner Friendliness Scorer (0-10)
 * Evaluates strictly factual/static repository signals without AI heuristics
 * and distinguishes unavailable/deferred data from failed checks.
 */

import {
  buildGithubFileUrl,
  sanitizeExternalUrl,
  toGithubHeadingAnchor,
} from './formatters.js';
import { extractReadmeCommandsWithSections } from './setup-guides.js';

const HUB_ALLOWED_LANGUAGES = new Map(
  [
    'JavaScript',
    'TypeScript',
    'Python',
    'Go',
    'Rust',
    'Java',
    'C++',
    'C#',
    'Ruby',
    'PHP',
    'Swift',
    'Kotlin',
    'Shell',
  ].map((lang) => [lang.toLowerCase(), lang])
);

const SETUP_HEADING_RE =
  /\b(install|installation|setup|getting\s+started|quick\s*start|usage|development|developing|local|build|building|testing|tests|prerequisites|requirements|running|run)\b/i;

const DOC_DIR_NAMES = new Set([
  'docs',
  'doc',
  'documentation',
  'guide',
  'guides',
  'examples',
  'example',
  'wiki',
]);

const EXTRA_DOC_BASENAMES = new Set([
  'changelog.md',
  'changelog',
  'architecture.md',
  'security.md',
  'code_of_conduct.md',
  'api.md',
  'developing.md',
  'development.md',
  'pull_request_template.md',
]);

const CONCRETE_ROOT_CI_FILES = new Set([
  '.gitlab-ci.yml',
  '.travis.yml',
  'Jenkinsfile',
  'azure-pipelines.yml',
  'bitbucket-pipelines.yml',
  '.circleci',
]);

function buildGithubTreeUrl(owner, repo, branch = 'main', subPath = '') {
  const safeOwner = encodeURIComponent(owner);
  const safeRepo = encodeURIComponent(repo);
  const cleanSub = String(subPath || '')
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
  const cleanBranch = String(branch || 'main')
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
  return cleanSub
    ? `https://github.com/${safeOwner}/${safeRepo}/tree/${cleanBranch}/${cleanSub}`
    : `https://github.com/${safeOwner}/${safeRepo}/tree/${cleanBranch}`;
}

function parseMarkdownHeadings(readmeText = '') {
  if (!readmeText || typeof readmeText !== 'string') return [];
  const headings = [];
  let inFence = false;
  for (const rawLine of readmeText.split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(rawLine)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = rawLine.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*$/);
    if (match) {
      headings.push({ level: match[1].length, text: match[2].trim() });
    }
  }
  return headings;
}

function normalizeHubLanguage(language) {
  if (!language || typeof language !== 'string') return '';
  return HUB_ALLOWED_LANGUAGES.get(language.trim().toLowerCase()) || '';
}

/**
 * Build Hub discovery links without triggering any network requests.
 * Matches Hub's canonical URL query serialization (`src/hub/hub-url.js`).
 */
export function buildHubDiscoveryLinks({ owner, repo, language = null, issuesDisabled = false } = {}) {
  const hubLanguage = normalizeHubLanguage(language);
  const fullName = owner && repo ? `${owner}/${repo}` : '';

  const links = [];
  if (!issuesDisabled && fullName) {
    const params = new URLSearchParams({ repo: fullName });
    links.push({
      id: 'hub-repo-issues',
      label: `REPO_ISSUES_IN_HUB`,
      description: `Open unassigned "good first issue" tickets for ${fullName} in Hub Issues.`,
      href: `/hub/issues?${params.toString()}`,
    });
  }

  const repoParams = new URLSearchParams({ beginnerFriendly: 'true' });
  if (hubLanguage) {
    repoParams.set('language', hubLanguage);
  }
  links.push({
    id: 'hub-similar-repos',
    label: hubLanguage ? `BEGINNER_${hubLanguage.toUpperCase()}_REPOS` : 'BEGINNER_FRIENDLY_REPOS',
    description: hubLanguage
      ? `Browse active ${hubLanguage} repositories flagged for beginner-friendly issues in Hub.`
      : 'Browse active beginner-friendly repositories in Hub.',
    href: `/hub/repos?${repoParams.toString()}`,
  });

  if (hubLanguage) {
    const issueParams = new URLSearchParams({ language: hubLanguage });
    links.push({
      id: 'hub-similar-issues',
      label: `${hubLanguage.toUpperCase()}_GOOD_FIRST_ISSUES`,
      description: `Browse open ${hubLanguage} "good first issue" tickets across public OSS in Hub.`,
      href: `/hub/issues?${issueParams.toString()}`,
    });
  } else {
    links.push({
      id: 'hub-discover',
      label: 'HUB_DISCOVER_PRESETS',
      description: 'Explore curated repository & issue discovery presets in Open Source Hub.',
      href: '/hub',
    });
  }

  return links;
}

function evaluateContributing({
  owner,
  repo,
  defaultBranch,
  repoUrl,
  detection,
  contents,
  contentsError,
  treeEntries,
  treeTruncated,
  treeError,
  isEmptyRepo,
}) {
  const treeContrib = (treeEntries || []).find(
    (t) =>
      t?.type === 'blob' &&
      /^(?:\.github\/|docs\/)?contributing(?:\.[a-z0-9]+)?$/i.test(t.path || '')
  )?.path;
  const contribPath = detection?.contributingFile || treeContrib || null;

  if (contribPath) {
    return {
      id: 'contributing',
      label: 'CONTRIBUTING Guide',
      points: 2,
      maxPoints: 2,
      status: 'passed',
      evaluated: true,
      provenance: 'parsed',
      reason: `Contribution guidelines detected in ${contribPath} (+2 pts).`,
      evidenceLinks: [
        { label: contribPath, url: buildGithubFileUrl(owner, repo, defaultBranch, contribPath) },
      ],
    };
  }

  if (isEmptyRepo) {
    return {
      id: 'contributing',
      label: 'CONTRIBUTING Guide',
      points: 0,
      maxPoints: 2,
      status: 'failed',
      evaluated: true,
      provenance: 'parsed',
      reason: 'Repository is empty; no CONTRIBUTING guide exists (-2 pts).',
      evidenceLinks: [{ label: 'Repository root', url: repoUrl }],
    };
  }

  const rootFailed = Boolean(contentsError) && (contents || []).length === 0;
  const noTreeOrContents = rootFailed && (treeEntries || []).length === 0;
  const hasDotGithub = (contents || []).some((c) => c.name === '.github' && c.type === 'dir');
  const treeIncomplete = Boolean(treeTruncated || treeError || (treeEntries || []).length === 0);

  if (noTreeOrContents) {
    return {
      id: 'contributing',
      label: 'CONTRIBUTING Guide',
      points: 0,
      maxPoints: 2,
      status: 'unavailable',
      evaluated: false,
      provenance: 'unavailable',
      reason: `Root directory could not be loaded (${contentsError?.message || 'API error'}); check unavailable (not counted as failed).`,
      evidenceLinks: [{ label: 'Repository root', url: repoUrl }],
    };
  }

  if (hasDotGithub && treeIncomplete) {
    return {
      id: 'contributing',
      label: 'CONTRIBUTING Guide',
      points: 0,
      maxPoints: 2,
      status: 'unavailable',
      evaluated: false,
      provenance: 'inferred',
      reason:
        'No CONTRIBUTING file in root, and .github/ could not be scanned because the repository tree is incomplete/truncated (not counted as failed).',
      evidenceLinks: [{ label: '.github/', url: buildGithubTreeUrl(owner, repo, defaultBranch, '.github') }],
    };
  }

  return {
    id: 'contributing',
    label: 'CONTRIBUTING Guide',
    points: 0,
    maxPoints: 2,
    status: 'failed',
    evaluated: true,
    provenance: 'parsed',
    reason: 'No CONTRIBUTING guide was detected in the repository root, .github/, or docs/ (-2 pts).',
    evidenceLinks: [{ label: 'Repository root', url: repoUrl }],
  };
}

function evaluateGoodFirstIssues({
  owner,
  repo,
  metadata,
  repoUrl,
  isStaleCache,
  isCacheHit,
  isDemo,
  issueScan,
}) {
  const safeOwner = encodeURIComponent(owner);
  const safeRepo = encodeURIComponent(repo);
  const goodFirstUrl = `https://github.com/${safeOwner}/${safeRepo}/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22`;

  if (metadata?.has_issues === false) {
    return {
      id: 'good-first-issue',
      label: 'Open "good first issue" Tickets',
      points: 0,
      maxPoints: 2,
      status: 'failed',
      evaluated: true,
      provenance: 'api-fact',
      reason: 'GitHub Issues are disabled on this repository; beginner issues cannot be filed (-2 pts).',
      evidenceLinks: [{ label: 'Repository Issues', url: `${repoUrl}/issues` }],
    };
  }

  if (isStaleCache && (!issueScan || issueScan.isStale || issueScan.status === 'unscanned')) {
    return {
      id: 'good-first-issue',
      label: 'Open "good first issue" Tickets',
      points: 0,
      maxPoints: 2,
      status: 'unavailable',
      evaluated: false,
      provenance: 'unavailable',
      reason:
        'Viewing stale cached data; live open "good first issue" tickets are unconfirmed and never inferred from stale cache or issue titles.',
      evidenceLinks: [{ label: 'Check live good first issues on GitHub', url: goodFirstUrl }],
    };
  }

  if (issueScan?.status === 'loaded' && !issueScan.isStale) {
    const count = Array.isArray(issueScan.items)
      ? issueScan.items.length
      : Number.isFinite(issueScan.count)
      ? issueScan.count
      : 0;
    const provenance = isDemo ? 'demo-fixture' : issueScan.isCached ? 'cached-api-fact' : 'api-fact';

    if (count >= 2) {
      return {
        id: 'good-first-issue',
        label: 'Open "good first issue" Tickets',
        points: 2,
        maxPoints: 2,
        status: 'passed',
        evaluated: true,
        provenance,
        reason: `Found ${count >= 4 ? '4+' : count} open issue(s) explicitly labeled "good first issue" (+2 pts). Counts only GitHub labels, never title guesses.`,
        evidenceLinks: [{ label: 'good first issue filter', url: goodFirstUrl }],
      };
    }
    if (count === 1) {
      return {
        id: 'good-first-issue',
        label: 'Open "good first issue" Tickets',
        points: 1,
        maxPoints: 2,
        status: 'partial',
        evaluated: true,
        provenance,
        reason:
          'Found 1 open issue explicitly labeled "good first issue" (+1/2 pts; limited selection; never inferred from titles).',
        evidenceLinks: [{ label: 'good first issue filter', url: goodFirstUrl }],
      };
    }
    return {
      id: 'good-first-issue',
      label: 'Open "good first issue" Tickets',
      points: 0,
      maxPoints: 2,
      status: 'failed',
      evaluated: true,
      provenance,
      reason:
        '0 open issues labeled "good first issue" (-2 pts). Unlabeled issues are never classified as beginner-friendly by title.',
      evidenceLinks: [{ label: 'All open issues on GitHub', url: `${repoUrl}/issues` }],
    };
  }

  if (issueScan?.status === 'error') {
    return {
      id: 'good-first-issue',
      label: 'Open "good first issue" Tickets',
      points: 0,
      maxPoints: 2,
      status: 'unavailable',
      evaluated: false,
      provenance: 'unavailable',
      reason: `Could not retrieve live "good first issue" tickets (${issueScan.error?.message || 'GitHub API unavailable'}); not penalized as failed.`,
      evidenceLinks: [{ label: 'Check good first issues on GitHub', url: goodFirstUrl }],
    };
  }

  // Known mathematically 0 open issues/PRs from fresh live metadata
  if (!isStaleCache && !isCacheHit && metadata?.open_issues_count === 0) {
    return {
      id: 'good-first-issue',
      label: 'Open "good first issue" Tickets',
      points: 0,
      maxPoints: 2,
      status: 'failed',
      evaluated: true,
      provenance: 'api-fact',
      reason:
        'GitHub reports 0 open issues/PRs on this repository, so 0 open "good first issue" tickets exist (-2 pts).',
      evidenceLinks: [{ label: 'Repository Issues', url: `${repoUrl}/issues` }],
    };
  }

  return {
    id: 'good-first-issue',
    label: 'Open "good first issue" Tickets',
    points: 0,
    maxPoints: 2,
    status: 'unavailable',
    evaluated: false,
    provenance: 'deferred',
    reason:
      issueScan?.status === 'loading'
        ? 'Scanning GitHub for open issues explicitly labeled "good first issue"...'
        : 'Live "good first issue" scan deferred to preserve API quota. Scan issues or open the Contribute tab to check (not penalized as failed).',
    evidenceLinks: [{ label: 'good first issue filter on GitHub', url: goodFirstUrl }],
  };
}

function evaluateCiWorkflow({
  owner,
  repo,
  defaultBranch,
  repoUrl,
  detection,
  contents,
  contentsError,
  treeEntries,
  treeTruncated,
  treeError,
  ciWorkflow,
  isEmptyRepo,
}) {
  const workflowFiles =
    Array.isArray(detection?.ciWorkflowFiles) && detection.ciWorkflowFiles.length > 0
      ? detection.ciWorkflowFiles
      : (treeEntries || [])
          .filter((t) => t?.type === 'blob' && /^\.github\/workflows\/.+\.ya?ml$/i.test(t.path || ''))
          .map((t) => t.path);

  const rootCiFile = (contents || []).find((c) => CONCRETE_ROOT_CI_FILES.has(c.name))?.name || null;
  const preferredWorkflow = ciWorkflow?.path || workflowFiles[0] || null;

  if (preferredWorkflow) {
    return {
      id: 'ci',
      label: 'CI Automation Workflow',
      points: 2,
      maxPoints: 2,
      status: 'passed',
      evaluated: true,
      provenance: 'parsed',
      reason: `Automated CI workflow detected at ${preferredWorkflow} (+2 pts).`,
      evidenceLinks: [
        { label: preferredWorkflow, url: buildGithubFileUrl(owner, repo, defaultBranch, preferredWorkflow) },
      ],
    };
  }

  if (rootCiFile) {
    const isDir = (contents || []).some((c) => c.name === rootCiFile && c.type === 'dir');
    return {
      id: 'ci',
      label: 'CI Automation Workflow',
      points: 2,
      maxPoints: 2,
      status: 'passed',
      evaluated: true,
      provenance: 'parsed',
      reason: `CI configuration detected at ${rootCiFile} (+2 pts).`,
      evidenceLinks: [
        {
          label: rootCiFile,
          url: isDir
            ? buildGithubTreeUrl(owner, repo, defaultBranch, rootCiFile)
            : buildGithubFileUrl(owner, repo, defaultBranch, rootCiFile),
        },
      ],
    };
  }

  if (isEmptyRepo) {
    return {
      id: 'ci',
      label: 'CI Automation Workflow',
      points: 0,
      maxPoints: 2,
      status: 'failed',
      evaluated: true,
      provenance: 'parsed',
      reason: 'Repository is empty; no CI workflows present (-2 pts).',
      evidenceLinks: [{ label: 'Repository root', url: repoUrl }],
    };
  }

  const hasDotGithub = (contents || []).some((c) => c.name === '.github' && c.type === 'dir');
  const treeComplete = (treeEntries || []).length > 0 && !treeTruncated && !treeError;

  if (hasDotGithub && treeComplete) {
    return {
      id: 'ci',
      label: 'CI Automation Workflow',
      points: 0,
      maxPoints: 2,
      status: 'failed',
      evaluated: true,
      provenance: 'parsed',
      reason: '.github/ directory exists, but full repository tree contains no .github/workflows/*.yml CI files (-2 pts).',
      evidenceLinks: [{ label: '.github/', url: buildGithubTreeUrl(owner, repo, defaultBranch, '.github') }],
    };
  }

  if (hasDotGithub) {
    return {
      id: 'ci',
      label: 'CI Automation Workflow',
      points: 0,
      maxPoints: 2,
      status: 'unavailable',
      evaluated: false,
      provenance: 'inferred',
      reason:
        '.github/ directory exists in root, but .github/workflows/ could not be inspected because the repository tree is truncated or unavailable (not counted as failed).',
      evidenceLinks: [{ label: '.github/', url: buildGithubTreeUrl(owner, repo, defaultBranch, '.github') }],
    };
  }

  if (contentsError && (treeEntries || []).length === 0) {
    return {
      id: 'ci',
      label: 'CI Automation Workflow',
      points: 0,
      maxPoints: 2,
      status: 'unavailable',
      evaluated: false,
      provenance: 'unavailable',
      reason: 'Repository root/tree could not be loaded to check for CI workflows (not counted as failed).',
      evidenceLinks: [{ label: 'Repository root', url: repoUrl }],
    };
  }

  return {
    id: 'ci',
    label: 'CI Automation Workflow',
    points: 0,
    maxPoints: 2,
    status: 'failed',
    evaluated: true,
    provenance: 'parsed',
    reason: 'No CI configuration (.github/workflows, .gitlab-ci.yml, Jenkinsfile, etc.) detected (-2 pts).',
    evidenceLinks: [{ label: 'Repository root', url: repoUrl }],
  };
}

function evaluateReadmeSetup({
  owner,
  repo,
  defaultBranch,
  repoUrl,
  detection,
  readmeText,
  readmeError,
}) {
  const readmeFile = detection?.readmeFile || 'README.md';
  if (readmeError && readmeError.status !== 404) {
    return {
      id: 'readme-setup',
      label: 'README Setup Instructions',
      points: 0,
      maxPoints: 2,
      status: 'unavailable',
      evaluated: false,
      provenance: 'unavailable',
      reason: `README could not be fetched (${readmeError.message || 'API error'}); setup instructions unverified (not counted as failed).`,
      evidenceLinks: [{ label: 'Repository on GitHub', url: repoUrl }],
    };
  }

  if (!readmeText || typeof readmeText !== 'string' || !readmeText.trim() || (readmeError && readmeError.status === 404)) {
    return {
      id: 'readme-setup',
      label: 'README Setup Instructions',
      points: 0,
      maxPoints: 2,
      status: 'failed',
      evaluated: true,
      provenance: 'parsed',
      reason: 'README file is missing or empty; setup instructions are unavailable (-2 pts).',
      evidenceLinks: [{ label: 'Repository root', url: repoUrl }],
    };
  }

  const headings = parseMarkdownHeadings(readmeText);
  const setupHeading = headings.find((h) => SETUP_HEADING_RE.test(h.text));
  const commands = extractReadmeCommandsWithSections(readmeText);
  const firstCmdHeading = commands.find((c) => c.sectionHeading)?.sectionHeading || null;
  const linkHeading = setupHeading?.text || firstCmdHeading || '';
  const readmeUrl = buildGithubFileUrl(
    owner,
    repo,
    defaultBranch,
    readmeFile,
    linkHeading ? toGithubHeadingAnchor(linkHeading) : ''
  );

  if (setupHeading && commands.length > 0) {
    return {
      id: 'readme-setup',
      label: 'README Setup Instructions',
      points: 2,
      maxPoints: 2,
      status: 'passed',
      evaluated: true,
      provenance: 'parsed',
      reason: `${readmeFile} contains "${setupHeading.text}" instructions and ${commands.length} runnable command snippet(s) (+2 pts).`,
      evidenceLinks: [
        { label: `${readmeFile} § ${setupHeading.text}`, url: readmeUrl },
      ],
    };
  }

  if (setupHeading || commands.length > 0) {
    const detail = setupHeading
      ? `a "${setupHeading.text}" section without fenced command blocks`
      : `${commands.length} command block(s) without a dedicated setup heading`;
    return {
      id: 'readme-setup',
      label: 'README Setup Instructions',
      points: 1,
      maxPoints: 2,
      status: 'partial',
      evaluated: true,
      provenance: 'inferred',
      reason: `${readmeFile} contains partial setup hints (${detail}) (+1/2 pts; -1 pt for incomplete runnable setup guide).`,
      evidenceLinks: [
        { label: linkHeading ? `${readmeFile} § ${linkHeading}` : readmeFile, url: readmeUrl },
      ],
    };
  }

  return {
    id: 'readme-setup',
    label: 'README Setup Instructions',
    points: 0,
    maxPoints: 2,
    status: 'failed',
    evaluated: true,
    provenance: 'parsed',
    reason: `${readmeFile} exists, but no installation, setup, build, or test instructions were found (-2 pts).`,
    evidenceLinks: [{ label: readmeFile, url: readmeUrl }],
  };
}

function evaluateDocumentation({
  owner,
  repo,
  defaultBranch,
  repoUrl,
  metadata,
  detection,
  contents,
  contentsError,
  treeEntries,
  treeTruncated,
  treeError,
  readmeText,
  readmeError,
  isEmptyRepo,
}) {
  const readmeFile = detection?.readmeFile || 'README.md';
  const hasReadme = Boolean(readmeText && typeof readmeText === 'string' && readmeText.trim());
  const readmeHeadingCount = hasReadme ? parseMarkdownHeadings(readmeText).length : 0;

  const docDirs = new Set();
  const extraDocFiles = new Set();

  for (const c of contents || []) {
    if (!c?.name) continue;
    const lower = c.name.toLowerCase();
    if (c.type === 'dir' && DOC_DIR_NAMES.has(lower)) {
      docDirs.add(c.path || c.name);
    } else if (c.type !== 'dir' && EXTRA_DOC_BASENAMES.has(lower)) {
      extraDocFiles.add(c.path || c.name);
    }
  }

  for (const t of treeEntries || []) {
    if (!t?.path) continue;
    const lower = t.path.toLowerCase();
    const parts = lower.split('/');
    const base = parts[parts.length - 1];
    if (t.type === 'tree' && parts.length === 1 && DOC_DIR_NAMES.has(base)) {
      docDirs.add(t.path);
    }
    if (t.type === 'blob') {
      if (parts.length > 1 && DOC_DIR_NAMES.has(parts[0]) && /\.(?:md|mdx|rst|txt)$/i.test(base)) {
        docDirs.add(parts[0]);
      }
      if (EXTRA_DOC_BASENAMES.has(base) || /^\.github\/(?:issue_template|pull_request_template)/i.test(lower)) {
        extraDocFiles.add(t.path);
      }
    }
  }

  const homepageUrl = sanitizeExternalUrl(metadata?.homepage, '');
  const evidenceLinks = [];
  const dirList = Array.from(docDirs);
  const extraList = Array.from(extraDocFiles);

  if (dirList[0]) {
    evidenceLinks.push({ label: `${dirList[0]}/`, url: buildGithubTreeUrl(owner, repo, defaultBranch, dirList[0]) });
  }
  for (const f of extraList.slice(0, 2)) {
    evidenceLinks.push({ label: f, url: buildGithubFileUrl(owner, repo, defaultBranch, f) });
  }
  if (homepageUrl) {
    evidenceLinks.push({ label: 'Docs / Homepage URL', url: homepageUrl });
  } else if (hasReadme && readmeHeadingCount >= 3) {
    evidenceLinks.push({ label: readmeFile, url: buildGithubFileUrl(owner, repo, defaultBranch, readmeFile) });
  }

  const allSourcesUnavailable =
    !isEmptyRepo &&
    Boolean(contentsError) &&
    (contents || []).length === 0 &&
    (treeEntries || []).length === 0 &&
    !hasReadme &&
    Boolean(readmeError && readmeError.status !== 404);

  if (allSourcesUnavailable) {
    return {
      id: 'docs',
      label: 'Documentation Availability',
      points: 0,
      maxPoints: 2,
      status: 'unavailable',
      evaluated: false,
      provenance: 'unavailable',
      reason: 'Repository files and README could not be loaded to inspect documentation (not counted as failed).',
      evidenceLinks: [{ label: 'Repository root', url: repoUrl }],
    };
  }

  const treeIncompleteNote =
    treeTruncated || treeError
      ? ' Note: repository tree is incomplete/truncated, so nested documentation folders could not be fully scanned.'
      : '';

  if (dirList.length > 0 || extraList.length >= 2 || (extraList.length >= 1 && (homepageUrl || readmeHeadingCount >= 3)) || (homepageUrl && readmeHeadingCount >= 3)) {
    const signals = [];
    if (dirList.length > 0) signals.push(`${dirList.map((d) => `${d}/`).join(', ')} directory`);
    if (extraList.length > 0) signals.push(extraList.slice(0, 2).join(', '));
    if (homepageUrl) signals.push('project homepage');
    if (readmeHeadingCount >= 3) signals.push(`structured ${readmeFile} (${readmeHeadingCount} sections)`);
    return {
      id: 'docs',
      label: 'Documentation Availability',
      points: 2,
      maxPoints: 2,
      status: 'passed',
      evaluated: true,
      provenance: 'parsed',
      reason: `Multiple documentation sources verified: ${signals.join('; ')} (+2 pts).${treeIncompleteNote}`,
      evidenceLinks: evidenceLinks.length > 0 ? evidenceLinks : [{ label: 'Repository root', url: repoUrl }],
    };
  }

  if (hasReadme && (readmeHeadingCount >= 2 || extraList.length > 0 || homepageUrl)) {
    return {
      id: 'docs',
      label: 'Documentation Availability',
      points: 1,
      maxPoints: 2,
      status: 'partial',
      evaluated: true,
      provenance: 'inferred',
      reason: `Minimal documentation found (${readmeFile} with ${readmeHeadingCount} section(s)${homepageUrl ? ' + homepage link' : ''}), but no dedicated docs/ or architecture docs (+1/2 pts, inferred).${treeIncompleteNote}`,
      evidenceLinks: evidenceLinks.length > 0 ? evidenceLinks : [{ label: readmeFile, url: buildGithubFileUrl(owner, repo, defaultBranch, readmeFile) }],
    };
  }

  if (treeTruncated || treeError) {
    return {
      id: 'docs',
      label: 'Documentation Availability',
      points: 0,
      maxPoints: 2,
      status: 'unavailable',
      evaluated: false,
      provenance: 'inferred',
      reason: `No root docs/ directory or structured README detected, and the repository tree is incomplete (${treeTruncated ? 'truncated by GitHub' : 'tree API failed'}), so nested documentation cannot be ruled out.`,
      evidenceLinks: [{ label: 'Repository root', url: repoUrl }],
    };
  }

  return {
    id: 'docs',
    label: 'Documentation Availability',
    points: 0,
    maxPoints: 2,
    status: 'failed',
    evaluated: true,
    provenance: 'parsed',
    reason: 'No docs/ directory, supplemental Markdown docs, homepage link, or structured README sections detected (-2 pts).',
    evidenceLinks: [{ label: 'Repository root', url: repoUrl }],
  };
}

/**
 * Computes transparent 0-10 Beginner Friendliness Score with per-criterion evidence & Hub links.
 */
export function computeBeginnerFriendlinessScore({
  owner = '',
  repo = '',
  defaultBranch = 'main',
  metadata = {},
  detection = {},
  contents = [],
  contentsError = null,
  treeEntries = [],
  treeTruncated = false,
  treeError = null,
  readmeText = null,
  readmeError = null,
  ciWorkflow = null,
  isEmptyRepo = false,
  isStaleCache = false,
  isCacheHit = false,
  isDemo = false,
  issueScan = null,
} = {}) {
  const safeOwner = encodeURIComponent(owner || '');
  const safeRepo = encodeURIComponent(repo || '');
  const repoUrl = `https://github.com/${safeOwner}/${safeRepo}`;
  const ctx = {
    owner,
    repo,
    defaultBranch,
    repoUrl,
    metadata,
    detection,
    contents,
    contentsError,
    treeEntries,
    treeTruncated,
    treeError,
    readmeText,
    readmeError,
    ciWorkflow,
    isEmptyRepo,
    isStaleCache,
    isCacheHit,
    isDemo,
    issueScan,
  };

  const criteria = [
    evaluateContributing(ctx),
    evaluateGoodFirstIssues(ctx),
    evaluateCiWorkflow(ctx),
    evaluateReadmeSetup(ctx),
    evaluateDocumentation(ctx),
  ];

  const maxScore = criteria.reduce((sum, c) => sum + c.maxPoints, 0);
  const evaluatedCriteria = criteria.filter((c) => c.evaluated);
  const unavailableCriteria = criteria.filter((c) => !c.evaluated);
  const evaluatedMax = evaluatedCriteria.reduce((sum, c) => sum + c.maxPoints, 0);
  const unavailableMax = unavailableCriteria.reduce((sum, c) => sum + c.maxPoints, 0);
  const earnedPoints = criteria.reduce((sum, c) => sum + c.points, 0);
  const deductedPoints = Math.max(0, evaluatedMax - earnedPoints);
  const score = evaluatedMax > 0 ? earnedPoints : null;

  let tier = 'UNAVAILABLE';
  let tierTone = 'warning';
  if (score !== null) {
    const ratio = evaluatedMax > 0 ? earnedPoints / evaluatedMax : 0;
    if (score >= 8 || (evaluatedMax >= 6 && ratio >= 0.85)) {
      tier = 'BEGINNER_READY';
      tierTone = 'nominal';
    } else if (score >= 5 || (evaluatedMax >= 4 && ratio >= 0.5)) {
      tier = 'MODERATE_ONBOARDING';
      tierTone = 'info';
    } else if (score >= 3) {
      tier = 'LIMITED_GUIDANCE';
      tierTone = 'warning';
    } else {
      tier = 'HIGH_BARRIER';
      tierTone = 'critical';
    }
  }

  const hasInferredCriteria = criteria.some((c) => c.provenance === 'inferred');
  const caveats = [];
  if (unavailableCriteria.length > 0) {
    caveats.push(
      `${unavailableMax} of ${maxScore} points could not be evaluated (${unavailableCriteria.map((c) => c.label).join(', ')}) and are shown as UNAVAILABLE rather than deducted as failed checks.`
    );
  }
  if (treeTruncated || treeError) {
    caveats.push('Repository file tree is incomplete; nested files inside directories such as .github/ or docs/ may not appear.');
  }
  if (isStaleCache) {
    caveats.push('Analysis is using cached data; live open issue counts are not confirmed.');
  }

  return {
    score,
    maxScore,
    earnedPoints,
    evaluatedMax,
    unavailableMax,
    deductedPoints,
    evaluatedCount: evaluatedCriteria.length,
    unavailableCount: unavailableCriteria.length,
    tier,
    tierTone,
    hasInferredCriteria,
    methodologyNote:
      'Deterministic 5x2-point checklist (10 pts max). Only checked signals affect deductions; deferred or unavailable checks are separated cleanly, and issues are never inferred from titles.',
    caveats,
    criteria,
    hubLinks: buildHubDiscoveryLinks({
      owner,
      repo,
      language: metadata?.language,
      issuesDisabled: metadata?.has_issues === false,
    }),
  };
}
