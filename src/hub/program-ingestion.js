/**
 * Batch 2B Official Program Data Ingestion, Ideas-Page Hydration, Validation & Change Detection.
 * Isomorphic ES module shared between `scripts/refresh-programs.mjs` CLI and deterministic unit tests.
 * Never bypasses robots.txt or access controls, fails closed on empty/invalid payloads, and preserves
 * strict 3-tier verification (`OFFICIALLY_PARTICIPATING`, `ORGANIZATION_REPOSITORY`, `COMMUNITY_DISCOVERY`).
 */

import { sanitizeExternalUrl } from '../core/formatters.js';
import {
  VERIFICATION_STATUS,
  VERIFICATION_STATUS_META,
  deduplicateProgramRepos,
  extractGitHubOrgFromUrl,
  isValidVerificationTimestamp,
  normalizeGitHubRepoUrl,
  validateProgramRepoRecord,
} from './program-verification.js';

export const FRESHNESS_STATES = Object.freeze({
  FRESH: 'fresh',
  STALE: 'stale',
  REFRESH_FAILED: 'refresh-failed',
  NOT_YET_PUBLISHED: 'not-yet-published',
  SOURCE_UNAVAILABLE: 'source-unavailable',
  MANUAL_SNAPSHOT: 'manual-snapshot',
});

export const SOURCE_ACCESS_POLICY = Object.freeze({
  gsoc: Object.freeze({
    programKey: 'gsoc',
    programName: 'Google Summer of Code',
    automatedAllowed: true,
    method: 'official-public-json-api',
    robotsUrl: 'https://summerofcode.withgoogle.com/robots.txt',
    endpoints: Object.freeze({
      program: (year) => `https://summerofcode.withgoogle.com/api/program/${year}/`,
      organizations: (year) => `https://summerofcode.withgoogle.com/api/program/${year}/organizations/`,
      archiveOrganizations: (year) =>
        `https://summerofcode.withgoogle.com/api/archive/programs/${year}/organizations/`,
      archiveProjects: (year) =>
        `https://summerofcode.withgoogle.com/api/archive/programs/${year}/projects/`,
    }),
    notes: 'Public JSON API accessible without credentials; verify milestones and archive availability per year.',
  }),
  gssoc: Object.freeze({
    programKey: 'gssoc',
    programName: 'GirlScript Summer of Code',
    automatedAllowed: false,
    method: 'manual-snapshot-import',
    robotsUrl: 'https://gssoc.girlscript.org/robots.txt',
    blockedReason: 'ROBOTS_DISALLOW_API',
    disallowedPaths: Object.freeze(['/api/', '/_next/', '/private/']),
    officialDirectoryUrl: 'https://gssoc.girlscript.org/projects',
    notes:
      'gssoc.girlscript.org/robots.txt explicitly specifies `Disallow: /api/` for User-Agent: *. Automated API refresh is disabled; use `--program gssoc --import-gssoc <file>` for documented manual snapshot imports.',
  }),
  cncfLfx: Object.freeze({
    programKey: 'cncf-lfx',
    programName: 'CNCF LFX Mentorship',
    automatedAllowed: true,
    method: 'github-public-mentoring-repo',
    robotsUrl: 'https://api.github.com/robots.txt',
    endpoints: Object.freeze({
      termDir: (year, termFolder) =>
        `https://api.github.com/repos/cncf/mentoring/contents/programs/lfx-mentorship/${year}/${termFolder}`,
    }),
    officialDirectoryUrl: 'https://github.com/cncf/mentoring/tree/main/programs/lfx-mentorship',
    notes:
      'Public cncf/mentoring JSON/Markdown repository readable via unauthenticated GitHub REST API (no PAT required). Opt-in CLI refresh preserves verified snapshots on rate-limit/network failures.',
  }),
  fossHack: Object.freeze({
    programKey: 'foss-hack',
    programName: 'FOSS Hack',
    automatedAllowed: false,
    method: 'manual-snapshot-import',
    robotsUrl: 'https://fossunited.org/robots.txt',
    blockedReason: 'ROBOTS_DISALLOW_API',
    disallowedPaths: Object.freeze(['/api/', '/app/', '/desk', '/login']),
    officialDirectoryUrl: 'https://fossunited.org/fosshack/2026/partner-projects',
    notes:
      'fossunited.org/robots.txt specifies `Disallow: /api/` and `Crawl-delay: 5` for User-Agent: *. Automated API polling is disabled; partner project snapshots are maintained manually.',
  }),
});

const GSOC_TAG_TO_LANGUAGE = Object.freeze({
  c: 'C',
  'c++': 'C++',
  cpp: 'C++',
  'c#': 'C#',
  csharp: 'C#',
  dart: 'Dart',
  go: 'Go',
  golang: 'Go',
  java: 'Java',
  javascript: 'JavaScript',
  js: 'JavaScript',
  kotlin: 'Kotlin',
  php: 'PHP',
  python: 'Python',
  ruby: 'Ruby',
  rust: 'Rust',
  swift: 'Swift',
  typescript: 'TypeScript',
  ts: 'TypeScript',
  shell: 'Shell',
  bash: 'Shell',
});

const DEFAULT_FETCH_TIMEOUT_MS = 8000;
const DEFAULT_MAX_API_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_IDEAS_BYTES = 768 * 1024;
const USER_AGENT = 'Repology-Programs-Refresher/1.0 (+https://github.com/parth-thepale/Repology)';

const RESERVED_GITHUB_OWNERS = new Set([
  'about',
  'apps',
  'codespaces',
  'collections',
  'copilot',
  'customer-stories',
  'discussions',
  'enterprise',
  'events',
  'explore',
  'features',
  'issues',
  'join',
  'login',
  'marketplace',
  'notifications',
  'orgs',
  'pricing',
  'pulls',
  'security',
  'settings',
  'signup',
  'site',
  'solutions',
  'sponsors',
  'topics',
  'trending',
  'users',
]);

const PRIVATE_IP_OR_HOST_RE =
  /^(?:localhost|0\.\d+\.\d+\.\d+|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|(?:22[4-9]|23\d|24\d|25[0-5])\.\d+\.\d+\.\d+|\[::1\]|\[?::ffff:.*|\[?fe80:.*|\[?f[cd][0-9a-f]{2}:.*|.*\.local|.*\.internal)$/i;

const MAX_REDIRECT_HOPS = 4;

function isPrivateIpAddress(address) {
  const clean = String(address || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return true;
  if (clean === '::' || clean === '::1') return true;
  if (clean.startsWith('::ffff:')) {
    const mapped = clean.slice(7);
    if (PRIVATE_IP_OR_HOST_RE.test(mapped)) return true;
  }
  if (/^(?:fe80:|fc|fd|ff)/i.test(clean) && clean.includes(':')) return true;
  return PRIVATE_IP_OR_HOST_RE.test(clean);
}

async function resolvePublicHostAddresses(hostname) {
  if (typeof process === 'undefined' || !process.versions?.node) return { ok: true };
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
    return isPrivateIpAddress(hostname) ? { ok: false, reason: 'DISALLOWED_HOST' } : { ok: true };
  }
  try {
    const dns = await import('node:dns/promises');
    const records = await dns.lookup(hostname, { all: true });
    if (!Array.isArray(records) || records.length === 0) return { ok: false, reason: 'DNS_RESOLUTION_FAILED' };
    if (records.some((rec) => isPrivateIpAddress(rec.address))) {
      return { ok: false, reason: 'DISALLOWED_HOST' };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'DNS_RESOLUTION_FAILED' };
  }
}

async function readBoundedText(res, maxBytes) {
  const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const decoder = typeof TextDecoder === 'function' ? new TextDecoder('utf-8') : null;
    const chunks = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return { tooLarge: true, text: '' };
      }
      chunks.push(decoder ? decoder.decode(value, { stream: true }) : String(value));
    }
    if (decoder) chunks.push(decoder.decode());
    return { tooLarge: false, text: chunks.join('') };
  }
  const text = await res.text();
  const byteLength = encoder ? encoder.encode(text).length : text.length;
  if (byteLength > maxBytes) return { tooLarge: true, text: '' };
  return { tooLarge: false, text };
}

const GENERIC_BOILERPLATE_TEXT_RE =
  /\b(?:sponsor|funding|donate|patreon|login|sign\s*in|register|terms of service|privacy policy|cookie policy|twitter|mastodon|discord|slack|youtube|social media)\b/i;

const PROJECT_EVIDENCE_CONTEXT_RE =
  /\b(?:gsoc|summer of code|project\s*idea|ideas\s*list|expected\s*outcome|deliverable|prerequisite|mentor|difficulty|hours|target\s*repo|repository|codebase|issue|proposal)\b/i;

/**
 * Validates that a remote HTTP(S) URL is safe for server-side/CLI retrieval (no SSRF hosts, no creds).
 */
export function validateSafeFetchUrl(rawUrl, { requireHttps = false } = {}) {
  const safe = sanitizeExternalUrl(rawUrl, '');
  if (!safe || safe.length > 1024) {
    return { ok: false, url: null, reason: 'INVALID_OR_UNSAFE_URL' };
  }
  try {
    const parsed = new URL(safe);
    if (requireHttps && parsed.protocol !== 'https:') {
      return { ok: false, url: null, reason: 'HTTPS_REQUIRED' };
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, url: null, reason: 'UNSUPPORTED_PROTOCOL' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, url: null, reason: 'CREDENTIALS_DISALLOWED' };
    }
    if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
      return { ok: false, url: null, reason: 'NON_STANDARD_PORT' };
    }
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (!host || !host.includes('.') || PRIVATE_IP_OR_HOST_RE.test(host)) {
      return { ok: false, url: null, reason: 'DISALLOWED_HOST' };
    }
    return { ok: true, url: parsed.toString(), reason: null };
  } catch {
    return { ok: false, url: null, reason: 'INVALID_URL' };
  }
}

/**
 * Parses `robots.txt` directives conservatively for `User-Agent: *` and `Repology-Programs-Refresher`.
 */
