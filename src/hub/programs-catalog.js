/**
 * Static Open Source Program Catalog (Version-Controlled Presets).
 * Stores relatively stable program descriptions, eligibility criteria, official links,
 * verified source references, and edition timelines separately from changing
 * organization/repository rosters and live GitHub Search data.
 */

export const PROGRAMS_CATALOG_VERSION = '2026.12.4';
export const PROGRAMS_CATALOG_LAST_UPDATED = '2026-12-14';

export const PROGRAM_PRESETS = Object.freeze([
  Object.freeze({
    id: 'gsoc-2027',
    programKey: 'gsoc',
    programDisplayName: 'Google Summer of Code',
    year: 2027,
    isHistorical: false,
    name: 'Google Summer of Code 2027',
    shortName: 'GSoC 2027',
    organizer: 'Google Open Source',
    hubSearchQuery: 'gsoc',
    distinctProgramWarning:
      'GSoC is run by Google Open Source for contributors 18+. GirlScript Summer of Code (GSSoC) is an entirely separate program run by GirlScript Foundation with different organizers, timelines, eligibility, and application processes — do not confuse GSoC with GSSoC.',
    summary:
      'Global online mentoring program pairing open-source beginners and students (18+) with accepted mentoring organizations for stipend-supported open-source coding projects (standard 12-week or flexible 8–22 week schedule).',
    shortDescription:
      'Google-run 12-week stipend mentoring program for students and open-source beginners (18+).',
    applicationProcess: Object.freeze([
      'Wait for accepted mentoring organizations to be published on Feb 18, 2027.',
      'Review official organization ideas lists and discuss project scope with mentors (Feb 18 – Mar 14, 2027).',
      'Submit your individual contributor proposal on summerofcode.withgoogle.com between Mar 15 and Mar 30, 2027 (18:00 UTC).',
    ]),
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
    lastVerified: '2026-12-14',
    lastUpdated: '2026-12-14',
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
    programDisplayName: 'GirlScript Summer of Code',
    year: 2027,
    isHistorical: false,
    name: 'GirlScript Summer of Code 2027',
    shortName: 'GSSoC 2027',
    organizer: 'GirlScript Foundation',
    hubSearchQuery: 'gssoc',
    distinctProgramWarning:
      'GSSoC is organized by GirlScript Foundation and is completely separate from Google Summer of Code (GSoC, run by Google Open Source). GSSoC has its own organizer, timeline, eligibility rules, and application process — do not confuse GSSoC with GSoC.',
    summary:
      'Community open-source contributor and mentorship program organized by GirlScript Foundation, connecting contributors and mentors around open-source repositories. Official 2027 season details have not yet been published.',
    shortDescription:
      'Community open-source mentorship program by GirlScript Foundation. 2027 dates unannounced.',
    applicationProcess: Object.freeze([
      'Official 2027 application instructions have not yet been announced on gssoc.girlscript.org.',
      'Do not submit 2026 forms for the 2027 edition; monitor official announcements.',
    ]),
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
    lastVerified: '2026-12-14',
    lastUpdated: '2026-12-14',
    sourceUrls: Object.freeze(['https://gssoc.girlscript.org/']),
  }),

  Object.freeze({
    id: 'gsoc-2026',
    programKey: 'gsoc',
    programDisplayName: 'Google Summer of Code',
    year: 2026,
    isHistorical: true,
    name: 'Google Summer of Code 2026',
    shortName: 'GSoC 2026',
    organizer: 'Google Open Source',
    hubSearchQuery: 'gsoc',
    distinctProgramWarning:
      'GSoC is run by Google Open Source for contributors 18+. Historical 2026 cohort archive only: 2026 participating organizations and repositories do not carry over automatically to 2027. GirlScript Summer of Code (GSSoC) is an entirely separate program run by GirlScript Foundation — do not confuse GSoC with GSSoC.',
    summary:
      'Completed 2026 cohort of Google Summer of Code (184 accepted mentoring organizations in the official archive). Browse verified 2026 orgs and repositories or switch to Google Summer of Code 2027 for upcoming deadlines.',
    shortDescription:
      'Archived 2026 cohort with 184 official mentoring organizations and 310 verified repositories.',
    applicationProcess: Object.freeze([
      'Applications for GSoC 2026 closed March 31, 2026.',
      'Browse historical 2026 repositories here or check GSoC 2027 for the upcoming season.',
    ]),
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
      totalParticipatingOrgs: 184,
      nextEditionStatus:
        'GSoC 2026 has completed. Google Summer of Code 2027 has been announced (Jan 18 – Feb 2, 2027 org apps; Mar 15 – Mar 30, 2027 contributor apps).',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: 'Org applications open', window: 'Jan 19 – Feb 3, 2026' }),
      Object.freeze({ phase: 'Accepted mentoring organizations announced (184 orgs)', window: 'Feb 19, 2026' }),
      Object.freeze({ phase: 'Contributor application period', window: 'Mar 16 – Mar 31, 2026' }),
      Object.freeze({ phase: 'Accepted contributor projects announced', window: 'Apr 30, 2026' }),
      Object.freeze({ phase: 'Community bonding period', window: 'May 1 – May 24, 2026' }),
      Object.freeze({ phase: 'Coding period & final mentor evaluations', window: 'May 25 – Aug 31, 2026' }),
    ]),
    lastVerified: '2026-12-14',
    lastUpdated: '2026-12-14',
    sourceUrls: Object.freeze([
      'https://summerofcode.withgoogle.com/',
      'https://developers.google.com/open-source/gsoc/timeline',
      'https://developers.google.com/open-source/gsoc/faq',
      'https://summerofcode.withgoogle.com/programs/2026/organizations',
      'https://summerofcode.withgoogle.com/archive/2026',
    ]),
  }),

  Object.freeze({
    id: 'gssoc-2026',
    programKey: 'gssoc',
    programDisplayName: 'GirlScript Summer of Code',
    year: 2026,
    isHistorical: true,
    name: 'GirlScript Summer of Code 2026',
    shortName: 'GSSoC 2026',
    organizer: 'GirlScript Foundation',
    hubSearchQuery: 'gssoc',
    distinctProgramWarning:
      'GSSoC is organized by GirlScript Foundation and is completely separate from Google Summer of Code (GSoC). Historical 2026 cohort (May–August 2026) only: 2026 participating repositories are NOT automatically confirmed for GSSoC 2027.',
    summary:
      'Completed 2026 edition (8th edition, May–August 2026) of GirlScript Summer of Code with 423 officially listed open-source project repositories on gssoc.girlscript.org/projects.',
    shortDescription:
      'Archived May–August 2026 edition with 423 officially listed open-source project repositories.',
    applicationProcess: Object.freeze([
      'GSSoC 2026 has concluded.',
      'Browse historical 2026 repositories here or check GSSoC 2027 for future announcements.',
    ]),
    officialUrl: 'https://gssoc.girlscript.org/',
    programDocsUrl: 'https://gssoc.girlscript.org/guidelines/contributor',
    applicationUrl: null,
    applicationUnavailableNote:
      'GSSoC 2026 has completed. Check GirlScript Summer of Code 2027 for future season announcements.',
    eligibilityUrl: 'https://gssoc.girlscript.org/guidelines/contributor',
    timelineUrl: 'https://gssoc.girlscript.org/updates',
    organizationsDirectoryUrl: 'https://gssoc.girlscript.org/projects',
    eligibility: Object.freeze([
      'Open internationally to students, professionals, and hobbyists at no registration cost.',
      'Structured 3-month contribution format across Open Source Track and Agents for India Track.',
      'Does not offer GSoC-style monthly stipends; offers cash prizes, certificates, badges, and LORs for eligible top contributors.',
    ]),
    hasCentralOrgDirectory: true,
    hubTopicFallback: null,
    edition: Object.freeze({
      label: 'GSSoC 2026',
      year: 2026,
      announced: true,
      startDate: '2026-05-01T00:00:00Z',
      endDate: '2026-08-31T23:59:59Z',
      applicationWindows: Object.freeze([]),
      totalParticipatingOrgs: 423,
      nextEditionStatus:
        'GSSoC 2026 has completed (May – August 2026). 2027 dates and participating projects have not yet been announced.',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: 'GSSoC 2026 8th Edition Duration', window: 'May – August 2026 (3 months)' }),
      Object.freeze({ phase: 'Official accepted project directory', window: '423 repositories listed on gssoc.girlscript.org/projects' }),
    ]),
    lastVerified: '2026-12-14',
    lastUpdated: '2026-12-14',
    sourceUrls: Object.freeze([
      'https://gssoc.girlscript.org/',
      'https://gssoc.girlscript.org/projects',
      'https://gssoc.girlscript.org/guidelines/contributor',
    ]),
  }),

  Object.freeze({
    id: 'hacktoberfest',
    programKey: 'hacktoberfest',
    programDisplayName: 'Hacktoberfest',
    year: 2026,
    isHistorical: true,
    name: 'Hacktoberfest 2026',
    shortName: 'Hacktoberfest 2026',
    organizer: 'DigitalOcean & community partners',
    hubSearchQuery: 'hacktoberfest',
    distinctProgramWarning:
      'Hacktoberfest 2026 centered on Open-Source AI challenges, local community Fests, and DEV/MLH online challenges rather than automated PR counting. GitHub repositories with the "hacktoberfest" topic are maintainer-tagged and are NOT centrally vetted for official event rewards.',
    summary:
      'Annual October global open-source celebration connecting contributors with community events and starter-friendly repositories.',
    shortDescription:
      'Annual October open-source celebration focused on community Fests and starter challenges.',
    applicationProcess: Object.freeze([
      'Hacktoberfest 2026 ended October 31, 2026.',
      'Check hacktoberfest.com for any 2027 registration and challenge announcements.',
    ]),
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
    programDisplayName: 'Outreachy',
    year: 2026,
    isHistorical: false,
    name: 'Outreachy (Dec 2026 Cohort)',
    shortName: 'Outreachy Dec 2026',
    organizer: 'Software Freedom Conservancy / Outreachy',
    hubSearchQuery: 'outreachy',
    distinctProgramWarning:
      'Applicants who have ever been a Google Summer of Code (GSoC) intern are strictly ineligible for Outreachy, even if they did not finish GSoC. Applications for the Dec 2026–Mar 2027 cohort closed Nov 9, 2026.',
    summary:
      'Paid ($7,000 USD stipend), 3-month remote open-source internships running twice yearly for people underrepresented or facing systemic bias in tech.',
    shortDescription:
      'Paid ($7,000 USD) remote open-source internships running May–Aug and Dec–Mar; Dec 2026 apps closed.',
    applicationProcess: Object.freeze([
      'Applications for the Dec 2026–Mar 2027 cohort closed November 9, 2026 (internships active Dec 7, 2026 – Mar 8, 2027).',
      'For future cohorts, complete the initial eligibility application on outreachy.org/apply/, then contribute to a participating community project during the contribution period before submitting a final application.',
    ]),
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

  Object.freeze({
    id: 'mlh-fellowship-2027',
    programKey: 'mlh-fellowship',
    programDisplayName: 'MLH Fellowship',
    year: 2027,
    isHistorical: false,
    name: 'MLH Fellowship (Spring 2027)',
    shortName: 'MLH Spring 2027',
    organizer: 'Major League Hacking (MLH)',
    hubSearchQuery: 'mlh fellowship',
    distinctProgramWarning:
      'MLH Fellowship assigns accepted fellows privately into partner pods (Open Source, Software Engineering, Production Engineering/SRE, and Web3 tracks). Repology does not list unverified partner repositories as official participants.',
    summary:
      'Fully remote, 12-week internship alternative (~20 hrs/week) pairing small pods of fellows with mentors on partner engineering and open-source projects, with educational stipends in select programs.',
    shortDescription:
      '12-week remote fellowship (Spring 2027: Jan 25 – Apr 16). Applications close Jan 4, 2027.',
    applicationProcess: Object.freeze([
      'Confirm eligibility and prepare a resume, GitHub/LinkedIn/portfolio link, and multi-file code sample.',
      'Submit your application on fellowship.mlh.io/apply before January 4, 2027 (takes ~30–45 minutes; progress can be saved).',
      'Note: MLH requires prior participation in at least one MLH Hackathon or Global Hack Week event on its eligibility check.',
    ]),
    officialUrl: 'https://fellowship.mlh.io/',
    programDocsUrl: 'https://fellowship.mlh.io/programs/open-source',
    applicationUrl: 'https://fellowship.mlh.io/apply',
    eligibilityUrl: 'https://fellowship.mlh.io/apply',
    timelineUrl: 'https://fellowship.mlh.io/programs/open-source',
    organizationsDirectoryUrl: null,
    eligibility: Object.freeze([
      'Must be over 18 years of age.',
      'Must not reside in a country embargoed by the United States.',
      'Able to commit at least 20 hours per week (Mon/Wed/Fri collaborative schedule).',
      'Proficient in written and spoken English and proficient in at least one programming language.',
      'Regular access to a quiet workspace, video-call-quality internet, webcam, and microphone.',
      'Prior participation in at least one MLH Hackathon or Global Hack Week event (per official apply form).',
    ]),
    hasCentralOrgDirectory: false,
    hubTopicFallback: null,
    edition: Object.freeze({
      label: 'Spring 2027 Batch',
      year: 2027,
      announced: true,
      startDate: '2026-10-01T00:00:00Z',
      endDate: '2027-04-16T23:59:59Z',
      applicationWindows: Object.freeze([
        Object.freeze({
          id: 'spring-2027-applications',
          label: 'Spring 2027 Fellowship applications',
          startDate: '2026-10-01T00:00:00Z',
          endDate: '2027-01-04T23:59:59Z',
        }),
      ]),
      totalParticipatingOrgs: null,
      nextEditionStatus:
        'Spring 2027 runs Jan 25 – Apr 16, 2027 (Open Source, Software Engineering, and Web3 tracks listed on fellowship.mlh.io). Application deadline: Jan 4, 2027.',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: 'Spring 2027 application deadline (all regions)', window: 'Jan 4, 2027' }),
      Object.freeze({ phase: 'Spring 2027 batch duration (20 hrs/wk)', window: 'Jan 25 – Apr 16, 2027' }),
    ]),
    lastVerified: '2026-12-14',
    lastUpdated: '2026-12-14',
    sourceUrls: Object.freeze([
      'https://fellowship.mlh.io/',
      'https://fellowship.mlh.io/apply',
      'https://fellowship.mlh.io/programs/open-source',
      'https://fellowship.mlh.io/programs/software-engineering',
      'https://fellowship.mlh.io/programs/production-engineering-sre',
      'https://fellowship.mlh.io/programs/web3-engineering',
    ]),
  }),

  Object.freeze({
    id: 'season-of-kde-2027',
    programKey: 'season-of-kde',
    programDisplayName: 'Season of KDE',
    year: 2027,
    isHistorical: false,
    name: 'Season of KDE 2027',
    shortName: 'SoK 2027',
    organizer: 'KDE Community',
    hubSearchQuery: 'kde',
    distinctProgramWarning:
      'Season of KDE is hosted on KDE infrastructure (invent.kde.org GitLab) rather than GitHub. Repology does not mislabel third-party GitHub dependency links referenced in wiki ideas as participating KDE GitHub repositories.',
    summary:
      'Annual KDE community mentorship program (running since 2013) supporting both code and non-code projects (docs, translation, sysadmin, web, testing) with completion certificates and swag.',
    shortDescription:
      'Annual KDE code and non-code mentorship program. Applications open Dec 15, 2026 – Jan 14, 2027.',
    applicationProcess: Object.freeze([
      'Join the kde-soc mailing list or #kde-soc Matrix channel to discuss ideas early with KDE mentors.',
      'Browse 2027 ideas at community.kde.org/MentorshipPrograms/2027 (or propose a KDE Goal-aligned idea).',
      'Submit your contributor proposal between Dec 15, 2026 and Jan 14, 2027 via KDE invent.kde.org workflow.',
    ]),
    officialUrl: 'https://mentorship.kde.org/sok/',
    programDocsUrl: 'https://community.kde.org/SoK/About',
    applicationUrl: 'https://community.kde.org/MentorshipPrograms/2027',
    eligibilityUrl: 'https://mentorship.kde.org/sok/',
    timelineUrl: 'https://mentorship.kde.org/sok/',
    organizationsDirectoryUrl: 'https://community.kde.org/MentorshipPrograms/2027',
    eligibility: Object.freeze([
      'Open to everyone — not limited to enrolled university students (per community.kde.org/SoK/About).',
      'Accepts both coding and non-coding contributions (documentation, translation, sysadmin, web, reporting).',
      'Selection favors applicants who contact mentors and begin engaging before the deadline.',
      'Rules are internal to KDE and may vary each season (unpaid; offers certificate of completion and swag).',
    ]),
    hasCentralOrgDirectory: false,
    hubTopicFallback: null,
    edition: Object.freeze({
      label: 'Season of KDE 2027',
      year: 2027,
      announced: true,
      startDate: '2026-12-15T00:00:00Z',
      endDate: '2027-03-27T23:59:59Z',
      applicationWindows: Object.freeze([
        Object.freeze({
          id: 'contributor-applications',
          label: 'Contributor applications',
          startDate: '2026-12-15T00:00:00Z',
          endDate: '2027-01-14T23:59:59Z',
        }),
      ]),
      totalParticipatingOrgs: null,
      nextEditionStatus:
        'Season of KDE 2027 begins Dec 15, 2026 (applications close Jan 14, 2027; work period Jan 23 – Mar 20, 2027).',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: 'Start of Season of KDE 2027', window: 'Dec 15, 2026' }),
      Object.freeze({ phase: 'Contributor application deadline', window: 'Jan 14, 2027' }),
      Object.freeze({ phase: 'Accepted projects announced', window: 'Jan 21, 2027' }),
      Object.freeze({ phase: 'Work period', window: 'Jan 23 – Mar 20, 2027' }),
      Object.freeze({ phase: 'Results announced', window: 'Mar 27, 2027' }),
      Object.freeze({ phase: 'Certificates issued', window: 'May 20, 2027' }),
    ]),
    lastVerified: '2026-12-14',
    lastUpdated: '2026-12-14',
    sourceUrls: Object.freeze([
      'https://mentorship.kde.org/sok/',
      'https://community.kde.org/SoK/About',
      'https://community.kde.org/MentorshipPrograms/2027',
    ]),
  }),

  Object.freeze({
    id: 'cncf-lfx-2027',
    programKey: 'cncf-lfx',
    programDisplayName: 'CNCF LFX Mentorship',
    year: 2027,
    isHistorical: false,
    name: 'CNCF LFX Mentorship (2027 Term 1)',
    shortName: 'CNCF LFX 2027 T1',
    organizer: 'Cloud Native Computing Foundation (CNCF)',
    hubSearchQuery: 'cncf lfx mentorship',
    distinctProgramWarning:
      'CNCF 2027 Term 1 (Mar–May) proposals have not opened yet (open Jan 6 – Jan 27, 2027). 2026 CNCF mentorship repositories are never reused as 2027 participants.',
    summary:
      'Full-time, 3-month paid CNCF mentorship term on Linux Foundation LFX pairing contributors with maintainers across cloud-native projects.',
    shortDescription:
      'CNCF 2027 Term 1 (Mar–May). Mentee applications open Feb 3 – Feb 16, 2027.',
    applicationProcess: Object.freeze([
      'Watch github.com/cncf/mentoring for approved 2027 Term 1 proposals after Jan 27, 2027.',
      'Attend the mentee candidate info session on Jan 28, 2027 and engage with upstream project issues.',
      'Submit up to 3 applications on mentorship.linuxfoundation.org between Feb 3 and Feb 16, 2027 (23:59 UTC).',
    ]),
    officialUrl: 'https://github.com/cncf/mentoring/blob/main/programs/lfx-mentorship/2027/01-Mar-May/README.md',
    programDocsUrl: 'https://github.com/cncf/mentoring/blob/main/programs/lfx-mentorship/README.md',
    applicationUrl: 'https://mentorship.linuxfoundation.org/programs',
    eligibilityUrl: 'https://mentorship.linuxfoundation.org/docs/mentees',
    timelineUrl: 'https://github.com/cncf/mentoring/blob/main/programs/lfx-mentorship/2027/01-Mar-May/README.md',
    organizationsDirectoryUrl: null,
    eligibility: Object.freeze([
      'Must be 18 years or older by program start.',
      'Eligible to work in your country of residence for the duration of the mentorship.',
      'Available for a full-time 3-month schedule (consistent hours required).',
      'Maximum 3 open LFX applications at a time; maximum 1 completed LFX Mentorship in your career.',
      'Funded terms pay a PPP-adjusted stipend ($1,000–$6,600 USD from a $6,000 base) in two installments.',
    ]),
    hasCentralOrgDirectory: true,
    hubTopicFallback: null,
    edition: Object.freeze({
      label: '2027 Term 1 (Mar–May)',
      year: 2027,
      announced: true,
      startDate: '2027-01-06T00:00:00Z',
      endDate: '2027-05-28T23:59:59Z',
      applicationWindows: Object.freeze([
        Object.freeze({
          id: 'contributor-applications',
          label: 'Mentee applications',
          startDate: '2027-02-03T00:00:00Z',
          endDate: '2027-02-16T23:59:59Z',
        }),
      ]),
      phases: Object.freeze([
        Object.freeze({
          startDate: '2027-01-06T00:00:00Z',
          endDate: '2027-01-27T23:59:59Z',
          shortLabel: 'PROJECT_PROPOSALS',
          description: 'Maintainers submit 2027 Term 1 proposals; mentee applications open Feb 3, 2027.',
        }),
        Object.freeze({
          startDate: '2027-02-17T00:00:00Z',
          endDate: '2027-03-07T23:59:59Z',
          shortLabel: 'SELECTION_REVIEW',
          description: 'Mentors review applications (Feb 17 – Mar 2); selections announced Mar 3 – Mar 5.',
        }),
        Object.freeze({
          startDate: '2027-03-08T00:00:00Z',
          endDate: '2027-05-28T23:59:59Z',
          shortLabel: 'MENTORSHIP_TERM',
          description: 'Full-time mentorship runs Mar 8 – May 28, 2027 (midterm Apr 20, final May 25).',
        }),
      ]),
      totalParticipatingOrgs: null,
      nextEditionStatus:
        'CNCF 2027 Term 1 schedule is announced: proposals Jan 6–27, mentee apps Feb 3–16, term Mar 8 – May 28, 2027.',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: 'Project proposals open', window: 'Jan 6 – Jan 27, 2027 (18:00 UTC)' }),
      Object.freeze({ phase: 'Mentee candidate info sessions', window: 'Jan 28, 2027' }),
      Object.freeze({ phase: 'Mentee applications open', window: 'Feb 3 – Feb 16, 2027 (23:59 UTC)' }),
      Object.freeze({ phase: 'Selection notifications', window: 'Mar 3 – Mar 5, 2027' }),
      Object.freeze({ phase: 'Mentorship term (midterm Apr 20, final May 25)', window: 'Mar 8 – May 28, 2027' }),
    ]),
    lastVerified: '2026-12-14',
    lastUpdated: '2026-12-14',
    sourceUrls: Object.freeze([
      'https://github.com/cncf/mentoring',
      'https://github.com/cncf/mentoring/blob/main/programs/lfx-mentorship/2027/01-Mar-May/README.md',
      'https://mentorship.linuxfoundation.org/programs',
      'https://mentorship.linuxfoundation.org/docs/mentees',
      'https://mentorship.linuxfoundation.org/docs/stipends',
    ]),
  }),

  Object.freeze({
    id: 'foss-hack-2027',
    programKey: 'foss-hack',
    programDisplayName: 'FOSS Hack',
    year: 2027,
    isHistorical: false,
    name: 'FOSS Hack 2027',
    shortName: 'FOSS Hack 2027',
    organizer: 'FOSS United Foundation',
    hubSearchQuery: 'foss hack',
    distinctProgramWarning:
      'FOSS Hack 2027 is open to Indian nationals with a valid bank account and PAN. Partner project calls run until Jan 15, 2027; 2026 partner repositories are archived separately and not reused for 2027.',
    summary:
      'Month-long hybrid open-source hackathon (₹5,00,000 prize pool) to build new FOSS projects or contribute to existing repositories and partner problem statements.',
    shortDescription:
      'Month-long hybrid open-source hackathon (Feb 1–28, 2027; ₹5L prize pool). Regs open Jan 15.',
    applicationProcess: Object.freeze([
      'Open-source maintainers can submit partner project proposals until January 15, 2027.',
      'Participants form teams of 1–4 members (solo permitted) and register between Jan 15 and Feb 15, 2027 on fossunited.org/fosshack.',
      'Build or contribute during Feb 1 – Feb 28, 2027 across Software, Hardware, Design, Open Knowledge, or Other tracks and submit by Feb 28.',
    ]),
    officialUrl: 'https://fossunited.org/fosshack',
    programDocsUrl: 'https://fossunited.org/fosshack/rules',
    applicationUrl: 'https://fossunited.org/fosshack',
    eligibilityUrl: 'https://forum.fossunited.org/t/foss-hack-2027-is-coming-in-february-2027/9757',
    timelineUrl: 'https://fossunited.org/fosshack',
    organizationsDirectoryUrl: null,
    eligibility: Object.freeze([
      'Open to any Indian national with a valid bank account and PAN.',
      'Teams of 1 to 4 members (solo participants create a 1-person team).',
      'Welcomes developers, designers, legal/policy experts, translators, accessibility testers, and community builders.',
      'Only work done between Feb 1 and Feb 28, 2027 counts; valid open-source license required.',
    ]),
    hasCentralOrgDirectory: false,
    hubTopicFallback: null,
    edition: Object.freeze({
      label: 'FOSS Hack 2027',
      year: 2027,
      announced: true,
      startDate: '2027-01-15T00:00:00Z',
      endDate: '2027-02-28T23:59:59Z',
      applicationWindows: Object.freeze([
        Object.freeze({
          id: 'participant-registrations',
          label: 'Participant registrations',
          startDate: '2027-01-15T00:00:00Z',
          endDate: '2027-02-15T23:59:59Z',
        }),
      ]),
      totalParticipatingOrgs: null,
      nextEditionStatus:
        'Registrations open Jan 15, 2027 (last day to register Feb 15); hacking runs Feb 1 – Feb 28, 2027.',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: 'Calls for partner projects, mentors & judges', window: 'Through Jan 15, 2027' }),
      Object.freeze({ phase: 'Participant registrations open', window: 'Jan 15 – Feb 15, 2027' }),
      Object.freeze({ phase: 'Hacking period (hybrid)', window: 'Feb 1 – Feb 28, 2027' }),
      Object.freeze({ phase: 'Final submission deadline', window: 'Feb 28, 2027' }),
    ]),
    lastVerified: '2026-12-14',
    lastUpdated: '2026-12-14',
    sourceUrls: Object.freeze([
      'https://fossunited.org/fosshack',
      'https://forum.fossunited.org/t/foss-hack-2027-is-coming-in-february-2027/9757',
      'https://fossunited.org/fosshack/rules',
    ]),
  }),

  Object.freeze({
    id: 'lfx-mentorship',
    programKey: 'lfx-mentorship',
    programDisplayName: 'LFX Mentorship',
    year: 2027,
    isHistorical: false,
    name: 'LFX Mentorship (Linux Foundation)',
    shortName: 'LFX Mentorship',
    organizer: 'The Linux Foundation',
    hubSearchQuery: 'lfx mentorship',
    distinctProgramWarning:
      'LFX Mentorship runs foundation- and project-specific terms (Linux Kernel, OpenSSF, CNCF, LF Decentralized Trust, RISC-V, etc.) on rolling schedules. Browse live open terms on mentorship.linuxfoundation.org/programs; CNCF-scoped verified repositories are tracked under CNCF LFX Mentorship 2026.',
    summary:
      'Multi-foundation mentorship platform pairing contributors with experienced open-source maintainers for scoped, multi-week terms with PPP-adjusted stipends on funded programs.',
    shortDescription:
      'Linux Foundation rolling mentorship platform across kernel, cloud-native, and security projects.',
    applicationProcess: Object.freeze([
      'Create an LF account and complete your mentee profile at app.lfx.dev/mentorship/mentee.',
      'Browse active and upcoming programs across foundations at mentorship.linuxfoundation.org/programs.',
      'Complete any prerequisite project tasks and submit up to 3 open applications simultaneously.',
    ]),
    officialUrl: 'https://mentorship.linuxfoundation.org/',
    programDocsUrl: 'https://mentorship.linuxfoundation.org/docs/getting-started',
    applicationUrl: 'https://mentorship.linuxfoundation.org/programs',
    eligibilityUrl: 'https://mentorship.linuxfoundation.org/docs/mentees',
    timelineUrl: 'https://mentorship.linuxfoundation.org/docs/programs',
    organizationsDirectoryUrl: null,
    eligibility: Object.freeze([
      'Must be 18 or older by program start.',
      'Must be eligible to work in your country of residence for the mentorship duration.',
      'Able to commit consistent weekly hours for the full term.',
      'Maximum 3 open applications at a time; maximum 1 completed LFX Mentorship per career.',
      'Funded terms calculate stipends via PPP ($1,000–$6,600 USD from $6,000 base), paid in two installments.',
    ]),
    hasCentralOrgDirectory: false,
    hubTopicFallback: null,
    edition: Object.freeze({
      label: 'Rolling Multi-Foundation Terms',
      year: 2027,
      announced: true,
      rolling: true,
      startDate: null,
      endDate: null,
      applicationWindows: Object.freeze([]),
      totalParticipatingOrgs: null,
      nextEditionStatus:
        'Ongoing platform with project-specific term schedules (new LFX portal launched Oct 27, 2026). Check CNCF LFX Mentorship (2027 Term 1) for CNCF’s published Feb 3–16, 2027 application window.',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: 'LFX platform model', window: 'Dated project terms across participating LF foundations' }),
      Object.freeze({ phase: 'CNCF 2027 Term 1 example', window: 'Mentee apps Feb 3 – Feb 16, 2027 (Mar 8 – May 28)' }),
    ]),
    lastVerified: '2026-12-14',
    lastUpdated: '2026-12-14',
    sourceUrls: Object.freeze([
      'https://mentorship.linuxfoundation.org/',
      'https://mentorship.linuxfoundation.org/programs',
      'https://mentorship.linuxfoundation.org/docs/mentees',
      'https://mentorship.linuxfoundation.org/docs/stipends',
      'https://app.lfx.dev/docs/mentorship',
    ]),
  }),

  Object.freeze({
    id: 'season-of-commits-2026',
    programKey: 'season-of-commits',
    programDisplayName: 'FOSS United Season of Commits',
    year: 2026,
    isHistorical: false,
    name: 'FOSS United Season of Commits 2026',
    shortName: 'Season of Commits 2026',
    organizer: 'FOSS United Foundation',
    hubSearchQuery: 'foss united season of commits',
    distinctProgramWarning:
      'Season of Commits 2026 has no formal public application portal; participants are selected perpetually via maintainer referrals or feeder programs such as FOSS Hack Partner Projects.',
    summary:
      'Multi-week stipend-supported contribution program helping FOSS projects onboard and retain active contributors under maintainer guidance.',
    shortDescription:
      'Rolling stipend-supported FOSS contribution program (no public application portal).',
    applicationProcess: Object.freeze([
      'There is no formal open-for-all application form for Season of Commits 2026.',
      'Contribute directly to open-source projects participating in FOSS United programs (e.g., FOSS Hack Partner Projects).',
      'Projects seeking to support an active contributor coordinate directly with FOSS United via the forum thread.',
    ]),
    officialUrl: 'https://forum.fossunited.org/t/7501',
    programDocsUrl: 'https://fossunited.org/grants',
    applicationUrl: null,
    applicationUnavailableNote:
      'No formal public application portal exists for Season of Commits 2026; selection occurs via participating projects and FOSS Hack feeder tracks.',
    eligibilityUrl: 'https://forum.fossunited.org/t/7501',
    timelineUrl: 'https://forum.fossunited.org/t/7501',
    organizationsDirectoryUrl: null,
    eligibility: Object.freeze([
      'Selects active contributors or contributors identified via participating FOSS projects and FOSS Hack.',
      'Multi-week mentored contribution period backed by a small stipend from FOSS United Foundation.',
    ]),
    hasCentralOrgDirectory: false,
    hubTopicFallback: null,
    edition: Object.freeze({
      label: 'Season of Commits 2026',
      year: 2026,
      announced: true,
      rolling: true,
      startDate: null,
      endDate: null,
      applicationWindows: Object.freeze([]),
      totalParticipatingOrgs: null,
      nextEditionStatus:
        'Rolling selection throughout 2026 (no formal public application deadline published).',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: 'Inaugural edition', window: '2025 (PyDataStructs pilot)' }),
      Object.freeze({ phase: 'Season of Commits 2026', window: 'Perpetual rolling selection throughout 2026' }),
    ]),
    lastVerified: '2026-12-14',
    lastUpdated: '2026-12-14',
    sourceUrls: Object.freeze([
      'https://forum.fossunited.org/t/7501',
      'https://fossunited.org/grants',
    ]),
  }),

  Object.freeze({
    id: 'cncf-lfx-2026',
    programKey: 'cncf-lfx',
    programDisplayName: 'CNCF LFX Mentorship',
    year: 2026,
    isHistorical: true,
    name: 'CNCF LFX Mentorship 2026 (Archive)',
    shortName: 'CNCF LFX 2026',
    organizer: 'Cloud Native Computing Foundation (CNCF)',
    hubSearchQuery: 'cncf lfx',
    distinctProgramWarning:
      'Historical 2026 cohorts only (Terms 1, 2, and 3 concluded Nov 27, 2026). 2026 repositories do not confirm 2027 participation.',
    summary:
      'Completed 2026 CNCF LFX Mentorship archive spanning Terms 1 (Mar–May), 2 (Jun–Aug), and 3 (Sep–Nov) with 66 verified participating GitHub repositories.',
    shortDescription:
      'Archived 2026 CNCF LFX Terms 1–3 with 66 verified participating GitHub repositories.',
    applicationProcess: Object.freeze([
      'All three 2026 CNCF LFX terms concluded by November 27, 2026.',
      'Browse the 66 historical repositories here or view CNCF LFX Mentorship (2027 Term 1) for upcoming dates.',
    ]),
    officialUrl: 'https://github.com/cncf/mentoring',
    programDocsUrl: 'https://github.com/cncf/mentoring/blob/main/programs/lfx-mentorship/README.md',
    applicationUrl: null,
    applicationUnavailableNote:
      'CNCF 2026 Terms 1–3 have ended. Check CNCF LFX Mentorship (2027 Term 1) for Feb 3–16, 2027 applications.',
    eligibilityUrl: 'https://mentorship.linuxfoundation.org/docs/mentees',
    timelineUrl: 'https://github.com/cncf/mentoring/blob/main/programs/lfx-mentorship/2026/03-Sep-Nov/README.md',
    organizationsDirectoryUrl: 'https://github.com/cncf/mentoring/tree/main/programs/lfx-mentorship',
    eligibility: Object.freeze([
      '18+ years old by program start and legally eligible to work in your country of residence.',
      'Max 3 open applications at a time; max 1 completed LFX Mentorship lifetime.',
    ]),
    hasCentralOrgDirectory: true,
    hubTopicFallback: null,
    edition: Object.freeze({
      label: '2026 Terms 1–3',
      year: 2026,
      announced: true,
      startDate: '2026-01-26T00:00:00Z',
      endDate: '2026-11-27T23:59:59Z',
      applicationWindows: Object.freeze([]),
      totalParticipatingOrgs: 66,
      nextEditionStatus:
        'All three 2026 terms completed (final term ended Nov 27, 2026). See CNCF LFX Mentorship 2027 Term 1 for upcoming schedule.',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: '2026 Term 1 (Mar–May)', window: 'Mar 2 – May 29, 2026 (apps Jan 26 – Feb 10)' }),
      Object.freeze({ phase: '2026 Term 2 (Jun–Aug)', window: 'Jun 8 – Aug 31, 2026 (apps May 5 – May 19)' }),
      Object.freeze({ phase: '2026 Term 3 (Sep–Nov)', window: 'Sep 7 – Nov 27, 2026 (apps Aug 3 – Aug 18)' }),
    ]),
    lastVerified: '2026-12-14',
    lastUpdated: '2026-12-14',
    sourceUrls: Object.freeze([
      'https://github.com/cncf/mentoring',
      'https://github.com/cncf/mentoring/blob/main/programs/lfx-mentorship/2026/03-Sep-Nov/lfx-export.json',
      'https://github.com/cncf/mentoring/blob/main/programs/lfx-mentorship/2026/02-Jun-Aug/README.md',
      'https://github.com/cncf/mentoring/blob/main/programs/lfx-mentorship/2026/01-Mar-May/README.md',
    ]),
  }),

  Object.freeze({
    id: 'foss-hack-2026',
    programKey: 'foss-hack',
    programDisplayName: 'FOSS Hack',
    year: 2026,
    isHistorical: true,
    name: 'FOSS Hack 2026 (Archive)',
    shortName: 'FOSS Hack 2026',
    organizer: 'FOSS United Foundation',
    hubSearchQuery: 'foss hack',
    distinctProgramWarning:
      'Historical March 2026 edition only. These 12 verified partner repositories do not confirm participation in FOSS Hack 2027.',
    summary:
      'Completed sixth edition of FOSS Hack (March 1–31, 2026; 5,430 participants, 800 projects, 8 localhost cities) with 12 verified GitHub partner repositories.',
    shortDescription:
      'Archived March 2026 edition with 12 verified FOSS Hack partner project GitHub repositories.',
    applicationProcess: Object.freeze([
      'FOSS Hack 2026 ended March 31, 2026 (results announced May 31, 2026).',
      'See FOSS Hack 2027 for upcoming Feb 2027 dates and Jan 15 registration opening.',
    ]),
    officialUrl: 'https://fossunited.org/fosshack/2026',
    programDocsUrl: 'https://fossunited.org/fosshack/rules',
    applicationUrl: null,
    applicationUnavailableNote:
      'FOSS Hack 2026 has ended. Check FOSS Hack 2027 for registration opening Jan 15, 2027.',
    eligibilityUrl: 'https://fossunited.org/fosshack/rules',
    timelineUrl: 'https://fossunited.org/fosshack/2026',
    organizationsDirectoryUrl: 'https://fossunited.org/fosshack/2026/partner-projects',
    eligibility: Object.freeze([
      'Open to Indian nationals with a valid bank account and PAN (teams of 1–4 members).',
      'Allowed new FOSS builds or contributions to curated Partner Projects.',
    ]),
    hasCentralOrgDirectory: true,
    hubTopicFallback: null,
    edition: Object.freeze({
      label: 'FOSS Hack 2026',
      year: 2026,
      announced: true,
      startDate: '2026-03-01T00:00:00Z',
      endDate: '2026-05-31T23:59:59Z',
      applicationWindows: Object.freeze([]),
      totalParticipatingOrgs: 12,
      nextEditionStatus:
        'FOSS Hack 2026 concluded (March 1–31, 2026; results May 31, 2026). See FOSS Hack 2027 for next edition.',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: 'Hacking period', window: 'Mar 1 – Mar 31, 2026' }),
      Object.freeze({ phase: 'Results announced', window: 'May 31, 2026' }),
    ]),
    lastVerified: '2026-12-14',
    lastUpdated: '2026-12-14',
    sourceUrls: Object.freeze([
      'https://fossunited.org/fosshack/2026',
      'https://fossunited.org/fosshack/2026/partner-projects',
      'https://fossunited.org/fosshack/rules',
    ]),
  }),
]);

export const PROGRAM_ALIASES = Object.freeze({
  gsoc: 'gsoc-2027',
  gsoc2027: 'gsoc-2027',
  gsoc2026: 'gsoc-2026',
  gssoc: 'gssoc-2027',
  gssoc2027: 'gssoc-2027',
  gssoc2026: 'gssoc-2026',
  mlh: 'mlh-fellowship-2027',
  'mlh-fellowship': 'mlh-fellowship-2027',
  sok: 'season-of-kde-2027',
  'season-of-kde': 'season-of-kde-2027',
  lfx: 'lfx-mentorship',
  'cncf-lfx': 'cncf-lfx-2027',
  fosshack: 'foss-hack-2027',
  'foss-hack': 'foss-hack-2027',
  'season-of-commits': 'season-of-commits-2026',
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
