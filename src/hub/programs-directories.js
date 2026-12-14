/**
 * Changing Program Organization & Repository Directory Data (Lazy Snapshot Hydration).
 * Intentionally separated from static program metadata (`programs-catalog.js`) and
 * dynamically loads `programs-official-snapshots.js` only when Hub program directories
 * are accessed so Core Analyzer routes never download Hub datasets.
 */

import { PROGRAM_ALIASES, PROGRAM_PRESETS } from './programs-catalog.js';
import FRESHNESS_MANIFEST from './programs-freshness.json' with { type: 'json' };
import {
  VERIFICATION_STATUS,
  VERIFICATION_STATUS_META,
  VERIFICATION_STATUS_ORDER,
  deduplicateProgramRepos,
} from './program-verification.js';

const STALE_DATA_THRESHOLD_MS = 180 * 86_400_000;
const INITIAL_VERIFIED_DATE = '2026-12-14';

export const PROGRAM_STATUS_FILTERS = Object.freeze([
  'all',
  'upcoming',
  'applications-open',
  'active',
  'completed',
  'unannounced',
]);

export const PROGRAM_REPO_SORT_OPTIONS = Object.freeze([
  Object.freeze({ value: 'stars-desc', label: 'Stars (High → Low)' }),
  Object.freeze({ value: 'name-asc', label: 'Name (A → Z)' }),
  Object.freeze({ value: 'verified-desc', label: 'Recently Verified' }),
]);

const SOURCE_INDICATORS = Object.freeze({
  [VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING]: 'Public · Official Directory',
  [VERIFICATION_STATUS.ORGANIZATION_REPOSITORY]: 'Public · Organization Roster',
  [VERIFICATION_STATUS.COMMUNITY_DISCOVERY]: 'Public · Community Discovery',
});

function buildGSoCOrganizations(gsocOrgs, verifiedDate, year = 2026) {
  return Object.freeze(
    gsocOrgs.map((org) => {
      const confirmed = (org.confirmedRepos || []).map((repo) =>
        Object.freeze({
          programName: 'Google Summer of Code',
          programYear: year,
          organizationName: org.name,
          fullName: repo.fullName,
          repositoryUrl: `https://github.com/${repo.fullName}`,
          officialSourceUrl: repo.officialSourceUrl || org.sourceUrl,
          verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
          lastVerified: verifiedDate,
          language: repo.language || null,
          stars: typeof repo.stars === 'number' ? repo.stars : null,
          description: repo.description || org.summary || '',
          beginnerFriendlyHint: Boolean(repo.beginnerFriendlyHint),
          evidenceNote: repo.evidenceNote,
        })
      );

      const orgOwned = (org.orgRepos || []).map((repo) =>
        Object.freeze({
          programName: 'Google Summer of Code',
          programYear: year,
          organizationName: org.name,
          fullName: repo.fullName,
          repositoryUrl: `https://github.com/${repo.fullName}`,
          officialSourceUrl: org.sourceUrl,
          verificationStatus: VERIFICATION_STATUS.ORGANIZATION_REPOSITORY,
          lastVerified: verifiedDate,
          language: repo.language || null,
          stars: typeof repo.stars === 'number' ? repo.stars : null,
          description: repo.description || org.summary || '',
          beginnerFriendlyHint: Boolean(repo.beginnerFriendlyHint),
          evidenceNote:
            repo.description ||
            `Owned by GSoC ${year} mentoring organization ${org.name}; individual project participation is unconfirmed.`,
        })
      );

      const dedupedRepos = deduplicateProgramRepos([...confirmed, ...orgOwned], {
        expectedProgramName: 'Google Summer of Code',
        expectedProgramYear: year,
      }).map((r) => Object.freeze(r));

      return Object.freeze({
        id: org.id,
        name: org.name,
        cohort: String(year),
        cohortYear: year,
        verificationStatus: year < 2027 ? 'confirmed-past-cohort' : 'confirmed-active-cohort',
        githubOrg: org.githubOrg || null,
        officialUrl: org.officialUrl,
        sourceUrl: org.sourceUrl,
        ideasUrl: org.ideasUrl || null,
        lastVerified: verifiedDate,
        summary: org.summary || `Accepted mentoring organization in GSoC ${year} (${org.name}).`,
        languages: Object.freeze([...(org.languages || [])]),
        representativeRepos: Object.freeze(dedupedRepos),
      });
    })
  );
}

function buildGSSoC2026Organizations(gssocProjects, verifiedDate) {
  const byOwner = new Map();

  for (const proj of gssocProjects) {
    const owner = proj.fullName.split('/')[0];
    const ownerKey = owner.toLowerCase();
    let entry = byOwner.get(ownerKey);
    if (!entry) {
      entry = {
        id: ownerKey,
        name: proj.org || owner,
        githubOrg: owner,
        languages: new Set(),
        repos: [],
      };
      byOwner.set(ownerKey, entry);
    }
    if (proj.language) entry.languages.add(proj.language);
    entry.repos.push(
      Object.freeze({
        programName: 'GirlScript Summer of Code',
        programYear: 2026,
        organizationName: proj.org || owner,
        fullName: proj.fullName,
        repositoryUrl: `https://github.com/${proj.fullName}`,
        officialSourceUrl: 'https://gssoc.girlscript.org/projects',
        verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
        lastVerified: verifiedDate,
        language: proj.language || null,
        stars: typeof proj.stars === 'number' && Number.isFinite(proj.stars) ? proj.stars : null,
        description: proj.description || `GSSoC 2026 project: ${proj.name}.`,
        beginnerFriendlyHint: Boolean(proj.beginner),
        evidenceNote: `Listed in official GSSoC 2026 project directory (${proj.name}${proj.appliedAt ? ` · applied ${proj.appliedAt}` : ''}).`,
      })
    );
  }

  return Object.freeze(
    Array.from(byOwner.values()).map((entry) =>
      Object.freeze({
        id: entry.id,
        name: entry.name,
        cohort: '2026',
        cohortYear: 2026,
        verificationStatus: 'confirmed-past-cohort',
        githubOrg: entry.githubOrg,
        officialUrl: 'https://gssoc.girlscript.org/projects',
        sourceUrl: 'https://gssoc.girlscript.org/projects',
        lastVerified: verifiedDate,
        summary: `GSSoC 2026 accepted project repository maintainer (${entry.name}).`,
        languages: Object.freeze([...entry.languages]),
        representativeRepos: Object.freeze(
          deduplicateProgramRepos(entry.repos, {
            expectedProgramName: 'GirlScript Summer of Code',
            expectedProgramYear: 2026,
          }).map((r) => Object.freeze(r))
        ),
      })
    )
  );
}