export function parseRobotsTxt(rawText = '') {
  const lines = String(rawText || '').split(/\r?\n/);
  const rules = [];
  let activeForOurBot = false;
  let sawRuleInGroup = false;

  for (const rawLine of lines) {
    const clean = rawLine.replace(/#.*$/, '').trim();
    if (!clean) {
      activeForOurBot = false;
      sawRuleInGroup = false;
      continue;
    }
    const colon = clean.indexOf(':');
    if (colon <= 0) continue;
    const key = clean.slice(0, colon).trim().toLowerCase();
    const val = clean.slice(colon + 1).trim();

    if (key === 'user-agent') {
      if (sawRuleInGroup) {
        activeForOurBot = false;
        sawRuleInGroup = false;
      }
      const ua = val.toLowerCase();
      if (ua === '*' || ua.includes('repology')) {
        activeForOurBot = true;
      }
    } else if ((key === 'disallow' || key === 'allow') && activeForOurBot) {
      sawRuleInGroup = true;
      if (!val) continue;
      rules.push({ type: key, path: val });
    }
  }
  return rules;
}

/**
 * Evaluates longest-prefix Allow/Disallow match against a URL path.
 */
export function isUrlAllowedByRobots(rawUrl, rules = []) {
  if (!Array.isArray(rules) || rules.length === 0) return true;
  let pathname = '/';
  try {
    pathname = new URL(rawUrl).pathname || '/';
  } catch {
    return false;
  }

  let bestMatch = null;
  for (const rule of rules) {
    const pattern = String(rule?.path || '');
    if (!pattern) continue;
    const prefix = pattern.split('*')[0].replace(/\$$/, '');
    if (prefix && pathname.startsWith(prefix)) {
      if (!bestMatch || pattern.length > bestMatch.patternLen) {
        bestMatch = { type: rule.type, patternLen: pattern.length };
      } else if (pattern.length === bestMatch.patternLen && rule.type === 'allow') {
        bestMatch = { type: 'allow', patternLen: pattern.length };
      }
    }
  }
  return !bestMatch || bestMatch.type !== 'disallow';
}

/**
 * Bounded fetch helper with timeout, max byte limit, and conditional ETag/Last-Modified support.
 */
export async function fetchBoundedResource(
  rawUrl,
  {
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_API_BYTES,
    requireHttps = false,
    headers = {},
    expectedTypes = [],
    maxRedirects = MAX_REDIRECT_HOPS,
    validateRedirectTarget = null,
    resolveDns = fetchImpl === globalThis.fetch,
  } = {}
) {
  let currentUrl = rawUrl;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const urlCheck = validateSafeFetchUrl(currentUrl, { requireHttps });
      if (!urlCheck.ok) {
        return {
          ok: false,
          status: 0,
          errorCode: hop > 0 ? 'UNSAFE_REDIRECT' : urlCheck.reason,
          error: hop > 0 ? `Redirected to disallowed target (${urlCheck.reason})` : `Unsafe URL: ${currentUrl}`,
          text: '',
          etag: null,
          lastModified: null,
        };
      }
      currentUrl = urlCheck.url;

      if (resolveDns) {
        const host = new URL(currentUrl).hostname.toLowerCase().replace(/\.+$/, '');
        const dnsCheck = await resolvePublicHostAddresses(host);
        if (!dnsCheck.ok) {
          return {
            ok: false,
            status: 0,
            errorCode: hop > 0 ? 'UNSAFE_REDIRECT' : dnsCheck.reason,
            error: `Blocked host ${host} (${dnsCheck.reason})`,
            text: '',
            etag: null,
            lastModified: null,
          };
        }
      }

      if (hop > 0 && typeof validateRedirectTarget === 'function') {
        const hopAllowed = await validateRedirectTarget(currentUrl);
        if (!hopAllowed || hopAllowed.allowed === false) {
          return {
            ok: false,
            status: 0,
            errorCode: hopAllowed?.reason || 'UNSAFE_REDIRECT',
            error: `Redirect target blocked (${hopAllowed?.reason || 'UNSAFE_REDIRECT'})`,
            text: '',
            etag: null,
            lastModified: null,
          };
        }
      }

      const res = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          ...headers,
        },
      });

      if (res.status >= 300 && res.status < 400 && res.status !== 304) {
        const location = res.headers?.get?.('location') || '';
        res.body?.cancel?.().catch?.(() => {});
        if (!location || hop >= maxRedirects) {
          return {
            ok: false,
            status: res.status,
            errorCode: location ? 'TOO_MANY_REDIRECTS' : 'INVALID_REDIRECT',
            error: location ? `Exceeded max redirects (${maxRedirects})` : `Redirect missing Location header`,
            text: '',
            etag: null,
            lastModified: null,
          };
        }
        try {
          currentUrl = new URL(location, currentUrl).toString();
        } catch {
          return { ok: false, status: res.status, errorCode: 'UNSAFE_REDIRECT', error: 'Invalid redirect Location', text: '' };
        }
        continue;
      }

      if (res.status === 304) {
        return {
          ok: true,
          notModified: true,
          status: 304,
          url: currentUrl,
          text: '',
          etag: res.headers?.get?.('etag') || null,
          lastModified: res.headers?.get?.('last-modified') || null,
        };
      }

      if (!res.ok) {
        res.body?.cancel?.().catch?.(() => {});
        const code =
          res.status === 401 || res.status === 403
            ? 'HTTP_UNAUTHORIZED'
            : res.status === 404
              ? 'HTTP_NOT_FOUND'
              : res.status === 429
                ? 'HTTP_RATE_LIMITED'
                : 'HTTP_ERROR';
        return {
          ok: false,
          status: res.status,
          errorCode: code,
          error: `HTTP ${res.status} from ${currentUrl}`,
          text: '',
          etag: res.headers?.get?.('etag') || null,
          lastModified: res.headers?.get?.('last-modified') || null,
        };
      }

      const finalUrl = res.url ? sanitizeExternalUrl(res.url, '') : currentUrl;
      if (finalUrl && !validateSafeFetchUrl(finalUrl, { requireHttps }).ok) {
        res.body?.cancel?.().catch?.(() => {});
        return { ok: false, status: res.status, errorCode: 'UNSAFE_REDIRECT', error: 'Redirected to disallowed target', text: '' };
      }

      const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
      if (expectedTypes.length > 0 && contentType) {
        const typeOk = expectedTypes.some((t) => contentType.includes(t));
        if (!typeOk) {
          res.body?.cancel?.().catch?.(() => {});
          return {
            ok: false,
            status: res.status,
            errorCode: 'UNEXPECTED_CONTENT_TYPE',
            error: `Unexpected content-type "${contentType}"`,
            text: '',
          };
        }
      }

      const lenHeader = Number(res.headers?.get?.('content-length') || 0);
      if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
        res.body?.cancel?.().catch?.(() => {});
        return {
          ok: false,
          status: res.status,
          errorCode: 'RESPONSE_TOO_LARGE',
          error: `Content-Length ${lenHeader} exceeds maxBytes ${maxBytes}`,
          text: '',
        };
      }

      const bodyRead = await readBoundedText(res, maxBytes);
      if (bodyRead.tooLarge) {
        return {
          ok: false,
          status: res.status,
          errorCode: 'RESPONSE_TOO_LARGE',
          error: `Body exceeds maxBytes ${maxBytes}`,
          text: '',
        };
      }

      return {
        ok: true,
        notModified: false,
        status: res.status,
        url: currentUrl,
        text: bodyRead.text,
        contentType,
        etag: res.headers?.get?.('etag') || null,
        lastModified: res.headers?.get?.('last-modified') || null,
      };
    }
    return { ok: false, status: 0, errorCode: 'TOO_MANY_REDIRECTS', error: `Exceeded max redirects (${maxRedirects})`, text: '' };
  } catch (err) {
    const isAbort = err?.name === 'AbortError' || /abort|timeout/i.test(String(err?.message || ''));
    return {
      ok: false,
      status: 0,
      errorCode: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
      error: isAbort ? `Timeout after ${timeoutMs}ms fetching ${currentUrl}` : String(err?.message || 'Network failure'),
      text: '',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches and caches `<origin>/robots.txt` before accessing a host's URLs.
 */
export async function checkRemoteAccessPermission(
  rawUrl,
  { fetchImpl = globalThis.fetch, robotsCache = new Map(), timeoutMs = 4000, requireHttps = false } = {}
) {
  const safe = validateSafeFetchUrl(rawUrl, { requireHttps });
  if (!safe.ok) return { allowed: false, reason: safe.reason };

  const origin = new URL(safe.url).origin;
  if (!robotsCache.has(origin)) {
    const robotsRes = await fetchBoundedResource(`${origin}/robots.txt`, {
      fetchImpl,
      timeoutMs,
      maxBytes: 128 * 1024,
      requireHttps,
    });
    // Fail closed per RFC 9309: only explicit 404/410 means "no robots.txt" (allow).
    if (robotsRes.ok && !robotsRes.notModified) {
      robotsCache.set(origin, { unavailable: false, rules: parseRobotsTxt(robotsRes.text) });
    } else if (robotsRes.status === 404 || robotsRes.status === 410) {
      robotsCache.set(origin, { unavailable: false, rules: [] });
    } else {
      robotsCache.set(origin, { unavailable: true, rules: [] });
    }
  }

  const cached = robotsCache.get(origin);
  if (!cached || cached.unavailable) {
    return { allowed: false, reason: 'ROBOTS_UNAVAILABLE', robotsUrl: `${origin}/robots.txt` };
  }
  const rules = Array.isArray(cached) ? cached : cached.rules || [];
  const allowed = isUrlAllowedByRobots(safe.url, rules);
  return {
    allowed,
    reason: allowed ? null : 'ROBOTS_DISALLOWED',
    robotsUrl: `${origin}/robots.txt`,
  };
}

function mapTechTagsToLanguages(tags = []) {
  const out = [];
  const seen = new Set();
  for (const tag of Array.isArray(tags) ? tags : []) {
    const mapped = GSOC_TAG_TO_LANGUAGE[String(tag || '').trim().toLowerCase()];
    if (mapped && !seen.has(mapped)) {
      seen.add(mapped);
      out.push(mapped);
    }
  }
  return out;
}

/**
 * Extracts GitHub repository links conservatively from official ideas page HTML/text.
 * Only assigns `OFFICIALLY_PARTICIPATING` when the anchor or surrounding project entry
 * explicitly establishes program/project participation for the organization.
 */
export function extractGitHubReposFromIdeasHtml(
  html = '',
  { ideasUrl = '', organizationName = '', githubOrg = null, programName = 'Google Summer of Code', programYear = 2026, lastVerified = '' } = {}
) {
  const rawHtml = String(html || '')
    .replace(/<(?:header|nav|footer)\b[\s\S]*?<\/(?:header|nav|footer)>/gi, ' ');
  const cleanSourceUrl = sanitizeExternalUrl(ideasUrl, '');
  if (!cleanSourceUrl || !organizationName || !isValidVerificationTimestamp(lastVerified)) {
    return { confirmedRepos: [], orgRepos: [], manualReviewRecords: [] };
  }

  const candidates = [];
  const anchorRe = /<a\b[^>]*href\s*=\s*["'](https?:\/\/(?:www\.)?github\.com\/[^"'#\s<>]+(?:#[^"']*)?)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorRe.exec(rawHtml)) !== null) {
    const rawHref = match[1];
    const linkText = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const rawStart = Math.max(0, match.index - 220);
    const rawEnd = Math.min(rawHtml.length, match.index + match[0].length + 220);
    const beforeBoundary = rawHtml.slice(rawStart, match.index).replace(/^[\s\S]*<\/(?:section|article|div|li|p)>/i, '');
    const afterBoundary = rawHtml.slice(match.index + match[0].length, rawEnd).replace(/<\/(?:section|article|div|li|p)>[\s\S]*$/i, '');
    const surrounding = `${beforeBoundary} ${linkText} ${afterBoundary}`
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    candidates.push({ rawHref, linkText, surrounding });
  }

  // Also support markdown-formatted links when organizations host ideas lists on raw `.md` files
  const mdLinkRe = /\[([^\]]{1,120})\]\((https?:\/\/(?:www\.)?github\.com\/[^)\s]+)\)/gi;
  while ((match = mdLinkRe.exec(rawHtml)) !== null) {
    const linkText = match[1].replace(/\s+/g, ' ').trim();
    const rawHref = match[2];
    const start = Math.max(0, match.index - 220);
    const end = Math.min(rawHtml.length, match.index + match[0].length + 220);
    const surrounding = rawHtml.slice(start, end).replace(/\s+/g, ' ').trim();
    candidates.push({ rawHref, linkText, surrounding });
  }

  const pageSignalsGSoC = new RegExp(`(?:gsoc|summer of code|google summer of code|ideas|${programYear})`, 'i').test(
    rawHtml.slice(0, 8000)
  );

  const confirmedCandidates = [];
  const orgCandidates = [];
  const manualReviewRecords = [];
  const seenUrls = new Set();

  const normalizedOrgOwner = githubOrg ? githubOrg.toLowerCase() : null;

  for (const c of candidates) {
    const parsedRepo = normalizeGitHubRepoUrl(c.rawHref.split('#')[0], { allowSubpaths: true });
    if (!parsedRepo) continue;
    const canonicalLower = parsedRepo.repositoryUrl.toLowerCase();
    if (seenUrls.has(canonicalLower)) continue;
    seenUrls.add(canonicalLower);

    const isBoilerplate = GENERIC_BOILERPLATE_TEXT_RE.test(c.linkText);
    if (isBoilerplate) continue;

    const ownerLower = parsedRepo.owner.toLowerCase();
    if (RESERVED_GITHUB_OWNERS.has(ownerLower)) continue;
    const ownerMatchesOrg = Boolean(normalizedOrgOwner && ownerLower === normalizedOrgOwner);
    const hasEntryEvidence =
      PROJECT_EVIDENCE_CONTEXT_RE.test(c.surrounding) ||
      (pageSignalsGSoC && new RegExp(parsedRepo.repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(c.linkText));

    if (ownerMatchesOrg && hasEntryEvidence) {
      const validated = validateProgramRepoRecord(
        {
          programName,
          programYear,
          organizationName,
          fullName: parsedRepo.fullName,
          repositoryUrl: parsedRepo.repositoryUrl,
          officialSourceUrl: cleanSourceUrl,
          verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
          lastVerified,
          evidenceNote: `Extracted from official ${programYear} ideas page entry: "${c.linkText || parsedRepo.fullName}".`,
        },
        { expectedProgramName: programName, expectedProgramYear: programYear }
      );
      if (validated.ok) confirmedCandidates.push(validated.record);
    } else if (ownerMatchesOrg) {
      const validated = validateProgramRepoRecord(
        {
          programName,
          programYear,
          organizationName,
          fullName: parsedRepo.fullName,
          repositoryUrl: parsedRepo.repositoryUrl,
          officialSourceUrl: cleanSourceUrl,
          verificationStatus: VERIFICATION_STATUS.ORGANIZATION_REPOSITORY,
          lastVerified,
          evidenceNote: `Owned by ${organizationName} and referenced on ideas page without confirmed project-level participation.`,
        },
        { expectedProgramName: programName, expectedProgramYear: programYear }
      );
      if (validated.ok) orgCandidates.push(validated.record);
    } else if (hasEntryEvidence) {
      manualReviewRecords.push({
        programName,
        programYear,
        organizationName,
        repositoryUrl: parsedRepo.repositoryUrl,
        officialSourceUrl: cleanSourceUrl,
        reason: 'THIRD_PARTY_OWNER_ON_IDEAS_PAGE',
        linkText: c.linkText,
      });
    }
  }

  return {
    confirmedRepos: deduplicateProgramRepos(confirmedCandidates, {
      expectedProgramName: programName,
      expectedProgramYear: programYear,
    }),
    orgRepos: deduplicateProgramRepos(orgCandidates, {
      expectedProgramName: programName,
      expectedProgramYear: programYear,
    }),
    manualReviewRecords,
  };
}

