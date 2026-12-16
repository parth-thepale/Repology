import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { withAnalyzeApiBridge } from './helpers/mock-analyze-api.js';
import {
  githubFetch,
  clearApiCache,
  setEphemeralToken,
  getEphemeralToken,
  clearEphemeralToken,
  validateEphemeralToken,
  activateValidatedToken,
  getAuthState,
  sessionRateLimit,
} from '../src/services/github-api.js';

function buildCoreShellMarkup() {
  return `
    <header class="app-header">
      <div class="header-left">
        <a id="brand-home-link" href="/">REPOLOGY</a>
        <nav class="header-mode-nav" aria-label="Primary sections">
          <a href="/" class="header-nav-link active" id="nav-analyzer" aria-current="page">ANALYZER</a>
          <a href="/hub" class="header-nav-link" id="nav-hub">HUB</a>
        </nav>
      </div>
      <div class="header-right">
        <button type="button" id="header-rate-telemetry">
          <span id="telemetry-rate-remaining">READY</span>
          <span id="telemetry-rate-reset">60/HR</span>
          <span id="telemetry-token-status">[NO_TOKEN]</span>
        </button>
        <button type="button" id="header-btn-search">/ SEARCH</button>
        <button type="button" id="header-btn-palette">PALETTE</button>
        <button type="button" id="header-btn-esc">ESC</button>
      </div>
    </header>
    <main id="app" class="main-content" role="main" aria-live="polite"></main>
    <dialog id="token-dialog">
      <div class="modal-body">
        <div class="token-input-wrapper">
          <input id="input-pat-token" type="password" />
        </div>
      </div>
      <button type="button" id="btn-close-dialog">CLOSE</button>
      <button type="button" id="btn-clear-token">CLEAR</button>
      <button type="button" id="btn-save-token">SAVE</button>
    </dialog>
  `;
}

async function bootCoreApp() {
  vi.resetModules();
  document.body.innerHTML = buildCoreShellMarkup();
  window.history.replaceState({}, '', '/');
  const mainMod = await import('../src/main.js');
  const apiMod = await import('../src/services/github-api.js');
  return { mainMod, apiMod };
}

