/**
 * Safe formatting helpers for repository data, numbers, dates, and nullable fields.
 */

/**
 * Format numbers into compact strings (e.g. 1200 -> '1.2k', 3450000 -> '3.5M').
 * @param {number | null | undefined} num
 * @returns {string}
 */
export function formatCompactNumber(num) {
  if (num === null || num === undefined || typeof num !== 'number' || isNaN(num)) {
    return '0';
  }
  if (num < 1000) return num.toString();
  if (num < 1000000) {
    const formatted = (num / 1000).toFixed(num >= 10000 ? 0 : 1);
    return `${formatted.replace(/\.0$/, '')}k`;
  }
  const formatted = (num / 1000000).toFixed(1);
  return `${formatted.replace(/\.0$/, '')}M`;
}

/**
 * Format byte sizes into human readable sizes.
 * @param {number | null | undefined} bytes
 * @returns {string}
 */
export function formatFileSize(bytes) {
  if (bytes === null || bytes === undefined || typeof bytes !== 'number' || isNaN(bytes)) {
    return '—';
  }
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const unit = units[i] || 'B';
  const value = (bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1);
  return `${value} ${unit}`;
}

/**
 * Render nullable string or fallback to an em dash.
 * @param {string | null | undefined} value
 * @param {string} [fallback='—']
 * @returns {string}
 */
export function formatNullable(value, fallback = '—') {
  if (value === null || value === undefined) return fallback;
  const str = String(value).trim();
  return str.length > 0 ? str : fallback;
}

/**
 * Format date string into human readable format.
 * @param {string | null | undefined} dateStr
 * @returns {string}
 */
export function formatDate(dateStr) {
  if (!dateStr) return '—';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '—';
  }
}

/**
 * Returns a suitable icon identifier / emoji or CSS class based on entry type and filename.
 * @param {{ name: string, type: string }} entry
 * @returns {{ icon: string, label: string, category: string }}
 */
export function getFileIconInfo(entry) {
  if (entry.type === 'dir') {
    return { icon: '📁', label: 'Directory', category: 'folder' };
  }
  if (entry.type === 'submodule') {
    return { icon: '📦', label: 'Submodule', category: 'submodule' };
  }
  if (entry.type === 'symlink') {
    return { icon: '🔗', label: 'Symlink', category: 'symlink' };
  }

  const name = entry.name.toLowerCase();

  if (name.startsWith('readme')) {
    return { icon: '📖', label: 'Documentation', category: 'readme' };
  }
  if (name.startsWith('license') || name.startsWith('licence')) {
    return { icon: '⚖️', label: 'License', category: 'license' };
  }
  if (name.startsWith('contributing')) {
    return { icon: '🤝', label: 'Contributing Guide', category: 'contribute' };
  }
  if (name === 'package.json' || name === 'cargo.toml' || name === 'pyproject.toml' || name === 'go.mod' || name === 'pom.xml') {
    return { icon: '⚙️', label: 'Package Manifest', category: 'manifest' };
  }
  if (name.endsWith('.lock') || name.endsWith('-lock.json') || name.endsWith('.lockb') || name.endsWith('.lock.yaml')) {
    return { icon: '🔒', label: 'Lockfile', category: 'lockfile' };
  }
  if (name.endsWith('.js') || name.endsWith('.mjs') || name.endsWith('.cjs')) {
    return { icon: '📄', label: 'JavaScript', category: 'code' };
  }
  if (name.endsWith('.ts') || name.endsWith('.mts') || name.endsWith('.cts')) {
    return { icon: '📄', label: 'TypeScript', category: 'code' };
  }
  if (name.endsWith('.py')) {
    return { icon: '🐍', label: 'Python', category: 'code' };
  }
  if (name.endsWith('.go')) {
    return { icon: '🐹', label: 'Go', category: 'code' };
  }
  if (name.endsWith('.rs')) {
    return { icon: '🦀', label: 'Rust', category: 'code' };
  }
  if (name.endsWith('.html') || name.endsWith('.htm')) {
    return { icon: '🌐', label: 'HTML', category: 'markup' };
  }
  if (name.endsWith('.css') || name.endsWith('.scss') || name.endsWith('.sass')) {
    return { icon: '🎨', label: 'Stylesheet', category: 'style' };
  }
  if (name.endsWith('.json') || name.endsWith('.yaml') || name.endsWith('.yml') || name.endsWith('.toml')) {
    return { icon: '🔧', label: 'Configuration', category: 'config' };
  }
  if (name.endsWith('.md') || name.endsWith('.rst') || name.endsWith('.txt')) {
    return { icon: '📝', label: 'Text/Markdown', category: 'docs' };
  }
  if (name.endsWith('.png') || name.endsWith('.jpg') || name.endsWith('.jpeg') || name.endsWith('.gif') || name.endsWith('.svg') || name.endsWith('.webp')) {
    return { icon: '🖼️', label: 'Image', category: 'asset' };
  }
  if (name === 'dockerfile' || name.startsWith('docker-compose') || name === 'compose.yaml') {
    return { icon: '🐳', label: 'Docker Container', category: 'docker' };
  }

  return { icon: '📄', label: 'File', category: 'file' };
}

