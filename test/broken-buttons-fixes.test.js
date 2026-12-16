import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DEMO_SNAPSHOT } from '../src/services/demo-snapshot.js';
import { renderResults } from '../src/ui/render-results.js';
import { renderReadme } from '../src/ui/render-readme.js';
import { renderEnv } from '../src/ui/render-env.js';
import { renderErrorState } from '../src/ui/render-states.js';
import { setupCommandPalette } from '../src/ui/render-palette.js';
import { getRepoContents, getRepoIssues } from '../src/services/repository-service.js';

describe('Broken Buttons & Link Executions Fixes', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    window.location.hash = '';
    vi.restoreAllMocks();
  });

  it('renders all action buttons with explicit IDs and wires onCompare callback', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    let compared = null;
    let changedRepo = false;

    // Mock prompt
    vi.spyOn(window, 'prompt').mockReturnValue('webpack/webpack');

    renderResults(container, {
      data: DEMO_SNAPSHOT,
      onChangeRepo: () => {
        changedRepo = true;
      },
      onCompare: (curr, vs) => {
        compared = { curr, vs };
      },
    });

    const compareBtn = container.querySelector('#btn-vs-compare');
    expect(compareBtn).toBeDefined();
    expect(compareBtn.textContent).toContain('Compare');

    compareBtn.click();
    expect(compared).toEqual({ curr: 'vitejs/vite', vs: 'webpack/webpack' });

    const changeBtn = container.querySelector('#btn-change-target');
    expect(changeBtn).toBeDefined();
    changeBtn.click();
    expect(changedRepo).toBe(true);

    expect(container.querySelector('#btn-copy-md-report')).toBeDefined();
    expect(container.querySelector('#btn-export-json')).toBeDefined();
    expect(container.querySelector('#btn-share-url')).toBeDefined();
    expect(container.querySelector('#btn-export-dossier')).toBeDefined();
    expect(container.querySelector('#btn-readme-badge')).toBeDefined();
  });

  it('wires Overview shortcut triggers 06 // ENV and 07 // DEPS to their tabs synchronously', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    renderResults(container, {
      data: DEMO_SNAPSHOT,
      onChangeRepo: () => {},
      onCompare: () => {},
    });

    const shortcutEnv = container.querySelector('#shortcut-env');
    const shortcutDeps = container.querySelector('#shortcut-deps');
    const tabEnv = container.querySelector('#tab-env');
    const tabDeps = container.querySelector('#tab-deps');

    expect(shortcutEnv).toBeDefined();
    expect(shortcutDeps).toBeDefined();

    // Verify clicking shortcut-env activates tab-env
    shortcutEnv.click();
    expect(tabEnv.classList.contains('active')).toBe(true);

    // Verify clicking shortcut-deps activates tab-deps
    shortcutDeps.click();
    expect(tabDeps.classList.contains('active')).toBe(true);
  });

  it('provides offline directory contents and issues in explicit demo mode without network calls', async () => {
    const packagesRes = await getRepoContents('vitejs', 'vite', 'main', 'packages', { demoMode: true });
    expect(packagesRes.ok).toBe(true);
    expect(Array.isArray(packagesRes.data)).toBe(true);
    expect(packagesRes.data.some((item) => item.name === 'vite')).toBe(true);

    const issuesRes = await getRepoIssues('vitejs', 'vite', { label: 'good first issue', demoMode: true });
    expect(issuesRes.ok).toBe(true);
    expect(Array.isArray(issuesRes.data)).toBe(true);
    expect(issuesRes.data.length).toBeGreaterThan(0);
    expect(issuesRes.data[0].number).toBeDefined();
  });

  it('safely handles empty command palette search without crashing or setting NaN index', () => {
    const palette = setupCommandPalette({
      onSelectTab: () => {},
      onAction: () => {},
      onExplore: () => {},
    });

    palette.open();
    const dialog = document.getElementById('command-palette-dialog');
    const input = dialog.querySelector('#palette-search-input');

    // Type 2-letter query with no matches so currentFiltered is empty
    input.value = 'zz';
    input.dispatchEvent(new Event('input'));

    const emptyMsg = dialog.textContent;
    expect(emptyMsg).toContain('No matching sections or commands.');

    // Arrow down / up / enter should not throw or cause NaN
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

    palette.close();
  });

  it('matches README heading IDs with TOC chips and enables smooth navigation', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const sampleReadme = `
# Vite: Next Generation Frontend Tooling
## Overview
## Getting Started
## Configuration Details
## Community Support
    `;

    renderReadme(container, {
      readmeText: sampleReadme,
      owner: 'vitejs',
      repo: 'vite',
    });

    const tocRack = container.querySelector('.readme-toc-rack');
    expect(tocRack).toBeDefined();

    const chips = tocRack.querySelectorAll('.toc-chip');
    expect(chips.length).toBeGreaterThan(0);

    // Mock scrollIntoView
    Element.prototype.scrollIntoView = vi.fn();

    // Click first TOC chip
    chips[0].click();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it('safely copies environment variables with quotes and special characters without HTML truncation', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    let writtenText = null;
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: vi.fn(async (t) => {
          writtenText = t;
        }),
      },
    });

    const mockEntries = [
      {
        key: 'APP_SECRET',
        value: '"super-secret-hex-key-9988"',
        comment: 'Contains double quotes',
        type: { label: 'SECRET_KEY', badgeClass: 'badge-tag-critical', isSecret: true },
      },
      {
        key: 'DATABASE_URL',
        value: 'postgres://user:pass@localhost:5432/repology?ssl=true',
        comment: 'Database connection',
        type: { label: 'DATABASE_URL', badgeClass: 'badge-tag-nominal', isSecret: false },
      },
    ];

    renderEnv(container, {
      envData: {
        hasEnvFile: true,
        fileName: '.env.example',
        entries: mockEntries,
        secretCount: 1,
        totalCount: 2,
      },
      owner: 'testowner',
      repo: 'testrepo',
    });

    const copyBtns = container.querySelectorAll('.btn-copy-entry');
    expect(copyBtns.length).toBe(2);

    // Click the button for the first entry containing quotes
    copyBtns[0].click();
    // Allow promise tick
    await Promise.resolve();

    expect(writtenText).toBe('APP_SECRET="super-secret-hex-key-9988"');

    // Check generate .env.local button has explicit ID
    const genBtn = container.querySelector('#btn-generate-env');
    expect(genBtn).toBeDefined();

    // Check copy keys button has explicit ID
    const copyKeysBtn = container.querySelector('#btn-copy-keys');
    expect(copyKeysBtn).toBeDefined();
  });

  it('renders CONFIGURE_PAT_TOKEN button on rate limit error state and connects to telemetry dialog trigger', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const triggerBtn = document.createElement('button');
    triggerBtn.id = 'header-rate-telemetry';
    let openedDialog = false;
    triggerBtn.addEventListener('click', () => {
      openedDialog = true;
    });
    document.body.appendChild(triggerBtn);

    renderErrorState(container, {
      error: {
        kind: 'rate-limit',
        status: 403,
        message: 'API rate limit exceeded for IP',
      },
      onRetry: () => {},
      onReset: () => {},
    });

    const patBtn = container.querySelector('#btn-error-configure-pat');
    expect(patBtn).toBeDefined();
    expect(patBtn.textContent).toContain('Add GitHub Token');

    patBtn.click();
    expect(openedDialog).toBe(true);
  });
  it('clicking nav tab buttons switches active panels and calls replaceState cleanly', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const replaceStateSpy = vi.spyOn(window.history, 'replaceState');

    renderResults(container, {
      data: DEMO_SNAPSHOT,
      onChangeRepo: () => {},
      onCompare: () => {},
    });

    const tabFiles = container.querySelector('#tab-files');
    const panelFiles = container.querySelector('#panel-files');
    const panelOverview = container.querySelector('#panel-overview');

    expect(panelOverview.style.display).toBe('block');
    expect(panelFiles.style.display).toBe('none');

    tabFiles.click();

    expect(tabFiles.classList.contains('active')).toBe(true);
    expect(panelFiles.style.display).toBe('block');
    expect(panelOverview.style.display).toBe('none');
    expect(replaceStateSpy).toHaveBeenCalledWith(null, '', '#files');

    const tabSetup = container.querySelector('#tab-setup');
    const panelSetup = container.querySelector('#panel-setup');
    tabSetup.click();

    expect(tabSetup.classList.contains('active')).toBe(true);
    expect(panelSetup.style.display).toBe('block');
    expect(panelFiles.style.display).toBe('none');
    expect(replaceStateSpy).toHaveBeenCalledWith(null, '', '#setup');
  });

});
