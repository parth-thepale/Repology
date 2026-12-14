/**
 * Batch 2C Shared Hub Page Shell.
 * Pure structural layout shell providing subroute switchboard tabs, named content slots,
 * targeted live-region announcements, busy state, focus helper, and idempotent cleanup.
 * Does NOT own route-click navigation (owned exclusively by hub-router.js) and issues zero API calls.
 */

const activeShellByContainer = new WeakMap();

/**
 * Creates a bracketed badge span safely via textContent.
 * @param {string} label
 * @param {string} [variantClass='']
 * @returns {HTMLSpanElement}
 */
function createHeaderBadge(label, variantClass = '') {
  const span = document.createElement('span');
  span.className = variantClass ? `badge-tag ${variantClass}` : 'badge-tag';
  span.textContent = label;
  return span;
}

/**
 * Mounts the shared Hub page shell into `container` (replacing its children cleanly).
 * Automatically destroys any prior shell mounted in the same container without removing
 * listeners attached directly to `container` or owned by `hub-router.js`.
 *
 * @param {HTMLElement} container
 * @param {object} route
 * @param {object} [options]
 * @param {Array<object>} [options.tabs=[]]
 * @param {string} [options.eyebrow='01 // OPEN_SOURCE_HUB']
 * @param {Array<{ label: string, variant?: string }>} [options.badges=[]]
 * @returns {object}
 */
