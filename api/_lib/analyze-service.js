/**
 * Server-side repository analysis orchestrator with commit-aware caching.
 * Reuses pure `src/core/*` analyzers without modifying Program Explorer or Mind Map.
 *
 * Flow:
 * 1. Validate inputs and check dedicated server credential (`GITHUB_ANALYSIS_TOKEN`).
 * 2. Fetch live repository metadata -> reject private repos immediately (never cache).
 * 3. Resolve live commit SHA for `metadata.default_branch` (handles branch changes).
 * 4. If valid commit SHA and !forceRefresh, return commit-keyed cached analysis with fresh metadata/pulse.
 * 5. Otherwise coalesce by `fullName@commitSha:mode`, fetch artifacts pinned to commit SHA,
 *    run pure analyzers, normalize JSON, and store in bounded commit-aware cache.
 */

import { detectProject } from '../../src/core/detect-project.js';
import { generateSetupGuides } from '../../src/core/setup-guides.js';
import { explainRepository } from '../../src/core/repo-explainer.js';
import { computeBeginnerFriendlinessScore } from '../../src/core/beginner-score.js';
import {
  ENV_FILE_CANDIDATES,
  parseEnvFile,
  extractReferencedEnvKeys,
  inferEnvType,
} from '../../src/core/env-decoder.js';
import { scanDependencies } from '../../src/core/dependency-scanner.js';
import { encodePathSegments } from '../../src/core/formatters.js';
import {
  analysisCache,
  buildAnalysisCacheKey,
  normalizeCommitSha,
  DEFAULT_ANALYSIS_CACHE_TTL_MS,
} from './analyze-cache.js';
import { defaultAnalysisGitHubClient } from './analyze-github.js';

const TRANSIENT_ERROR_KINDS = new Set(['rate-limit', 'server', 'network', 'unknown']);
const DEFAULT_TOTAL_DEADLINE_MS = 9000;
const BASE_API_URL = 'https://api.github.com';

function toSectionError(err) {
  if (!err || err.ok) return null;
  let kind = 'unknown';
  if (err.code === 'NOT_FOUND') kind = 'not-found';
  else if (err.code === 'EMPTY_REPO') kind = 'empty-repo';
  else if (err.code === 'RATE_LIMITED' || err.code === 'SECONDARY_RATE_LIMIT' || err.status === 429) kind = 'rate-limit';
  else if (err.code === 'UPSTREAM_TIMEOUT' || err.status === 504) kind = 'network';
  else if (err.code === 'UPSTREAM_FORBIDDEN' || err.code === 'UPSTREAM_AUTH_ERROR' || err.status === 403) kind = 'forbidden';
  else if (err.status >= 500 || err.code === 'UPSTREAM_ERROR') kind = 'server';
  else if (err.code === 'INVALID_PARAMETER') kind = 'invalid-response';

  return {
    kind,
    status: Number.isFinite(err.status) ? err.status : 0,
    message: typeof err.message === 'string' && err.message ? err.message : 'GitHub request failed.',
    rateLimitReset: null,
    rateLimitRemaining: null,
    resetTimeFormatted: null,
    ...(err.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
    ...(err.code === 'UPSTREAM_TIMEOUT' ? { isTimeout: true } : {}),
  };
}

function normalizeRepoMetadata(raw, fallbackOwner, fallbackRepo) {
  const login = typeof raw?.owner?.login === 'string' ? raw.owner.login : fallbackOwner;
  const name = typeof raw?.name === 'string' && raw.name ? raw.name : fallbackRepo;
  const fullName = typeof raw?.full_name === 'string' && raw.full_name ? raw.full_name : `${login}/${name}`;
  const spdx = typeof raw?.license?.spdx_id === 'string' && raw.license.spdx_id.trim() ? raw.license.spdx_id.trim() : null;
  const licenseName = typeof raw?.license?.name === 'string' && raw.license.name.trim() ? raw.license.name.trim() : null;

  return {
    name,
    full_name: fullName,
    owner: {
      login,
      ...(typeof raw?.owner?.avatar_url === 'string' ? { avatar_url: raw.owner.avatar_url } : {}),
    },
    private: Boolean(raw?.private),
    default_branch: typeof raw?.default_branch === 'string' && raw.default_branch ? raw.default_branch : 'main',
    description: typeof raw?.description === 'string' ? raw.description : null,
    html_url: typeof raw?.html_url === 'string' ? raw.html_url : `https://github.com/${fullName}`,
    homepage: typeof raw?.homepage === 'string' ? raw.homepage : null,
    language: typeof raw?.language === 'string' && raw.language ? raw.language : null,
    stargazers_count: Number.isFinite(Number(raw?.stargazers_count)) ? Number(raw.stargazers_count) : 0,
    forks_count: Number.isFinite(Number(raw?.forks_count)) ? Number(raw.forks_count) : 0,
    open_issues_count: Number.isFinite(Number(raw?.open_issues_count)) ? Number(raw.open_issues_count) : 0,
    has_issues: raw?.has_issues !== false,
    archived: raw?.archived === true ? true : raw?.archived === false ? false : null,
    fork: Boolean(raw?.fork),
    size: raw?.size !== undefined && raw?.size !== null && Number.isFinite(Number(raw.size)) ? Number(raw.size) : null,
    topics: Array.isArray(raw?.topics)
      ? raw.topics.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim())
      : [],
    pushed_at: typeof raw?.pushed_at === 'string' ? raw.pushed_at : null,
    updated_at: typeof raw?.updated_at === 'string' ? raw.updated_at : null,
    license: spdx || licenseName ? { spdx_id: spdx, name: licenseName } : null,
  };
}

