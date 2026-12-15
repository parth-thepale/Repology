import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  githubFetch,
  recordRateLimitHeaders,
  runRateLimitRecoveryProbe,
  recheckRateLimitRecovery,
  cancelScheduledRateLimitRecovery,
  setEphemeralToken,
  clearEphemeralToken,
  clearApiCache,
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

describe('Batch 4: Automatic Rate-Limit Recovery & Visibility Resume', () => {
  const BASE_NOW_MS = Date.UTC(2026, 6, 1, 10, 0, 0);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BASE_NOW_MS);
    localStorage.clear();
    sessionStorage.clear();
    clearApiCache();
    clearEphemeralToken();
    cancelScheduledRateLimitRecovery({ invalidateInFlight: true });
    vi.restoreAllMocks();
  });

  afterEach(() => {
    if (typeof globalThis.__repologyMainCleanup === 'function') {
      globalThis.__repologyMainCleanup();
    }
    cancelScheduledRateLimitRecovery({ invalidateInFlight: true });
    vi.useRealTimers();
    document.body.innerHTML = '';
    localStorage.clear();
    sessionStorage.clear();
    clearApiCache();
    clearEphemeralToken();
    vi.restoreAllMocks();
  });

  it('automatically probes and restores UI telemetry and retry controls when primary cooldown expires', async () => {
    const nowSec = Math.floor(BASE_NOW_MS / 1000);
    const resetAt = nowSec + 90;
    let probeCount = 0;
    let exploreCount = 0;

    vi.resetModules();
    document.body.innerHTML = buildCoreShellMarkup();
    window.history.replaceState({}, '', '/');

    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const u = String(url);
      if (u.endsWith('/rate_limit')) {
        probeCount += 1;
        if (probeCount === 1) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ resources: { core: { remaining: 60, limit: 60, reset: resetAt } } }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            )
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({ resources: { core: { remaining: 60, limit: 60, reset: resetAt + 3600 } } }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        );
      }
      if (u.endsWith('/repos/acme/recover-primary')) {
        exploreCount += 1;
        if (exploreCount === 1) {
          return Promise.resolve(
            new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
              status: 403,
              headers: {
                'content-type': 'application/json',
                'x-ratelimit-remaining': '0',
                'x-ratelimit-limit': '60',
                'x-ratelimit-reset': String(resetAt),
              },
            })
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              name: 'recover-primary',
              full_name: 'acme/recover-primary',
              owner: { login: 'acme' },
              private: false,
              default_branch: 'main',
              pushed_at: new Date().toISOString(),
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const mainMod = await import('../src/main.js');
    const apiMod = await import('../src/services/github-api.js');
    apiMod.setEphemeralToken('ghp_recovery_pat_test_1');

    await vi.waitFor(() => {
      expect(probeCount).toBe(1);
    });

    await mainMod.handleExplore('acme/recover-primary');
    expect(apiMod.sessionRateLimit.isLimited).toBe(true);
    expect(document.getElementById('telemetry-rate-remaining').textContent).toBe('0/60');
    expect(document.getElementById('btn-error-retry-stream')).toBeNull();

    // Advance clock to cooldown expiry: automatic recovery probe fires once and restores UI
    await vi.advanceTimersByTimeAsync(90 * 1000);
    await vi.waitFor(() => {
      expect(probeCount).toBe(2);
      expect(apiMod.sessionRateLimit.isLimited).toBe(false);
    });

    expect(document.getElementById('telemetry-rate-remaining').textContent).toBe('60/60');
    expect(document.getElementById('app').textContent).toContain('[QUOTA_RECOVERED // READY]');
    expect(document.getElementById('btn-error-retry-stream')).not.toBeNull();

    // Clicking restored retry button succeeds without manual token dialog toggle
    document.getElementById('btn-error-retry-stream').click();
    await vi.waitFor(() => {
      expect(exploreCount).toBe(2);
      expect(document.getElementById('tab-overview')).not.toBeNull();
    });
  });

  it('recovers secondary rate limit at secondaryResetEpoch rather than waiting for primary hourly reset', async () => {
    const nowSec = Math.floor(BASE_NOW_MS / 1000);
    let probeCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const u = String(url);
      if (u.endsWith('/rate_limit')) {
        probeCalls += 1;
        return Promise.resolve(
          new Response(
            JSON.stringify({ resources: { core: { remaining: 4990, limit: 5000, reset: nowSec + 3500 } } }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    setEphemeralToken('tok_sec_recover_1');
    recordRateLimitHeaders(
      new Headers({
        'x-ratelimit-remaining': '4990',
        'x-ratelimit-limit': '5000',
        'x-ratelimit-reset': String(nowSec + 3500),
        'retry-after': '25',
      }),
      { status: 429, nowMs: BASE_NOW_MS }
    );

    expect(sessionRateLimit.limitType).toBe('secondary');
    expect(sessionRateLimit.secondaryResetEpoch).toBe(nowSec + 25);
    expect(sessionRateLimit.isLimited).toBe(true);

    // Before 25s: no premature probe
    await vi.advanceTimersByTimeAsync(20 * 1000);
    expect(probeCalls).toBe(0);
    expect(sessionRateLimit.isLimited).toBe(true);

    // At 25s: single recovery probe clears secondary limit cleanly despite hourly reset still 58m away
    await vi.advanceTimersByTimeAsync(5 * 1000);
    expect(probeCalls).toBe(1);
    expect(sessionRateLimit.isLimited).toBe(false);
    expect(sessionRateLimit.limitType).toBeNull();
    expect(sessionRateLimit.secondaryResetEpoch).toBeNull();
  });

  it('keeps unknown secondary cooldown safely limited until a valid recovery probe confirms availability', async () => {
    const nowSec = Math.floor(BASE_NOW_MS / 1000);
    let probePhase = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).endsWith('/rate_limit')) {
        probePhase += 1;
        if (probePhase === 1) {
          return Promise.resolve(
            new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit' }), {
              status: 429,
              headers: { 'content-type': 'application/json' },
            })
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({ resources: { core: { remaining: 58, limit: 60, reset: nowSec + 3400 } } }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    recordRateLimitHeaders(
      new Headers({
        'x-ratelimit-remaining': '58',
        'x-ratelimit-limit': '60',
        'x-ratelimit-reset': String(nowSec + 3400),
      }),
      { status: 403, apiMessage: 'You have exceeded a secondary rate limit', nowMs: BASE_NOW_MS }
    );

    expect(sessionRateLimit.limitType).toBe('secondary');
    expect(sessionRateLimit.secondaryResetEpoch).toBeNull();
    expect(sessionRateLimit.isLimited).toBe(true);

    // Even if time jumps forward 30s without probe confirmation, cooldown remains active
    await vi.advanceTimersByTimeAsync(30 * 1000);
    expect(sessionRateLimit.isLimited).toBe(true);
    expect(probePhase).toBe(0);

    // First scheduled probe at 60s still returns 429 -> stays safely limited and backs off (30s)
    await vi.advanceTimersByTimeAsync(30 * 1000);
    expect(probePhase).toBe(1);
    expect(sessionRateLimit.isLimited).toBe(true);

    // Backoff timer (30s) succeeds with 200 OK -> confirmed available and unlocks
    await vi.advanceTimersByTimeAsync(30 * 1000);
    expect(probePhase).toBe(2);
    expect(sessionRateLimit.isLimited).toBe(false);
    expect(sessionRateLimit.limitType).toBeNull();
  });

  it('recovers primary and secondary cooldowns independently when both are active without hammering', async () => {
    const nowSec = Math.floor(BASE_NOW_MS / 1000);
    let probeStep = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).endsWith('/rate_limit')) {
        probeStep += 1;
        if (probeStep === 1) {
          // At +20s secondary expires, but primary is still remaining: 0
          return Promise.resolve(
            new Response(
              JSON.stringify({ resources: { core: { remaining: 0, limit: 60, reset: nowSec + 1800 } } }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            )
          );
        }
        // At +1800s primary resets to 60
        return Promise.resolve(
          new Response(
            JSON.stringify({ resources: { core: { remaining: 60, limit: 60, reset: nowSec + 5400 } } }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    recordRateLimitHeaders(
      new Headers({
        'x-ratelimit-remaining': '0',
        'x-ratelimit-limit': '60',
        'x-ratelimit-reset': String(nowSec + 1800),
      }),
      { status: 403, nowMs: BASE_NOW_MS }
    );
    recordRateLimitHeaders(
      new Headers({
        'x-ratelimit-remaining': '0',
        'x-ratelimit-limit': '60',
        'x-ratelimit-reset': String(nowSec + 1800),
        'retry-after': '20',
      }),
      { status: 429, apiMessage: 'You have exceeded a secondary rate limit', nowMs: BASE_NOW_MS }
    );

    expect(sessionRateLimit.limitType).toBe('secondary');
    expect(sessionRateLimit.isLimited).toBe(true);

    // Advance 20s: secondary clears independently, primary remains limited
    await vi.advanceTimersByTimeAsync(20 * 1000);
    expect(probeStep).toBe(1);
    expect(sessionRateLimit.limitType).toBe('primary');
    expect(sessionRateLimit.isLimited).toBe(true);

    // Advance remaining 1780s: primary recovers at resetEpoch
    await vi.advanceTimersByTimeAsync(1780 * 1000);
    expect(probeStep).toBe(2);
    expect(sessionRateLimit.isLimited).toBe(false);
    expect(sessionRateLimit.remaining).toBe(60);
  });

  it('recovers promptly when suspended tab resumes visibility/focus without adding polling intervals or probing on Hub', async () => {
    const nowSec = Math.floor(BASE_NOW_MS / 1000);
    let rateLimitCalls = 0;

    vi.resetModules();
    document.body.innerHTML = buildCoreShellMarkup();
    window.history.replaceState({}, '', '/');

    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).endsWith('/rate_limit')) {
        rateLimitCalls += 1;
        return Promise.resolve(
          new Response(
            JSON.stringify({ resources: { core: { remaining: rateLimitCalls === 1 ? 0 : 60, limit: 60, reset: nowSec + 30 } } }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const mainMod = await import('../src/main.js');
    const apiMod = await import('../src/services/github-api.js');

    // Existing telemetry ticker only — no new polling intervals created
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);

    await vi.waitFor(() => {
      expect(rateLimitCalls).toBe(1);
    });
    expect(apiMod.sessionRateLimit.isLimited).toBe(true);

    // Simulate OS/tab sleep: system time jumps past cooldown WITHOUT firing timeout yet, then tab resumes
    vi.setSystemTime(BASE_NOW_MS + 35 * 1000);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));

    await vi.waitFor(() => {
      expect(rateLimitCalls).toBe(2);
      expect(apiMod.sessionRateLimit.isLimited).toBe(false);
    });
    expect(document.getElementById('telemetry-rate-remaining').textContent).toBe('60/60');

    // On Hub route, visibility/focus resume triggers zero Core /rate_limit calls even if rechecked
    apiMod.recordRateLimitHeaders(
      new Headers({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(nowSec + 60) }),
      { status: 403, nowMs: Date.now() }
    );
    mainMod.navigateToHub('/hub');
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
    expect(rateLimitCalls).toBe(2);
  });

  it('prevents duplicate concurrent recovery probes and discards stale recovery responses across token changes', async () => {
    const nowSec = Math.floor(BASE_NOW_MS / 1000);
    setEphemeralToken('tok_recovery_old_1');
    const oldGen = getAuthState().generation;

    recordRateLimitHeaders(
      new Headers({
        'x-ratelimit-remaining': '0',
        'x-ratelimit-limit': '5000',
        'x-ratelimit-reset': String(nowSec + 10),
      }),
      { status: 403, authGeneration: oldGen, nowMs: BASE_NOW_MS }
    );

    vi.setSystemTime(BASE_NOW_MS + 15 * 1000);

    // Two concurrent resume/probe calls coalesce into ONE single fetch
    let fetchResolve;
    vi.restoreAllMocks();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init = {}) =>
        new Promise((res) => {
          expect(init.headers?.get?.('Authorization')).toBe('Bearer tok_recovery_old_1');
          fetchResolve = res;
        })
    );

    const r1 = runRateLimitRecoveryProbe({ nowMs: BASE_NOW_MS + 15 * 1000 });
    const r2 = recheckRateLimitRecovery({ nowMs: BASE_NOW_MS + 15 * 1000 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Token replaced while recovery probe was in flight
    setEphemeralToken('tok_recovery_new_2');
    expect(getAuthState().generation).toBeGreaterThan(oldGen);

    // Old probe settles with 200 / remaining=0; must be aborted and ignored without poisoning new token
    fetchResolve(
      new Response(JSON.stringify({ resources: { core: { remaining: 0, limit: 60, reset: nowSec + 3000 } } }), {
        status: 200,
      })
    );
    const [out1, out2] = await Promise.all([r1, r2]);
    expect(out1.aborted).toBe(true);
    expect(out2.aborted).toBe(true);
    expect(sessionRateLimit.isLimited).toBe(false);
    expect(sessionRateLimit.remaining).toBeNull();
  });
});
