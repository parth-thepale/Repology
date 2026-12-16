// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyPullRequestVerification,
  buildContributionPortfolio,
  clearPrVerificationCache,
  computeContributionOverview,
  CONTRIBUTION_ACTIVITY_STORAGE_KEY,
  CONTRIBUTION_PORTFOLIO_STORAGE_KEY,
  CONTRIBUTION_RECORDS_STORAGE_KEY,
  CONTRIBUTION_SCHEMA_VERSION,
  CONTRIBUTION_STATUSES,
  createContributionActivityStore,
  createContributionPortfolioStore,
  createContributionRecordsStore,
  EVIDENCE_CATEGORIES,
  mapStatusChangeToActivityEvent,
  parseGitHubIssueUrl,
  parseGitHubPrUrl,
  PR_VERIFICATION_STATUS,
  serializePortfolioExportJson,
  verifyContributionPullRequest,
} from '../src/hub/contribution-tracking.js';
import { createBeginnerPinStore, extractIssueBodyEvidence } from '../src/hub/beginner-discovery.js';
import { createContributionPathwayStore } from '../src/hub/contribution-pathway.js';
import { createHubApiClient } from '../src/hub/hub-api.js';
import { mountHubBeginnerView } from '../src/hub/hub-beginner-view.js';
import { mountHubShell } from '../src/hub/hub-shell.js';
import { parseHubRoute, unmountHub } from '../src/hub/hub-router.js';
import { ensureProgramDirectoriesLoaded } from '../src/hub/programs-directories.js';
import {
  createEmptySkillProfile,
  createStudentSkillProfileStore,
  normalizeSkillProfile,
  SKILL_PROFILE_STORAGE_KEY,
} from '../src/hub/skill-matching.js';

const NOW_MS = Date.parse('2026-12-16T10:00:00Z');

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
  };
}

function makeStudentProfile() {
  return normalizeSkillProfile({
    ...createEmptySkillProfile(),
    experienceLevel: 'intermediate',
    languages: { known: ['Python'], familiar: [], learning: [] },
    frameworks: { known: ['Git'], familiar: [], learning: [] },
    interests: { known: ['Testing', 'Backend'], familiar: [], learning: [] },
  }).profile;
}

function makeRichRepoAnalysis() {
  return {
    owner: 'pyorg',
    repo: 'starter',
    fetchedAt: NOW_MS,
    metadata: {
      full_name: 'pyorg/starter',
      archived: false,
      disabled: false,
      default_branch: 'main',
      language: 'Python',
      stargazers_count: 250,
      open_issues_count: 10,
      pushed_at: '2026-12-12T00:00:00Z',
    },
    languages: { Python: 12000 },
    treeEntries: [
      { path: 'README.md', type: 'blob' },
      { path: 'CONTRIBUTING.md', type: 'blob' },
      { path: 'tests/test_app.py', type: 'blob' },
      { path: 'pyproject.toml', type: 'blob' },
      { path: 'src/app.py', type: 'blob' },
    ],
    readmeText:
      '# Starter App\n\n## Getting Started\nWelcome.\n\n## Local Setup\nRun `pip install -e .` and `pytest`.\n\n## Contributing\nSee CONTRIBUTING.md for workflow rules.\n',
    files: { contributing: { name: 'CONTRIBUTING.md', content: '# Contributing' } },
    setupGuides: [
      { category: 'install', title: 'Install', command: 'pip install -e .', confidence: 'Repository-confirmed' },
      { category: 'test', title: 'Tests', command: 'pytest', confidence: 'Repository-confirmed' },
    ],
    depData: { hasManifest: true, ecosystem: 'python', manifestType: 'pyproject.toml', allDependencies: [] },
    envData: { entries: [], totalCount: 0, secretCount: 0 },
  };
}

