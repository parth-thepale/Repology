/**
 * Repository service: coordinates high-level repository data fetching.
 * Preserves partial successes: a README 404 does not fail file contents or metadata.
 * Adds Velocity & Pulse analytics, language breakdown, and telemetry export.
 */

import {
  githubFetch,
  sessionRateLimit,
  getAuthState,
  getEphemeralToken,
  formatResetTime,
  parseRetryAfterHeader,
  subscribeRateLimitChange,
} from './github-api.js';
import { encodePathSegments, formatTimestamp } from '../core/formatters.js';
import { detectProject } from '../core/detect-project.js';
import { generateSetupGuides } from '../core/setup-guides.js';
import { explainRepository } from '../core/repo-explainer.js';
import { computeBeginnerFriendlinessScore } from '../core/beginner-score.js';
import {
  ENV_FILE_CANDIDATES,
  parseEnvFile,
  extractReferencedEnvKeys,
  inferEnvType,
} from '../core/env-decoder.js';
import { scanDependencies } from '../core/dependency-scanner.js';
import { DEMO_DIRECTORY_CONTENTS, DEMO_ISSUES } from './demo-snapshot.js';

const MAX_ANALYSIS_SNAPSHOTS = 10;
const analysisSnapshotCache = new Map();
const serverAnalysisInFlight = new Map();

const BACKEND_ERROR_KIND_MAP = {
  NOT_FOUND: 'not-found',
  EMPTY_REPO: 'empty-repo',
  PRIVATE_REPO: 'private-repo',
  RATE_LIMITED: 'rate-limit',
  SECONDARY_RATE_LIMIT: 'rate-limit',
  UPSTREAM_TIMEOUT: 'network',
  INVALID_PARAMETER: 'invalid-response',
  UPSTREAM_FORBIDDEN: 'forbidden',
  ANALYSIS_UNCONFIGURED: 'server',
  UPSTREAM_AUTH_ERROR: 'server',
  UPSTREAM_ERROR: 'server',
};

function buildServerApiError(response, payload, nowMs = Date.now()) {
  const status = Number.isFinite(response?.status) ? response.status : 0;
  const rawErr = payload && typeof payload === 'object' ? payload.error : null;
  const code = typeof rawErr?.code === 'string' && rawErr.code ? rawErr.code : '';
  const bodyRetry = Number(rawErr?.retryAfterSeconds);
  const headerRetry = parseRetryAfterHeader(response?.headers?.get?.('retry-after'), null, nowMs);
  const retryAfterSeconds =
    Number.isFinite(bodyRetry) && bodyRetry > 0 ? Math.ceil(bodyRetry) : headerRetry?.seconds ?? null;
  const rateLimitReset =
    retryAfterSeconds !== null ? Math.floor(nowMs / 1000) + retryAfterSeconds : null;

  let kind = BACKEND_ERROR_KIND_MAP[code] || 'server';
  if (!code) {
    if (status === 404) kind = 'not-found';
    else if (status === 403) kind = 'forbidden';
    else if (status === 429) kind = 'rate-limit';
    else if (status === 504) kind = 'network';
    else if (status === 400 || status === 422) kind = 'invalid-response';
  }

  const isSecondary = code === 'SECONDARY_RATE_LIMIT';
  const defaultMessage =
    status === 429
      ? 'GitHub API capacity for repository analysis is temporarily cooling down. Please retry shortly.'
      : status === 503
        ? 'Repository analysis backend is temporarily unavailable.'
        : status === 504
          ? 'Repository analysis backend timed out while contacting GitHub.'
          : status
            ? `Repository analysis backend returned HTTP ${status}.`
            : 'Unable to reach repository analysis backend (/api/analyze).';

  return {
    kind,
    status,
    message: typeof rawErr?.message === 'string' && rawErr.message ? rawErr.message : defaultMessage,
    rateLimitReset,
    rateLimitRemaining: kind === 'rate-limit' && !isSecondary ? 0 : null,
    resetTimeFormatted: rateLimitReset ? formatResetTime(rateLimitReset) : null,
    ...(kind === 'rate-limit'
      ? {
          limitType: isSecondary ? 'secondary' : 'primary',
          primaryResetEpoch: !isSecondary ? rateLimitReset : null,
          primaryResetFormatted: !isSecondary && rateLimitReset ? formatResetTime(rateLimitReset) : null,
          secondaryResetEpoch: isSecondary ? rateLimitReset : null,
        }
      : {}),
    ...(retryAfterSeconds !== null ? { retryAfterSeconds } : {}),
    ...(code === 'UPSTREAM_TIMEOUT' || status === 504 ? { isTimeout: true } : {}),
    ...(code ? { code } : {}),
  };
}

function buildAbortApiError() {
  return {
    kind: 'network',
    status: 0,
    message: 'Request was cancelled.',
    rateLimitReset: null,
    rateLimitRemaining: null,
    resetTimeFormatted: null,
  };
}

function buildSupersededApiError() {
  return {
    kind: 'network',
    status: 0,
    message: 'Request superseded by authentication change.',
    rateLimitReset: null,
    rateLimitRemaining: null,
    resetTimeFormatted: null,
  };
}

function awaitSharedAnalysis(inFlightKey, entry, externalSignal) {
  if (externalSignal?.aborted) {
    return Promise.resolve({ ok: false, error: buildAbortApiError() });
  }
  const waiter = {};
  entry.waiters.add(waiter);

  if (!externalSignal) {
    return entry.promise.finally(() => {
      entry.waiters.delete(waiter);
    });
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      entry.waiters.delete(waiter);
      externalSignal.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const onAbort = () => {
      entry.waiters.delete(waiter);
      if (entry.waiters.size === 0 && !entry.settled) {
        if (serverAnalysisInFlight.get(inFlightKey) === entry) {
          serverAnalysisInFlight.delete(inFlightKey);
        }
        entry.controller.abort();
      }
      finish({ ok: false, error: buildAbortApiError() });
    };
    externalSignal.addEventListener('abort', onAbort, { once: true });
    entry.promise.then(finish, () =>
      finish({
        ok: false,
        error: {
          kind: 'network',
          status: 0,
          message: 'Unable to reach repository analysis backend (/api/analyze).',
          rateLimitReset: null,
          rateLimitRemaining: null,
          resetTimeFormatted: null,
        },
      })
    );
  });
}

