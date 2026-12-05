/**
 * INDUSTRIAL MODERNIST LANDING CONSOLE
 * Focused initial screen: concise one-sentence purpose, one primary repository input,
 * one example repository button, and clear public-only / read-only disclosure.
 */

import { APP_CONFIG } from '../core/config.js';

/**
 * @param {HTMLElement} container
 * @param {Object} options
 * @param {(url: string) => void} options.onSubmit
 * @param {() => void} [options.onLoadDemo]
 * @param {string} [options.initialValue='']
 * @param {string} [options.initialError='']
 * @param {string[]} [options.recentRepos=[]]
 */
export function renderLanding(container, { onSubmit, onLoadDemo, initialValue = '', initialError = '', recentRepos = [] }) {
  container.innerHTML = '';

  const consoleWrapper = document.createElement('div');
  consoleWrapper.className = 'landing-console';

  // Section Blueprint Bar
  const blueprintBar = document.createElement('div');
  blueprintBar.className = 'section-blueprint-bar';
  blueprintBar.innerHTML = `
    <span class="blueprint-eyebrow">00 // PUBLIC_GITHUB_ORIENTATION</span>
    <span class="blueprint-coords">[PUBLIC_REPOS_ONLY • READ_ONLY]</span>
  `;
  consoleWrapper.appendChild(blueprintBar);

  // Focused Hero Section
  const heroBlock = document.createElement('section');
  heroBlock.className = 'hero-block';

  const metaRow = document.createElement('div');
  metaRow.className = 'hero-header-meta';
  metaRow.innerHTML = `
    <span class="badge-tag badge-tag-nominal"><span class="badge-led"></span>PUBLIC_REPOS_ONLY</span>
    <span class="badge-tag">[NO_SIGN_IN]</span>
    <span class="badge-tag">[ZERO_CODE_EXECUTION]</span>
  `;
  heroBlock.appendChild(metaRow);

  const headline = document.createElement('h1');
  headline.className = 'hero-headline';
  headline.textContent = APP_CONFIG.tagline;
  heroBlock.appendChild(headline);

  const subline = document.createElement('p');
  subline.className = 'hero-subline';
  subline.textContent = APP_CONFIG.description;
  heroBlock.appendChild(subline);

  // Radar Input Panel
  const radarPanel = document.createElement('div');
  radarPanel.className = 'radar-input-panel';

  radarPanel.innerHTML = `
    <span class="corner-tick corner-tl" aria-hidden="true"></span>
    <span class="corner-tick corner-tr" aria-hidden="true"></span>
    <span class="corner-tick corner-bl" aria-hidden="true"></span>
    <span class="corner-tick corner-br" aria-hidden="true"></span>
  `;

  const form = document.createElement('form');
  form.noValidate = true;

  const inputGroup = document.createElement('div');
  inputGroup.className = 'radar-input-group';

  const prefixBox = document.createElement('div');
  prefixBox.className = 'input-prefix-box';

  const promptPrefix = document.createElement('span');
  promptPrefix.className = 'prompt-prefix';
  promptPrefix.textContent = 'gh://github.com/';

  const input = document.createElement('input');
  input.id = 'repo-url-input';
  input.name = 'repoUrl';
  input.type = 'text';
  input.className = 'radar-input';
  input.placeholder = 'owner/repo or https://github.com/owner/repo';
  input.value = initialValue;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-label', 'Public GitHub Repository URL or owner/repo shorthand');

  const keycapHint = document.createElement('span');
  keycapHint.className = 'input-keycap-hint';
  keycapHint.innerHTML = '<span class="keycap">ENTER ↵</span>';

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'btn-input-clear';
  clearBtn.setAttribute('aria-label', 'Clear search input');
  clearBtn.textContent = '✕';
  clearBtn.style.display = initialValue ? 'inline-flex' : 'none';
  clearBtn.addEventListener('click', () => {
    input.value = '';
    clearBtn.style.display = 'none';
    input.focus();
  });

  input.addEventListener('input', () => {
    clearBtn.style.display = input.value ? 'inline-flex' : 'none';
  });

  const inputLabel = document.createElement('label');
  inputLabel.htmlFor = 'repo-url-input';
  inputLabel.className = 'sr-only';
  inputLabel.textContent = 'Public GitHub repository URL or owner/repo';

  prefixBox.appendChild(inputLabel);
  prefixBox.appendChild(promptPrefix);
  prefixBox.appendChild(input);
  prefixBox.appendChild(clearBtn);
  prefixBox.appendChild(keycapHint);

  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.id = 'btn-explore-repo';
  submitBtn.className = 'btn btn-primary';
  submitBtn.textContent = 'EXPLORE_REPO';

  const exampleBtn = document.createElement('button');
  exampleBtn.type = 'button';
  exampleBtn.id = 'btn-example-repo';
  exampleBtn.className = 'btn btn-secondary';
  exampleBtn.textContent = 'TRY_EXAMPLE: vitejs/vite';
  exampleBtn.title = 'Run a live GitHub API analysis on vitejs/vite';
  exampleBtn.addEventListener('click', () => {
    input.value = 'vitejs/vite';
    errorEl.textContent = '';
    onSubmit('vitejs/vite');
  });

  inputGroup.appendChild(prefixBox);
  inputGroup.appendChild(submitBtn);
  inputGroup.appendChild(exampleBtn);

  const errorEl = document.createElement('div');
  errorEl.className = 'radar-error';
  errorEl.setAttribute('aria-live', 'polite');
  if (initialError) {
    errorEl.textContent = `[ERR] ${initialError}`;
  }

  const helperRow = document.createElement('div');
  helperRow.className = 'landing-helper-row';
  helperRow.innerHTML =
    '<span>Supports public GitHub repositories only (<code>owner/repo</code>, HTTPS URL, <code>.git</code>) • Read-only • Zero code execution.</span>';

  if (onLoadDemo) {
    const demoLink = document.createElement('button');
    demoLink.type = 'button';
    demoLink.id = 'btn-offline-demo';
    demoLink.className = 'landing-inline-demo-btn';
    demoLink.textContent = 'Offline demo snapshot';
    demoLink.title = 'Load pre-cached static demo fixture without calling GitHub API';
    demoLink.addEventListener('click', onLoadDemo);
    helperRow.appendChild(demoLink);
  }

  form.appendChild(inputGroup);
  form.appendChild(errorEl);
  form.appendChild(helperRow);
  radarPanel.appendChild(form);

  if (recentRepos && recentRepos.length > 0) {
    const recentRow = document.createElement('div');
    recentRow.className = 'presets-row recent-targets-row';

    const recentLabel = document.createElement('span');
    recentLabel.className = 'presets-label';
    recentLabel.textContent = 'RECENT:';
    recentRow.appendChild(recentLabel);

    recentRepos.slice(0, 4).forEach((r) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'preset-chip';
      chip.textContent = r;
      chip.title = `Re-inspect ${r}`;
      chip.addEventListener('click', () => {
        input.value = r;
        errorEl.textContent = '';
        onSubmit(r);
      });
      recentRow.appendChild(chip);
    });

    radarPanel.appendChild(recentRow);
  }

  heroBlock.appendChild(radarPanel);
  consoleWrapper.appendChild(heroBlock);

  // Form submit handler
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = input.value.trim();
    if (!val) {
      errorEl.textContent = '[ERR] Enter a GitHub repository URL or owner/repo, such as vitejs/vite.';
      input.focus();
      return;
    }
    errorEl.textContent = '';
    onSubmit(val);
  });

  input.addEventListener('input', () => {
    if (errorEl.textContent) {
      errorEl.textContent = '';
    }
  });

  container.appendChild(consoleWrapper);
}