/**
 * Fetches and conservatively extracts GitHub repository links from a single GSoC org's ideas page.
 */
export async function hydrateGSoCOrgFromIdeasPage(
  org,
  {
    year,
    verifiedDate,
    fetchImpl = globalThis.fetch,
    robotsCache = new Map(),
    timeoutMs = 6000,
    maxBytes = DEFAULT_MAX_IDEAS_BYTES,
  } = {}
) {
  if (!org?.ideasUrl) {
    return { attempted: false, ok: true, confirmedRepos: [], orgRepos: [], manualReviewRecords: [] };
  }

  const perm = await checkRemoteAccessPermission(org.ideasUrl, { fetchImpl, robotsCache, requireHttps: true });
  if (!perm.allowed) {
    return {
      attempted: true,
      ok: false,
      errorCode: perm.reason || 'ROBOTS_DISALLOWED',
      url: org.ideasUrl,
      confirmedRepos: [],
      orgRepos: [],
      manualReviewRecords: [],
    };
  }

  const res = await fetchBoundedResource(org.ideasUrl, {
    fetchImpl,
    timeoutMs,
    maxBytes,
    requireHttps: true,
    expectedTypes: ['text/html', 'text/plain', 'text/markdown', 'application/xhtml'],
    validateRedirectTarget: (nextUrl) =>
      checkRemoteAccessPermission(nextUrl, { fetchImpl, robotsCache, requireHttps: true }),
  });
  if (!res.ok) {
    return {
      attempted: true,
      ok: false,
      errorCode: res.errorCode,
      error: res.error,
      url: org.ideasUrl,
      confirmedRepos: [],
      orgRepos: [],
      manualReviewRecords: [],
    };
  }

  const extracted = extractGitHubReposFromIdeasHtml(res.text, {
    ideasUrl: org.ideasUrl,
    organizationName: org.name,
    githubOrg: org.githubOrg,
    programName: 'Google Summer of Code',
    programYear: year,
    lastVerified: verifiedDate,
  });

  return {
    attempted: true,
    ok: true,
    url: org.ideasUrl,
    ...extracted,
  };
}

/**
 * Normalizes and validates raw GSoC API `/organizations/` + `/archive/programs/<year>/` payloads.
 */
