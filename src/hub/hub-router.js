/**
 * Batch 2A/2C/2D Hub Route Recognition & Lifecycle Router.
 * Sole owner of Hub pathname matching (/hub, /hub/repos, /hub/issues), route SEO metadata,
 * delegated Hub route-click interception, view mounting, and active mount cleanup (unmountHub).
 */

import { mountHubDiscoverView } from './hub-discover-view.js';
import { mountHubIssuesView } from './hub-issues-view.js';
import { mountHubProgramsView } from './hub-programs-view.js';
import { mountHubProgramReposView } from './hub-programs-repos-view.js';
import { mountHubReposView } from './hub-repos-view.js';
import { mountHubShell } from './hub-shell.js';

const HUB_CANONICAL_ORIGIN = 'https://repology.vercel.app';

const HUB_ROUTE_DEFINITIONS = Object.freeze({
  '/hub': Object.freeze({
    subroute: 'discover',
    pathname: '/hub',
    code: '01 // HUB_DISCOVER',
    headline: 'OPEN SOURCE HUB // DISCOVER',
    summary:
      'Explore curated static open-source presets and jump directly to searchable Repositories or Issues.',
    seo: Object.freeze({
      title: 'HUB // DISCOVER // REPOLOGY',
      description:
        'Explore open-source GitHub repositories and beginner-friendly contribution opportunities on Repology Hub.',
      canonicalUrl: `${HUB_CANONICAL_ORIGIN}/hub`,
      ogTitle: 'REPOLOGY_HUB // DISCOVER',
      ogDescription:
        'Explore open-source GitHub repositories and beginner-friendly contribution opportunities on Repology Hub.',
    }),
  }),
  '/hub/repos': Object.freeze({
    subroute: 'repos',
    pathname: '/hub/repos',
    code: '02 // HUB_REPOSITORIES',
    headline: 'OPEN SOURCE HUB // REPOSITORIES',
    summary:
      'Search and filter active public GitHub repositories by language, topic, stars, activity, and beginner-friendly signals.',
    seo: Object.freeze({
      title: 'HUB // REPOSITORIES // REPOLOGY',
      description:
        'Search and filter active public GitHub repositories for open-source contribution on Repology Hub.',
      canonicalUrl: `${HUB_CANONICAL_ORIGIN}/hub/repos`,
      ogTitle: 'REPOLOGY_HUB // REPOSITORIES',
      ogDescription:
        'Search and filter active public GitHub repositories for open-source contribution on Repology Hub.',
    }),
  }),
  '/hub/issues': Object.freeze({
    subroute: 'issues',
    pathname: '/hub/issues',
    code: '03 // HUB_ISSUES',
    headline: 'OPEN SOURCE HUB // ISSUES',
    summary:
      'Browse open public GitHub issues by label category, language, repository, and assignee availability.',
    seo: Object.freeze({
      title: 'HUB // ISSUES // REPOLOGY',
      description:
        'Browse labeled public GitHub issues including good-first-issue and help-wanted tasks on Repology Hub.',
      canonicalUrl: `${HUB_CANONICAL_ORIGIN}/hub/issues`,
      ogTitle: 'REPOLOGY_HUB // ISSUES',
      ogDescription:
        'Browse labeled public GitHub issues including good-first-issue and help-wanted tasks on Repology Hub.',
    }),
  }),
  '/hub/programs': Object.freeze({
    subroute: 'programs',
    pathname: '/hub/programs',
    code: '04 // PROGRAMS_EXPLORER',
    headline: 'OPEN SOURCE HUB // PROGRAMS EXPLORER',
    summary:
      'Discover verified open-source mentorship programs and competitions including GSoC, GSSoC, MLH Fellowship, Season of KDE, LFX / CNCF Mentorship, FOSS United, Outreachy, and Hacktoberfest.',
    seo: Object.freeze({
      title: 'HUB // PROGRAMS // REPOLOGY',
      description:
        'Explore verified open-source mentorship programs and competitions with status badges, timelines, eligibility, official links, and repository directories.',
      canonicalUrl: `${HUB_CANONICAL_ORIGIN}/hub/programs`,
      ogTitle: 'REPOLOGY_HUB // PROGRAMS_EXPLORER',
      ogDescription:
        'Explore verified open-source mentorship programs and competitions with status badges, timelines, eligibility, official links, and repository directories.',
    }),
  }),
  '/hub/programs/repositories': Object.freeze({
    subroute: 'program-repositories',
    pathname: '/hub/programs/repositories',
    code: '05 // PROGRAM_REPOSITORIES',
    headline: 'OPEN SOURCE HUB // PROGRAM REPOSITORIES',
    summary:
      'Browse every verified repository across GSoC, GSSoC, CNCF LFX Mentorship, FOSS Hack, Outreachy, and community discovery with strict verification labels.',
    seo: Object.freeze({
      title: 'HUB // PROGRAM REPOSITORIES // REPOLOGY',
      description:
        'Filter, sort, and explore every verified repository across GSoC, GSSoC, CNCF LFX, FOSS Hack, and Outreachy with strict verification status and direct Core Analyzer inspection.',
      canonicalUrl: `${HUB_CANONICAL_ORIGIN}/hub/programs/repositories`,
      ogTitle: 'REPOLOGY_HUB // PROGRAM_REPOSITORIES',
      ogDescription:
        'Filter, sort, and explore every verified repository across GSoC, GSSoC, CNCF LFX, FOSS Hack, and Outreachy with strict verification status and direct Core Analyzer inspection.',
    }),
  }),
});

