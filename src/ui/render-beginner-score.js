/**
 * Shared UI Renderer for the Beginner Friendliness Score (0-10)
 * Renders transparent per-criterion points, award/deduction reasons,
 * unavailable vs failed distinction, supporting GitHub evidence links,
 * and zero-cost Hub discovery links.
 */

import { escapeHtml, sanitizeExternalUrl } from '../core/formatters.js';

function getCriterionBadge(criterion) {
  if (criterion.status === 'passed') {
    return {
      cls: 'badge-tag-nominal',
      text: `Pass (${criterion.points}/${criterion.maxPoints})`,
    };
  }
  if (criterion.status === 'partial') {
    return {
      cls: 'badge-tag-info',
      text: `Partial (${criterion.points}/${criterion.maxPoints})`,
    };
  }
  if (criterion.status === 'unavailable') {
    return {
      cls: 'badge-tag-warning',
      text: `Unavailable (-/${criterion.maxPoints})`,
    };
  }
  return {
    cls: 'badge-tag-critical',
    text: `Missing (0/${criterion.maxPoints})`,
  };
}

function getProvenanceBadge(provenance) {
  if (provenance === 'inferred') return '<span class="badge-tag badge-tag-warning">Estimated</span>';
  if (provenance === 'deferred') return '<span class="badge-tag">Not checked yet</span>';
  if (provenance === 'cached-api-fact') return '<span class="badge-tag badge-tag-warning">Cached</span>';
  if (provenance === 'demo-fixture') return '<span class="badge-tag badge-tag-warning">Demo sample</span>';
  if (provenance === 'unavailable') return '<span class="badge-tag badge-tag-warning">Unavailable</span>';
  return '<span class="badge-tag badge-tag-nominal">Verified</span>';
}

/**
 * Renders the Beginner Friendliness Scorecard element.
 * @param {ReturnType<import('../core/beginner-score.js').computeBeginnerFriendlinessScore>} scoreData
 * @param {{ compact?: boolean, isLoadingIssues?: boolean, onScanIssues?: (() => void) | null }} [options]
 * @returns {HTMLElement}
 */