export function mountHubShell(
  container,
  route,
  { tabs = [], eyebrow = '01 // OPEN_SOURCE_HUB', badges = [] } = {}
) {
  if (!container || !route) {
    return {
      root: null,
      slots: { headerActions: null, toolbar: null, banner: null, content: null, pagination: null },
      announce: () => {},
      setBusy: () => {},
      focusContent: () => {},
      registerCleanup: () => () => {},
      destroy: () => {},
    };
  }

  const prevShell = activeShellByContainer.get(container);
  if (prevShell && typeof prevShell.destroy === 'function') {
    prevShell.destroy();
  }

  const shellAbort = new AbortController();
  const cleanupCallbacks = new Set();
  let destroyed = false;

  const root = document.createElement('div');
  root.className = 'landing-console hub-shell';
  root.dataset.hubShell = 'true';
  root.dataset.hubSubroute = String(route.subroute || 'discover');
  if (route.isNotFound) {
    root.dataset.hubNotFound = 'true';
  }

  // 1. Section Blueprint Bar
  const blueprintBar = document.createElement('div');
  blueprintBar.className = 'section-blueprint-bar';

  const eyebrowEl = document.createElement('span');
  eyebrowEl.className = 'blueprint-eyebrow';
  eyebrowEl.textContent = eyebrow;

  const coordsEl = document.createElement('span');
  coordsEl.className = 'blueprint-coords';
  coordsEl.textContent = `[ROUTE: ${String(route.pathname || '/hub').toUpperCase()}]`;

  blueprintBar.append(eyebrowEl, coordsEl);
  root.appendChild(blueprintBar);

  // 2. Subroute Switchboard Navigation (route clicks intercepted by hub-router.js)
  let subNav = null;
  let activeTabLink = null;
  if (Array.isArray(tabs) && tabs.length > 0) {
    subNav = document.createElement('nav');
    subNav.className = 'switchboard-nav';
    subNav.setAttribute('aria-label', 'Hub sections');

    for (const tab of tabs) {
      const isActive = tab.subroute === route.subroute;
      const link = document.createElement('a');
      link.href = tab.pathname;
      link.className = isActive ? 'switch-tab active' : 'switch-tab';
      link.dataset.hubLink = tab.pathname;
      if (isActive) {
        link.setAttribute('aria-current', 'page');
        activeTabLink = link;
      }
      link.textContent = tab.code;
      subNav.appendChild(link);
    }

    root.appendChild(subNav);
  }

  // 3. Page Header
  const header = document.createElement('header');
  header.className = 'hub-page-header';

  const headerTop = document.createElement('div');
  headerTop.className = 'hub-page-header-top';

  const titleGroup = document.createElement('div');
  titleGroup.className = 'hub-page-title-group';

  if (Array.isArray(badges) && badges.length > 0) {
    const metaRow = document.createElement('div');
    metaRow.className = 'hub-page-meta';
    for (const badge of badges) {
      if (badge && badge.label) {
        metaRow.appendChild(createHeaderBadge(badge.label, badge.variant || ''));
      }
    }
    titleGroup.appendChild(metaRow);
  }

  const titleEl = document.createElement('h1');
  titleEl.id = 'hub-shell-title';
  titleEl.className = 'hub-page-title';
  titleEl.tabIndex = -1;
  titleEl.textContent = route.headline || 'OPEN SOURCE HUB';
  titleGroup.appendChild(titleEl);

  if (route.summary) {
    const summaryEl = document.createElement('p');
    summaryEl.className = 'hub-page-subtitle';
    summaryEl.textContent = route.summary;
    titleGroup.appendChild(summaryEl);
  }

  const headerActions = document.createElement('div');
  headerActions.className = 'hub-page-actions';

  headerTop.append(titleGroup, headerActions);
  header.appendChild(headerTop);
  root.appendChild(header);

  // 4. Sole polite screen-reader live region (kept outside busy content slot)
  const liveRegion = document.createElement('div');
  liveRegion.id = 'hub-live-region';
  liveRegion.className = 'sr-only';
  liveRegion.setAttribute('aria-live', 'polite');
  liveRegion.setAttribute('aria-atomic', 'true');
  root.appendChild(liveRegion);

  // 5. Named Layout Slots
  const toolbar = document.createElement('div');
  toolbar.className = 'hub-slot hub-slot-toolbar';

  const banner = document.createElement('div');
  banner.className = 'hub-slot hub-slot-banner';

  const content = document.createElement('section');
  content.className = 'hub-slot hub-slot-content';
  content.setAttribute('aria-labelledby', 'hub-shell-title');

  const pagination = document.createElement('div');
  pagination.className = 'hub-slot hub-slot-pagination';

  root.append(toolbar, banner, content, pagination);
  container.replaceChildren(root);

  if (subNav && activeTabLink && typeof queueMicrotask === 'function') {
    queueMicrotask(() => {
      if (destroyed) return;
      const rightEdge = activeTabLink.offsetLeft + activeTabLink.offsetWidth;
      if (subNav.clientWidth > 0 && rightEdge > subNav.clientWidth) {
        subNav.scrollLeft = rightEdge - subNav.clientWidth + 8;
      }
    });
  }

  function announce(message) {
    if (destroyed) return;
    liveRegion.textContent = typeof message === 'string' ? message.trim() : '';
  }

  function setBusy(isBusy) {
    if (destroyed) return;
    content.setAttribute('aria-busy', isBusy ? 'true' : 'false');
  }

  function focusContent({ target = 'heading' } = {}) {
    if (destroyed) return;
    const targetEl =
      target === 'results' ? content.querySelector('#hub-results-heading') || titleEl : titleEl;
    if (targetEl && typeof targetEl.focus === 'function') {
      targetEl.focus({ preventScroll: false });
    }
  }

  function registerCleanup(fn) {
    if (typeof fn !== 'function') return () => {};
    if (destroyed) {
      fn();
      return () => {};
    }
    cleanupCallbacks.add(fn);
    return () => {
      cleanupCallbacks.delete(fn);
    };
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    shellAbort.abort();
    for (const fn of [...cleanupCallbacks]) {
      cleanupCallbacks.delete(fn);
      try {
        fn();
      } catch {
        // Isolate cleanup failures across independent slot widgets
      }
    }
    if (activeShellByContainer.get(container) === handle) {
      activeShellByContainer.delete(container);
    }
  }

  const handle = {
    root,
    signal: shellAbort.signal,
    slots: {
      headerActions,
      toolbar,
      banner,
      content,
      pagination,
    },
    announce,
    setBusy,
    focusContent,
    registerCleanup,
    destroy,
  };

  activeShellByContainer.set(container, handle);
  return handle;
}
