/**
 * Batch 2C Shared Hub Pagination Primitives.
 * Supports both backend contracts transparently:
 * - Repositories (`GET /api/hub/repos`): numeric `page`, `hasPrevPage`, `hasNextPage`, `cappedTotalCount`
 * - Issues (`GET /api/hub/issues`): opaque cursor `startCursor`, `endCursor`, `hasPreviousPage`, `hasNextPage`
 * Never invents unavailable fields or silently normalizes cursor values, and never fetches directly.
 */

import { MAX_ISSUE_PER_PAGE, MAX_REPO_PER_PAGE, MAX_SEARCH_RESULTS } from './hub-constants.js';
import { getMaxRepoPage } from './hub-url.js';

const activePaginationCleanupByContainer = new WeakMap();

function cleanupPaginationForContainer(container) {
  if (!container) return;
  const prevCleanup = activePaginationCleanupByContainer.get(container);
  if (typeof prevCleanup === 'function') {
    activePaginationCleanupByContainer.delete(container);
    prevCleanup();
  }
}

function toNonNegativeInt(val, fallback = 0) {
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : fallback;
}

/**
 * Maps `GET /api/hub/repos` `meta` object into the normalized `'page'` pagination model.
 * @param {object} [meta]
 */
export function mapRepoPaginationMeta(meta = {}) {
  const rawPerPage = toNonNegativeInt(meta?.perPage, 20);
  const perPage = rawPerPage >= 1 && rawPerPage <= MAX_REPO_PER_PAGE ? rawPerPage : 20;
  const maxPage = getMaxRepoPage(perPage);
  const rawPage = toNonNegativeInt(meta?.page, 1);
  const page = rawPage >= 1 ? Math.min(rawPage, maxPage) : 1;

  const totalCount = toNonNegativeInt(meta?.totalCount, 0);
  const cappedTotalCount =
    meta?.cappedTotalCount !== undefined && meta?.cappedTotalCount !== null
      ? toNonNegativeInt(meta.cappedTotalCount, 0)
      : Math.min(totalCount, maxPage * perPage, MAX_SEARCH_RESULTS);

  const hasPrev = Boolean(meta?.hasPrevPage && page > 1);
  const hasNext = Boolean(meta?.hasNextPage && page < maxPage);

  return {
    mode: 'page',
    page,
    perPage,
    maxPage,
    totalCount,
    cappedTotalCount,
    incompleteResults: Boolean(meta?.incompleteResults),
    hasPrev,
    hasNext,
    prevTarget: hasPrev ? page - 1 : null,
    nextTarget: hasNext ? page + 1 : null,
  };
}

/**
 * Maps `GET /api/hub/issues` `meta` object into the normalized `'cursor'` pagination model.
 * Preserves `startCursor` / `endCursor` verbatim without fabricating page-number fields.
 * @param {object} [meta]
 */
export function mapIssuePaginationMeta(meta = {}) {
  const rawPerPage = toNonNegativeInt(meta?.perPage, 20);
  const perPage = rawPerPage >= 1 && rawPerPage <= MAX_ISSUE_PER_PAGE ? rawPerPage : 20;
  const totalCount = toNonNegativeInt(meta?.totalCount, 0);

  const startCursor =
    typeof meta?.startCursor === 'string' && meta.startCursor.trim() ? meta.startCursor.trim() : null;
  const endCursor =
    typeof meta?.endCursor === 'string' && meta.endCursor.trim() ? meta.endCursor.trim() : null;

  const hasPrev = Boolean(meta?.hasPreviousPage && startCursor);
  const hasNext = Boolean(meta?.hasNextPage && endCursor);

  return {
    mode: 'cursor',
    perPage,
    totalCount,
    hasPrev,
    hasNext,
    prevTarget: hasPrev ? startCursor : null,
    nextTarget: hasNext ? endCursor : null,
  };
}

function buildRepoSummaryAndDisclosure(pagination) {
  const { page, perPage, maxPage, totalCount, cappedTotalCount, incompleteResults } = pagination;
  const reachableCount = Number.isFinite(cappedTotalCount) ? cappedTotalCount : totalCount;
  const totalPages = Math.max(1, Math.min(maxPage, Math.ceil(reachableCount / perPage) || 1));

  if (totalCount > cappedTotalCount) {
    return {
      summary: `Page ${page} of ${totalPages} • ${cappedTotalCount.toLocaleString()} reachable of ${totalCount.toLocaleString()} matches`,
      disclosure: `GitHub Search caps results at ${MAX_SEARCH_RESULTS.toLocaleString()} total (${maxPage} pages × ${perPage}/page). Narrow filters to reach more repositories.`,
    };
  }

  return {
    summary: `Page ${page} of ${totalPages} • ${totalCount.toLocaleString()} matches`,
    disclosure: incompleteResults
      ? 'GitHub reported incomplete search results due to query timeout.'
      : '',
  };
}