function buildCncfLfxOrganizations(projects, verifiedDate, year = 2026) {
  const byOwner = new Map();

  for (const proj of projects) {
    const owner = proj.fullName.split('/')[0];
    const key = String(proj.org || owner).toLowerCase();
    let entry = byOwner.get(key);
    if (!entry) {
      entry = {
        id: key.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || owner.toLowerCase(),
        name: proj.org || owner,
        githubOrg: owner,
        languages: new Set(),
        repos: [],
      };
      byOwner.set(key, entry);
    }
    if (proj.language) entry.languages.add(proj.language);
    entry.repos.push(
      Object.freeze({
        programName: 'CNCF LFX Mentorship',
        programYear: year,
        organizationName: proj.org || owner,
        fullName: proj.fullName,
        repositoryUrl: `https://github.com/${proj.fullName}`,
        officialSourceUrl: proj.officialSourceUrl,
        verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
        lastVerified: verifiedDate,
        language: proj.language || null,
        stars: null,
        description: proj.description || `CNCF LFX Mentorship ${year} project: ${proj.name}.`,
        beginnerFriendlyHint: false,
        evidenceNote: proj.evidenceNote,
      })
    );
  }

  return Object.freeze(
    Array.from(byOwner.values()).map((entry) =>
      Object.freeze({
        id: entry.id,
        name: entry.name,
        cohort: String(year),
        cohortYear: year,
        verificationStatus: year < 2027 ? 'confirmed-past-cohort' : 'confirmed-active-cohort',
        githubOrg: entry.githubOrg,
        officialUrl: 'https://github.com/cncf/mentoring',
        sourceUrl: 'https://github.com/cncf/mentoring/tree/main/programs/lfx-mentorship',
        lastVerified: verifiedDate,
        summary: `CNCF project participating in LFX Mentorship ${year} (${entry.name}).`,
        languages: Object.freeze([...entry.languages]),
        representativeRepos: Object.freeze(
          deduplicateProgramRepos(entry.repos, {
            expectedProgramName: 'CNCF LFX Mentorship',
            expectedProgramYear: year,
          }).map((r) => Object.freeze(r))
        ),
      })
    )
  );
}

function buildFossHackOrganizations(projects, verifiedDate, year = 2026) {
  return Object.freeze(
    projects.map((proj) => {
      const owner = proj.fullName.split('/')[0];
      const orgId = String(proj.org || owner)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const repoRecord = Object.freeze({
        programName: 'FOSS Hack',
        programYear: year,
        organizationName: proj.org || owner,
        fullName: proj.fullName,
        repositoryUrl: `https://github.com/${proj.fullName}`,
        officialSourceUrl: proj.officialSourceUrl,
        verificationStatus: VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING,
        lastVerified: verifiedDate,
        language: proj.language || null,
        stars: null,
        description: proj.description || `FOSS Hack ${year} partner project: ${proj.name}.`,
        beginnerFriendlyHint: true,
        evidenceNote: proj.evidenceNote,
      });

      return Object.freeze({
        id: orgId || owner.toLowerCase(),
        name: proj.org || owner,
        cohort: String(year),
        cohortYear: year,
        verificationStatus: year < 2027 ? 'confirmed-past-cohort' : 'confirmed-active-cohort',
        githubOrg: owner,
        officialUrl: proj.officialSourceUrl,
        sourceUrl: proj.officialSourceUrl,
        lastVerified: verifiedDate,
        summary: proj.description || `FOSS Hack ${year} official partner project (${proj.name}).`,
        languages: Object.freeze(proj.language ? [proj.language] : []),
        representativeRepos: Object.freeze([repoRecord]),
      });
    })
  );
}

const cncfLfx2026Directory = {
  programId: 'cncf-lfx-2026',
  programKey: 'cncf-lfx',
  programName: 'CNCF LFX Mentorship',
  cohort: '2026',
  cohortYear: 2026,
  isHistorical: true,
  lastUpdated: INITIAL_VERIFIED_DATE,
  lastVerified: INITIAL_VERIFIED_DATE,
  totalKnownOrgs: 66,
  directoryAvailable: true,
  snapshotLoaded: false,
  officialDirectoryUrl: 'https://github.com/cncf/mentoring/tree/main/programs/lfx-mentorship',
  completenessNote:
    'Historical 2026 archive spanning Terms 1, 2, and 3 extracted from github.com/cncf/mentoring (66 unique GitHub repositories linked from official upstream issues and LFX project URLs). Does not confirm 2027 participation.',
  organizations: Object.freeze([]),
};

const cncfLfx2027Directory = {
  programId: 'cncf-lfx-2027',
  programKey: 'cncf-lfx',
  programName: 'CNCF LFX Mentorship',
  cohort: '2027 Term 1',
  cohortYear: 2027,
  isHistorical: false,
  lastUpdated: FRESHNESS_MANIFEST?.programs?.['cncf-lfx-2027']?.lastVerified || INITIAL_VERIFIED_DATE,
  lastVerified: FRESHNESS_MANIFEST?.programs?.['cncf-lfx-2027']?.lastVerified || INITIAL_VERIFIED_DATE,
  totalKnownOrgs: null,
  directoryAvailable: false,
  snapshotLoaded: true,
  expectedPublicationDate: '2027-02-03T00:00:00Z',
  officialDirectoryUrl: 'https://github.com/cncf/mentoring/blob/main/programs/lfx-mentorship/2027/01-Mar-May/README.md',
  archiveProgramId: 'cncf-lfx-2026',
  completenessNote:
    'CNCF 2027 Term 1 (Mar–May) project proposals open Jan 6–27, 2027 and mentee applications open Feb 3–16, 2027. Repology never reuses 2026 CNCF repositories as 2027 participants.',
  organizations: Object.freeze([]),
};

const fossHack2026Directory = {
  programId: 'foss-hack-2026',
  programKey: 'foss-hack',
  programName: 'FOSS Hack',
  cohort: '2026',
  cohortYear: 2026,
  isHistorical: true,
  lastUpdated: INITIAL_VERIFIED_DATE,
  lastVerified: INITIAL_VERIFIED_DATE,
  totalKnownOrgs: 12,
  directoryAvailable: true,
  snapshotLoaded: false,
  officialDirectoryUrl: 'https://fossunited.org/fosshack/2026/partner-projects',
  completenessNote:
    'Historical archive of 12 official GitHub partner repositories from FOSS Hack 2026 (fossunited.org/fosshack/2026/partner-projects). Automated API polling is disabled per fossunited.org robots.txt.',
  organizations: Object.freeze([]),
};

const fossHack2027Directory = {
  programId: 'foss-hack-2027',
  programKey: 'foss-hack',
  programName: 'FOSS Hack',
  cohort: '2027',
  cohortYear: 2027,
  isHistorical: false,
  lastUpdated: FRESHNESS_MANIFEST?.programs?.['foss-hack-2027']?.lastVerified || INITIAL_VERIFIED_DATE,
  lastVerified: FRESHNESS_MANIFEST?.programs?.['foss-hack-2027']?.lastVerified || INITIAL_VERIFIED_DATE,
  totalKnownOrgs: null,
  directoryAvailable: false,
  snapshotLoaded: true,
  expectedPublicationDate: '2027-01-15T00:00:00Z',
  officialDirectoryUrl: 'https://fossunited.org/fosshack',
  archiveProgramId: 'foss-hack-2026',
  completenessNote:
    'Calls for FOSS Hack 2027 partner projects and problem statements remain open until Jan 15, 2027. 2026 partner repositories are never reused for 2027.',
  organizations: Object.freeze([]),
};

const gsoc2026Directory = {
  programId: 'gsoc-2026',
  programKey: 'gsoc',
  programName: 'Google Summer of Code',
  cohort: '2026',
  cohortYear: 2026,
  isHistorical: true,
  lastUpdated: INITIAL_VERIFIED_DATE,
  lastVerified: INITIAL_VERIFIED_DATE,
  totalKnownOrgs: 184,
  directoryAvailable: true,
  snapshotLoaded: false,
  officialDirectoryUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations',
  completenessNote:
    'Historical 2026 archive synced from official GSoC 2026 directories (184 mentoring organizations). Direct official source_code repositories and archived project PR/issue repos are labeled OFFICIALLY_PARTICIPATING; umbrella/org-only examples without project-level confirmation are labeled ORGANIZATION_REPOSITORY. 2026 status does not confirm 2027 participation.',
  organizations: Object.freeze([]),
};

