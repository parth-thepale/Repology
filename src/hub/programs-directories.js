/**
 * Changing Program Organization & Repository Directory Data (Version-Controlled Snapshots).
 * Intentionally separated from static program metadata (`programs-catalog.js`).
 * Only includes officially verified cohort examples with explicit cohort labels and source URLs;
 * never invents unverified organizations or claims future-cycle eligibility.
 */

const STALE_DATA_THRESHOLD_MS = 180 * 86_400_000;

export const PROGRAM_DIRECTORIES = Object.freeze({
  gsoc: Object.freeze({
    programId: 'gsoc',
    cohort: '2026',
    lastUpdated: '2026-12-08',
    totalKnownOrgs: 185,
    directoryAvailable: true,
    officialDirectoryUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations',
    completenessNote:
      'Shows verified examples from the 185 accepted mentoring organizations in GSoC 2026. Browse the official GSoC archive for the complete roster. Participation in future 2027 cycles is not guaranteed until announced.',
    organizations: Object.freeze([
      Object.freeze({
        id: 'rust-lang',
        name: 'The Rust Project',
        cohort: '2026',
        verificationStatus: 'confirmed-past-cohort',
        githubOrg: 'rust-lang',
        officialUrl: 'https://www.rust-lang.org',
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations',
        summary: 'Systems programming language, compiler (rustc), Cargo, and developer tooling.',
        languages: Object.freeze(['Rust']),
        representativeRepos: Object.freeze([
          Object.freeze({
            fullName: 'rust-lang/rust',
            language: 'Rust',
            description: 'Core Rust compiler, standard library, and documentation.',
            beginnerFriendlyHint: true,
            evidenceNote: 'Owned by GSoC 2026 mentoring org The Rust Project; confirm approved GSoC project ideas separately.',
          }),
          Object.freeze({
            fullName: 'rust-lang/cargo',
            language: 'Rust',
            description: 'The Rust package manager and build tool.',
            beginnerFriendlyHint: true,
            evidenceNote: 'Core Cargo tooling repository under The Rust Project.',
          }),
        ]),
      }),
      Object.freeze({
        id: 'python',
        name: 'Python Software Foundation',
        cohort: '2026',
        verificationStatus: 'confirmed-past-cohort',
        githubOrg: 'python',
        officialUrl: 'https://www.python.org/psf/',
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations',
        summary: 'Umbrella organization for CPython and Python ecosystem sub-projects.',
        languages: Object.freeze(['Python', 'C']),
        representativeRepos: Object.freeze([
          Object.freeze({
            fullName: 'python/cpython',
            language: 'Python',
            description: 'The Python programming language runtime and standard library.',
            beginnerFriendlyHint: true,
            evidenceNote: 'Flagship repository under Python Software Foundation (GSoC umbrella org).',
          }),
        ]),
      }),
      Object.freeze({
        id: 'apache',
        name: 'The Apache Software Foundation',
        cohort: '2026',
        verificationStatus: 'confirmed-past-cohort',
        githubOrg: 'apache',
        officialUrl: 'https://www.apache.org',
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations',
        summary: 'Umbrella foundation mentoring across data pipelines, distributed systems, and developer tools.',
        languages: Object.freeze(['Java', 'Python', 'TypeScript']),
        representativeRepos: Object.freeze([
          Object.freeze({
            fullName: 'apache/airflow',
            language: 'Python',
            description: 'Platform to programmatically author, schedule, and monitor workflows.',
            beginnerFriendlyHint: true,
            evidenceNote: 'Apache project under ASF umbrella; check ASF GSoC JIRA/project list for active mentor slots.',
          }),
        ]),
      }),
      Object.freeze({
        id: 'owasp',
        name: 'OWASP Foundation',
        cohort: '2026',
        verificationStatus: 'confirmed-past-cohort',
        githubOrg: 'OWASP',
        officialUrl: 'https://owasp.org',
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations',
        summary: 'Application security standards, guides, scanners, and educational tools.',
        languages: Object.freeze(['JavaScript', 'TypeScript', 'Python', 'Java']),
        representativeRepos: Object.freeze([
          Object.freeze({
            fullName: 'OWASP/CheatSheetSeries',
            language: 'Python',
            description: 'Concise application security guidance maintained by OWASP contributors.',
            beginnerFriendlyHint: true,
            evidenceNote: 'Maintained under OWASP (confirmed GSoC 2026 org).',
          }),
        ]),
      }),
      Object.freeze({
        id: 'mdanalysis',
        name: 'MDAnalysis',
        cohort: '2026',
        verificationStatus: 'confirmed-past-cohort',
        githubOrg: 'MDAnalysis',
        officialUrl: 'https://www.mdanalysis.org',
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations',
        summary: 'Python library for analyzing molecular dynamics trajectories.',
        languages: Object.freeze(['Python', 'C++']),
        representativeRepos: Object.freeze([
          Object.freeze({
            fullName: 'MDAnalysis/mdanalysis',
            language: 'Python',
            description: 'Object-oriented Python library for molecular simulations.',
            beginnerFriendlyHint: true,
            evidenceNote: 'Primary repository of confirmed GSoC 2026 mentoring org MDAnalysis.',
          }),
        ]),
      }),
      Object.freeze({
        id: 'kubeflow',
        name: 'Kubeflow',
        cohort: '2026',
        verificationStatus: 'confirmed-past-cohort',
        githubOrg: 'kubeflow',
        officialUrl: 'https://www.kubeflow.org',
        sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations',
        summary: 'Cloud-native machine learning workflows and tooling on Kubernetes.',
        languages: Object.freeze(['Go', 'Python', 'TypeScript']),
        representativeRepos: Object.freeze([
          Object.freeze({
            fullName: 'kubeflow/kubeflow',
            language: 'Python',
            description: 'Machine Learning Toolkit for Kubernetes.',
            beginnerFriendlyHint: true,
            evidenceNote: 'Primary Kubeflow repository (GSoC 2026 mentoring organization).',
          }),
        ]),
      }),
    ]),
  }),

  hacktoberfest: Object.freeze({
    programId: 'hacktoberfest',
    cohort: '2026',
    lastUpdated: '2026-12-08',
    totalKnownOrgs: null,
    directoryAvailable: false,
    officialDirectoryUrl: 'https://hacktoberfest.com/participation',
    completenessNote:
      'Hacktoberfest has no closed centralized participating organization roster. Individual maintainers self-apply the "hacktoberfest" topic on GitHub; use the community search filter below to inspect topic-tagged repos without treating them as officially verified.',
    organizations: Object.freeze([]),
  }),

  outreachy: Object.freeze({
    programId: 'outreachy',
    cohort: 'Dec 2026',
    lastUpdated: '2026-12-08',
    totalKnownOrgs: null,
    directoryAvailable: true,
    officialDirectoryUrl: 'https://www.outreachy.org/communities/cfp/',
    completenessNote:
      'Verified communities featured in the December 2026 Outreachy cohort from outreachy.org (applications closed Nov 9, 2026; check outreachy.org for upcoming cohorts and exact project availability).',
    organizations: Object.freeze([
      Object.freeze({
        id: 'bioconductor',
        name: 'Bioconductor',
        cohort: 'Dec 2026',
        verificationStatus: 'confirmed-active-cohort',
        githubOrg: 'Bioconductor',
        officialUrl: 'https://www.bioconductor.org',
        sourceUrl: 'https://www.outreachy.org',
        summary: 'Open-source software and bioinformatics data packages for genomics.',
        languages: Object.freeze(['Python', 'Shell']),
        representativeRepos: Object.freeze([
          Object.freeze({
            fullName: 'Bioconductor/BiocManager',
            language: 'Python',
            description: 'Install and update Bioconductor, CRAN, and GitHub bioinformatics packages.',
            beginnerFriendlyHint: true,
            evidenceNote: 'Confirmed Outreachy Dec 2026 community organization.',
          }),
        ]),
      }),
      Object.freeze({
        id: 'debian',
        name: 'Debian',
        cohort: 'Dec 2026',
        verificationStatus: 'confirmed-active-cohort',
        githubOrg: null,
        officialUrl: 'https://www.debian.org',
        sourceUrl: 'https://www.outreachy.org',
        summary: 'Debian infrastructure, packaging, and DebConf web applications (primarily hosted on salsa.debian.org).',
        languages: Object.freeze(['Python', 'Shell']),
        representativeRepos: Object.freeze([]),
        externalHostNote: 'Debian repositories are primarily hosted on salsa.debian.org rather than GitHub.',
      }),
      Object.freeze({
        id: 'wikimedia',
        name: 'Wikimedia Foundation',
        cohort: 'Dec 2026',
        verificationStatus: 'confirmed-active-cohort',
        githubOrg: 'wikimedia',
        officialUrl: 'https://www.mediawiki.org',
        sourceUrl: 'https://www.outreachy.org',
        summary: 'Collaborative knowledge platforms, MediaWiki ecosystem, and community tooling.',
        languages: Object.freeze(['PHP', 'JavaScript', 'Python']),
        representativeRepos: Object.freeze([
          Object.freeze({
            fullName: 'wikimedia/mediawiki',
            language: 'PHP',
            description: 'The MediaWiki software powering Wikipedia and Wikimedia wikis.',
            beginnerFriendlyHint: true,
            evidenceNote: 'GitHub mirror of Wikimedia Foundation (confirmed Outreachy Dec 2026 community).',
          }),
        ]),
      }),
      Object.freeze({
        id: 'git',
        name: 'Git',
        cohort: 'Dec 2026',
        verificationStatus: 'confirmed-active-cohort',
        githubOrg: 'git',
        officialUrl: 'https://git-scm.com',
        sourceUrl: 'https://www.outreachy.org',
        summary: 'Distributed version control system and core CLI tooling.',
        languages: Object.freeze(['C', 'Shell']),
        representativeRepos: Object.freeze([
          Object.freeze({
            fullName: 'git/git',
            language: 'C',
            description: 'Official Git source repository mirror on GitHub.',
            beginnerFriendlyHint: true,
            evidenceNote: 'Git community project listed on outreachy.org.',
          }),
        ]),
      }),
    ]),
  }),
});

