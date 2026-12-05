/**
 * INDUSTRIAL MODERNIST README TERMINAL
 * DOMPurify-sanitized markdown terminal with TOC jump rack,
 * [RAW] / [PARSED] view toggles, and safe GitHub links.
 */

import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { escapeHtml, encodePathSegments } from '../core/formatters.js';

marked.setOptions({
  gfm: true,
  breaks: true,
});

function getPurifier() {
  if (typeof window !== 'undefined' && typeof DOMPurify.sanitize === 'function') {
    return DOMPurify;
  }
  if (typeof window !== 'undefined' && typeof DOMPurify === 'function') {
    return DOMPurify(window);
  }
  return {
    sanitize: (html) => escapeHtml(html),
  };
}

export function sanitizeReadmeHtml(rawHtml) {
  const purifier = getPurifier();
  return purifier.sanitize(rawHtml, {
    FORBID_TAGS: ['script', 'style', 'iframe', 'frame', 'object', 'embed', 'form', 'input', 'textarea', 'button', 'svg', 'math'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'onchange', 'onsubmit', 'style', 'srcdoc', 'formaction'],
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|#|\/(?!\/))/i,
    ADD_ATTR: ['target', 'rel'],
    SANITIZE_NAMED_PROPS: true,
  });
}

export function rewriteRelativeGithubLinks(html, owner, repo, defaultBranch = 'main') {
  if (!owner || !repo || !html) return html;

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  const safeOwner = encodeURIComponent(owner);
  const safeRepo = encodeURIComponent(repo);
  const safeBranch = encodePathSegments(defaultBranch || 'main');
  const githubBlobBase = `https://github.com/${safeOwner}/${safeRepo}/blob/${safeBranch}/`;
  const githubRawBase = `https://raw.githubusercontent.com/${safeOwner}/${safeRepo}/${safeBranch}/`;

  const links = doc.querySelectorAll('a');
  links.forEach((a) => {
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');

    const href = (a.getAttribute('href') || '').trim();
    if (!href) return;
    if (href.startsWith('#')) return;

    const normalizedHref = href.replace(/[\x00-\x20\x7f]+/g, '');
    if (normalizedHref.startsWith('//') || (/^[a-z][a-z0-9+.-]*:/i.test(normalizedHref) && !/^(?:https?|mailto):/i.test(normalizedHref))) {
      a.removeAttribute('href');
      return;
    }

    if (!/^https?:\/\//i.test(href) && !/^mailto:/i.test(href)) {
      const cleanPath = href.replace(/^\.\//, '').replace(/^\/+/, '');
      a.setAttribute('href', `${githubBlobBase}${encodePathSegments(cleanPath)}`);
    }
  });

  const images = doc.querySelectorAll('img');
  images.forEach((img) => {
    img.setAttribute('loading', 'lazy');
    const src = (img.getAttribute('src') || '').trim();
    if (!src) return;

    const normalizedSrc = src.replace(/[\x00-\x20\x7f]+/g, '');
    if (
      normalizedSrc.startsWith('//') ||
      (/^[a-z][a-z0-9+.-]*:/i.test(normalizedSrc) &&
        !/^https?:/i.test(normalizedSrc) &&
        !/^data:image\/(?:png|jpe?g|gif|webp);/i.test(normalizedSrc))
    ) {
      img.removeAttribute('src');
      return;
    }

    if (!/^https?:\/\//i.test(src) && !/^data:/i.test(src)) {
      const cleanPath = src.replace(/^\.\//, '').replace(/^\/+/, '');
      img.setAttribute('src', `${githubRawBase}${encodePathSegments(cleanPath)}`);
    }
  });

  return doc.body.innerHTML;
}

export function extractHeadings(html) {
  if (!html) return [];
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const headings = [];

  doc.querySelectorAll('h1, h2, h3').forEach((heading, idx) => {
    const text = heading.textContent.trim();
    if (!text) return;
    const id = heading.id || `heading-${idx}-${text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}`;
    headings.push({
      id,
      text,
      level: parseInt(heading.tagName.substring(1), 10),
    });
  });

  return headings;
}

/**
 * @param {HTMLElement} container
 * @param {Object} params
 * @param {string | null} params.readmeText
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {string} [params.defaultBranch='main']
 * @param {import('../services/github-api.js').ApiError | null} [params.error]
 */
export function renderReadme(container, { readmeText, owner, repo, defaultBranch = 'main', error = null }) {
  container.innerHTML = '';

  const panel = document.createElement('div');
  panel.className = 'readme-terminal-panel';

  // Panel Header Bar
  const header = document.createElement('div');
  header.className = 'panel-header-bar';

  const leftGroup = document.createElement('div');
  leftGroup.className = 'panel-header-left';
  leftGroup.innerHTML = `
    <span class="panel-id-label">MODULE // 04_README_TERMINAL</span>
    <span class="badge-tag">${readmeText ? '[BUFFER: SANITIZED_GFM]' : '[BUFFER: EMPTY]'}</span>
  `;
  header.appendChild(leftGroup);

  const actions = document.createElement('div');
  actions.className = 'panel-header-right';

  if (readmeText) {
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'btn btn-secondary btn-sm';
    toggleBtn.textContent = '[MODE: RAW]';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-secondary btn-sm';
    copyBtn.textContent = '[COPY_RAW]';
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(readmeText);
        copyBtn.textContent = '[COPIED_OK ✓]';
        setTimeout(() => {
          copyBtn.textContent = '[COPY_RAW]';
        }, 2000);
      } catch {
        copyBtn.textContent = '[COPY_FAILED]';
      }
    });

    const ghLink = document.createElement('a');
    ghLink.className = 'btn btn-secondary btn-sm';
    ghLink.href = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}#readme`;
    ghLink.target = '_blank';
    ghLink.rel = 'noopener noreferrer';
    ghLink.textContent = 'GH_README ↗';

    actions.appendChild(toggleBtn);
    actions.appendChild(copyBtn);
    actions.appendChild(ghLink);
    header.appendChild(actions);
    panel.appendChild(header);

    // Rewrite relative GitHub links before final DOMPurify sanitization
    let sanitizedHtml = '';
    try {
      const rawParsed = marked.parse(readmeText);
      const rewritten = rewriteRelativeGithubLinks(rawParsed, owner, repo, defaultBranch);
      sanitizedHtml = sanitizeReadmeHtml(rewritten);
    } catch {
      sanitizedHtml = `<pre class="readme-raw-pre">${escapeHtml(readmeText)}</pre>`;
    }

    // TOC Section Navigation Rack
    const headings = extractHeadings(sanitizedHtml);
    if (headings.length > 2) {
      const tocRack = document.createElement('div');
      tocRack.className = 'readme-toc-rack';
      tocRack.innerHTML = '<span class="toc-label">TOC // JUMP:</span>';

      headings.slice(0, 6).forEach((h) => {
        const chip = document.createElement('a');
        chip.className = 'toc-chip';
        chip.href = `#${h.id}`;
        chip.textContent = `[${h.text.toUpperCase().slice(0, 24)}]`;
        chip.addEventListener('click', (e) => {
          e.preventDefault();
          const target = (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
            ? panel.querySelector(`[id="${CSS.escape(h.id)}"]`)
            : null;
          const resolvedTarget = target ||
            Array.from(panel.querySelectorAll('h1, h2, h3')).find((el) => el.textContent.trim() === h.text);
          if (resolvedTarget) {
            resolvedTarget.scrollIntoView({ behavior: 'smooth', block: 'start' });
            resolvedTarget.setAttribute('tabindex', '-1');
            resolvedTarget.focus();
          }
        });
        tocRack.appendChild(chip);
      });

      panel.appendChild(tocRack);
    }

    // Scrollable Viewport
    const viewport = document.createElement('div');
    viewport.className = 'terminal-scroll-viewport';

    const renderedDiv = document.createElement('div');
    renderedDiv.className = 'markdown-body';
    renderedDiv.innerHTML = sanitizedHtml;

    renderedDiv.querySelectorAll('h1, h2, h3').forEach((h, idx) => {
      const text = h.textContent.trim();
      if (!h.id) {
        h.id = `heading-${idx}-${text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}`;
      }
    });

    const rawPre = document.createElement('pre');
    rawPre.className = 'readme-raw-pre';
    rawPre.style.display = 'none';
    rawPre.textContent = readmeText;

    let isRaw = false;
    toggleBtn.addEventListener('click', () => {
      isRaw = !isRaw;
      if (isRaw) {
        renderedDiv.style.display = 'none';
        rawPre.style.display = 'block';
        toggleBtn.textContent = '[MODE: PARSED]';
      } else {
        renderedDiv.style.display = 'block';
        rawPre.style.display = 'none';
        toggleBtn.textContent = '[MODE: RAW]';
      }
    });

    viewport.appendChild(renderedDiv);
    viewport.appendChild(rawPre);
    panel.appendChild(viewport);
  } else {
    // Missing README
    header.appendChild(actions);
    panel.appendChild(header);

    const emptyBox = document.createElement('div');
    emptyBox.className = 'radar-telemetry-error';
    emptyBox.innerHTML = `
      <div class="error-headline">${error && error.status === 404 ? '[README_BUFFER_NOT_FOUND]' : '[README_UNAVAILABLE]'}</div>
      <p style="color: var(--text-secondary); font-size: 13px; margin-bottom: 1rem;">
        ${error && error.status === 404
          ? 'No README file was detected in the root of the default branch.'
          : 'Could not retrieve README stream from GitHub REST API.'}
      </p>
      <a href="https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">
        INSPECT_REPO_ROOT ↗
      </a>
    `;
    panel.appendChild(emptyBox);
  }

  container.appendChild(panel);
}
