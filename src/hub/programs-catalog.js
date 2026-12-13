/**
 * Static Open Source Program Catalog (Version-Controlled Presets).
 * Stores relatively stable program descriptions, eligibility criteria, official links,
 * verified source references, and edition timelines separately from changing
 * organization/repository rosters and live GitHub Search data.
 */

export const PROGRAMS_CATALOG_VERSION = '2026.12.2';
export const PROGRAMS_CATALOG_LAST_UPDATED = '2026-12-13';

export const PROGRAM_PRESETS = Object.freeze([
  Object.freeze({
    id: 'gsoc-2027',
    programKey: 'gsoc',
    year: 2027,
    name: 'Google Summer of Code 2027',
    shortName: 'GSoC 2027',
    organizer: 'Google Open Source',
    hubSearchQuery: 'gsoc',
    distinctProgramWarning:
      'GSoC is run by Google Open Source for contributors 18+. GirlScript Summer of Code (GSSoC) is an entirely separate program run by GirlScript Foundation with different organizers, timelines, eligibility, and application processes — do not confuse GSoC with GSSoC.',
    summary:
      'Global online mentoring program pairing open-source beginners and students (18+) with accepted mentoring organizations for stipend-supported open-source coding projects (standard 12-week or flexible 8–22 week schedule).',
    officialUrl: 'https://summerofcode.withgoogle.com/',
    programDocsUrl: 'https://developers.google.com/open-source/gsoc/',
    applicationUrl: 'https://summerofcode.withgoogle.com/get-started',
    eligibilityUrl: 'https://developers.google.com/open-source/gsoc/faq',
    timelineUrl: 'https://developers.google.com/open-source/gsoc/timeline',
    organizationsDirectoryUrl: null,
    pendingOrganizationsUrl: 'https://summerofcode.withgoogle.com/programs/2027/organizations',
    organizationsPublishedDate: '2027-02-18T18:00:00Z',
    archiveOrganizationsUrl: 'https://summerofcode.withgoogle.com/archive',
    eligibility: Object.freeze([
      'Must be at least 18 years old at the time of registration.',
      'Must be a student or an open-source beginner (regular open-source maintainers are ineligible).',
      'Must be eligible to work in your country of residence during the program.',
      'Must reside in a country not currently embargoed by the United States.',
      'Accepted into GSoC at most once previously (maximum two participations total); proposals must be submitted individually.',
    ]),
    hasCentralOrgDirectory: true,
    hubTopicFallback: null,
    edition: Object.freeze({
      label: 'GSoC 2027',
      year: 2027,
      announced: true,
      startDate: '2027-01-18T18:00:00Z',
      endDate: '2027-11-08T18:00:00Z',
      applicationWindows: Object.freeze([
        Object.freeze({
          id: 'org-applications',
          label: 'Organization applications',
          startDate: '2027-01-18T18:00:00Z',
          endDate: '2027-02-02T18:00:00Z',
        }),
        Object.freeze({
          id: 'contributor-applications',
          label: 'Contributor applications',
          startDate: '2027-03-15T18:00:00Z',
          endDate: '2027-03-30T18:00:00Z',
        }),
      ]),
      phases: Object.freeze([
        Object.freeze({
          startDate: '2027-02-02T18:00:01Z',
          endDate: '2027-02-18T17:59:59Z',
          shortLabel: 'ORG_REVIEW',
          description: 'Google program administrators review mentoring organization applications.',
        }),
        Object.freeze({
          startDate: '2027-02-18T18:00:00Z',
          endDate: '2027-03-15T17:59:59Z',
          shortLabel: 'IDEA_DISCUSSION',
          description: 'Accepted mentoring organizations published Feb 18; potential contributors discuss project ideas until Mar 14.',
        }),
        Object.freeze({
          startDate: '2027-03-30T18:00:01Z',
          endDate: '2027-04-29T17:59:59Z',
          shortLabel: 'PROPOSAL_REVIEW',
          description: 'Contributor applications closed Mar 30; organizations review and rank proposals.',
        }),
        Object.freeze({
          startDate: '2027-04-29T18:00:00Z',
          endDate: '2027-05-23T23:59:59Z',
          shortLabel: 'COMMUNITY_BONDING',
          description: 'Accepted contributors announced Apr 29; community bonding runs through May 23 before coding starts May 24.',
        }),
        Object.freeze({
          startDate: '2027-05-24T00:00:00Z',
          endDate: '2027-08-30T18:00:00Z',
          shortLabel: 'CODING_PERIOD',
          description: 'Coding period began May 24, 2027; midterm evaluations Jul 5–9 and standard final evaluations Aug 16–30.',
        }),
        Object.freeze({
          startDate: '2027-08-30T18:00:01Z',
          endDate: '2027-11-08T18:00:00Z',
          shortLabel: 'EXTENDED_CODING',
          description: 'Extended-timeline coding and final evaluations continue through Nov 1 / Nov 8, 2027.',
        }),
      ]),
      totalParticipatingOrgs: null,
      nextEditionStatus:
        'GSoC 2027 is officially announced: organization applications run Jan 18 – Feb 2, 2027 and contributor applications run Mar 15 – Mar 30, 2027.',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: 'Organization applications', window: 'Jan 18 – Feb 2, 2027 (18:00 UTC)' }),
      Object.freeze({ phase: 'Accepted mentoring organizations published', window: 'Feb 18, 2027 (18:00 UTC)' }),
      Object.freeze({ phase: 'Potential contributors discuss ideas with orgs', window: 'Feb 18 – Mar 14, 2027' }),
      Object.freeze({ phase: 'Contributor applications', window: 'Mar 15 – Mar 30, 2027 (18:00 UTC)' }),
      Object.freeze({ phase: 'Accepted contributors announced', window: 'Apr 29, 2027 (18:00 UTC)' }),
      Object.freeze({ phase: 'Community bonding period', window: 'Apr 29 – May 23, 2027' }),
      Object.freeze({ phase: 'Coding period begins', window: 'May 24, 2027' }),
      Object.freeze({ phase: 'Midterm evaluations (standard 12-week)', window: 'Jul 5 – Jul 9, 2027 (18:00 UTC)' }),
      Object.freeze({ phase: 'Final submissions & mentor evaluations (standard)', window: 'Aug 16 – Aug 30, 2027 (18:00 UTC)' }),
      Object.freeze({ phase: 'Extended timelines final deadlines', window: 'Nov 1 – Nov 8, 2027 (18:00 UTC)' }),
    ]),
    lastVerified: '2026-12-13',
    lastUpdated: '2026-12-13',
    sourceUrls: Object.freeze([
      'https://summerofcode.withgoogle.com/',
      'https://developers.google.com/open-source/gsoc/',
      'https://developers.google.com/open-source/gsoc/timeline',
      'https://developers.google.com/open-source/gsoc/faq',
      'https://summerofcode.withgoogle.com/get-started',
    ]),
  }),

  Object.freeze({
    id: 'gssoc-2027',
    programKey: 'gssoc',
    year: 2027,
    name: 'GirlScript Summer of Code 2027',
    shortName: 'GSSoC 2027',
    organizer: 'GirlScript Foundation',
    hubSearchQuery: 'gssoc',
    distinctProgramWarning:
      'GSSoC is organized by GirlScript Foundation and is completely separate from Google Summer of Code (GSoC, run by Google Open Source). GSSoC has its own organizer, timeline, eligibility rules, and application process — do not confuse GSSoC with GSoC.',
    summary:
      'Community open-source contributor and mentorship program organized by GirlScript Foundation, connecting contributors and mentors around open-source repositories. Official 2027 season details have not yet been published.',
    officialUrl: 'https://gssoc.girlscript.org/',
    programDocsUrl: null,
    applicationUrl: null,
    eligibilityUrl: null,
    timelineUrl: null,
    organizationsDirectoryUrl: null,
    unannouncedNotice: '2027 dates and application details have not yet been officially announced.',
    applicationUnavailableNote:
      '2027 dates and application details have not yet been officially announced. Do not use 2026 application forms for 2027.',
    eligibilityUnavailableNote:
      '2027 eligibility criteria have not yet been officially published on gssoc.girlscript.org.',
    timelineUnavailableNote: '2027 dates and application details have not yet been officially announced.',
    eligibility: Object.freeze([]),
    hasCentralOrgDirectory: false,
    hubTopicFallback: null,
    edition: Object.freeze({
      label: 'GSSoC 2027',
      year: 2027,
      announced: false,
      startDate: null,
      endDate: null,
      applicationWindows: Object.freeze([]),
      totalParticipatingOrgs: null,
      nextEditionStatus: '2027 dates and application details have not yet been officially announced.',
    }),
    milestones: Object.freeze([]),
    lastVerified: '2026-12-13',
    lastUpdated: '2026-12-13',
    sourceUrls: Object.freeze(['https://gssoc.girlscript.org/']),
  }),

  Object.freeze({
    id: 'gsoc-2026',
    programKey: 'gsoc',
    year: 2026,
    name: 'Google Summer of Code 2026',
    shortName: 'GSoC 2026',
    organizer: 'Google Open Source',
    hubSearchQuery: 'gsoc',
    distinctProgramWarning:
      'GSoC is run by Google Open Source for contributors 18+. GirlScript Summer of Code (GSSoC) is an entirely separate community program run by GirlScript Foundation with its own timeline, eligibility, and mentoring roster — do not confuse GSoC with GSSoC.',
    summary:
      'Completed 2026 cohort of Google Summer of Code (185 accepted mentoring organizations). Browse verified 2026 org examples or switch to Google Summer of Code 2027 for upcoming 2027 deadlines.',
    officialUrl: 'https://summerofcode.withgoogle.com/',
    programDocsUrl: 'https://developers.google.com/open-source/gsoc/',
    applicationUrl: null,
    eligibilityUrl: 'https://developers.google.com/open-source/gsoc/faq',
    timelineUrl: 'https://developers.google.com/open-source/gsoc/timeline',
    organizationsDirectoryUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations',
    eligibility: Object.freeze([
      'Must be at least 18 years old at time of registration.',
      'Must be a student or an open-source beginner.',
      'Must be eligible to work in your country of residence during the program.',
      'Must reside in a country not subject to U.S. embargo/export restrictions.',
      'Must register on summerofcode.withgoogle.com and accept the Contributor Agreement.',
    ]),
    hasCentralOrgDirectory: true,
    hubTopicFallback: null,
    edition: Object.freeze({
      label: 'GSoC 2026',
      year: 2026,
      announced: true,
      startDate: '2026-01-19T18:00:00Z',
      endDate: '2026-08-31T23:59:59Z',
      applicationWindows: Object.freeze([
        Object.freeze({
          id: 'org-applications',
          label: 'Organization applications',
          startDate: '2026-01-19T18:00:00Z',
          endDate: '2026-02-03T18:00:00Z',
        }),
        Object.freeze({
          id: 'contributor-applications',
          label: 'Contributor applications',
          startDate: '2026-03-16T18:00:00Z',
          endDate: '2026-03-31T18:00:00Z',
        }),
      ]),
      totalParticipatingOrgs: 185,
      nextEditionStatus:
        'GSoC 2026 has completed. Google Summer of Code 2027 has been announced (Jan 18 – Feb 2, 2027 org apps; Mar 15 – Mar 30, 2027 contributor apps).',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: 'Org applications open', window: 'Jan 19 – Feb 3, 2026' }),
      Object.freeze({ phase: 'Accepted mentoring organizations announced (185 orgs)', window: 'Feb 19, 2026' }),
      Object.freeze({ phase: 'Contributor application period', window: 'Mar 16 – Mar 31, 2026' }),
      Object.freeze({ phase: 'Accepted contributor projects announced', window: 'Apr 30, 2026' }),
      Object.freeze({ phase: 'Community bonding period', window: 'May 1 – May 24, 2026' }),
      Object.freeze({ phase: 'Coding period & final mentor evaluations', window: 'May 25 – Aug 31, 2026' }),
    ]),
    lastVerified: '2026-12-13',
    lastUpdated: '2026-12-13',
    sourceUrls: Object.freeze([
      'https://summerofcode.withgoogle.com/',
      'https://developers.google.com/open-source/gsoc/timeline',
      'https://developers.google.com/open-source/gsoc/faq',
      'https://summerofcode.withgoogle.com/programs/2026/organizations',
    ]),
  }),

  Object.freeze({
    id: 'hacktoberfest',
    programKey: 'hacktoberfest',
    year: 2026,
    name: 'Hacktoberfest 2026',
    shortName: 'Hacktoberfest 2026',
    organizer: 'DigitalOcean & community partners',
    hubSearchQuery: 'hacktoberfest',
    distinctProgramWarning:
      'Hacktoberfest 2026 centered on Open-Source AI challenges, local community Fests, and DEV/MLH online challenges rather than automated PR counting. GitHub repositories with the "hacktoberfest" topic are maintainer-tagged and are NOT centrally vetted for official event rewards.',
    summary:
      'Annual October global open-source celebration connecting contributors with community events and starter-friendly repositories.',
    officialUrl: 'https://hacktoberfest.com',
    programDocsUrl: null,
    applicationUrl: 'https://hacktoberfest.com/participation',
    eligibilityUrl: 'https://hacktoberfest.com/participation',
    timelineUrl: 'https://hacktoberfest.com',
    organizationsDirectoryUrl: null,
    eligibility: Object.freeze([
      'Open globally to participants 13 years of age or older (subject to U.S. export rules).',
      'Free to register via official event channels during October.',
      'In 2026, official rewards shifted to local community Fests and DEV/MLH challenges; classic PR counting ended.',
      'Community repositories opt in individually using GitHub topics ("hacktoberfest") and issue labels ("good first issue").',
    ]),
    hasCentralOrgDirectory: false,
    hubTopicFallback: 'hacktoberfest',
    edition: Object.freeze({
      label: 'Hacktoberfest 2026',
      year: 2026,
      announced: true,
      startDate: '2026-10-01T00:00:00Z',
      endDate: '2026-10-31T23:59:59Z',
      applicationWindows: Object.freeze([]),
      totalParticipatingOrgs: null,
      nextEditionStatus: 'Hacktoberfest 2026 ended Oct 31, 2026. Check hacktoberfest.com for 2027 announcements.',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: 'Hacktoberfest 2026 main event window', window: 'Oct 1 – Oct 31, 2026' }),
      Object.freeze({ phase: 'Weekly Open-Source AI challenges (Weeks 1–4)', window: 'Oct 5 – Oct 31, 2026' }),
    ]),
    lastVerified: '2026-12-08',
    lastUpdated: '2026-12-08',
    sourceUrls: Object.freeze([
      'https://hacktoberfest.com',
      'https://hacktoberfest.com/participation',
    ]),
  }),

  Object.freeze({
    id: 'outreachy',
    programKey: 'outreachy',
    year: 2026,
    name: 'Outreachy (Dec 2026 Cohort)',
    shortName: 'Outreachy Dec 2026',
    organizer: 'Software Freedom Conservancy / Outreachy',
    hubSearchQuery: 'outreachy',
    distinctProgramWarning:
      'Applicants who have ever been a Google Summer of Code (GSoC) intern are strictly ineligible for Outreachy, even if they did not finish GSoC. Applications for the Dec 2026–Mar 2027 cohort closed Nov 9, 2026.',
    summary:
      'Paid ($7,000 USD stipend), 3-month remote open-source internships running twice yearly for people underrepresented or facing systemic bias in tech.',
    officialUrl: 'https://www.outreachy.org',
    programDocsUrl: null,
    applicationUrl: 'https://www.outreachy.org/apply/',
    eligibilityUrl: 'https://www.outreachy.org/apply/eligibility/',
    timelineUrl: 'https://www.outreachy.org',
    organizationsDirectoryUrl: 'https://www.outreachy.org/communities/cfp/',
    eligibility: Object.freeze([
      'Must be 18 years or older by the internship start date.',
      'Must be available for 30 hours per week during the 3-month remote internship.',
      'Open globally to people subject to systemic bias or underrepresentation in tech in their country.',
      'Must NOT have been a past Outreachy intern, OPW intern, or Google Summer of Code (GSoC) intern.',
      'Must NOT hold another paid or unpaid internship at the same time.',
    ]),
    hasCentralOrgDirectory: true,
    hubTopicFallback: null,
    edition: Object.freeze({
      label: 'Outreachy December 2026 Cohort',
      year: 2026,
      announced: true,
      startDate: '2026-08-24T00:00:00Z',
      endDate: '2027-03-08T23:59:59Z',
      applicationOpenDate: '2026-08-24T00:00:00Z',
      applicationCloseDate: '2026-11-09T23:59:59Z',
      internshipStartDate: '2026-12-07T00:00:00Z',
      applicationWindows: Object.freeze([
        Object.freeze({
          id: 'cohort-applications',
          label: 'Initial & final applications',
          startDate: '2026-08-24T00:00:00Z',
          endDate: '2026-11-09T23:59:59Z',
        }),
      ]),
      totalParticipatingOrgs: null,
      nextEditionStatus:
        'Dec 2026–Mar 2027 internships are currently in progress (applications closed Nov 9, 2026). May 2027 cohort dates are not yet announced.',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: 'May 2026 cohort (Completed)', window: 'Feb 6 – Aug 17, 2026' }),
      Object.freeze({ phase: 'Dec 2026 cohort initial applications', window: 'Aug 24 – Aug 31, 2026' }),
      Object.freeze({ phase: 'Dec 2026 cohort contribution period & final apps', window: 'Oct 12 – Nov 9, 2026' }),
      Object.freeze({ phase: 'Accepted Dec 2026 interns announced', window: 'Nov 30, 2026' }),
      Object.freeze({ phase: 'Dec 2026 cohort remote internships', window: 'Dec 7, 2026 – Mar 8, 2027' }),
    ]),
    lastVerified: '2026-12-08',
    lastUpdated: '2026-12-08',
    sourceUrls: Object.freeze([
      'https://www.outreachy.org',
      'https://www.outreachy.org/apply/eligibility/',
      'https://www.outreachy.org/communities/cfp/',
    ]),
  }),
]);

export const PROGRAM_ALIASES = Object.freeze({
  gsoc: 'gsoc-2027',
  gsoc2027: 'gsoc-2027',
  gsoc2026: 'gsoc-2026',
  gssoc: 'gssoc-2027',
  gssoc2027: 'gssoc-2027',
});

export function resolveProgramId(programId) {
  const clean = typeof programId === 'string' ? programId.trim().toLowerCase() : '';
  if (!clean) return PROGRAM_PRESETS[0].id;
  const direct = PROGRAM_PRESETS.find((p) => p.id === clean);
  if (direct) return direct.id;
  return PROGRAM_ALIASES[clean] || PROGRAM_PRESETS[0].id;
}

export function getProgramPreset(programId) {
  const resolvedId = resolveProgramId(programId);
  return PROGRAM_PRESETS.find((p) => p.id === resolvedId) || PROGRAM_PRESETS[0];
}

export function getAvailableProgramYears(presets = PROGRAM_PRESETS) {
  const years = new Set();
  for (const p of Array.isArray(presets) ? presets : []) {
    const y = Number(p?.year ?? p?.edition?.year);
    if (Number.isInteger(y) && y > 2000) years.add(y);
  }
  return Array.from(years).sort((a, b) => b - a);
}