function normalizeTreeEntries(rawTree) {
  if (!Array.isArray(rawTree)) return [];
  return rawTree
    .filter((entry) => entry && typeof entry.path === 'string' && entry.path)
    .map((entry) => ({
      path: entry.path,
      type: entry.type === 'tree' ? 'tree' : entry.type === 'commit' ? 'commit' : 'blob',
      ...(typeof entry.size === 'number' && Number.isFinite(entry.size) ? { size: entry.size } : {}),
    }));
}

function normalizeContentsEntries(rawContents) {
  if (!Array.isArray(rawContents)) return [];
  return rawContents
    .filter((entry) => entry && typeof entry.name === 'string' && entry.name)
    .map((entry) => ({
      name: entry.name,
      path: typeof entry.path === 'string' && entry.path ? entry.path : entry.name,
      type: entry.type === 'dir' ? 'dir' : entry.type === 'submodule' ? 'submodule' : 'file',
      ...(typeof entry.size === 'number' && Number.isFinite(entry.size) ? { size: entry.size } : {}),
    }));
}

function resolveChildrenFromTree(treeEntries = [], cleanPath = '') {
  const prefix = cleanPath ? `${cleanPath}/` : '';
  const children = [];
  for (const item of treeEntries) {
    if (!item?.path || !item.path.startsWith(prefix)) continue;
    const rel = item.path.slice(prefix.length);
    if (!rel || rel.includes('/')) continue;
    children.push({
      name: rel,
      path: item.path,
      type: item.type === 'tree' ? 'dir' : item.type === 'commit' ? 'submodule' : 'file',
      size: typeof item.size === 'number' ? item.size : undefined,
    });
  }
  return children;
}

function calculatePulse(metadata, nowMs = Date.now()) {
  const pushedDate = metadata?.pushed_at ? new Date(metadata.pushed_at) : null;
  const hasValidDate = pushedDate !== null && !Number.isNaN(pushedDate.getTime());
  const diffDays = hasValidDate
    ? Math.max(0, Math.floor((nowMs - pushedDate.getTime()) / (1000 * 60 * 60 * 24)))
    : 999;

  let status = 'nominal';
  let label = 'ACTIVE // HIGH_CADENCE';
  let color = '#10B981';
  let desc = 'Commits pushed recently. Active development velocity.';

  if (diffDays > 180) {
    status = 'critical';
    label = 'DORMANT // LOW_VELOCITY';
    color = '#EF4444';
    desc = `No commits pushed in > ${diffDays} days. Potential maintenance stagnation.`;
  } else if (diffDays > 30) {
    status = 'warning';
    label = 'STABLE // MODERATE_PACE';
    color = '#F59E0B';
    desc = `Last commit pushed ${diffDays} days ago. Steady maintenance mode.`;
  }

  const spdx = (metadata?.license?.spdx_id || '').toUpperCase();
  const isPermissive = ['MIT', 'APACHE-2.0', 'BSD-2-CLAUSE', 'BSD-3-CLAUSE', 'ISC', '0BSD', 'UNLICENSE'].includes(spdx);
  const isCopyleft = ['GPL-2.0', 'GPL-3.0', 'AGPL-3.0', 'LGPL-2.1', 'LGPL-3.0', 'MPL-2.0'].includes(spdx);

  return {
    status,
    label,
    color,
    diffDays,
    relativePush: diffDays === 0 ? 'Today' : `${diffDays}d ago`,
    licensePermissive: isPermissive,
    licenseCopyleft: isCopyleft,
    licenseType: isPermissive ? `Permissive (${spdx})` : isCopyleft ? `Copyleft (${spdx})` : spdx || 'No SPDX License',
  };
}

