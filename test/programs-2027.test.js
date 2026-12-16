import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  PROGRAM_PRESETS,
  getAvailableProgramYears,
  getProgramPreset,
} from '../src/hub/programs-catalog.js';
import {
  PROGRAM_DIRECTORIES,
  computeProgramStatus,
  evaluateDirectoryFreshness,
  filterProgramsByYearAndStatus,
  getDirectoryForProgram,
} from '../src/hub/programs-directories.js';
import { createHubApiClient } from '../src/hub/hub-api.js';
import { mountHubProgramsSection } from '../src/hub/hub-programs-view.js';
import { unmountHub } from '../src/hub/hub-router.js';

describe('Open Source Programs 2027 Season Verification', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    unmountHub();
    document.body.innerHTML = '';
  });

  it('maintains separate identities, organizers, and directories for GSoC 2027 and GSSoC 2027', () => {
    const gsoc2027 = getProgramPreset('gsoc-2027');
    const gssoc2027 = getProgramPreset('gssoc-2027');

    expect(gsoc2027.id).toBe('gsoc-2027');
    expect(gssoc2027.id).toBe('gssoc-2027');
    expect(gsoc2027.programKey).toBe('gsoc');
    expect(gssoc2027.programKey).toBe('gssoc');
    expect(gsoc2027.name).toBe('Google Summer of Code 2027');
    expect(gssoc2027.name).toBe('GirlScript Summer of Code 2027');
    expect(gsoc2027.organizer).toBe('Google Open Source');
    expect(gssoc2027.organizer).toBe('GirlScript Foundation');
    expect(gsoc2027.officialUrl).not.toBe(gssoc2027.officialUrl);
    expect(getProgramPreset('gsoc').id).toBe('gsoc-2027');
    expect(getProgramPreset('gssoc').id).toBe('gssoc-2027');
    expect(getDirectoryForProgram('gsoc-2027')).not.toBe(getDirectoryForProgram('gssoc-2027'));

    const host = document.createElement('div');
    const client = createHubApiClient({ fetchImpl: vi.fn() });
    const unmount = mountHubProgramsSection(host, {
      hubClient: client,
      nowFn: () => Date.UTC(2026, 11, 13, 12, 0, 0),
    });

    host.querySelector('[data-program-id="gsoc-2027"]').click();
    expect(host.querySelector('[data-program-overview="gsoc-2027"]')).not.toBeNull();
    expect(host.textContent).toContain('Google Open Source');

    host.querySelector('#btn-programs-back').click();
    host.querySelector('[data-program-id="gssoc-2027"]').click();
    expect(host.querySelector('[data-program-overview="gssoc-2027"]')).not.toBeNull();
    expect(host.querySelector('[data-program-overview="gsoc-2027"]')).toBeNull();
    expect(host.textContent).toContain('GirlScript Foundation');
    expect(host.textContent).toContain('completely separate from Google Summer of Code');

    unmount();
  });

  it('publishes accurate official GSoC 2027 timeline milestones and eligibility', () => {
    const gsoc2027 = getProgramPreset('gsoc-2027');

    expect(gsoc2027.year).toBe(2027);
    expect(gsoc2027.edition.announced).toBe(true);
    expect(gsoc2027.edition.startDate).toBe('2027-01-18T18:00:00Z');
    expect(gsoc2027.edition.endDate).toBe('2027-11-08T18:00:00Z');
    expect(gsoc2027.organizationsPublishedDate).toBe('2027-02-18T18:00:00Z');

    expect(gsoc2027.edition.applicationWindows).toEqual([
      {
        id: 'org-applications',
        label: 'Organization applications',
        startDate: '2027-01-18T18:00:00Z',
        endDate: '2027-02-02T18:00:00Z',
      },
      {
        id: 'contributor-applications',
        label: 'Contributor applications',
        startDate: '2027-03-15T18:00:00Z',
        endDate: '2027-03-30T18:00:00Z',
      },
    ]);

    const milestoneWindows = gsoc2027.milestones.map((m) => `${m.phase}: ${m.window}`).join('\n');
    expect(milestoneWindows).toContain('Jan 18 – Feb 2, 2027');
    expect(milestoneWindows).toContain('Feb 18, 2027');
    expect(milestoneWindows).toContain('Mar 15 – Mar 30, 2027');
    expect(milestoneWindows).toContain('Apr 29, 2027');
    expect(milestoneWindows).toContain('May 24, 2027');

    expect(gsoc2027.eligibility.some((e) => e.includes('18 years old'))).toBe(true);
    expect(gsoc2027.lastVerified).toBe('2026-12-14');
  });

  it('keeps GSSoC 2027 dates unannounced without reusing 2026 dates or fabricating links/orgs', () => {
    const gssoc2027 = getProgramPreset('gssoc-2027');
    const gssocDir = getDirectoryForProgram('gssoc-2027');

    expect(gssoc2027.edition.announced).toBe(false);
    expect(gssoc2027.edition.startDate).toBeNull();
    expect(gssoc2027.edition.endDate).toBeNull();
    expect(gssoc2027.edition.applicationWindows).toEqual([]);
    expect(gssoc2027.milestones).toEqual([]);
    expect(gssoc2027.eligibility).toEqual([]);
    expect(gssoc2027.applicationUrl).toBeNull();
    expect(gssoc2027.timelineUrl).toBeNull();
    expect(gssoc2027.eligibilityUrl).toBeNull();
    expect(gssoc2027.organizationsDirectoryUrl).toBeNull();
    expect(gssoc2027.unannouncedNotice).toBe('2027 dates and application details have not yet been officially announced.');

    expect(gssocDir.directoryAvailable).toBe(false);
    expect(gssocDir.organizations).toEqual([]);

    const status = computeProgramStatus(gssoc2027, Date.UTC(2026, 11, 13));
    expect(status.state).toBe('unannounced');
    expect(status.isConfirmed).toBe(false);
    expect(status.isUnannounced).toBe(true);
    expect(status.isOutdated).toBe(false);

    const host = document.createElement('div');
    const fetchMock = vi.fn();
    const unmount = mountHubProgramsSection(host, {
      hubClient: createHubApiClient({ fetchImpl: fetchMock }),
      search: '?program=gssoc-2027',
      nowFn: () => Date.UTC(2026, 11, 13, 12, 0, 0),
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(host.textContent).toContain('2027 dates and application details have not yet been officially announced.');
    expect(host.textContent).toContain('Dates not announced');
    expect(host.textContent).toContain('2027 eligibility criteria have not yet been officially published');
    expect(host.querySelector('a[href*="gssoc.girlscript.org/apply"]')).toBeNull();
    // Never leaks 2026 GSSoC dates onto 2027
    expect(host.textContent).not.toContain('24th March 2026');
    expect(host.textContent).not.toContain('16 August 2026');

    unmount();
  });

  it('transitions GSoC 2027 cleanly across upcoming, applications-open, active, and completed states and supports year/status filtering', () => {
    const gsoc2027 = getProgramPreset('gsoc-2027');

    // Before Jan 18, 2027 18:00 UTC -> upcoming
    expect(computeProgramStatus(gsoc2027, Date.UTC(2026, 11, 13, 12, 0, 0)).state).toBe('upcoming');
    expect(computeProgramStatus(gsoc2027, Date.UTC(2027, 0, 18, 17, 59, 59)).state).toBe('upcoming');

    // Org application window: Jan 18 – Feb 2, 2027 -> applications-open
    const orgOpen = computeProgramStatus(gsoc2027, Date.UTC(2027, 0, 18, 18, 0, 0));
    expect(orgOpen.state).toBe('applications-open');
    expect(orgOpen.activeApplicationWindow.id).toBe('org-applications');
    expect(computeProgramStatus(gsoc2027, Date.UTC(2027, 1, 2, 18, 0, 0)).state).toBe('applications-open');

    // Org review & Idea discussion -> active
    const orgReview = computeProgramStatus(gsoc2027, Date.UTC(2027, 1, 10, 12, 0, 0));
    expect(orgReview.state).toBe('active');
    expect(orgReview.label).toContain('ORG REVIEW');

    const ideaDiscussion = computeProgramStatus(gsoc2027, Date.UTC(2027, 1, 20, 12, 0, 0));
    expect(ideaDiscussion.state).toBe('active');
    expect(ideaDiscussion.label).toContain('IDEA DISCUSSION');

    // Contributor application window: Mar 15 – Mar 30, 2027 -> applications-open
    const contribOpen = computeProgramStatus(gsoc2027, Date.UTC(2027, 2, 15, 18, 0, 0));
    expect(contribOpen.state).toBe('applications-open');
    expect(contribOpen.activeApplicationWindow.id).toBe('contributor-applications');
    expect(computeProgramStatus(gsoc2027, Date.UTC(2027, 2, 30, 18, 0, 0)).state).toBe('applications-open');

    // Proposal review, Community bonding (Apr 29), Coding period (May 24), Extended coding -> active
    const propReview = computeProgramStatus(gsoc2027, Date.UTC(2027, 3, 15, 12, 0, 0));
    expect(propReview.state).toBe('active');
    expect(propReview.label).toContain('PROPOSAL REVIEW');
    expect(propReview.label).toContain('APPS CLOSED');

    const bonding = computeProgramStatus(gsoc2027, Date.UTC(2027, 3, 29, 18, 0, 0));
    expect(bonding.state).toBe('active');
    expect(bonding.label).toContain('COMMUNITY BONDING');

    const coding = computeProgramStatus(gsoc2027, Date.UTC(2027, 4, 24, 12, 0, 0));
    expect(coding.state).toBe('active');
    expect(coding.label).toContain('CODING PERIOD');

    const extended = computeProgramStatus(gsoc2027, Date.UTC(2027, 8, 15, 12, 0, 0));
    expect(extended.state).toBe('active');
    expect(extended.label).toContain('EXTENDED CODING');

    // After Nov 8, 2027 18:00 UTC -> completed
    expect(computeProgramStatus(gsoc2027, Date.UTC(2027, 10, 8, 18, 0, 1)).state).toBe('completed');

    // Year & status filtering helpers
    expect(getAvailableProgramYears(PROGRAM_PRESETS)).toEqual([2027, 2026]);
    expect(
      filterProgramsByYearAndStatus(PROGRAM_PRESETS, { year: '2027', status: 'all', nowMs: Date.UTC(2026, 11, 13) }).map(
        (p) => p.id
      )
    ).toEqual([
      'gsoc-2027',
      'gssoc-2027',
      'mlh-fellowship-2027',
      'season-of-kde-2027',
      'cncf-lfx-2027',
      'foss-hack-2027',
      'lfx-mentorship',
    ]);

    expect(
      filterProgramsByYearAndStatus(PROGRAM_PRESETS, {
        year: 'all',
        status: 'applications-open',
        nowMs: Date.UTC(2027, 2, 20),
      }).map((p) => p.id)
    ).toEqual(['gsoc-2027']);

    // UI Year and Status filter chips + Feb 18 org directory availability transition (zero API calls)
    const fetchMock = vi.fn();
    const host = document.createElement('div');
    let mockNow = Date.UTC(2026, 11, 13, 12, 0, 0);
    const unmount = mountHubProgramsSection(host, {
      hubClient: createHubApiClient({ fetchImpl: fetchMock }),
      nowFn: () => mockNow,
    });

    // Before Feb 18, 2027: open GSoC 2027 detail view and confirm official 2027 org directory link is not shown as published
    host.querySelector('[data-program-id="gsoc-2027"]').click();
    expect(host.querySelector('a[href="https://summerofcode.withgoogle.com/programs/2027/organizations"]')).toBeNull();
    expect(host.textContent).toContain('February 18, 2027');
    host.querySelector('#btn-programs-back').click();

    // Filter by 2027 -> only 2027 season program cards shown
    host.querySelector('[data-year-filter="2027"]').click();
    const tabs2027 = Array.from(host.querySelectorAll('.hub-program-tab')).map((b) => b.dataset.programId);
    expect(tabs2027).toEqual([
      'gsoc-2027',
      'gssoc-2027',
      'mlh-fellowship-2027',
      'season-of-kde-2027',
      'cncf-lfx-2027',
      'foss-hack-2027',
      'lfx-mentorship',
    ]);

    // Filter by Completed inside 2027 on Dec 13, 2026 -> empty state with reset
    host.querySelector('[data-status-filter="completed"]').click();
    expect(host.textContent).toContain('No programs match the selected year and status');

    // Reset back to All Years + filter Active -> includes Outreachy Dec 2026 + rolling announced programs
    host.querySelector('[data-year-filter="all"]').click();
    host.querySelector('[data-status-filter="active"]').click();
    const activeTabs = Array.from(host.querySelectorAll('.hub-program-tab')).map((b) => b.dataset.programId);
    expect(activeTabs).toEqual(['outreachy', 'lfx-mentorship', 'season-of-commits-2026']);

    // Advance date past Feb 18, 2027 (official org list publication date) and open GSoC 2027 details
    mockNow = Date.UTC(2027, 1, 20, 12, 0, 0);
    host.querySelector('[data-status-filter="all"]').click();
    host.querySelector('[data-program-id="gsoc-2027"]').click();
    expect(host.querySelector('a[href="https://summerofcode.withgoogle.com/programs/2027/organizations"]')).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    unmount();
  });

  it('renders verified official source links with safe rel/target attributes', () => {
    const host = document.createElement('div');
    const unmount = mountHubProgramsSection(host, {
      hubClient: createHubApiClient({ fetchImpl: vi.fn() }),
      search: '?program=gsoc-2027',
      nowFn: () => Date.UTC(2026, 11, 13, 12, 0, 0),
    });

    const expectedGSoCLinks = [
      'https://summerofcode.withgoogle.com/',
      'https://developers.google.com/open-source/gsoc/',
      'https://developers.google.com/open-source/gsoc/timeline',
      'https://developers.google.com/open-source/gsoc/faq',
      'https://summerofcode.withgoogle.com/get-started',
    ];
    for (const href of expectedGSoCLinks) {
      const anchor = host.querySelector(`a[href="${href}"]`);
      expect(anchor, `Expected official link ${href}`).not.toBeNull();
      expect(anchor.getAttribute('target')).toBe('_blank');
      expect(anchor.getAttribute('rel')).toBe('noopener noreferrer');
    }

    host.querySelector('#btn-programs-back').click();
    host.querySelector('[data-program-id="gssoc-2027"]').click();
    const gssocAnchor = host.querySelector('a[href="https://gssoc.girlscript.org/"]');
    expect(gssocAnchor).not.toBeNull();
    expect(gssocAnchor.getAttribute('target')).toBe('_blank');
    expect(gssocAnchor.getAttribute('rel')).toBe('noopener noreferrer');

    unmount();
  });

  it('handles missing, unavailable, and unsafe metadata gracefully without fabricating info', () => {
    expect(computeProgramStatus(null, Date.UTC(2026, 11, 13))).toMatchObject({
      state: 'unavailable',
      isConfirmed: false,
      isUnannounced: true,
      isOutdated: true,
    });

    expect(evaluateDirectoryFreshness(null, { state: 'unavailable' }, Date.UTC(2026, 11, 13))).toMatchObject({
      available: false,
      isOutdated: true,
      lastUpdated: null,
    });

    const incompletePresets = [
      {
        id: 'mystery-2027',
        year: 2027,
        name: 'Mystery OSS 2027',
        shortName: 'Mystery 2027',
        organizer: '',
        summary: '',
        officialUrl: 'javascript:alert(1)',
        applicationUrl: 'data:text/html,bad',
        eligibility: [],
        milestones: [],
        sourceUrls: ['javascript:evil()', ''],
        edition: { label: 'Mystery 2027', year: 2027 },
        lastVerified: '',
        lastUpdated: '',
      },
    ];

    const host = document.createElement('div');
    const fetchMock = vi.fn();
    const unmount = mountHubProgramsSection(host, {
      hubClient: createHubApiClient({ fetchImpl: fetchMock }),
      presets: incompletePresets,
      search: '?program=mystery-2027',
      nowFn: () => Date.UTC(2026, 11, 13, 12, 0, 0),
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Mystery OSS 2027');
    expect(host.textContent).toContain('Organizer: Unavailable');
    expect(host.textContent).toContain('Verification date unavailable');
    expect(host.textContent).toContain('Program description is currently unavailable.');
    expect(host.textContent).toContain('Verified eligibility criteria have not yet been officially published.');
    expect(host.textContent).toContain('Official timeline dates have not yet been published.');
    expect(host.textContent).toContain('Official source references are unavailable.');
    expect(host.textContent).toContain('Application link is unavailable');
    expect(host.textContent).toContain('No directory snapshot available for this program.');

    // Unsafe javascript:/data: links are stripped completely
    expect(host.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(host.querySelector('a[href^="data:"]')).toBeNull();

    // Directory helper remains safe on missing key
    expect(PROGRAM_DIRECTORIES['missing-program']).toBeUndefined();

    unmount();
  });
});
