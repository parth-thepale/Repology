/**
 * INDUSTRIAL MODERNIST CONTRIBUTE MATRIX
 * High-density vector nodes for issues, pull requests, contributing guidelines,
 * repository readiness scorecard, live good-first-issue ticker, and PR template generation.
 */

import { getRepoIssues, recordCachedIssues } from '../services/repository-service.js';
import { escapeHtml, sanitizeExternalUrl, encodePathSegments, formatTimestamp } from '../core/formatters.js';
import { computeBeginnerFriendlinessScore } from '../core/beginner-score.js';
import { buildBeginnerScoreSection } from './render-beginner-score.js';

/**
 * @param {HTMLElement} container
 * @param {Object} params
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {object} params.metadata
 * @param {import('../core/detect-project.js').DetectionResult} params.detection
 * @param {string} [params.defaultBranch='main']
 * @param {boolean} [params.lazyIssues=false]
 * @param {boolean} [params.isCacheHit=false]
 * @param {boolean} [params.isStaleCache=false]
 * @param {number | null} [params.fetchedAt=null]
 * @param {{ items: Array, fetchedAt: number } | null} [params.cachedIssues=null]
 * @param {AbortSignal} [params.signal]
 */
export function renderContribute(
  container,
  {
    owner,
    repo,
    metadata,
    detection,
    defaultBranch = 'main',
    lazyIssues = false,
    demoMode = false,
    isCacheHit = false,
    isStaleCache = false,
    fetchedAt = null,
    cachedIssues = null,
    beginnerScore = null,
    scoreContext = null,
    signal,
    onIssuesLoaded,
  }
) {
  container.innerHTML = '';

  const panel = document.createElement('div');
  panel.className = 'contribute-module-panel';

  // Panel Header Bar
  const header = document.createElement('div');
  header.className = 'panel-header-bar';
  header.innerHTML = `
    <div class="panel-header-left">
      <span class="panel-id-label">MODULE // 07_CONTRIBUTION_OPPORTUNITIES</span>
      <span class="badge-tag">[COMMUNITY_INTERFACE]</span>
      <span class="badge-tag badge-tag-nominal">[CONTRIBUTOR_SCORECARD_READY]</span>
    </div>
    <div class="panel-header-right">
      <span class="badge-tag">[KEYBINDS_ACTIVE: 1-8]</span>
    </div>
  `;
  panel.appendChild(header);

  // 1. Contribution Hygiene & Readiness Scorecard
  const scorecard = document.createElement('div');
  scorecard.className = 'contribute-scorecard-grid';
  scorecard.style.display = 'grid';
  scorecard.style.gridTemplateColumns = 'repeat(auto-fit, minmax(160px, 1fr))';
  scorecard.style.gap = '1px';
  scorecard.style.backgroundColor = 'var(--border-default)';
  scorecard.style.borderBottom = '1px solid var(--border-default)';

  const contribFile = detection?.contributingFile;
  const hasCi = Boolean(detection?.hasCi);
  const licenseName = metadata?.license?.spdx_id || null;
  const issuesEnabled = metadata?.has_issues !== false;
  const isCachedCount = Boolean((isStaleCache || isCacheHit) && !demoMode);

  const checks = [
    { label: 'CONTRIBUTING_GUIDE', val: contribFile ? 'DETECTED' : 'NOT_FOUND', ok: Boolean(contribFile) },
    { label: 'CI_AUTOMATION', val: hasCi ? 'WORKFLOWS_DETECTED' : 'NOT_CONFIGURED', ok: hasCi },
    { label: 'SPDX_LICENSE', val: licenseName || 'UNSPECIFIED', ok: Boolean(licenseName) },
    {
      label: isCachedCount ? 'ISSUES_&_PRS (CACHED)' : 'OPEN_ISSUES_&_PRS',
      val: !issuesEnabled
        ? 'ISSUES_DISABLED'
        : isCachedCount
        ? `${metadata?.open_issues_count ?? 0} AT_LAST_FETCH (UNCONFIRMED)`
        : metadata?.open_issues_count
        ? `${metadata.open_issues_count} OPEN`
        : '0 OPEN',
      ok: issuesEnabled && !isStaleCache,
    },
  ];

  checks.forEach((chk) => {
    const card = document.createElement('div');
    card.style.backgroundColor = 'var(--bg-surface-1)';
    card.style.padding = '0.75rem 1rem';
    card.style.fontFamily = 'var(--font-mono)';
    card.innerHTML = `
      <span style="font-size: 10px; color: var(--text-muted); display: block; letter-spacing: 0.06em;">${escapeHtml(chk.label)}</span>
      <span style="font-size: 12px; font-weight: 700; color: ${chk.ok ? '#10B981' : '#F59E0B'}; margin-top: 0.2rem; display: block;">
        ${escapeHtml(chk.val)}
      </span>
    `;
    scorecard.appendChild(card);
  });
  panel.appendChild(scorecard);

  // 1b. Transparent Beginner Friendliness Scorecard (0-10)
  const scoreSlot = document.createElement('div');
  scoreSlot.id = 'contribute-beginner-score-slot';
  const buildScoreArgs = (issueScan = null) => ({
    owner,
    repo,
    defaultBranch,
    metadata,
    detection,
    contents: scoreContext?.contents || [],
    contentsError: scoreContext?.contentsError || null,
    treeEntries: scoreContext?.treeEntries || [],
    treeTruncated: Boolean(scoreContext?.treeTruncated),
    treeError: scoreContext?.treeError || null,
    readmeText: scoreContext?.readmeText ?? null,
    readmeError: scoreContext?.readmeError || null,
    ciWorkflow: scoreContext?.ciWorkflow || null,
    isEmptyRepo: Boolean(scoreContext?.isEmptyRepo),
    isStaleCache: Boolean(isStaleCache && !demoMode),
    isCacheHit: Boolean(isCacheHit && !demoMode),
    isDemo: Boolean(demoMode),
    issueScan,
  });

  let currentBeginnerScore =
    beginnerScore || computeBeginnerFriendlinessScore(buildScoreArgs(null));

  const updateScorecardDisplay = ({ issueScan = null, isLoadingIssues = false } = {}) => {
    if (issueScan !== null) {
      currentBeginnerScore = computeBeginnerFriendlinessScore(buildScoreArgs(issueScan));
    }
    scoreSlot.replaceChildren(
      buildBeginnerScoreSection(currentBeginnerScore, {
        isLoadingIssues,
        onScanIssues: () => ensureIssuesLoaded({ bypassCache: Boolean(issuesLoaded) }),
      })
    );
    return currentBeginnerScore;
  };
  panel.appendChild(scoreSlot);

  // 2. Hairline Matrix Grid for Gateway Nodes
  const grid = document.createElement('div');
  grid.className = 'contribute-matrix-grid';

  const safeOwner = encodeURIComponent(owner);
  const safeRepo = encodeURIComponent(repo);
  const safeBranch = encodePathSegments(defaultBranch || 'main');
  const ghBase = `https://github.com/${safeOwner}/${safeRepo}`;
  const openIssuesCount = typeof metadata?.open_issues_count === 'number' ? metadata.open_issues_count : null;

  // 1. Issues Node with Live Ticket Stream
  const issuesNode = document.createElement('div');
  issuesNode.className = 'contribute-node';
  issuesNode.innerHTML = `
    <div>
      <div class="node-header">
        <span class="node-title">01 // ISSUE_TRACKER</span>
        ${
          !issuesEnabled
            ? '<span class="badge-tag badge-tag-warning">[ISSUES_DISABLED]</span>'
            : openIssuesCount !== null
            ? isCachedCount
              ? `<span class="badge-tag badge-tag-warning">[CACHED_COUNT: ${openIssuesCount} // UNCONFIRMED]</span>`
              : `<span class="badge-tag">[OPEN_ISSUES_&_PRS: ${openIssuesCount}]</span>`
            : ''
        }
      </div>
      <p class="node-desc">
        ${
          issuesEnabled
            ? 'Inspect live bug reports, proposed feature requests, or filter by beginner-friendly entry labels.'
            : 'GitHub Issues are disabled on this repository. Check Pull Requests or upstream mailing lists/contributing docs.'
        }
      </p>
      <div class="live-issues-stream" id="live-issues-stream" style="margin-top: 0.75rem; border-top: 1px solid var(--border-subtle); padding-top: 0.5rem;">
        <span class="text-muted" style="font-family: var(--font-mono); font-size: 11px;">${
          issuesEnabled ? '[SCANNING_GOOD_FIRST_ISSUES...]' : '[ISSUES_TRACKER_DISABLED_BY_REPO]'
        }</span>
      </div>
    </div>
    ${
      issuesEnabled
        ? `<div class="node-actions" style="margin-top: 0.75rem;">
            <a href="${escapeHtml(ghBase)}/issues" class="btn btn-primary btn-sm" target="_blank" rel="noopener noreferrer">
              ALL_ISSUES ↗
            </a>
            <a href="${escapeHtml(ghBase)}/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22" class="btn btn-secondary btn-sm" target="_blank" rel="noopener noreferrer">
              GOOD_FIRST_ISSUE ↗
            </a>
          </div>`
        : ''
    }
  `;
  grid.appendChild(issuesNode);

  let issuesLoaded = false;
  let issuesPromise = null;
  function ensureIssuesLoaded({ bypassCache = false } = {}) {
    if (!issuesEnabled) {
      onIssuesLoaded?.({ ok: true, issues: [], disabled: true });
      return Promise.resolve();
    }
    if (issuesLoaded && !bypassCache) {
      return Promise.resolve();
    }
    if (issuesPromise) {
      return issuesPromise;
    }

    const streamEl = issuesNode.querySelector('#live-issues-stream');

    const renderIssuesFailure = (msg) => {
      issuesLoaded = false;
      const stream = issuesNode.querySelector('#live-issues-stream');
      if (stream) {
        stream.innerHTML = `
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap;">
            <span style="color: var(--color-warning); font-family: var(--font-mono); font-size: 11px;">${escapeHtml(msg)}</span>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-retry-issues">RETRY_ISSUES</button>
          </div>
        `;
        stream.querySelector('#btn-retry-issues')?.addEventListener(
          'click',
          () => {
            ensureIssuesLoaded({ bypassCache: true });
          },
          signal ? { signal } : undefined
        );
      }
    };

    const renderIssueListHtml = (items, { isCached = false, isStale = false, issueFetchedAt = null } = {}) => {
      const headingHtml = demoMode
        ? `<div style="font-family: var(--font-mono); font-size: 10px; color: #F59E0B; font-weight: 700; margin-bottom: 0.35rem;">
             DEMO_FIXTURE_ISSUES [SAMPLE: ${items.length} // STATIC]:
           </div>`
        : isStale || isCached
        ? `<div style="font-family: var(--font-mono); font-size: 10px; color: #F59E0B; font-weight: 700; margin-bottom: 0.35rem; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.35rem;">
             <span>CACHED_ISSUES [FETCHED: ${escapeHtml(formatTimestamp(issueFetchedAt || fetchedAt))} // NOT CONFIRMED CURRENTLY OPEN]</span>
             <button type="button" class="btn btn-secondary btn-sm" id="btn-retry-issues">REFRESH_LIVE_ISSUES</button>
           </div>`
        : `<div style="font-family: var(--font-mono); font-size: 10px; color: #10B981; font-weight: 700; margin-bottom: 0.35rem;">
             LIVE_GOOD_FIRST_ISSUES [FOUND: ${items.length}]:
           </div>`;

      const staleWarningHtml =
        (isStale || isCached) && !demoMode
          ? `<p style="font-family: var(--font-mono); font-size: 10px; color: var(--text-muted); margin: 0 0 0.4rem;">
               Cached issue snapshots are not confirmed open and may have been closed or reassigned since fetch. Verify live status on GitHub or refresh when quota is available.
             </p>`
          : '';

      return `
        ${headingHtml}
        ${staleWarningHtml}
        <div style="display: flex; flex-direction: column; gap: 0.35rem;">
          ${items
            .map((issue) => {
              const safeIssueUrl = escapeHtml(sanitizeExternalUrl(issue.html_url, `${ghBase}/issues`));
              return `
                <a href="${safeIssueUrl}" target="_blank" rel="noopener noreferrer" class="live-issue-link" style="display: flex; align-items: center; justify-content: space-between; text-decoration: none; font-family: var(--font-mono); font-size: 11px; background-color: #030303; border: 1px solid var(--border-subtle); padding: 0.35rem 0.5rem; transition: all var(--duration-snap);">
                  <span style="color: #FFFFFF; max-width: 80%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">#${escapeHtml(issue.number)} ${escapeHtml(issue.title)}</span>
                  <span class="badge-tag" style="font-size: 9px;">${escapeHtml(issue.comments ?? 0)} 💬</span>
                </a>
              `;
            })
            .join('')}
        </div>
      `;
    };

    // Never present stale cached issues as confirmed open issues without trying/refreshing or explicit warning
    if (isStaleCache && !bypassCache && !demoMode) {
      if (streamEl) {
        if (cachedIssues && Array.isArray(cachedIssues.items) && cachedIssues.items.length > 0) {
          streamEl.innerHTML = renderIssueListHtml(cachedIssues.items, {
            isCached: true,
            isStale: true,
            issueFetchedAt: cachedIssues.fetchedAt,
          });
          streamEl.querySelector('#btn-retry-issues')?.addEventListener(
            'click',
            () => {
              ensureIssuesLoaded({ bypassCache: true });
            },
            signal ? { signal } : undefined
          );
          const nextScore = updateScorecardDisplay({
            issueScan: { status: 'loaded', items: cachedIssues.items, isCached: true, isStale: true },
          });
          onIssuesLoaded?.({
            ok: true,
            issues: cachedIssues.items,
            isCached: true,
            isStale: true,
            fetchedAt: cachedIssues.fetchedAt,
            beginnerScore: nextScore,
          });
        } else {
          renderIssuesFailure(
            `Viewing stale cached analysis (${formatTimestamp(fetchedAt)}). Live open issues are not confirmed while offline or rate-limited.`
          );
          const nextScore = updateScorecardDisplay({
            issueScan: { status: 'error', isStale: true, error: { kind: 'rate-limit', message: 'Stale cached view' } },
          });
          onIssuesLoaded?.({
            ok: false,
            error: { kind: 'rate-limit', message: 'Stale cached view' },
            issues: [],
            isStale: true,
            beginnerScore: nextScore,
          });
        }
      }
      return Promise.resolve();
    }

    updateScorecardDisplay({ issueScan: { status: 'loading' }, isLoadingIssues: true });

    if (streamEl) {
      streamEl.innerHTML =
        '<span class="text-muted" style="font-family: var(--font-mono); font-size: 11px;">[SCANNING_GOOD_FIRST_ISSUES...]</span>';
    }

    const activeFetch = getRepoIssues(owner, repo, {
      label: 'good first issue',
      perPage: 4,
      signal,
      demoMode,
      bypassCache,
    })
      .then((res) => {
        const stream = issuesNode.querySelector('#live-issues-stream');
        if (res.ok) {
          issuesLoaded = true;
          const issueFetchedAt = res.fetchedAt || Date.now();
          if (!demoMode && Array.isArray(res.data)) {
            recordCachedIssues(owner, repo, res.data, issueFetchedAt);
          }
          const isCachedIssueResp = Boolean(res.isCacheHit && !demoMode);
          const nextScore = updateScorecardDisplay({
            issueScan: {
              status: 'loaded',
              items: Array.isArray(res.data) ? res.data : [],
              isCached: isCachedIssueResp,
              isStale: false,
            },
          });
          if (!stream) return;
          if (Array.isArray(res.data) && res.data.length > 0) {
            stream.innerHTML = renderIssueListHtml(res.data, {
              isCached: isCachedIssueResp,
              isStale: false,
              issueFetchedAt,
            });
            stream.querySelector('#btn-retry-issues')?.addEventListener(
              'click',
              () => {
                ensureIssuesLoaded({ bypassCache: true });
              },
              signal ? { signal } : undefined
            );
            onIssuesLoaded?.({
              ok: true,
              issues: res.data,
              isCached: isCachedIssueResp,
              fetchedAt: issueFetchedAt,
              beginnerScore: nextScore,
            });
          } else {
            stream.innerHTML =
              '<span class="text-muted" style="font-family: var(--font-mono); font-size: 11px;">No open tickets labeled "good first issue".</span>';
            onIssuesLoaded?.({
              ok: true,
              issues: [],
              isCached: isCachedIssueResp,
              fetchedAt: issueFetchedAt,
              beginnerScore: nextScore,
            });
          }
          return;
        }

        // Failed request: allow subsequent retries rather than permanently locking out
        const nextScore = updateScorecardDisplay({
          issueScan: { status: 'error', error: res.error },
        });
        renderIssuesFailure(`Could not load beginner issues: ${res.error?.message || 'GitHub API unavailable'}`);
        onIssuesLoaded?.({ ok: false, error: res.error, issues: [], beginnerScore: nextScore });
      })
      .catch(() => {
        const nextScore = updateScorecardDisplay({
          issueScan: { status: 'error', error: { message: 'Could not retrieve issues from GitHub API.' } },
        });
        renderIssuesFailure('Could not retrieve issues from GitHub API.');
        onIssuesLoaded?.({ ok: false, issues: [], beginnerScore: nextScore });
      })
      .finally(() => {
        if (issuesPromise === activeFetch) {
          issuesPromise = null;
        }
      });

    issuesPromise = activeFetch;
    return activeFetch;
  }

  updateScorecardDisplay();

  if (!lazyIssues) {
    ensureIssuesLoaded();
  }

  // 2. Pull Requests Node
  const prNode = document.createElement('div');
  prNode.className = 'contribute-node';
  prNode.innerHTML = `
    <div>
      <div class="node-header">
        <span class="node-title">02 // PULL_REQUESTS</span>
        <span class="badge-tag">[ACTIVE_REVIEWS]</span>
      </div>
      <p class="node-desc">
        Examine open contributor pull requests, recent branch merges, and review discussions.
      </p>
    </div>
    <div class="node-actions">
      <a href="${escapeHtml(ghBase)}/pulls" class="btn btn-secondary btn-sm" target="_blank" rel="noopener noreferrer">
        OPEN_PRS ↗
      </a>
    </div>
  `;
  grid.appendChild(prNode);

  // 3. Contributing Guidelines Node
  const contribNode = document.createElement('div');
  contribNode.className = 'contribute-node';

  const safeContribName = contribFile ? escapeHtml(contribFile) : '';
  const safeContribHref = contribFile ? escapeHtml(`${ghBase}/blob/${safeBranch}/${encodePathSegments(contribFile)}`) : '';

  contribNode.innerHTML = `
    <div>
      <div class="node-header">
        <span class="node-title">03 // CONTRIBUTING_GUIDE</span>
        <span class="badge-tag ${contribFile ? 'badge-tag-nominal' : ''}">${contribFile ? `[FOUND: ${safeContribName}]` : '[NOT_DETECTED]'}</span>
      </div>
      <p class="node-desc">
        ${contribFile
          ? `Repository provides explicit guidelines in ${safeContribName} for branch naming, linting, and tests.`
          : 'No standalone CONTRIBUTING file detected in root. Review the README for contribution guidelines.'}
      </p>
    </div>
    <div class="node-actions">
      ${contribFile ? `
        <a href="${safeContribHref}" class="btn btn-primary btn-sm" target="_blank" rel="noopener noreferrer">
          VIEW_${safeContribName.toUpperCase()} ↗
        </a>
      ` : `
        <a href="${escapeHtml(ghBase)}#readme" class="btn btn-secondary btn-sm" target="_blank" rel="noopener noreferrer">
          CHECK_README ↗
        </a>
      `}
    </div>
  `;
  grid.appendChild(contribNode);

  // 4. License & Compliance Node
  const licenseNode = document.createElement('div');
  licenseNode.className = 'contribute-node';
  const licenseFile = detection?.licenseFile;
  const safeLicenseName = licenseName ? escapeHtml(licenseName) : '';
  const safeLicenseFile = licenseFile ? escapeHtml(licenseFile) : '';
  const safeLicenseHref = licenseFile ? escapeHtml(`${ghBase}/blob/${safeBranch}/${encodePathSegments(licenseFile)}`) : '';

  licenseNode.innerHTML = `
    <div>
      <div class="node-header">
        <span class="node-title">04 // COMPLIANCE_LICENSE</span>
        <span class="badge-tag ${licenseName ? 'badge-tag-info' : ''}">[${safeLicenseName || 'NO_SPDX'}]</span>
      </div>
      <p class="node-desc">
        ${licenseName ? `Governed under ${safeLicenseName}. Check usage and redistribution terms before cloning.` : 'No standard SPDX license reported in GitHub metadata.'}
      </p>
    </div>
    <div class="node-actions">
      ${licenseFile ? `
        <a href="${safeLicenseHref}" class="btn btn-secondary btn-sm" target="_blank" rel="noopener noreferrer">
          VIEW_${safeLicenseFile.toUpperCase()} ↗
        </a>
      ` : `
        <a href="${escapeHtml(ghBase)}" class="btn btn-secondary btn-sm" target="_blank" rel="noopener noreferrer">
          GH_SOURCE ↗
        </a>
      `}
    </div>
  `;
  grid.appendChild(licenseNode);

  // 5. PR Checklist Generator Card
  const checklistCard = document.createElement('div');
  checklistCard.className = 'contribute-node';
  checklistCard.style.gridColumn = '1 / -1';
  checklistCard.innerHTML = `
    <div>
      <div class="node-header">
        <span class="node-title">05 // PULL_REQUEST_STANDARDS_CHECKLIST</span>
        <span class="badge-tag badge-tag-nominal">CONVENTIONAL_COMMITS</span>
      </div>
      <p class="node-desc">
        Standard boilerplate checklist ready for PR submissions to <code>${escapeHtml(owner)}/${escapeHtml(repo)}</code>.
      </p>
    </div>
    <div class="node-actions">
      <button type="button" class="btn btn-primary btn-sm" id="btn-copy-pr-template">
        [COPY_PR_CHECKLIST]
      </button>
    </div>
  `;

  const copyPrBtn = checklistCard.querySelector('#btn-copy-pr-template');
  copyPrBtn?.addEventListener('click', async () => {
    const template = `## Proposed Changes
- [ ] Clear summary of modifications for ${owner}/${repo}

## Verification
- [ ] Ran automated tests and verified all checks pass
- [ ] Confirmed zero breaking changes or noted upgrade path
- [ ] Verified branch follows ${contribFile || 'project'} conventions

## Related Issues
Closes #`;

    try {
      await navigator.clipboard.writeText(template);
      copyPrBtn.textContent = '[CHECKLIST_COPIED ✓]';
      setTimeout(() => {
        copyPrBtn.textContent = '[COPY_PR_CHECKLIST]';
      }, 2000);
    } catch {
      copyPrBtn.textContent = '[COPY_FAILED]';
    }
  });

  grid.appendChild(checklistCard);
  panel.appendChild(grid);
  container.appendChild(panel);

  return { ensureIssuesLoaded };
}