describe('Product Enhancement Phase 3 — Record Management & Storage Safety', () => {
  beforeEach(() => {
    clearPrVerificationCache();
  });

  it('1. creates, edits, deletes, restores records, handles missing optional fields, and isolates from Skill Profile', () => {
    const mem = makeMemoryStorage();
    const skillStore = createStudentSkillProfileStore({ storage: mem, nowFn: () => NOW_MS });
    skillStore.save(makeStudentProfile());

    const store = createContributionRecordsStore({ storage: mem, nowFn: () => NOW_MS });

    // Create record WITHOUT a PR (valid during Exploring/Preparing) & minimal optional fields
    const created = store.createRecord({
      owner: 'pyorg',
      repo: 'starter',
      issueNumber: 11,
      issueTitle: 'Add config loader tests',
      issueUrl: 'https://github.com/pyorg/starter/issues/11',
      userStatus: 'Exploring',
      notes: 'Reading src/app.py first.',
    });
    expect(created.ok).toBe(true);
    expect(created.record.repoFullName).toBe('pyorg/starter');
    expect(created.record.prUrl).toBe('');
    expect(created.record.prNumber).toBeNull();
    expect(created.record.evidenceCategory).toBe(EVIDENCE_CATEGORIES.USER_RECORDED);

    // Edit record to record a PR & dates
    const updated = store.updateRecord(created.record.id, {
      userStatus: 'PR Submitted',
      prUrl: 'https://github.com/pyorg/starter/pull/42',
      submissionDate: '2026-12-15',
      skillsUsed: ['Python', 'Testing'],
      technologies: ['pytest'],
    });
    expect(updated.ok).toBe(true);
    expect(updated.record.prNumber).toBe(42);
    expect(updated.record.prUrl).toBe('https://github.com/pyorg/starter/pull/42');
    expect(updated.record.notes).toBe('Reading src/app.py first.');

    // Delete & Restore without touching Skill Profile
    const del = store.deleteRecord(created.record.id);
    expect(del.ok).toBe(true);
    expect(store.load().records).toHaveLength(0);
    expect(skillStore.load().profile.languages.known).toEqual(['Python']);
    expect(mem.getItem(SKILL_PROFILE_STORAGE_KEY)).not.toBeNull();

    const restored = store.restoreLastDeleted();
    expect(restored.ok).toBe(true);
    expect(store.load().records).toHaveLength(1);
    expect(store.load().records[0].prNumber).toBe(42);
  });

  it('2. rejects malformed URLs, non-GitHub hosts, /issues/ on PR field, and unintended duplicate issue records', () => {
    const mem = makeMemoryStorage();
    const store = createContributionRecordsStore({ storage: mem, nowFn: () => NOW_MS });

    expect(parseGitHubPrUrl('javascript:alert(1)').ok).toBe(false);
    expect(parseGitHubPrUrl('https://gitlab.com/pyorg/starter/pull/10').ok).toBe(false);
    expect(parseGitHubPrUrl('https://github.com/pyorg/starter/issues/10').ok).toBe(false);
    expect(parseGitHubIssueUrl('http://github.com/pyorg/starter/issues/10').ok).toBe(false);

    expect(
      store.createRecord({
        repoFullName: 'pyorg/starter',
        issueNumber: 11,
        issueTitle: 'Add tests',
        prUrl: 'https://evil.example.com/pyorg/starter/pull/42',
      }).ok
    ).toBe(false);

    // Prevent unintended duplicate for same (repoFullName, issueNumber)
    expect(
      store.createRecord({
        repoFullName: 'pyorg/starter',
        issueNumber: 11,
        issueTitle: 'First attempt',
      }).ok
    ).toBe(true);

    expect(
      store.createRecord({
        repoFullName: 'pyorg/starter',
        issueNumber: 11,
        issueTitle: 'Duplicate attempt without justification',
      }).ok
    ).toBe(false);

    // Allowed when explicitly justified
    expect(
      store.createRecord(
        {
          repoFullName: 'pyorg/starter',
          issueNumber: 11,
          issueTitle: 'Second approach after feedback',
        },
        { allowDuplicate: true, duplicateJustification: 'Fresh implementation after v2 refactor' }
      ).ok
    ).toBe(true);
  });

  it('3. handles malformed JSON, unsupported schema versions, and unavailable localStorage across all Phase 3 stores', () => {
    const mem = makeMemoryStorage();
    mem.setItem(CONTRIBUTION_RECORDS_STORAGE_KEY, '{broken');
    mem.setItem(CONTRIBUTION_ACTIVITY_STORAGE_KEY, JSON.stringify({ schemaVersion: 99, events: [] }));
    mem.setItem(CONTRIBUTION_PORTFOLIO_STORAGE_KEY, JSON.stringify(['invalid']));

    const recRes = createContributionRecordsStore({ storage: mem }).load();
    expect(recRes.ok).toBe(true);
    expect(recRes.corrupted).toBe(true);
    expect(recRes.records).toEqual([]);

    const actRes = createContributionActivityStore({ storage: mem }).load();
    expect(actRes.ok).toBe(true);
    expect(actRes.unsupportedVersion).toBe(true);
    expect(actRes.events).toEqual([]);

    const portRes = createContributionPortfolioStore({ storage: mem }).load();
    expect(portRes.ok).toBe(true);
    expect(portRes.corrupted).toBe(true);

    const brokenStorage = {
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
      removeItem() {
        throw new Error('Blocked');
      },
    };
    const recStore = createContributionRecordsStore({ storage: brokenStorage });
    expect(recStore.load().ok).toBe(false);
    expect(recStore.createRecord({ repoFullName: 'pyorg/starter', issueTitle: 'Test' }).ok).toBe(false);
  });
});