function parseCommitShaResponse(data) {
  if (typeof data === 'string') {
    const direct = normalizeCommitSha(data);
    if (direct) return direct;
    try {
      const parsed = JSON.parse(data);
      return normalizeCommitSha(parsed?.sha);
    } catch {
      return null;
    }
  }
  if (data && typeof data === 'object') {
    return normalizeCommitSha(data.sha);
  }
  return null;
}

function hasTransientFailure(data) {
  const errors = [
    data.contentsError,
    data.treeError,
    data.readmeError,
    data.languagesError,
    data.manifestError,
    data.envError,
    data.ciError,
  ];
  if (errors.some((e) => e && TRANSIENT_ERROR_KINDS.has(e.kind))) {
    return true;
  }
  return Boolean(data.manifestSkippedReason || data.envSkippedReason || data.ciSkippedReason);
}

/**
 * Produces a clean, canonical, JSON-safe normalized repository analysis payload.
 */
function normalizeAnalysisPayload(raw) {
  const fullName = String(raw.fullName || `${raw.owner}/${raw.repo}`);
  return {
    owner: String(raw.owner),
    repo: String(raw.repo),
    fullName,
    defaultBranch: String(raw.defaultBranch || 'main'),
    commitSha: normalizeCommitSha(raw.commitSha),
    analyzedAt: String(raw.analyzedAt),
    metadata: raw.metadata,
    contents: Array.isArray(raw.contents) ? raw.contents : [],
    contentsError: raw.contentsError || null,
    treeEntries: Array.isArray(raw.treeEntries) ? raw.treeEntries : [],
    treeTruncated: Boolean(raw.treeTruncated),
    treeError: raw.treeError || null,
    isIncompleteTree: Boolean(raw.isIncompleteTree),
    isEmptyRepo: Boolean(raw.isEmptyRepo),
    ciWorkflowPath: raw.ciWorkflowPath || null,
    ciError: raw.ciError || null,
    ciSkippedReason: raw.ciSkippedReason || null,
    readmeText: typeof raw.readmeText === 'string' ? raw.readmeText : null,
    readmeError: raw.readmeError || null,
    detection: raw.detection,
    setupGuides: Array.isArray(raw.setupGuides) ? raw.setupGuides : [],
    languages: raw.languages && typeof raw.languages === 'object' ? raw.languages : {},
    languagesError: raw.languagesError || null,
    manifestError: raw.manifestError || null,
    manifestSkippedReason: raw.manifestSkippedReason || null,
    envCandidateName: raw.envCandidateName || null,
    envError: raw.envError || null,
    envSkippedReason: raw.envSkippedReason || null,
    pulse: raw.pulse,
    explainer: raw.explainer,
    envData: raw.envData,
    depData: raw.depData,
    beginnerScore: raw.beginnerScore,
    isPartial: Boolean(raw.isPartial),
  };
}

/**
 * Creates a server-side repository analysis service with injectable dependencies for tests.
 */