const gssoc2026Directory = {
  programId: 'gssoc-2026',
  programKey: 'gssoc',
  programName: 'GirlScript Summer of Code',
  cohort: '2026',
  cohortYear: 2026,
  isHistorical: true,
  lastUpdated: INITIAL_VERIFIED_DATE,
  lastVerified: INITIAL_VERIFIED_DATE,
  totalKnownOrgs: 423,
  directoryAvailable: true,
  snapshotLoaded: false,
  officialDirectoryUrl: 'https://gssoc.girlscript.org/projects',
  completenessNote:
    'Historical 2026 archive synced from the official GSSoC 2026 project directory (423 accepted project repositories on gssoc.girlscript.org/projects). Participation applies to the completed May–August 2026 edition only and does not confirm 2027 participation.',
  organizations: Object.freeze([]),
};

const gsoc2027Directory = {
  programId: 'gsoc-2027',
  programKey: 'gsoc',
  programName: 'Google Summer of Code',
  cohort: '2027',
  cohortYear: 2027,
  isHistorical: false,
  lastUpdated: FRESHNESS_MANIFEST?.programs?.['gsoc-2027']?.lastVerified || INITIAL_VERIFIED_DATE,
  lastVerified: FRESHNESS_MANIFEST?.programs?.['gsoc-2027']?.lastVerified || INITIAL_VERIFIED_DATE,
  totalKnownOrgs: null,
  directoryAvailable: false,
  snapshotLoaded: true,
  expectedPublicationDate: '2027-02-18T18:00:00Z',
  officialDirectoryUrl: 'https://summerofcode.withgoogle.com/programs/2027/organizations',
  archiveProgramId: 'gsoc-2026',
  completenessNote:
    'Accepted mentoring organizations for GSoC 2027 are scheduled to be published on February 18, 2027 (18:00 UTC). Repology never reuses 2026 participants as 2027 participants; inspect the 2026 past-cohort archive separately or wait for the official announcement.',
  organizations: Object.freeze([]),
};

export const PROGRAM_DIRECTORIES = Object.freeze({
  'gsoc-2027': gsoc2027Directory,

  'gssoc-2027': Object.freeze({
    programId: 'gssoc-2027',
    programKey: 'gssoc',
    programName: 'GirlScript Summer of Code',
    cohort: '2027',
    cohortYear: 2027,
    isHistorical: false,
    lastUpdated: INITIAL_VERIFIED_DATE,
    lastVerified: INITIAL_VERIFIED_DATE,
    totalKnownOrgs: null,
    directoryAvailable: false,
    snapshotLoaded: true,
    expectedPublicationDate: null,
    officialDirectoryUrl: null,
    archiveProgramId: 'gssoc-2026',
    completenessNote:
      '2027 dates and application details have not yet been officially announced. Repology does not reuse 2026 GSSoC projects for 2027; browse the completed GSSoC 2026 archive separately or wait for GirlScript Foundation to publish official 2027 rosters on gssoc.girlscript.org.',
    organizations: Object.freeze([]),
  }),

  'gsoc-2026': gsoc2026Directory,
  'gssoc-2026': gssoc2026Directory,
  'cncf-lfx-2027': cncfLfx2027Directory,
  'cncf-lfx-2026': cncfLfx2026Directory,
  'foss-hack-2027': fossHack2027Directory,
  'foss-hack-2026': fossHack2026Directory,

  'mlh-fellowship-2027': Object.freeze({
    programId: 'mlh-fellowship-2027',
    programKey: 'mlh-fellowship',
    programName: 'MLH Fellowship',
    cohort: 'Spring 2027',
    cohortYear: 2027,
    isHistorical: false,
    lastUpdated: '2026-12-14',
    lastVerified: '2026-12-14',
    totalKnownOrgs: null,
    directoryAvailable: false,
    snapshotLoaded: true,
    officialDirectoryUrl: 'https://fellowship.mlh.io/',
    completenessNote:
      'MLH Fellowship places accepted fellows privately into partner engineering pods and does not publish a public partner repository directory.',
    organizations: Object.freeze([]),
  }),

  'season-of-kde-2027': Object.freeze({
    programId: 'season-of-kde-2027',
    programKey: 'season-of-kde',
    programName: 'Season of KDE',
    cohort: '2027',
    cohortYear: 2027,
    isHistorical: false,
    lastUpdated: '2026-12-14',
    lastVerified: '2026-12-14',
    totalKnownOrgs: null,
    directoryAvailable: false,
    snapshotLoaded: true,
    officialDirectoryUrl: 'https://community.kde.org/MentorshipPrograms/2027',
    completenessNote:
      'KDE develops mentored projects on invent.kde.org (GitLab) rather than GitHub. Browse project ideas on community.kde.org/MentorshipPrograms/2027.',
    organizations: Object.freeze([]),
  }),

  'lfx-mentorship': Object.freeze({
    programId: 'lfx-mentorship',
    programKey: 'lfx-mentorship',
    programName: 'LFX Mentorship',
    cohort: 'Rolling 2027',
    cohortYear: 2027,
    isHistorical: false,
    lastUpdated: '2026-12-14',
    lastVerified: '2026-12-14',
    totalKnownOrgs: null,
    directoryAvailable: false,
    snapshotLoaded: true,
    archiveProgramId: 'cncf-lfx-2026',
    officialDirectoryUrl: 'https://mentorship.linuxfoundation.org/programs',
    completenessNote:
      'The general LFX Mentorship portal provides no unauthenticated JSON repository export API. Verified CNCF-scoped LFX repositories are tracked under CNCF LFX Mentorship 2026.',
    organizations: Object.freeze([]),
  }),

  'season-of-commits-2026': Object.freeze({
    programId: 'season-of-commits-2026',
    programKey: 'season-of-commits',
    programName: 'FOSS United Season of Commits',
    cohort: '2026',
    cohortYear: 2026,
    isHistorical: false,
    lastUpdated: '2026-12-14',
    lastVerified: '2026-12-14',
    totalKnownOrgs: null,
    directoryAvailable: false,
    snapshotLoaded: true,
    officialDirectoryUrl: 'https://forum.fossunited.org/t/7501',
    completenessNote:
      'Season of Commits 2026 selects contributors on a rolling basis through maintainers and FOSS Hack partner projects, with no central GitHub repository directory.',
    organizations: Object.freeze([]),
  }),

  hacktoberfest: Object.freeze({
    programId: 'hacktoberfest',
    programKey: 'hacktoberfest',
    programName: 'Hacktoberfest',
    cohort: '2026',
    cohortYear: 2026,
    isHistorical: true,
    lastUpdated: '2026-12-08',
    lastVerified: '2026-12-08',
    totalKnownOrgs: null,
    directoryAvailable: false,
    snapshotLoaded: true,
    officialDirectoryUrl: 'https://hacktoberfest.com/participation',
    completenessNote:
      'Hacktoberfest has no closed centralized participating organization roster. Individual maintainers self-apply the "hacktoberfest" topic on GitHub; community search results are classified as COMMUNITY_DISCOVERY rather than OFFICIALLY_PARTICIPATING.',
    organizations: Object.freeze([]),
  }),

  outreachy: Object.freeze({
    programId: 'outreachy',
    programKey: 'outreachy',
    programName: 'Outreachy',
    cohort: 'Dec 2026',
    cohortYear: 2026,
    isHistorical: false,
    lastUpdated: '2026-12-08',
    lastVerified: '2026-12-08',
    totalKnownOrgs: null,
    directoryAvailable: true,
    snapshotLoaded: true,
    officialDirectoryUrl: 'https://www.outreachy.org/communities/cfp/',
    completenessNote:
      'Verified communities featured in the December 2026 Outreachy cohort from outreachy.org (applications closed Nov 9, 2026). Representative repositories belong to participating communities (ORGANIZATION_REPOSITORY); confirm individual internship project repos on outreachy.org.',
    organizations: Object.freeze([
      Object.freeze({
        id: 'bioconductor',
        name: 'Bioconductor',
        cohort: 'Dec 2026',
        cohortYear: 2026,
        verificationStatus: 'confirmed-active-cohort',
        githubOrg: 'Bioconductor',
        officialUrl: 'https://www.bioconductor.org',
        sourceUrl: 'https://www.outreachy.org',
        lastVerified: '2026-12-08',
        summary: 'Open-source software and bioinformatics data packages for genomics.',
        languages: Object.freeze(['Python', 'Shell']),
        representativeRepos: Object.freeze([
          Object.freeze({
            programName: 'Outreachy',
            programYear: 2026,
            organizationName: 'Bioconductor',
            fullName: 'Bioconductor/BiocManager',
            repositoryUrl: 'https://github.com/Bioconductor/BiocManager',
            officialSourceUrl: 'https://www.outreachy.org/communities/cfp/',
            verificationStatus: VERIFICATION_STATUS.ORGANIZATION_REPOSITORY,
            lastVerified: '2026-12-08',
            language: 'Python',
            stars: null,
            description: 'Install and update Bioconductor, CRAN, and GitHub bioinformatics packages.',
            beginnerFriendlyHint: true,
            evidenceNote: 'Owned by Bioconductor (confirmed Outreachy Dec 2026 community); individual internship tasks are listed on outreachy.org.',
          }),
        ]),
      }),
      Object.freeze({
        id: 'debian',
        name: 'Debian',
        cohort: 'Dec 2026',
        cohortYear: 2026,
        verificationStatus: 'confirmed-active-cohort',
        githubOrg: null,
        officialUrl: 'https://www.debian.org',
        sourceUrl: 'https://www.outreachy.org',
        lastVerified: '2026-12-08',
        summary: 'Debian infrastructure, packaging, and DebConf web applications (primarily hosted on salsa.debian.org).',
        languages: Object.freeze(['Python', 'Shell']),
        representativeRepos: Object.freeze([]),
        externalHostNote: 'Debian repositories are primarily hosted on salsa.debian.org rather than GitHub.',
      }),
      Object.freeze({
        id: 'wikimedia',
        name: 'Wikimedia Foundation',
        cohort: 'Dec 2026',
        cohortYear: 2026,
        verificationStatus: 'confirmed-active-cohort',
        githubOrg: 'wikimedia',
        officialUrl: 'https://www.mediawiki.org',
        sourceUrl: 'https://www.outreachy.org',
        lastVerified: '2026-12-08',
        summary: 'Collaborative knowledge platforms, MediaWiki ecosystem, and community tooling.',
        languages: Object.freeze(['PHP', 'JavaScript', 'Python']),
        representativeRepos: Object.freeze([
          Object.freeze({
            programName: 'Outreachy',
            programYear: 2026,
            organizationName: 'Wikimedia Foundation',
            fullName: 'wikimedia/mediawiki',
            repositoryUrl: 'https://github.com/wikimedia/mediawiki',
            officialSourceUrl: 'https://www.outreachy.org/communities/cfp/',
            verificationStatus: VERIFICATION_STATUS.ORGANIZATION_REPOSITORY,
            lastVerified: '2026-12-08',
            language: 'PHP',
            stars: null,
            description: 'The MediaWiki software powering Wikipedia and Wikimedia wikis.',
            beginnerFriendlyHint: true,
            evidenceNote: 'GitHub mirror of Wikimedia Foundation (confirmed Outreachy Dec 2026 community); verify active project repo on outreachy.org.',
          }),
        ]),
      }),
      Object.freeze({
        id: 'git',
        name: 'Git',
        cohort: 'Dec 2026',
        cohortYear: 2026,
        verificationStatus: 'confirmed-active-cohort',
        githubOrg: 'git',
        officialUrl: 'https://git-scm.com',
        sourceUrl: 'https://www.outreachy.org',
        lastVerified: '2026-12-08',
        summary: 'Distributed version control system and core CLI tooling.',
        languages: Object.freeze(['C', 'Shell']),
        representativeRepos: Object.freeze([
          Object.freeze({
            programName: 'Outreachy',
            programYear: 2026,
            organizationName: 'Git',
            fullName: 'git/git',
            repositoryUrl: 'https://github.com/git/git',
            officialSourceUrl: 'https://www.outreachy.org/communities/cfp/',
            verificationStatus: VERIFICATION_STATUS.ORGANIZATION_REPOSITORY,
            lastVerified: '2026-12-08',
            language: 'C',
            stars: null,
            description: 'Official Git source repository mirror on GitHub.',
            beginnerFriendlyHint: true,
            evidenceNote: 'Git community mirror (confirmed Outreachy Dec 2026 community); confirm specific project proposals on outreachy.org.',
          }),
        ]),
      }),
    ]),
  }),
});

