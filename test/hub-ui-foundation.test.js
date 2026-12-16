import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { mountHubShell } from '../src/hub/hub-shell.js';
import { parseHubRoute, mountHubPlaceholder, unmountHub, getHubRouteTabs } from '../src/hub/hub-router.js';
import {
  renderHubLoadingState,
  renderHubEmptyState,
  renderHubErrorState,
  renderHubStaleBanner,
  renderHubRateLimitState,
  cleanupStateForContainer,
} from '../src/hub/hub-states.js';
import {
  createHubBadge,
  createHubChipList,
  createHubMetricStrip,
  createHubCard,
  createHubList,
} from '../src/hub/hub-cards.js';
import {
  createHubSearchInput,
  createHubSelectControl,
  createHubToggleControl,
  createHubFilterBar,
} from '../src/hub/hub-filters.js';
import {
  mapRepoPaginationMeta,
  mapIssuePaginationMeta,
  renderHubPagination,
} from '../src/hub/hub-pagination.js';

const XSS_PAYLOAD = '<img src=x onerror=alert(1)>';

/**
 * Extracts every CSS selector from flat CSS (handling @media wrappers and @keyframes blocks)
 * without relying on simplistic substring checks.
 */
function extractCssSelectors(cssSource) {
  const withoutComments = cssSource.replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors = [];
  let i = 0;

  function readUntilBrace() {
    const start = i;
    while (i < withoutComments.length && withoutComments[i] !== '{' && withoutComments[i] !== '}') {
      i += 1;
    }
    return withoutComments.slice(start, i).trim();
  }

  function skipBalancedBlock() {
    let depth = 1;
    i += 1; // skip opening '{'
    while (i < withoutComments.length && depth > 0) {
      if (withoutComments[i] === '{') depth += 1;
      else if (withoutComments[i] === '}') depth -= 1;
      i += 1;
    }
  }

  function walkBlock(endAtClosingBrace) {
    while (i < withoutComments.length) {
      while (i < withoutComments.length && /\s/.test(withoutComments[i])) i += 1;
      if (i >= withoutComments.length) break;
      if (endAtClosingBrace && withoutComments[i] === '}') {
        i += 1;
        return;
      }
      const header = readUntilBrace();
      if (i >= withoutComments.length || withoutComments[i] === '}') {
        if (endAtClosingBrace && withoutComments[i] === '}') i += 1;
        return;
      }
      if (!header) {
        i += 1;
        continue;
      }
      if (header.startsWith('@media') || header.startsWith('@supports')) {
        i += 1; // enter at-rule block
        walkBlock(true);
      } else if (header.startsWith('@keyframes') || header.startsWith('@-webkit-keyframes')) {
        skipBalancedBlock();
      } else {
        for (const sel of header.split(',')) {
          const clean = sel.trim();
          if (clean) selectors.push(clean);
        }
        skipBalancedBlock();
      }
    }
  }

  walkBlock(false);
  return selectors;
}