export async function ingestGSoCYear({
  year,
  fetchImpl = globalThis.fetch,
  hydrateIdeas = false,
  maxIdeasPages = 20,
  existingOrgs = [],
  existingMeta = {},
  nowFn = () => Date.now(),
  robotsCache = new Map(),
  etagMap = {},
} = {}) {
  const numYear = Number(year);
  const hasExistingOrgs = Array.isArray(existingOrgs) && existingOrgs.length > 0;
  const failureFreshnessState = hasExistingOrgs
    ? FRESHNESS_STATES.REFRESH_FAILED
    : FRESHNESS_STATES.SOURCE_UNAVAILABLE;

  if (!Number.isInteger(numYear) || numYear < 2016 || numYear > 2100) {
    return {
      ok: false,
      programId: `gsoc-${year}`,
      programKey: 'gsoc',
      programYear: numYear || 0,
      organizations: existingOrgs,
      failedSources: [{ sourceId: 'gsoc-program', url: '', reason: 'INVALID_PROGRAM_YEAR' }],
      manualReviewRecords: [],
      freshness: {
        ...existingMeta,
        freshnessState: failureFreshnessState,
        lastRefreshError: `Invalid GSoC year: ${year}`,
      },
    };
  }

  const nowMs = nowFn();
  const nowIso = new Date(nowMs).toISOString();
  const todayStr = nowIso.slice(0, 10);
  const programId = `gsoc-${numYear}`;
  const failedSources = [];
  const manualReviewRecords = [];
  const nextEtags = { ...etagMap };

  const programUrl = SOURCE_ACCESS_POLICY.gsoc.endpoints.program(numYear);
  const orgsUrl = SOURCE_ACCESS_POLICY.gsoc.endpoints.organizations(numYear);
  const archiveOrgsUrl = SOURCE_ACCESS_POLICY.gsoc.endpoints.archiveOrganizations(numYear);
  const archiveProjectsUrl = SOURCE_ACCESS_POLICY.gsoc.endpoints.archiveProjects(numYear);

  // 1. Fetch official program metadata
  const progRes = await fetchBoundedResource(programUrl, {
    fetchImpl,
    expectedTypes: ['application/json'],
  });
  if (!progRes.ok) {
    failedSources.push({ sourceId: 'gsoc-program', url: programUrl, reason: progRes.errorCode, error: progRes.error });
    return {
      ok: false,
      abortedRemovalDueToFailure: true,
      programId,
      programKey: 'gsoc',
      programYear: numYear,
      organizations: existingOrgs,
      failedSources,
      manualReviewRecords,
      etagMap: nextEtags,
      freshness: {
        ...existingMeta,
        programId,
        programName: 'Google Summer of Code',
        programYear: numYear,
        ingestionMode: 'automated',
        automatedRefreshAvailable: true,
        freshnessState: failureFreshnessState,
        lastRefreshAttempt: nowIso,
        lastRefreshError: progRes.error || progRes.errorCode,
      },
    };
  }

  let progMeta;
  try {
    progMeta = JSON.parse(progRes.text);
  } catch {
    failedSources.push({ sourceId: 'gsoc-program', url: programUrl, reason: 'INVALID_JSON' });
    return {
      ok: false,
      abortedRemovalDueToFailure: true,
      programId,
      programKey: 'gsoc',
      programYear: numYear,
      organizations: existingOrgs,
      failedSources,
      manualReviewRecords,
      etagMap: nextEtags,
      freshness: {
        ...existingMeta,
        programId,
        programName: 'Google Summer of Code',
        programYear: numYear,
        ingestionMode: 'automated',
        automatedRefreshAvailable: true,
        freshnessState: failureFreshnessState,
        lastRefreshAttempt: nowIso,
        lastRefreshError: 'Invalid JSON from official GSoC program endpoint.',
      },
    };
  }

  if (!progMeta || typeof progMeta !== 'object' || Array.isArray(progMeta) || !progMeta.slug) {
    failedSources.push({ sourceId: 'gsoc-program', url: programUrl, reason: 'INVALID_SCHEMA' });
    return {
      ok: false,
      abortedRemovalDueToFailure: true,
      programId,
      programKey: 'gsoc',
      programYear: numYear,
      organizations: existingOrgs,
      failedSources,
      manualReviewRecords,
      etagMap: nextEtags,
      freshness: {
        ...existingMeta,
        programId,
        programName: 'Google Summer of Code',
        programYear: numYear,
        ingestionMode: 'automated',
        automatedRefreshAvailable: true,
        freshnessState: failureFreshnessState,
        lastRefreshAttempt: nowIso,
        lastRefreshError: 'Unexpected schema from official GSoC program endpoint.',
      },
    };
  }

  const milestones = Array.isArray(progMeta.milestones) ? progMeta.milestones : [];
  const announceMilestone = milestones.find((m) => m?.name === 'org_announce_public');
  const orgAnnounceMs = Date.parse(announceMilestone?.datetime || '');
  const orgsExpectedPublished =
    progMeta.phase === 'program_archived' ||
    (Number.isFinite(orgAnnounceMs) && nowMs >= orgAnnounceMs);

  // 2. Fetch active program organizations list
  const orgsHeaders = nextEtags[orgsUrl] ? { 'If-None-Match': nextEtags[orgsUrl] } : {};
  const orgsRes = await fetchBoundedResource(orgsUrl, {
    fetchImpl,
    headers: orgsHeaders,
    expectedTypes: ['application/json'],
  });
  if (orgsRes.etag) nextEtags[orgsUrl] = orgsRes.etag;

  if (!orgsRes.ok) {
    failedSources.push({ sourceId: 'gsoc-organizations', url: orgsUrl, reason: orgsRes.errorCode, error: orgsRes.error });
    return {
      ok: false,
      abortedRemovalDueToFailure: true,
      programId,
      programKey: 'gsoc',
      programYear: numYear,
      organizations: existingOrgs,
      failedSources,
      manualReviewRecords,
      etagMap: nextEtags,
      freshness: {
        ...existingMeta,
        programId,
        programName: 'Google Summer of Code',
        programYear: numYear,
        ingestionMode: 'automated',
        automatedRefreshAvailable: true,
        freshnessState: failureFreshnessState,
        lastRefreshAttempt: nowIso,
        lastRefreshError: orgsRes.error || orgsRes.errorCode,
      },
    };
  }

  let programOrgsRaw = null;
  if (orgsRes.notModified) {
    programOrgsRaw = [];
  } else {
    try {
      programOrgsRaw = JSON.parse(orgsRes.text);
    } catch {
      failedSources.push({ sourceId: 'gsoc-organizations', url: orgsUrl, reason: 'INVALID_JSON' });
      return {
        ok: false,
        abortedRemovalDueToFailure: true,
        programId,
        programKey: 'gsoc',
        programYear: numYear,
        organizations: existingOrgs,
        failedSources,
        manualReviewRecords,
        etagMap: nextEtags,
        freshness: {
          ...existingMeta,
          programId,
          freshnessState: failureFreshnessState,
          lastRefreshAttempt: nowIso,
          lastRefreshError: 'Invalid JSON from GSoC organizations endpoint.',
        },
      };
    }
    if (!Array.isArray(programOrgsRaw)) {
      failedSources.push({ sourceId: 'gsoc-organizations', url: orgsUrl, reason: 'INVALID_SCHEMA' });
      return {
        ok: false,
        abortedRemovalDueToFailure: true,
        programId,
        programKey: 'gsoc',
        programYear: numYear,
        organizations: existingOrgs,
        failedSources,
        manualReviewRecords,
        etagMap: nextEtags,
        freshness: {
          ...existingMeta,
          programId,
          freshnessState: failureFreshnessState,
          lastRefreshAttempt: nowIso,
          lastRefreshError: 'Organizations endpoint must return a JSON array.',
        },
      };
    }
  }

  if (orgsRes.notModified && hasExistingOrgs) {
    return {
      ok: true,
      notModified: true,
      abortedRemovalDueToFailure: false,
      programId,
      programKey: 'gsoc',
      programYear: numYear,
      organizations: existingOrgs,
      failedSources: [],
      manualReviewRecords,
      etagMap: nextEtags,
      freshness: {
        ...existingMeta,
        programId,
        freshnessState: FRESHNESS_STATES.FRESH,
        lastSourceFetch: nowIso,
        lastRefreshAttempt: nowIso,
        lastRefreshError: null,
      },
    };
  }

  // Handle unpublished upcoming year honestly vs empty upstream outage
  if (programOrgsRaw.length === 0) {
    if (!orgsExpectedPublished && !hasExistingOrgs) {
      const announceDateLabel = announceMilestone?.datetime ? announceMilestone.datetime.slice(0, 10) : null;
      return {
        ok: true,
        notModified: Boolean(orgsRes.notModified),
        abortedRemovalDueToFailure: false,
        programId,
        programKey: 'gsoc',
        programYear: numYear,
        organizations: [],
        failedSources: [],
        manualReviewRecords,
        etagMap: nextEtags,
        freshness: {
          ...existingMeta,
          programId,
          programName: 'Google Summer of Code',
          programYear: numYear,
          ingestionMode: 'automated',
          automatedRefreshAvailable: true,
          freshnessState: FRESHNESS_STATES.NOT_YET_PUBLISHED,
          lastSourceFetch: nowIso,
          lastSnapshotRefresh: existingMeta?.lastSnapshotRefresh || null,
          lastRefreshAttempt: nowIso,
          lastVerified: existingMeta?.lastVerified || todayStr,
          lastRefreshError: null,
          sourceUrls: [programUrl, orgsUrl],
          statusNote: announceDateLabel
            ? `Official GSoC ${numYear} organizations have not yet been published (phase: ${progMeta.phase}; official announcement: ${announceDateLabel}).`
            : `Official GSoC ${numYear} organizations have not yet been published (phase: ${progMeta.phase}).`,
        },
      };
    }

    // Fail closed if existing organizations exist or org_announce_public has already passed
    failedSources.push({ sourceId: 'gsoc-organizations', url: orgsUrl, reason: 'UNEXPECTED_EMPTY_DIRECTORY' });
    return {
      ok: false,
      abortedRemovalDueToFailure: true,
      programId,
      programKey: 'gsoc',
      programYear: numYear,
      organizations: existingOrgs,
      failedSources,
      manualReviewRecords,
      etagMap: nextEtags,
      freshness: {
        ...existingMeta,
        programId,
        freshnessState: failureFreshnessState,
        lastRefreshAttempt: nowIso,
        lastRefreshError: `Upstream returned empty organization array for GSoC ${numYear}; preserved existing snapshot.`,
      },
    };
  }

  // 3. Optionally fetch archive organizations & archive projects (expected for archived cycles; 404 is benign for pre-archive years)
  let archiveOrgsRaw = [];
  let archiveProjectsRaw = [];
  let archivePartialFailure = false;

  const archOrgsRes = await fetchBoundedResource(archiveOrgsUrl, { fetchImpl, expectedTypes: ['application/json'] });
  if (archOrgsRes.ok && !archOrgsRes.notModified) {
    try {
      const parsed = JSON.parse(archOrgsRes.text);
      if (Array.isArray(parsed)) archiveOrgsRaw = parsed;
      else archivePartialFailure = true;
    } catch {
      archivePartialFailure = true;
    }
  } else if (archOrgsRes.errorCode !== 'HTTP_NOT_FOUND') {
    archivePartialFailure = true;
    failedSources.push({
      sourceId: 'gsoc-archive-orgs',
      url: archiveOrgsUrl,
      reason: archOrgsRes.errorCode,
      error: archOrgsRes.error,
    });
  }

  const archProjRes = await fetchBoundedResource(archiveProjectsUrl, {
    fetchImpl,
    expectedTypes: ['application/json'],
  });
  if (archProjRes.ok && !archProjRes.notModified) {
    try {
      const parsed = JSON.parse(archProjRes.text);
      if (Array.isArray(parsed)) archiveProjectsRaw = parsed;
      else archivePartialFailure = true;
    } catch {
      archivePartialFailure = true;
    }
  } else if (archProjRes.errorCode !== 'HTTP_NOT_FOUND') {
    archivePartialFailure = true;
    failedSources.push({
      sourceId: 'gsoc-archive-projects',
      url: archiveProjectsUrl,
      reason: archProjRes.errorCode,
      error: archProjRes.error,
    });
  }

  // Build org map merging active directory + archive metadata
  const existingOrgById = new Map((Array.isArray(existingOrgs) ? existingOrgs : []).map((o) => [o.id, o]));
  const archOrgBySlug = new Map(archiveOrgsRaw.filter((o) => o?.slug).map((o) => [o.slug, o]));
  const mergedRawOrgs = new Map();

  for (const org of programOrgsRaw) {
    if (!org?.slug || !org?.name) continue;
    mergedRawOrgs.set(org.slug, { ...org, fromProgramApi: true });
  }
  for (const arch of archiveOrgsRaw) {
    if (!arch?.slug || !arch?.name) continue;
    if (!mergedRawOrgs.has(arch.slug)) {
      mergedRawOrgs.set(arch.slug, { ...arch, fromArchiveOnly: true });
    } else {
      const cur = mergedRawOrgs.get(arch.slug);
      if (!cur.ideas_link && arch.ideas_list_url) cur.ideas_link = arch.ideas_list_url;
      mergedRawOrgs.set(arch.slug, cur);
    }
  }

  // Group archive projects strictly by organization_slug AND matching program_slug year
  const projectsByOrgSlug = new Map();
  for (const proj of archiveProjectsRaw) {
    if (!proj || !proj.organization_slug || !proj.project_code_url) continue;
    if (proj.program_slug && String(proj.program_slug) !== String(numYear)) continue;
    const list = projectsByOrgSlug.get(proj.organization_slug) || [];
    list.push(proj);
    projectsByOrgSlug.set(proj.organization_slug, list);
  }

  let ideasHydratedCount = 0;
  const normalizedOrgs = [];

  for (const [slug, raw] of Array.from(mergedRawOrgs.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    const prevOrg = existingOrgById.get(slug);
    const archInfo = archOrgBySlug.get(slug);

    const officialUrl = sanitizeExternalUrl(raw.website_url || '', '') || prevOrg?.officialUrl || '';
    const sourceUrl = raw.fromArchiveOnly
      ? `https://summerofcode.withgoogle.com/archive/${numYear}/organizations/${slug}`
      : `https://summerofcode.withgoogle.com/programs/${numYear}/organizations/${slug}`;
    const ideasUrl = sanitizeExternalUrl(raw.ideas_link || archInfo?.ideas_list_url || '', '') || null;

    const sourceCodeUrl = sanitizeExternalUrl(raw.source_code || '', '');
    const parsedSourceCodeRepo = sourceCodeUrl
      ? normalizeGitHubRepoUrl(sourceCodeUrl, { allowSubpaths: false })
      : null;

    const githubOrg =
      extractGitHubOrgFromUrl(sourceCodeUrl) ||
      extractGitHubOrgFromUrl(officialUrl) ||
      extractGitHubOrgFromUrl(ideasUrl || '') ||
      prevOrg?.githubOrg ||
      null;

    const langs = mapTechTagsToLanguages(raw.tech_tags);
    const finalLangs = langs.length > 0 ? langs : [...(prevOrg?.languages || [])];
    const summary = String(raw.tagline || prevOrg?.summary || '').trim();

    const confirmedCandidates = [];

    // Explicit official source_code pointing directly to a GitHub repo -> OFFICIALLY_PARTICIPATING
    if (parsedSourceCodeRepo) {
      const rec = validateProgramRepoRecord(
        {
          programName: 'Google Summer of Code',
          programYear: numYear,
          organizationName: raw.name,
          fullName: parsedSourceCodeRepo.fullName,
          repositoryUrl: parsedSourceCodeRepo.repositoryUrl,
          officialSourceUrl: sourceUrl,
          verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
          lastVerified: todayStr,
          language: finalLangs.length === 1 ? finalLangs[0] : prevOrg?.confirmedRepos?.[0]?.language || null,
          description: summary,
          beginnerFriendlyHint: true,
          evidenceNote: `Explicitly listed as official source_code repository on GSoC ${numYear} directory for ${raw.name}.`,
        },
        { expectedProgramName: 'Google Summer of Code', expectedProgramYear: numYear }
      );
      if (rec.ok) confirmedCandidates.push(rec.record);
    } else if (sourceCodeUrl && /github\.com/i.test(sourceCodeUrl) && !extractGitHubOrgFromUrl(sourceCodeUrl)) {
      manualReviewRecords.push({
        programId,
        organizationName: raw.name,
        sourceCodeUrl,
        reason: 'UNPARSABLE_GITHUB_SOURCE_CODE_URL',
      });
    }

    // Confirmed archived projects for matching org & year
    const orgProjects = projectsByOrgSlug.get(slug) || [];
    for (const proj of orgProjects) {
      const parsedProjRepo = normalizeGitHubRepoUrl(proj.project_code_url, { allowSubpaths: true });
      if (!parsedProjRepo) continue;
      const projSourceUrl = proj.id
        ? `https://summerofcode.withgoogle.com/archive/${numYear}/projects/${proj.id}`
        : sourceUrl;
      const projLangs = mapTechTagsToLanguages(proj.tech_tags);
      const rec = validateProgramRepoRecord(
        {
          programName: 'Google Summer of Code',
          programYear: numYear,
          organizationName: raw.name,
          fullName: parsedProjRepo.fullName,
          repositoryUrl: parsedProjRepo.repositoryUrl,
          officialSourceUrl: projSourceUrl,
          verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
          lastVerified: todayStr,
          language: projLangs.length === 1 ? projLangs[0] : null,
          description: String(proj.title || summary).trim(),
          beginnerFriendlyHint: false,
          evidenceNote: `Confirmed by archived GSoC ${numYear} project "${proj.title || parsedProjRepo.fullName}" under ${raw.name}.`,
        },
        { expectedProgramName: 'Google Summer of Code', expectedProgramYear: numYear }
      );
      if (rec.ok) confirmedCandidates.push(rec.record);
    }

    // Preserve previous archive-confirmed entries if archive projects endpoint partially failed
    if (archivePartialFailure && prevOrg?.confirmedRepos?.length) {
      for (const prevRepo of prevOrg.confirmedRepos) {
        const rec = validateProgramRepoRecord(
          {
            programName: 'Google Summer of Code',
            programYear: numYear,
            organizationName: raw.name,
            fullName: prevRepo.fullName,
            repositoryUrl: `https://github.com/${prevRepo.fullName}`,
            officialSourceUrl: prevRepo.officialSourceUrl || sourceUrl,
            verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
            lastVerified: existingMeta?.lastVerified || todayStr,
            language: prevRepo.language || null,
            description: prevRepo.description || summary,
            beginnerFriendlyHint: Boolean(prevRepo.beginnerFriendlyHint),
            evidenceNote: prevRepo.evidenceNote,
          },
          { expectedProgramName: 'Google Summer of Code', expectedProgramYear: numYear }
        );
        if (rec.ok) confirmedCandidates.push(rec.record);
      }
    }

    const orgRepoCandidates = [];
    // Preserve conservative ORGANIZATION_REPOSITORY associations (unconfirmed individual project)
    for (const prevOrgRepo of prevOrg?.orgRepos || []) {
      const rec = validateProgramRepoRecord(
        {
          programName: 'Google Summer of Code',
          programYear: numYear,
          organizationName: raw.name,
          fullName: prevOrgRepo.fullName,
          repositoryUrl: `https://github.com/${prevOrgRepo.fullName}`,
          officialSourceUrl: sourceUrl,
          verificationStatus: VERIFICATION_STATUS.ORGANIZATION_REPOSITORY,
          lastVerified: existingMeta?.lastVerified || todayStr,
          language: prevOrgRepo.language || null,
          description: prevOrgRepo.description || '',
          beginnerFriendlyHint: Boolean(prevOrgRepo.beginnerFriendlyHint),
        },
        { expectedProgramName: 'Google Summer of Code', expectedProgramYear: numYear }
      );
      if (rec.ok) orgRepoCandidates.push(rec.record);
    }

    // Conservative official ideas-page hydration (bounded & robots-respecting)
    if (hydrateIdeas && ideasUrl && ideasHydratedCount < maxIdeasPages) {
      ideasHydratedCount += 1;
      const hydrated = await hydrateGSoCOrgFromIdeasPage(
        { name: raw.name, githubOrg, ideasUrl },
        { year: numYear, verifiedDate: todayStr, fetchImpl, robotsCache }
      );
      if (!hydrated.ok && hydrated.errorCode !== 'ROBOTS_DISALLOWED') {
        failedSources.push({
          sourceId: `ideas:${slug}`,
          url: ideasUrl,
          reason: hydrated.errorCode,
          error: hydrated.error,
        });
      }
      if (hydrated.confirmedRepos.length > 0) confirmedCandidates.push(...hydrated.confirmedRepos);
      if (hydrated.orgRepos.length > 0) orgRepoCandidates.push(...hydrated.orgRepos);
      if (hydrated.manualReviewRecords.length > 0) manualReviewRecords.push(...hydrated.manualReviewRecords);
    }

    const dedupedAll = deduplicateProgramRepos([...confirmedCandidates, ...orgRepoCandidates], {
      expectedProgramName: 'Google Summer of Code',
      expectedProgramYear: numYear,
    });

    const prevLangBySlug = new Map(
      [...(prevOrg?.confirmedRepos || []), ...(prevOrg?.orgRepos || [])]
        .map((r) => [String(r.fullName || '').toLowerCase(), r.language])
        .filter(([, lang]) => Boolean(lang))
    );

    const finalConfirmed = dedupedAll
      .filter((r) => r.verificationStatus === VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING)
      .map((r) => ({
        fullName: r.fullName,
        language: r.language || prevLangBySlug.get(r.fullName.toLowerCase()) || null,
        description: r.description || summary,
        officialSourceUrl: r.officialSourceUrl,
        beginnerFriendlyHint: Boolean(r.beginnerFriendlyHint),
        evidenceNote: r.evidenceNote || '',
      }));

    const finalOrgRepos = dedupedAll
      .filter((r) => r.verificationStatus === VERIFICATION_STATUS.ORGANIZATION_REPOSITORY)
      .map((r) => ({
        fullName: r.fullName,
        language: r.language || null,
        description: r.description || '',
      }));

    normalizedOrgs.push({
      id: slug,
      name: raw.name,
      githubOrg,
      officialUrl,
      sourceUrl,
      ideasUrl,
      summary,
      languages: finalLangs,
      confirmedRepos: finalConfirmed,
      orgRepos: finalOrgRepos,
    });
  }

  return {
    ok: true,
    notModified: false,
    abortedRemovalDueToFailure: archivePartialFailure,
    programId,
    programKey: 'gsoc',
    programYear: numYear,
    organizations: normalizedOrgs,
    failedSources,
    manualReviewRecords,
    etagMap: nextEtags,
    freshness: {
      ...existingMeta,
      programId,
      programName: 'Google Summer of Code',
      programYear: numYear,
      ingestionMode: 'automated',
      automatedRefreshAvailable: true,
      freshnessState: archivePartialFailure ? FRESHNESS_STATES.REFRESH_FAILED : FRESHNESS_STATES.FRESH,
      lastSourceFetch: nowIso,
      lastSnapshotRefresh: existingMeta?.lastSnapshotRefresh || null,
      lastRefreshAttempt: nowIso,
      lastVerified: todayStr,
      lastRefreshError: archivePartialFailure
        ? 'Partial failure fetching GSoC archive endpoints; preserved previous project links.'
        : null,
      sourceUrls: [
        programUrl,
        orgsUrl,
        ...(archiveOrgsRaw.length ? [archiveOrgsUrl] : []),
        ...(archiveProjectsRaw.length ? [archiveProjectsUrl] : []),
      ],
      statusNote: `Verified against official GSoC ${numYear} public API${archivePartialFailure ? ' (partial archive warning)' : ''}.`,
    },
  };
}

/**
 * Validates and imports a manually obtained GSSoC project JSON export without automating disallowed endpoints.
 */
export function importGSSoCManualSnapshot(
  rawPayload,
  {
    year = 2026,
    officialSourceUrl = 'https://gssoc.girlscript.org/projects',
    verifiedDate = new Date().toISOString().slice(0, 10),
  } = {}
) {
  const numYear = Number(year);
  if (!Number.isInteger(numYear) || numYear < 2019 || numYear > 2100) {
    return { ok: false, error: 'INVALID_PROGRAM_YEAR', projects: [], manualReviewRecords: [] };
  }
  if (!isValidVerificationTimestamp(verifiedDate)) {
    return { ok: false, error: 'INVALID_VERIFICATION_TIMESTAMP', projects: [], manualReviewRecords: [] };
  }
  const cleanSource = sanitizeExternalUrl(officialSourceUrl, '');
  if (!cleanSource) {
    return { ok: false, error: 'MISSING_OFFICIAL_SOURCE_URL', projects: [], manualReviewRecords: [] };
  }

  const items = Array.isArray(rawPayload)
    ? rawPayload
    : Array.isArray(rawPayload?.projects)
      ? rawPayload.projects
      : null;

  if (!items || items.length === 0) {
    return { ok: false, error: 'EMPTY_OR_MALFORMED_GSSOC_IMPORT', projects: [], manualReviewRecords: [] };
  }

  const manualReviewRecords = [];
  const validatedRepos = [];
  const metaBySlug = new Map();

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rawRepoUrl = item.project_link || item.repositoryUrl || (item.fullName ? `https://github.com/${item.fullName}` : '');
    const parsedRepo = normalizeGitHubRepoUrl(rawRepoUrl, { allowShorthand: Boolean(item.fullName && !item.project_link) });
    if (!parsedRepo) {
      manualReviewRecords.push({
        programId: `gssoc-${numYear}`,
        name: item.title || item.name || 'Unknown',
        rawUrl: rawRepoUrl || null,
        reason: 'INVALID_OR_NON_GITHUB_REPO_URL',
      });
      continue;
    }

    const projectName = String(item.title || item.name || parsedRepo.repo).trim();
    const orgName = String(item.admin_name || item.org || item.organizationName || parsedRepo.owner).trim();
    const rawLang = Array.isArray(item.tech_stack) ? item.tech_stack[0] : item.language;
    const langNormalized = rawLang ? GSOC_TAG_TO_LANGUAGE[String(rawLang).trim().toLowerCase()] || String(rawLang).trim() : null;
    const rawStars = item.gh?.stars ?? item.stars;
    const stars = typeof rawStars === 'number' && Number.isFinite(rawStars) && rawStars >= 0 ? Math.trunc(rawStars) : null;
    const rawApplied = typeof (item.created_at || item.appliedAt) === 'string' ? (item.created_at || item.appliedAt).slice(0, 10) : '';
    const beginner = Boolean(item.beginner ?? item.is_beginner ?? item.beginnerFriendly ?? true);
    const description = String(item.description || '').trim();

    const check = validateProgramRepoRecord(
      {
        programName: 'GirlScript Summer of Code',
        programYear: numYear,
        organizationName: orgName,
        fullName: parsedRepo.fullName,
        repositoryUrl: parsedRepo.repositoryUrl,
        officialSourceUrl: cleanSource,
        verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
        lastVerified: verifiedDate,
      },
      { expectedProgramName: 'GirlScript Summer of Code', expectedProgramYear: numYear }
    );

    if (!check.ok) {
      manualReviewRecords.push({
        programId: `gssoc-${numYear}`,
        name: projectName,
        fullName: parsedRepo.fullName,
        reason: check.reason,
      });
      continue;
    }

    validatedRepos.push(check.record);
    const key = parsedRepo.fullName.toLowerCase();
    if (!metaBySlug.has(key)) {
      metaBySlug.set(key, {
        name: projectName,
        org: orgName,
        fullName: parsedRepo.fullName,
        language: langNormalized,
        beginner,
        description,
        appliedAt: rawApplied,
        stars,
      });
    }
  }

  const deduped = deduplicateProgramRepos(validatedRepos, {
    expectedProgramName: 'GirlScript Summer of Code',
    expectedProgramYear: numYear,
  });

  if (deduped.length === 0) {
    return {
      ok: false,
      error: 'NO_VALID_REPOSITORIES_IN_IMPORT',
      projects: [],
      manualReviewRecords,
    };
  }

  const projects = deduped.map((rec) => metaBySlug.get(rec.fullName.toLowerCase()));
  return {
    ok: true,
    error: null,
    projects,
    manualReviewRecords,
  };
}