let snapshotsLoaded = false;
let snapshotsLoadPromise = null;

/**
 * Returns whether the lazy official snapshot dataset (`programs-official-snapshots.js`)
 * has been loaded into memory.
 */
export function areProgramSnapshotsLoaded() {
  return snapshotsLoaded;
}

/**
 * Lazily imports `programs-official-snapshots.js` only when a Hub program directory
 * or program repository explorer needs it, keeping Core Analyzer routes free of Hub datasets.
 * Safe and idempotent across concurrent callers.
 */
export async function ensureProgramDirectoriesLoaded() {
  if (snapshotsLoaded) return PROGRAM_DIRECTORIES;
  if (!snapshotsLoadPromise) {
    snapshotsLoadPromise = import('./programs-official-snapshots.js')
      .then((snapshots) => {
        const gsoc26Date =
          FRESHNESS_MANIFEST?.programs?.['gsoc-2026']?.lastVerified ||
          snapshots.OFFICIAL_SNAPSHOT_VERIFIED_DATE ||
          INITIAL_VERIFIED_DATE;
        const gssoc26Date =
          FRESHNESS_MANIFEST?.programs?.['gssoc-2026']?.lastVerified ||
          snapshots.OFFICIAL_SNAPSHOT_VERIFIED_DATE ||
          INITIAL_VERIFIED_DATE;
        const gsoc27Date =
          FRESHNESS_MANIFEST?.programs?.['gsoc-2027']?.lastVerified || INITIAL_VERIFIED_DATE;

        gsoc2026Directory.lastUpdated = gsoc26Date;
        gsoc2026Directory.lastVerified = gsoc26Date;
        gsoc2026Directory.totalKnownOrgs = (snapshots.GSOC_2026_OFFICIAL_ORGS || []).length || 184;
        gsoc2026Directory.organizations = buildGSoCOrganizations(
          snapshots.GSOC_2026_OFFICIAL_ORGS || [],
          gsoc26Date,
          2026
        );
        gsoc2026Directory.snapshotLoaded = true;

        const gsoc27Orgs = snapshots.GSOC_2027_OFFICIAL_ORGS || [];
        gsoc2027Directory.lastUpdated = gsoc27Date;
        gsoc2027Directory.lastVerified = gsoc27Date;
        if (gsoc27Orgs.length > 0) {
          gsoc2027Directory.directoryAvailable = true;
          gsoc2027Directory.totalKnownOrgs = gsoc27Orgs.length;
          gsoc2027Directory.organizations = buildGSoCOrganizations(gsoc27Orgs, gsoc27Date, 2027);
        }
        gsoc2027Directory.snapshotLoaded = true;

        gssoc2026Directory.lastUpdated = gssoc26Date;
        gssoc2026Directory.lastVerified = gssoc26Date;
        gssoc2026Directory.totalKnownOrgs = (snapshots.GSSOC_2026_OFFICIAL_PROJECTS || []).length || 423;
        gssoc2026Directory.organizations = buildGSSoC2026Organizations(
          snapshots.GSSOC_2026_OFFICIAL_PROJECTS || [],
          gssoc26Date
        );
        gssoc2026Directory.snapshotLoaded = true;

        const cncf26Date =
          FRESHNESS_MANIFEST?.programs?.['cncf-lfx-2026']?.lastVerified || INITIAL_VERIFIED_DATE;
        const cncf26List = snapshots.CNCF_LFX_2026_PROJECTS || [];
        cncfLfx2026Directory.lastUpdated = cncf26Date;
        cncfLfx2026Directory.lastVerified = cncf26Date;
        cncfLfx2026Directory.totalKnownOrgs = cncf26List.length;
        cncfLfx2026Directory.organizations = buildCncfLfxOrganizations(cncf26List, cncf26Date, 2026);
        cncfLfx2026Directory.snapshotLoaded = true;

        const cncf27List = snapshots.CNCF_LFX_2027_PROJECTS || [];
        if (cncf27List.length > 0) {
          const cncf27Date =
            FRESHNESS_MANIFEST?.programs?.['cncf-lfx-2027']?.lastVerified || INITIAL_VERIFIED_DATE;
          cncfLfx2027Directory.directoryAvailable = true;
          cncfLfx2027Directory.totalKnownOrgs = cncf27List.length;
          cncfLfx2027Directory.organizations = buildCncfLfxOrganizations(cncf27List, cncf27Date, 2027);
        }
        cncfLfx2027Directory.snapshotLoaded = true;

        const fossHack26Date =
          FRESHNESS_MANIFEST?.programs?.['foss-hack-2026']?.lastVerified || INITIAL_VERIFIED_DATE;
        const fossHack26List = snapshots.FOSS_HACK_2026_PARTNER_PROJECTS || [];
        fossHack2026Directory.lastUpdated = fossHack26Date;
        fossHack2026Directory.lastVerified = fossHack26Date;
        fossHack2026Directory.totalKnownOrgs = fossHack26List.length;
        fossHack2026Directory.organizations = buildFossHackOrganizations(
          fossHack26List,
          fossHack26Date,
          2026
        );
        fossHack2026Directory.snapshotLoaded = true;

        const fossHack27List = snapshots.FOSS_HACK_2027_PARTNER_PROJECTS || [];
        if (fossHack27List.length > 0) {
          const fossHack27Date =
            FRESHNESS_MANIFEST?.programs?.['foss-hack-2027']?.lastVerified || INITIAL_VERIFIED_DATE;
          fossHack2027Directory.directoryAvailable = true;
          fossHack2027Directory.totalKnownOrgs = fossHack27List.length;
          fossHack2027Directory.organizations = buildFossHackOrganizations(
            fossHack27List,
            fossHack27Date,
            2027
          );
        }
        fossHack2027Directory.snapshotLoaded = true;

        snapshotsLoaded = true;
        return PROGRAM_DIRECTORIES;
      })
      .catch((err) => {
        snapshotsLoadPromise = null;
        throw err;
      });
  }
  return snapshotsLoadPromise;
}