describe('Batch 1: Token Validation, Auth-Generation Isolation & Dialog Lifecycle', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clearApiCache();
    clearEphemeralToken();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    if (typeof globalThis.__repologyMainCleanup === 'function') {
      globalThis.__repologyMainCleanup();
    }
    document.body.innerHTML = '';
    localStorage.clear();
    sessionStorage.clear();
    clearApiCache();
    clearEphemeralToken();
    vi.restoreAllMocks();
  });

  it('validates printable ASCII only and rejects whitespace, control, and non-ASCII characters', () => {
    expect(validateEphemeralToken('tok_valid_AZ09._-~!').ok).toBe(true);

    const invalidInputs = [
      '',
      '   ',
      null,
      undefined,
      'tok with space',
      ' leading_space',
      'trailing_space ',
      'tok\tcontrol',
      'tok\r\nX-Injected: bad',
      'tok\x00null',
      'tok\x7fdel',
      'tok_unicode_é',
      'tok_emdash—1',
      'tok_zwsp\u200B',
    ];

    for (const candidate of invalidInputs) {
      const check = validateEphemeralToken(candidate);
      expect(check.ok).toBe(false);
    }
  });

  it('never mutates active token state or authGeneration on invalid or empty input', () => {
    const initialSet = setEphemeralToken('tok_active_initial_1');
    expect(initialSet.ok).toBe(true);
    const baselineGen = getAuthState().generation;

    const badInputs = ['', '   ', ' tok_padded', 'tok\nline', 'tok_non_ascii_ü'];
    for (const bad of badInputs) {
      const res = setEphemeralToken(bad);
      expect(res.ok).toBe(false);
      expect(getEphemeralToken()).toBe('tok_active_initial_1');
      expect(getAuthState().generation).toBe(baselineGen);
      expect(sessionRateLimit.hasCustomToken).toBe(true);
    }
  });

  it('empty Save in token dialog never clears an existing active token', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ resources: { core: { remaining: 4999, limit: 5000, reset: 1999999999 } } }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      )
    );

    sessionStorage.setItem('repology_ephemeral_pat', 'tok_existing_active_1');
    const { apiMod } = await bootCoreApp();

    await vi.waitFor(() => {
      expect(apiMod.getEphemeralToken()).toBe('tok_existing_active_1');
    });

    const initialFetchCount = fetchSpy.mock.calls.length;
    document.getElementById('header-rate-telemetry').click();

    const input = document.getElementById('input-pat-token');
    input.value = '   ';
    document.getElementById('btn-save-token').click();

    expect(apiMod.getEphemeralToken()).toBe('tok_existing_active_1');
    expect(sessionStorage.getItem('repology_ephemeral_pat')).toBe('tok_existing_active_1');
    expect(document.getElementById('token-dialog').open).toBe(true);
    expect(document.getElementById('token-dialog-error').textContent).toContain('[ERR]');
    expect(fetchSpy).toHaveBeenCalledTimes(initialFetchCount);
  });

  it('explicit Clear resets auth state, rate-limit counters, and purges authenticated caches', async () => {
    const firstSet = setEphemeralToken('tok_clear_target_1');
    expect(firstSet.ok).toBe(true);
    const genBeforeClear = getAuthState().generation;

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 10, full_name: 'acme/priv-check', private: false }), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-ratelimit-remaining': '4950',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-reset': '1999999999',
          },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 11, full_name: 'acme/priv-check', private: false }), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-ratelimit-remaining': '59',
            'x-ratelimit-limit': '60',
            'x-ratelimit-reset': '1999999999',
          },
        })
      );

    const authRes = await githubFetch('/repos/acme/priv-check');
    expect(authRes.ok).toBe(true);
    expect(sessionRateLimit.remaining).toBe(4950);
    expect(sessionRateLimit.limit).toBe(5000);

    const cleared = clearEphemeralToken();
    expect(cleared.ok).toBe(true);
    expect(cleared.cleared).toBe(true);
    expect(getEphemeralToken()).toBeNull();
    expect(sessionStorage.getItem('repology_ephemeral_pat')).toBeNull();
    expect(getAuthState().generation).toBeGreaterThan(genBeforeClear);
    expect(sessionRateLimit.hasCustomToken).toBe(false);
    expect(sessionRateLimit.tokenError).toBe(false);
    expect(sessionRateLimit.remaining).toBeNull();
    expect(sessionRateLimit.limit).toBeNull();
    expect(sessionRateLimit.resetEpoch).toBeNull();
    expect(sessionRateLimit.isLimited).toBe(false);

    const anonRes = await githubFetch('/repos/acme/priv-check');
    expect(anonRes.ok).toBe(true);
    expect(anonRes.data.id).toBe(11);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1][1].headers.get('Authorization')).toBeNull();
  });

  it('HTTP 401 during save or replacement never leaves the rejected PAT active and preserves previous valid token', async () => {
    // 1. No prior token: 401 must not persist rejected PAT
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('Bad credentials', { status: 401 }));
    const failNoPrev = await activateValidatedToken('tok_rejected_401_a');
    expect(failNoPrev.ok).toBe(false);
    expect(failNoPrev.reason).toBe('unauthorized');
    expect(failNoPrev.status).toBe(401);
    expect(getEphemeralToken()).toBeNull();
    expect(sessionStorage.getItem('repology_ephemeral_pat')).toBeNull();

    // 2. Valid prior token active: 401 replacement must preserve previous valid PAT
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ resources: { core: { remaining: 4990, limit: 5000, reset: 1999999999 } } }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    const goodActivate = await activateValidatedToken('tok_good_previous_1');
    expect(goodActivate.ok).toBe(true);
    expect(getEphemeralToken()).toBe('tok_good_previous_1');
    expect(sessionRateLimit.remaining).toBe(4990);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('Bad credentials', { status: 401 }));
    const failReplace = await activateValidatedToken('tok_rejected_401_b');
    expect(failReplace.ok).toBe(false);
    expect(failReplace.status).toBe(401);
    expect(failReplace.preservedPrevious).toBe(true);
    expect(getEphemeralToken()).toBe('tok_good_previous_1');
    expect(sessionStorage.getItem('repology_ephemeral_pat')).toBe('tok_good_previous_1');
    expect(sessionRateLimit.remaining).toBe(4990);
    expect(sessionRateLimit.tokenError).toBe(false);

    // 3. Previously active token already hit mid-session 401: failed replacement clears known-bad PAT
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('Revoked', { status: 401 }));
    const midSession401 = await githubFetch('/repos/acme/revoked', { bypassCache: true });
    expect(midSession401.ok).toBe(false);
    expect(sessionRateLimit.tokenError).toBe(true);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('Bad replacement', { status: 401 }));
    const replaceAfterRevoke = await activateValidatedToken('tok_rejected_401_c');
    expect(replaceAfterRevoke.ok).toBe(false);
    expect(replaceAfterRevoke.preservedPrevious).toBe(false);
    expect(getEphemeralToken()).toBeNull();
    expect(sessionStorage.getItem('repology_ephemeral_pat')).toBeNull();
  });

  it('handles sessionStorage access failures distinctly from invalid-token input', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage blocked', 'SecurityError');
    });

    const invalidRes = setEphemeralToken('bad token');
    expect(invalidRes.ok).toBe(false);
    expect(invalidRes.reason).toBe('invalid-format');

    const storageRes = setEphemeralToken('tok_valid_ascii_1');
    expect(storageRes.ok).toBe(false);
    expect(storageRes.reason).toBe('storage-unavailable');

    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ resources: { core: { remaining: 5000, limit: 5000, reset: 1999999999 } } }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      )
    );
    const { apiMod } = await bootCoreApp();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage blocked', 'SecurityError');
    });

    document.getElementById('header-rate-telemetry').click();
    document.getElementById('input-pat-token').value = 'tok_valid_ascii_2';
    document.getElementById('btn-save-token').click();

    await vi.waitFor(() => {
      expect(document.getElementById('token-dialog-error').textContent).toContain('[ERR_STORAGE]');
    });
    expect(apiMod.getEphemeralToken()).toBeNull();
  });

  it('prevents an older in-flight request from overwriting new token state after replacement', async () => {
    setEphemeralToken('tok_gen_alpha_1');

    let resolveSlowFetch;
    let capturedAbortSignal;
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce((_url, init) => {
        capturedAbortSignal = init.signal;
        return new Promise((resolve) => {
          resolveSlowFetch = resolve;
        });
      })
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 202, full_name: 'acme/fast', private: false }), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-ratelimit-remaining': '4888',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-reset': '1999999999',
          },
        })
      );

    const oldPending = githubFetch('/repos/acme/slow', { bypassCache: true });
    expect(capturedAbortSignal.aborted).toBe(false);

    // Replace PAT mid-flight
    setEphemeralToken('tok_gen_beta_2');
    expect(capturedAbortSignal.aborted).toBe(true);

    // New token establishes fresh rate-limit state
    const newRes = await githubFetch('/repos/acme/fast', { bypassCache: true });
    expect(newRes.ok).toBe(true);
    expect(sessionRateLimit.remaining).toBe(4888);
    expect(sessionRateLimit.tokenError).toBe(false);

    // Slow old response settles with 401 and exhausted quota headers
    resolveSlowFetch(
      new Response(JSON.stringify({ message: 'Bad credentials' }), {
        status: 401,
        headers: {
          'content-type': 'application/json',
          'x-ratelimit-remaining': '0',
          'x-ratelimit-limit': '60',
          'x-ratelimit-reset': '1700000000',
        },
      })
    );

    const oldRes = await oldPending;
    expect(oldRes.ok).toBe(false);
    expect(sessionRateLimit.remaining).toBe(4888);
    expect(sessionRateLimit.limit).toBe(5000);
    expect(sessionRateLimit.resetEpoch).toBe(1999999999);
    expect(sessionRateLimit.isLimited).toBe(false);
    expect(sessionRateLimit.tokenError).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('prevents an older in-flight request from restoring stale quota or error state after Clear', async () => {
    setEphemeralToken('tok_before_clear_1');

    let resolveSlowFetch;
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSlowFetch = resolve;
        })
    );

    const pending = githubFetch('/repos/acme/stale-after-clear', { bypassCache: true });
    clearEphemeralToken();

    expect(getEphemeralToken()).toBeNull();
    expect(sessionRateLimit.remaining).toBeNull();
    expect(sessionRateLimit.hasCustomToken).toBe(false);

    resolveSlowFetch(
      new Response(JSON.stringify({ id: 99, full_name: 'acme/stale-after-clear', private: false }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-ratelimit-remaining': '4321',
          'x-ratelimit-limit': '5000',
          'x-ratelimit-reset': '1999999999',
        },
      })
    );

    const res = await pending;
    expect(res.ok).toBe(false);
    expect(sessionRateLimit.remaining).toBeNull();
    expect(sessionRateLimit.limit).toBeNull();
    expect(sessionRateLimit.resetEpoch).toBeNull();
    expect(sessionRateLimit.hasCustomToken).toBe(false);
    expect(sessionRateLimit.tokenError).toBe(false);
  });

  it('prevents duplicate Save/Clear requests while validation is pending and cancels active Core requests', async () => {
    let resolveProbe;
    let probeCalls = 0;
    let coreFetchAborted = false;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(withAnalyzeApiBridge((url, init = {}) => {
      const u = String(url);
      if (u.endsWith('/rate_limit')) {
        const authHeader = init.headers?.get?.('Authorization');
        if (authHeader === 'Bearer tok_pending_save_1') {
          probeCalls += 1;
          return new Promise((resolve) => {
            resolveProbe = resolve;
          });
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({ resources: { core: { remaining: 58, limit: 60, reset: 1999999999 } } }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        );
      }
      if (u.includes('/repos/acme/active-req')) {
        init.signal?.addEventListener('abort', () => {
          coreFetchAborted = true;
        });
        return new Promise(() => {}); // Stays pending until aborted
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    }));

    const { mainMod, apiMod } = await bootCoreApp();

    // Start an active Core exploration request
    mainMod.handleExplore('acme/active-req');
    await vi.waitFor(() => {
      expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('/api/analyze?owner=acme&repo=active-req'))).toBe(true);
    });

    // Open dialog and click Save twice rapidly
    document.getElementById('header-rate-telemetry').click();
    const input = document.getElementById('input-pat-token');
    const saveBtn = document.getElementById('btn-save-token');
    const clearBtn = document.getElementById('btn-clear-token');

    input.value = 'tok_pending_save_1';
    saveBtn.click();
    saveBtn.click();
    clearBtn.click();

    expect(probeCalls).toBe(1);
    expect(saveBtn.disabled).toBe(true);
    expect(clearBtn.disabled).toBe(true);

    resolveProbe(
      new Response(
        JSON.stringify({ resources: { core: { remaining: 4995, limit: 5000, reset: 1999999999 } } }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    await vi.waitFor(() => {
      expect(document.getElementById('token-dialog').open).toBe(false);
    });

    expect(coreFetchAborted).toBe(true);
    expect(apiMod.getEphemeralToken()).toBe('tok_pending_save_1');
    expect(saveBtn.disabled).toBe(false);
    expect(clearBtn.disabled).toBe(false);
  });

  it('never prefills the raw stored PAT into the input when reopening the dialog and shows status instead', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ resources: { core: { remaining: 5000, limit: 5000, reset: 1999999999 } } }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      )
    );

    const secretToken = 'tok_never_prefill_987654';
    const { apiMod } = await bootCoreApp();

    document.getElementById('header-rate-telemetry').click();
    document.getElementById('input-pat-token').value = secretToken;
    document.getElementById('btn-save-token').click();

    await vi.waitFor(() => {
      expect(document.getElementById('token-dialog').open).toBe(false);
    });
    expect(apiMod.getEphemeralToken()).toBe(secretToken);

    // Reopen dialog
    document.getElementById('header-rate-telemetry').click();
    const reopenedInput = document.getElementById('input-pat-token');
    const statusEl = document.getElementById('token-dialog-status');

    expect(reopenedInput.value).toBe('');
    expect(statusEl).not.toBeNull();
    expect(statusEl.textContent).toContain('Token saved for this browser tab (hidden)');
    expect(statusEl.textContent).not.toContain(secretToken);
    expect(document.getElementById('telemetry-token-status').textContent).toBe('Token 5k/hr');
  });

  it('prevents duplicate Clear probes on double-click and cancels pending validation when dialog closes', async () => {
    let resolveAnonProbe;
    let anonProbeCount = 0;
    let validationSignalAborted = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const u = String(url);
      if (u.endsWith('/rate_limit')) {
        const auth = init.headers?.get?.('Authorization');
        if (auth === 'Bearer tok_cancel_on_close_1') {
          init.signal?.addEventListener('abort', () => {
            validationSignalAborted = true;
          });
          return new Promise(() => {});
        }
        if (!auth && anonProbeCount > 0) {
          anonProbeCount += 1;
          return new Promise((resolve) => {
            resolveAnonProbe = resolve;
          });
        }
        anonProbeCount += 1;
        return Promise.resolve(
          new Response(
            JSON.stringify({ resources: { core: { remaining: 57, limit: 60, reset: 1999999999 } } }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    sessionStorage.setItem('repology_ephemeral_pat', 'tok_active_for_clear_1');
    const { apiMod } = await bootCoreApp();

    // Wait for boot probe to complete first
    await vi.waitFor(() => {
      expect(anonProbeCount).toBe(1);
    });

    // Open dialog, start Save validation, then close dialog mid-validation
    document.getElementById('header-rate-telemetry').click();
    document.getElementById('input-pat-token').value = 'tok_cancel_on_close_1';
    document.getElementById('btn-save-token').click();
    document.getElementById('btn-close-dialog').click();

    expect(validationSignalAborted).toBe(true);
    expect(apiMod.getEphemeralToken()).toBe('tok_active_for_clear_1');
    expect(document.getElementById('input-pat-token').value).toBe('');

    // Reopen and double-click Clear rapidly
    document.getElementById('header-rate-telemetry').click();
    const clearBtn = document.getElementById('btn-clear-token');
    clearBtn.click();
    clearBtn.click();

    expect(apiMod.getEphemeralToken()).toBeNull();
    expect(anonProbeCount).toBe(2); // Only 1 clear probe added after boot probe

    resolveAnonProbe(
      new Response(
        JSON.stringify({ resources: { core: { remaining: 60, limit: 60, reset: 1999999999 } } }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    await vi.waitFor(() => {
      expect(document.getElementById('telemetry-token-status').textContent).toBe('No Token');
      expect(clearBtn.disabled).toBe(false);
    });
  });

  it('keeps Core Analyzer exploration compatible with validated PATs and anonymous fallback', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const u = String(url);
      if (u.endsWith('/rate_limit')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ resources: { core: { remaining: 4999, limit: 5000, reset: 1999999999 } } }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        );
      }
      if (u.endsWith('/repos/acme/widget')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              name: 'widget',
              full_name: 'acme/widget',
              owner: { login: 'acme' },
              private: false,
              default_branch: 'main',
              stargazers_count: 100,
              forks_count: 10,
              open_issues_count: 2,
              pushed_at: new Date().toISOString(),
            }),
            { status: 200, headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '4998' } }
          )
        );
      }
      if (u.includes('/contents')) {
        return Promise.resolve(
          new Response(JSON.stringify([{ name: 'README.md', path: 'README.md', type: 'file', size: 20 }]), {
            status: 200,
          })
        );
      }
      if (u.includes('/readme')) {
        return Promise.resolve(new Response('# Widget\n\nWorks cleanly.', { status: 200 }));
      }
      if (u.includes('/languages')) {
        return Promise.resolve(new Response(JSON.stringify({ JavaScript: 500 }), { status: 200 }));
      }
      if (u.includes('/git/trees/')) {
        return Promise.resolve(
          new Response(JSON.stringify({ tree: [{ path: 'README.md', type: 'blob' }], truncated: false }), {
            status: 200,
          })
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const { mainMod } = await bootCoreApp();
    document.getElementById('header-rate-telemetry').click();
    document.getElementById('input-pat-token').value = 'tok_core_compat_1';
    document.getElementById('btn-save-token').click();

    await vi.waitFor(() => {
      expect(document.getElementById('token-dialog').open).toBe(false);
    });

    await mainMod.handleExplore('acme/widget');
    expect(document.getElementById('tab-overview')).not.toBeNull();
    expect(document.getElementById('telemetry-token-status').textContent).toBe('Token 5k/hr');
    const repoCall = fetchSpy.mock.calls.find(([u]) => String(u).endsWith('/repos/acme/widget'));
    expect(repoCall[1].headers.get('Authorization')).toBe('Bearer tok_core_compat_1');
  });
});

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeRateLimitResponse(remaining, limit = 5000, reset = 1999999999) {
  return new Response(
    JSON.stringify({ resources: { core: { remaining, limit, reset } } }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
}

describe('Batch 1.1: Token Lifecycle Race-Condition Hardening', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clearApiCache();
    clearEphemeralToken();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    if (typeof globalThis.__repologyMainCleanup === 'function') {
      globalThis.__repologyMainCleanup();
    }
    document.body.innerHTML = '';
    localStorage.clear();
    sessionStorage.clear();
    clearApiCache();
    clearEphemeralToken();
    vi.restoreAllMocks();
  });

  it('ensures newer candidate always wins when older candidate resolves faster', async () => {
    const olderDeferred = createDeferred();
    const newerDeferred = createDeferred();

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const auth = init.headers?.get?.('Authorization');
      if (auth === 'Bearer tok_candidate_old_fast') return olderDeferred.promise;
      if (auth === 'Bearer tok_candidate_new_slow') return newerDeferred.promise;
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const olderPromise = activateValidatedToken('tok_candidate_old_fast');
    const newerPromise = activateValidatedToken('tok_candidate_new_slow');

    // Older candidate returns 200 first
    olderDeferred.resolve(makeRateLimitResponse(4111, 5000, 1999991111));
    const olderRes = await olderPromise;

    expect(olderRes.ok).toBe(false);
    expect(olderRes.reason).toBe('aborted');
    expect(getEphemeralToken()).toBeNull();
    expect(sessionStorage.getItem('repology_ephemeral_pat')).toBeNull();

    // Newer candidate returns 200 afterward and wins
    newerDeferred.resolve(makeRateLimitResponse(4992, 5000, 1999992222));
    const newerRes = await newerPromise;

    expect(newerRes.ok).toBe(true);
    expect(getEphemeralToken()).toBe('tok_candidate_new_slow');
    expect(sessionStorage.getItem('repology_ephemeral_pat')).toBe('tok_candidate_new_slow');
    expect(sessionRateLimit.remaining).toBe(4992);
    expect(sessionRateLimit.hasCustomToken).toBe(true);
  });

  it('prevents pending anonymous candidate activation from winning after explicit Clear or direct setEphemeralToken', async () => {
    const anonCandidateDeferred = createDeferred();
    const directRaceDeferred = createDeferred();

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const auth = init.headers?.get?.('Authorization');
      if (auth === 'Bearer tok_anon_race_clear') return anonCandidateDeferred.promise;
      if (auth === 'Bearer tok_pending_direct_race') return directRaceDeferred.promise;
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    // 1. No active PAT: start candidate validation, then call explicit clearEphemeralToken()
    expect(getEphemeralToken()).toBeNull();
    const pendingAnonActivate = activateValidatedToken('tok_anon_race_clear');
    const clearResult = clearEphemeralToken();
    expect(clearResult.ok).toBe(true);

    anonCandidateDeferred.resolve(makeRateLimitResponse(4800, 5000, 1999993333));
    const clearedRaceRes = await pendingAnonActivate;

    expect(clearedRaceRes.ok).toBe(false);
    expect(clearedRaceRes.reason).toBe('aborted');
    expect(getEphemeralToken()).toBeNull();
    expect(sessionRateLimit.hasCustomToken).toBe(false);

    // 2. Pending candidate validation interrupted by direct setEphemeralToken()
    const pendingDirectActivate = activateValidatedToken('tok_pending_direct_race');
    const directRes = setEphemeralToken('tok_direct_override_1');
    expect(directRes.ok).toBe(true);

    directRaceDeferred.resolve(makeRateLimitResponse(4700, 5000, 1999994444));
    const directRaceOutcome = await pendingDirectActivate;

    expect(directRaceOutcome.ok).toBe(false);
    expect(directRaceOutcome.reason).toBe('aborted');
    expect(getEphemeralToken()).toBe('tok_direct_override_1');
  });

  it('prevents candidate fetch resolving 200 after dialog close from activating', async () => {
    const saveFetchDeferred = createDeferred();
    let bootCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const auth = init.headers?.get?.('Authorization');
      if (String(url).endsWith('/rate_limit')) {
        if (auth === 'Bearer tok_fetch_after_close') {
          // Deliberately ignore AbortSignal to verify post-await dialog close cancellation
          return saveFetchDeferred.promise;
        }
        bootCount += 1;
        return Promise.resolve(makeRateLimitResponse(58, 60, 1999999999));
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const { apiMod } = await bootCoreApp();
    await vi.waitFor(() => {
      expect(bootCount).toBe(1);
    });

    document.getElementById('header-rate-telemetry').click();
    document.getElementById('input-pat-token').value = 'tok_fetch_after_close';
    document.getElementById('btn-save-token').click();

    // Close dialog while fetch is still pending
    document.getElementById('btn-close-dialog').click();
    expect(document.getElementById('input-pat-token').value).toBe('');

    // Resolve fetch with 200 OK after dialog close
    saveFetchDeferred.resolve(makeRateLimitResponse(4999, 5000, 1999999999));
    await new Promise((r) => setTimeout(r, 0));

    expect(apiMod.getEphemeralToken()).toBeNull();
    expect(sessionStorage.getItem('repology_ephemeral_pat')).toBeNull();
    expect(document.getElementById('telemetry-token-status').textContent).toBe('No Token');
  });

  it('prevents candidate response.json() resolving after dialog close from activating', async () => {
    const jsonDeferred = createDeferred();
    let jsonCalled = false;
    let bootCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const auth = init.headers?.get?.('Authorization');
      if (String(url).endsWith('/rate_limit')) {
        if (auth === 'Bearer tok_json_after_close') {
          return Promise.resolve({
            ok: true,
            status: 200,
            headers: new Headers(),
            json: () => {
              jsonCalled = true;
              return jsonDeferred.promise;
            },
          });
        }
        bootCount += 1;
        return Promise.resolve(makeRateLimitResponse(59, 60, 1999999999));
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const { apiMod } = await bootCoreApp();
    await vi.waitFor(() => {
      expect(bootCount).toBe(1);
    });

    document.getElementById('header-rate-telemetry').click();
    document.getElementById('input-pat-token').value = 'tok_json_after_close';
    document.getElementById('btn-save-token').click();

    await vi.waitFor(() => {
      expect(jsonCalled).toBe(true);
    });

    // Close dialog while awaiting response.json()
    document.getElementById('btn-close-dialog').click();

    // Resolve response.json() cleanly after close
    jsonDeferred.resolve({ resources: { core: { remaining: 4990, limit: 5000, reset: 1999999999 } } });
    await new Promise((r) => setTimeout(r, 0));

    expect(apiMod.getEphemeralToken()).toBeNull();
    expect(sessionStorage.getItem('repology_ephemeral_pat')).toBeNull();
    expect(document.getElementById('telemetry-token-status').textContent).toBe('No Token');
  });

  it('aborts pending candidate activation on teardownApp() and skips Clear telemetry update after teardown', async () => {
    // Part A: pending Save interrupted by teardownApp()
    const teardownSaveDeferred = createDeferred();
    let bootProbes = 0;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const auth = init.headers?.get?.('Authorization');
      if (String(url).endsWith('/rate_limit')) {
        if (auth === 'Bearer tok_teardown_save_1') {
          return teardownSaveDeferred.promise;
        }
        bootProbes += 1;
        return Promise.resolve(makeRateLimitResponse(56, 60, 1999999999));
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    let booted = await bootCoreApp();
    await vi.waitFor(() => {
      expect(bootProbes).toBe(1);
    });

    document.getElementById('header-rate-telemetry').click();
    document.getElementById('input-pat-token').value = 'tok_teardown_save_1';
    document.getElementById('btn-save-token').click();

    globalThis.__repologyMainCleanup();
    teardownSaveDeferred.resolve(makeRateLimitResponse(4998, 5000, 1999999999));
    await new Promise((r) => setTimeout(r, 0));

    expect(booted.apiMod.getEphemeralToken()).toBeNull();
    expect(document.getElementById('telemetry-token-status').textContent).toBe('No Token');

    // Part B: Clear's post-clear probe completes after teardownApp() without updating telemetry DOM
    fetchSpy.mockRestore();
    const clearProbeDeferred = createDeferred();
    let phase2Probes = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).endsWith('/rate_limit')) {
        phase2Probes += 1;
        if (phase2Probes === 1) {
          return Promise.resolve(makeRateLimitResponse(4950, 5000, 1999999999));
        }
        return clearProbeDeferred.promise;
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    sessionStorage.setItem('repology_ephemeral_pat', 'tok_teardown_clear_1');
    await bootCoreApp();
    await vi.waitFor(() => {
      expect(phase2Probes).toBe(1);
    });

    document.getElementById('header-rate-telemetry').click();
    document.getElementById('btn-clear-token').click();

    await vi.waitFor(() => {
      expect(phase2Probes).toBe(2);
    });

    const remEl = document.getElementById('telemetry-rate-remaining');
    remEl.textContent = 'TEARDOWN_SENTINEL';
    globalThis.__repologyMainCleanup();

    clearProbeDeferred.resolve(makeRateLimitResponse(60, 60, 1999999999));
    await new Promise((r) => setTimeout(r, 0));

    expect(remEl.textContent).toBe('TEARDOWN_SENTINEL');
  });

  it('never reuses stale gen-0 anonymous in-flight request across anon -> PAT -> anon transitions', async () => {
    const gen0Deferred = createDeferred();
    let repoFetchCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).endsWith('/repos/org/anon-transition')) {
        repoFetchCount += 1;
        if (repoFetchCount === 1) {
          return gen0Deferred.promise;
        }
        return Promise.resolve(
          new Response(JSON.stringify({ name: 'fresh-gen2' }), {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'X-RateLimit-Remaining': '58',
              'X-RateLimit-Limit': '60',
              'X-RateLimit-Reset': '1999999999',
            },
          })
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    // gen 0: start anonymous request
    const gen0Req = githubFetch('/repos/org/anon-transition');
    expect(repoFetchCount).toBe(1);

    // gen 1 -> gen 2: anon -> PAT -> anon
    expect(setEphemeralToken('tok_mid_transition_1').ok).toBe(true);
    expect(clearEphemeralToken().ok).toBe(true);
    expect(getAuthState().generation).toBeGreaterThanOrEqual(2);

    // gen 2: anonymous request to same endpoint must start a fresh fetch
    const gen2Res = await githubFetch('/repos/org/anon-transition');
    expect(repoFetchCount).toBe(2);
    expect(gen2Res.ok).toBe(true);
    expect(gen2Res.data.name).toBe('fresh-gen2');
    expect(sessionRateLimit.remaining).toBe(58);

    // Late gen 0 settlement must not overwrite gen 2 quota or cache
    gen0Deferred.resolve(
      new Response(JSON.stringify({ name: 'stale-gen0' }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'X-RateLimit-Remaining': '2',
          'X-RateLimit-Limit': '60',
          'X-RateLimit-Reset': '1888888888',
        },
      })
    );
    const gen0Res = await gen0Req;
    expect(gen0Res.ok).toBe(false);
    expect(sessionRateLimit.remaining).toBe(58);

    const cachedGen2 = await githubFetch('/repos/org/anon-transition');
    expect(cachedGen2.ok).toBe(true);
    expect(cachedGen2.data.name).toBe('fresh-gen2');
  });

  it('prevents Token A HTTP 200 response settling after Token B activation from overwriting quota or cache', async () => {
    const tokenADeferred = createDeferred();
    let callCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      if (String(url).endsWith('/repos/org/shared-after-swap')) {
        callCount += 1;
        const auth = init.headers?.get?.('Authorization');
        if (auth === 'Bearer tok_alpha_stale') {
          return tokenADeferred.promise;
        }
        return Promise.resolve(
          new Response(JSON.stringify({ source: 'token_B' }), {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'X-RateLimit-Remaining': '4900',
              'X-RateLimit-Limit': '5000',
              'X-RateLimit-Reset': '1999999999',
            },
          })
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    setEphemeralToken('tok_alpha_stale');
    const reqA = githubFetch('/repos/org/shared-after-swap');

    setEphemeralToken('tok_beta_current');
    sessionRateLimit.remaining = 4995;
    sessionRateLimit.limit = 5000;

    // Token A resolves 200 late with low remaining quota and stale body
    tokenADeferred.resolve(
      new Response(JSON.stringify({ source: 'token_A_stale' }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'X-RateLimit-Remaining': '7',
          'X-RateLimit-Limit': '5000',
          'X-RateLimit-Reset': '1800000000',
        },
      })
    );
    const resA = await reqA;
    expect(resA.ok).toBe(false);
    expect(sessionRateLimit.remaining).toBe(4995);

    const resB = await githubFetch('/repos/org/shared-after-swap');
    expect(callCount).toBe(2);
    expect(resB.ok).toBe(true);
    expect(resB.data.source).toBe('token_B');
    expect(sessionRateLimit.remaining).toBe(4900);
  });

  it('cleans up inFlightRequests on AbortError so subsequent identical requests execute cleanly', async () => {
    let attempts = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).endsWith('/repos/org/abort-cleanup')) {
        attempts += 1;
        if (attempts === 1) {
          return Promise.reject(new DOMException('The user aborted a request.', 'AbortError'));
        }
        return Promise.resolve(
          new Response(JSON.stringify({ attempt: attempts }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const firstRes = await githubFetch('/repos/org/abort-cleanup');
    expect(firstRes.ok).toBe(false);
    expect(attempts).toBe(1);

    const retryRes = await githubFetch('/repos/org/abort-cleanup');
    expect(attempts).toBe(2);
    expect(retryRes.ok).toBe(true);
    expect(retryRes.data.attempt).toBe(2);
  });

  it('surfaces distinct storage error when sessionStorage.getItem() throws SecurityError', async () => {
    const origGetItem = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (key) {
      if (this === window.sessionStorage && key === 'repology_ephemeral_pat') {
        throw new DOMException('Blocked by browser policy', 'SecurityError');
      }
      return origGetItem.call(this, key);
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(makeRateLimitResponse(60, 60, 1999999999)));

    expect(getEphemeralToken()).toBeNull();
    const state = getAuthState();
    expect(state.storageError).toBe(true);
    expect(state.tokenError).toBe(false);

    await bootCoreApp();
    document.getElementById('header-rate-telemetry').click();

    expect(document.getElementById('token-dialog-status').textContent).toContain('Browser session storage is blocked or unavailable.');
  });

  it('surfaces [ERR_STORAGE] without fake success when sessionStorage.removeItem() throws SecurityError during Clear', async () => {
    sessionStorage.setItem('repology_ephemeral_pat', 'tok_remove_blocked_1');
    const origRemoveItem = Storage.prototype.removeItem;

    vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(makeRateLimitResponse(4990, 5000, 1999999999)));
    await bootCoreApp();

    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (key) {
      if (this === window.sessionStorage && key === 'repology_ephemeral_pat') {
        throw new DOMException('Blocked removeItem', 'SecurityError');
      }
      return origRemoveItem.call(this, key);
    });

    document.getElementById('header-rate-telemetry').click();
    const dialog = document.getElementById('token-dialog');
    expect(dialog.open || dialog.hasAttribute('open')).toBe(true);

    document.getElementById('btn-clear-token').click();

    await vi.waitFor(() => {
      expect(document.getElementById('token-dialog-error').textContent).toContain('[ERR_STORAGE]');
    });
    expect(dialog.open || dialog.hasAttribute('open')).toBe(true);
    expect(document.getElementById('btn-clear-token').disabled).toBe(false);
    expect(clearEphemeralToken().reason).toBe('storage-unavailable');
  });

  it('preserves previous valid PAT and [TOKEN_5K] in UI when replacement fails with HTTP 401', async () => {
    sessionStorage.setItem('repology_ephemeral_pat', 'tok_prev_valid_401_test');
    let bootDone = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const auth = init.headers?.get?.('Authorization');
      if (String(url).endsWith('/rate_limit')) {
        if (auth === 'Bearer tok_bad_replacement_401') {
          return Promise.resolve(new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 }));
        }
        bootDone = true;
        return Promise.resolve(makeRateLimitResponse(4980, 5000, 1999999999));
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const { apiMod } = await bootCoreApp();
    await vi.waitFor(() => {
      expect(bootDone).toBe(true);
    });

    document.getElementById('header-rate-telemetry').click();
    document.getElementById('input-pat-token').value = 'tok_bad_replacement_401';
    document.getElementById('btn-save-token').click();

    await vi.waitFor(() => {
      expect(document.getElementById('token-dialog-error').textContent).toContain('[ERR_401]');
      expect(document.getElementById('btn-save-token').disabled).toBe(false);
    });

    const dialog = document.getElementById('token-dialog');
    expect(dialog.open || dialog.hasAttribute('open')).toBe(true);
    expect(apiMod.getEphemeralToken()).toBe('tok_prev_valid_401_test');
    expect(document.getElementById('token-dialog-status').textContent).toContain('Token saved for this browser tab (hidden)');
    expect(document.getElementById('telemetry-token-status').textContent).toBe('Token 5k/hr');
  });

  it('preserves previous valid PAT and [TOKEN_5K] in UI when replacement fails with HTTP 500 or network error', async () => {
    sessionStorage.setItem('repology_ephemeral_pat', 'tok_prev_valid_500_test');
    let bootDone = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const auth = init.headers?.get?.('Authorization');
      if (String(url).endsWith('/rate_limit')) {
        if (auth === 'Bearer tok_bad_500') {
          return Promise.resolve(new Response('Server Error', { status: 500 }));
        }
        if (auth === 'Bearer tok_bad_network') {
          return Promise.reject(new TypeError('Failed to fetch'));
        }
        bootDone = true;
        return Promise.resolve(makeRateLimitResponse(4975, 5000, 1999999999));
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const { apiMod } = await bootCoreApp();
    await vi.waitFor(() => {
      expect(bootDone).toBe(true);
    });

    // HTTP 500 failure
    document.getElementById('header-rate-telemetry').click();
    document.getElementById('input-pat-token').value = 'tok_bad_500';
    document.getElementById('btn-save-token').click();

    await vi.waitFor(() => {
      expect(document.getElementById('token-dialog-error').textContent).toContain('HTTP 500');
      expect(document.getElementById('btn-save-token').disabled).toBe(false);
    });

    expect(apiMod.getEphemeralToken()).toBe('tok_prev_valid_500_test');
    expect(document.getElementById('token-dialog-status').textContent).toContain('Token saved for this browser tab (hidden)');
    expect(document.getElementById('telemetry-token-status').textContent).toBe('Token 5k/hr');

    // Network error failure
    document.getElementById('input-pat-token').value = 'tok_bad_network';
    document.getElementById('btn-save-token').click();

    await vi.waitFor(() => {
      expect(document.getElementById('token-dialog-error').textContent).toContain('network error');
      expect(document.getElementById('btn-save-token').disabled).toBe(false);
    });

    const dialog = document.getElementById('token-dialog');
    expect(dialog.open || dialog.hasAttribute('open')).toBe(true);
    expect(apiMod.getEphemeralToken()).toBe('tok_prev_valid_500_test');
    expect(document.getElementById('telemetry-token-status').textContent).toBe('Token 5k/hr');
  });

  it('cleans up pending validation and input on Escape and #header-btn-esc even when dialog.close() is unavailable', async () => {
    const abortedSignals = [];
    const deferredSaves = [];
    let bootDone = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const auth = init.headers?.get?.('Authorization');
      if (String(url).endsWith('/rate_limit')) {
        if (auth === 'Bearer tok_esc_fallback_1' || auth === 'Bearer tok_header_esc_fallback_2') {
          let isAborted = false;
          init.signal?.addEventListener('abort', () => {
            isAborted = true;
          });
          abortedSignals.push(() => isAborted);
          const d = createDeferred();
          deferredSaves.push(d);
          return d.promise;
        }
        bootDone = true;
        return Promise.resolve(makeRateLimitResponse(60, 60, 1999999999));
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const { apiMod } = await bootCoreApp();
    await vi.waitFor(() => {
      expect(bootDone).toBe(true);
    });

    const dialog = document.getElementById('token-dialog');
    const tokenInput = document.getElementById('input-pat-token');
    // Simulate environment without native HTMLDialogElement.prototype.close
    Object.defineProperty(dialog, 'showModal', { value: undefined, configurable: true });
    Object.defineProperty(dialog, 'close', { value: undefined, configurable: true });

    // 1. Escape key fallback path
    document.getElementById('header-rate-telemetry').click();
    expect(dialog.hasAttribute('open')).toBe(true);
    tokenInput.value = 'tok_esc_fallback_1';
    document.getElementById('btn-save-token').click();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(tokenInput.value).toBe('');
    expect(abortedSignals[0]()).toBe(true);

    // 2. #header-btn-esc fallback path
    document.getElementById('header-rate-telemetry').click();
    expect(dialog.hasAttribute('open')).toBe(true);
    tokenInput.value = 'tok_header_esc_fallback_2';
    document.getElementById('btn-save-token').click();

    document.getElementById('header-btn-esc').click();
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(tokenInput.value).toBe('');
    expect(abortedSignals[1]()).toBe(true);

    // Resolving both late promises must not activate either PAT
    for (const d of deferredSaves) {
      d.resolve(makeRateLimitResponse(4999, 5000, 1999999999));
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(apiMod.getEphemeralToken()).toBeNull();
  });

  it('prevents a cancelled Save finally block from unlocking controls or releasing the lock while a newer Save is pending', async () => {
    const save1Deferred = createDeferred();
    const save2Deferred = createDeferred();
    let bootDone = false;
    let save1FetchSettled = false;
    let probeCallCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const auth = init.headers?.get?.('Authorization');
      if (String(url).endsWith('/rate_limit')) {
        if (auth === 'Bearer tok_cross_save_1') {
          probeCallCount += 1;
          // Deliberately stalled, non-aborting fetch
          return save1Deferred.promise.then((res) => {
            save1FetchSettled = true;
            return res;
          });
        }
        if (auth === 'Bearer tok_cross_save_2' || auth === 'Bearer tok_cross_save_3') {
          probeCallCount += 1;
          return save2Deferred.promise;
        }
        bootDone = true;
        return Promise.resolve(makeRateLimitResponse(60, 60, 1999999999));
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const { apiMod } = await bootCoreApp();
    await vi.waitFor(() => {
      expect(bootDone).toBe(true);
    });

    const triggerBtn = document.getElementById('header-rate-telemetry');
    const dialog = document.getElementById('token-dialog');
    const tokenInput = document.getElementById('input-pat-token');
    const saveBtn = document.getElementById('btn-save-token');
    const clearBtn = document.getElementById('btn-clear-token');
    const closeBtn = document.getElementById('btn-close-dialog');

    // 1. Start Save 1 with non-aborting stalled fetch
    triggerBtn.click();
    tokenInput.value = 'tok_cross_save_1';
    saveBtn.click();
    expect(probeCallCount).toBe(1);
    expect(saveBtn.disabled).toBe(true);
    expect(clearBtn.disabled).toBe(true);
    expect(tokenInput.readOnly).toBe(true);

    // 2. Close dialog, reopen dialog, and start Save 2 while Save 1 is still unsettled
    closeBtn.click();
    expect(dialog.open).toBe(false);

    triggerBtn.click();
    expect(dialog.open).toBe(true);
    tokenInput.value = 'tok_cross_save_2';
    saveBtn.click();
    expect(probeCallCount).toBe(2);
    expect(saveBtn.disabled).toBe(true);
    expect(clearBtn.disabled).toBe(true);
    expect(tokenInput.readOnly).toBe(true);

    // 3. Settle Save 1 and flush microtasks so Save 1's finally runs while Save 2 is still pending
    save1Deferred.resolve(makeRateLimitResponse(4111, 5000, 1999991111));
    await vi.waitFor(() => {
      expect(save1FetchSettled).toBe(true);
    });
    for (let i = 0; i < 8; i += 1) {
      await Promise.resolve();
    }

    // Save 2 must still own the lock and keep all controls disabled
    expect(apiMod.getEphemeralToken()).toBeNull();
    expect(dialog.open).toBe(true);
    expect(saveBtn.disabled).toBe(true);
    expect(clearBtn.disabled).toBe(true);
    expect(tokenInput.readOnly).toBe(true);

    // Pressing Enter invokes saveToken() directly without button state; isValidating lock must block a 3rd save
    tokenInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(probeCallCount).toBe(2);

    // 4. Complete Save 2 and verify normal activation & cleanup
    save2Deferred.resolve(makeRateLimitResponse(4991, 5000, 1999992222));
    await vi.waitFor(() => {
      expect(dialog.open).toBe(false);
    });

    expect(apiMod.getEphemeralToken()).toBe('tok_cross_save_2');
    expect(sessionStorage.getItem('repology_ephemeral_pat')).toBe('tok_cross_save_2');
    expect(document.getElementById('telemetry-token-status').textContent).toBe('Token 5k/hr');
    expect(saveBtn.disabled).toBe(false);
    expect(clearBtn.disabled).toBe(false);
    expect(tokenInput.readOnly).toBe(false);
    expect(tokenInput.value).toBe('');
  });
});