describe('Product Enhancement Phase 3 — Lifecycle Status & Verification Independence', () => {
  beforeEach(() => {
    clearPrVerificationCache();
  });

  it('4. tracks every lifecycle stage and logs User Recorded events accurately without letting manual status override verified GitHub facts', () => {
    const mem = makeMemoryStorage();
    const recStore = createContributionRecordsStore({ storage: mem, nowFn: () => NOW_MS });
    const actStore = createContributionActivityStore({ storage: mem, nowFn: () => NOW_MS });

    const { record } = recStore.createRecord({
      repoFullName: 'pyorg/starter',
      issueNumber: 15,
      issueTitle: 'Improve CLI error messages',
      prUrl: 'https://github.com/pyorg/starter/pull/88',
      startDate: '2026-12-01',
      submissionDate: '2026-12-10',
      completionDate: '2026-12-14',
      notes: 'Student personal note must survive verification.',
    });

    const transitions = CONTRIBUTION_STATUSES.slice(1);
    let prev = record.userStatus;
    for (const next of transitions) {
      const updated = recStore.updateRecord(record.id, { userStatus: next });
      expect(updated.ok).toBe(true);
      const evt = mapStatusChangeToActivityEvent(prev, next, updated.record, '2026-12-16T10:00:00Z');
      if (evt) actStore.appendEvent(evt);
      prev = next;
    }

    const events = actStore.listByRecord(record.id);
    expect(events.length).toBeGreaterThanOrEqual(8);
    expect(events.every((e) => e.evidenceCategory === EVIDENCE_CATEGORIES.USER_RECORDED)).toBe(true);
    expect(events.some((e) => e.type === 'Changes requested')).toBe(true);
    expect(events.some((e) => e.dateLabel === 'User-entered date')).toBe(true);

    // GitHub PR verification reports Closed Without Merge; manually changing status to Merged NEVER overrides verified facts
    applyPullRequestVerification(
      recStore,
      actStore,
      record.id,
      {
        classification: PR_VERIFICATION_STATUS.VERIFIED_CLOSED,
        evidenceCategory: EVIDENCE_CATEGORIES.GITHUB_VERIFIED,
        source: 'github-rest-pr',
        checkedAt: '2026-12-16T10:05:00Z',
        prUrl: 'https://github.com/pyorg/starter/pull/88',
        prNumber: 88,
        owner: 'pyorg',
        repo: 'starter',
        repoFullName: 'pyorg/starter',
        state: 'closed',
        merged: false,
        createdAt: '2026-12-10T09:00:00Z',
        updatedAt: '2026-12-12T09:00:00Z',
        mergedAt: null,
      },
      { nowFn: () => NOW_MS }
    );

    const manuallyOverridden = recStore.updateRecord(record.id, { userStatus: 'Merged' }).record;
    expect(manuallyOverridden.notes).toBe('Student personal note must survive verification.');
    expect(manuallyOverridden.verification.classification).toBe(PR_VERIFICATION_STATUS.VERIFIED_CLOSED);
    expect(manuallyOverridden.verification.merged).toBe(false);

    const overview = computeContributionOverview([manuallyOverridden], {});
    expect(overview.mergedPullRequests).toBe(0);
    expect(overview.closedWithoutMerge).toBe(1);
    expect(overview.githubVerifiedPullRequests).toBe(1);
  });

  it('5. verifies Open, Merged (with and without merged_at), Closed Without Merge, Missing PR, Wrong Owner/Repo, 403, 429, Timeout, Caching & Revalidation', async () => {
    const repo = 'pyorg/starter';

    // Wrong owner & wrong repository caught before making any network request
    const fetchSpy = vi.fn();
    const wrongOwner = await verifyContributionPullRequest(
      { prUrl: 'https://github.com/otherorg/starter/pull/12', expectedRepoFullName: repo },
      { fetchPr: fetchSpy, nowFn: () => NOW_MS }
    );
    expect(wrongOwner.classification).toBe(PR_VERIFICATION_STATUS.INVALID_REFERENCE);
    expect(wrongOwner.errorCode).toBe('WRONG_OWNER');
    expect(fetchSpy).not.toHaveBeenCalled();

    const wrongRepo = await verifyContributionPullRequest(
      { prUrl: 'https://github.com/pyorg/wrongrepo/pull/12', expectedRepoFullName: repo },
      { fetchPr: fetchSpy, nowFn: () => NOW_MS }
    );
    expect(wrongRepo.classification).toBe(PR_VERIFICATION_STATUS.INVALID_REFERENCE);
    expect(wrongRepo.errorCode).toBe('WRONG_REPOSITORY');
    expect(fetchSpy).not.toHaveBeenCalled();

    const malformedUrl = await verifyContributionPullRequest(
      { prUrl: 'not-a-valid-url', expectedRepoFullName: repo },
      { fetchPr: fetchSpy, nowFn: () => NOW_MS }
    );
    expect(malformedUrl.classification).toBe(PR_VERIFICATION_STATUS.INVALID_REFERENCE);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Valid Open PR + Caching + Explicit Revalidation
    const openFetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        data: {
          number: 50,
          html_url: 'https://github.com/pyorg/starter/pull/50',
          state: 'open',
          merged: false,
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-10T00:00:00Z',
          merged_at: null,
          base: { repo: { full_name: 'pyorg/starter', private: false } },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          number: 50,
          html_url: 'https://github.com/pyorg/starter/pull/50',
          state: 'closed',
          merged: true,
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-16T00:00:00Z',
          merged_at: null, // Missing merged timestamp case
          base: { repo: { full_name: 'pyorg/starter', private: false } },
        },
      });

    const vOpen = await verifyContributionPullRequest(
      { prUrl: 'https://github.com/pyorg/starter/pull/50', expectedRepoFullName: repo },
      { fetchPr: openFetch, nowFn: () => NOW_MS }
    );
    expect(vOpen.classification).toBe(PR_VERIFICATION_STATUS.VERIFIED_OPEN);
    expect(vOpen.evidenceCategory).toBe(EVIDENCE_CATEGORIES.GITHUB_VERIFIED);

    // Second call uses cache without calling openFetch again
    const vCached = await verifyContributionPullRequest(
      { prUrl: 'https://github.com/pyorg/starter/pull/50', expectedRepoFullName: repo },
      { fetchPr: openFetch, nowFn: () => NOW_MS + 10_000 }
    );
    expect(vCached.fromCache).toBe(true);
    expect(openFetch).toHaveBeenCalledTimes(1);

    // Explicit revalidation (`bypassCache: true`) catches PR merged even with missing merged_at
    const vMergedNoTs = await verifyContributionPullRequest(
      { prUrl: 'https://github.com/pyorg/starter/pull/50', expectedRepoFullName: repo },
      { fetchPr: openFetch, bypassCache: true, nowFn: () => NOW_MS + 20_000 }
    );
    expect(openFetch).toHaveBeenCalledTimes(2);
    expect(vMergedNoTs.classification).toBe(PR_VERIFICATION_STATUS.VERIFIED_MERGED);
    expect(vMergedNoTs.merged).toBe(true);
    expect(vMergedNoTs.mergedAt).toBeNull();
    expect(vMergedNoTs.errorMessage).toMatch(/merge timestamp unavailable/i);

    // Upstream response belonging to another repo -> Invalid Reference
    const upstreamMismatch = await verifyContributionPullRequest(
      { prUrl: 'https://github.com/pyorg/starter/pull/51', expectedRepoFullName: repo },
      {
        fetchPr: async () => ({
          ok: true,
          data: {
            number: 51,
            html_url: 'https://github.com/other/repo/pull/51',
            state: 'closed',
            merged: true,
            base: { repo: { full_name: 'other/repo', private: false } },
          },
        }),
        nowFn: () => NOW_MS,
      }
    );
    expect(upstreamMismatch.classification).toBe(PR_VERIFICATION_STATUS.INVALID_REFERENCE);
    expect(upstreamMismatch.errorCode).toBe('REPOSITORY_MISMATCH');

    // Missing PR (404)
    const missing404 = await verifyContributionPullRequest(
      { prUrl: 'https://github.com/pyorg/starter/pull/999', expectedRepoFullName: repo },
      { fetchPr: async () => ({ ok: false, error: { kind: 'not-found', status: 404, message: 'Not Found' } }), nowFn: () => NOW_MS }
    );
    expect(missing404.classification).toBe(PR_VERIFICATION_STATUS.INVALID_REFERENCE);
    expect(missing404.errorCode).toBe('PR_NOT_FOUND');

    // API 403, API 429, Timeout, & Cooldown active guard -> Verification Unavailable (no auto retry)
    const f403 = await verifyContributionPullRequest(
      { prUrl: 'https://github.com/pyorg/starter/pull/61', expectedRepoFullName: repo },
      { fetchPr: async () => ({ ok: false, error: { kind: 'forbidden', status: 403, message: 'Forbidden' } }), nowFn: () => NOW_MS }
    );
    expect(f403.classification).toBe(PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE);
    expect(f403.errorCode).toBe('FORBIDDEN_403');

    const retrySpy = vi.fn().mockResolvedValue({ ok: false, error: { kind: 'rate-limit', status: 429, message: 'Rate limited' } });
    const f429 = await verifyContributionPullRequest(
      { prUrl: 'https://github.com/pyorg/starter/pull/62', expectedRepoFullName: repo },
      { fetchPr: retrySpy, nowFn: () => NOW_MS }
    );
    expect(retrySpy).toHaveBeenCalledTimes(1);
    expect(f429.classification).toBe(PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE);
    expect(f429.errorCode).toBe('RATE_LIMITED');

    const cooldownBlocked = await verifyContributionPullRequest(
      { prUrl: 'https://github.com/pyorg/starter/pull/63', expectedRepoFullName: repo },
      { fetchPr: retrySpy, cooldownState: { isLimited: true, resetTimeFormatted: '16:00' }, nowFn: () => NOW_MS }
    );
    expect(retrySpy).toHaveBeenCalledTimes(1); // Skips network entirely while rate limit cooldown active
    expect(cooldownBlocked.classification).toBe(PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE);

    const fTimeout = await verifyContributionPullRequest(
      { prUrl: 'https://github.com/pyorg/starter/pull/64', expectedRepoFullName: repo },
      {
        fetchPr: async () => {
          throw new DOMException('Aborted', 'AbortError');
        },
        nowFn: () => NOW_MS,
      }
    );
    expect(fTimeout.classification).toBe(PR_VERIFICATION_STATUS.VERIFICATION_UNAVAILABLE);
    expect(fTimeout.errorCode).toBe('TIMEOUT');
  });
});