let activeCleanupFn = null;

/**
 * Normalizes a pathname by stripping trailing slashes while keeping root '/'.
 * @param {string} [pathname]
 * @returns {string}
 */
function normalizePathname(pathname) {
  const raw = typeof pathname === 'string' && pathname.length > 0 ? pathname : '/';
  return raw.replace(/\/+$/, '') || '/';
}

/**
 * Returns the canonical ordered Hub subroute tab definitions.
 */
export function getHubRouteTabs() {
  return Object.values(HUB_ROUTE_DEFINITIONS);
}

/**
 * Matches /hub, /hub/repos, /hub/issues explicitly, and maps unrecognized
 * /hub/* paths to an explicit Hub not-found state instead of Core Analyzer.
 * Preserves null return for non-Hub paths (Core Analyzer routes).
 * @param {string} [pathname]
 * @returns {object | null}
 */
export function parseHubRoute(pathname = window.location.pathname) {
  const cleanPath = normalizePathname(pathname);
  if (HUB_ROUTE_DEFINITIONS[cleanPath]) {
    return HUB_ROUTE_DEFINITIONS[cleanPath];
  }
  if (cleanPath.startsWith('/hub/')) {
    return {
      subroute: 'not-found',
      isNotFound: true,
      pathname: cleanPath,
      code: '00 // HUB_NOT_FOUND',
      headline: 'HUB // ROUTE_NOT_FOUND',
      summary: `Unrecognized Hub path "${cleanPath}". Choose Discover, Repositories, or Issues to continue inside Repology Hub.`,
      seo: {
        title: 'HUB // ROUTE_NOT_FOUND // REPOLOGY',
        description:
          'Requested Open Source Hub route does not exist on Repology. Navigate to Discover, Repositories, or Issues.',
        canonicalUrl: `${HUB_CANONICAL_ORIGIN}/hub`,
        ogTitle: 'REPOLOGY_HUB // ROUTE_NOT_FOUND',
        ogDescription:
          'Requested Open Source Hub route does not exist on Repology. Navigate to Discover, Repositories, or Issues.',
      },
    };
  }
  return null;
}

/**
 * Returns true if the pathname belongs to the /hub namespace (known or unknown /hub/*).
 * Avoids false positives on non-Hub paths such as /hubspot.
 * @param {string} [pathname]
 * @returns {boolean}
 */
export function isHubPath(pathname = window.location.pathname) {
  const cleanPath = normalizePathname(pathname);
  return cleanPath === '/hub' || cleanPath.startsWith('/hub/');
}

/**
 * Safely unmounts the active Hub view and aborts its listeners/request subscriptions.
 * Safe to invoke multiple times cleanly.
 */
export function unmountHub() {
  const cleanup = activeCleanupFn;
  activeCleanupFn = null;
  if (typeof cleanup === 'function') {
    cleanup();
  }
}

function buildNotFoundPanel(route) {
  const panel = document.createElement('div');
  panel.className = 'hub-placeholder-panel';

  const box = document.createElement('div');
  box.className = 'hub-placeholder-box';

  for (const corner of ['corner-tl', 'corner-tr', 'corner-bl', 'corner-br']) {
    const tick = document.createElement('span');
    tick.className = `corner-tick ${corner}`;
    tick.setAttribute('aria-hidden', 'true');
    box.appendChild(tick);
  }

  const row = document.createElement('div');
  row.className = 'hub-placeholder-row';

  const pathInfo = document.createElement('span');
  pathInfo.className = 'hub-placeholder-path';
  pathInfo.append('UNRECOGNIZED_PATH: ');
  const strongPath = document.createElement('strong');
  strongPath.textContent = route.pathname;
  pathInfo.append(strongPath, ' • ZERO_API_REQUESTS');

  const actions = document.createElement('div');
  actions.className = 'hub-placeholder-actions';

  const discoverLink = document.createElement('a');
  discoverLink.href = '/hub';
  discoverLink.className = 'btn btn-primary';
  discoverLink.dataset.hubLink = '/hub';
  discoverLink.textContent = 'OPEN_HUB_DISCOVER';

  const coreLink = document.createElement('a');
  coreLink.href = '/';
  coreLink.className = 'btn btn-secondary';
  coreLink.dataset.coreHomeLink = 'true';
  coreLink.textContent = '← RETURN_TO_ANALYZER';

  actions.append(discoverLink, coreLink);
  row.append(pathInfo, actions);
  box.appendChild(row);
  panel.appendChild(box);
  return panel;
}