function flattenOrgSnapshotToRepos(orgs = [], { programName, programYear, verifiedDate }) {
  const out = [];
  for (const org of Array.isArray(orgs) ? orgs : []) {
    for (const r of org.confirmedRepos || []) {
      out.push({
        programName,
        programYear,
        organizationName: org.name,
        fullName: r.fullName,
        repositoryUrl: `https://github.com/${r.fullName}`,
        officialSourceUrl: r.officialSourceUrl || org.sourceUrl,
        verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
        lastVerified: verifiedDate,
      });
    }
    for (const r of org.orgRepos || []) {
      out.push({
        programName,
        programYear,
        organizationName: org.name,
        fullName: r.fullName,
        repositoryUrl: `https://github.com/${r.fullName}`,
        officialSourceUrl: org.sourceUrl,
        verificationStatus: VERIFICATION_STATUS.ORGANIZATION_REPOSITORY,
        lastVerified: verifiedDate,
      });
    }
  }
  return deduplicateProgramRepos(out, { expectedProgramName: programName, expectedProgramYear: programYear });
}

function flattenGSSoCProjectsToRepos(projects = [], { programYear, verifiedDate, officialSourceUrl = 'https://gssoc.girlscript.org/projects' }) {
  const out = [];
  for (const p of Array.isArray(projects) ? projects : []) {
    if (!p?.fullName) continue;
    out.push({
      programName: 'GirlScript Summer of Code',
      programYear,
      organizationName: p.org || p.fullName.split('/')[0],
      fullName: p.fullName,
      repositoryUrl: `https://github.com/${p.fullName}`,
      officialSourceUrl,
      verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
      lastVerified: verifiedDate,
    });
  }
  return deduplicateProgramRepos(out, {
    expectedProgramName: 'GirlScript Summer of Code',
    expectedProgramYear: programYear,
  });
}