export function createAnalysisService({
  githubClient = defaultAnalysisGitHubClient,
  cache = analysisCache,
  nowFn = () => Date.now(),
  totalDeadlineMs = DEFAULT_TOTAL_DEADLINE_MS,
  cacheTtlMs = DEFAULT_ANALYSIS_CACHE_TTL_MS,
} = {}) {
  let writeSeq = 0;
  const latestWriteSeqByKey = new Map();

  function recordMaxSeq(key, seq) {
    if (!key) return;
    if (latestWriteSeqByKey.size > 500) {
      const oldest = latestWriteSeqByKey.keys().next().value;
      if (oldest !== undefined) latestWriteSeqByKey.delete(oldest);
    }
    latestWriteSeqByKey.set(key, Math.max(latestWriteSeqByKey.get(key) || 0, seq));
  }

  async function runAnalysisFetch({ owner, repo, fullName, metadata, defaultBranch, commitSha, isCompareMode, deadlineAtMs, forceRefresh, cacheKey, mySeq, initialRemaining = null }) {
    const encOwner = encodeURIComponent(owner);
    const encRepo = encodeURIComponent(repo);
    const ref = commitSha || defaultBranch;
    const encodedRef = encodeURIComponent(ref);
    const encodedTreeRef = encodePathSegments(ref);

    let contents = [];
    let contentsError = null;
    let readmeText = null;
    let readmeError = null;
    let languages = {};
    let languagesError = null;
    let treeEntries = [];
    let treeTruncated = false;
    let treeError = null;
    let lastRemaining = initialRemaining;

    const trackRemaining = (res) => {
      if (res?.rateLimit?.remaining !== null && res?.rateLimit?.remaining !== undefined) {
        lastRemaining =
          lastRemaining === null ? res.rateLimit.remaining : Math.min(lastRemaining, res.rateLimit.remaining);
      }
    };

    const hasQuotaHeadroom = (minRemaining = 4) => lastRemaining === null || lastRemaining > minRemaining;

    if (isCompareMode) {
      const [contentsRes, readmeRes] = await Promise.all([
        githubClient.request(`${BASE_API_URL}/repos/${encOwner}/${encRepo}/contents?ref=${encodedRef}`, {
          deadlineAtMs,
        }),
        githubClient.request(`${BASE_API_URL}/repos/${encOwner}/${encRepo}/readme?ref=${encodedRef}`, {
          accept: 'application/vnd.github.raw',
          asRawText: true,
          deadlineAtMs,
        }),
      ]);
      trackRemaining(contentsRes);
      trackRemaining(readmeRes);

      if (contentsRes.ok) {
        contents = normalizeContentsEntries(contentsRes.data);
      } else {
        contentsError = toSectionError(contentsRes);
      }

      if (readmeRes.ok) {
        readmeText = typeof readmeRes.data === 'string' ? readmeRes.data : '';
      } else {
        readmeError = toSectionError(readmeRes);
      }
    } else {
      const [readmeRes, languagesRes, treeRes] = await Promise.all([
        githubClient.request(`${BASE_API_URL}/repos/${encOwner}/${encRepo}/readme?ref=${encodedRef}`, {
          accept: 'application/vnd.github.raw',
          asRawText: true,
          deadlineAtMs,
        }),
        githubClient.request(`${BASE_API_URL}/repos/${encOwner}/${encRepo}/languages`, {
          deadlineAtMs,
        }),
        githubClient.request(`${BASE_API_URL}/repos/${encOwner}/${encRepo}/git/trees/${encodedTreeRef}?recursive=1`, {
          deadlineAtMs,
        }),
      ]);
      trackRemaining(readmeRes);
      trackRemaining(languagesRes);
      trackRemaining(treeRes);

      if (readmeRes.ok) {
        readmeText = typeof readmeRes.data === 'string' ? readmeRes.data : '';
      } else {
        readmeError = toSectionError(readmeRes);
      }

      if (languagesRes.ok && languagesRes.data && typeof languagesRes.data === 'object') {
        languages = languagesRes.data;
      } else if (!languagesRes.ok) {
        languagesError = toSectionError(languagesRes);
      }

      let needRootContentsFallback = false;
      if (treeRes.ok && Array.isArray(treeRes.data?.tree)) {
        treeEntries = normalizeTreeEntries(treeRes.data.tree);
        treeTruncated = Boolean(treeRes.data.truncated);
        if (treeEntries.length > 0 && !treeTruncated) {
          contents = resolveChildrenFromTree(treeEntries, '');
        }
        if (contents.length === 0 && (treeTruncated || metadata.size !== 0)) {
          needRootContentsFallback = true;
        }
      } else if (!treeRes.ok && (treeRes.code === 'EMPTY_REPO' || (metadata.size === 0 && treeRes.status === 409))) {
        contentsError = { kind: 'empty-repo', status: treeRes.status || 409, message: 'Empty repository.' };
      } else if (metadata.size !== 0) {
        treeError = toSectionError(treeRes);
        needRootContentsFallback = true;
      }

      if (needRootContentsFallback) {
        const contentsRes = await githubClient.request(
          `${BASE_API_URL}/repos/${encOwner}/${encRepo}/contents?ref=${encodedRef}`,
          { deadlineAtMs }
        );
        trackRemaining(contentsRes);
        if (contentsRes.ok) {
          contents = normalizeContentsEntries(contentsRes.data);
          contentsError = null;
        } else {
          contentsError = toSectionError(contentsRes);
        }
      }
    }

    const isEmptyRepo =
      contentsError?.kind === 'empty-repo' ||
      (metadata.size === 0 && contents.length === 0 && treeEntries.length === 0);

    if (isEmptyRepo) {
      contentsError = null;
      readmeError = null;
    }

    const detection = detectProject(contents, metadata.language);
    const workflowFiles = treeEntries
      .filter((t) => t.type === 'blob' && /^\.github\/workflows\/.+\.ya?ml$/i.test(t.path))
      .map((t) => t.path);
    if (workflowFiles.length > 0) {
      detection.hasCi = true;
      detection.ciWorkflowFiles = workflowFiles;
    }

    const fetchRawFile = (filePath) =>
      githubClient.request(
        `${BASE_API_URL}/repos/${encOwner}/${encRepo}/contents/${encodePathSegments(filePath)}?ref=${encodedRef}`,
        { accept: 'application/vnd.github.raw', asRawText: true, deadlineAtMs }
      );

    let packageJsonContent = null;
    const extraManifests = {};
    let manifestError = null;
    let manifestSkippedReason = null;

    if (!isEmptyRepo && detection.manifests.includes('package.json')) {
      if (hasQuotaHeadroom(2)) {
        const pkgRes = await fetchRawFile('package.json');
        trackRemaining(pkgRes);
        if (pkgRes.ok && typeof pkgRes.data === 'string') {
          packageJsonContent = pkgRes.data;
        } else if (!pkgRes.ok) {
          manifestError = toSectionError(pkgRes);
        }
      } else {
        manifestSkippedReason = 'Skipped package.json inspection to conserve low GitHub API quota.';
      }
    } else if (!isEmptyRepo) {
      const secondary = [
        { file: 'pyproject.toml', key: 'pyprojectToml' },
        { file: 'requirements.txt', key: 'requirementsTxt' },
        { file: 'go.mod', key: 'goMod' },
        { file: 'Cargo.toml', key: 'cargoToml' },
      ].find((m) => detection.manifests.includes(m.file));

      if (secondary) {
        if (hasQuotaHeadroom(4)) {
          const secRes = await fetchRawFile(secondary.file);
          trackRemaining(secRes);
          if (secRes.ok && typeof secRes.data === 'string') {
            extraManifests[secondary.key] = secRes.data;
          } else if (!secRes.ok) {
            manifestError = toSectionError(secRes);
          }
        } else {
          manifestSkippedReason = `Skipped ${secondary.file} inspection to conserve low GitHub API quota.`;
        }
      }

      if (
        !isCompareMode &&
        secondary?.file === 'pyproject.toml' &&
        detection.manifests.includes('requirements.txt') &&
        hasQuotaHeadroom(6)
      ) {
        const reqRes = await fetchRawFile('requirements.txt');
        trackRemaining(reqRes);
        if (reqRes.ok && typeof reqRes.data === 'string') {
          extraManifests.requirementsTxt = reqRes.data;
        }
      }
    }

    let envData = { hasEnvFile: false, fileName: '', entries: [], secretCount: 0, totalCount: 0 };
    const envCandidate = !isEmptyRepo ? contents.find((c) => ENV_FILE_CANDIDATES.includes(c.name)) : null;
    const envCandidateName = envCandidate?.name || null;
    let envError = null;
    let envSkippedReason = null;

    if (!isCompareMode && envCandidate) {
      if (hasQuotaHeadroom(4)) {
        const envRes = await fetchRawFile(envCandidate.name);
        trackRemaining(envRes);
        if (envRes.ok && typeof envRes.data === 'string') {
          envData = parseEnvFile(envRes.data, envCandidate.name);
        } else if (!envRes.ok) {
          envError = toSectionError(envRes);
        }
      } else {
        envSkippedReason = `Skipped ${envCandidate.name} inspection to conserve low GitHub API quota.`;
      }
    } else if (!isEmptyRepo && !isCompareMode) {
      const referencedKeys = extractReferencedEnvKeys(packageJsonContent, readmeText);
      if (referencedKeys.length > 0) {
        const pkgRefs = packageJsonContent ? new Set(extractReferencedEnvKeys(packageJsonContent, '')) : new Set();
        const readmeRefs = readmeText ? new Set(extractReferencedEnvKeys('', readmeText)) : new Set();
        const readmeFile = detection.readmeFile || 'README.md';
        envData = {
          hasEnvFile: false,
          fileName: '.env (Inferred from code & manifests)',
          entries: referencedKeys.map((k) => {
            const sources = [];
            if (pkgRefs.has(k)) sources.push('package.json');
            if (readmeRefs.has(k)) sources.push(readmeFile);
            return {
              key: k,
              value: '',
              comment: sources.length ? `Referenced in ${sources.join(' & ')}` : 'Referenced in scripts or documentation',
              sources,
              type: inferEnvType(k, ''),
              required: false,
            };
          }),
          secretCount: referencedKeys.filter((k) => inferEnvType(k, '').isSecret).length,
          totalCount: referencedKeys.length,
          isInferred: true,
          sourceFiles: [
            ...(pkgRefs.size > 0 ? ['package.json'] : []),
            ...(readmeRefs.size > 0 ? [readmeFile] : []),
          ],
        };
      }
    }

    let ciWorkflow = null;
    let ciError = null;
    let ciSkippedReason = null;
    if (!isCompareMode && !isEmptyRepo && workflowFiles.length > 0) {
      if (hasQuotaHeadroom(6)) {
        const preferredCi = workflowFiles.find((p) => /ci|test|build/i.test(p)) || workflowFiles[0];
        const ciRes = await fetchRawFile(preferredCi);
        trackRemaining(ciRes);
        if (ciRes.ok && typeof ciRes.data === 'string') {
          ciWorkflow = { path: preferredCi, content: ciRes.data };
        } else if (!ciRes.ok) {
          ciError = toSectionError(ciRes);
        }
      } else {
        ciSkippedReason = 'Skipped CI workflow inspection to conserve low GitHub API quota.';
      }
    }

    let entrySourceText = null;
    let entrySourcePath = null;
    if (!isCompareMode && !isEmptyRepo && hasQuotaHeadroom(8)) {
      const entryCandidate = treeEntries.find(
        (t) =>
          t.type === 'blob' &&
          (t.size === undefined || t.size <= 48000) &&
          (/^(?:src\/)?(?:main|index|app|server|cli)\.(?:js|mjs|ts|tsx|py|go|rs)$/.test(t.path) ||
            /^cmd\/[^/]+\/main\.go$/.test(t.path))
      );
      if (entryCandidate) {
        const entryRes = await fetchRawFile(entryCandidate.path);
        trackRemaining(entryRes);
        if (entryRes.ok && typeof entryRes.data === 'string') {
          entrySourceText = entryRes.data;
          entrySourcePath = entryCandidate.path;
        }
      }
    }

    const depData = scanDependencies(packageJsonContent, extraManifests);
    const setupGuides = generateSetupGuides({
      detection,
      packageJsonContent,
      readmeText,
      ciWorkflow,
      pyprojectContent: extraManifests.pyprojectToml || null,
      requirementsTxt: extraManifests.requirementsTxt || null,
      treeEntries,
      owner,
      repo,
      defaultBranch,
    });

    const explainer = explainRepository({
      metadata,
      readmeText,
      contents,
      packageJsonContent,
      pyprojectContent: extraManifests.pyprojectToml || null,
      requirementsTxt: extraManifests.requirementsTxt || null,
      treeEntries,
      treeTruncated,
      treeError,
      entrySourceText,
      entrySourcePath,
      ciWorkflow,
      detection,
      isEmptyRepo,
      owner,
      repo,
      defaultBranch,
    });

    const nowMs = nowFn();
    const analyzedAt = new Date(nowMs).toISOString();
    const pulse = calculatePulse(metadata, nowMs);
    const isIncompleteTree = !isEmptyRepo && Boolean(treeTruncated || treeError || contentsError);
    const isPartial =
      !isEmptyRepo &&
      Boolean(contentsError || readmeError || treeTruncated || treeError || languagesError || manifestError || envError);

    const beginnerScore = computeBeginnerFriendlinessScore({
      owner,
      repo,
      defaultBranch,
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
      isStaleCache: false,
      isCacheHit: false,
      isDemo: false,
    });

    const normalized = normalizeAnalysisPayload({
      owner,
      repo,
      fullName,
      defaultBranch,
      commitSha,
      analyzedAt,
      metadata,
      contents,
      contentsError,
      treeEntries,
      treeTruncated,
      treeError,
      isIncompleteTree,
      isEmptyRepo,
      ciWorkflowPath: ciWorkflow?.path || null,
      ciError,
      ciSkippedReason,
      readmeText,
      readmeError,
      detection,
      setupGuides,
      languages,
      languagesError,
      manifestError,
      manifestSkippedReason,
      envCandidateName,
      envError,
      envSkippedReason,
      pulse,
      explainer,
      envData,
      depData,
      beginnerScore,
      isPartial,
    });

    const cacheable = Boolean(cacheKey && commitSha && !isEmptyRepo && !metadata.private && !hasTransientFailure(normalized));
    let stored = false;
    const isSuperseded = Boolean(cacheKey && (latestWriteSeqByKey.get(cacheKey) || 0) > mySeq);
    if (cacheable && !isSuperseded) {
      stored = cache.set(cacheKey, normalized, {
        fullName,
        commitSha,
        branch: defaultBranch,
        mode: isCompareMode ? 'compare' : 'full',
        analyzedAt,
      });
    }

    const cacheStatus = !commitSha
      ? 'BYPASS_NO_SHA'
      : isEmptyRepo
        ? 'BYPASS_EMPTY'
        : !cacheable
          ? 'BYPASS_PARTIAL'
          : stored
            ? 'MISS'
            : 'BYPASS_CACHE_WRITE';

    return {
      ok: true,
      data: {
        ...normalized,
        isCacheHit: false,
        revalidated: false,
        wasRefreshed: Boolean(forceRefresh),
        cacheSource: 'server-github-api',
        fetchedAt: nowMs,
        cache: {
          key: cacheKey,
          repository: fullName.toLowerCase(),
          commitSha,
          branch: defaultBranch,
          hit: false,
          status: cacheStatus,
          analyzedAt,
          storedAt: stored ? nowMs : null,
          expiresAt: stored ? nowMs + cacheTtlMs : null,
          ttlMs: cacheTtlMs,
        },
      },
    };
  }

  /**
   * Executes a server-side public repository analysis with commit SHA verification and caching.
   * @param {string} rawOwner
   * @param {string} rawRepo
   * @param {{ mode?: 'full' | 'compare', forceRefresh?: boolean }} [options]
   */
  async function analyzeRepositoryServer(rawOwner, rawRepo, { mode = 'full', forceRefresh = false } = {}) {
    const isCompareMode = mode === 'compare';
    const modeKey = isCompareMode ? 'compare' : 'full';
    const owner = String(rawOwner || '').trim();
    const repo = String(rawRepo || '').trim();
    const requestCoalesceKey = forceRefresh ? null : `req:${owner.toLowerCase()}/${repo.toLowerCase()}:${modeKey}`;

    const run = async () => {
      const deadlineAtMs = totalDeadlineMs > 0 ? nowFn() + totalDeadlineMs : Number.POSITIVE_INFINITY;
      const encOwner = encodeURIComponent(owner);
      const encRepo = encodeURIComponent(repo);

      // Step 1: Fetch live repository metadata
      const metaRes = await githubClient.request(`${BASE_API_URL}/repos/${encOwner}/${encRepo}`, {
        deadlineAtMs,
        bypassDedupe: forceRefresh,
      });
      if (!metaRes.ok) {
        return metaRes;
      }

      const rawMeta = metaRes.data || {};
      // Enforce public-repository-only policy defensively on the backend too
      if (rawMeta.private === true) {
        return {
          ok: false,
          status: 403,
          code: 'PRIVATE_REPO',
          message:
            'Private repositories are not supported by Repology. Only public GitHub repositories can be analyzed.',
          retryAfterSeconds: null,
          degraded: false,
        };
      }

      const metadata = normalizeRepoMetadata(rawMeta, owner, repo);
      const canonicalFullName = metadata.full_name;
      const [canonicalOwner, canonicalRepo] = canonicalFullName.includes('/')
        ? canonicalFullName.split('/')
        : [owner, repo];
      const defaultBranch = metadata.default_branch || 'main';

      // Step 2: Resolve current commit SHA for the repository's live default branch
      let initialRemaining = metaRes?.rateLimit?.remaining ?? null;
      let commitSha = null;
      if (metadata.size !== 0) {
        const commitRes = await githubClient.request(
          `${BASE_API_URL}/repos/${encodeURIComponent(canonicalOwner)}/${encodeURIComponent(canonicalRepo)}/commits/${encodeURIComponent(defaultBranch)}`,
          {
            accept: 'application/vnd.github.sha',
            asRawText: true,
            deadlineAtMs,
            bypassDedupe: forceRefresh,
          }
        );

        if (commitRes?.rateLimit?.remaining !== null && commitRes?.rateLimit?.remaining !== undefined) {
          initialRemaining =
            initialRemaining === null
              ? commitRes.rateLimit.remaining
              : Math.min(initialRemaining, commitRes.rateLimit.remaining);
        }

        if (commitRes.ok) {
          commitSha = parseCommitShaResponse(commitRes.data);
        } else if (
          commitRes.code === 'RATE_LIMITED' ||
          commitRes.code === 'SECONDARY_RATE_LIMIT' ||
          commitRes.code === 'UPSTREAM_AUTH_ERROR' ||
          commitRes.code === 'UPSTREAM_TIMEOUT' ||
          commitRes.code === 'ANALYSIS_UNCONFIGURED' ||
          commitRes.code === 'UPSTREAM_FORBIDDEN'
        ) {
          // Never fall back to unverified cached analysis when SHA resolution is rate-limited or failed
          return commitRes;
        }
        // Empty repo (409) or missing/invalid SHA leaves commitSha = null -> cache strictly bypassed
      }

      const cacheKey = buildAnalysisCacheKey(canonicalFullName, commitSha, modeKey);

      // Step 3: Commit-aware cache read ONLY after verifying live commit SHA
      if (cacheKey && !forceRefresh) {
        const cached = cache.get(cacheKey, commitSha);
        if (cached.hit && cached.data) {
          const nowMs = nowFn();
          const freshPulse = calculatePulse(metadata, nowMs);
          const freshBeginnerScore = computeBeginnerFriendlinessScore({
            owner: canonicalOwner,
            repo: canonicalRepo,
            defaultBranch,
            metadata,
            detection: cached.data.detection,
            contents: cached.data.contents,
            contentsError: cached.data.contentsError,
            treeEntries: cached.data.treeEntries,
            treeTruncated: cached.data.treeTruncated,
            treeError: cached.data.treeError,
            readmeText: cached.data.readmeText,
            readmeError: cached.data.readmeError,
            ciWorkflow: cached.data.ciWorkflowPath ? { path: cached.data.ciWorkflowPath } : null,
            isEmptyRepo: cached.data.isEmptyRepo,
            isStaleCache: false,
            isCacheHit: true,
            isDemo: false,
          });

          return {
            ok: true,
            data: {
              ...cached.data,
              owner: canonicalOwner,
              repo: canonicalRepo,
              fullName: canonicalFullName,
              defaultBranch,
              commitSha,
              metadata,
              pulse: freshPulse,
              beginnerScore: freshBeginnerScore,
              isCacheHit: true,
              revalidated: false,
              wasRefreshed: false,
              cacheSource: 'server-commit-cache',
              fetchedAt: cached.meta.storedAt,
              cache: {
                key: cacheKey,
                repository: canonicalFullName.toLowerCase(),
                commitSha,
                branch: cached.meta.branch,
                hit: true,
                status: 'HIT',
                analyzedAt: cached.meta.analyzedAt,
                storedAt: cached.meta.storedAt,
                expiresAt: cached.meta.expiresAt,
                ttlMs: cached.meta.ttlMs,
              },
            },
          };
        }
      }

      // Step 4: Coalesce concurrent cold fetches for identical repository commit
      const mySeq = ++writeSeq;
      if (forceRefresh && cacheKey) {
        recordMaxSeq(cacheKey, mySeq);
      }

      const executeFetch = () =>
        runAnalysisFetch({
          owner: canonicalOwner,
          repo: canonicalRepo,
          fullName: canonicalFullName,
          metadata,
          defaultBranch,
          commitSha,
          isCompareMode,
          deadlineAtMs,
          forceRefresh,
          cacheKey,
          mySeq,
          initialRemaining,
        });

      if (cacheKey && !forceRefresh) {
        return cache.coalesce(`commit:${cacheKey}`, executeFetch);
      }
      return executeFetch();
    };

    if (requestCoalesceKey) {
      return cache.coalesce(requestCoalesceKey, run);
    }
    return run();
  }

  return { analyzeRepositoryServer };
}

export const defaultAnalysisService = createAnalysisService();