async function fetchServerAnalysis(owner, repo, onProgress, { signal, mode = 'full', forceRefresh = false, requestAuthGen } = {}) {
  const isCompareMode = mode === 'compare';
  const modeKey = isCompareMode ? 'compare' : 'full';
  onProgress?.({ phase: 'metadata', message: 'Fetching repository analysis from Repology backend...' });

  if (signal?.aborted) {
    return { ok: false, error: buildAbortApiError() };
  }

  const params = new URLSearchParams({
    owner: String(owner || '').trim(),
    repo: String(repo || '').trim(),
    mode: modeKey,
  });
  if (forceRefresh) {
    params.set('refresh', '1');
  }
  const url = `/api/analyze?${params.toString()}`;
  const canDedupe = !forceRefresh;
  const inFlightKey = `g${requestAuthGen}:${String(owner || '').toLowerCase()}/${String(repo || '').toLowerCase()}:${modeKey}`;

  if (canDedupe && serverAnalysisInFlight.has(inFlightKey)) {
    return awaitSharedAnalysis(inFlightKey, serverAnalysisInFlight.get(inFlightKey), signal);
  }

  const controller = new AbortController();
  const entry = {
    controller,
    waiters: new Set(),
    settled: false,
    promise: null,
  };

  entry.promise = (async () => {
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      if (requestAuthGen !== getAuthState().generation) {
        return { ok: false, error: buildSupersededApiError() };
      }

      const contentType = String(response?.headers?.get?.('content-type') || '').toLowerCase();
      const isHtml = contentType.includes('text/html');
      let payload = null;
      if (!isHtml) {
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }
      }

      if (requestAuthGen !== getAuthState().generation) {
        return { ok: false, error: buildSupersededApiError() };
      }

      if (!response.ok || (payload && payload.ok === false)) {
        const error = buildServerApiError(response, payload);
        let cachedAnalysis = null;
        if (!['private-repo', 'not-found', 'empty-repo', 'invalid-response', 'forbidden'].includes(error.kind)) {
          const prev = getCachedAnalysis(owner, repo);
          if (prev) {
            cachedAnalysis = {
              ...prev,
              isStaleCache: true,
              wasRefreshed: false,
              revalidated: false,
              cacheSource: prev.cacheSource || 'stale-fallback',
            };
            cachedAnalysis.beginnerScore = computeBeginnerFriendlinessScore(cachedAnalysis);
          }
        }
        return {
          ok: false,
          error,
          ...(cachedAnalysis ? { cachedAnalysis } : {}),
        };
      }

      if (isHtml || !payload || typeof payload !== 'object' || payload.ok !== true || !payload.data) {
        return {
          ok: false,
          error: {
            kind: 'server',
            status: response.status || 502,
            message: isHtml
              ? 'Analysis endpoint returned HTML instead of JSON. Ensure /api/analyze is active (use vercel dev locally).'
              : 'Repository analysis backend returned malformed data.',
            rateLimitReset: null,
            rateLimitRemaining: null,
            resetTimeFormatted: null,
          },
        };
      }

      const resultData = payload.data;
      if (resultData.metadata?.private === true) {
        return {
          ok: false,
          error: {
            kind: 'private-repo',
            status: 403,
            message: 'Private repositories are not supported by Repology. Only public GitHub repositories can be analyzed.',
            rateLimitReset: null,
            rateLimitRemaining: null,
            resetTimeFormatted: null,
          },
        };
      }

      if (!isCompareMode && requestAuthGen === getAuthState().generation) {
        saveAnalysisSnapshot(resultData, requestAuthGen);
      }

      return { ok: true, data: resultData };
    } catch (err) {
      if (requestAuthGen !== getAuthState().generation) {
        return { ok: false, error: buildSupersededApiError() };
      }
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        return { ok: false, error: buildAbortApiError() };
      }
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const error = {
        kind: 'network',
        status: 0,
        isOffline,
        message: isOffline
          ? 'You appear to be offline. Reconnect to reach the Repology analysis backend, or inspect cached/demo data.'
          : 'Unable to reach repository analysis backend (/api/analyze). Check connectivity or ensure vercel dev is running locally.',
        rateLimitReset: null,
        rateLimitRemaining: null,
        resetTimeFormatted: null,
      };
      const prev = getCachedAnalysis(owner, repo);
      const cachedAnalysis = prev
        ? {
            ...prev,
            isStaleCache: true,
            wasRefreshed: false,
            revalidated: false,
            cacheSource: prev.cacheSource || 'stale-fallback',
          }
        : null;
      if (cachedAnalysis) {
        cachedAnalysis.beginnerScore = computeBeginnerFriendlinessScore(cachedAnalysis);
      }
      return {
        ok: false,
        error,
        ...(cachedAnalysis ? { cachedAnalysis } : {}),
      };
    } finally {
      entry.settled = true;
      if (canDedupe && serverAnalysisInFlight.get(inFlightKey) === entry) {
        serverAnalysisInFlight.delete(inFlightKey);
      }
    }
  })();

  if (canDedupe) {
    serverAnalysisInFlight.set(inFlightKey, entry);
  }
  return awaitSharedAnalysis(inFlightKey, entry, signal);
}

subscribeRateLimitChange((event) => {
  if (event?.cacheCleared) {
    analysisSnapshotCache.clear();
  }
});

function getSnapshotKey(owner, repo, authGeneration = getAuthState().generation) {
  return `${authGeneration}:${String(owner || '').toLowerCase()}/${String(repo || '').toLowerCase()}`;
}

