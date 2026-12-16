/**
 * Batch 2A/2C/2D Hub Route Recognition & Lifecycle Router.
 * Sole owner of Hub pathname matching (/hub, /hub/repos, /hub/issues), route SEO metadata,
 * delegated Hub route-click interception, view mounting, and active mount cleanup (unmountHub).
 */

import { mountHubBeginnerView } from './hub-beginner-view.js';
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
    code: 'Overview',
    headline: 'Open Source Hub',
    summary:
      'Start here to browse active repositories, beginner-friendly issues, and open-source mentorship programs. Nothing fetches until you click Search or Preview.',
    seo: Object.freeze({
      title: 'Open Source Hub - Repology',
      description:
        'Explore open-source GitHub repositories, beginner-friendly issues, and mentorship programs on Repology Hub.',
      canonicalUrl: `${HUB_CANONICAL_ORIGIN}/hub`,
      ogTitle: 'Open Source Hub - Repology',
      ogDescription:
        'Explore open-source GitHub repositories, beginner-friendly issues, and mentorship programs on Repology Hub.',
    }),
  }),
  '/hub/repos': Object.freeze({
    subroute: 'repos',
    pathname: '/hub/repos',
    code: 'Repositories',
    headline: 'Repositories',
    summary:
      'Search active public GitHub repositories by language, topic, stars, recent updates, and beginner-friendly signals.',
    seo: Object.freeze({
      title: 'Repositories - Open Source Hub | Repology',
      description:
        'Search and filter active public GitHub repositories for open-source contribution on Repology Hub.',
      canonicalUrl: `${HUB_CANONICAL_ORIGIN}/hub/repos`,
      ogTitle: 'Repositories - Open Source Hub | Repology',
      ogDescription:
        'Search and filter active public GitHub repositories for open-source contribution on Repology Hub.',
    }),
  }),
  '/hub/issues': Object.freeze({
    subroute: 'issues',
    pathname: '/hub/issues',
    code: 'Issues',
    headline: 'Issues',
    summary:
      'Find open GitHub issues by label (like good first issue or help wanted), language, repository, and whether someone is already assigned.',
    seo: Object.freeze({
      title: 'Issues - Open Source Hub | Repology',
      description:
        'Browse labeled public GitHub issues including good-first-issue and help-wanted tasks on Repology Hub.',
      canonicalUrl: `${HUB_CANONICAL_ORIGIN}/hub/issues`,
      ogTitle: 'Issues - Open Source Hub | Repology',
      ogDescription:
        'Browse labeled public GitHub issues including good-first-issue and help-wanted tasks on Repology Hub.',
    }),
  }),
  '/hub/programs': Object.freeze({
    subroute: 'programs',
    pathname: '/hub/programs',
    code: 'Programs',
    headline: 'Programs',
    summary:
      'Browse open-source mentorship programs and competitions (such as GSoC, GSSoC, MLH Fellowship, LFX / CNCF, Outreachy, Season of KDE, FOSS United, and Hacktoberfest) with timelines and eligibility.',
    seo: Object.freeze({
      title: 'Programs - Open Source Hub | Repology',
      description:
        'Explore open-source mentorship programs and competitions with status badges, timelines, eligibility, official links, and repository directories.',
      canonicalUrl: `${HUB_CANONICAL_ORIGIN}/hub/programs`,
      ogTitle: 'Programs - Open Source Hub | Repology',
      ogDescription:
        'Explore open-source mentorship programs and competitions with status badges, timelines, eligibility, official links, and repository directories.',
    }),
  }),
  '/hub/programs/repositories': Object.freeze({
    subroute: 'program-repositories',
    pathname: '/hub/programs/repositories',
    code: 'Program Repos',
    headline: 'Program Repositories',
    summary:
      'Browse saved repository lists tied to specific programs (unlike Repositories, which searches all of GitHub live).',
    seo: Object.freeze({
      title: 'Program Repositories - Open Source Hub | Repology',
      description:
        'Filter, sort, and explore repositories across GSoC, GSSoC, CNCF LFX, FOSS Hack, and Outreachy with clear verification labels.',
      canonicalUrl: `${HUB_CANONICAL_ORIGIN}/hub/programs/repositories`,
      ogTitle: 'Program Repositories - Open Source Hub | Repology',
      ogDescription:
        'Filter, sort, and explore repositories across GSoC, GSSoC, CNCF LFX, FOSS Hack, and Outreachy with clear verification labels.',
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
const HUB_PROGRAM_BEGINNER_ROUTE = Object.freeze({
  subroute: 'program-beginner',
  pathname: '/hub/programs/beginner',
  code: 'Beginner Guide',
  headline: 'GSoC & GSSoC Beginner-First',
  summary:
    'Find beginner-friendly GSoC and GSSoC organizations, archived project counts kept separate from verified student intake, and deterministically scored GitHub issues.',
  seo: Object.freeze({
    title: 'GSoC & GSSoC Beginner-First - Open Source Hub | Repology',
    description:
      'Discover beginner-friendly GSoC and GSSoC organizations and open GitHub issues scored deterministically without AI.',
    canonicalUrl: `${HUB_CANONICAL_ORIGIN}/hub/programs/beginner`,
    ogTitle: 'GSoC & GSSoC Beginner-First - Open Source Hub | Repology',
    ogDescription:
      'Discover beginner-friendly GSoC and GSSoC organizations and open GitHub issues scored deterministically without AI.',
  }),
});

export function parseHubRoute(pathname = window.location.pathname) {
  const cleanPath = normalizePathname(pathname);
  if (HUB_ROUTE_DEFINITIONS[cleanPath]) {
    return HUB_ROUTE_DEFINITIONS[cleanPath];
  }
  if (cleanPath === '/hub/programs/beginner') {
    return HUB_PROGRAM_BEGINNER_ROUTE;
  }
  if (cleanPath.startsWith('/hub/')) {
    return {
      subroute: 'not-found',
      isNotFound: true,
      pathname: cleanPath,
      code: 'Not found',
      headline: 'Hub page not found',
      summary: `No Open Source Hub page exists at "${cleanPath}". Choose Overview, Repositories, Issues, or Programs to continue.`,
      seo: {
        title: 'Page Not Found - Open Source Hub | Repology',
        description:
          'Requested Open Source Hub route does not exist on Repology. Navigate to Overview, Repositories, Issues, or Programs.',
        canonicalUrl: `${HUB_CANONICAL_ORIGIN}/hub`,
        ogTitle: 'Page Not Found - Open Source Hub | Repology',
        ogDescription:
          'Requested Open Source Hub route does not exist on Repology. Navigate to Overview, Repositories, Issues, or Programs.',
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
  pathInfo.append('Unknown path: ');
  const strongPath = document.createElement('strong');
  strongPath.textContent = route.pathname;
  pathInfo.append(strongPath, ' (no API request made)');

  const actions = document.createElement('div');
  actions.className = 'hub-placeholder-actions';

  const discoverLink = document.createElement('a');
  discoverLink.href = '/hub';
  discoverLink.className = 'btn btn-primary';
  discoverLink.dataset.hubLink = '/hub';
  discoverLink.textContent = 'Go to Hub Overview';

  const coreLink = document.createElement('a');
  coreLink.href = '/';
  coreLink.className = 'btn btn-secondary';
  coreLink.dataset.coreHomeLink = 'true';
  coreLink.textContent = '← Analyzer';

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
    getCachedRepoAnalysis,
    listCachedRepoAnalyses,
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
        { label: '404 · Unknown Hub route', variant: 'badge-tag-warning' },
        { label: 'No API request made' },
      ]
    : [
        { label: 'Public & Read-Only', variant: 'badge-tag-nominal' },
        { label: 'No sign-in required' },
      ];

  const shell = mountHubShell(container, route, {
    tabs: getHubRouteTabs(),
    eyebrow: 'Open Source Hub',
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
  } else if (route.subroute === 'program-beginner') {
    mountHubBeginnerView(shell, {
      search,
      ...(hubClient ? { hubClient } : {}),
      ...(typeof getCachedRepoAnalysis === 'function' ? { getCachedRepoAnalysis } : {}),
      ...(typeof listCachedRepoAnalyses === 'function' ? { listCachedRepoAnalyses } : {}),
      onSyncHubUrl,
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
