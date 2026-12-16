/**
 * GSoC & GSSoC Organisation Mentorship & Documentation Intelligence.
 * Pure deterministic evaluators (zero AI/LLM, zero network requests).
 * Reuses existing official snapshots and optional single-repo analysis data
 * from Repology's Core Analyzer (`getCachedAnalysis` / `analyzeRepository`).
 * Never invents mentor identities, friendliness ratings, intake numbers,
 * or documentation quality when evidence is missing.
 */

import { buildGithubFileUrl, sanitizeExternalUrl } from '../core/formatters.js';

const COMMUNITY_PLATFORM_RULES = [
  { name: 'Discord', re: /(?:discord\.gg|discord(?:app)?\.com\/invite)/i },
  { name: 'Slack', re: /slack\.com/i },
  { name: 'Zulip', re: /zulipchat\.com|zulip\./i },
  { name: 'Matrix', re: /(?:matrix\.to|app\.element\.io|element\.io\/app)/i },
  { name: 'Gitter', re: /gitter\.im/i },
  { name: 'Telegram', re: /(?:^|\/\/)t\.me\//i },
  { name: 'Google Groups', re: /groups\.google\.com/i },
  { name: 'Discourse / Forum', re: /(?:forum\.|discourse\.|discuss\.|community\.)/i },
  { name: 'GitHub Discussions', re: /github\.com\/[^/\s]+\/[^/\s]+\/discussions/i },
  { name: 'Mailing List', re: /(?:lists\.|mailman|listinfo)/i },
];

const URL_IN_TEXT_RE = /https:\/\/[^\s)<>"'\]]+/gi;

const DOC_FRESH_DAYS = 90;
const DOC_YEAR_DAYS = 365;
const MAX_README_SCAN_CHARS = 16000;

const GETTING_STARTED_PATH_RE = /(?:^|\/)(?:getting[-_ ]?started|quick[-_ ]?start|onboarding|first[-_ ]?contribution|docs\/index)\.(?:md|mdx|rst|txt)$/i;
const CONTRIBUTING_PATH_RE = /(?:^|^(?:\.github|docs)\/)contributing(?:\.(?:md|mdx|rst|txt))?$/i;
const COC_PATH_RE = /(?:^|^(?:\.github|docs)\/)code[-_ ]of[-_ ]conduct(?:\.(?:md|mdx|rst|txt))?$/i;
const PR_TEMPLATE_PATH_RE = /^\.github\/pull_request_template/i;
const ISSUE_TEMPLATE_PATH_RE = /^\.github\/issue_template/i;
const VERSION_PIN_PATH_RE = /(?:^|\/)(?:\.nvmrc|\.node-version|\.python-version|\.ruby-version|\.java-version|\.tool-versions|rust-toolchain(?:\.toml)?|global\.json|go\.mod)$/i;
const CONTAINER_CONFIG_PATH_RE = /(?:^|\/)(?:docker-compose(?:\.[^/]+)?\.ya?ml|compose\.ya?ml|dockerfile|procfile|devcontainer\.json)$/i;
const DOCS_EXTERNAL_URL_RE = /(?:docs\.|readthedocs|gitbook|github\.io|\/docs\b|\/wiki\b|guide|manual|tutorial)/i;

const README_HEADING_RE = /^#{1,3}\s+(.+)$/gm;
const SETUP_HEADING_RE = /\b(install|installation|setup|set up|getting started|quick start|quickstart|development|local dev|running locally|build|how to run)\b/i;
const GETTING_STARTED_HEADING_RE = /\b(getting started|quick start|quickstart|first contribution|onboarding|contributing)\b/i;
const TEST_HEADING_RE = /\b(test|tests|testing|run tests|running tests|verification)\b/i;
const README_INSTALL_PROSE_RE = /\b(?:npm\s+install|npm\s+ci|pnpm\s+install|yarn\s+install|pip\s+install|poetry\s+install|uv\s+sync|cargo\s+build|cargo\s+install|cmake\b|make\b|docker(?:\s+compose|\s+-compose)?\s+up|apt(?:-get)?\s+install|brew\s+install|conda\s+create|virtualenv|python\s+-m\s+venv|go\s+mod|git\s+clone)\b/i;
const README_TEST_PROSE_RE = /\b(?:npm\s+test|npm\s+run\s+test|pnpm\s+test|yarn\s+test|pytest\b|python\s+-m\s+unittest|cargo\s+test|go\s+test|ctest\b|vitest\b|jest\b|playwright\b|tox\b|mvn\s+test)\b/i;
const README_ENV_MENTION_RE = /(?:\.env(?:\.example|\.local|\.template)?\b|[A-Z][A-Z0-9_]{2,}_(?:KEY|TOKEN|SECRET|URL|URI|HOST|PASSWORD))/;
const TOOL_VERSION_PATTERNS = [
  { name: 'Node.js', re: /\bNode(?:\.js)?\s*(?:>=?\s*|v)?(\d+(?:\.\d+)?(?:\.\d+)?\+?)/i },
  { name: 'Python', re: /\bPython\s*(?:>=?\s*)?(\d+\.\d+(?:\.\d+)?\+?)/i },
  { name: 'Rust', re: /\bRust\s*(?:>=?\s*)?(\d+\.\d+(?:\.\d+)?\+?)/i },
  { name: 'Go', re: /\bGo(?:lang)?\s*(?:>=?\s*)?(\d+\.\d+(?:\.\d+)?\+?)/i },
  { name: 'Docker', re: /\bDocker(?:\s+Compose)?(?:\s*(?:>=?\s*)?(\d+(?:\.\d+)?\+?))?/i },
  { name: 'PostgreSQL', re: /\bPostgreSQL\s*(?:>=?\s*)?(\d+(?:\.\d+)?\+?)?/i },
  { name: 'Java', re: /\b(?:Java|JDK)\s*(?:>=?\s*)?(\d+(?:\.\d+)?\+?)/i },
  { name: 'CMake', re: /\bCMake\s*(?:>=?\s*)?(\d+\.\d+(?:\.\d+)?\+?)/i },
];
const EXTERNAL_SERVICE_RULES = [
  { name: 'PostgreSQL', depRe: /^(?:pg|postgres|postgresql|psycopg2(?:-binary)?|asyncpg|@prisma\/client|prisma|typeorm)$/i, readmeRe: /\bpostgres(?:ql)?\b|postgres:\/\//i, envRe: /POSTGRES|PGHOST|PGDATABASE/i },
  { name: 'Redis', depRe: /^(?:redis|ioredis|aioredis|bull|bullmq|celery)$/i, readmeRe: /\bredis\b|redis:\/\//i, envRe: /REDIS/i },
  { name: 'MongoDB', depRe: /^(?:mongodb|mongoose|pymongo|motor)$/i, readmeRe: /\bmongo(?:db)?\b|mongodb:\/\//i, envRe: /MONGO/i },
  { name: 'MySQL / MariaDB', depRe: /^(?:mysql|mysql2|pymysql|mariadb)$/i, readmeRe: /\b(?:mysql|mariadb)\b|mysql:\/\//i, envRe: /MYSQL/i },
  { name: 'RabbitMQ / Broker', depRe: /^(?:amqplib|pika|kombu)$/i, readmeRe: /\brabbitmq\b|amqp:\/\//i, envRe: /RABBITMQ|AMQP/i },
  { name: 'Kafka', depRe: /^(?:kafkajs|confluent-kafka|kafka-python)$/i, readmeRe: /\bkafka\b/i, envRe: /KAFKA/i },
  { name: 'Elasticsearch', depRe: /^(?:@elastic\/elasticsearch|elasticsearch|opensearch)$/i, readmeRe: /\b(?:elasticsearch|opensearch)\b/i, envRe: /ELASTICSEARCH|OPENSEARCH/i },
  { name: 'Docker / Containers', depRe: /^$/, readmeRe: /\bdocker[\s-]+compose\b|\bdockerfile\b|\bdocker\s+run\b/i, envRe: /^$/ },
];

const staticDocSignalsCache = new WeakMap();

function matchCommunityPlatform(urlStr) {
  for (const rule of COMMUNITY_PLATFORM_RULES) {
    if (rule.re.test(urlStr)) return rule.name;
  }
  return null;
}

/**
 * Extracts verified HTTPS community channel links from org URLs and optional README text.
 * Deduplicates by normalized URL and rejects non-HTTPS or malformed URLs.
 */
function sanitizeHttpsOnly(urlStr) {
  const safe = sanitizeExternalUrl(urlStr, '');
  return safe && safe.startsWith('https://') ? safe : '';
}

export function extractCommunityChannels({ orgEntry = null, readmeText = '' } = {}) {
  const seen = new Set();
  const channels = [];

  const consider = (rawUrl, source) => {
    const cleanRaw = String(rawUrl || '').replace(/[.,;:]+$/, '');
    const safe = sanitizeHttpsOnly(cleanRaw);
    if (!safe) return;
    const platform = matchCommunityPlatform(safe);
    if (!platform) return;
    const key = safe.toLowerCase().replace(/\/+$/, '');
    if (seen.has(key)) return;
    seen.add(key);
    channels.push({
      platform,
      url: safe,
      source,
      provenance: 'verified',
    });
  };

  if (orgEntry) {
    consider(orgEntry.officialUrl, 'Official org link');
    consider(orgEntry.ideasUrl, 'Official ideas link');
    consider(orgEntry.sourceUrl, 'Official program page');
  }

  if (typeof readmeText === 'string' && readmeText.length > 0) {
    const matches = readmeText.match(URL_IN_TEXT_RE) || [];
    for (const url of matches) {
      consider(url, 'Repository README');
      if (channels.length >= 8) break;
    }
  }

  return channels;
}

function collectTreePaths(analysisData) {
  const paths = new Set();
  const tree = Array.isArray(analysisData?.treeEntries) ? analysisData.treeEntries : [];
  for (const entry of tree) {
    if (entry && typeof entry.path === 'string' && entry.path) paths.add(entry.path);
  }
  const contents = Array.isArray(analysisData?.contents) ? analysisData.contents : [];
  for (const entry of contents) {
    if (entry && typeof entry.path === 'string' && entry.path) paths.add(entry.path);
    else if (entry && typeof entry.name === 'string' && entry.name) paths.add(entry.name);
  }
  return [...paths];
}

function findMatchingPath(paths, regex) {
  return paths.find((p) => regex.test(p)) || null;
}

function extractReadmeHeadings(readmeText) {
  if (typeof readmeText !== 'string' || !readmeText.trim()) return [];
  const headings = [];
  README_HEADING_RE.lastIndex = 0;
  let match;
  while ((match = README_HEADING_RE.exec(readmeText)) !== null) {
    const text = String(match[1] || '').trim();
    if (text) headings.push(text);
  }
  return headings;
}

function buildGithubPathLink(analysisData, filePath) {
  if (!analysisData?.owner || !analysisData?.repo || !filePath) return '';
  return sanitizeExternalUrl(
    buildGithubFileUrl(analysisData.owner, analysisData.repo, analysisData.defaultBranch || 'main', filePath),
    ''
  );
}

/**
 * Evaluates verified mentorship evidence for a GSoC/GSSoC organisation without inventing
 * mentor names, contact channels, friendliness, or responsiveness ratings.
 */
export function evaluateOrgMentorship(orgEntry, analysisData = null, issuesSample = null) {
  if (!orgEntry || (orgEntry.programKey !== 'gsoc' && orgEntry.programKey !== 'gssoc')) {
    return null;
  }

  const ideasUrl = sanitizeExternalUrl(orgEntry.ideasUrl || '', '');
  const sourceUrl = sanitizeExternalUrl(orgEntry.sourceUrl || '', '');
  const officialUrl = sanitizeExternalUrl(orgEntry.officialUrl || '', '');

  // Only accept mentors with BOTH valid HTTPS profileUrl and official sourceUrl
  const rawMentors = Array.isArray(orgEntry.verifiedMentors) ? orgEntry.verifiedMentors : [];
  const verifiedMentors = [];
  let unverifiedMentorCount = 0;
  for (const m of rawMentors) {
    const name = typeof m?.name === 'string' ? m.name.trim() : '';
    const profileUrl = sanitizeHttpsOnly(m?.profileUrl || '');
    const mentorSourceUrl = sanitizeHttpsOnly(m?.sourceUrl || '');
    if (name && profileUrl && mentorSourceUrl) {
      verifiedMentors.push({ name, profileUrl, sourceUrl: mentorSourceUrl, provenance: 'verified' });
    } else if (name) {
      unverifiedMentorCount += 1;
    }
  }

  // Contributing guidelines link from inspected repo when available
  const paths = analysisData ? collectTreePaths(analysisData) : [];
  const contributingPath = findMatchingPath(paths, CONTRIBUTING_PATH_RE);
  const contributingUrl = contributingPath ? buildGithubPathLink(analysisData, contributingPath) : '';

  const guidelines = [];
  if (ideasUrl) {
    guidelines.push({
      label: 'Official project ideas & mentoring page',
      url: ideasUrl,
      provenance: 'verified',
    });
  }
  if (sourceUrl) {
    guidelines.push({
      label: `Official ${orgEntry.programLabel} org listing`,
      url: sourceUrl,
      provenance: 'verified',
    });
  }
  if (contributingUrl) {
    guidelines.push({
      label: `Repository ${contributingPath}`,
      url: contributingUrl,
      provenance: 'verified',
    });
  }

  const communityChannels = extractCommunityChannels({
    orgEntry,
    readmeText: analysisData?.readmeText || '',
  });

  // Historical participation & separate student intake evidence (never conflates archived projects with students)
  const intakeData = orgEntry.intake || null;
  const participation =
    orgEntry.programKey === 'gsoc'
      ? {
          status: orgEntry.hasActualIntake
            ? intakeData?.availability?.status === 'HISTORICAL'
              ? 'historical'
              : 'verified'
            : orgEntry.verifiedProjectCount !== null
              ? 'partial'
              : 'unavailable',
          provenance: orgEntry.hasActualIntake
            ? 'verified'
            : orgEntry.verifiedProjectCount !== null
              ? 'historical'
              : 'unavailable',
          summary:
            orgEntry.verifiedProjectCount !== null
              ? `${orgEntry.verifiedProjectCount} archived ${orgEntry.year} ${orgEntry.verifiedProjectCount === 1 ? 'project' : 'projects'} with GitHub links in snapshot (NOT accepted student count; ${orgEntry.hasActualIntake ? `student intake: ${orgEntry.intakeLabel}` : 'actual student intake unavailable'}).`
              : `No archived ${orgEntry.year} project count in snapshot (total student intake unavailable).`,
          detail: orgEntry.intakeDetail,
          intake: intakeData,
          evidenceLinks: (orgEntry.representativeRepos || [])
            .map((r) => ({
              label: r.fullName,
              url: sanitizeExternalUrl(r.officialSourceUrl || '', ''),
            }))
            .filter((l) => l.url)
            .slice(0, 6),
        }
      : {
          status: orgEntry.hasActualIntake ? 'verified' : 'partial',
          provenance: 'verified',
          summary: orgEntry.hasActualIntake
            ? `Listed in official ${orgEntry.programLabel} project directory (student intake: ${orgEntry.intakeLabel}).`
            : `Listed in official ${orgEntry.programLabel} project directory; student intake count is unavailable.`,
          detail: orgEntry.intakeDetail,
          intake: intakeData,
          evidenceLinks: sourceUrl ? [{ label: `Official ${orgEntry.programLabel} directory`, url: sourceUrl }] : [],
        };

  // Publicly observable maintainer responsiveness: NEVER claim "friendly" or "responsive" without data
  let responsiveness = {
    status: 'unavailable',
    provenance: 'unavailable',
    label: 'Not checked yet',
    detail:
      'Public issue activity has not been sampled. Mentor friendliness and PR review speed cannot be inferred automatically.',
    sampleCount: 0,
    unassignedCount: 0,
    latestUpdatedAt: null,
  };

  const validIssues = Array.isArray(issuesSample) ? issuesSample.filter(Boolean) : [];
  if (validIssues.length > 0) {
    const unassignedCount = validIssues.filter((i) => i.isUnassigned).length;
    const commentCounts = validIssues
      .map((i) => (Number.isFinite(Number(i.commentsCount)) ? Number(i.commentsCount) : 0))
      .sort((a, b) => a - b);
    const mid = Math.floor(commentCounts.length / 2);
    const medianComments =
      commentCounts.length % 2 === 1
        ? commentCounts[mid]
        : (commentCounts[mid - 1] + commentCounts[mid]) / 2;
    const latestUpdatedAt = validIssues
      .map((i) => i.updatedAt)
      .filter((d) => typeof d === 'string' && !Number.isNaN(Date.parse(d)))
      .sort((a, b) => Date.parse(b) - Date.parse(a))[0] || null;

    responsiveness = {
      status: 'observed',
      provenance: 'verified',
      label: `${validIssues.length} open issues sampled`,
      detail: `${unassignedCount} of ${validIssues.length} unassigned · median ${medianComments} comments${
        latestUpdatedAt ? ` · latest update ${latestUpdatedAt.slice(0, 10)}` : ''
      }. Public issue timestamps only; does not measure mentor friendliness or PR review speed.`,
      sampleCount: validIssues.length,
      unassignedCount,
      latestUpdatedAt,
    };
  }

  const hasAnySignal = verifiedMentors.length > 0 || guidelines.length > 0 || communityChannels.length > 0;
  const mentorshipStatus =
    verifiedMentors.length > 0 && guidelines.length > 0
      ? 'available'
      : hasAnySignal
        ? 'partial'
        : 'unavailable';

  const statusLabel =
    mentorshipStatus === 'available'
      ? 'Mentorship info available'
      : mentorshipStatus === 'partial'
        ? 'Partial mentorship info'
        : 'Mentorship info unavailable';

  return Object.freeze({
    status: mentorshipStatus,
    statusLabel,
    namedMentors: Object.freeze(verifiedMentors),
    unverifiedMentorCount,
    evidenceYear: orgEntry.year || null,
    isHistorical: Boolean(orgEntry.isHistorical),
    seasonStatus: orgEntry.seasonStatus || (orgEntry.isHistorical ? 'HISTORICAL' : 'CURRENT'),
    currentSeasonStatus: orgEntry.isHistorical
      ? `Historical ${orgEntry.year} evidence only — current-season mentorship not verified.`
      : 'Derived from active season source.',
    mentorsNote:
      verifiedMentors.length > 0
        ? `${verifiedMentors.length} verified mentor ${verifiedMentors.length === 1 ? 'entry' : 'entries'} (${orgEntry.year || 'snapshot'}) with official source links.${unverifiedMentorCount > 0 ? ` ${unverifiedMentorCount} unverified record(s) excluded.` : ''}${orgEntry.isHistorical ? ` Historical ${orgEntry.year} evidence — does not confirm current-season mentorship.` : ''}`
        : unverifiedMentorCount > 0
          ? `No verified mentor profiles found (${unverifiedMentorCount} unverified record(s) excluded due to missing profile/source link).`
          : 'Named mentors and mentor profile links are not published in this snapshot.',
    guidelines: Object.freeze(guidelines),
    communityChannels: Object.freeze(communityChannels),
    channelsNote:
      communityChannels.length > 0
        ? `Found ${communityChannels.length} verified community ${communityChannels.length === 1 ? 'link' : 'links'}${orgEntry.year ? ` (snapshot year: ${orgEntry.year})` : ''}.`
        : analysisData
          ? 'No Discord, Slack, Zulip, Matrix, forum, or mailing list links were detected in org links or README.'
          : 'No community links listed in snapshot. Inspect Repository Docs to check README links.',
    officialUrl,
    participation: Object.freeze(participation),
    responsiveness: Object.freeze(responsiveness),
  });
}

function makeDocCheck(id, label, status, provenance, detail, evidenceUrl = '') {
  return Object.freeze({ id, label, status, provenance, detail, evidenceUrl });
}

function buildAnalysisSignature(analysisData) {
  if (!analysisData || typeof analysisData !== 'object') return '';
  const readmeLen = typeof analysisData.readmeText === 'string' ? analysisData.readmeText.length : -1;
  const treeLen = Array.isArray(analysisData.treeEntries) ? analysisData.treeEntries.length : -1;
  const setupLen = Array.isArray(analysisData.setupGuides) ? analysisData.setupGuides.length : -1;
  const langKey = typeof analysisData.metadata?.language === 'string' ? analysisData.metadata.language : '';
  const langCount = Array.isArray(analysisData.languages)
    ? analysisData.languages.length
    : analysisData.languages && typeof analysisData.languages === 'object'
      ? Object.keys(analysisData.languages).length
      : 0;
  const depCount = Number.isFinite(Number(analysisData.depData?.prodCount)) ? Number(analysisData.depData.prodCount) : -1;
  const archived = analysisData.metadata?.archived === true ? 'T' : analysisData.metadata?.archived === false ? 'F' : 'U';
  const errs = [
    analysisData.readmeError ? analysisData.readmeError.kind || '1' : '0',
    analysisData.treeError ? '1' : '0',
    analysisData.contentsError ? '1' : '0',
  ].join('');
  return [
    analysisData.commitSha || '',
    analysisData.fetchedAt || '',
    readmeLen,
    treeLen,
    Boolean(analysisData.treeTruncated),
    setupLen,
    langKey,
    langCount,
    depCount,
    archived,
    errs,
    typeof analysisData.ciWorkflowPath === 'string' ? analysisData.ciWorkflowPath : '',
  ].join('|');
}

function getStaticDocSignals(analysisData) {
  if (!analysisData || typeof analysisData !== 'object') return null;
  const signature = buildAnalysisSignature(analysisData);
  const cachedHit = staticDocSignalsCache.get(analysisData);
  if (cachedHit && cachedHit.signature === signature) {
    return cachedHit.signals;
  }

  const paths = collectTreePaths(analysisData);
  const treeKnownComplete =
    paths.length > 0 && !analysisData.treeTruncated && !analysisData.treeError && !analysisData.contentsError;
  const treeUnavailable = Boolean(analysisData.contentsError || (analysisData.treeError && paths.length === 0));
  const treeTruncated = Boolean(analysisData.treeTruncated);

  const rawReadme = typeof analysisData.readmeText === 'string' ? analysisData.readmeText.trim() : '';
  const readmeText = rawReadme.slice(0, MAX_README_SCAN_CHARS);
  const readmeTruncated = rawReadme.length > MAX_README_SCAN_CHARS || Boolean(analysisData.readmeTruncated);
  const readmeErr = analysisData.readmeError || null;
  const readmeMissing404 = Boolean(readmeErr && (readmeErr.kind === 'not-found' || readmeErr.status === 404));
  const readmeApiUnavailable = Boolean(readmeErr && !readmeMissing404);
  const headings = extractReadmeHeadings(readmeText);

  const setupGuides = Array.isArray(analysisData.setupGuides)
    ? analysisData.setupGuides.filter((g) => g && typeof g === 'object')
    : [];
  const envData = analysisData.envData && typeof analysisData.envData === 'object' ? analysisData.envData : {};
  const depData = analysisData.depData && typeof analysisData.depData === 'object' ? analysisData.depData : {};
  const envEntries = Array.isArray(envData.entries) ? envData.entries.filter((e) => e && typeof e === 'object') : [];
  const depList = Array.isArray(depData.allDependencies) ? depData.allDependencies.filter((d) => d && typeof d.name === 'string') : [];

  // Tool & version discovery (version files + manifest + README mentions)
  const versionFiles = paths.filter((p) => VERSION_PIN_PATH_RE.test(p)).slice(0, 6);
  const tools = [];
  const seenTools = new Set();
  for (const vf of versionFiles) {
    const base = vf.split('/').pop();
    if (!seenTools.has(base)) {
      seenTools.add(base);
      tools.push({ label: base, source: 'tree', provenance: 'verified' });
    }
  }
  if (depData.manifestType && depData.manifestType !== 'none' && !String(depData.manifestType).startsWith('malformed')) {
    if (!seenTools.has(depData.manifestType)) {
      seenTools.add(depData.manifestType);
      tools.push({ label: depData.manifestType, source: 'manifest', provenance: 'verified' });
    }
  }
  if (analysisData.metadata?.language && !seenTools.has(analysisData.metadata.language)) {
    seenTools.add(analysisData.metadata.language);
    tools.push({ label: analysisData.metadata.language, source: 'metadata', provenance: 'verified' });
  }
  for (const rule of TOOL_VERSION_PATTERNS) {
    const m = readmeText.match(rule.re);
    if (m) {
      const label = m[1] ? `${rule.name} ${m[1]}` : rule.name;
      if (!seenTools.has(label)) {
        seenTools.add(label);
        tools.push({ label, source: 'readme', provenance: m[1] ? 'verified' : 'estimate' });
      }
    }
  }

  // External services / DB / containers
  const containerFiles = paths.filter((p) => CONTAINER_CONFIG_PATH_RE.test(p)).slice(0, 4);
  const servicesDetected = [];
  for (const svc of EXTERNAL_SERVICE_RULES) {
    const depMatch = depList.find((d) => svc.depRe.test(d.name));
    const envMatch = envEntries.find(
      (e) => svc.envRe.test(String(e.key || '')) || (svc.name !== 'Docker / Containers' && svc.readmeRe.test(String(e.value || '')))
    );
    const readmeMatch = svc.readmeRe.test(readmeText);
    const hasContainerTree = svc.name === 'Docker / Containers' && containerFiles.length > 0;
    if (depMatch || envMatch || readmeMatch || hasContainerTree) {
      servicesDetected.push({
        name: svc.name,
        provenance: depMatch || envMatch || hasContainerTree ? 'verified' : 'estimate',
        evidence: depMatch
          ? `dependency ${depMatch.name}`
          : envMatch
            ? `env key ${envMatch.key}`
            : hasContainerTree
              ? containerFiles[0]
              : 'README mention',
      });
    }
  }

  // Discoverable docs links (repo files + safe HTTPS doc links in README)
  const discoverableLinks = [];
  const seenUrls = new Set();
  const addDocLink = (label, url, provenance = 'verified') => {
    const safe = sanitizeHttpsOnly(url);
    if (!safe) return;
    const key = safe.toLowerCase();
    if (seenUrls.has(key)) return;
    seenUrls.add(key);
    discoverableLinks.push({ label, url: safe, provenance });
  };
  if (readmeText.length > 0) addDocLink('README.md', buildGithubPathLink(analysisData, 'README.md'), 'verified');
  const gsPath = findMatchingPath(paths, GETTING_STARTED_PATH_RE);
  if (gsPath) addDocLink(gsPath, buildGithubPathLink(analysisData, gsPath), 'verified');
  const contribPath = findMatchingPath(paths, CONTRIBUTING_PATH_RE);
  if (contribPath) addDocLink(contribPath, buildGithubPathLink(analysisData, contribPath), 'verified');
  const cocPath = findMatchingPath(paths, COC_PATH_RE);
  if (cocPath) addDocLink(cocPath, buildGithubPathLink(analysisData, cocPath), 'verified');
  const ciPath = typeof analysisData.ciWorkflowPath === 'string' ? analysisData.ciWorkflowPath : '';
  if (ciPath) addDocLink(ciPath, buildGithubPathLink(analysisData, ciPath), 'verified');
  if (readmeText.length > 0) {
    const urlMatches = readmeText.match(URL_IN_TEXT_RE) || [];
    for (const u of urlMatches) {
      if (DOCS_EXTERNAL_URL_RE.test(u)) {
        addDocLink('External documentation link', u.replace(/[.,;:]+$/, ''), 'verified');
      }
      if (discoverableLinks.length >= 8) break;
    }
  }

  const signals = Object.freeze({
    paths,
    treeKnownComplete,
    treeUnavailable,
    treeTruncated,
    rawReadmeLen: rawReadme.length,
    readmeText,
    readmeTruncated,
    readmeMissing404,
    readmeApiUnavailable,
    readmeErr,
    headings,
    setupGuides,
    envData,
    depData,
    envEntries,
    depList,
    tools: Object.freeze(tools),
    containerFiles: Object.freeze(containerFiles),
    servicesDetected: Object.freeze(servicesDetected),
    discoverableLinks: Object.freeze(discoverableLinks),
    gsPath,
    contribPath,
    cocPath,
  });
  staticDocSignalsCache.set(analysisData, { signature, signals });
  return signals;
}

/**
 * Evaluates repository documentation quality and static setup readiness deterministically.
 * Never executes repository scripts or fabricates evidence when data is missing or errored.
 */
export function evaluateOrgDocumentation(analysisData, { nowMs = Date.now() } = {}) {
  const unavailableTemplate = [
    ['readme', 'README availability & structure'],
    ['gettingStarted', 'Getting-started guide'],
    ['contributing', 'CONTRIBUTING.md'],
    ['setupClarity', 'Development setup & environment'],
    ['issuePrGuidelines', 'Issue & PR contribution guidelines'],
    ['testing', 'Testing instructions'],
    ['codeOfConduct', 'Code of Conduct'],
    ['freshness', 'Documentation freshness'],
  ];

  const emptyStages = Object.freeze({
    fileExists: Object.freeze({ met: false, provenance: 'unavailable', detail: 'Repository files not inspected yet.' }),
    usefulInstructionsExist: Object.freeze({ met: false, provenance: 'unavailable', detail: 'Setup instructions not inspected yet.' }),
    sufficientlySpecific: Object.freeze({ met: false, provenance: 'unavailable', detail: 'Specific commands and requirements not inspected yet.' }),
    setupStepsVerifiable: Object.freeze({ met: false, provenance: 'unavailable', detail: 'Manifest and CI cross-checks not inspected yet.' }),
    beginnerContributionGuidanceExists: Object.freeze({ met: false, provenance: 'unavailable', detail: 'Contributor guidance not inspected yet.' }),
  });

  const unavailableSetupReadiness = Object.freeze({
    classification: 'Insufficient Information',
    provenance: 'unavailable',
    summary: 'Repository has not been inspected yet; setup steps, tools, environment variables, and external dependencies are unknown.',
    confidenceNote: 'Assessed statically from repository files without executing scripts; inspect repository docs to evaluate setup readiness.',
    toolsAndVersions: Object.freeze({ status: 'unavailable', provenance: 'unavailable', items: Object.freeze([]), detail: 'Not inspected yet.' }),
    dependencyInstall: Object.freeze({ status: 'unavailable', provenance: 'unavailable', commands: Object.freeze([]), detail: 'Not inspected yet.' }),
    envRequirements: Object.freeze({ status: 'unavailable', provenance: 'unavailable', count: null, secretCount: 0, requiredCount: 0, detail: 'Not inspected yet.' }),
    configComplexity: Object.freeze({ level: 'Unavailable', provenance: 'unavailable', detail: 'Not inspected yet.' }),
    externalServices: Object.freeze({ status: 'unavailable', provenance: 'unavailable', items: Object.freeze([]), detail: 'Not inspected yet.' }),
    buildAndTestCommands: Object.freeze({ status: 'unavailable', provenance: 'unavailable', commands: Object.freeze([]), detail: 'Not inspected yet.' }),
    missingOrAmbiguousSteps: Object.freeze(['Repository documentation, manifests, and environment templates have not been inspected yet.']),
    evidence: Object.freeze({
      verified: Object.freeze([]),
      estimated: Object.freeze([]),
      unavailable: Object.freeze(['README.md, CONTRIBUTING.md, setup commands, env templates, and test scripts have not been fetched.']),
    }),
  });

  if (!analysisData || typeof analysisData !== 'object') {
    return Object.freeze({
      classification: 'Insufficient Information',
      tone: 'default',
      ratio: null,
      evaluatedCount: 0,
      treeKnownComplete: false,
      summary:
        'Repository files have not been inspected yet. Click Inspect Repository Docs or Analyze Repo to check README, CONTRIBUTING.md, setup, testing, and Code of Conduct.',
      reasons: Object.freeze(['No cached or live repository analysis is loaded for this organization.']),
      checks: Object.freeze(
        unavailableTemplate.map(([id, label]) =>
          makeDocCheck(id, label, 'unavailable', 'unavailable', 'Not inspected yet (avoids bulk GitHub crawling).')
        )
      ),
      documentationStages: emptyStages,
      documentationQuality: Object.freeze({
        classification: 'Insufficient Information',
        rating: 'Insufficient Information',
        provenance: 'unavailable',
        summary: 'No inspected repository documentation available.',
      }),
      setupReadiness: unavailableSetupReadiness,
      testingReadiness: Object.freeze({
        rating: 'Insufficient Information',
        provenance: 'unavailable',
        statusLabel: 'Unavailable',
        detail: 'Test scripts and instructions have not been inspected yet.',
        commands: Object.freeze([]),
      }),
      contributionGuidance: Object.freeze({
        rating: 'Insufficient Information',
        provenance: 'unavailable',
        statusLabel: 'Unavailable',
        detail: 'CONTRIBUTING.md and templates have not been inspected yet.',
      }),
      missingDocumentation: Object.freeze([]),
      discoverableLinks: Object.freeze([]),
      evidence: unavailableSetupReadiness.evidence,
      fetchedAt: null,
      provenanceNote: 'Assessment requires observed repository files; missing checks are marked Unavailable, never penalized.',
    });
  }

  const sig = getStaticDocSignals(analysisData);
  const {
    paths,
    treeKnownComplete,
    treeUnavailable,
    treeTruncated,
    rawReadmeLen,
    readmeText,
    readmeTruncated,
    readmeMissing404,
    readmeApiUnavailable,
    readmeErr,
    headings,
    setupGuides,
    envData,
    depData,
    envEntries,
    tools,
    containerFiles,
    servicesDetected,
    discoverableLinks,
    gsPath,
    contribPath,
    cocPath,
  } = sig;

  const hasSetupHeading = headings.some((h) => SETUP_HEADING_RE.test(h));
  const hasTestHeading = headings.some((h) => TEST_HEADING_RE.test(h));
  const hasReadmeInstallCmd = README_INSTALL_PROSE_RE.test(readmeText);
  const hasReadmeTestCmd = README_TEST_PROSE_RE.test(readmeText);
  const hasInstallGuide = setupGuides.some(
    (g) => (g.category === 'install' || g.category === 'dev') && g.confidence !== 'Not verified'
  );
  const hasBuildGuide = setupGuides.some((g) => g.category === 'build' && g.confidence !== 'Not verified');
  const hasTestGuide = setupGuides.some((g) => g.category === 'test' && g.confidence !== 'Not verified');
  const hasLockfileConflict = setupGuides.some((g) => g.isWarning && /lockfile|package manager/i.test(`${g.title || ''} ${g.note || ''}`));
  const confirmedGuides = setupGuides.filter((g) => g.command && g.confidence === 'Repository-confirmed');
  const installCommands = setupGuides.filter((g) => g.command && (g.category === 'install' || g.category === 'dev'));
  const buildCommands = setupGuides.filter((g) => g.command && g.category === 'build');
  const testCommands = setupGuides.filter((g) => g.command && g.category === 'test');
  const readmeOnlyGuides = setupGuides.filter((g) => g.command && g.confidence === 'Not verified');
  const hasAnyStructuredGuideCmd = installCommands.length > 0 || buildCommands.length > 0 || testCommands.length > 0;

  const verifiedEvidence = [];
  const estimatedEvidence = [];
  const unavailableEvidence = [];
  const checks = [];
  const reasons = [];

  // 1. README availability, useful instructions & specificity (file existence !== quality)
  const readmeHasActionableContent =
    hasSetupHeading || hasReadmeInstallCmd || hasReadmeTestCmd || hasTestHeading || hasInstallGuide;

  if (readmeText.length > 0) {
    const wellStructured = readmeText.length >= 400 && headings.length >= 2 && readmeHasActionableContent;
    const detail = wellStructured
      ? `README found (${rawReadmeLen} chars, ${headings.length} headings) with actionable setup/usage sections.${readmeTruncated ? ' (README scan truncated cleanly.)' : ''}`
      : !readmeHasActionableContent
        ? `README file exists (${rawReadmeLen} chars, ${headings.length} heading${headings.length === 1 ? '' : 's'}), but contains no usable installation, setup, or testing instructions.`
        : `README exists (${rawReadmeLen} chars, ${headings.length} heading${headings.length === 1 ? '' : 's'}), though setup or contribution instructions are brief.`;
    checks.push(
      makeDocCheck(
        'readme',
        'README availability & structure',
        wellStructured ? 'pass' : 'partial',
        'verified',
        detail,
        buildGithubPathLink(analysisData, 'README.md')
      )
    );
    if (wellStructured) {
      verifiedEvidence.push(`README.md verified (${rawReadmeLen} chars, ${headings.length} headings, setup guidance present).`);
    } else if (!readmeHasActionableContent) {
      reasons.push('README exists, but contains no usable installation or setup instructions.');
      verifiedEvidence.push(`README.md exists (${rawReadmeLen} chars), but lacks setup/test instructions.`);
    } else {
      reasons.push('README exists but is brief or lacks clear section headings.');
      verifiedEvidence.push(`README.md exists (${rawReadmeLen} chars) with limited structure.`);
    }
  } else if (readmeApiUnavailable) {
    checks.push(
      makeDocCheck(
        'readme',
        'README availability & structure',
        'unavailable',
        'unavailable',
        `README could not be fetched (${readmeErr?.message || 'API error'}).`
      )
    );
    reasons.push('README check was unavailable due to a fetch error.');
    unavailableEvidence.push(`README fetch failed (${readmeErr?.message || 'API error'}).`);
  } else {
    checks.push(
      makeDocCheck(
        'readme',
        'README availability & structure',
        'missing',
        'verified',
        readmeMissing404 ? 'No README file found (GitHub returned 404).' : 'README file is empty or missing.'
      )
    );
    reasons.push('No usable README file was found in the repository.');
    verifiedEvidence.push('No usable README.md found.');
  }

  // 2. Getting-started guide availability
  const hasGsHeading = headings.some((h) => GETTING_STARTED_HEADING_RE.test(h));
  const hasDocsFolder = paths.some((p) => /^docs(?:\/|$)/i.test(p));
  if (gsPath || (hasGsHeading && (readmeHasActionableContent || readmeText.length >= 250))) {
    checks.push(
      makeDocCheck(
        'gettingStarted',
        'Getting-started guide',
        'pass',
        'verified',
        gsPath ? `Found guide at ${gsPath}.` : 'README includes a getting-started or quick-start heading.',
        buildGithubPathLink(analysisData, gsPath || 'README.md')
      )
    );
    verifiedEvidence.push(gsPath ? `Getting-started guide at ${gsPath}.` : 'README getting-started section.');
  } else if (hasDocsFolder) {
    checks.push(
      makeDocCheck(
        'gettingStarted',
        'Getting-started guide',
        'partial',
        'verified',
        'A docs/ folder exists, though no standalone getting-started guide was matched by filename.'
      )
    );
  } else if (treeUnavailable || (treeTruncated && !readmeText)) {
    checks.push(
      makeDocCheck('gettingStarted', 'Getting-started guide', 'unavailable', 'unavailable', 'Repository tree incomplete or unavailable.')
    );
    unavailableEvidence.push('Getting-started guide check incomplete due to unavailable/truncated tree.');
  } else {
    checks.push(
      makeDocCheck('gettingStarted', 'Getting-started guide', 'missing', 'verified', 'No getting-started guide or docs/ folder detected.')
    );
    reasons.push('No dedicated getting-started guide was detected.');
  }

  // 3. CONTRIBUTING.md
  if (contribPath) {
    checks.push(
      makeDocCheck(
        'contributing',
        'CONTRIBUTING.md',
        'pass',
        'verified',
        `Found ${contribPath} (static check confirms presence, not beginner review quality inside the file).`,
        buildGithubPathLink(analysisData, contribPath)
      )
    );
    reasons.push(`${contribPath} provides contributor instructions.`);
    verifiedEvidence.push(`Contributor guide file ${contribPath} exists.`);
  } else if (treeUnavailable || treeTruncated) {
    checks.push(
      makeDocCheck(
        'contributing',
        'CONTRIBUTING.md',
        'unavailable',
        'unavailable',
        treeTruncated ? 'Tree truncated by GitHub; CONTRIBUTING.md could not be confirmed.' : 'File tree unavailable.'
      )
    );
    reasons.push('CONTRIBUTING.md could not be verified because the repository file tree is incomplete.');
    unavailableEvidence.push(treeTruncated ? 'CONTRIBUTING.md unverified (repository tree truncated).' : 'CONTRIBUTING.md unavailable (tree fetch error).');
  } else {
    checks.push(
      makeDocCheck('contributing', 'CONTRIBUTING.md', 'missing', 'verified', 'No CONTRIBUTING.md found in root, .github/, or docs/.')
    );
    reasons.push('No CONTRIBUTING.md was found in root, .github/, or docs/.');
    verifiedEvidence.push('No CONTRIBUTING.md found.');
  }

  // 4. Development setup & environment requirements clarity
  const hasEnvTemplate = Boolean(envData.hasEnvFile);
  const referencesEnvWithoutTemplate =
    !hasEnvTemplate &&
    !analysisData.envError &&
    (envEntries.length > 0 || (readmeText.length > 0 && README_ENV_MENTION_RE.test(readmeText)));
  const hasConcreteInstall = hasInstallGuide || hasReadmeInstallCmd;

  if ((hasSetupHeading || hasConcreteInstall) && (hasInstallGuide || hasEnvTemplate) && !hasLockfileConflict && !referencesEnvWithoutTemplate) {
    checks.push(
      makeDocCheck(
        'setupClarity',
        'Development setup & environment',
        'pass',
        confirmedGuides.length > 0 || (hasSetupHeading && hasInstallGuide) ? 'verified' : 'estimate',
        `Setup steps cover installation${hasInstallGuide ? ' with detected manifest/setup commands' : ` with ${envData.fileName} template`}.`,
        hasEnvTemplate ? buildGithubPathLink(analysisData, envData.fileName) : ''
      )
    );
    verifiedEvidence.push(`Setup instructions cross-checked${installCommands.length > 0 ? ` (${installCommands[0].command})` : ''}${hasEnvTemplate ? ` with ${envData.fileName}` : ''}.`);
  } else if (hasSetupHeading || hasInstallGuide || hasEnvTemplate || hasReadmeInstallCmd || hasBuildGuide) {
    const gapNotes = [];
    if (hasLockfileConflict) gapNotes.push('conflicting lockfiles make the package manager ambiguous');
    if (referencesEnvWithoutTemplate) gapNotes.push('environment variables referenced without an .env.example template');
    if (!hasConcreteInstall) gapNotes.push('README describes setup without specific install commands');
    else if (!hasInstallGuide) gapNotes.push('commands appear only in prose/README without confirmed manifest scripts');
    checks.push(
      makeDocCheck(
        'setupClarity',
        'Development setup & environment',
        'partial',
        'estimate',
        `Setup instructions are incomplete or unverified: ${gapNotes.join('; ') || 'partial setup details detected'}.`
      )
    );
    reasons.push(`Development setup is only partially documented${gapNotes.length ? ` (${gapNotes.join(', ')})` : ''}.`);
    estimatedEvidence.push(`Partial setup signals (${gapNotes.join('; ') || 'partial setup'}).`);
  } else if ((readmeApiUnavailable || analysisData.manifestError) && (treeUnavailable || analysisData.manifestError)) {
    checks.push(
      makeDocCheck('setupClarity', 'Development setup & environment', 'unavailable', 'unavailable', 'README and manifest files were unavailable.')
    );
    unavailableEvidence.push('Setup & manifest instructions could not be fetched.');
  } else {
    checks.push(
      makeDocCheck(
        'setupClarity',
        'Development setup & environment',
        'missing',
        'verified',
        'No setup heading, install/dev command, or .env template detected.'
      )
    );
    reasons.push('Local development setup instructions were not found.');
    verifiedEvidence.push('No local install command or setup guide detected.');
  }

  // 5. Issue & PR contribution guidelines
  const prTemplatePath = findMatchingPath(paths, PR_TEMPLATE_PATH_RE);
  const issueTemplatePath = findMatchingPath(paths, ISSUE_TEMPLATE_PATH_RE);
  if (prTemplatePath && issueTemplatePath) {
    checks.push(
      makeDocCheck(
        'issuePrGuidelines',
        'Issue & PR contribution guidelines',
        'pass',
        'verified',
        `Found both ${prTemplatePath} and ${issueTemplatePath}.`,
        buildGithubPathLink(analysisData, prTemplatePath)
      )
    );
    verifiedEvidence.push(`Issue and PR templates present (${prTemplatePath}, ${issueTemplatePath}).`);
  } else if (prTemplatePath || issueTemplatePath) {
    const found = prTemplatePath || issueTemplatePath;
    checks.push(
      makeDocCheck(
        'issuePrGuidelines',
        'Issue & PR contribution guidelines',
        'partial',
        'verified',
        `Found ${found}; the companion ${prTemplatePath ? 'issue' : 'PR'} template was not detected.`,
        buildGithubPathLink(analysisData, found)
      )
    );
  } else if (treeUnavailable || treeTruncated) {
    checks.push(
      makeDocCheck('issuePrGuidelines', 'Issue & PR contribution guidelines', 'unavailable', 'unavailable', 'Repository tree incomplete or unavailable.')
    );
  } else {
    checks.push(
      makeDocCheck(
        'issuePrGuidelines',
        'Issue & PR contribution guidelines',
        'missing',
        'verified',
        'No .github/ pull request or issue templates detected.'
      )
    );
  }

  // 6. Testing instructions
  const hasCi = Boolean(analysisData.ciWorkflowPath);
  if (hasTestGuide && (hasTestHeading || hasReadmeTestCmd)) {
    checks.push(
      makeDocCheck(
        'testing',
        'Testing instructions',
        'pass',
        'verified',
        `Both README testing instructions and manifest/CI test command detected${testCommands[0]?.command ? ` (${testCommands[0].command})` : ''}.`,
        analysisData.ciWorkflowPath ? buildGithubPathLink(analysisData, analysisData.ciWorkflowPath) : ''
      )
    );
    verifiedEvidence.push(`Testing verified via README and test command${testCommands[0]?.command ? ` (${testCommands[0].command})` : ''}.`);
  } else if (hasTestGuide || hasTestHeading || hasReadmeTestCmd) {
    checks.push(
      makeDocCheck(
        'testing',
        'Testing instructions',
        'pass',
        hasTestGuide ? 'verified' : 'estimate',
        hasTestGuide
          ? `Detected test command in project manifest/config${testCommands[0]?.command ? ` (${testCommands[0].command})` : ''}, though README test walkthrough is limited.`
          : 'README includes testing instructions, though no manifest test script was matched.',
        analysisData.ciWorkflowPath ? buildGithubPathLink(analysisData, analysisData.ciWorkflowPath) : ''
      )
    );
    if (hasTestGuide) {
      verifiedEvidence.push(`Manifest/config test command found (${testCommands[0]?.command || 'test script'}).`);
    } else {
      estimatedEvidence.push('README mentions testing without a matched manifest test script.');
    }
  } else if (hasCi) {
    checks.push(
      makeDocCheck(
        'testing',
        'Testing instructions',
        'partial',
        'estimate',
        `CI workflow detected (${analysisData.ciWorkflowPath}), but no local test instructions or test script were matched.`,
        buildGithubPathLink(analysisData, analysisData.ciWorkflowPath)
      )
    );
    reasons.push('CI exists, but clear local testing instructions were not found.');
    estimatedEvidence.push(`CI workflow (${analysisData.ciWorkflowPath}) exists without local test commands.`);
  } else if (readmeApiUnavailable && (analysisData.manifestError || treeUnavailable)) {
    checks.push(
      makeDocCheck('testing', 'Testing instructions', 'unavailable', 'unavailable', 'README and manifest files were unavailable.')
    );
    unavailableEvidence.push('Testing scripts and README test sections could not be inspected.');
  } else {
    checks.push(
      makeDocCheck('testing', 'Testing instructions', 'missing', 'verified', 'No test scripts, test heading, or CI workflow detected.')
    );
    reasons.push('Testing instructions were not found.');
    verifiedEvidence.push('No test command or README testing instructions found.');
  }

  // 7. Code of Conduct
  if (cocPath) {
    checks.push(
      makeDocCheck(
        'codeOfConduct',
        'Code of Conduct',
        'pass',
        'verified',
        `Found ${cocPath}.`,
        buildGithubPathLink(analysisData, cocPath)
      )
    );
    verifiedEvidence.push(`Code of Conduct found at ${cocPath}.`);
  } else if (treeUnavailable || treeTruncated) {
    checks.push(
      makeDocCheck('codeOfConduct', 'Code of Conduct', 'unavailable', 'unavailable', 'Repository tree incomplete or unavailable.')
    );
  } else {
    checks.push(
      makeDocCheck('codeOfConduct', 'Code of Conduct', 'missing', 'verified', 'No CODE_OF_CONDUCT file found in root, .github/, or docs/.')
    );
  }

  // 8. Documentation freshness (estimate based on repo push date)
  const pushedAt = analysisData.metadata?.pushed_at || null;
  if (pushedAt && !Number.isNaN(Date.parse(pushedAt))) {
    const ageDays = Math.max(0, Math.floor((nowMs - Date.parse(pushedAt)) / 86_400_000));
    const pushDateStr = pushedAt.slice(0, 10);
    if (ageDays <= DOC_FRESH_DAYS) {
      checks.push(
        makeDocCheck(
          'freshness',
          'Documentation freshness',
          'pass',
          'estimate',
          `Repository pushed ${pushDateStr} (${ageDays}d ago). Individual doc file commit dates were not fetched.`
        )
      );
      estimatedEvidence.push(`Repo last pushed ${pushDateStr} (estimated doc activity).`);
    } else if (ageDays <= DOC_YEAR_DAYS) {
      checks.push(
        makeDocCheck(
          'freshness',
          'Documentation freshness',
          'partial',
          'estimate',
          `Repository last pushed ${pushDateStr} (${ageDays}d ago). Individual doc file commit dates were not fetched.`
        )
      );
      estimatedEvidence.push(`Repo last pushed ${pushDateStr} (${ageDays}d ago).`);
    } else {
      checks.push(
        makeDocCheck(
          'freshness',
          'Documentation freshness',
          'missing',
          'estimate',
          `Repository last pushed ${pushDateStr} (${ageDays}d ago); documentation may be outdated.`
        )
      );
      reasons.push(`Repository has not been pushed since ${pushDateStr}; documentation may be stale.`);
      estimatedEvidence.push(`Repository appears inactive since ${pushDateStr}.`);
    }
  } else {
    checks.push(
      makeDocCheck('freshness', 'Documentation freshness', 'unavailable', 'unavailable', 'Repository last push date unavailable.')
    );
    unavailableEvidence.push('Repository push date unavailable.');
  }

  // Classify overall documentation quality across the 7 core documentation checks
  const coreChecks = checks.slice(0, 7);
  const evaluated = coreChecks.filter((c) => c.status !== 'unavailable');
  const passCount = evaluated.filter((c) => c.status === 'pass').length;
  const partialCount = evaluated.filter((c) => c.status === 'partial').length;
  const readmeStatus = checks[0]?.status;
  const contribStatus = checks[2]?.status;
  const setupStatus = checks[3]?.status;
  const testStatus = checks[5]?.status;

  let classification = 'Insufficient Information';
  let tone = 'default';
  let ratio = null;
  let summary = 'Too few documentation checks could be verified (missing or failed API data).';

  if (evaluated.length >= 3) {
    ratio = Number(((passCount + partialCount * 0.5) / evaluated.length).toFixed(2));
    if (ratio >= 0.72 && readmeStatus === 'pass' && contribStatus !== 'missing' && setupStatus !== 'missing') {
      classification = 'Beginner Friendly';
      tone = 'nominal';
      summary = `${passCount} of ${evaluated.length} checked documentation items pass, with actionable README setup${contribStatus === 'pass' ? ' and CONTRIBUTING guide' : ''}.`;
    } else if (ratio >= 0.4 || readmeStatus === 'pass' || (readmeStatus === 'partial' && (contribStatus === 'pass' || setupStatus !== 'missing'))) {
      classification = 'Partially Documented';
      tone = 'warning';
      summary = `${passCount} passed and ${partialCount} partial out of ${evaluated.length} checked items. Expect gaps when setting up or finding contributor guidelines.`;
    } else {
      classification = 'Difficult to Get Started';
      tone = 'critical';
      summary = `Only ${passCount} passed and ${partialCount} partial out of ${evaluated.length} checked items. Key onboarding and setup docs appear missing.`;
    }
  }

  if (reasons.length === 0) {
    reasons.push(summary);
  }

  // Distinct 5 documentation quality stages (Section 1)
  const fileExistsMet = readmeText.length > 0 || Boolean(contribPath) || Boolean(gsPath) || Boolean(cocPath);
  const usefulMet = readmeHasActionableContent || hasAnyStructuredGuideCmd;
  const specificMet = hasConcreteInstall && (testCommands.length > 0 || hasReadmeTestCmd || envEntries.length > 0 || tools.length > 0);
  const verifiableMet =
    !hasLockfileConflict &&
    (confirmedGuides.length > 0 ||
      (hasInstallGuide && (depData.hasManifest || hasSetupHeading) && (hasTestGuide || hasCi)) ||
      (hasInstallGuide && hasTestGuide && readmeText.length >= 250));
  const beginnerGuidanceMet = contribStatus === 'pass' && (checks[1]?.status === 'pass' || Boolean(prTemplatePath) || Boolean(issueTemplatePath));

  const documentationStages = Object.freeze({
    fileExists: Object.freeze({
      met: fileExistsMet,
      provenance: readmeApiUnavailable && treeUnavailable ? 'unavailable' : 'verified',
      detail: fileExistsMet
        ? 'Onboarding documentation files exist in the inspected repository.'
        : 'No README or contributor files were found.',
    }),
    usefulInstructionsExist: Object.freeze({
      met: usefulMet,
      provenance: readmeApiUnavailable && analysisData.manifestError ? 'unavailable' : 'verified',
      detail: usefulMet
        ? 'Actionable installation, development, or testing guidance was detected.'
        : 'Files exist without actionable installation or contributor setup instructions.',
    }),
    sufficientlySpecific: Object.freeze({
      met: specificMet,
      provenance: hasAnyStructuredGuideCmd || envEntries.length > 0 ? 'verified' : readmeText.length > 0 ? 'estimate' : 'unavailable',
      detail: specificMet
        ? 'Concrete commands, tool requirements, or test instructions were identified.'
        : 'Instructions lack concrete install/test commands or specific environment setup details.',
    }),
    setupStepsVerifiable: Object.freeze({
      met: verifiableMet,
      provenance: verifiableMet ? 'verified' : readmeOnlyGuides.length > 0 ? 'estimate' : 'unavailable',
      detail: verifiableMet
        ? 'Commands match repository manifests, setup configs, or CI (static check only; not executed).'
        : readmeOnlyGuides.length > 0
          ? 'Commands appear in README only without manifest/CI confirmation.'
          : 'Setup steps could not be cross-verified against manifests or CI.',
    }),
    beginnerContributionGuidanceExists: Object.freeze({
      met: beginnerGuidanceMet,
      provenance: treeUnavailable || treeTruncated ? 'unavailable' : 'verified',
      detail: beginnerGuidanceMet
        ? 'CONTRIBUTING.md and starter/template guidance are present.'
        : contribStatus === 'missing'
          ? 'Missing CONTRIBUTING.md limits beginner contribution guidance.'
          : 'Partial contributor guidance; getting-started or PR/issue templates may be missing.',
    }),
  });

  // Setup Readiness sub-evaluation & classification (Section 2)
  const secretCount = Number(envData.secretCount) || envEntries.filter((e) => e?.type?.isSecret || /SECRET|TOKEN|PASSWORD|API_KEY/i.test(String(e?.key || ''))).length;
  const requiredEnvCount = envEntries.filter((e) => e?.required).length;
  const envCount = Math.max(Number(envData.totalCount) || 0, envEntries.length);

  const missingOrAmbiguousSteps = [];
  if (readmeText.length > 0 && !readmeHasActionableContent && !hasInstallGuide) {
    missingOrAmbiguousSteps.push('README exists without usable installation or setup commands.');
  }
  if (!hasConcreteInstall && !readmeApiUnavailable) {
    missingOrAmbiguousSteps.push('No explicit dependency installation command was identified.');
  }
  if (hasLockfileConflict) {
    missingOrAmbiguousSteps.push('Conflicting package-manager lockfiles make install tooling ambiguous.');
  }
  if (referencesEnvWithoutTemplate) {
    missingOrAmbiguousSteps.push('Environment variables appear referenced in docs/config, but no .env.example template was found.');
  }
  if (analysisData.envError) {
    missingOrAmbiguousSteps.push('Environment configuration template could not be fetched or checked.');
  }
  if (testStatus === 'missing') {
    missingOrAmbiguousSteps.push('No test command, test config, or README testing guide was found.');
  } else if (testStatus === 'partial') {
    missingOrAmbiguousSteps.push('Testing relies on CI config without explicit local test instructions.');
  }
  if (readmeOnlyGuides.length > 0 && confirmedGuides.length === 0 && !hasInstallGuide) {
    missingOrAmbiguousSteps.push('Setup commands appear only in README prose and could not be verified against project manifests or CI.');
  }
  if (servicesDetected.length > 0) {
    missingOrAmbiguousSteps.push(`External services or containers required/referenced: ${servicesDetected.map((s) => s.name).join(', ')}.`);
  }
  if (contribStatus === 'missing') {
    missingOrAmbiguousSteps.push('No CONTRIBUTING.md guideline file was found.');
  }
  if (treeTruncated) {
    missingOrAmbiguousSteps.push('Repository tree was truncated by GitHub; nested config, CI, or CONTRIBUTING files may be missing from inspection.');
  }
  if (readmeTruncated) {
    missingOrAmbiguousSteps.push('README scan reached the truncation limit; trailing sections may not be inspected.');
  }

  let envStatus = 'none';
  let envProv = 'verified';
  let envDetail;
  if (analysisData.envError) {
    envStatus = 'unavailable';
    envProv = 'unavailable';
    envDetail = `Environment config check failed (${analysisData.envError.message || 'API error'}).`;
  } else if (hasEnvTemplate) {
    envStatus = secretCount >= 3 || requiredEnvCount >= 4 ? 'complex' : 'documented';
    envProv = 'verified';
    envDetail = `${envData.fileName || '.env.example'} declares ${envCount} variable(s) (${requiredEnvCount} required, ${secretCount} sensitive secret${secretCount === 1 ? '' : 's'}).`;
    verifiedEvidence.push(envDetail);
  } else if (referencesEnvWithoutTemplate) {
    envStatus = 'ambiguous';
    envProv = 'estimate';
    envDetail = `Detected ${envEntries.length || 'README'} environment variable reference(s) without an .env.example template.`;
    estimatedEvidence.push(envDetail);
  } else {
    envDetail = 'No .env template or required environment variable configuration detected.';
  }

  const toolsProv = tools.some((t) => t.provenance === 'verified') ? 'verified' : tools.length > 0 ? 'estimate' : 'unavailable';
  const toolsSummary = tools.length > 0
    ? Object.freeze({
        status: 'detected',
        provenance: toolsProv,
        items: Object.freeze(tools.map((t) => t.label)),
        detail: `Required tools/versions inferred statically: ${tools.map((t) => t.label).join(', ')}.`,
      })
    : Object.freeze({
        status: 'unavailable',
        provenance: 'unavailable',
        items: Object.freeze([]),
        detail: 'No tool version pin files, manifests, or runtime version mentions detected.',
      });

  const nonContainerServices = servicesDetected.filter((s) => s.name !== 'Docker / Containers');
  const extSvcStatus =
    servicesDetected.length === 0
      ? treeUnavailable || analysisData.manifestError
        ? 'unavailable'
        : 'none'
      : nonContainerServices.length >= 2 || (servicesDetected.length >= 2 && referencesEnvWithoutTemplate)
        ? 'heavy'
        : 'moderate';
  const extSvcProv = servicesDetected.some((s) => s.provenance === 'verified')
    ? 'verified'
    : servicesDetected.length > 0
      ? 'estimate'
      : extSvcStatus === 'unavailable'
        ? 'unavailable'
        : 'verified';
  const externalServices = Object.freeze({
    status: extSvcStatus,
    provenance: extSvcProv,
    items: Object.freeze(servicesDetected.map((s) => `${s.name} (${s.evidence})`)),
    detail:
      servicesDetected.length > 0
        ? `Detected ${servicesDetected.map((s) => s.name).join(', ')}. Local service startup may be required before tests pass.`
        : extSvcStatus === 'unavailable'
          ? 'External service requirements unavailable due to incomplete tree or manifest inspection.'
          : 'No database, message broker, or container orchestration dependency detected.',
  });

  if (servicesDetected.length > 0) {
    const svcMsg = `External dependencies detected: ${servicesDetected.map((s) => `${s.name} via ${s.evidence}`).join(', ')}.`;
    if (extSvcProv === 'verified') verifiedEvidence.push(svcMsg);
    else estimatedEvidence.push(svcMsg);
  }

  let configLevel = 'Low';
  let configProv = treeUnavailable && !readmeText ? 'unavailable' : 'estimate';
  if (treeUnavailable && !readmeText && !hasEnvTemplate && !depData.hasManifest) {
    configLevel = 'Unavailable';
    configProv = 'unavailable';
  } else if (hasLockfileConflict || nonContainerServices.length >= 2 || secretCount >= 3 || requiredEnvCount >= 5 || referencesEnvWithoutTemplate) {
    configLevel = 'High';
  } else if (servicesDetected.length >= 1 || envCount >= 2 || containerFiles.length > 0) {
    configLevel = 'Moderate';
  }
  const configComplexity = Object.freeze({
    level: configLevel,
    provenance: configProv,
    detail:
      configLevel === 'Unavailable'
        ? 'Configuration files and env templates could not be inspected.'
        : `Configuration complexity appears ${configLevel.toLowerCase()} (${envCount} env key(s), ${servicesDetected.length} service/container signal(s)${hasLockfileConflict ? ', conflicting lockfiles' : ''}).`,
  });

  const depCmdList = installCommands.map((c) => c.command);
  const dependencyInstall = Object.freeze({
    status: analysisData.manifestError && !hasConcreteInstall
      ? 'unavailable'
      : hasLockfileConflict
        ? 'ambiguous'
        : hasInstallGuide
          ? 'present'
          : hasReadmeInstallCmd
            ? 'readme-only'
            : 'missing',
    provenance: analysisData.manifestError && !hasConcreteInstall
      ? 'unavailable'
      : confirmedGuides.some((c) => c.category === 'install') || hasLockfileConflict
        ? 'verified'
        : hasConcreteInstall
          ? 'estimate'
          : 'verified',
    commands: Object.freeze(depCmdList),
    detail: analysisData.manifestError && !hasConcreteInstall
      ? 'Manifest inspection failed; dependency installation commands could not be verified.'
      : hasLockfileConflict
        ? 'Multiple package-manager lockfiles create install ambiguity.'
        : hasInstallGuide
          ? `Install command(s) detected: ${depCmdList.join(' / ')}`
          : hasReadmeInstallCmd
            ? 'Install command mentioned in README only (no confirmed manifest script detected).'
            : 'No dependency installation command found in README or manifest.',
  });

  const buildAndTestCmdList = [...buildCommands, ...testCommands].map((c) => c.command);
  const buildAndTestCommands = Object.freeze({
    status: testStatus === 'pass' ? 'present' : testStatus === 'partial' ? 'partial' : testStatus === 'unavailable' ? 'unavailable' : 'missing',
    provenance: testStatus === 'unavailable' ? 'unavailable' : hasTestGuide ? 'verified' : testStatus === 'partial' || hasReadmeTestCmd ? 'estimate' : 'verified',
    commands: Object.freeze(buildAndTestCmdList),
    detail:
      buildAndTestCmdList.length > 0
        ? `Detected command(s): ${buildAndTestCmdList.join(' / ')}`
        : testStatus === 'partial'
          ? 'CI workflow runs checks remotely, but no local test command was identified.'
          : testStatus === 'unavailable'
            ? 'Build and test configuration could not be inspected.'
            : 'No build or test commands identified.',
  });

  // Classify setupReadiness: Easy | Medium | Hard | Insufficient Information
  const setupCriticalInsufficient =
    evaluated.length < 3 ||
    (treeUnavailable && !readmeText && !depData.hasManifest && !hasAnyStructuredGuideCmd);

  let setupClass;
  let setupProv;
  let setupSummary;
  if (setupCriticalInsufficient) {
    setupClass = 'Insufficient Information';
    setupProv = 'unavailable';
    setupSummary = 'Too much documentation or manifest data failed to load to classify local setup readiness reliably.';
  } else if (
    classification === 'Difficult to Get Started' ||
    (!hasConcreteInstall && !depData.hasManifest && !hasSetupHeading) ||
    (readmeText.length > 0 && !readmeHasActionableContent && !hasInstallGuide) ||
    (hasLockfileConflict && readmeStatus !== 'pass') ||
    (configLevel === 'High' && (setupStatus !== 'pass' || testStatus !== 'pass' || referencesEnvWithoutTemplate))
  ) {
    setupClass = 'Hard';
    setupProv = confirmedGuides.length > 0 || !readmeApiUnavailable ? 'verified' : 'estimate';
    setupSummary =
      missingOrAmbiguousSteps[0] ||
      'Significant setup prerequisites, missing instructions, or ambiguous configuration raise onboarding friction.';
  } else if (
    readmeStatus === 'pass' &&
    setupStatus === 'pass' &&
    testStatus === 'pass' &&
    contribStatus === 'pass' &&
    !hasLockfileConflict &&
    !referencesEnvWithoutTemplate &&
    !treeTruncated &&
    nonContainerServices.length === 0 &&
    secretCount <= 1 &&
    verifiableMet &&
    hasInstallGuide
  ) {
    setupClass = 'Easy';
    setupProv = verifiableMet ? 'verified' : 'estimate';
    setupSummary =
      'Clear installation, environment, contribution, and test instructions align with project manifests without conflicting configs or heavy external services.';
  } else {
    setupClass = 'Medium';
    setupProv = treeTruncated || !verifiableMet || servicesDetected.length > 0 ? 'estimate' : 'verified';
    setupSummary =
      servicesDetected.length > 0
        ? `Setup involves external services (${servicesDetected.map((s) => s.name).join(', ')}) or configuration prerequisites.`
        : contribStatus === 'missing' || testStatus !== 'pass'
          ? 'Core setup instructions exist, though contributor guides, local tests, or config templates have gaps.'
          : treeTruncated
            ? 'README provides setup guidance, though truncated file tree prevented confirming all onboarding files.'
            : 'Setup appears achievable with moderate configuration or runtime preparation.';
  }

  const missingDocumentation = checks
    .filter((c) => c.status === 'missing' || c.status === 'unavailable')
    .map((c) =>
      Object.freeze({
        id: c.id,
        label: c.label,
        status: c.status,
        provenance: c.provenance,
        reason: c.detail,
      })
    );

  const setupEvidence = Object.freeze({
    verified: Object.freeze([...new Set(verifiedEvidence)]),
    estimated: Object.freeze([...new Set(estimatedEvidence)]),
    unavailable: Object.freeze([...new Set(unavailableEvidence)]),
  });

  const setupReadiness = Object.freeze({
    classification: setupClass,
    provenance: setupProv,
    summary: setupSummary,
    confidenceNote:
      'Assessed statically from documentation, manifests, CI workflows, and env templates without running repository scripts — instructions alone do not guarantee setup works cleanly.',
    toolsAndVersions: toolsSummary,
    dependencyInstall,
    envRequirements: Object.freeze({
      status: envStatus,
      provenance: envProv,
      count: envCount,
      secretCount,
      requiredCount: requiredEnvCount,
      detail: envDetail,
    }),
    configComplexity,
    externalServices,
    buildAndTestCommands,
    missingOrAmbiguousSteps: Object.freeze(missingOrAmbiguousSteps),
    evidence: setupEvidence,
  });

  const docQualityRating =
    classification === 'Beginner Friendly'
      ? 'Easy'
      : classification === 'Partially Documented'
        ? 'Medium'
        : classification === 'Difficult to Get Started'
          ? 'Hard'
          : 'Insufficient Information';
  const documentationQuality = Object.freeze({
    classification,
    rating: docQualityRating,
    provenance: evaluated.length === 0 ? 'unavailable' : verifiableMet && !treeTruncated ? 'verified' : 'estimate',
    summary,
  });

  const testingReadiness = Object.freeze({
    rating:
      testStatus === 'pass' && (hasTestGuide || hasReadmeTestCmd)
        ? 'Easy'
        : testStatus === 'pass' || testStatus === 'partial'
          ? 'Medium'
          : testStatus === 'unavailable'
            ? 'Insufficient Information'
            : 'Hard',
    provenance: buildAndTestCommands.provenance,
    statusLabel: checks[5]?.status === 'pass' ? 'Verified / Present' : checks[5]?.status === 'partial' ? 'Partial (CI / Prose only)' : checks[5]?.status === 'unavailable' ? 'Unavailable' : 'Missing',
    detail: checks[5]?.detail || 'Testing instructions unavailable.',
    commands: buildAndTestCommands.commands,
  });

  const contributionGuidance = Object.freeze({
    rating:
      contribStatus === 'pass' && beginnerGuidanceMet
        ? 'Easy'
        : contribStatus === 'pass' || prTemplatePath || issueTemplatePath
          ? 'Medium'
          : contribStatus === 'unavailable'
            ? 'Insufficient Information'
            : 'Hard',
    provenance: checks[2]?.provenance || 'unavailable',
    statusLabel:
      contribStatus === 'pass'
        ? 'CONTRIBUTING.md present'
        : contribStatus === 'unavailable'
          ? 'Unverified (incomplete tree)'
          : 'Missing CONTRIBUTING.md',
    detail: checks[2]?.detail || 'Contribution guidance unavailable.',
  });

  if (reasons.length === 0) {
    reasons.push(summary);
  }

  return Object.freeze({
    classification,
    tone,
    ratio,
    evaluatedCount: evaluated.length,
    treeKnownComplete,
    summary,
    reasons: Object.freeze(reasons),
    checks: Object.freeze(checks),
    documentationStages,
    documentationQuality,
    setupReadiness,
    testingReadiness,
    contributionGuidance,
    missingDocumentation: Object.freeze(missingDocumentation),
    discoverableLinks,
    evidence: setupEvidence,
    fetchedAt: analysisData.fetchedAt || null,
    provenanceNote:
      'Assessment is a deterministic Repology estimate from observed repository metadata, file tree, README, env templates, and CI (no AI, no code execution). Missing or errored checks are marked Unavailable rather than failed.',
  });
}

/**
 * Builds a complete Organisation Readiness Profile strictly for GSoC or GSSoC.
 * Keeps repository-level inspected docs/archive state explicitly scoped to the inspected repo(s).
 * Returns null for unrelated programs.
 */
export function buildOrganisationReadinessProfile(
  orgEntry,
  { analysisData = null, inspectedRepos = null, issuesSample = null, nowMs = Date.now() } = {}
) {
  if (!orgEntry || (orgEntry.programKey !== 'gsoc' && orgEntry.programKey !== 'gssoc')) {
    return null;
  }

  const normalizedRepos = Array.isArray(inspectedRepos)
    ? inspectedRepos.filter((r) => r && typeof r === 'object' && r.analysisData)
    : analysisData
      ? [{ fullName: orgEntry.primaryRepoFullName || 'inspected/repo', role: 'primary', analysisData }]
      : [];
  const primaryMatch = normalizedRepos.find((r) => r.role === 'primary') || null;
  const effectiveDocSource = primaryMatch?.analysisData || normalizedRepos[0]?.analysisData || null;
  const docSourceRepo = primaryMatch?.fullName || normalizedRepos[0]?.fullName || orgEntry.primaryRepoFullName || null;

  const mentorship = evaluateOrgMentorship(orgEntry, effectiveDocSource, issuesSample);
  const documentation = evaluateOrgDocumentation(effectiveDocSource, { nowMs });

  const sampledIssues = Array.isArray(issuesSample) ? issuesSample.filter(Boolean) : [];
  const beginnerIssueAvailability =
    sampledIssues.length > 0
      ? {
          status: 'checked',
          label: `${sampledIssues.length} open ${sampledIssues.length === 1 ? 'issue' : 'issues'} sampled`,
          detail: 'Review individual issue difficulty scores in the Beginner Issues tab.',
        }
      : {
          status: 'unchecked',
          label: 'Not checked yet',
          detail: orgEntry.primaryRepoFullName
            ? 'Click Find Beginner Issues to run 1 GitHub REST search request.'
            : 'No linked GitHub repository in snapshot.',
        };

  return Object.freeze({
    org: orgEntry,
    mentorship,
    documentation,
    docSourceRepo,
    docSourceRole: primaryMatch ? 'primary' : normalizedRepos[0]?.role || 'none',
    inspectedReposCount: normalizedRepos.length,
    setupReadiness: documentation.setupReadiness,
    beginnerIssueAvailability: Object.freeze(beginnerIssueAvailability),
    hasAnalysisData: normalizedRepos.length > 0,
  });
}
