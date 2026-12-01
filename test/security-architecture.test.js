import { describe, it, expect, beforeEach } from 'vitest';
import { escapeHtml, sanitizeExternalUrl } from '../src/core/formatters.js';
import {
  setEphemeralToken,
  getEphemeralToken,
  clearEphemeralToken,
  githubFetch,
  clearApiCache,
} from '../src/services/github-api.js';

describe('Security & Architecture Hardening', () => {
  beforeEach(() => {
    clearEphemeralToken();
    clearApiCache();
  });

  it('escapes HTML special characters in untrusted repository strings', () => {
    expect(escapeHtml('<script>alert("xss")</script>')).toBe(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'
    );
    expect(escapeHtml("a & b 'c'")).toBe('a &amp; b &#39;c&#39;');
  });

  it('blocks non-http(s) URLs in sanitizeExternalUrl', () => {
    expect(sanitizeExternalUrl('javascript:alert(1)')).toBe('#');
    expect(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>')).toBe('#');
    expect(sanitizeExternalUrl('https://github.com/vitejs/vite')).toBe('https://github.com/vitejs/vite');
  });

  it('rejects ephemeral PAT tokens containing whitespace or control characters', () => {
    setEphemeralToken('ghp_validtoken123\r\nX-Injected: evil');
    expect(getEphemeralToken()).toBeNull();

    setEphemeralToken('ghp_validtoken123');
    expect(getEphemeralToken()).toBe('ghp_validtoken123');
  });

  it('blocks malformed or protocol-relative SSRF endpoints in githubFetch', async () => {
    const res1 = await githubFetch('//evil.com/steal');
    expect(res1.ok).toBe(false);
    expect(res1.error.kind).toBe('invalid-response');

    const res2 = await githubFetch('https://evil.com/steal');
    expect(res2.ok).toBe(false);
    expect(res2.error.kind).toBe('invalid-response');
  });

  it('aborts in-flight githubFetch immediately when AbortSignal is aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const res = await githubFetch('/repos/vitejs/vite', { signal: controller.signal, bypassCache: true });
    expect(res.ok).toBe(false);
    expect(res.error.kind).toBe('network');
  });
});
