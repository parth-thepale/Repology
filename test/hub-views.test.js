import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { createHubApiClient } from '../src/hub/hub-api.js';
import { CURATED_DISCOVERY_PRESETS } from '../src/hub/hub-constants.js';
import { parseHubRoute, mountHubRoute, unmountHub } from '../src/hub/hub-router.js';
import {
  buildRepoCardProps,
  buildIssueCardProps,
  toShareableRepoUrl,
  toShareableIssueUrl,
} from '../src/hub/hub-presenters.js';

const XSS_PAYLOAD = '<img src=x onerror=alert(1)>';

function makeJsonResponse(payload, { status = 200, headers = {} } = {}) {
  const headerMap = new Map(
    Object.entries({
      'content-type': 'application/json',
      ...headers,
    }).map(([k, v]) => [k.toLowerCase(), String(v)])
  );

  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => headerMap.get(String(name).toLowerCase()) ?? null,
    },
    async json() {
      return payload;
    },
    async text() {
      return JSON.stringify(payload);
    },
  };
}

function makeSampleRepo(index = 1, overrides = {}) {
  return {
    id: 1000 + index,
    fullName: `acme/repo-${index}`,
    owner: 'acme',
    name: `repo-${index}`,
    description: `Repository description ${index}`,
    htmlUrl: `https://github.com/acme/repo-${index}`,
    primaryLanguage: 'TypeScript',
    topics: ['cli', 'tooling'],
    stargazersCount: 4200 + index,
    forksCount: 310 + index,
    openIssuesAndPrsCount: 18 + index,
    licenseSpdx: 'MIT',
    isFork: false,
    isArchived: false,
    hasIssues: true,
    pushedAt: '2026-11-20T10:00:00Z',
    updatedAt: '2026-11-21T10:00:00Z',
    signals: {
      cadence: 'ACTIVE',
      cadenceSource: 'Push within 30d',
      hasBeginnerIssueFilterMatch: index % 2 === 1,
    },
    ...overrides,
  };
}

function makeSampleIssue(index = 1, overrides = {}) {
  const repoOverrides = overrides.repository || {};
  const { repository: _ignoredRepo, ...restOverrides } = overrides;
  return {
    id: 5000 + index,
    number: 100 + index,
    title: `Improve accessibility contrast ${index}`,
    htmlUrl: `https://github.com/acme/widget/issues/${100 + index}`,
    state: 'open',
    isUnassigned: true,
    commentsCount: 4 + index,
    createdAt: '2026-11-10T09:00:00Z',
    updatedAt: '2026-11-22T09:00:00Z',
    labels: [
      { name: 'good first issue', color: '#7057ff' },
      { name: 'documentation', color: '#0075ca' },
    ],
    repository: {
      fullName: 'acme/widget',
      owner: 'acme',
      name: 'widget',
      htmlUrl: 'https://github.com/acme/widget',
      primaryLanguage: null,
      stargazersCount: null,
      pushedAt: null,
      isArchived: null,
      licenseSpdx: null,
      ...repoOverrides,
    },
    provenance: {
      categoryLabeling: 'GitHub-labeled',
      difficultyEstimate: 'Unverified',
      repoCadenceSource: 'Unavailable in REST search',
    },
    ...restOverrides,
  };
}

function makeReposEnvelope({
  items = [makeSampleRepo(1)],
  meta = {},
  stale = false,
  degraded = false,
} = {}) {
  return {
    ok: true,
    items,
    stale,
    degraded,
    meta: {
      page: 1,
      perPage: 20,
      totalCount: items.length,
      cappedTotalCount: Math.min(items.length, 1000),
      incompleteResults: false,
      hasPrevPage: false,
      hasNextPage: false,
      generatedAt: '2026-11-25T12:00:00Z',
      ...meta,
    },
  };
}

function makeIssuesEnvelope({
  items = [makeSampleIssue(1)],
  meta = {},
  stale = false,
  degraded = false,
} = {}) {
  return {
    ok: true,
    items,
    stale,
    degraded,
    meta: {
      perPage: 20,
      totalCount: items.length,
      startCursor: null,
      endCursor: null,
      hasPreviousPage: false,
      hasNextPage: false,
      generatedAt: '2026-11-25T12:00:00Z',
      ...meta,
    },
  };
}