export function buildBeginnerScoreSection(
  scoreData,
  { compact = false, isLoadingIssues = false, onScanIssues = null } = {}
) {
  const section = document.createElement('section');
  section.className = compact ? 'beginner-score-card beginner-score-compact' : 'beginner-score-card';
  section.setAttribute('aria-label', 'Beginner friendliness score');

  if (!scoreData) return section;

  const scoreText =
    scoreData.score !== null ? `${scoreData.score} / ${scoreData.maxScore}` : `-- / ${scoreData.maxScore}`;
  const coverageText =
    scoreData.unavailableMax > 0
      ? `${scoreData.evaluatedMax}/${scoreData.maxScore} pts checked · ${scoreData.deductedPoints} pts deducted · ${scoreData.unavailableMax} pts unavailable`
      : `${scoreData.evaluatedMax}/${scoreData.maxScore} pts checked · ${scoreData.deductedPoints} pts deducted`;

  const caveatsHtml =
    Array.isArray(scoreData.caveats) && scoreData.caveats.length > 0
      ? `<div class="beginner-score-caveats" role="note">${scoreData.caveats
          .map((c) => `<div>&gt; ${escapeHtml(c)}</div>`)
          .join('')}</div>`
      : '';

  const rowsHtml = (scoreData.criteria || [])
    .map((c) => {
      const badge = getCriterionBadge(c);
      const provBadge = getProvenanceBadge(c.provenance);
      const linksHtml = (c.evidenceLinks || [])
        .map((link) => {
          const href = sanitizeExternalUrl(link.url, '');
          if (!href) return '';
          return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" class="provenance-link">${escapeHtml(link.label)} ↗</a>`;
        })
        .filter(Boolean)
        .join(' ');

      const showScanBtn =
        c.id === 'good-first-issue' &&
        c.status === 'unavailable' &&
        typeof onScanIssues === 'function';

      return `
        <div class="beginner-criterion-row" data-criterion-id="${escapeHtml(c.id)}" data-criterion-status="${escapeHtml(c.status)}">
          <div class="beginner-criterion-head">
            <span class="beginner-criterion-label">${escapeHtml(c.label)}</span>
            <div class="beginner-criterion-badges">
              <span class="badge-tag ${badge.cls}">${escapeHtml(badge.text)}</span>
              ${provBadge}
            </div>
          </div>
          <p class="beginner-criterion-reason">${escapeHtml(c.reason)}</p>
          <div class="beginner-criterion-footer">
            ${linksHtml ? `<span class="beginner-criterion-links">Evidence: ${linksHtml}</span>` : ''}
            ${
              showScanBtn
                ? `<button type="button" class="btn btn-secondary btn-sm beginner-scan-issues-btn" ${
                    isLoadingIssues ? 'disabled' : ''
                  }>${isLoadingIssues ? 'Checking issues...' : 'Check Good First Issues'}</button>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  const hubLabelMap = {
    REPO_ISSUES_IN_HUB: 'Repo Issues',
    BEGINNER_FRIENDLY_REPOS: 'Beginner-Friendly Repos',
    HUB_DISCOVER_PRESETS: 'Hub Presets',
  };
  const hubLinksHtml = (scoreData.hubLinks || [])
    .filter((l) => typeof l.href === 'string' && l.href.startsWith('/hub'))
    .map(
      (link) => `
        <a href="${escapeHtml(link.href)}" data-core-hub-link="true" class="btn btn-secondary btn-sm beginner-hub-link" title="${escapeHtml(link.description)}">
          ${escapeHtml(hubLabelMap[link.label] || link.label)} →
        </a>
      `
    )
    .join('');

  const criteriaCount = Array.isArray(scoreData.criteria) ? scoreData.criteria.length : 0;
  const criteriaBlock = compact
    ? `<details class="beginner-score-details">
         <summary class="beginner-score-details-summary">
           <span>Show score breakdown (${criteriaCount} checks)</span>
           <span class="badge-tag">Expand</span>
         </summary>
         <div class="beginner-criteria-grid">${rowsHtml}</div>
       </details>`
    : `<div class="beginner-criteria-grid">${rowsHtml}</div>`;

  section.innerHTML = `
    <div class="beginner-score-header">
      <div class="beginner-score-title-group">
        <span class="panel-id-label">Beginner Friendliness Score</span>
        <span class="badge-tag badge-tag-${escapeHtml(scoreData.tierTone || 'info')}">${escapeHtml(scoreData.tier)}</span>
        ${
          scoreData.unavailableMax > 0
            ? `<span class="badge-tag badge-tag-warning" title="These checks were skipped or unavailable, not counted as failures.">${scoreData.unavailableMax} pts not checked</span>`
            : ''
        }
        ${scoreData.hasInferredCriteria ? '<span class="badge-tag badge-tag-warning">Includes estimates</span>' : ''}
      </div>
      <div class="beginner-score-total-box">
        <span class="beginner-score-number" aria-label="Beginner friendliness score ${escapeHtml(scoreText)}">${escapeHtml(scoreText)}</span>
        <span class="beginner-score-coverage">${escapeHtml(coverageText)}</span>
      </div>
    </div>
    <p class="beginner-score-method">${escapeHtml(scoreData.methodologyNote)}</p>
    ${caveatsHtml}
    ${criteriaBlock}
    <div class="beginner-hub-bridge">
      <div class="beginner-hub-bridge-label">Explore more projects (no API call until you click):</div>
      <div class="beginner-hub-bridge-actions">${hubLinksHtml}</div>
    </div>
  `;

  if (typeof onScanIssues === 'function') {
    section.querySelectorAll('.beginner-scan-issues-btn').forEach((btn) => {
      btn.addEventListener('click', () => onScanIssues());
    });
  }

  return section;
}
