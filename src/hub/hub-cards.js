/**
 * Batch 2C Accessible Card & List Primitives.
 * Pure detached element builders with zero innerHTML interpolation of untrusted inputs.
 * Separates external URL validation (`sanitizeExternalUrl`), internal route checks (`parseHubRoute`),
 * hex swatch color validation (`safeCssColor`), and safe text assignment (`textContent`).
 */

import {
  formatCompactNumber,
  formatNullable,
  safeCssColor,
  sanitizeExternalUrl,
} from '../core/formatters.js';
import { parseHubRoute } from './hub-router.js';

const BADGE_TONE_CLASSES = Object.freeze({
  default: '',
  nominal: 'badge-tag-nominal',
  warning: 'badge-tag-warning',
  critical: 'badge-tag-critical',
  info: 'badge-tag-info',
});

const CARD_TONE_CLASSES = Object.freeze({
  default: '',
  nominal: 'hub-card--nominal',
  warning: 'hub-card--warning',
  info: 'hub-card--info',
});

function normalizeSafeSwatchColor(rawColor, fallback = '#949494') {
  if (typeof rawColor !== 'string') return fallback;
  const trimmed = rawColor.trim();
  if (!trimmed) return fallback;
  const candidate = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  return safeCssColor(candidate, fallback);
}

/**
 * Creates a bracketed telemetry/provenance badge (detached element).
 * @param {object} [props]
 * @param {string} [props.label='']
 * @param {'default'|'nominal'|'warning'|'critical'|'info'} [props.tone='default']
 * @param {string | null} [props.dotColor=null]
 * @returns {HTMLSpanElement}
 */
export function createHubBadge({ label = '', tone = 'default', dotColor = null } = {}) {
  const badge = document.createElement('span');
  const toneClass = BADGE_TONE_CLASSES[tone] || '';
  badge.className = toneClass ? `badge-tag ${toneClass}` : 'badge-tag';

  if (dotColor) {
    const dot = document.createElement('span');
    dot.className = 'hub-swatch-dot';
    dot.setAttribute('aria-hidden', 'true');
    dot.style.backgroundColor = normalizeSafeSwatchColor(dotColor, '#949494');
    badge.appendChild(dot);
  }

  const text = document.createElement('span');
  text.textContent = String(label || '');
  badge.appendChild(text);
  return badge;
}

/**
 * Creates an accessible chip list for topics or GitHub labels (detached element).
 * Hex colors apply solely to a decorative swatch dot so chip text always retains WCAG AA contrast.
 * @param {Array<string | { label?: string, name?: string, color?: string | null }>} [items=[]]
 * @param {object} [options]
 * @returns {HTMLUListElement}
 */
export function createHubChipList(items = [], { maxVisible = 6, ariaLabel = 'Tags' } = {}) {
  const list = document.createElement('ul');
  list.className = 'hub-chip-list';
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', ariaLabel);

  const safeLimit = Number.isInteger(maxVisible) && maxVisible > 0 ? maxVisible : 6;
  const normalizedItems = Array.isArray(items) ? items.slice(0, safeLimit) : [];

  for (const item of normalizedItems) {
    const labelText =
      typeof item === 'string'
        ? item.trim()
        : String(item?.label ?? item?.name ?? '').trim();
    if (!labelText) continue;

    const li = document.createElement('li');
    li.className = 'hub-chip';

    if (item && typeof item === 'object' && item.color) {
      const dot = document.createElement('span');
      dot.className = 'hub-swatch-dot';
      dot.setAttribute('aria-hidden', 'true');
      dot.style.backgroundColor = normalizeSafeSwatchColor(item.color, '#949494');
      li.appendChild(dot);
    }

    const text = document.createElement('span');
    text.textContent = labelText;
    li.appendChild(text);
    list.appendChild(li);
  }

  return list;
}

/**
 * Creates a tabular-nums metric strip `<dl>` handling nullable metrics explicitly (detached element).
 * Never coerces null/undefined counts to 0; displays '—' instead.
 * @param {Array<{ label: string, value: string | number | null | undefined, format?: 'compact' | 'raw' }>} [metrics=[]]
 * @param {object} [options]
 * @returns {HTMLDListElement}
 */