function pruneStaleGenerationSnapshots(activeGen = getAuthState().generation) {
  for (const [key, entry] of analysisSnapshotCache.entries()) {
    if (!entry || entry.authGeneration !== activeGen) {
      analysisSnapshotCache.delete(key);
    }
  }
}

function saveAnalysisSnapshot(data, authGeneration = getAuthState().generation) {
  if (!data || data.isDemo || data.metadata?.private === true) return;
  pruneStaleGenerationSnapshots(authGeneration);
  const key = getSnapshotKey(data.owner, data.repo, authGeneration);
  const prev = analysisSnapshotCache.get(key);
  if (prev) {
    analysisSnapshotCache.delete(key);
  }
  while (analysisSnapshotCache.size >= MAX_ANALYSIS_SNAPSHOTS) {
    const oldest = analysisSnapshotCache.keys().next().value;
    analysisSnapshotCache.delete(oldest);
  }
  analysisSnapshotCache.set(key, {
    authGeneration,
    data: {
      ...data,
      cachedIssues: prev?.data?.cachedIssues || data.cachedIssues || null,
    },
    fetchedAt: data.fetchedAt || Date.now(),
  });
}

export function clearAnalysisSnapshots() {
  analysisSnapshotCache.clear();
}

export function getCachedAnalysis(owner, repo) {
  const activeGen = getAuthState().generation;
  pruneStaleGenerationSnapshots(activeGen);
  const key = getSnapshotKey(owner, repo, activeGen);
  const entry = analysisSnapshotCache.get(key);
  if (!entry) return null;
  analysisSnapshotCache.delete(key);
  analysisSnapshotCache.set(key, entry);
  return {
    ...entry.data,
    fullName: entry.data.fullName || `${entry.data.owner}/${entry.data.repo}`,
    isCacheHit: true,
    fetchedAt: entry.fetchedAt,
  };
}

export function listCachedAnalyses() {
  const activeGen = getAuthState().generation;
  pruneStaleGenerationSnapshots(activeGen);
  return Array.from(analysisSnapshotCache.values())
    .reverse()
    .map((entry) => ({
      owner: entry.data.owner,
      repo: entry.data.repo,
      fullName: `${entry.data.owner}/${entry.data.repo}`,
      fetchedAt: entry.fetchedAt,
      isPartial: Boolean(entry.data.isPartial),
      isIncompleteTree: Boolean(entry.data.isIncompleteTree),
    }));
}

export function recordCachedIssues(owner, repo, issues, fetchedAt = Date.now()) {
  if (!Array.isArray(issues)) return;
  const activeGen = getAuthState().generation;
  const key = getSnapshotKey(owner, repo, activeGen);
  const entry = analysisSnapshotCache.get(key);
  if (!entry) return;
  entry.data = {
    ...entry.data,
    cachedIssues: {
      items: issues,
      fetchedAt,
    },
  };
}

/**
 * Fetch top-level metadata for a repository.
 * @param {string} owner
 * @param {string} repo
 */
export async function getRepoMetadata(owner, repo, options = {}) {
  return githubFetch(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, options);
}

/**
 * Fetch repository languages breakdown.
 * @param {string} owner
 * @param {string} repo
 * @param {object} [options]
 */
export async function getRepoLanguages(owner, repo, options = {}) {
  return githubFetch(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/languages`, options);
}

/**
 * Resolve immediate children of a directory from a pre-fetched recursive git tree.
 * Avoids redundant GitHub API requests when expanding folders in the explorer.
 */
export function resolveChildrenFromTree(treeEntries = [], cleanPath = '') {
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

/**
 * Fetch root contents (or subfolder contents) for a repository.
 * Demo fixtures are ONLY returned when options.demoMode === true.
 * @param {string} owner
 * @param {string} repo
 * @param {string} defaultBranch
 * @param {string} [path='']
 * @param {object} [options]
 */
export async function getRepoContents(owner, repo, defaultBranch = 'main', path = '', options = {}) {
  const cleanPath = path.replace(/^\/+|\/+$/g, '');
  if (options?.demoMode === true && DEMO_DIRECTORY_CONTENTS[cleanPath]) {
    return { ok: true, data: DEMO_DIRECTORY_CONTENTS[cleanPath], isCacheHit: true };
  }
  if (Array.isArray(options?.treeEntries) && options.treeEntries.length > 0 && !options.treeTruncated) {
    const resolved = resolveChildrenFromTree(options.treeEntries, cleanPath);
    if (resolved.length > 0) {
      return { ok: true, data: resolved, isCacheHit: true };
    }
  }
  const { demoMode: _demoMode, treeEntries: _tree, treeTruncated: _trunc, ...fetchOptions } = options || {};
  const encodedPath = encodePathSegments(cleanPath);
  const endpoint = encodedPath
    ? `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(
        defaultBranch
      )}`
    : `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents?ref=${encodeURIComponent(
        defaultBranch
      )}`;

  return githubFetch(endpoint, fetchOptions);
}

/**
 * Fetch recursive git tree for repository architecture analysis.
 */
export async function getRepoTree(owner, repo, defaultBranch = 'main', options = {}) {
  return githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodePathSegments(
      defaultBranch
    )}?recursive=1`,
    options
  );
}

/**
 * Fetch repository README.
 * @param {string} owner
 * @param {string} repo
 * @param {string} defaultBranch
 * @param {object} [options]
 */
export async function getRepoReadme(owner, repo, defaultBranch = 'main', options = {}) {
  return githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/readme?ref=${encodeURIComponent(
      defaultBranch
    )}`,
    { ...options, asRawText: true }
  );
}

/**
 * Fetch specific manifest content (e.g. package.json) as raw text.
 * @param {string} owner
 * @param {string} repo
 * @param {string} defaultBranch
 * @param {string} manifestPath
 * @param {object} [options]
 */
export async function getManifestContent(owner, repo, defaultBranch = 'main', manifestPath = 'package.json', options = {}) {
  const encodedPath = encodePathSegments(manifestPath);
  return githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(
      defaultBranch
    )}`,
    { ...options, asRawText: true }
  );
}