/**
 * Evaluates lifecycle state ('upcoming' | 'applications-open' | 'active' | 'completed' | 'unannounced' | 'unavailable')
 * strictly from verified edition dates against nowMs.
 */
export function computeProgramStatus(program, nowMs = Date.now()) {
  if (!program || !program.edition) {
    return {
      state: 'unavailable',
      competitionStatus: 'UNCONFIRMED',
      label: 'STATUS_UNAVAILABLE',
      tone: 'warning',
      applicationStatus: 'unavailable',
      reason: 'Program edition timeline metadata is unavailable.',
      isConfirmed: false,
      isUnannounced: true,
      isOutdated: true,
      isNextEditionUnavailable: true,
    };
  }

  const verifiedDate = program.lastVerified || program.lastUpdated || '';
  const updatedMs = Date.parse(verifiedDate);
  const isStaleTimestamp = Number.isFinite(updatedMs) ? nowMs - updatedMs > STALE_DATA_THRESHOLD_MS : true;
  const editionLabel = String(program.edition.label || program.shortName || program.name || 'EDITION').trim();

  if (program.edition.announced === false) {
    return {
      state: 'unannounced',
      competitionStatus: 'UNCONFIRMED',
      label: `DATES_UNANNOUNCED // ${editionLabel.toUpperCase()}`,
      tone: 'warning',
      applicationStatus: 'unannounced',
      reason:
        program.unannouncedNotice ||
        program.edition.nextEditionStatus ||
        'Dates and application details have not yet been officially announced.',
      isConfirmed: false,
      isUnannounced: true,
      isOutdated: isStaleTimestamp,
      isNextEditionUnavailable: true,
    };
  }

  if (program.edition.rolling === true) {
    return {
      state: 'active',
      competitionStatus: 'ANNOUNCED',
      label: `ANNOUNCED // ${editionLabel.toUpperCase()}`,
      tone: 'info',
      applicationStatus: 'announced',
      reason:
        program.edition.nextEditionStatus ||
        `${editionLabel} operates on rolling project-specific timelines.`,
      isConfirmed: true,
      isUnannounced: false,
      isOutdated: isStaleTimestamp,
      isNextEditionUnavailable: false,
    };
  }

  const startMs = Date.parse(program.edition.startDate || '');
  const endMs = Date.parse(program.edition.endDate || '');

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return {
      state: 'unavailable',
      competitionStatus: 'UNCONFIRMED',
      label: 'DATES_UNAVAILABLE',
      tone: 'warning',
      applicationStatus: 'unavailable',
      reason: program.edition.nextEditionStatus || 'Official edition dates have not been verified.',
      isConfirmed: false,
      isUnannounced: true,
      isOutdated: true,
      isNextEditionUnavailable: true,
    };
  }

  const windows = Array.isArray(program.edition.applicationWindows) ? program.edition.applicationWindows : [];
  const activeWindow = windows.find((win) => {
    const wStart = Date.parse(win?.startDate || '');
    const wEnd = Date.parse(win?.endDate || '');
    return Number.isFinite(wStart) && Number.isFinite(wEnd) && nowMs >= wStart && nowMs <= wEnd;
  });

  if (nowMs < startMs) {
    const firstWin = windows[0];
    const firstWinNote = firstWin?.startDate
      ? ` First application window opens ${firstWin.startDate.slice(0, 10)}.`
      : '';
    return {
      state: 'upcoming',
      competitionStatus: 'UPCOMING',
      label: `UPCOMING // ${editionLabel.toUpperCase()}`,
      tone: 'info',
      applicationStatus: 'upcoming',
      reason: `${editionLabel} starts on ${program.edition.startDate.slice(0, 10)}.${firstWinNote}`,
      isConfirmed: true,
      isUnannounced: false,
      isOutdated: isStaleTimestamp,
      isNextEditionUnavailable: false,
    };
  }

  if (nowMs <= endMs) {
    if (activeWindow) {
      const winLabel = String(activeWindow.label || 'Applications').trim();
      const shortTag =
        activeWindow.id === 'org-applications'
          ? 'ORGS'
          : activeWindow.id === 'contributor-applications'
            ? 'CONTRIBUTORS'
            : 'OPEN';
      return {
        state: 'applications-open',
        competitionStatus: 'OPEN',
        label: `APPLICATIONS OPEN (${shortTag}) // ${editionLabel.toUpperCase()}`,
        tone: 'nominal',
        applicationStatus: 'open',
        activeApplicationWindow: activeWindow,
        reason: `${winLabel} are open (${activeWindow.startDate.slice(0, 10)} – ${activeWindow.endDate.slice(0, 10)}).`,
        isConfirmed: true,
        isUnannounced: false,
        isOutdated: isStaleTimestamp,
        isNextEditionUnavailable: false,
      };
    }

    const phases = Array.isArray(program.edition.phases) ? program.edition.phases : [];
    const activePhase = phases.find((p) => {
      const pStart = Date.parse(p?.startDate || '');
      const pEnd = Date.parse(p?.endDate || '');
      return Number.isFinite(pStart) && Number.isFinite(pEnd) && nowMs >= pStart && nowMs <= pEnd;
    });

    const nextWindow = windows.find((win) => {
      const wStart = Date.parse(win?.startDate || '');
      return Number.isFinite(wStart) && nowMs < wStart;
    });
    const appCloseMs = Date.parse(program.edition.applicationCloseDate || '');
    const allWindowsClosed =
      (windows.length > 0 &&
        !nextWindow &&
        windows.every((win) => {
          const wEnd = Date.parse(win?.endDate || '');
          return Number.isFinite(wEnd) && nowMs > wEnd;
        })) ||
      (Number.isFinite(appCloseMs) && nowMs > appCloseMs);

    const phaseTag = activePhase?.shortLabel ? ` (${activePhase.shortLabel.replace(/_/g, ' ')})` : '';
    const appSuffix = allWindowsClosed ? ' // APPS CLOSED' : '';
    const label = activePhase
      ? `ACTIVE${phaseTag}${appSuffix}`
      : allWindowsClosed
        ? 'ACTIVE (INTERNSHIPS) // APPS CLOSED'
        : `ACTIVE // ${editionLabel.toUpperCase()}`;

    const reason = activePhase?.description
      ? activePhase.description
      : nextWindow
        ? `${editionLabel} is active. Next application window (${nextWindow.label}) opens ${nextWindow.startDate.slice(0, 10)}.`
        : program.edition.nextEditionStatus || `${editionLabel} is currently active.`;

    return {
      state: 'active',
      competitionStatus: allWindowsClosed ? 'CLOSED' : 'ANNOUNCED',
      label,
      tone: allWindowsClosed && !activePhase ? 'info' : 'nominal',
      applicationStatus: nextWindow ? 'upcoming' : allWindowsClosed ? 'closed' : 'active',
      reason,
      isConfirmed: true,
      isUnannounced: false,
      isOutdated: isStaleTimestamp,
      isNextEditionUnavailable: false,
    };
  }

  return {
    state: 'completed',
    competitionStatus: 'CLOSED',
    label: `COMPLETED // ${editionLabel.toUpperCase()}`,
    tone: 'warning',
    applicationStatus: 'closed',
    reason:
      program.edition.nextEditionStatus ||
      `${editionLabel} has completed. Next cycle dates have not been published yet.`,
    isConfirmed: true,
    isUnannounced: false,
    isOutdated: true,
    isNextEditionUnavailable: true,
  };
}