export function createHubMetricStrip(metrics = [], { ariaLabel = 'Metrics' } = {}) {
  const dl = document.createElement('dl');
  dl.className = 'hub-metric-strip';
  dl.setAttribute('aria-label', ariaLabel);

  for (const metric of Array.isArray(metrics) ? metrics : []) {
    if (!metric || !metric.label) continue;

    let displayVal;
    if (metric.format === 'compact') {
      if (metric.value === null || metric.value === undefined || metric.value === '') {
        displayVal = '—';
      } else {
        const numeric = Number(metric.value);
        displayVal = Number.isFinite(numeric) ? formatCompactNumber(numeric) : '—';
      }
    } else {
      displayVal = formatNullable(metric.value, '—');
    }

    const item = document.createElement('div');
    item.className = 'hub-metric-item';

    const dt = document.createElement('dt');
    dt.className = 'hub-metric-label';
    dt.textContent = String(metric.label);

    const dd = document.createElement('dd');
    dd.className = 'hub-metric-value';
    dd.textContent = displayVal;

    item.append(dt, dd);
    dl.appendChild(item);
  }

  return dl;
}

function resolveCardHref(rawHref, external = true) {
  if (typeof rawHref !== 'string' || !rawHref.trim()) return '';
  if (!external) {
    const pathPart = rawHref.split('?')[0];
    if (
      rawHref === '/' ||
      rawHref.startsWith('/?') ||
      (rawHref.startsWith('/hub') && parseHubRoute(pathPart))
    ) {
      return rawHref;
    }
    return '';
  }
  return sanitizeExternalUrl(rawHref, '');
}

/**
 * Creates an accessible `<article>` card primitive (detached element).
 * Never wraps sibling actions inside the primary title link.
 * @param {object} [props]
 * @param {object} [options]
 * @param {AbortSignal} [options.signal]
 * @returns {HTMLElement}
 */