/**
 * Fetch open issues with specific labels (e.g. "good first issue"), excluding pull requests.
 * Demo fixtures are ONLY returned when demoMode === true.
 * @param {string} owner
 * @param {string} repo
 * @param {object} [options]
 * @param {string} [options.label='good first issue']
 * @param {string} [options.state='open']
 * @param {number} [options.perPage=4]
 * @param {AbortSignal} [options.signal]
 * @param {boolean} [options.demoMode=false]
 */
export async function getRepoIssues(
  owner,
  repo,
  { label = 'good first issue', state = 'open', perPage = 4, signal, demoMode = false, bypassCache = false } = {}
) {
  if (demoMode === true && DEMO_ISSUES) {
    return { ok: true, data: DEMO_ISSUES.slice(0, perPage), isCacheHit: true };
  }
  const fetchCount = Math.min(Math.max(perPage * 2, perPage), 20);
  const query = label
    ? `?labels=${encodeURIComponent(label)}&state=${encodeURIComponent(state)}&per_page=${fetchCount}`
    : `?state=${encodeURIComponent(state)}&per_page=${fetchCount}`;
  const fetchOpts = {
    ...(signal ? { signal } : {}),
    ...(bypassCache ? { bypassCache: true } : {}),
  };
  const res = await githubFetch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues${query}`,
    fetchOpts
  );
  if (res.ok && Array.isArray(res.data)) {
    return {
      ...res,
      data: res.data.filter((item) => !item.pull_request).slice(0, perPage),
    };
  }
  return res;
}

/**
 * Calculates comparative telemetry metrics between two repositories.
 * @param {object} dataA
 * @param {object} dataB
 * @returns {object}
 */
export function calculateComparisonMetrics(dataA, dataB) {
  const starsA = Number(dataA.metadata?.stargazers_count) || 0;
  const starsB = Number(dataB.metadata?.stargazers_count) || 0;
  const starDelta = starsA - starsB;

  const forksA = Number(dataA.metadata?.forks_count) || 0;
  const forksB = Number(dataB.metadata?.forks_count) || 0;

  const issuesA = Number(dataA.metadata?.open_issues_count) || 0;
  const issuesB = Number(dataB.metadata?.open_issues_count) || 0;

  const daysA = Number.isFinite(Number(dataA.pulse?.diffDays)) ? Number(dataA.pulse.diffDays) : 999;
  const daysB = Number.isFinite(Number(dataB.pulse?.diffDays)) ? Number(dataB.pulse.diffDays) : 999;

  const depsA = Number(dataA.depData?.prodCount) || 0;
  const depsB = Number(dataB.depData?.prodCount) || 0;

  return {
    starsA,
    starsB,
    starDelta,
    forksA,
    forksB,
    issuesA,
    issuesB,
    daysA,
    daysB,
    depsA,
    depsB,
    licenseA: dataA.metadata?.license?.spdx_id || 'None',
    licenseB: dataB.metadata?.license?.spdx_id || 'None',
    cadenceA: dataA.pulse?.label || 'ACTIVE',
    cadenceB: dataB.pulse?.label || 'ACTIVE',
    winnerStars: starDelta > 0 ? 'A' : starDelta < 0 ? 'B' : 'TIE',
    winnerVelocity: daysA < daysB ? 'A' : daysA > daysB ? 'B' : 'TIE',
  };
}

/**
 * Generates an executive Markdown benchmark comparison report.
 * @param {object} dataA
 * @param {object} dataB
 * @param {object} metrics
 * @returns {string}
 */
function sanitizeMdCell(val) {
  return String(val ?? '').replace(/[\r\n|]+/g, ' ').trim();
}

export function generateComparisonMarkdown(dataA, dataB, metrics) {
  const repoA = `${dataA.owner}/${dataA.repo}`;
  const repoB = `${dataB.owner}/${dataB.repo}`;

  return `# Repology Radar Dogfight: ${repoA} vs ${repoB}
*Generated at ${new Date().toISOString()} via Repology Control Plane*

## Telemetry Benchmark Matrix
| Metric | ${repoA} | ${repoB} | Advantage |
| :--- | :--- | :--- | :--- |
| **Stars** | ${metrics.starsA.toLocaleString()} | ${metrics.starsB.toLocaleString()} | ${metrics.winnerStars === 'A' ? repoA : metrics.winnerStars === 'B' ? repoB : 'Tie'} |
| **Forks** | ${metrics.forksA.toLocaleString()} | ${metrics.forksB.toLocaleString()} | ${metrics.forksA >= metrics.forksB ? repoA : repoB} |
| **Open Issues** | ${metrics.issuesA.toLocaleString()} | ${metrics.issuesB.toLocaleString()} | ${metrics.issuesA <= metrics.issuesB ? repoA : repoB} |
| **Last Push** | ${metrics.daysA === 0 ? 'Today' : metrics.daysA + 'd ago'} | ${metrics.daysB === 0 ? 'Today' : metrics.daysB + 'd ago'} | ${metrics.winnerVelocity === 'A' ? repoA : metrics.winnerVelocity === 'B' ? repoB : 'Tie'} |
| **Prod Dependencies** | ${metrics.depsA} | ${metrics.depsB} | ${metrics.depsA <= metrics.depsB ? repoA : repoB} |
| **SPDX License** | ${sanitizeMdCell(metrics.licenseA)} | ${sanitizeMdCell(metrics.licenseB)} | — |

## Architecture & Toolchain Comparison
- **${repoA}**: ${sanitizeMdCell(dataA.depData?.signatures?.framework || 'Vanilla')} with ${sanitizeMdCell(dataA.depData?.signatures?.bundler || 'Standard toolchain')}
- **${repoB}**: ${sanitizeMdCell(dataB.depData?.signatures?.framework || 'Vanilla')} with ${sanitizeMdCell(dataB.depData?.signatures?.bundler || 'Standard toolchain')}

---
*Airgapped comparison benchmark. Zero code execution.*`;
}

/**
 * Evaluates repository cadence, maintenance pulse, and license risk.
 * @param {object} metadata
 * @returns {object}
 */
export function calculatePulse(metadata) {
  const pushedDate = metadata.pushed_at ? new Date(metadata.pushed_at) : null;
  const hasValidDate = pushedDate !== null && !isNaN(pushedDate.getTime());
  const diffDays = hasValidDate
    ? Math.max(0, Math.floor((Date.now() - pushedDate.getTime()) / (1000 * 60 * 60 * 24)))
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

  // License classification
  const spdx = (metadata.license?.spdx_id || '').toUpperCase();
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

/**
 * Generates an executive Markdown report suitable for PRs or documentation.
 * @param {object} data
 * @returns {string}
 */
export function generateMarkdownReport(data) {
  const { owner, repo, metadata, defaultBranch, detection, setupGuides, pulse, explainer, envData, depData } = data;
  const featuresMd =
    explainer?.features?.length > 0
      ? `\n### Core Capabilities\n${explainer.features.map((f) => `- ${f}`).join('\n')}\n`
      : '';

  const envMd = envData?.entries?.length > 0
    ? `\n## Configuration & Environment Variables (${envData.fileName})\n` +
      `- **Total Variables:** ${envData.totalCount} (${envData.secretCount} sensitive secrets)\n` +
      envData.entries.slice(0, 15).map((e) => `- \`${e.key}\` [${e.type?.label || 'CONFIG'}]`).join('\n') +
      '\n'
    : '';

  const depsMd = depData?.hasManifest
    ? `\n## Dependency Architecture & Supply Chain\n` +
      `- **Framework Signature:** ${depData.signatures?.framework || 'Vanilla / Standard'}\n` +
      `- **Bundler / Compiler:** ${depData.signatures?.bundler || 'Standard Toolchain'}\n` +
      `- **Test Runner:** ${depData.signatures?.testRunner || 'None declared'}\n` +
      `- **Styling System:** ${depData.signatures?.styling || 'Native CSS / None'}\n` +
      `- **Production Dependencies:** ${depData.prodCount} | **Dev Dependencies:** ${depData.devCount}\n`
    : '';

  const scoreObj = data.beginnerScore || computeBeginnerFriendlinessScore(data);
  const beginnerMd = scoreObj
    ? `\n## Beginner Friendliness Score (${scoreObj.score !== null ? `${scoreObj.score}/${scoreObj.maxScore}` : 'UNAVAILABLE'})\n` +
      `- **Tier:** ${scoreObj.tier} (${scoreObj.evaluatedMax}/${scoreObj.maxScore} points evaluated${
        scoreObj.unavailableMax > 0 ? `, ${scoreObj.unavailableMax} points unavailable/pending` : ''
      })\n` +
      scoreObj.criteria
        .map((c) => `- **${c.label}** [${c.status.toUpperCase()} · ${c.points}/${c.maxPoints}]: ${c.reason}`)
        .join('\n') +
      '\n'
    : '';

  const unavailableSections = [];
  if (data.contentsError) unavailableSections.push(`Root contents (${data.contentsError.message || data.contentsError.kind})`);
  if (data.readmeError) unavailableSections.push(`README (${data.readmeError.message || data.readmeError.kind})`);
  if (data.treeError) unavailableSections.push(`Git tree (${data.treeError.message || data.treeError.kind})`);
  else if (data.treeTruncated) unavailableSections.push('Git tree (truncated by GitHub)');
  if (data.languagesError) unavailableSections.push(`Languages (${data.languagesError.message || data.languagesError.kind})`);
  if (data.manifestError) unavailableSections.push(`Manifest (${data.manifestError.message || data.manifestError.kind})`);
  else if (data.manifestSkippedReason) unavailableSections.push(`Manifest (${data.manifestSkippedReason})`);
  if (data.envError) unavailableSections.push(`Environment template (${data.envError.message || data.envError.kind})`);
  else if (data.envSkippedReason) unavailableSections.push(`Environment template (${data.envSkippedReason})`);

  const sourceLine = data.isDemo
    ? '\n*Data Source: Static offline demo snapshot (illustrative sample data).*'
    : data.isStaleCache
      ? `\n*Data Source: Cached analysis (last fetched ${formatTimestamp(data.fetchedAt)}, stale fallback — live refresh failed). Status may have changed since fetch.*`
      : data.revalidated
        ? `\n*Data Source: Cached analysis (last fetched ${formatTimestamp(data.fetchedAt)}, revalidated via HTTP 304). Status may have changed since fetch.*`
        : data.isCacheHit
          ? `\n*Data Source: Cached analysis (last fetched ${formatTimestamp(data.fetchedAt)} via ${data.cacheSource || 'local cache'}). Status may have changed since fetch.*`
          : `\n*Data Source: Live GitHub REST API (${data.wasRefreshed ? 'manual refresh' : 'fresh fetch'}, ${formatTimestamp(data.fetchedAt)}).*`;

  const caveatLine =
    unavailableSections.length > 0
      ? `\n*Incomplete / Unavailable Sections: ${unavailableSections.join('; ')}.*`
      : '';

  return `# Repology Orientation Telemetry: ${owner}/${repo}
*Generated at ${new Date().toISOString()} via Repology Control Plane*${sourceLine}${caveatLine}

## Executive Summary
- **Repository:** https://github.com/${owner}/${repo}
- **Primary Language:** ${metadata.language || 'Unknown'}
- **Default Branch:** \`${defaultBranch}\`
- **Project Classification:** ${explainer?.projectType?.label || 'General Codebase'}
- **Stars / Forks:** ${metadata.stargazers_count} ⭐ / ${metadata.forks_count} 🍴
- **Velocity Pulse:** ${pulse?.label || 'ACTIVE'} (Last push: ${pulse?.relativePush || 'Recent'})
- **License:** ${metadata.license?.spdx_id || 'None declared'}

## System Mission & Functionality
> ${explainer?.overviewExplanation || explainer?.elevatorPitch || metadata.description || 'Open-source software repository.'}
${featuresMd}
## Codebase Navigation Guide
- **Where to Start Reading:** \`${explainer?.entryPoint?.path || 'README.md'}\` (${explainer?.entryPoint?.reason || 'Primary repository entry point'})

## Ecosystem & Manifest Evidence
- **Detected Ecosystems:** ${detection.ecosystems.join(', ') || 'None recognized'}
- **Detected Manifests:** ${detection.manifests.join(', ') || 'None'}
- **Lockfile / Package Manager:** ${detection.packageManager || (detection.hasConflictingLockfiles ? 'Conflicting lockfiles' : 'None')}
- **CI / Workflows:** ${detection.hasCi ? 'Yes (.github/workflows)' : 'No'}
- **Containerization:** ${detection.hasDocker ? 'Yes (Dockerfile/Compose)' : 'No'}
${envMd}${depsMd}${beginnerMd}
## Source-Backed Setup Guidance
${setupGuides
  .map(
    (g, idx) =>
      `### ${idx + 1}. ${g.title} [${g.confidence.toUpperCase()}]\n` +
      (g.command ? `\`\`\`bash\n${g.command}\n\`\`\`\n` : '') +
      `- **Evidence:** ${g.evidence}\n` +
      (g.note ? `- **Note:** ${g.note}\n` : '')
  )
  .join('\n')}