/**
 * Filters a list of program presets by year and computed lifecycle status deterministically.
 */
export function filterProgramsByYearAndStatus(
  presets = [],
  { year = 'all', status = 'all', nowMs = Date.now() } = {}
) {
  const cleanYear = year === null || year === undefined || year === '' ? 'all' : String(year).trim();
  const cleanStatus = typeof status === 'string' && status.trim() ? status.trim().toLowerCase() : 'all';

  return (Array.isArray(presets) ? presets : []).filter((program) => {
    if (!program) return false;
    if (cleanYear !== 'all') {
      const progYear = String(program.year ?? program.edition?.year ?? '');
      if (progYear !== cleanYear) return false;
    }
    if (cleanStatus !== 'all') {
      const info = computeProgramStatus(program, nowMs);
      const matchState = info.state === cleanStatus;
      const matchCompStatus = String(info.competitionStatus || '').toLowerCase() === cleanStatus;
      if (!matchState && !matchCompStatus) return false;
    }
    return true;
  });
}

const FRESHNESS_LABELS = Object.freeze({
  fresh: Object.freeze({ label: 'FRESH', tone: 'nominal' }),
  stale: Object.freeze({ label: 'STALE', tone: 'warning' }),
  'refresh-failed': Object.freeze({ label: 'REFRESH_FAILED', tone: 'warning' }),
  'not-yet-published': Object.freeze({ label: 'NOT_YET_PUBLISHED', tone: 'info' }),
  'source-unavailable': Object.freeze({ label: 'SOURCE_UNAVAILABLE', tone: 'warning' }),
  'manual-snapshot': Object.freeze({ label: 'MANUALLY_MAINTAINED_SNAPSHOT', tone: 'info' }),
});

/**
 * Returns lightweight directory freshness manifest metadata for a program ID or all programs.
 */
export function getProgramFreshnessMeta(programId = null, freshnessManifest = FRESHNESS_MANIFEST) {
  const programs = freshnessManifest?.programs || {};
  if (!programId) return programs;
  return programs[programId] || null;
}

/**
 * Evaluates directory freshness, expected announcement date, and ingestion status honestly.
 * Never fabricates `nowMs` as the verification date.
 */