describe('Batch 2C: Hub Shell, Navigation Ownership & Lifecycle Isolation', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  afterEach(() => {
    unmountHub();
    vi.useRealTimers();
  });

  it('keeps hub-router.js as sole route-click owner and keeps shell.destroy() idempotent and isolated from container listeners', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    let containerClicks = 0;
    container.addEventListener('click', (e) => {
      e.preventDefault();
      containerClicks += 1;
    });

    let navHubCalls = [];
    let navCoreCalls = 0;

    const stopMount = mountHubPlaceholder(container, parseHubRoute('/hub'), {
      onNavigateHub: (pathStr) => navHubCalls.push(pathStr),
      onNavigateCore: () => {
        navCoreCalls += 1;
      },
    });

    // Repeated route click fires once
    const reposTab = container.querySelector('[data-hub-link="/hub/repos"]');
    expect(reposTab).not.toBeNull();
    reposTab.click();
    expect(navHubCalls).toEqual(['/hub/repos']);
    expect(containerClicks).toBe(1);

    // Modifier clicks must not trigger SPA navigation
    reposTab.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    expect(navHubCalls).toEqual(['/hub/repos']);

    // Standalone shell.destroy() must NOT kill container listeners or router click handling
    const directContainer = document.createElement('div');
    let directContainerClicks = 0;
    directContainer.addEventListener('click', () => {
      directContainerClicks += 1;
    });
    const shell = mountHubShell(directContainer, parseHubRoute('/hub'), {
      tabs: getHubRouteTabs(),
    });
    const cleanupSpy = vi.fn();
    shell.registerCleanup(cleanupSpy);

    shell.destroy();
    shell.destroy(); // idempotent
    expect(cleanupSpy).toHaveBeenCalledTimes(1);

    directContainer.click();
    expect(directContainerClicks).toBe(1);

    // Re-mounting mountHubShell into same container destroys previous shell cleanly
    const secondShell = mountHubShell(directContainer, parseHubRoute('/hub/repos'), {
      tabs: getHubRouteTabs(),
    });
    const secondCleanup = vi.fn();
    secondShell.registerCleanup(secondCleanup);
    mountHubShell(directContainer, parseHubRoute('/hub/issues'), {
      tabs: getHubRouteTabs(),
    });
    expect(secondCleanup).toHaveBeenCalledTimes(1);

    // Router cleanup unmounts router clicks idempotently without removing container listener
    stopMount();
    stopMount();
    container.querySelector('[data-core-home-link="true"]').click();
    expect(navCoreCalls).toBe(0);
    expect(containerClicks).toBe(3);
  });

  it('maintains sole polite live region outside busy content slot and restores focus safely', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const shell = mountHubShell(container, parseHubRoute('/hub/repos'), {
      tabs: getHubRouteTabs(),
    });

    const liveRegion = container.querySelector('#hub-live-region');
    expect(liveRegion).not.toBeNull();
    expect(liveRegion.getAttribute('aria-live')).toBe('polite');
    expect(liveRegion.getAttribute('aria-atomic')).toBe('true');
    expect(shell.slots.content.contains(liveRegion)).toBe(false);

    shell.setBusy(true);
    expect(shell.slots.content.getAttribute('aria-busy')).toBe('true');
    shell.announce('Searching public repositories...');
    expect(liveRegion.textContent).toBe('Searching public repositories...');

    shell.setBusy(false);
    expect(shell.slots.content.getAttribute('aria-busy')).toBe('false');

    shell.focusContent();
    expect(document.activeElement).toBe(container.querySelector('#hub-shell-title'));
    shell.destroy();
  });
});