function urlsEquivalent(a, b) {
  const norm = (u) => String(u || '').trim().replace(/\/+$/, '');
  return norm(a) === norm(b);
}

/**
 * Generates structured change summary between a previous and incoming program snapshot.
 * Missing repositories during failed or incomplete fetches are NEVER marked removed.
 */
export function computeSnapshotDiff({
  programId,
  prevRepos = [],
  nextRepos = [],
  prevOrgs = [],
  nextOrgs = [],
  fetchSucceeded = true,
  abortedRemovalDueToFailure = false,
  failedSources = [],
  manualReviewRecords = [],
} = {}) {
  const prevByUrl = new Map(prevRepos.map((r) => [r.repositoryUrl.toLowerCase(), r]));
  const nextByUrl = new Map(nextRepos.map((r) => [r.repositoryUrl.toLowerCase(), r]));

  const addedRepos = [];
  const changedVerificationStatuses = [];
  const updatedSourceUrls = [];

  for (const [urlKey, nextRec] of nextByUrl.entries()) {
    const prevRec = prevByUrl.get(urlKey);
    if (!prevRec) {
      addedRepos.push({
        programId,
        fullName: nextRec.fullName,
        repositoryUrl: nextRec.repositoryUrl,
        organizationName: nextRec.organizationName,
        verificationStatus: nextRec.verificationStatus,
      });
      continue;
    }
    if (prevRec.verificationStatus !== nextRec.verificationStatus) {
      changedVerificationStatuses.push({
        programId,
        fullName: nextRec.fullName,
        from: prevRec.verificationStatus,
        to: nextRec.verificationStatus,
      });
    }
    if (!urlsEquivalent(prevRec.officialSourceUrl, nextRec.officialSourceUrl)) {
      updatedSourceUrls.push({
        programId,
        fullName: nextRec.fullName,
        from: prevRec.officialSourceUrl || null,
        to: nextRec.officialSourceUrl || null,
      });
    }
  }

  const allowRemovalDetection = Boolean(fetchSucceeded && !abortedRemovalDueToFailure);
  const removedRepos = [];
  if (allowRemovalDetection) {
    for (const [urlKey, prevRec] of prevByUrl.entries()) {
      if (!nextByUrl.has(urlKey)) {
        removedRepos.push({
          programId,
          fullName: prevRec.fullName,
          repositoryUrl: prevRec.repositoryUrl,
          organizationName: prevRec.organizationName,
          verificationStatus: prevRec.verificationStatus,
        });
      }
    }
  }

  const prevOrgMap = new Map((Array.isArray(prevOrgs) ? prevOrgs : []).map((o) => [o.id, o]));
  const nextOrgMap = new Map((Array.isArray(nextOrgs) ? nextOrgs : []).map((o) => [o.id, o]));
  const changedOrganizations = [];

  for (const [orgId, nextOrg] of nextOrgMap.entries()) {
    const prevOrg = prevOrgMap.get(orgId);
    if (!prevOrg) {
      changedOrganizations.push({ programId, orgId, name: nextOrg.name, change: 'added' });
    } else if (
      prevOrg.name !== nextOrg.name ||
      !urlsEquivalent(prevOrg.officialUrl, nextOrg.officialUrl) ||
      !urlsEquivalent(prevOrg.ideasUrl, nextOrg.ideasUrl) ||
      (prevOrg.summary || '') !== (nextOrg.summary || '')
    ) {
      changedOrganizations.push({ programId, orgId, name: nextOrg.name, change: 'updated' });
    }
  }
  if (allowRemovalDetection) {
    for (const [orgId, prevOrg] of prevOrgMap.entries()) {
      if (!nextOrgMap.has(orgId)) {
        changedOrganizations.push({ programId, orgId, name: prevOrg.name, change: 'removed' });
      }
    }
  }

  const hasChanges =
    addedRepos.length > 0 ||
    removedRepos.length > 0 ||
    changedOrganizations.length > 0 ||
    changedVerificationStatuses.length > 0 ||
    updatedSourceUrls.length > 0;

  return {
    programId,
    hasChanges,
    removalSuppressedDueToFailure: !allowRemovalDetection,
    addedRepos,
    removedRepos,
    changedOrganizations,
    changedVerificationStatuses,
    updatedSourceUrls,
    failedSources: [...failedSources],
    manualReviewRecords: [...manualReviewRecords],
  };
}