/**
 * Evaluates lifecycle state ('upcoming' | 'active' | 'completed' | 'unavailable')
 * strictly from verified edition dates against nowMs.
 */
export function computeProgramStatus(program, nowMs = Date.now()) {
  if (!program || !program.edition) {
    return {
      state: 'unavailable',
      label: 'STATUS_UNAVAILABLE',
      tone: 'warning',
      reason: 'Program edition timeline metadata is unavailable.',
      isOutdated: true,
      isNextEditionUnavailable: true,
    };
  }

  const startMs = Date.parse(program.edition.startDate || '');
  const endMs = Date.parse(program.edition.endDate || '');
  const updatedMs = Date.parse(program.lastUpdated || '');
  const isStaleTimestamp = Number.isFinite(updatedMs) ? nowMs - updatedMs > STALE_DATA_THRESHOLD_MS : true;

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return {
      state: 'unavailable',
      label: 'DATES_UNAVAILABLE',
      tone: 'warning',
      reason: program.edition.nextEditionStatus || 'Official edition dates have not been verified.',
      isOutdated: true,
      isNextEditionUnavailable: true,
    };
  }

  if (nowMs < startMs) {
    return {
      state: 'upcoming',
      label: `UPCOMING // ${program.edition.label.toUpperCase()}`,
      tone: 'info',
      reason: `${program.edition.label} starts on ${program.edition.startDate.slice(0, 10)}.`,
      isOutdated: isStaleTimestamp,
      isNextEditionUnavailable: false,
    };
  }

  if (nowMs <= endMs) {
    const appCloseMs = Date.parse(program.edition.applicationCloseDate || '');
    const appsClosed = Number.isFinite(appCloseMs) && nowMs > appCloseMs;
    return {
      state: 'active',
      label: appsClosed ? `ACTIVE (INTERNSHIPS) // APPS CLOSED` : `ACTIVE // ${program.edition.label.toUpperCase()}`,
      tone: appsClosed ? 'info' : 'nominal',
      reason: program.edition.nextEditionStatus || `${program.edition.label} is currently active.`,
      isOutdated: isStaleTimestamp,
      isNextEditionUnavailable: false,
    };
  }

  return {
    state: 'completed',
    label: `COMPLETED // ${program.edition.label.toUpperCase()}`,
    tone: 'warning',
    reason:
      program.edition.nextEditionStatus ||
      `${program.edition.label} has completed. Next cycle dates have not been published yet.`,
    isOutdated: true,
    isNextEditionUnavailable: true,
  };
}