export function createHubCard(
  {
    eyebrow = '',
    badges = [],
    title = '',
    titleHref = '',
    titleCoreRepoUrl = '',
    onTitleClick = null,
    external = true,
    titleMeta = '',
    subtitle = '',
    description = '',
    metrics = [],
    tags = [],
    tagsLabel = 'Tags',
    provenance = null,
    actions = [],
    accentTone = 'default',
  } = {},
  { signal } = {}
) {
  const article = document.createElement('article');
  const toneClass = CARD_TONE_CLASSES[accentTone] || '';
  article.className = toneClass ? `hub-card ${toneClass}` : 'hub-card';

  const head = document.createElement('div');
  head.className = 'hub-card-head';

  if (eyebrow || (Array.isArray(badges) && badges.length > 0)) {
    const eyebrowRow = document.createElement('div');
    eyebrowRow.className = 'hub-card-eyebrow';

    const eyebrowText = document.createElement('span');
    eyebrowText.textContent = String(eyebrow || '');
    eyebrowRow.appendChild(eyebrowText);

    if (Array.isArray(badges) && badges.length > 0) {
      const badgeWrap = document.createElement('span');
      badgeWrap.className = 'hub-card-actions';
      for (const b of badges) {
        if (b && b.label) {
          badgeWrap.appendChild(createHubBadge(b));
        }
      }
      eyebrowRow.appendChild(badgeWrap);
    }

    head.appendChild(eyebrowRow);
  }

  const titleRow = document.createElement('div');
  titleRow.className = 'hub-card-title-row';

  const heading = document.createElement('h3');
  heading.className = 'hub-card-title';

  const safeTitleHref = resolveCardHref(titleHref, external);
  if (safeTitleHref) {
    const link = document.createElement('a');
    link.className = 'hub-card-link';
    link.href = safeTitleHref;
    if (external) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    } else if (titleCoreRepoUrl) {
      link.dataset.coreRepoUrl = titleCoreRepoUrl;
    }
    if (typeof onTitleClick === 'function') {
      link.addEventListener(
        'click',
        (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          onTitleClick(e);
        },
        signal ? { signal } : undefined
      );
    }
    const textSpan = document.createElement('span');
    textSpan.textContent = String(title || '');
    link.appendChild(textSpan);

    if (external) {
      const arrow = document.createElement('span');
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '↗';
      const srNote = document.createElement('span');
      srNote.className = 'sr-only';
      srNote.textContent = ' (opens in new tab)';
      link.append(arrow, srNote);
    }
    heading.appendChild(link);
  } else {
    const titleSpan = document.createElement('span');
    titleSpan.className = 'hub-card-link';
    titleSpan.textContent = String(title || '');
    heading.appendChild(titleSpan);
  }

  titleRow.appendChild(heading);

  if (titleMeta) {
    const metaSpan = document.createElement('span');
    metaSpan.className = 'hub-card-subtitle';
    metaSpan.textContent = String(titleMeta);
    titleRow.appendChild(metaSpan);
  }

  head.appendChild(titleRow);

  if (subtitle) {
    const subEl = document.createElement('p');
    subEl.className = 'hub-card-subtitle';
    subEl.textContent = String(subtitle);
    head.appendChild(subEl);
  }

  if (description) {
    const descEl = document.createElement('p');
    descEl.className = 'hub-card-desc';
    descEl.textContent = String(description);
    head.appendChild(descEl);
  }

  article.appendChild(head);

  if (Array.isArray(tags) && tags.length > 0) {
    const chipList = createHubChipList(tags, { ariaLabel: tagsLabel });
    if (chipList.childNodes.length > 0) {
      article.appendChild(chipList);
    }
  }

  if (Array.isArray(metrics) && metrics.length > 0) {
    const strip = createHubMetricStrip(metrics);
    if (strip.childNodes.length > 0) {
      article.appendChild(strip);
    }
  }

  if (provenance || (Array.isArray(actions) && actions.length > 0)) {
    const footer = document.createElement('div');
    footer.className = 'hub-card-footer';

    if (provenance) {
      const provProps = typeof provenance === 'string' ? { label: provenance } : provenance;
      if (provProps?.label) {
        footer.appendChild(createHubBadge(provProps));
      }
    }

    if (Array.isArray(actions) && actions.length > 0) {
      const actionWrap = document.createElement('div');
      actionWrap.className = 'hub-card-actions';

      for (const act of actions) {
        if (!act || !act.label) continue;
        const btnClass = act.variant === 'primary' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm';

        if (typeof act.href === 'string' && act.href) {
          const isExternalAct = act.external !== false;
          const safeActHref = resolveCardHref(act.href, isExternalAct);
          if (!safeActHref) continue;

          const a = document.createElement('a');
          a.className = btnClass;
          a.href = safeActHref;
          a.textContent = act.label;
          if (act.ariaLabel) a.setAttribute('aria-label', act.ariaLabel);
          if (isExternalAct) {
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
          } else if (act.coreRepoUrl) {
            a.dataset.coreRepoUrl = act.coreRepoUrl;
          } else if (safeActHref === '/') {
            a.dataset.coreHomeLink = 'true';
          } else if (safeActHref.startsWith('/hub')) {
            a.dataset.hubLink = safeActHref;
          }
          if (typeof act.onClick === 'function') {
            a.addEventListener(
              'click',
              (e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                act.onClick(e);
              },
              signal ? { signal } : undefined
            );
          }
          actionWrap.appendChild(a);
        } else if (typeof act.onClick === 'function') {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = btnClass;
          btn.textContent = act.label;
          if (act.ariaLabel) btn.setAttribute('aria-label', act.ariaLabel);
          btn.addEventListener('click', act.onClick, signal ? { signal } : undefined);
          actionWrap.appendChild(btn);
        }
      }

      if (actionWrap.childNodes.length > 0) {
        footer.appendChild(actionWrap);
      }
    }

    if (footer.childNodes.length > 0) {
      article.appendChild(footer);
    }
  }

  return article;
}

/**
 * Creates an accessible `<ul role="list">` wrapping each item in `<li>` (detached element).
 * @param {object} [options]
 * @param {'grid'|'stack'} [options.layout='grid']
 * @param {string} [options.ariaLabel='Results']
 * @param {HTMLElement[]} [options.items=[]]
 * @returns {HTMLUListElement}
 */
export function createHubList({ layout = 'grid', ariaLabel = 'Results', items = [] } = {}) {
  const ul = document.createElement('ul');
  ul.className = layout === 'stack' ? 'hub-card-list hub-card-list--stack' : 'hub-card-list hub-card-list--grid';
  ul.setAttribute('role', 'list');
  ul.setAttribute('aria-label', ariaLabel);

  for (const itemEl of Array.isArray(items) ? items : []) {
    if (!itemEl) continue;
    const li = document.createElement('li');
    li.className = 'hub-card-list-item';
    li.appendChild(itemEl);
    ul.appendChild(li);
  }

  return ul;
}