/**
 * Escapes HTML special characters to prevent DOM XSS when rendering untrusted repository data.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Validates that an external URL uses http(s) before embedding into href/src attributes.
 * Rejects control characters, embedded credentials, and non-HTTP(S) schemes.
 * @param {unknown} rawUrl
 * @param {string} [fallback='#']
 * @returns {string}
 */
export function sanitizeExternalUrl(rawUrl, fallback = '#') {
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;
  if (/[\x00-\x1f\x7f]/.test(rawUrl)) return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
      return fallback;
    }
    return parsed.toString();
  } catch {
    return fallback;
  }
}

/**
 * Validates that a CSS color value is a strict hex color before embedding into inline styles.
 * @param {unknown} color
 * @param {string} [fallback='#10B981']
 * @returns {string}
 */
export function safeCssColor(color, fallback = '#10B981') {
  if (typeof color !== 'string') return fallback;
  const trimmed = color.trim();
  return /^#[0-9a-f]{3,8}$/i.test(trimmed) ? trimmed : fallback;
}

/**
 * URI-encodes each path segment while preserving `/` separators and stripping traversal segments.
 * @param {string} path
 * @returns {string}
 */
export function encodePathSegments(path = '') {
  return String(path)
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/**
 * Formats an epoch millisecond timestamp or ISO date string into a readable local timestamp with relative age.
 * @param {number | string | null | undefined} timestampInput
 * @param {number} [nowMs=Date.now()]
 * @returns {string}
 */
export function formatTimestamp(timestampInput, nowMs = Date.now()) {
  const epochMs =
    typeof timestampInput === 'string' && timestampInput.trim()
      ? Date.parse(timestampInput)
      : timestampInput;
  if (typeof epochMs !== 'number' || !Number.isFinite(epochMs) || epochMs <= 0) {
    return 'Unknown';
  }
  try {
    const d = new Date(epochMs);
    if (Number.isNaN(d.getTime())) return 'Unknown';
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const diffSec = Math.max(0, Math.floor((nowMs - epochMs) / 1000));
    let relStr = 'just now';
    if (diffSec >= 86400) {
      relStr = `${Math.floor(diffSec / 86400)}d ago`;
    } else if (diffSec >= 3600) {
      relStr = `${Math.floor(diffSec / 3600)}h ago`;
    } else if (diffSec >= 60) {
      relStr = `${Math.floor(diffSec / 60)}m ago`;
    } else if (diffSec >= 5) {
      relStr = `${diffSec}s ago`;
    }
    return `${timeStr} (${relStr})`;
  } catch {
    return 'Unknown';
  }
}

/**
 * Converts a markdown heading string to a GitHub-compatible section anchor slug.
 * @param {string} headingText
 * @returns {string}
 */
export function toGithubHeadingAnchor(headingText = '') {
  return String(headingText)
    .trim()
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Builds a canonical GitHub blob URL for a file path with an optional section anchor.
 * @param {string} owner
 * @param {string} repo
 * @param {string} [defaultBranch='main']
 * @param {string} [filePath='']
 * @param {string} [anchor='']
 * @returns {string}
 */
export function buildGithubFileUrl(owner, repo, defaultBranch = 'main', filePath = '', anchor = '') {
  if (!owner || !repo) return '#';
  const base = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  if (!filePath) {
    return anchor ? `${base}#${encodeURIComponent(anchor)}` : base;
  }
  const branchSeg = encodePathSegments(defaultBranch || 'main') || 'main';
  const fileSeg = encodePathSegments(filePath);
  const cleanAnchor = anchor ? `#${encodeURIComponent(anchor.replace(/^#+/, ''))}` : '';
  return `${base}/blob/${branchSeg}/${fileSeg}${cleanAnchor}`;
}

/**
 * Announces a concise status update to the primary screen-reader live region when mounted.
 * @param {string} message
 */
export function announceLiveStatus(message) {
  if (typeof document === 'undefined' || typeof message !== 'string') return;
  const el = document.getElementById('app-live-announcer');
  if (el) el.textContent = message;
}

/**
 * Copies text via Clipboard API and returns true only after writeText resolves cleanly.
 * Never returns true when clipboard access is unavailable or throws.
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyTextToClipboard(text) {
  if (typeof navigator === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
    return false;
  }
  try {
    await navigator.clipboard.writeText(String(text ?? ''));
    return true;
  } catch {
    return false;
  }
}

/**
 * Temporarily updates a button label/style after an async action and restores its original state.
 * @param {HTMLButtonElement | null} button
 * @param {string} feedbackText
 * @param {{
 *   feedbackHtml?: string,
 *   resetText?: string,
 *   resetHtml?: string,
 *   originalText?: string,
 *   isSuccess?: boolean,
 *   isError?: boolean,
 *   timeoutMs?: number,
 *   restoreMs?: number,
 *   liveMessage?: string,
 * }} [options]
 */
export function showButtonFeedback(
  button,
  feedbackText,
  {
    feedbackHtml = '',
    resetText = '',
    resetHtml = '',
    originalText = '',
    isSuccess = true,
    isError = false,
    timeoutMs,
    restoreMs = 2000,
    liveMessage = '',
  } = {}
) {
  if (liveMessage) {
    announceLiveStatus(liveMessage);
  }
  if (!button) return;
  if (!button.dataset.origLabel) {
    button.dataset.origLabel = resetText || originalText || button.textContent || '';
  }
  const prevTimer = Number(button.dataset.feedbackTimerId);
  if (Number.isFinite(prevTimer) && prevTimer > 0) {
    clearTimeout(prevTimer);
  }
  if (feedbackHtml) {
    button.innerHTML = feedbackHtml;
  } else {
    button.textContent = feedbackText;
  }
  button.classList.toggle('btn-success', Boolean(isSuccess && !isError));
  button.classList.toggle('btn-error-feedback', Boolean(isError));
  const duration = Number.isFinite(timeoutMs) ? timeoutMs : restoreMs;
  const timerId = setTimeout(() => {
    if (resetHtml) {
      button.innerHTML = resetHtml;
    } else {
      button.textContent = resetText || button.dataset.origLabel || originalText;
    }
    button.classList.remove('btn-success', 'btn-error-feedback');
    delete button.dataset.feedbackTimerId;
  }, duration);
  button.dataset.feedbackTimerId = String(timerId);
}

/**
 * Triggers a client-side file download from a Blob without external requests.
 * Returns true if the download anchor was dispatched, false if unsupported or failed.
 * @param {string} content
 * @param {string} filename
 * @param {string} mimeType
 * @returns {boolean}
 */
export function triggerBlobDownload(content, filename, mimeType) {
  if (typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return false;
  }
  try {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL?.(url), 1000);
    return true;
  } catch {
    return false;
  }
}