/**
 * Evaluates directory freshness and availability honestly.
 */
export function evaluateDirectoryFreshness(directory, programStatus, nowMs = Date.now()) {
  if (!directory) {
    return {
      available: false,
      isOutdated: true,
      lastUpdated: null,
      note: 'No directory snapshot available for this program.',
    };
  }
  const updatedMs = Date.parse(directory.lastUpdated || '');
  const aged = Number.isFinite(updatedMs) ? nowMs - updatedMs > STALE_DATA_THRESHOLD_MS : true;
  const completedCycle = programStatus?.state === 'completed';
  return {
    available: Boolean(directory.directoryAvailable && Array.isArray(directory.organizations) && directory.organizations.length > 0),
    isOutdated: aged || completedCycle,
    lastUpdated: directory.lastUpdated || null,
    note: directory.completenessNote || '',
  };
}

/**
 * Filters verified participating organizations and representative repositories deterministically.
 */
export function filterProgramDirectory(
  directory,
  { orgId = '', language = '', beginnerOnly = false } = {}
) {
  const orgs = Array.isArray(directory?.organizations) ? directory.organizations : [];
  const cleanLang = typeof language === 'string' ? language.trim().toLowerCase() : '';
  const cleanOrgId = typeof orgId === 'string' ? orgId.trim() : '';

  const matchingOrgs = orgs.filter((org) => {
    if (cleanOrgId && org.id !== cleanOrgId) return false;
    if (cleanLang) {
      const orgLangs = (org.languages || []).map((l) => l.toLowerCase());
      const repoLangs = (org.representativeRepos || []).map((r) => String(r.language || '').toLowerCase());
      if (!orgLangs.includes(cleanLang) && !repoLangs.includes(cleanLang)) {
        return false;
      }
    }
    return true;
  });

  const matchingRepos = [];
  for (const org of matchingOrgs) {
    for (const repo of org.representativeRepos || []) {
      if (cleanLang && String(repo.language || '').toLowerCase() !== cleanLang) continue;
      if (beginnerOnly && !repo.beginnerFriendlyHint) continue;
      matchingRepos.push({
        ...repo,
        orgId: org.id,
        orgName: org.name,
        cohort: org.cohort,
        verificationStatus: org.verificationStatus,
        orgOfficialUrl: org.officialUrl,
        orgSourceUrl: org.sourceUrl,
      });
    }
  }

  return {
    matchingOrgs,
    matchingRepos,
  };
}

export function getDirectoryForProgram(programId) {
  return PROGRAM_DIRECTORIES[programId] || null;
}