export function evaluateDirectoryFreshness(
  directory,
  programStatus,
  nowMs = Date.now(),
  freshnessOverride = null
) {
  if (!directory) {
    return {
      available: false,
      isOutdated: true,
      freshnessState: 'source-unavailable',
      freshnessLabel: 'SOURCE_UNAVAILABLE',
      freshnessTone: 'warning',
      lastUpdated: null,
      lastVerified: null,
      lastSourceFetch: null,
      lastSnapshotRefresh: null,
      lastRefreshAttempt: null,
      lastRefreshError: null,
      ingestionMode: 'none',
      automatedRefreshAvailable: false,
      officialListPublishedBySchedule: false,
      note: 'No directory snapshot available for this program.',
    };
  }

  const meta =
    freshnessOverride?.[directory.programId] ||
    freshnessOverride ||
    FRESHNESS_MANIFEST?.programs?.[directory.programId] ||
    null;

  const actualVerified = meta?.lastVerified || directory.lastVerified || directory.lastUpdated || null;
  const updatedMs = Date.parse(actualVerified || '');
  const aged = Number.isFinite(updatedMs) ? nowMs - updatedMs > STALE_DATA_THRESHOLD_MS : true;
  const completedCycle = programStatus?.state === 'completed';
  const expectedMs = Date.parse(directory.expectedPublicationDate || '');
  const officialListPublishedBySchedule = Number.isFinite(expectedMs) && nowMs >= expectedMs;
  const hasOrgs = Boolean(
    directory.directoryAvailable && Array.isArray(directory.organizations) && directory.organizations.length > 0
  );

  let freshnessState = 'fresh';
  if (
    meta?.freshnessState === 'refresh-failed' ||
    (meta?.lastRefreshError && meta?.freshnessState !== 'source-unavailable')
  ) {
    freshnessState = 'refresh-failed';
  } else if (meta?.freshnessState === 'source-unavailable') {
    freshnessState = 'source-unavailable';
  } else if (meta?.ingestionMode === 'manual' && (hasOrgs || directory.directoryAvailable)) {
    freshnessState = aged ? 'stale' : 'manual-snapshot';
  } else if (!hasOrgs && !directory.directoryAvailable) {
    if (
      !officialListPublishedBySchedule &&
      (meta?.freshnessState === 'not-yet-published' ||
        (!meta?.freshnessState && Number.isFinite(expectedMs)))
    ) {
      freshnessState = 'not-yet-published';
    } else {
      freshnessState = 'source-unavailable';
    }
  } else if (aged) {
    freshnessState = 'stale';
  } else {
    freshnessState = 'fresh';
  }

  const badgeMeta = FRESHNESS_LABELS[freshnessState] || FRESHNESS_LABELS['source-unavailable'];

  let note = directory.completenessNote || meta?.statusNote || '';
  if (freshnessState === 'refresh-failed' && meta?.lastRefreshError) {
    note = `Latest refresh failed (${meta.lastRefreshError}); preserving verified snapshot from ${actualVerified || 'prior capture'}.`;
  } else if (freshnessState === 'source-unavailable' && meta?.lastRefreshError) {
    note = `Official source unavailable (${meta.lastRefreshError}); ${directory.completenessNote || meta?.statusNote || 'no verified directory snapshot is currently available.'}`;
  } else if (!hasOrgs && officialListPublishedBySchedule && directory.officialDirectoryUrl) {
    note = `Official ${directory.cohort} organization list is scheduled as published on ${directory.expectedPublicationDate.slice(0, 10)}. Local snapshot has not yet imported the roster — open the official directory to browse the live list.`;
  } else if (freshnessState === 'not-yet-published' && meta?.statusNote && directory.completenessNote) {
    note = `${meta.statusNote} ${directory.completenessNote}`;
  }

  return {
    available: hasOrgs,
    isOutdated: aged || completedCycle,
    freshnessState,
    freshnessLabel: badgeMeta.label,
    freshnessTone: badgeMeta.tone,
    lastUpdated: actualVerified,
    lastVerified: actualVerified,
    lastSourceFetch: meta?.lastSourceFetch || null,
    lastSnapshotRefresh: meta?.lastSnapshotRefresh || null,
    lastRefreshAttempt: meta?.lastRefreshAttempt || null,
    lastRefreshError: meta?.lastRefreshError || null,
    ingestionMode: meta?.ingestionMode || 'manual',
    automatedRefreshAvailable: Boolean(meta?.automatedRefreshAvailable),
    officialListPublishedBySchedule,
    note,
  };
}

/**
 * Filters program organizations and repositories deterministically while enforcing the
 * strict 3-tier verification model, year isolation, and deduplication.
 */
export function filterProgramDirectory(
  directory,
  {
    orgId = '',
    language = '',
    beginnerOnly = false,
    verificationStatus = 'all',
    query = '',
  } = {}
) {
  const orgs = Array.isArray(directory?.organizations) ? directory.organizations : [];
  const cleanLang = typeof language === 'string' ? language.trim().toLowerCase() : '';
  const cleanOrgId = typeof orgId === 'string' ? orgId.trim() : '';
  const cleanStatus =
    typeof verificationStatus === 'string' && verificationStatus.trim()
      ? verificationStatus.trim()
      : 'all';
  const cleanQuery = typeof query === 'string' ? query.trim().toLowerCase() : '';

  const expectedProgramName = directory?.programName || null;
  const parsedCohortYear = Number(directory?.cohortYear ?? directory?.cohort);
  const expectedProgramYear =
    Number.isInteger(parsedCohortYear) && parsedCohortYear > 2000 ? parsedCohortYear : null;

  const matchingOrgs = orgs.filter((org) => {
    if (!org) return false;
    if (cleanOrgId && org.id !== cleanOrgId) return false;
    if (cleanLang) {
      const orgLangs = (org.languages || []).map((l) => String(l).toLowerCase());
      const repoLangs = (org.representativeRepos || []).map((r) => String(r.language || '').toLowerCase());
      if (!orgLangs.includes(cleanLang) && !repoLangs.includes(cleanLang)) {
        return false;
      }
    }
    return true;
  });

  const candidateRepos = [];
  for (const org of matchingOrgs) {
    for (const repo of org.representativeRepos || []) {
      candidateRepos.push({
        ...repo,
        programName: repo.programName || directory?.programName || '',
        programYear: repo.programYear ?? expectedProgramYear,
        organizationName: repo.organizationName || org.name || '',
        repositoryUrl: repo.repositoryUrl || (repo.fullName ? `https://github.com/${repo.fullName}` : ''),
        officialSourceUrl: repo.officialSourceUrl ?? org.sourceUrl ?? null,
        lastVerified: repo.lastVerified ?? org.lastVerified ?? directory?.lastVerified ?? directory?.lastUpdated ?? null,
        orgId: org.id,
        orgName: org.name,
        cohort: org.cohort,
        orgOfficialUrl: org.officialUrl,
        orgSourceUrl: org.sourceUrl,
      });
    }
  }

  const verifiedUniqueRepos = deduplicateProgramRepos(candidateRepos, {
    expectedProgramName,
    expectedProgramYear,
  });

  const scopedRepos = verifiedUniqueRepos.filter((repo) => {
    if (cleanLang && String(repo.language || '').toLowerCase() !== cleanLang) return false;
    if (beginnerOnly && !repo.beginnerFriendlyHint) return false;
    if (cleanQuery) {
      const haystack = `${repo.fullName} ${repo.organizationName} ${repo.description || ''}`.toLowerCase();
      if (!haystack.includes(cleanQuery)) return false;
    }
    return true;
  });

  const countsByStatus = {
    [VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING]: 0,
    [VERIFICATION_STATUS.ORGANIZATION_REPOSITORY]: 0,
    [VERIFICATION_STATUS.COMMUNITY_DISCOVERY]: 0,
  };
  for (const repo of scopedRepos) {
    if (countsByStatus[repo.verificationStatus] !== undefined) {
      countsByStatus[repo.verificationStatus] += 1;
    }
  }

  const statusFilteredRepos =
    cleanStatus === 'all'
      ? scopedRepos
      : scopedRepos.filter((r) => r.verificationStatus === cleanStatus);

  const matchingRepos = [...statusFilteredRepos].sort((a, b) => {
    const idxA = VERIFICATION_STATUS_ORDER.indexOf(a.verificationStatus);
    const idxB = VERIFICATION_STATUS_ORDER.indexOf(b.verificationStatus);
    return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
  });

  return {
    matchingOrgs,
    matchingRepos,
    countsByStatus,
  };
}

/**
 * Collects EVERY repository across all program directories (and optional live community
 * discovery entries) without any arbitrary truncation, preserving strict verification,
 * program/year isolation, and source attribution.
 * @param {{ directories?: object, presets?: Array, extraCommunityRepos?: Array }} [options]
 */