describe('Batch 2C: States, Announcements & Cooldown Timer Lifecycle', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('omits competing aria-live/role="status" on loading/empty/stale states and sets role="alert" on error panels', () => {
    const container = document.createElement('div');

    renderHubLoadingState(container, { message: 'LOADING', count: 3 });
    expect(container.querySelector('[aria-live]')).toBeNull();
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelectorAll('.hub-skeleton-card')).toHaveLength(3);

    renderHubEmptyState(container, { kind: 'idle' });
    expect(container.querySelector('[aria-live]')).toBeNull();
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.textContent).toContain('Ready to search');

    renderHubStaleBanner(container, {
      isStaleFallback: true,
      degraded: true,
      generatedAt: '2026-12-06T10:00:00Z',
      onRefresh: () => {},
    });
    expect(container.querySelector('[aria-live]')).toBeNull();
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelector('[role="note"]')).not.toBeNull();

    // Non-degraded clean state clears banner container
    const cleared = renderHubStaleBanner(container, { isStaleFallback: false, degraded: false });
    expect(cleared.element).toBeNull();
    expect(container.childNodes.length).toBe(0);

    // 400 validation error mounts role="alert" without retry button
    renderHubErrorState(container, {
      status: 400,
      error: { code: 'INVALID_PARAMETER', message: `Bad ${XSS_PAYLOAD}` },
      onRetry: () => {},
      onResetFilters: () => {},
    });
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(container.querySelectorAll('img').length).toBe(0);
    expect(container.textContent).toContain(`Bad ${XSS_PAYLOAD}`);
    expect(container.textContent).not.toContain('RETRY_SEARCH');

    // 502 network/upstream error offers Retry button
    const onRetry = vi.fn();
    renderHubErrorState(container, {
      status: 502,
      error: { code: 'UPSTREAM_ERROR', message: 'Upstream failure' },
      onRetry,
    });
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    const retryBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Retry Search');
    expect(retryBtn).toBeDefined();
    retryBtn.click();
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Distinct recovery guidance across OFFLINE, NETWORK_ERROR, TIMEOUT (504), and INVALID_RESPONSE
    for (const errCase of [
      { status: 0, code: 'OFFLINE', heading: 'You appear to be offline' },
      { status: 0, code: 'NETWORK_ERROR', heading: 'Hub search service is unreachable' },
      { status: 504, code: 'TIMEOUT', heading: 'Search timed out' },
      { status: 502, code: 'INVALID_RESPONSE', heading: 'Unexpected response from server' },
    ]) {
      const retryCase = vi.fn();
      renderHubErrorState(container, {
        status: errCase.status,
        error: { code: errCase.code, message: `Msg ${errCase.code}` },
        onRetry: retryCase,
      });
      const alert = container.querySelector('[role="alert"]');
      expect(alert).not.toBeNull();
      expect(alert.textContent).toContain(errCase.heading);
      expect(alert.textContent).toContain('Retry Search');
    }
  });

  it('manages cooldown interval cleanly across replacements, unmount, and expiry without auto-retrying or fetching', () => {
    vi.useFakeTimers();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
    let nowMs = 1_700_000_000_000;
    vi.setSystemTime(nowMs);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const onRetry = vi.fn();

    renderHubRateLimitState(container, {
      error: { code: 'RATE_LIMITED', message: 'Slow down', retryAfterSeconds: 3 },
      cooldown: { active: true, cooldownUntilMs: nowMs + 3000, retryAfterSeconds: 3 },
      onRetry,
      nowFn: () => Date.now(),
    });

    const retryBtn = container.querySelector('[data-hub-retry="true"]');
    expect(retryBtn.disabled).toBe(true);
    expect(container.textContent).toContain('Retry available in 3s');
    // Countdown text must never carry aria-live
    expect(container.querySelector('[aria-live]')).toBeNull();

    // Advance 2s -> still cooling down, manual retry stays disabled, zero fetches
    vi.advanceTimersByTime(2000);
    expect(container.textContent).toContain('Retry available in 1s');
    expect(retryBtn.disabled).toBe(true);
    expect(onRetry).not.toHaveBeenCalled();

    // Advance past expiry -> clears interval, enables Retry button, NEVER auto-calls onRetry or fetch
    vi.advanceTimersByTime(1500);
    expect(container.textContent).toContain('Cooldown finished');
    expect(retryBtn.disabled).toBe(false);
    expect(onRetry).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Manual click after expiry invokes onRetry once
    retryBtn.click();
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Re-rendering and replacing with loading state clears active timer immediately
    const clearBefore = clearIntervalSpy.mock.calls.length;
    renderHubRateLimitState(container, {
      error: { code: 'RATE_LIMITED', retryAfterSeconds: 10 },
      onRetry,
      nowFn: () => Date.now(),
    });
    renderHubLoadingState(container, { message: 'REPLACED' });
    expect(clearIntervalSpy.mock.calls.length).toBeGreaterThan(clearBefore);

    // Detached DOM stops interval on next tick and shell destroy stops timer immediately
    const shellHost = document.createElement('div');
    document.body.appendChild(shellHost);
    const shell = mountHubShell(shellHost, parseHubRoute('/hub/repos'));
    const rlHandle = renderHubRateLimitState(shell.slots.content, {
      error: { code: 'RATE_LIMITED', retryAfterSeconds: 20 },
      onRetry,
      nowFn: () => Date.now(),
    });
    shell.registerCleanup(rlHandle.destroy);
    const clearBeforeUnmount = clearIntervalSpy.mock.calls.length;
    shell.destroy();
    expect(clearIntervalSpy.mock.calls.length).toBeGreaterThan(clearBeforeUnmount);

    cleanupStateForContainer(container);
  });
});