/**
 * Mounts the active Batch 2D Hub route view inside the shared Hub shell.
 * Sole owner of delegated Hub route-click handling.
 * @param {HTMLElement} container
 * @param {object} route
 * @param {object} [options]
 * @returns {() => void} Idempotent cleanup function
 */
export function mountHubRoute(
  container,
  route,
  {
    search = '',
    historyState = null,
    restoreFocus = false,
    hubClient,
    onNavigateHub,
    onNavigateCore,
    onInspectRepo,
    onSyncHubUrl,
  } = {}
) {
  unmountHub();

  if (!container || !route) {
    return unmountHub;
  }

  const isNotFound = Boolean(route.isNotFound || route.subroute === 'not-found');
  const badges = isNotFound
    ? [
        { label: '[HUB_404 // UNKNOWN_SUBROUTE]', variant: 'badge-tag-warning' },
        { label: '[ZERO_API_REQUESTS]' },
      ]
    : [
        { label: '[PUBLIC_READ_ONLY]', variant: 'badge-tag-nominal' },
        { label: '[TOKENLESS_SEARCH]' },
      ];

  const shell = mountHubShell(container, route, {
    tabs: getHubRouteTabs(),
    eyebrow: '01 // OPEN_SOURCE_HUB // PUBLIC_READ_ONLY',
    badges,
  });

  if (isNotFound) {
    if (shell.slots.content) {
      shell.slots.content.replaceChildren(buildNotFoundPanel(route));
    }
  } else if (route.subroute === 'repos') {
    mountHubReposView(shell, {
      search,
      historyState,
      ...(hubClient ? { hubClient } : {}),
      onSyncHubUrl,
      onNavigateHub,
      onNavigateCore,
      onInspectRepo,
    });
  } else if (route.subroute === 'issues') {
    mountHubIssuesView(shell, {
      search,
      historyState,
      ...(hubClient ? { hubClient } : {}),
      onSyncHubUrl,
      onNavigateCore,
      onInspectRepo,
    });
  } else if (route.subroute === 'programs') {
    mountHubProgramsView(shell, {
      search,
      ...(hubClient ? { hubClient } : {}),
      onSyncHubUrl,
      onNavigateHub,
      onNavigateCore,
      onInspectRepo,
    });
  } else if (route.subroute === 'program-repositories') {
    mountHubProgramReposView(shell, {
      search,
      ...(hubClient ? { hubClient } : {}),
      onSyncHubUrl,
      onNavigateHub,
      onNavigateCore,
      onInspectRepo,
    });
  } else {
    mountHubDiscoverView(shell, {
      search,
      ...(hubClient ? { hubClient } : {}),
      onNavigateHub,
      onNavigateCore,
      onInspectRepo,
    });
  }

  if (restoreFocus) {
    shell.focusContent({ target: 'heading' });
  }

  const mountAbort = new AbortController();

  if (shell.root) {
    shell.root.addEventListener(
      'click',
      (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;

        const hubLink = e.target.closest('a[data-hub-link]');
        if (hubLink) {
          e.preventDefault();
          const targetPath = hubLink.getAttribute('data-hub-link');
          if (targetPath && typeof onNavigateHub === 'function') {
            onNavigateHub(targetPath);
          }
          return;
        }

        const coreLink = e.target.closest('a[data-core-home-link]');
        if (coreLink) {
          e.preventDefault();
          if (typeof onNavigateCore === 'function') {
            onNavigateCore();
          }
        }
      },
      { signal: mountAbort.signal }
    );
  }

  let cleaned = false;
  const stopMount = () => {
    if (cleaned) return;
    cleaned = true;
    mountAbort.abort();
    shell.destroy();
    if (activeCleanupFn === stopMount) {
      activeCleanupFn = null;
    }
  };
  activeCleanupFn = stopMount;

  return stopMount;
}

/**
 * Compatibility export retained for Batch 2A/2C mount lifecycle tests.
 * Delegates to `mountHubRoute`.
 */
export const mountHubPlaceholder = mountHubRoute;