/**
 * Generates deterministic JavaScript module source for `src/hub/programs-official-snapshots.js`.
 */
export function generateSnapshotsModuleSource({
  verifiedDate,
  gsoc2026 = [],
  gsoc2027 = [],
  gssoc2026 = [],
  gssoc2027 = [],
  cncfLfx2026 = [],
  cncfLfx2027 = [],
  fossHack2026 = [],
  fossHack2027 = [],
} = {}) {
  const freezeList = (items) => {
    if (!Array.isArray(items) || items.length === 0) return '[]';
    return `[\n${items.map((item) => `  Object.freeze(${JSON.stringify(item)})`).join(',\n')}\n]`;
  };

  return `/**
 * Official Verified Open Source Program Directory Snapshots.
 * Generated from authoritative program endpoints (never from GitHub Search):
 * - GSoC 2026/2027: https://summerofcode.withgoogle.com/api/program/<year>/organizations/
 *                  https://summerofcode.withgoogle.com/api/archive/programs/<year>/organizations/
 *                  https://summerofcode.withgoogle.com/api/archive/programs/<year>/projects/
 * - GSSoC 2026: https://gssoc.girlscript.org/projects (manually imported snapshot; robots.txt Disallow: /api/)
 * - CNCF LFX 2026/2027: https://github.com/cncf/mentoring/tree/main/programs/lfx-mentorship
 * - FOSS Hack 2026: https://fossunited.org/fosshack/2026/partner-projects (manually maintained; robots.txt Disallow: /api/)
 *
 * Last verified against official sources: ${verifiedDate}
 */

export const OFFICIAL_SNAPSHOT_VERIFIED_DATE = ${JSON.stringify(verifiedDate)};

export const GSOC_2026_OFFICIAL_ORGS = Object.freeze(${freezeList(gsoc2026)});

export const GSSOC_2026_OFFICIAL_PROJECTS = Object.freeze(${freezeList(gssoc2026)});

export const GSOC_2027_OFFICIAL_ORGS = Object.freeze(${freezeList(gsoc2027)});

export const GSSOC_2027_OFFICIAL_PROJECTS = Object.freeze(${freezeList(gssoc2027)});

export const GSOC_OFFICIAL_ORGS_BY_YEAR = Object.freeze({
  2026: GSOC_2026_OFFICIAL_ORGS,
  2027: GSOC_2027_OFFICIAL_ORGS,
});

export const GSSOC_OFFICIAL_PROJECTS_BY_YEAR = Object.freeze({
  2026: GSSOC_2026_OFFICIAL_PROJECTS,
  2027: GSSOC_2027_OFFICIAL_PROJECTS,
});

export const CNCF_LFX_2026_PROJECTS = Object.freeze(${freezeList(cncfLfx2026)});

export const CNCF_LFX_2027_PROJECTS = Object.freeze(${freezeList(cncfLfx2027)});

export const FOSS_HACK_2026_PARTNER_PROJECTS = Object.freeze(${freezeList(fossHack2026)});

export const FOSS_HACK_2027_PARTNER_PROJECTS = Object.freeze(${freezeList(fossHack2027)});

export const CNCF_LFX_PROJECTS_BY_YEAR = Object.freeze({
  2026: CNCF_LFX_2026_PROJECTS,
  2027: CNCF_LFX_2027_PROJECTS,
});

export const FOSS_HACK_PARTNER_PROJECTS_BY_YEAR = Object.freeze({
  2026: FOSS_HACK_2026_PARTNER_PROJECTS,
  2027: FOSS_HACK_2027_PARTNER_PROJECTS,
});
`;
}