export function getAllProgramRepositories({
  directories = PROGRAM_DIRECTORIES,
  presets = PROGRAM_PRESETS,
  extraCommunityRepos = [],
} = {}) {
  const presetById = new Map((Array.isArray(presets) ? presets : []).map((p) => [p.id, p]));
  const allValidated = [];

  for (const dir of Object.values(directories || {})) {
    if (!dir || !Array.isArray(dir.organizations) || dir.organizations.length === 0) continue;
    const preset = presetById.get(dir.programId);
    const programKey = dir.programKey || preset?.programKey || dir.programId;
    const isHistorical = Boolean(dir.isHistorical ?? preset?.isHistorical);

    const { matchingRepos } = filterProgramDirectory(dir);
    for (const repo of matchingRepos) {
      allValidated.push({
        ...repo,
        programId: dir.programId,
        programKey,
        isHistorical,
        stars: typeof repo.stars === 'number' && Number.isFinite(repo.stars) ? repo.stars : null,
        visibility: 'Public',
        sourceIndicator: SOURCE_INDICATORS[repo.verificationStatus] || 'Public · Community Discovery',
      });
    }
  }

  const extraCandidates = [];
  for (const extra of Array.isArray(extraCommunityRepos) ? extraCommunityRepos : []) {
    if (!extra) continue;
    extraCandidates.push({
      ...extra,
      programId: extra.programId || '',
      programKey: extra.programKey || 'community',
      isHistorical: Boolean(extra.isHistorical),
      stars: typeof extra.stars === 'number' && Number.isFinite(extra.stars) ? extra.stars : null,
      visibility: 'Public',
      sourceIndicator:
        SOURCE_INDICATORS[extra.verificationStatus] || 'Public · Community Discovery',
    });
  }

  return deduplicateProgramRepos([...allValidated, ...extraCandidates]).map((repo) => ({
    ...repo,
    sourceIndicator: SOURCE_INDICATORS[repo.verificationStatus] || 'Public · Community Discovery',
    visibility: repo.visibility || 'Public',
  }));
}

/**
 * Deterministically filters and sorts the aggregated program repository directory.
 * All filters compose cleanly together.
 */
export function filterAndSortProgramRepositories(
  repositories = [],
  {
    program = 'all',
    year = 'all',
    verificationStatus = 'all',
    language = '',
    organization = '',
    query = '',
    sort = 'stars-desc',
  } = {}
) {
  const list = Array.isArray(repositories) ? repositories : [];
  const cleanProgram = typeof program === 'string' && program.trim() ? program.trim().toLowerCase() : 'all';
  const cleanYear = year === null || year === undefined || year === '' ? 'all' : String(year).trim();
  const cleanStatus =
    typeof verificationStatus === 'string' && verificationStatus.trim()
      ? verificationStatus.trim()
      : 'all';
  const cleanLang = typeof language === 'string' ? language.trim().toLowerCase() : '';
  const cleanOrg = typeof organization === 'string' ? organization.trim().toLowerCase() : '';
  const cleanQuery = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const cleanSort = typeof sort === 'string' && sort.trim() ? sort.trim() : 'stars-desc';

  const filtered = list.filter((repo) => {
    if (!repo) return false;
    if (cleanProgram !== 'all') {
      const keyMatch = String(repo.programKey || '').toLowerCase() === cleanProgram;
      const idMatch = String(repo.programId || '').toLowerCase() === cleanProgram;
      const nameMatch = String(repo.programName || '').toLowerCase() === cleanProgram;
      if (!keyMatch && !idMatch && !nameMatch) return false;
    }
    if (cleanYear !== 'all' && String(repo.programYear || '') !== cleanYear) {
      return false;
    }
    if (cleanStatus !== 'all' && repo.verificationStatus !== cleanStatus) {
      return false;
    }
    if (cleanLang && cleanLang !== 'all' && String(repo.language || '').toLowerCase() !== cleanLang) {
      return false;
    }
    if (cleanOrg && cleanOrg !== 'all' && String(repo.organizationName || '').toLowerCase() !== cleanOrg) {
      return false;
    }
    if (cleanQuery) {
      const hay = `${repo.fullName || ''} ${repo.organizationName || ''} ${repo.description || ''} ${repo.language || ''} ${repo.programName || ''}`.toLowerCase();
      if (!hay.includes(cleanQuery)) return false;
    }
    return true;
  });

  const langSet = new Set();
  const orgSet = new Set();
  const yearSet = new Set();
  const programMap = new Map();
  const countsByStatus = {
    [VERIFICATION_STATUS.OFFICIALLY_PARTICIPATING]: 0,
    [VERIFICATION_STATUS.ORGANIZATION_REPOSITORY]: 0,
    [VERIFICATION_STATUS.COMMUNITY_DISCOVERY]: 0,
  };
  for (const r of filtered) {
    if (r.language) langSet.add(r.language);
    if (r.organizationName) orgSet.add(r.organizationName);
    if (r.programYear) yearSet.add(Number(r.programYear));
    if (r.programKey && r.programName) {
      programMap.set(String(r.programKey).toLowerCase(), r.programName);
    }
    if (countsByStatus[r.verificationStatus] !== undefined) {
      countsByStatus[r.verificationStatus] += 1;
    }
  }

  const sorted = [...filtered].sort((a, b) => {
    if (cleanSort === 'name-asc') {
      return String(a.fullName || '').localeCompare(String(b.fullName || ''), undefined, {
        sensitivity: 'base',
      });
    }
    if (cleanSort === 'verified-desc') {
      const tsA = a.lastVerified ? Date.parse(a.lastVerified) : -1;
      const tsB = b.lastVerified ? Date.parse(b.lastVerified) : -1;
      if (tsB !== tsA) return tsB - tsA;
      const priA = VERIFICATION_STATUS_META[a.verificationStatus]?.priority || 0;
      const priB = VERIFICATION_STATUS_META[b.verificationStatus]?.priority || 0;
      if (priB !== priA) return priB - priA;
      return String(a.fullName || '').localeCompare(String(b.fullName || ''), undefined, {
        sensitivity: 'base',
      });
    }
    // Default: stars-desc (numeric stars before null; ties ordered by verification trust, then name)
    const hasA = typeof a.stars === 'number' && Number.isFinite(a.stars);
    const hasB = typeof b.stars === 'number' && Number.isFinite(b.stars);
    if (hasA && hasB && b.stars !== a.stars) return b.stars - a.stars;
    if (hasA !== hasB) return hasA ? -1 : 1;
    const priA = VERIFICATION_STATUS_META[a.verificationStatus]?.priority || 0;
    const priB = VERIFICATION_STATUS_META[b.verificationStatus]?.priority || 0;
    if (priB !== priA) return priB - priA;
    return String(a.fullName || '').localeCompare(String(b.fullName || ''), undefined, {
      sensitivity: 'base',
    });
  });

  return {
    items: sorted,
    totalCount: sorted.length,
    countsByStatus,
    availableLanguages: Array.from(langSet).sort((a, b) => a.localeCompare(b)),
    availableOrganizations: Array.from(orgSet).sort((a, b) => a.localeCompare(b)),
    availablePrograms: Array.from(programMap.entries())
      .map(([key, name]) => ({ key, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    availableYears: Array.from(yearSet).sort((a, b) => b - a),
  };
}

export function getDirectoryForProgram(programId) {
  if (typeof programId !== 'string') return null;
  const clean = programId.trim().toLowerCase();
  if (!clean) return null;
  if (PROGRAM_DIRECTORIES[clean]) return PROGRAM_DIRECTORIES[clean];
  const aliasTarget = PROGRAM_ALIASES[clean];
  return aliasTarget ? PROGRAM_DIRECTORIES[aliasTarget] || null : null;
}