---
*Zero code execution. Airgapped read-only analysis.*`;
}

/**
 * Generates structured JSON telemetry.
 * @param {object} data
 * @returns {string}
 */
export function generateJsonReport(data) {
  return JSON.stringify(
    {
      version: 'repology-telemetry-v1',
      generatedAt: new Date().toISOString(),
      target: `${data.owner}/${data.repo}`,
      provenance: {
        isCacheHit: Boolean(data.isCacheHit),
        isStaleCache: Boolean(data.isStaleCache),
        wasRefreshed: Boolean(data.wasRefreshed),
        revalidated: Boolean(data.revalidated),
        cacheSource: data.cacheSource || (data.isDemo ? 'demo-snapshot' : data.isCacheHit ? 'local-cache' : 'network'),
        fetchedAt: data.fetchedAt || null,
        isPartial: Boolean(data.isPartial),
        isIncompleteTree: Boolean(data.isIncompleteTree),
        sectionErrors: {
          contentsError: data.contentsError?.message || null,
          readmeError: data.readmeError?.message || null,
          treeError: data.treeError?.message || (data.treeTruncated ? 'Git tree truncated by GitHub' : null),
          languagesError: data.languagesError?.message || null,
          manifestError: data.manifestError?.message || data.manifestSkippedReason || null,
          envError: data.envError?.message || data.envSkippedReason || null,
        },
        liveIssuesConfirmed: Boolean(!data.isDemo && !data.isStaleCache && !data.isCacheHit),
      },
      metadata: data.metadata,
      detection: data.detection,
      setupGuides: data.setupGuides,
      pulse: data.pulse,
      languages: data.languages,
      explainer: data.explainer,
      env: data.envData,
      dependencies: data.depData,
      beginnerScore: data.beginnerScore || computeBeginnerFriendlinessScore(data),
    },
    null,
    2
  );
}

/**
 * Full repository analysis orchestrator.
 * Handles partial failures gracefully.
 *
 * @param {string} owner
 * @param {string} repo
 * @param {(progress: { phase: string, message: string }) => void} [onProgress]
 */
export async function analyzeRepository(owner, repo, onProgress, { signal, mode = 'full', forceRefresh = false } = {}) {
  const userPat = getEphemeralToken();
  const requestAuthGen = getAuthState().generation;
  // Public repository analysis routes through the authenticated backend when no user PAT is configured.
  // When a user supplies an ephemeral PAT in sessionStorage, preserve the direct PAT path unchanged.
  if (!userPat) {
    return fetchServerAnalysis(owner, repo, onProgress, {
      signal,
      mode,
      forceRefresh,
      requestAuthGen,
    });
  }

  const fetchOpts = {
    ...(signal ? { signal } : {}),
    ...(forceRefresh ? { bypassCache: true } : {}),
  };
  const isCompareMode = mode === 'compare';
  onProgress?.({ phase: 'metadata', message: 'Fetching repository details from GitHub...' });

  // 1. Fetch metadata
  const metaRes = await getRepoMetadata(owner, repo, fetchOpts);
  if (!metaRes.ok) {
    let cachedAnalysis = null;
    if (!['private-repo', 'not-found', 'empty-repo'].includes(metaRes.error?.kind)) {
      cachedAnalysis = getCachedAnalysis(owner, repo);
      if (!cachedAnalysis && metaRes.staleFallback?.data && metaRes.staleFallback.data.private !== true) {
        const staleMeta = metaRes.staleFallback.data;
        const staleBranch = staleMeta.default_branch || 'main';
        const staleDetection = detectProject([], staleMeta.language);
        const staleExplainer = explainRepository({
          metadata: staleMeta,
          readmeText: null,
          contents: [],
          packageJsonContent: null,
          treeEntries: [],
          treeTruncated: false,
          detection: staleDetection,
          isEmptyRepo: staleMeta.size === 0,
          owner,
          repo,
          defaultBranch: staleBranch,
        });
        cachedAnalysis = {
          owner,
          repo,
          fullName: `${owner}/${repo}`,
          metadata: staleMeta,
          defaultBranch: staleBranch,
          contents: [],
          contentsError: metaRes.error,
          treeEntries: [],
          treeTruncated: false,
          treeError: metaRes.error,
          isIncompleteTree: staleMeta.size !== 0,
          isEmptyRepo: staleMeta.size === 0,
          ciWorkflowPath: null,
          readmeText: null,
          readmeError: metaRes.error,
          detection: staleDetection,
          setupGuides: [],
          languages: {},
          pulse: calculatePulse(staleMeta),
          explainer: staleExplainer,
          envData: { hasEnvFile: false, fileName: '', entries: [], secretCount: 0, totalCount: 0 },
          depData: scanDependencies(null, {}),
          isPartial: true,
          isCacheHit: true,
          isStaleCache: true,
          wasRefreshed: false,
          revalidated: false,
          cacheSource: 'stale-fallback',
          fetchedAt: metaRes.staleFallback.timestamp || null,
        };
        cachedAnalysis.beginnerScore = computeBeginnerFriendlinessScore(cachedAnalysis);
      } else if (cachedAnalysis) {
        cachedAnalysis = {
          ...cachedAnalysis,
          isStaleCache: true,
          wasRefreshed: false,
          revalidated: false,
          cacheSource: cachedAnalysis.cacheSource || 'stale-fallback',
        };
        cachedAnalysis.beginnerScore = computeBeginnerFriendlinessScore(cachedAnalysis);
      }
    }
    return {
      ok: false,
      error: metaRes.error,
      ...(cachedAnalysis ? { cachedAnalysis } : {}),
    };
  }

  const metadata = metaRes.data;

  // Enforce public-repository-only policy even when a user configures a PAT
  if (metadata?.private === true) {
    return {
      ok: false,
      error: {
        kind: 'private-repo',
        status: 403,
        message:
          'Private repositories are not supported by Repology, even when a Personal Access Token is configured. Only public GitHub repositories can be analyzed.',
        rateLimitReset: null,
        rateLimitRemaining: null,
        resetTimeFormatted: null,
      },
    };
  }

  const defaultBranch = metadata.default_branch || 'main';
  const isCacheHit = Boolean(metaRes.isCacheHit);
  const revalidated = Boolean(metaRes.revalidated);
  const cacheSource = metaRes.cacheSource || (isCacheHit ? 'memory-lru' : 'network');
  const fetchedAt = metaRes.fetchedAt || Date.now();

  onProgress?.({
    phase: 'details',
    message: isCompareMode ? 'Scanning repository README and root files...' : 'Scanning files, source tree, README, and languages...',
  });

  let contents = [];
  let contentsError = null;
  let readmeText = null;
  let readmeError = null;
  let languages = {};
  let languagesError = null;
  let treeEntries = [];
  let treeTruncated = false;
  let treeError = null;

  if (isCompareMode) {
    // Compare mode only consumes metadata, README overview, root manifest detection, and dependencies.
    // Skip redundant /git/trees, /languages, .env*, CI workflow, and entry-source fetches.
    const [contentsSettled, readmeSettled] = await Promise.allSettled([
      getRepoContents(owner, repo, defaultBranch, '', fetchOpts),
      getRepoReadme(owner, repo, defaultBranch, fetchOpts),
    ]);

    if (contentsSettled.status === 'fulfilled' && contentsSettled.value.ok) {
      contents = Array.isArray(contentsSettled.value.data) ? contentsSettled.value.data : [];
    } else if (contentsSettled.status === 'fulfilled') {
      contentsError = contentsSettled.value.error;
    } else {
      contentsError = { kind: 'unknown', message: 'Could not load root directory listing.' };
    }

    if (readmeSettled.status === 'fulfilled' && readmeSettled.value.ok) {
      readmeText = typeof readmeSettled.value.data === 'string' ? readmeSettled.value.data : '';
    } else if (readmeSettled.status === 'fulfilled') {
      readmeError = readmeSettled.value.error;
    } else {
      readmeError = { kind: 'unknown', message: 'Could not load README.' };
    }
  } else {
    // 2. Derive root directory entries from the recursive tree when available instead of paying for a duplicate /contents call.
    const [readmeSettled, languagesSettled, treeSettled] = await Promise.allSettled([
      getRepoReadme(owner, repo, defaultBranch, fetchOpts),
      getRepoLanguages(owner, repo, fetchOpts),
      getRepoTree(owner, repo, defaultBranch, fetchOpts),
    ]);

    if (readmeSettled.status === 'fulfilled' && readmeSettled.value.ok) {
      readmeText = typeof readmeSettled.value.data === 'string' ? readmeSettled.value.data : '';
    } else if (readmeSettled.status === 'fulfilled') {
      readmeError = readmeSettled.value.error;
    } else {
      readmeError = { kind: 'unknown', message: 'Could not load README.' };
    }

    if (languagesSettled.status === 'fulfilled' && languagesSettled.value.ok) {
      languages = languagesSettled.value.data || {};
    } else if (languagesSettled.status === 'fulfilled' && !languagesSettled.value.ok) {
      languagesError = languagesSettled.value.error || { kind: 'unknown', message: 'Could not load repository languages.' };
    } else if (languagesSettled.status === 'rejected') {
      languagesError = { kind: 'unknown', message: 'Could not load repository languages.' };
    }

    let needRootContentsFallback = false;
    if (treeSettled.status === 'fulfilled' && treeSettled.value.ok && Array.isArray(treeSettled.value.data?.tree)) {
      treeEntries = treeSettled.value.data.tree;
      treeTruncated = Boolean(treeSettled.value.data.truncated);
      if (treeEntries.length > 0 && !treeTruncated) {
        contents = resolveChildrenFromTree(treeEntries, '');
      }
      if (contents.length === 0 && (treeTruncated || metadata.size !== 0)) {
        needRootContentsFallback = true;
      }
    } else if (
      treeSettled.status === 'fulfilled' &&
      (treeSettled.value.error?.kind === 'empty-repo' || (metadata.size === 0 && treeSettled.value.error?.status === 409))
    ) {
      contentsError = { kind: 'empty-repo', status: treeSettled.value.error?.status || 409, message: 'Empty repository.' };
    } else if (metadata.size !== 0) {
      treeError =
        treeSettled.status === 'fulfilled'
          ? treeSettled.value.error || { kind: 'unknown', message: 'Could not load recursive repository tree.' }
          : { kind: 'unknown', message: 'Could not load recursive repository tree.' };
      needRootContentsFallback = true;
    }

    if (needRootContentsFallback && !signal?.aborted) {
      const contentsRes = await getRepoContents(owner, repo, defaultBranch, '', fetchOpts);
      if (contentsRes.ok) {
        contents = Array.isArray(contentsRes.data) ? contentsRes.data : [];
        contentsError = null;
      } else {
        contentsError = contentsRes.error;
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

  // 3. Run project detection
  const detection = detectProject(contents, metadata.language);
  const workflowFiles = treeEntries
    .filter((t) => t.type === 'blob' && /^\.github\/workflows\/.+\.ya?ml$/i.test(t.path))
    .map((t) => t.path);
  if (workflowFiles.length > 0) {
    detection.hasCi = true;
    detection.ciWorkflowFiles = workflowFiles;
  }

  const hasQuotaHeadroom = (minRemaining = 4) =>
    !sessionRateLimit.isLimited &&
    (sessionRateLimit.remaining === null || sessionRateLimit.remaining > minRemaining);

  // 4. Inspect package.json (or primary secondary manifest) when present and quota permits
  let packageJsonContent = null;
  let extraManifests = {};
  let manifestError = null;
  let manifestSkippedReason = null;
  if (!isEmptyRepo && detection.manifests.includes('package.json')) {
    if (hasQuotaHeadroom(2)) {
      onProgress?.({ phase: 'manifest', message: 'Inspecting package.json for verified scripts...' });
      const pkgRes = await getManifestContent(owner, repo, defaultBranch, 'package.json', fetchOpts);
      if (pkgRes.ok && typeof pkgRes.data === 'string') {
        packageJsonContent = pkgRes.data;
      } else if (!pkgRes.ok) {
        manifestError = pkgRes.error || { kind: 'unknown', message: 'Could not fetch package.json.' };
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
        onProgress?.({ phase: 'manifest', message: `Inspecting ${secondary.file} manifest...` });
        const secRes = await getManifestContent(owner, repo, defaultBranch, secondary.file, fetchOpts);
        if (secRes.ok && typeof secRes.data === 'string') {
          extraManifests[secondary.key] = secRes.data;
        } else if (!secRes.ok) {
          manifestError = secRes.error || { kind: 'unknown', message: `Could not fetch ${secondary.file}.` };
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
      const reqRes = await getManifestContent(owner, repo, defaultBranch, 'requirements.txt', fetchOpts);
      if (reqRes.ok && typeof reqRes.data === 'string') {
        extraManifests.requirementsTxt = reqRes.data;
      }
    }
  }

  // 5. Scan for configuration templates (.env.example / .env.sample) when not in compare mode and quota permits
  let envData = { hasEnvFile: false, fileName: '', entries: [], secretCount: 0, totalCount: 0 };
  const envCandidate = !isEmptyRepo ? contents.find((c) => ENV_FILE_CANDIDATES.includes(c.name)) : null;
  const envCandidateName = envCandidate?.name || null;
  let envError = null;
  let envSkippedReason = null;
  if (!isCompareMode && envCandidate) {
    if (hasQuotaHeadroom(4)) {
      onProgress?.({ phase: 'env', message: `Decoding configuration template (${envCandidate.name})...` });
      const envRes = await getManifestContent(owner, repo, defaultBranch, envCandidate.name, fetchOpts);
      if (envRes.ok && typeof envRes.data === 'string') {
        envData = parseEnvFile(envRes.data, envCandidate.name);
      } else if (!envRes.ok) {
        envError = envRes.error || { kind: 'unknown', message: `Could not load ${envCandidate.name}.` };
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

  // 6. Inspect primary CI workflow & entry-point source file (budget-gated, skipped in compare mode)
  let ciWorkflow = null;
  let ciError = null;
  let ciSkippedReason = null;
  if (!isCompareMode && !isEmptyRepo && workflowFiles.length > 0) {
    if (hasQuotaHeadroom(6)) {
      const preferredCi = workflowFiles.find((p) => /ci|test|build/i.test(p)) || workflowFiles[0];
      const ciRes = await getManifestContent(owner, repo, defaultBranch, preferredCi, fetchOpts);
      if (ciRes.ok && typeof ciRes.data === 'string') {
        ciWorkflow = { path: preferredCi, content: ciRes.data };
      } else if (!ciRes.ok) {
        ciError = ciRes.error || { kind: 'unknown', message: `Could not read workflow ${preferredCi}.` };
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
      const entryRes = await getManifestContent(owner, repo, defaultBranch, entryCandidate.path, fetchOpts);
      if (entryRes.ok && typeof entryRes.data === 'string') {
        entrySourceText = entryRes.data;
        entrySourcePath = entryCandidate.path;
      }
    }
  }

  // 7. Scan dependencies & supply chain
  const depData = scanDependencies(packageJsonContent, extraManifests);

  // 8. Generate setup guides & pulse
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

  // 9. Generate plain-English functionality explainer, codebase anatomy & source-grounded architecture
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

  const pulse = calculatePulse(metadata);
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
    isCacheHit,
    isDemo: false,
  });

  const resultData = {
    owner,
    repo,
    fullName: `${owner}/${repo}`,
    metadata,
    defaultBranch,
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
    isCacheHit,
    revalidated,
    wasRefreshed: Boolean(forceRefresh),
    cacheSource,
    fetchedAt,
  };

  if (!isCompareMode && !signal?.aborted && requestAuthGen === getAuthState().generation) {
    saveAnalysisSnapshot(resultData, requestAuthGen);
  }

  return {
    ok: true,
    data: resultData,
  };
}