function hasMaterialFreshnessChange(prevPrograms = {}, nextPrograms = {}) {
  const keys = new Set([...Object.keys(prevPrograms || {}), ...Object.keys(nextPrograms || {})]);
  for (const key of keys) {
    const a = prevPrograms?.[key];
    const b = nextPrograms?.[key];
    if (!a || !b) return true;
    if (
      a.freshnessState !== b.freshnessState ||
      a.lastSnapshotRefresh !== b.lastSnapshotRefresh ||
      (a.lastRefreshError || null) !== (b.lastRefreshError || null)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Runs complete snapshot ingestion, validation, diffing, and freshness update without side effects
 * (caller writes atomically when `!dryRun` and `shouldPublishSnapshot`).
 */
export async function runProgramSnapshotRefresh({
  currentSnapshots = {},
  currentFreshness = {},
  program = 'all',
  year = 'all',
  dryRun = false,
  hydrateIdeas = false,
  maxIdeasPages = 20,
  manualGSSoCPayload = null,
  fetchImpl = globalThis.fetch,
  nowFn = () => Date.now(),
} = {}) {
  const cleanProgram = String(program || 'all').trim().toLowerCase();
  const cleanYear = String(year || 'all').trim().toLowerCase();
  const nowMs = nowFn();
  const nowIso = new Date(nowMs).toISOString();
  const todayStr = nowIso.slice(0, 10);

  const nextSnapshots = {
    verifiedDate: currentSnapshots.OFFICIAL_SNAPSHOT_VERIFIED_DATE || todayStr,
    gsoc2026: currentSnapshots.GSOC_2026_OFFICIAL_ORGS || [],
    gsoc2027: currentSnapshots.GSOC_2027_OFFICIAL_ORGS || [],
    gssoc2026: currentSnapshots.GSSOC_2026_OFFICIAL_PROJECTS || [],
    gssoc2027: currentSnapshots.GSSOC_2027_OFFICIAL_PROJECTS || [],
    cncfLfx2026: currentSnapshots.CNCF_LFX_2026_PROJECTS || [],
    cncfLfx2027: currentSnapshots.CNCF_LFX_2027_PROJECTS || [],
    fossHack2026: currentSnapshots.FOSS_HACK_2026_PARTNER_PROJECTS || [],
    fossHack2027: currentSnapshots.FOSS_HACK_2027_PARTNER_PROJECTS || [],
  };

  const nextFreshness = JSON.parse(JSON.stringify(currentFreshness || { schemaVersion: 1, programs: {} }));
  if (!nextFreshness.programs) nextFreshness.programs = {};

  const wantsGSoC = cleanProgram === 'all' || cleanProgram === 'gsoc' || cleanProgram.startsWith('gsoc-');
  const wantsGSSoC = cleanProgram === 'all' || cleanProgram === 'gssoc' || cleanProgram.startsWith('gssoc-');
  const targetYears = cleanYear === '2026' ? [2026] : cleanYear === '2027' ? [2027] : [2026, 2027];

  const robotsCache = new Map();
  const results = [];
  const diffs = [];
  const failedSources = [];
  const manualReviewRecords = [];
  let hadAnyValidDataChange = false;
  let hadFatalTargetFailure = false;

  if (wantsGSoC) {
    const gsocYears =
      cleanProgram === 'gsoc-2026' ? [2026] : cleanProgram === 'gsoc-2027' ? [2027] : targetYears;

    for (const yr of gsocYears) {
      const pid = `gsoc-${yr}`;
      const prevOrgs = yr === 2026 ? nextSnapshots.gsoc2026 : nextSnapshots.gsoc2027;
      const prevMeta = nextFreshness.programs[pid] || {};
      const prevRepos = flattenOrgSnapshotToRepos(prevOrgs, {
        programName: 'Google Summer of Code',
        programYear: yr,
        verifiedDate: prevMeta.lastVerified || nextSnapshots.verifiedDate,
      });

      const res = await ingestGSoCYear({
        year: yr,
        fetchImpl,
        hydrateIdeas,
        maxIdeasPages,
        existingOrgs: prevOrgs,
        existingMeta: prevMeta,
        nowFn,
        robotsCache,
      });

      results.push(res);
      failedSources.push(...(res.failedSources || []));
      manualReviewRecords.push(...(res.manualReviewRecords || []));

      if (!res.ok) {
        hadFatalTargetFailure = true;
        nextFreshness.programs[pid] = res.freshness;
        diffs.push(
          computeSnapshotDiff({
            programId: pid,
            prevRepos,
            nextRepos: prevRepos,
            prevOrgs,
            nextOrgs: prevOrgs,
            fetchSucceeded: false,
            abortedRemovalDueToFailure: true,
            failedSources: res.failedSources,
            manualReviewRecords: res.manualReviewRecords,
          })
        );
        continue;
      }

      const nextRepos = flattenOrgSnapshotToRepos(res.organizations, {
        programName: 'Google Summer of Code',
        programYear: yr,
        verifiedDate: res.freshness.lastVerified || todayStr,
      });

      const diff = computeSnapshotDiff({
        programId: pid,
        prevRepos,
        nextRepos,
        prevOrgs,
        nextOrgs: res.organizations,
        fetchSucceeded: true,
        abortedRemovalDueToFailure: Boolean(res.abortedRemovalDueToFailure),
        failedSources: res.failedSources,
        manualReviewRecords: res.manualReviewRecords,
      });
      diffs.push(diff);

      if (diff.hasChanges) {
        hadAnyValidDataChange = true;
        if (yr === 2026) nextSnapshots.gsoc2026 = res.organizations;
        if (yr === 2027) nextSnapshots.gsoc2027 = res.organizations;
        nextSnapshots.verifiedDate = todayStr;
        res.freshness.lastSnapshotRefresh = nowIso;
      }
      nextFreshness.programs[pid] = res.freshness;
    }
  }

  if (wantsGSSoC) {
    const gssocYears =
      cleanProgram === 'gssoc-2026' ? [2026] : cleanProgram === 'gssoc-2027' ? [2027] : targetYears;

    for (const yr of gssocYears) {
      const pid = `gssoc-${yr}`;
      const prevProjects = yr === 2026 ? nextSnapshots.gssoc2026 : nextSnapshots.gssoc2027;
      const prevMeta = nextFreshness.programs[pid] || {};
      const prevRepos = flattenGSSoCProjectsToRepos(prevProjects, {
        programYear: yr,
        verifiedDate: prevMeta.lastVerified || nextSnapshots.verifiedDate,
      });

      if (manualGSSoCPayload !== null) {
        const imported = importGSSoCManualSnapshot(manualGSSoCPayload, {
          year: yr,
          verifiedDate: todayStr,
        });
        manualReviewRecords.push(...(imported.manualReviewRecords || []));

        if (!imported.ok) {
          hadFatalTargetFailure = true;
          failedSources.push({
            sourceId: `gssoc-manual-${yr}`,
            url: 'https://gssoc.girlscript.org/projects',
            reason: imported.error,
          });
          nextFreshness.programs[pid] = {
            ...prevMeta,
            programId: pid,
            freshnessState: FRESHNESS_STATES.REFRESH_FAILED,
            lastRefreshAttempt: nowIso,
            lastRefreshError: `Manual GSSoC import failed validation: ${imported.error}`,
          };
          continue;
        }

        const nextRepos = flattenGSSoCProjectsToRepos(imported.projects, {
          programYear: yr,
          verifiedDate: todayStr,
        });
        const diff = computeSnapshotDiff({
          programId: pid,
          prevRepos,
          nextRepos,
          fetchSucceeded: true,
          manualReviewRecords: imported.manualReviewRecords,
        });
        diffs.push(diff);
        if (diff.hasChanges || prevProjects.length === 0) {
          hadAnyValidDataChange = true;
          if (yr === 2026) nextSnapshots.gssoc2026 = imported.projects;
          if (yr === 2027) nextSnapshots.gssoc2027 = imported.projects;
          nextSnapshots.verifiedDate = todayStr;
        }
        nextFreshness.programs[pid] = {
          ...prevMeta,
          programId: pid,
          programName: 'GirlScript Summer of Code',
          programYear: yr,
          ingestionMode: 'manual',
          automatedRefreshAvailable: false,
          freshnessState: FRESHNESS_STATES.MANUAL_SNAPSHOT,
          lastSourceFetch: prevMeta.lastSourceFetch || null,
          lastSnapshotRefresh: nowIso,
          lastRefreshAttempt: nowIso,
          lastVerified: todayStr,
          lastRefreshError: null,
          sourceUrls: ['https://gssoc.girlscript.org/projects', 'https://gssoc.girlscript.org/robots.txt'],
          statusNote:
            'Manually maintained official snapshot updated via local import (automated API polling disabled by robots.txt Disallow: /api/).',
        };
      } else {
        // Automated refresh explicitly honors robots.txt Disallow: /api/ and preserves verified snapshot
        results.push({
          ok: true,
          skippedAutomatedFetch: true,
          reason: SOURCE_ACCESS_POLICY.gssoc.blockedReason,
          programId: pid,
          programYear: yr,
        });
        diffs.push(
          computeSnapshotDiff({
            programId: pid,
            prevRepos,
            nextRepos: prevRepos,
            fetchSucceeded: false,
            abortedRemovalDueToFailure: true,
          })
        );
      }
    }
  }

  const freshnessChanged = hasMaterialFreshnessChange(
    currentFreshness?.programs,
    nextFreshness.programs
  );

  return {
    ok: !hadFatalTargetFailure,
    dryRun,
    shouldWriteSnapshots: Boolean(!dryRun && hadAnyValidDataChange),
    shouldWriteFreshness: Boolean(!dryRun && (hadAnyValidDataChange || freshnessChanged)),
    hadAnyValidDataChange,
    hadFatalTargetFailure,
    nextSnapshots,
    nextFreshness,
    diffs,
    failedSources,
    manualReviewRecords,
    results,
  };
}

/**
 * Formats deterministic Markdown change summary for CLI output and review PR bodies.
 */
export function formatChangeSummaryMarkdown(report) {
  const lines = ['# Repology Official Program Snapshot Refresh Summary', ''];
  lines.push(`- **Status:** ${report.ok ? 'SUCCESS' : 'PARTIAL_OR_FAILED_PRESERVED'}`);
  lines.push(`- **Dry run:** ${report.dryRun ? 'yes' : 'no'}`);
  lines.push(`- **Valid data changes:** ${report.hadAnyValidDataChange ? 'yes' : 'no'}`);
  lines.push('');

  for (const d of report.diffs || []) {
    lines.push(`## ${d.programId}`);
    lines.push(`- Added repositories: ${d.addedRepos.length}`);
    lines.push(`- Removed repositories: ${d.removedRepos.length}${d.removalSuppressedDueToFailure ? ' (removal check skipped: automated fetch skipped/incomplete)' : ''}`);
    lines.push(`- Changed organizations: ${d.changedOrganizations.length}`);
    lines.push(`- Changed verification statuses: ${d.changedVerificationStatuses.length}`);
    lines.push(`- Updated source URLs: ${d.updatedSourceUrls.length}`);
    if (d.addedRepos.length > 0) {
      lines.push(`  - New: ${d.addedRepos.slice(0, 15).map((r) => `\`${r.fullName}\``).join(', ')}${d.addedRepos.length > 15 ? ` (+${d.addedRepos.length - 15} more)` : ''}`);
    }
    if (d.removedRepos.length > 0) {
      lines.push(`  - Removed: ${d.removedRepos.slice(0, 15).map((r) => `\`${r.fullName}\``).join(', ')}`);
    }
    lines.push('');
  }

  if ((report.failedSources || []).length > 0) {
    lines.push('## Failed Sources (Previous Snapshots Preserved)');
    for (const f of report.failedSources) {
      lines.push(`- \`${f.sourceId}\`: ${f.reason}${f.error ? ` — ${f.error}` : ''}`);
    }
    lines.push('');
  }

  if ((report.manualReviewRecords || []).length > 0) {
    lines.push(`## Records Requiring Manual Review (${report.manualReviewRecords.length})`);
    for (const m of report.manualReviewRecords.slice(0, 20)) {
      lines.push(`- ${m.organizationName || m.name || 'Entry'}: ${m.repositoryUrl || m.rawUrl || m.sourceCodeUrl || 'n/a'} (${m.reason})`);
    }
    lines.push('');
  }

  lines.push('## Source Policy Notes');
  lines.push(`- **GSoC:** ${SOURCE_ACCESS_POLICY.gsoc.notes}`);
  lines.push(`- **GSSoC:** ${SOURCE_ACCESS_POLICY.gssoc.notes}`);
  return lines.join('\n');
}