function buildIssueSummaryAndDisclosure(pagination) {
  const { perPage, totalCount, hasPrev, hasNext } = pagination;
  const summary = `${totalCount.toLocaleString()} total matches • ${perPage} per page`;

  if (totalCount > MAX_SEARCH_RESULTS) {
    const disclosure =
      !hasNext && hasPrev
        ? `Reached the end of GitHub Search's ${MAX_SEARCH_RESULTS.toLocaleString()}-result window (${totalCount.toLocaleString()} total matches). Narrow filters to browse beyond this window.`
        : `GitHub Search exposes up to ${MAX_SEARCH_RESULTS.toLocaleString()} results of ${totalCount.toLocaleString()} total matches. Narrow filters if needed.`;
    return { summary, disclosure };
  }

  return { summary, disclosure: '' };
}

/**
 * Renders pagination controls into `container` (replacing prior pagination DOM & listeners).
 * Emits `{ mode: 'page', page }` or `{ mode: 'cursor', cursor }` verbatim to `onNavigate`.
 * Never modifies browser history or performs network fetches directly.
 * @param {HTMLElement} container
 * @param {object} [options]
 */
export function renderHubPagination(
  container,
  { pagination = null, disabled = false, onNavigate, signal } = {}
) {
  if (!container) {
    return { element: null, destroy: () => {} };
  }

  cleanupPaginationForContainer(container);

  const pagAbort = new AbortController();
  let destroyed = false;
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    pagAbort.abort();
    if (activePaginationCleanupByContainer.get(container) === destroy) {
      activePaginationCleanupByContainer.delete(container);
    }
  };

  if (signal) {
    if (signal.aborted) {
      destroy();
      return { element: null, destroy };
    }
    signal.addEventListener('abort', destroy, { once: true, signal: pagAbort.signal });
  }

  activePaginationCleanupByContainer.set(container, destroy);

  if (
    !pagination ||
    (!pagination.hasPrev && !pagination.hasNext && toNonNegativeInt(pagination.totalCount, 0) === 0)
  ) {
    container.replaceChildren();
    return { element: null, destroy };
  }

  const nav = document.createElement('nav');
  nav.className = 'hub-pagination';
  nav.setAttribute('aria-label', 'Results pagination');

  const metaWrap = document.createElement('div');
  metaWrap.className = 'hub-pagination-meta';

  const { summary, disclosure } =
    pagination.mode === 'cursor'
      ? buildIssueSummaryAndDisclosure(pagination)
      : buildRepoSummaryAndDisclosure(pagination);

  const summaryEl = document.createElement('p');
  summaryEl.className = 'hub-pagination-summary';
  summaryEl.textContent = summary;
  metaWrap.appendChild(summaryEl);

  if (disclosure) {
    const capEl = document.createElement('p');
    capEl.className = 'hub-pagination-cap';
    capEl.textContent = disclosure;
    metaWrap.appendChild(capEl);
  }

  const controls = document.createElement('div');
  controls.className = 'hub-pagination-controls';

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'btn btn-secondary btn-sm';
  prevBtn.dataset.paginationDir = 'prev';
  prevBtn.setAttribute('aria-label', 'Previous page');
  prevBtn.textContent = '← PREVIOUS';
  const prevDisabled = Boolean(disabled || !pagination.hasPrev || pagination.prevTarget === null);
  prevBtn.disabled = prevDisabled;
  if (prevDisabled) prevBtn.setAttribute('aria-disabled', 'true');

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'btn btn-secondary btn-sm';
  nextBtn.dataset.paginationDir = 'next';
  nextBtn.setAttribute('aria-label', 'Next page');
  nextBtn.textContent = 'NEXT →';
  const nextDisabled = Boolean(disabled || !pagination.hasNext || pagination.nextTarget === null);
  nextBtn.disabled = nextDisabled;
  if (nextDisabled) nextBtn.setAttribute('aria-disabled', 'true');

  controls.append(prevBtn, nextBtn);
  nav.append(metaWrap, controls);

  nav.addEventListener(
    'click',
    (e) => {
      if (disabled || typeof onNavigate !== 'function') return;
      const btn = e.target.closest('button[data-pagination-dir]');
      if (!btn || btn.disabled) return;
      const dir = btn.getAttribute('data-pagination-dir');
      if (dir === 'prev' && pagination.hasPrev && pagination.prevTarget !== null) {
        onNavigate(
          pagination.mode === 'cursor'
            ? { mode: 'cursor', cursor: pagination.prevTarget }
            : { mode: 'page', page: pagination.prevTarget }
        );
      } else if (dir === 'next' && pagination.hasNext && pagination.nextTarget !== null) {
        onNavigate(
          pagination.mode === 'cursor'
            ? { mode: 'cursor', cursor: pagination.nextTarget }
            : { mode: 'page', page: pagination.nextTarget }
        );
      }
    },
    { signal: pagAbort.signal }
  );

  container.replaceChildren(nav);
  return { element: nav, destroy };
}
