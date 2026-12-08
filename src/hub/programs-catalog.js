/**
 * Static Open Source Program Catalog (Version-Controlled Presets).
 * Stores relatively stable program descriptions, eligibility criteria, official links,
 * and verified edition timelines separately from changing organization/repository rosters.
 */

export const PROGRAMS_CATALOG_VERSION = '2026.12.1';
export const PROGRAMS_CATALOG_LAST_UPDATED = '2026-12-08';

export const PROGRAM_PRESETS = Object.freeze([
  Object.freeze({
    id: 'gsoc',
    name: 'Google Summer of Code (GSoC)',
    shortName: 'GSoC',
    organizer: 'Google Open Source',
    distinctProgramWarning:
      'GSoC is run by Google Open Source for contributors 18+. GirlScript Summer of Code (GSSoC) is an entirely separate community program with its own timeline, eligibility, and mentoring roster — do not confuse GSoC with GSSoC.',
    summary:
      'Global mentoring program pairing open-source beginners and students (18+) with accepted mentoring organizations for paid summer coding projects.',
    officialUrl: 'https://summerofcode.withgoogle.com',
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
      startDate: '2026-01-19T18:00:00Z',
      endDate: '2026-08-31T23:59:59Z',
      totalParticipatingOrgs: 185,
      nextEditionStatus: 'GSoC 2027 schedule and accepted mentoring organizations have not been published yet.',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: 'Org applications open', window: 'Jan 19 – Feb 3, 2026' }),
      Object.freeze({ phase: 'Accepted mentoring organizations announced (185 orgs)', window: 'Feb 19, 2026' }),
      Object.freeze({ phase: 'Contributor application period', window: 'Mar 16 – Mar 31, 2026' }),
      Object.freeze({ phase: 'Accepted contributor projects announced', window: 'Apr 30, 2026' }),
      Object.freeze({ phase: 'Community bonding period', window: 'May 1 – May 24, 2026' }),
      Object.freeze({ phase: 'Coding period & final mentor evaluations', window: 'May 25 – Aug 31, 2026' }),
    ]),
    lastUpdated: '2026-12-08',
    sourceUrls: Object.freeze([
      'https://summerofcode.withgoogle.com',
      'https://developers.google.com/open-source/gsoc/timeline',
      'https://developers.google.com/open-source/gsoc/faq',
      'https://summerofcode.withgoogle.com/programs/2026/organizations',
    ]),
  }),
  Object.freeze({
    id: 'hacktoberfest',
    name: 'Hacktoberfest',
    shortName: 'Hacktoberfest',
    organizer: 'DigitalOcean & community partners',
    distinctProgramWarning:
      'Hacktoberfest 2026 centered on Open-Source AI challenges, local community Fests, and DEV/MLH online challenges rather than automated PR counting. GitHub repositories with the "hacktoberfest" topic are maintainer-tagged and are NOT centrally vetted for official event rewards.',
    summary:
      'Annual October global open-source celebration connecting contributors with community events and starter-friendly repositories.',
    officialUrl: 'https://hacktoberfest.com',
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
      startDate: '2026-10-01T00:00:00Z',
      endDate: '2026-10-31T23:59:59Z',
      totalParticipatingOrgs: null,
      nextEditionStatus: 'Hacktoberfest 2026 ended Oct 31, 2026. Check hacktoberfest.com for 2027 announcements.',
    }),
    milestones: Object.freeze([
      Object.freeze({ phase: 'Hacktoberfest 2026 main event window', window: 'Oct 1 – Oct 31, 2026' }),
      Object.freeze({ phase: 'Weekly Open-Source AI challenges (Weeks 1–4)', window: 'Oct 5 – Oct 31, 2026' }),
    ]),
    lastUpdated: '2026-12-08',
    sourceUrls: Object.freeze([
      'https://hacktoberfest.com',
      'https://hacktoberfest.com/participation',
    ]),
  }),
  Object.freeze({
    id: 'outreachy',
    name: 'Outreachy',
    shortName: 'Outreachy',
    organizer: 'Software Freedom Conservancy / Outreachy',
    distinctProgramWarning:
      'Applicants who have ever been a Google Summer of Code (GSoC) intern are strictly ineligible for Outreachy, even if they did not finish GSoC. Applications for the Dec 2026–Mar 2027 cohort closed Nov 9, 2026.',
    summary:
      'Paid ($7,000 USD stipend), 3-month remote open-source internships running twice yearly for people underrepresented or facing systemic bias in tech.',
    officialUrl: 'https://www.outreachy.org',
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
      startDate: '2026-08-24T00:00:00Z',
      endDate: '2027-03-08T23:59:59Z',
      applicationOpenDate: '2026-08-24T00:00:00Z',
      applicationCloseDate: '2026-11-09T23:59:59Z',
      internshipStartDate: '2026-12-07T00:00:00Z',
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
    lastUpdated: '2026-12-08',
    sourceUrls: Object.freeze([
      'https://www.outreachy.org',
      'https://www.outreachy.org/apply/eligibility/',
      'https://www.outreachy.org/communities/cfp/',
    ]),
  }),
]);

export function getProgramPreset(programId) {
  return PROGRAM_PRESETS.find((p) => p.id === programId) || PROGRAM_PRESETS[0];
}