async function flushAsync() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('Batch 2D Hub Views — Discover, Repositories, Issues & Presenters', () => {
  let container;

  beforeEach(() => {
    document.body.innerHTML = '';
    container = document.createElement('main');
    document.body.appendChild(container);
    vi.restoreAllMocks();
  });

  afterEach(() => {
    unmountHub();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  describe('Zero-fetch idle defaults & Hub 404 isolation', () => {
    it('triggers zero API calls across bare /hub, /hub/repos, /hub/issues, tab navigation, and /hub/* 404', () => {
      const fetchMock = vi.fn();
      const client = createHubApiClient({ fetchImpl: fetchMock });

      for (const pathName of ['/hub', '/hub/repos', '/hub/issues', '/hub/not-a-real-view']) {
        mountHubRoute(container, parseHubRoute(pathName), {
          search: '',
          historyState: null,
          hubClient: client,
          onNavigateHub: vi.fn(),
          onNavigateCore: vi.fn(),
        });
      }

      expect(fetchMock).not.toHaveBeenCalled();
      expect(container.textContent).toContain('UNRECOGNIZED_PATH');
      expect(container.querySelector('[data-hub-link="/hub"]')).not.toBeNull();
      expect(container.querySelector('[data-core-home-link="true"]')).not.toBeNull();
    });
  });

  describe('Discover View (/hub)', () => {
    it('renders gateway cards + all 5 curated presets cleanly with zero auto-fetch', () => {
      const fetchMock = vi.fn();
      const client = createHubApiClient({ fetchImpl: fetchMock });
      const navHub = vi.fn();

      mountHubRoute(container, parseHubRoute('/hub'), {
        hubClient: client,
        onNavigateHub: navHub,
        onNavigateCore: vi.fn(),
      });

      expect(fetchMock).not.toHaveBeenCalled();

      // Gateway CTAs & OPEN_FULL_VIEW are native internal anchors with data-hub-link (no target="_blank")
      const gatewaySection = container.querySelector('section[aria-label="Hub directories"]');
      const openReposAnchor = gatewaySection.querySelector('a[href="/hub/repos"][data-hub-link="/hub/repos"]');
      const openIssuesAnchor = gatewaySection.querySelector('a[href="/hub/issues"][data-hub-link="/hub/issues"]');
      expect(openReposAnchor).not.toBeNull();
      expect(openReposAnchor.textContent).toContain('OPEN_REPOSITORIES');
      expect(openReposAnchor.hasAttribute('target')).toBe(false);
      expect(openIssuesAnchor).not.toBeNull();
      expect(openIssuesAnchor.textContent).toContain('OPEN_ISSUES');
      expect(openIssuesAnchor.hasAttribute('target')).toBe(false);

      for (const preset of CURATED_DISCOVERY_PRESETS) {
        expect(container.textContent).toContain(preset.label);
      }
      expect(container.querySelectorAll('button[aria-label^="Preview "]').length).toBe(
        CURATED_DISCOVERY_PRESETS.length
      );
      const fullViewAnchors = container.querySelectorAll('a[aria-label$=" in full view"]');
      expect(fullViewAnchors.length).toBe(CURATED_DISCOVERY_PRESETS.length);
      for (const anchor of fullViewAnchors) {
        expect(anchor.getAttribute('href')).toMatch(/^\/hub\/(repos|issues)\?/);
        expect(anchor.getAttribute('data-hub-link')).toBe(anchor.getAttribute('href'));
        expect(anchor.hasAttribute('target')).toBe(false);
      }

      // Ctrl/Cmd/middle clicks must let browser open link natively; unmodified left-click uses SPA nav
      for (const [targetAnchor, init] of [
        [openReposAnchor, { ctrlKey: true }],
        [fullViewAnchors[0], { metaKey: true }],
        [openIssuesAnchor, { button: 1 }],
      ]) {
        let sawUnpreventedBubble = false;
        container.addEventListener(
          'click',
          (ev) => {
            sawUnpreventedBubble = !ev.defaultPrevented;
            ev.preventDefault();
          },
          { once: true }
        );
        targetAnchor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
        expect(sawUnpreventedBubble).toBe(true);
      }
      expect(navHub).not.toHaveBeenCalled();

      openReposAnchor.click();
      fullViewAnchors[0].click();
      expect(navHub).toHaveBeenNthCalledWith(1, '/hub/repos');
      expect(navHub).toHaveBeenNthCalledWith(2, fullViewAnchors[0].getAttribute('data-hub-link'));
      expect(container.textContent).toContain('SELECT A PRESET ABOVE TO PREVIEW');
    });

    it('fetches repo preset preview (max 6 cards), exposes shareable View All link, and clears back to idle', async () => {
      const eightRepos = Array.from({ length: 8 }, (_, idx) => makeSampleRepo(idx + 1));
      const fetchMock = vi.fn(async () =>
        makeJsonResponse(makeReposEnvelope({ items: eightRepos, meta: { totalCount: 8 } }))
      );
      const client = createHubApiClient({ fetchImpl: fetchMock });
      const navHub = vi.fn();

      mountHubRoute(container, parseHubRoute('/hub'), {
        hubClient: client,
        onNavigateHub: navHub,
        onNavigateCore: vi.fn(),
        onInspectRepo: vi.fn(),
      });

      const firstPresetBtn = container.querySelector('button[aria-label^="Preview "]');
      expect(firstPresetBtn).not.toBeNull();
      firstPresetBtn.click();

      await flushAsync();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toContain('/api/hub/repos');

      const previewList = container.querySelector('[aria-label$="preview results"]');
      expect(previewList).not.toBeNull();
      expect(previewList.querySelectorAll('.hub-card').length).toBe(6);

      const viewAllLink = container.querySelector('.hub-section-head a[data-hub-link]');
      expect(viewAllLink).not.toBeNull();
      expect(viewAllLink.getAttribute('data-hub-link')).toContain('/hub/repos?');
      viewAllLink.click();
      expect(navHub).toHaveBeenCalledWith(viewAllLink.getAttribute('data-hub-link'));

      const clearBtn = [...container.querySelectorAll('button')].find(
        (b) => b.textContent === 'CLEAR_PREVIEW'
      );
      expect(clearBtn).not.toBeNull();
      clearBtn.click();
      expect(container.textContent).toContain('SELECT A PRESET ABOVE TO PREVIEW');
    });

    it('previews issue presets and handles stale fallback & cooldown banners cleanly', async () => {
      const issuePreset = CURATED_DISCOVERY_PRESETS.find((p) => p.target === 'issues');
      const inspectRepo = vi.fn();
      const navHub = vi.fn();

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          makeJsonResponse(
            makeIssuesEnvelope({
              items: [makeSampleIssue(1)],
              stale: true,
              degraded: true,
            })
          )
        )
        .mockResolvedValueOnce(
          makeJsonResponse(
            {
              ok: false,
              error: {
                code: 'RATE_LIMITED',
                message: 'GitHub Search quota exhausted.',
                retryAfterSeconds: 45,
              },
            },
            { status: 429, headers: { 'Retry-After': '45' } }
          )
        );

      const client = createHubApiClient({ fetchImpl: fetchMock, nowFn: () => 10_000 });
      mountHubRoute(container, parseHubRoute('/hub'), {
        hubClient: client,
        onNavigateHub: navHub,
        onInspectRepo: inspectRepo,
      });

      const issueBtn = container.querySelector(`button[aria-label="Preview ${issuePreset.label}"]`);
      expect(issueBtn).not.toBeNull();
      issueBtn.click();
      await flushAsync();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toContain('/api/hub/issues');
      expect(container.textContent).toContain('#101');

      const inspectBtn = [...container.querySelectorAll('button')].find(
        (b) => b.textContent === 'INSPECT_REPO'
      );
      inspectBtn.click();
      expect(inspectRepo).toHaveBeenCalledWith('acme/widget');

      // Refresh triggers 429 cooldown without wiping existing preview
      const refreshBtn = [...container.querySelectorAll('button')].find((b) =>
        b.textContent.includes('REFRESH')
      );
      if (refreshBtn) {
        refreshBtn.click();
        await flushAsync();
        expect(container.textContent).toContain('#101');
        expect(container.querySelector('.hub-state-banner')?.textContent).toMatch(/45s|RATE|COOLDOWN/i);
      }
    });
  });

  describe('Repositories View (/hub/repos)', () => {
    it('keeps dropdown, sort, perPage, and chip edits draft-only with smart keyword transitions', async () => {
      const fetchMock = vi.fn(async () => makeJsonResponse(makeReposEnvelope()));
      const syncUrl = vi.fn();
      const client = createHubApiClient({ fetchImpl: fetchMock });

      mountHubRoute(container, parseHubRoute('/hub/repos'), {
        hubClient: client,
        onSyncHubUrl: syncUrl,
        onNavigateHub: vi.fn(),
        onInspectRepo: vi.fn(),
      });

      expect(fetchMock).not.toHaveBeenCalled();

      const langSelect = container.querySelector('select[name="language"]');
      const sortSelect = container.querySelector('select[name="sort"]');
      const perPageSelect = container.querySelector('select[name="perPage"]');
      const starsSelect = container.querySelector('select[name="minStars"]');
      const activitySelect = container.querySelector('select[name="activity"]');
      const searchInput = container.querySelector('#hub-search-input');

      expect(sortSelect.value).toBe('stars');
      expect(starsSelect.value).toBe('100');
      expect(activitySelect.value).toBe('90d');

      // Draft control changes do NOT trigger fetch
      langSelect.value = 'TypeScript';
      langSelect.dispatchEvent(new Event('change', { bubbles: true }));
      perPageSelect.value = '10';
      perPageSelect.dispatchEvent(new Event('change', { bubbles: true }));
      expect(fetchMock).not.toHaveBeenCalled();

      // Transition from empty keyword -> keyword shifts unmodified defaults to best-match / 0 / any
      searchInput.value = 'vite';
      sortSelect.dispatchEvent(new Event('change', { bubbles: true }));
      expect(sortSelect.value).toBe('best-match');
      expect(starsSelect.value).toBe('0');
      expect(activitySelect.value).toBe('any');

      // Explicit custom stars override must survive keyword change
      starsSelect.value = '1000';
      starsSelect.dispatchEvent(new Event('change', { bubbles: true }));
      searchInput.value = 'vitest';
      langSelect.dispatchEvent(new Event('change', { bubbles: true }));
      expect(starsSelect.value).toBe('1000');

      expect(fetchMock).not.toHaveBeenCalled();

      // Explicit submit triggers syncUrl + single fetch
      const form = container.querySelector('#hub-repos-filter-form');
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await flushAsync();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(syncUrl).toHaveBeenCalledTimes(1);
      const syncedUrl = syncUrl.mock.calls[0][0];
      expect(syncedUrl).toContain('/hub/repos?');
      expect(syncedUrl).toContain('q=vitest');
      expect(syncedUrl).toContain('language=TypeScript');
      expect(syncedUrl).toContain('minStars=1000');
      expect(syncedUrl).toContain('perPage=10');

      // Reset returns to idle with 0 additional fetches
      const resetBtn = form.querySelector('.hub-filter-actions button[type="button"]');
      expect(resetBtn).not.toBeNull();
      resetBtn.click();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(syncUrl).toHaveBeenLastCalledWith('/hub/repos', { state: { hubSearched: false } });
      expect(container.textContent).toContain('SEARCH PUBLIC GITHUB REPOSITORIES');
    });

    it('blocks overly long keyword locally via getRepoInputHints and focuses #hub-search-input', () => {
      const fetchMock = vi.fn();
      const client = createHubApiClient({ fetchImpl: fetchMock });

      mountHubRoute(container, parseHubRoute('/hub/repos'), {
        hubClient: client,
      });

      const searchInput = container.querySelector('#hub-search-input');
      searchInput.value = 'x'.repeat(121);
      container
        .querySelector('#hub-repos-filter-form')
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

      expect(fetchMock).not.toHaveBeenCalled();
      expect(searchInput.getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(searchInput);
      expect(container.querySelector('#hub-live-region').textContent).toMatch(/120/);
    });

    it('restores query params directly from URL without relying on history.state, handles 1000-cap + incompleteResults + pagination + analyzer handoff', async () => {
      const page1Items = [makeSampleRepo(1), makeSampleRepo(2)];
      const page2Items = [makeSampleRepo(3)];

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          makeJsonResponse(
            makeReposEnvelope({
              items: page1Items,
              meta: {
                page: 1,
                perPage: 10,
                totalCount: 5400,
                cappedTotalCount: 1000,
                incompleteResults: true,
                hasPrevPage: false,
                hasNextPage: true,
              },
            })
          )
        )
        .mockResolvedValueOnce(
          makeJsonResponse(
            makeReposEnvelope({
              items: page2Items,
              meta: {
                page: 2,
                perPage: 10,
                totalCount: 5400,
                cappedTotalCount: 1000,
                incompleteResults: false,
                hasPrevPage: true,
                hasNextPage: true,
              },
            })
          )
        );

      const syncUrl = vi.fn();
      const inspectRepo = vi.fn();
      const navHub = vi.fn();
      const client = createHubApiClient({ fetchImpl: fetchMock });

      // Direct URL boot with explicit params & historyState === null (refresh / pasted URL)
      mountHubRoute(container, parseHubRoute('/hub/repos'), {
        search: '?page=1&language=TypeScript&perPage=10',
        historyState: null,
        hubClient: client,
        onSyncHubUrl: syncUrl,
        onInspectRepo: inspectRepo,
        onNavigateHub: navHub,
      });

      await flushAsync();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toContain('language=TypeScript');
      expect(fetchMock.mock.calls[0][0]).toContain('perPage=10');

      // Renders cards + incompleteResults banner + 1000 cap disclosure
      expect(container.textContent).toContain('acme/repo-1');
      expect(container.textContent).toContain('1,000');
      expect(container.textContent).toContain('5,400');
      expect(container.textContent).toMatch(/incomplete/i);

      // Card actions: Inspect in Analyzer & Find Issues
      const inspectBtn = container.querySelector('button[aria-label="Inspect acme/repo-1 in Core Analyzer"]');
      inspectBtn.click();
      expect(inspectRepo).toHaveBeenCalledWith('acme/repo-1');

      const findIssuesBtn = container.querySelector('button[aria-label="Find open issues in acme/repo-1"]');
      findIssuesBtn.click();
      expect(navHub).toHaveBeenCalledWith('/hub/issues?repo=acme%2Frepo-1');

      // Paginate Next -> syncs page=2, fetches page 2, focuses #hub-results-heading
      const nextBtn = container.querySelector('button[data-pagination-dir="next"]');
      expect(nextBtn.disabled).toBe(false);
      nextBtn.click();
      await flushAsync();

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][0]).toContain('page=2');
      expect(syncUrl).toHaveBeenLastCalledWith(
        expect.stringContaining('page=2'),
        { state: { hubSearched: true } }
      );
      expect(container.textContent).toContain('acme/repo-3');
      expect(document.activeElement).toBe(container.querySelector('#hub-results-heading'));
    });

    it('restores bare default search when URL explicitly carries ?page=1 without history.state', async () => {
      const fetchMock = vi.fn(async () => makeJsonResponse(makeReposEnvelope()));
      const client = createHubApiClient({ fetchImpl: fetchMock });

      const shareUrl = toShareableRepoUrl({ q: '', page: 1 });
      expect(shareUrl).toBe('/hub/repos?page=1');

      mountHubRoute(container, parseHubRoute('/hub/repos'), {
        search: '?page=1',
        historyState: null,
        hubClient: client,
      });

      await flushAsync();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain('acme/repo-1');
    });
  });

  describe('Issues View (/hub/issues)', () => {
    it('validates invalid owner/repo locally, discloses REST provenance, omits null enrichment without fabricating values, and preserves verbatim cursors (rest_page_1)', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          makeJsonResponse(
            makeIssuesEnvelope({
              items: [makeSampleIssue(1)],
              meta: {
                perPage: 20,
                totalCount: 2400,
                startCursor: null,
                endCursor: 'rest_page_2',
                hasPreviousPage: false,
                hasNextPage: true,
              },
            })
          )
        )
        .mockResolvedValueOnce(
          makeJsonResponse(
            makeIssuesEnvelope({
              items: [makeSampleIssue(2)],
              meta: {
                perPage: 20,
                totalCount: 2400,
                startCursor: 'rest_page_1',
                endCursor: null,
                hasPreviousPage: true,
                hasNextPage: false,
              },
            })
          )
        );

      const syncUrl = vi.fn();
      const client = createHubApiClient({ fetchImpl: fetchMock });

      mountHubRoute(container, parseHubRoute('/hub/issues'), {
        hubClient: client,
        onSyncHubUrl: syncUrl,
        onInspectRepo: vi.fn(),
      });

      // Idle provenance strip visible, 0 fetches
      expect(fetchMock).not.toHaveBeenCalled();
      expect(container.textContent).toContain('[REST_ISSUE_SEARCH // NO_N+1_HYDRATION]');

      // Invalid repo slug blocks submit locally
      const repoInput = container.querySelector('input[name="repo"]');
      repoInput.value = 'invalid-repo-slug';
      const form = container.querySelector('#hub-issues-filter-form');
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      expect(fetchMock).not.toHaveBeenCalled();
      expect(repoInput.getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(repoInput);

      // Valid submission fetches page 1
      repoInput.value = 'acme/widget';
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await flushAsync();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toContain('repo=acme%2Fwidget');

      // Null repo enrichment renders '—' rather than 0 or fabricated values
      const cardText = container.querySelector('.hub-card').textContent;
      expect(cardText).toContain('REPO_STARS');
      expect(cardText).toContain('REPO_LANG');
      expect(cardText).toContain('—');
      expect(cardText.toLowerCase()).toContain('unavailable in rest search');

      // Cursor Next -> preserves 'rest_page_2' verbatim
      const nextBtn = container.querySelector('button[data-pagination-dir="next"]');
      nextBtn.click();
      await flushAsync();

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][0]).toContain('cursor=rest_page_2');
      expect(syncUrl).toHaveBeenLastCalledWith(
        expect.stringContaining('cursor=rest_page_2'),
        { state: { hubSearched: true } }
      );

      // At 1000-result ceiling (endCursor null, hasNextPage false), Next is disabled and window disclosure shown
      const nextAfterLast = container.querySelector('button[data-pagination-dir="next"]');
      expect(nextAfterLast.disabled).toBe(true);
      expect(container.querySelector('.hub-pagination-cap').textContent).toContain('1,000-result window');

      // Previous must pass verbatim 'rest_page_1' cursor!
      const prevBtn = container.querySelector('button[data-pagination-dir="prev"]');
      expect(prevBtn.disabled).toBe(false);
      prevBtn.click();
      await flushAsync();

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fetchMock.mock.calls[2][0]).toContain('cursor=rest_page_1');
      expect(syncUrl).toHaveBeenLastCalledWith(
        expect.stringContaining('cursor=rest_page_1'),
        { state: { hubSearched: true } }
      );
    });

    it('supports FILTER_THIS_REPO action and toShareableIssueUrl restores default search URL cleanly', async () => {
      const shareUrl = toShareableIssueUrl({ category: 'good-first-issue' });
      expect(shareUrl).toBe('/hub/issues?category=good-first-issue');

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          makeJsonResponse(makeIssuesEnvelope({ items: [makeSampleIssue(1)] }))
        )
        .mockResolvedValueOnce(
          makeJsonResponse(
            makeIssuesEnvelope({
              items: [makeSampleIssue(9, { repository: { fullName: 'other/lib' } })],
            })
          )
        );
      const client = createHubApiClient({ fetchImpl: fetchMock });

      mountHubRoute(container, parseHubRoute('/hub/issues'), {
        search: '?category=good-first-issue',
        historyState: null,
        hubClient: client,
      });

      await flushAsync();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const filterRepoBtn = container.querySelector('button[aria-label="Filter issues to acme/widget"]');
      expect(filterRepoBtn).not.toBeNull();
      filterRepoBtn.click();
      await flushAsync();

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][0]).toContain('repo=acme%2Fwidget');
      expect(container.querySelector('input[name="repo"]').value).toBe('acme/widget');
    });
  });

  describe('Presenter safety — XSS, PR exclusion & javascript: links', () => {
    it('excludes pull requests, blocks private repos, neutralizes javascript: hrefs, and renders XSS strings safely as text', () => {
      expect(buildIssueCardProps({ ...makeSampleIssue(1), pull_request: { url: 'https://x' } })).toBeNull();
      expect(buildIssueCardProps(makeSampleIssue(1, { repository: { private: true } }))).toBeNull();
      expect(buildRepoCardProps(makeSampleRepo(1, { private: true }))).toBeNull();

      const xssIssueProps = buildIssueCardProps(
        makeSampleIssue(7, {
          title: XSS_PAYLOAD,
          htmlUrl: 'javascript:alert(1)',
          labels: [{ name: XSS_PAYLOAD, color: 'notacolor' }],
          repository: { fullName: `evil/${XSS_PAYLOAD}` },
        }),
        { onInspectRepo: vi.fn() }
      );

      expect(xssIssueProps).not.toBeNull();
      expect(xssIssueProps.title).toContain(XSS_PAYLOAD);

      const xssRepoProps = buildRepoCardProps(
        makeSampleRepo(7, {
          description: XSS_PAYLOAD,
          htmlUrl: 'javascript:alert(1)',
          topics: [XSS_PAYLOAD],
        }),
        { onInspectRepo: vi.fn() }
      );
      expect(xssRepoProps).not.toBeNull();

      // Render through full hub-cards pipeline to assert zero HTML injection
      const client = createHubApiClient({
        fetchImpl: vi.fn(async () =>
          makeJsonResponse(
            makeIssuesEnvelope({
              items: [
                makeSampleIssue(7, {
                  title: XSS_PAYLOAD,
                  htmlUrl: 'javascript:alert(1)',
                  labels: [{ name: XSS_PAYLOAD, color: 'bad' }],
                }),
              ],
            })
          )
        ),
      });

      return (async () => {
        mountHubRoute(container, parseHubRoute('/hub/issues'), {
          search: '?category=good-first-issue',
          hubClient: client,
          onInspectRepo: vi.fn(),
        });
        await flushAsync();

        expect(container.querySelectorAll('img').length).toBe(0);
        expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
        expect(container.textContent).toContain(XSS_PAYLOAD);
      })();
    });
  });

  describe('Lifecycle, scoped cancellation, cooldown & accessibility', () => {
    it('unmounting a view aborts only its own request without cancelling an unrelated subscriber sharing the client', async () => {
      let rejectRepos;
      let resolveIssues;

      const fetchMock = vi.fn((url, init) => {
        if (url.includes('/api/hub/repos')) {
          return new Promise((_resolve, reject) => {
            rejectRepos = reject;
            init.signal.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'));
            });
          });
        }
        return new Promise((resolve) => {
          resolveIssues = () => resolve(makeJsonResponse(makeIssuesEnvelope()));
        });
      });

      const client = createHubApiClient({ fetchImpl: fetchMock });

      // Unrelated concurrent subscriber
      const unrelatedPromise = client.fetchIssues(
        { category: 'good-first-issue' },
        { lane: 'external-lane' }
      );

      // Mount /hub/repos search
      mountHubRoute(container, parseHubRoute('/hub/repos'), {
        search: '?q=react',
        hubClient: client,
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Unmount /hub/repos immediately
      unmountHub();

      // Now resolve the unrelated subscriber; it MUST succeed and not be aborted
      resolveIssues();
      const unrelatedResult = await unrelatedPromise;
      expect(unrelatedResult.ok).toBe(true);
      expect(unrelatedResult.aborted).toBe(false);
      expect(rejectRepos).toBeDefined();
    });

    it('drops superseded slow responses and prevents late DOM mutations after unmount', async () => {
      let resolveSlow;
      let callCount = 0;

      const fetchMock = vi.fn((_url, init) => {
        callCount += 1;
        if (callCount === 1) {
          return new Promise((resolve, reject) => {
            resolveSlow = () => resolve(makeJsonResponse(makeReposEnvelope({ items: [makeSampleRepo(99)] })));
            init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          });
        }
        return Promise.resolve(makeJsonResponse(makeIssuesEnvelope({ items: [makeSampleIssue(2)] })));
      });

      const client = createHubApiClient({ fetchImpl: fetchMock });
      mountHubRoute(container, parseHubRoute('/hub'), {
        hubClient: client,
      });

      const repoPresetBtn = container.querySelector('button[aria-label^="Preview "]');
      const issuePreset = CURATED_DISCOVERY_PRESETS.find((p) => p.target === 'issues');
      const issuePresetBtn = container.querySelector(`button[aria-label="Preview ${issuePreset.label}"]`);

      // Trigger slow repo preset preview, then supersede immediately with fast issue preset preview
      repoPresetBtn.click();
      issuePresetBtn.click();

      await flushAsync();
      expect(container.textContent).toContain('#102');
      expect(container.textContent).not.toContain('acme/repo-99');

      // Resolving superseded response must never overwrite newer view/results
      resolveSlow?.();
      await flushAsync();
      expect(container.textContent).not.toContain('acme/repo-99');
    });

    it('renders rate-limit state without auto-retrying after cooldown elapses and preserves single-source live announcements', async () => {
      vi.useFakeTimers();

      const fetchMock = vi.fn(async () =>
        makeJsonResponse(
          {
            ok: false,
            error: {
              code: 'RATE_LIMITED',
              message: 'GitHub Search API cooldown active.',
              retryAfterSeconds: 30,
            },
          },
          { status: 429, headers: { 'Retry-After': '30' } }
        )
      );

      const client = createHubApiClient({ fetchImpl: fetchMock, nowFn: () => Date.now() });
      mountHubRoute(container, parseHubRoute('/hub/repos'), {
        search: '?q=svelte',
        hubClient: client,
        onNavigateCore: vi.fn(),
      });

      // Settle async microtasks without advancing cooldown duration
      await vi.advanceTimersByTimeAsync(10);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const alerts = container.querySelectorAll('[role="alert"]');
      expect(alerts.length).toBe(1);
      expect(alerts[0].textContent).toMatch(/30s|RATE|COOLDOWN/i);

      // Only one shell live region; not nested inside alert
      const liveRegions = container.querySelectorAll('[aria-live]');
      expect(liveRegions.length).toBe(1);
      expect(liveRegions[0].id).toBe('hub-live-region');

      // Advancing past 30s cooldown MUST NOT auto-retry
      await vi.advanceTimersByTimeAsync(35_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('Batch 2D.1 — History state vs URL source of truth', () => {
    it('keeps bare /hub/repos idle with zero requests even when historyState.hubSearched is true', () => {
      const fetchMock = vi.fn();
      const client = createHubApiClient({ fetchImpl: fetchMock });

      mountHubRoute(container, parseHubRoute('/hub/repos'), {
        search: '',
        historyState: { hubSubroute: 'repos', hubSearched: true },
        hubClient: client,
      });

      expect(fetchMock).not.toHaveBeenCalled();
      expect(container.textContent).toContain('[REPOSITORIES // ZERO_AUTO_FETCH]');
    });

    it('keeps bare /hub/issues idle with zero requests even when historyState.hubSearched is true', () => {
      const fetchMock = vi.fn();
      const client = createHubApiClient({ fetchImpl: fetchMock });

      mountHubRoute(container, parseHubRoute('/hub/issues'), {
        search: '',
        historyState: { hubSubroute: 'issues', hubSearched: true },
        hubClient: client,
      });

      expect(fetchMock).not.toHaveBeenCalled();
      expect(container.textContent).toContain('[ISSUES // ZERO_AUTO_FETCH]');
    });

    it('uses URL over conflicting historyState on explicit repository query and triggers exactly one request', async () => {
      const fetchMock = vi.fn(async () => makeJsonResponse(makeReposEnvelope({ items: [makeSampleRepo(5)] })));
      const client = createHubApiClient({ fetchImpl: fetchMock });

      mountHubRoute(container, parseHubRoute('/hub/repos'), {
        search: '?language=Python&perPage=10',
        historyState: {
          hubSubroute: 'repos',
          hubSearched: true,
          q: 'stale-query',
          language: 'Rust',
          perPage: 30,
          page: 4,
        },
        hubClient: client,
      });

      await flushAsync();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe('/api/hub/repos?language=Python&perPage=10');
      expect(container.querySelector('select[name="language"]').value).toBe('Python');
      expect(container.querySelector('select[name="perPage"]').value).toBe('10');
      expect(container.querySelector('#hub-search-input').value).toBe('');
      expect(container.textContent).toContain('acme/repo-5');
    });

    it('uses URL over conflicting historyState on explicit issue query and triggers exactly one request', async () => {
      const fetchMock = vi.fn(async () => makeJsonResponse(makeIssuesEnvelope({ items: [makeSampleIssue(8)] })));
      const client = createHubApiClient({ fetchImpl: fetchMock });

      mountHubRoute(container, parseHubRoute('/hub/issues'), {
        search: '?category=bug&perPage=10',
        historyState: {
          hubSubroute: 'issues',
          hubSearched: true,
          category: 'documentation',
          q: 'stale-query',
          repo: 'stale/repo',
          perPage: 25,
          cursor: 'rest_page_9',
        },
        hubClient: client,
      });

      await flushAsync();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe('/api/hub/issues?category=bug&perPage=10');
      expect(fetchMock.mock.calls[0][0]).not.toContain('cursor=');
      expect(container.querySelector('select[name="category"]').value).toBe('bug');
      expect(container.querySelector('select[name="perPage"]').value).toBe('10');
      expect(container.querySelector('#hub-search-input').value).toBe('');
      expect(container.querySelector('input[name="repo"]').value).toBe('');
      expect(container.textContent).toContain('#108');
    });

    it('stays at zero requests after RESET followed by simulated page refresh on both /hub/repos and /hub/issues', async () => {
      const fetchMock = vi.fn(async (url) =>
        url.includes('/api/hub/issues')
          ? makeJsonResponse(makeIssuesEnvelope())
          : makeJsonResponse(makeReposEnvelope())
      );
      const client = createHubApiClient({ fetchImpl: fetchMock });

      // Repos: search -> reset -> fresh mount on reset URL/state
      let syncedRepoUrl = '/hub/repos';
      let syncedRepoState = null;
      mountHubRoute(container, parseHubRoute('/hub/repos'), {
        hubClient: client,
        onSyncHubUrl: (nextUrl, opts) => {
          syncedRepoUrl = nextUrl;
          syncedRepoState = opts?.state ?? null;
        },
      });
      container.querySelector('#hub-search-input').value = 'vite';
      container
        .querySelector('#hub-repos-filter-form')
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await flushAsync();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      container.querySelector('.hub-filter-actions button[type="button"]').click();
      expect(syncedRepoUrl).toBe('/hub/repos');
      expect(syncedRepoState).toEqual({ hubSearched: false });

      unmountHub();
      mountHubRoute(container, parseHubRoute(syncedRepoUrl), {
        search: '',
        historyState: syncedRepoState,
        hubClient: createHubApiClient({ fetchImpl: fetchMock }),
      });
      await flushAsync();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain('[REPOSITORIES // ZERO_AUTO_FETCH]');

      // Issues: search -> reset -> fresh mount on reset URL/state
      let syncedIssueUrl = '/hub/issues';
      let syncedIssueState = null;
      mountHubRoute(container, parseHubRoute('/hub/issues'), {
        hubClient: client,
        onSyncHubUrl: (nextUrl, opts) => {
          syncedIssueUrl = nextUrl;
          syncedIssueState = opts?.state ?? null;
        },
      });
      container
        .querySelector('#hub-issues-filter-form')
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await flushAsync();
      expect(fetchMock).toHaveBeenCalledTimes(2);

      container.querySelector('.hub-filter-actions button[type="button"]').click();
      expect(syncedIssueUrl).toBe('/hub/issues');
      expect(syncedIssueState).toEqual({ hubSearched: false });

      unmountHub();
      mountHubRoute(container, parseHubRoute(syncedIssueUrl), {
        search: '',
        historyState: syncedIssueState,
        hubClient: createHubApiClient({ fetchImpl: fetchMock }),
      });
      await flushAsync();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(container.textContent).toContain('[ISSUES // ZERO_AUTO_FETCH]');
    });
  });
});