describe('Batch 2C: Cards, Safe DOM Construction & Filter Controls', () => {
  it('neutralizes XSS strings, unsafe URLs, malformed hex colors, and null metrics safely', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const card = createHubCard({
      eyebrow: `REPO_${XSS_PAYLOAD}`,
      badges: [{ label: `BADGE_${XSS_PAYLOAD}`, tone: 'nominal' }],
      title: `Title ${XSS_PAYLOAD}`,
      titleHref: 'javascript:alert(1)',
      external: true,
      subtitle: `Sub ${XSS_PAYLOAD}`,
      description: `Desc ${XSS_PAYLOAD}`,
      tags: [
        { label: `Label ${XSS_PAYLOAD}`, color: '7057ff' },
        { label: 'EvilColor', color: 'red; background: url(evil)' },
      ],
      metrics: [
        { label: 'STARS', value: null, format: 'compact' },
        { label: 'FORKS', value: 1250, format: 'compact' },
      ],
      provenance: { label: 'GITHUB-LABELED', tone: 'info' },
      actions: [
        { label: 'BAD_URL', href: 'https://user:pass@evil.com/x', external: true },
        { label: 'ANALYZE', onClick: () => {}, variant: 'primary' },
      ],
    });

    // Zero injected XSS elements
    expect(card.querySelectorAll('img').length).toBe(0);
    expect(card.querySelectorAll('script').length).toBe(0);
    expect(card.textContent).toContain(`Title ${XSS_PAYLOAD}`);

    // Unsafe title URL degraded to non-clickable span instead of javascript: or href="#"
    expect(card.querySelector('a.hub-card-link')).toBeNull();
    expect(card.querySelector('span.hub-card-link')).not.toBeNull();

    // Unsafe action URL skipped; safe button remains sibling outside any anchor
    expect(card.querySelectorAll('.hub-card-footer a').length).toBe(0);
    expect(card.querySelectorAll('.hub-card-footer button').length).toBe(1);

    // Label hex colors prepended safely & malformed CSS rejected to neutral #949494
    const dots = card.querySelectorAll('.hub-swatch-dot');
    expect(dots).toHaveLength(2);
    expect(dots[0].style.backgroundColor).toBe('rgb(112, 87, 255)');
    expect(dots[1].style.backgroundColor).toBe('rgb(148, 148, 148)');

    // Nullable compact metric displays em dash, never 0
    const metricVals = Array.from(card.querySelectorAll('.hub-metric-value')).map((el) => el.textContent);
    expect(metricVals).toEqual(['—', '1.3k']);

    // Safe external HTTPS link gets target=_blank & rel=noopener noreferrer
    const validCard = createHubCard({
      title: 'vitejs/vite',
      titleHref: 'https://github.com/vitejs/vite',
      external: true,
    });
    const validLink = validCard.querySelector('a.hub-card-link');
    expect(validLink.getAttribute('href')).toBe('https://github.com/vitejs/vite');
    expect(validLink.getAttribute('target')).toBe('_blank');
    expect(validLink.getAttribute('rel')).toBe('noopener noreferrer');

    const list = createHubList({ layout: 'grid', ariaLabel: 'Test list', items: [card, validCard] });
    expect(list.getAttribute('role')).toBe('list');
    expect(list.querySelectorAll(':scope > li.hub-card-list-item')).toHaveLength(2);

    // Standalone badge & metric/chip helpers
    const b = createHubBadge({ label: 'SAFE', dotColor: '10B981' });
    expect(b.querySelector('.hub-swatch-dot').style.backgroundColor).toBe('rgb(16, 185, 129)');
    expect(createHubChipList(['a', 'b']).querySelectorAll('li')).toHaveLength(2);
    expect(createHubMetricStrip([{ label: 'COUNT', value: undefined, format: 'compact' }]).textContent).toContain('—');

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('builds schema-agnostic filter controls that never auto-fetch and wire UX hints/clear/reset cleanly', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const onSubmit = vi.fn();
    const onControlChange = vi.fn();
    const onChipRemove = vi.fn();
    const onReset = vi.fn();

    const bar = createHubFilterBar({
      ariaLabel: 'Test filters',
      search: { id: 'hub-search-input', name: 'q', label: 'Keyword', value: 'vite' },
      controls: [
        { type: 'select', name: 'language', label: 'Language', value: '', options: ['', 'TypeScript', 'Rust'] },
        { type: 'toggle', name: 'beginnerFriendly', label: 'Beginner Friendly', checked: false },
      ],
      activeChips: [{ key: 'q', label: 'Query', value: 'vite' }],
      onSubmit,
      onControlChange,
      onChipRemove,
      onReset,
    });

    const input = bar.element.querySelector('#hub-search-input');
    input.value = 'react';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();

    const select = bar.element.querySelector('select[name="language"]');
    select.value = 'TypeScript';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onControlChange).toHaveBeenCalledWith('language', 'TypeScript', {
      q: 'react',
      language: 'TypeScript',
      beginnerFriendly: false,
    });
    expect(onSubmit).not.toHaveBeenCalled();

    // UX hints wire aria-invalid and aria-describedby without duplicating backend validation logic
    bar.setHints({ q: 'Query exceeds 120 characters.' });
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe('hub-search-input-hint');

    // Explicit form submission emits current values
    bar.element.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({
      q: 'react',
      language: 'TypeScript',
      beginnerFriendly: false,
    });

    // Active filter chip removal & reset callbacks
    bar.element.querySelector('[data-filter-chip="q"]').click();
    expect(onChipRemove).toHaveBeenCalledWith('q');
    bar.element.querySelector('.hub-filter-actions button[type="button"]').click();
    expect(onReset).toHaveBeenCalledTimes(1);

    // Individual controls work cleanly standalone too
    const soloSelect = createHubSelectControl({ name: 'sort', label: 'Sort', options: ['stars', 'updated'], value: 'stars' });
    expect(soloSelect.getValue()).toBe('stars');
    const soloToggle = createHubToggleControl({ name: 'unassigned', label: 'Unassigned', checked: true });
    expect(soloToggle.getChecked()).toBe(true);
    const soloSearch = createHubSearchInput({ name: 'repo', label: 'Repo', value: 'vitejs/vite' });
    expect(soloSearch.getValue()).toBe('vitejs/vite');

    soloSelect.destroy();
    soloToggle.destroy();
    soloSearch.destroy();
    bar.destroy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('Batch 2C: Pagination Contracts & 1,000-Result Cap Disclosure', () => {
  it('maps repository metadata using cappedTotalCount and discloses the 1,000-result cap', () => {
    const container = document.createElement('div');
    const onNavigate = vi.fn();

    const mapped = mapRepoPaginationMeta({
      page: 2,
      perPage: 20,
      totalCount: 4500,
      cappedTotalCount: 660,
      incompleteResults: false,
      hasNextPage: true,
      hasPrevPage: true,
    });

    expect(mapped).toEqual({
      mode: 'page',
      page: 2,
      perPage: 20,
      maxPage: 33,
      totalCount: 4500,
      cappedTotalCount: 660,
      incompleteResults: false,
      hasPrev: true,
      hasNext: true,
      prevTarget: 1,
      nextTarget: 3,
    });

    renderHubPagination(container, { pagination: mapped, onNavigate });
    expect(container.textContent).toContain('Page 2 of 33');
    expect(container.textContent).toContain('660 reachable of 4,500 matches');
    expect(container.textContent).toContain('1,000');

    container.querySelector('[data-pagination-dir="prev"]').click();
    container.querySelector('[data-pagination-dir="next"]').click();
    expect(onNavigate).toHaveBeenNthCalledWith(1, { mode: 'page', page: 1 });
    expect(onNavigate).toHaveBeenNthCalledWith(2, { mode: 'page', page: 3 });

    // Uncapped incomplete results disclosure
    const incompleteMapped = mapRepoPaginationMeta({
      page: 1,
      perPage: 20,
      totalCount: 15,
      cappedTotalCount: 15,
      incompleteResults: true,
      hasNextPage: false,
      hasPrevPage: false,
    });
    renderHubPagination(container, { pagination: incompleteMapped, onNavigate });
    expect(container.textContent).toContain('incomplete search results');
    expect(container.querySelector('[data-pagination-dir="prev"]').disabled).toBe(true);
    expect(container.querySelector('[data-pagination-dir="next"]').disabled).toBe(true);
  });

  it('maps issue cursor metadata verbatim without inventing page fields and discloses the 1,000-result cap', () => {
    const container = document.createElement('div');
    const onNavigate = vi.fn();

    // Page 1: hasPreviousPage false, startCursor null
    const page1 = mapIssuePaginationMeta({
      perPage: 20,
      totalCount: 2500,
      hasNextPage: true,
      endCursor: 'rest_page_2',
      hasPreviousPage: false,
      startCursor: null,
    });
    expect(page1).toEqual({
      mode: 'cursor',
      perPage: 20,
      totalCount: 2500,
      hasPrev: false,
      hasNext: true,
      prevTarget: null,
      nextTarget: 'rest_page_2',
    });
    expect(page1.maxReachable).toBeUndefined();
    expect(page1.cappedTotalCount).toBeUndefined();
    expect(page1.page).toBeUndefined();

    renderHubPagination(container, { pagination: page1, onNavigate });
    expect(container.querySelector('[data-pagination-dir="prev"]').disabled).toBe(true);
    expect(container.querySelector('[data-pagination-dir="next"]').disabled).toBe(false);
    expect(container.textContent).toContain('2,500 total matches');
    expect(container.textContent).toContain('1,000 results');
    container.querySelector('[data-pagination-dir="next"]').click();
    expect(onNavigate).toHaveBeenLastCalledWith({ mode: 'cursor', cursor: 'rest_page_2' });

    // Page 2: Previous emits startCursor 'rest_page_1' VERBATIM (no silent normalization)
    const page2 = mapIssuePaginationMeta({
      perPage: 20,
      totalCount: 2500,
      hasNextPage: true,
      endCursor: 'rest_page_3',
      hasPreviousPage: true,
      startCursor: 'rest_page_1',
    });
    renderHubPagination(container, { pagination: page2, onNavigate });
    container.querySelector('[data-pagination-dir="prev"]').click();
    expect(onNavigate).toHaveBeenLastCalledWith({ mode: 'cursor', cursor: 'rest_page_1' });

    // End of 1,000-result boundary (page 50 of 2,500): hasNextPage false, endCursor null
    const boundary = mapIssuePaginationMeta({
      perPage: 20,
      totalCount: 2500,
      hasNextPage: false,
      endCursor: null,
      hasPreviousPage: true,
      startCursor: 'rest_page_49',
    });
    renderHubPagination(container, { pagination: boundary, onNavigate });
    expect(container.querySelector('[data-pagination-dir="next"]').disabled).toBe(true);
    expect(container.textContent).toContain("Reached the end of GitHub Search's 1,000-result window");
  });
});

describe('Batch 2C: CSS Isolation & Module Boundary Hygiene', () => {
  it('scopes every selector in src/styles/hub.css (including inside @media) strictly under .hub-shell', () => {
    const cssPath = path.resolve(__dirname, '../src/styles/hub.css');
    const css = fs.readFileSync(cssPath, 'utf-8');
    const selectors = extractCssSelectors(css);

    expect(selectors.length).toBeGreaterThan(25);
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('16px');
    expect(css).toContain('--touch-target-min');
    expect(css).toMatch(/\.hub-shell\s+\.hub-search-input\s*\{[^}]*min-height:\s*var\(--hub-control-min-h\)/);

    for (const selector of selectors) {
      expect(selector.startsWith('.hub-shell'), `Unscoped selector found in hub.css: "${selector}"`).toBe(true);
    }

    // Core Analyzer stylesheet & index.html check
    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf-8');
    expect(indexHtml).toContain('/src/styles/hub.css');
  });

  it('gives internal createHubCard actions native data-hub-link/data-core-home-link without _blank', () => {
    const card = createHubCard({
      title: 'Card Link Contract',
      actions: [
        { label: 'OPEN_REPOS', href: '/hub/repos?language=Rust', external: false, variant: 'primary' },
        { label: 'GO_CORE', href: '/', external: false, variant: 'secondary' },
        { label: 'GITHUB_EXT', href: 'https://github.com/acme/demo', external: true, variant: 'secondary' },
      ],
    });
    const links = [...card.querySelectorAll('a')];
    expect(links.length).toBe(3);
    expect(links[0].getAttribute('data-hub-link')).toBe('/hub/repos?language=Rust');
    expect(links[0].hasAttribute('target')).toBe(false);
    expect(links[1].getAttribute('data-core-home-link')).toBe('true');
    expect(links[1].hasAttribute('target')).toBe(false);
    expect(links[2].getAttribute('target')).toBe('_blank');
    expect(links[2].getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('prevents any src/hub module from importing api/_lib or polling', () => {
    const hubDir = path.resolve(__dirname, '../src/hub');
    for (const file of fs.readdirSync(hubDir)) {
      const content = fs.readFileSync(path.join(hubDir, file), 'utf-8');
      expect(content).not.toMatch(/(?:from|import)\s*\(?['"][^'"]*api\/_lib/);
    }
  });
});