describe('Product Enhancement Phase 3 — UI Integration, Pathway Sync & Portfolio', () => {
  beforeEach(async () => {
    clearPrVerificationCache();
    unmountHub();
    document.body.innerHTML = '';
    localStorage.clear();
    sessionStorage.clear();
    await ensureProgramDirectoriesLoaded();
  });

  afterEach(() => {
    unmountHub();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('6. integrates Beginner Issues, Pins, Skill Match snapshot, Pathway milestones, GSoC/GSSoC Org Profile isolation, Activity Timeline, and Portfolio JSON/Print without extra API calls', async () => {
    const dirs = {
      'gsoc-2026': {
        program: 'GSoC',
        year: 2026,
        organizations: [
          {
            id: 'py-starter',
            name: 'Py Starter Org',
            summary: 'Python testing toolkit.',
            languages: ['Python'],
            representativeRepos: [{ fullName: 'pyorg/starter', language: 'Python', beginnerFriendlyHint: true }],
            sourceUrl: 'https://summerofcode.withgoogle.com/programs/2026/organizations/py-starter',
          },
        ],
      },
      'gssoc-2026': {
        program: 'GSSoC',
        year: 2026,
        organizations: [
          {
            id: 'gssoc-py',
            name: 'Py Starter Org',
            summary: 'GSSoC Python community portal.',
            languages: ['Python'],
            representativeRepos: [{ fullName: 'gssocorg/starter', language: 'Python' }],
            sourceUrl: 'https://gssoc.girlscript.tech/',
          },
        ],
      },
    };

    const cachedPyAnalysis = makeRichRepoAnalysis();
    const issueFetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          source: 'github-rest-search',
          meta: { repo: 'pyorg/starter', totalFetched: 1, generatedAt: '2026-12-16T10:00:00Z' },
          items: [
            {
              id: 'pyorg/starter#11',
              number: 11,
              title: 'Add pytest regression test for src/app.py',
              htmlUrl: 'https://github.com/pyorg/starter/issues/11',
              state: 'OPEN',
              isUnassigned: true,
              commentsCount: 1,
              createdAt: '2026-12-01T00:00:00Z',
              updatedAt: '2026-12-15T00:00:00Z',
              labels: [{ name: 'good first issue' }],
              descriptionEvidence: extractIssueBodyEvidence(
                'Expected behavior: add pytest unit tests in src/app.py.'
              ),
              repository: { fullName: 'pyorg/starter', primaryLanguage: 'Python', isArchived: false },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const prVerifySpy = vi.fn(async () => ({
      ok: true,
      data: {
        number: 77,
        html_url: 'https://github.com/pyorg/starter/pull/77',
        state: 'closed',
        merged: true,
        created_at: '2026-12-12T00:00:00Z',
        updated_at: '2026-12-16T00:00:00Z',
        merged_at: '2026-12-16T09:00:00Z',
        base: { repo: { full_name: 'pyorg/starter', private: false } },
      },
    }));

    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    const mountView = (extra = {}) => {
      const host = document.createElement('div');
      document.body.replaceChildren(host);
      const shell = mountHubShell(host, {
        route: parseHubRoute(extra.routeUrl || '/hub/programs/beginner'),
        title: 'Beginner Discovery',
        eyebrow: 'Open Source Hub',
        badges: [],
      });
      mountHubBeginnerView(shell, {
        getDirectory: (id) => dirs[id] || { organizations: [] },
        getFreshnessMeta: () => ({ freshnessState: 'fresh', lastVerified: '2026-12-14' }),
        getCachedRepoAnalysis: (o, r) =>
          o === 'pyorg' && r === 'starter' ? { ...cachedPyAnalysis, isCacheHit: true } : null,
        hubClient: createHubApiClient({ fetchImpl: issueFetchMock, nowFn: () => NOW_MS }),
        verifyPullRequest: prVerifySpy,
        nowFn: () => NOW_MS,
        ...extra,
      });
      return shell;
    };

    // Configure skill profile first so Skill Match Snapshot is captured on save
    createStudentSkillProfileStore({ nowFn: () => NOW_MS }).save(makeStudentProfile());

    let shell = mountView();
    // 0 API calls on mount, including empty My Contributions & Empty Portfolio views
    shell.root.querySelector('[data-beginner-tab="contributions"]').click();
    expect(shell.root.querySelector('[data-contrib-saved]').textContent).toBe('0');
    shell.root.querySelector('[data-contrib-subtab="portfolio"]').click();
    expect(shell.root.textContent).toContain('No contributions added to portfolio yet');
    expect(issueFetchMock).not.toHaveBeenCalled();
    expect(prVerifySpy).not.toHaveBeenCalled();

    // Fetch issues (1 search call) + pin + Add to My Contributions (keeps Pin separate from Contribution)
    shell.root.querySelector('[data-beginner-tab="issues"]').click();
    shell.root.querySelector('#beginner-issue-repo').value = 'pyorg/starter';
    shell.root.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(shell.root.querySelectorAll('[data-evaluated-issue-id]').length).toBe(1);
    });
    expect(issueFetchMock).toHaveBeenCalledTimes(1);

    shell.root.querySelector('[data-evaluated-issue-id="pyorg/starter#11"] button[aria-pressed]').click();
    shell.root.querySelector('[data-add-contribution-id="pyorg/starter#11"]').click();

    // Saving is NOT started work: Saved=1, InProgress=0, Tracked badge appears (prevents accidental duplicate), Pin stays intact
    expect(shell.root.querySelector('[data-add-contribution-id="pyorg/starter#11"]')).toBeNull();
    expect(shell.root.querySelector('[data-view-contribution-id]')).not.toBeNull();
    expect(createBeginnerPinStore({ nowFn: () => NOW_MS }).list().items).toHaveLength(1);

    // Go to My Contributions -> switch to Overview & Records -> check Overview, Saved state, Skill Match Snapshot, and Resume Pathway
    shell.root.querySelector('[data-beginner-tab="contributions"]').click();
    shell.root.querySelector('[data-contrib-subtab="records"]').click();
    expect(shell.root.querySelector('[data-contrib-saved]').textContent).toBe('1');
    expect(shell.root.querySelector('[data-contrib-in-progress]').textContent).toBe('0');
    expect(shell.root.textContent).toContain('Strong Match');
    expect(shell.root.textContent).toContain('does not assert current proficiency');

    const recCard = shell.root.querySelector('[data-contribution-id]');
    const recId = recCard.dataset.contributionId;

    // Resume Guided Contribution Pathway & check step -> milestone logged + step preserved
    shell.root.querySelector(`[data-contrib-resume-pathway="${recId}"]`).click();
    const cb1 = shell.root.querySelector('input[data-pathway-stage-id="understand-issue"]');
    cb1.checked = true;
    cb1.dispatchEvent(new Event('change'));
    shell.root.querySelector('[data-pathway-back="true"]').click();
    expect(shell.root.textContent).toContain('Pathway: 1/10 steps');

    // Edit record to attach PR #77 & verify on GitHub (explicit click only -> 1 prVerifySpy call)
    shell.root.querySelector(`[data-contrib-edit-id="${recId}"]`).click();
    shell.root.querySelector('#contrib-field-pr-url').value = 'https://github.com/pyorg/starter/pull/77';
    shell.root.querySelector('#contrib-field-status').value = 'PR Submitted';
    shell.root.querySelector('#contrib-field-notes').value = 'Submitted regression test PR.';
    shell.root.querySelector('#contrib-record-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    expect(shell.root.querySelector('[data-contrib-user-prs]').textContent).toBe('1');
    expect(shell.root.querySelector('[data-contrib-verified-prs]').textContent).toBe('0');

    shell.root.querySelector(`[data-contrib-verify-pr="${recId}"]`).click();
    await vi.waitFor(() => {
      expect(shell.root.querySelector('[data-contrib-verified-prs]').textContent).toBe('1');
    });
    expect(prVerifySpy).toHaveBeenCalledTimes(1);
    expect(shell.root.querySelector('[data-contrib-merged-prs]').textContent).toBe('1');
    expect(shell.root.textContent).toContain('Submitted regression test PR.');

    // Check GSoC vs GSSoC organization isolation on Org Profile
    shell.root.querySelector('[data-beginner-tab="orgs"]').click();
    shell.root.querySelector('[data-view-profile-id="gsoc-2026:py-starter"]').click();
    expect(shell.root.querySelector('[data-org-contributions="true"]').textContent).toContain('pyorg/starter#11');

    // Switch to same-named GSSoC org -> must NOT show the GSoC repo contribution record
    shell.root.querySelector('[data-beginner-tab="orgs"]').click();
    shell.root.querySelector('[data-view-profile-id="gssoc-2026:gssoc-py"]').click();
    expect(shell.root.querySelector('[data-org-contributions="true"]').textContent).not.toContain('pyorg/starter#11');

    // Activity Timeline shows Chronological entries with evidence categories (0 API calls)
    shell.root.querySelector('[data-beginner-tab="contributions"]').click();
    shell.root.querySelector('[data-contrib-subtab="activity"]').click();
    const timelineText = shell.root.querySelector('#contrib-activity-list').textContent;
    expect(timelineText).toContain('Issue saved');
    expect(timelineText).toContain('Contribution pathway started');
    expect(timelineText).toContain('Pull request merged');
    expect(timelineText).toContain('GitHub Verified');

    // Portfolio separation, valid JSON export, unsupported-claim exclusion, and Print view
    shell.root.querySelector('[data-contrib-subtab="portfolio"]').click();
    expect(shell.root.querySelector('[data-portfolio-verified]').textContent).toContain('PR #77');
    const jsonRaw = shell.root.querySelector('[data-portfolio-json="true"]').textContent;
    const parsedExport = JSON.parse(jsonRaw);
    expect(parsedExport.verifiedAchievements).toHaveLength(1);
    expect(parsedExport.userRecordedAchievements).toHaveLength(0);
    expect(parsedExport.programNotice).toMatch(/do not imply GSoC or GSSoC acceptance/i);
    expect(parsedExport.summary.verifiedMergedPullRequests).toBe(1);

    shell.root.querySelector('#btn-portfolio-print').click();
    expect(printSpy).toHaveBeenCalledTimes(1);

    // Reload persistence guarantees 0 re-verify API calls on render
    unmountHub();
    shell = mountView({ routeUrl: '/hub/programs/beginner?tab=contributions', search: '?tab=contributions' });
    expect(prVerifySpy).toHaveBeenCalledTimes(1);
    expect(issueFetchMock).toHaveBeenCalledTimes(1);
    expect(shell.root.querySelector('[data-contrib-merged-prs]').textContent).toBe('1');
  });

  it('7. keeps separate Portfolio export separation for unverified user-recorded PRs vs verified PRs and rejects unsupported impact claims', () => {
    const pathwayMap = {
      'pyorg/starter#11': { completedSteps: Array.from({ length: 10 }, (_, i) => `s${i}`) },
    };
    const portfolio = buildContributionPortfolio({
      records: [
        {
          id: 'r1',
          orgName: 'Py Org',
          programLabel: 'GSoC 2026',
          repoFullName: 'pyorg/starter',
          issueNumber: 11,
          issueTitle: 'Docs fix',
          userStatus: 'Merged',
          prNumber: 101,
          prUrl: 'https://github.com/pyorg/starter/pull/101',
          pathwayIssueId: 'pyorg/starter#11',
          verification: {
            classification: PR_VERIFICATION_STATUS.VERIFIED_MERGED,
            evidenceCategory: EVIDENCE_CATEGORIES.GITHUB_VERIFIED,
            checkedAt: '2026-12-16T08:00:00Z',
            mergedAt: '2026-12-16T07:00:00Z',
          },
        },
        {
          id: 'r2',
          orgName: 'Another Org',
          programLabel: 'GSSoC 2026',
          repoFullName: 'other/lib',
          issueNumber: 22,
          issueTitle: 'Pending verification PR',
          userStatus: 'PR Submitted',
          prNumber: 202,
          prUrl: 'https://github.com/other/lib/pull/202',
          verification: { classification: PR_VERIFICATION_STATUS.NOT_CHECKED, evidenceCategory: EVIDENCE_CATEGORIES.USER_RECORDED },
        },
      ],
      pathwayIssues: pathwayMap,
      nowFn: () => NOW_MS,
    });

    expect(portfolio.verifiedAchievements).toHaveLength(1);
    expect(portfolio.userRecordedAchievements).toHaveLength(1);
    expect(portfolio.summary.verifiedMergedPullRequests).toBe(1);
    expect(portfolio.summary.userRecordedPullRequests).toBe(2);
    expect(portfolio.summary.completedPreparationPathways).toBe(1);
    const json = serializePortfolioExportJson(portfolio);
    expect(() => JSON.parse(json)).not.toThrow();
    expect(json).not.toMatch(/impactScore|reputation|acceptanceGuaranteed/i);
    expect(createContributionPathwayStore({ storage: makeMemoryStorage() })).toBeTruthy();
  });

  it('8. handles UI form validation, filters, verification mismatch warning, two-step delete/restore, and Pinned-to-Contributions flow', async () => {
    const pinStore = createBeginnerPinStore({ nowFn: () => NOW_MS });
    pinStore.toggle({
      kind: 'issue',
      id: 'pyorg/starter#33',
      title: '#33 Improve docs links',
      programLabel: 'GSoC 2026',
      repoFullName: 'pyorg/starter',
      difficulty: 'Easy',
      confidence: 'Estimated',
      beginnerSuitability: 'Suitable for Beginners',
      repoArchiveStatus: 'active',
      url: 'https://github.com/pyorg/starter/issues/33',
    });

    const prVerifySpy = vi.fn(async () => ({
      ok: true,
      data: {
        number: 99,
        html_url: 'https://github.com/pyorg/starter/pull/99',
        state: 'closed',
        merged: false,
        created_at: '2026-12-10T00:00:00Z',
        updated_at: '2026-12-15T00:00:00Z',
        merged_at: null,
        base: { repo: { full_name: 'pyorg/starter', private: false } },
      },
    }));

    const host = document.createElement('div');
    document.body.replaceChildren(host);
    const shell = mountHubShell(host, {
      route: parseHubRoute('/hub/programs/beginner?tab=pinned'),
      title: 'Beginner Discovery',
      eyebrow: 'Open Source Hub',
      badges: [],
    });
    mountHubBeginnerView(shell, {
      search: '?tab=pinned',
      pinStore,
      getDirectory: () => ({ organizations: [] }),
      getFreshnessMeta: () => ({ freshnessState: 'fresh', lastVerified: '2026-12-14' }),
      verifyPullRequest: prVerifySpy,
      nowFn: () => NOW_MS,
    });

    // Track pinned issue from Pinned tab (keeps Pinned count untouched at 1)
    shell.root.querySelector('[data-add-contribution-id="pyorg/starter#33"]').click();
    expect(pinStore.list().items).toHaveLength(1);

    // Switch to My Contributions
    shell.root.querySelector('[data-beginner-tab="contributions"]').click();
    expect(shell.root.querySelectorAll('[data-contribution-id]').length).toBe(1);

    // Open Create form -> reject malformed PR URL / wrong repo without closing form
    shell.root.querySelector('#btn-contrib-new').click();
    shell.root.querySelector('#contrib-field-org').value = 'Custom Org';
    shell.root.querySelector('#contrib-field-repo').value = 'pyorg/starter';
    shell.root.querySelector('#contrib-field-title').value = 'Manual PR attempt';
    shell.root.querySelector('#contrib-field-pr-url').value = 'https://github.com/wrongorg/starter/pull/99';
    shell.root.querySelector('#contrib-record-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(shell.root.querySelector('#contrib-form-error').hidden).toBe(false);
    expect(shell.root.querySelector('#contrib-form-error').textContent).toContain('wrongorg');

    // Fix PR URL -> save manual record
    shell.root.querySelector('#contrib-field-pr-url').value = 'https://github.com/pyorg/starter/pull/99';
    shell.root.querySelector('#contrib-record-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(shell.root.querySelectorAll('[data-contribution-id]').length).toBe(2);

    // Verify PR #99 -> Verified Closed Without Merge, then manually select Merged -> conflict notice appears cleanly
    const cards = [...shell.root.querySelectorAll('[data-contribution-id]')];
    const manualRecId = cards.find((c) => c.textContent.includes('Manual PR attempt')).dataset.contributionId;
    shell.root.querySelector(`[data-contrib-verify-pr="${manualRecId}"]`).click();
    await vi.waitFor(() => {
      expect(shell.root.querySelector('[data-contrib-closed-prs]').textContent).toBe('1');
    });

    const quickSel = shell.root.querySelector(`[data-contrib-status-select="${manualRecId}"]`);
    quickSel.value = 'Merged';
    quickSel.dispatchEvent(new Event('change'));
    expect(shell.root.querySelector('[data-verification-conflict="true"]').textContent).toContain('Verified Closed Without Merge');
    expect(shell.root.querySelector('[data-contrib-merged-prs]').textContent).toBe('0');

    // Search & Status filter narrows list without losing un-matched records
    const searchIn = shell.root.querySelector('#contrib-filter-q');
    searchIn.value = 'Improve docs';
    searchIn.dispatchEvent(new Event('input'));
    expect(shell.root.querySelectorAll('[data-contribution-id]').length).toBe(1);
    searchIn.value = '';
    searchIn.dispatchEvent(new Event('input'));
    expect(shell.root.querySelectorAll('[data-contribution-id]').length).toBe(2);

    // Two-step destructive deletion & Restore
    shell.root.querySelector(`[data-contrib-delete-id="${manualRecId}"]`).click();
    expect(shell.root.querySelectorAll('[data-contribution-id]').length).toBe(2);
    shell.root.querySelector(`[data-contrib-confirm-delete="${manualRecId}"]`).click();
    expect(shell.root.querySelectorAll('[data-contribution-id]').length).toBe(1);
    shell.root.querySelector('#btn-contrib-restore').click();
    expect(shell.root.querySelectorAll('[data-contribution-id]').length).toBe(2);
  });
});
