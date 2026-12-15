import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  githubFetch,
  recordRateLimitHeaders,
  normalizeApiError,
  parseRetryAfterHeader,
  formatResetCountdown,
  probeInitialRateLimit,
  activateValidatedToken,
  setEphemeralToken,
  clearEphemeralToken,
  clearApiCache,
  getAuthState,
  sessionRateLimit,
} from '../src/services/github-api.js';
import { renderErrorState } from '../src/ui/render-states.js';

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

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

describe('Batch 2: Accurate GitHub Rate-Limit Tracking', () => {
  const BASE_NOW_MS = Date.UTC(2026, 5, 1, 12, 0, 0);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BASE_NOW_MS);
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
    vi.useRealTimers();
    document.body.innerHTML = '';
    localStorage.clear();
    sessionStorage.clear();
    clearApiCache();
    clearEphemeralToken();
    vi.restoreAllMocks();
  });

  it('parses Retry-After seconds and gives it precedence over hourly X-RateLimit-Reset on secondary limits', async () => {
    const nowSec = Math.floor(BASE_NOW_MS / 1000);
    const hourlyReset = nowSec + 3300; // 55 minutes away

    expect(parseRetryAfterHeader('60', null, BASE_NOW_MS)).toEqual({
      seconds: 60,
      resetEpoch: nowSec + 60,
    });
    expect(parseRetryAfterHeader('  12.4 ', null, BASE_NOW_MS)).toEqual({
      seconds: 13,
      resetEpoch: nowSec + 13,
    });
    expect(parseRetryAfterHeader('0', null, BASE_NOW_MS)).toEqual({
      seconds: 0,
      resetEpoch: nowSec,
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          message: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.',
        }),
        {
          status: 403,
          headers: {
            'content-type': 'application/json',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '4992',
            'x-ratelimit-reset': String(hourlyReset),
            'retry-after': '45',
          },
        }
      )
    );

    const res = await githubFetch('/repos/acme/burst-seconds');
    expect(res.ok).toBe(false);
    expect(res.error.kind).toBe('rate-limit');
    expect(res.error.limitType).toBe('secondary');
    expect(res.error.retryAfterSeconds).toBe(45);
    expect(res.error.rateLimitRemaining).toBe(4992);
    expect(res.error.rateLimitReset).toBe(nowSec + 45);
    expect(res.error.message).toContain('secondary rate limit');
    expect(res.error.message).toContain('45s');

    // sessionRateLimit keeps accurate primary headroom while recording short secondary cooldown
    expect(sessionRateLimit.remaining).toBe(4992);
    expect(sessionRateLimit.limit).toBe(5000);
    expect(sessionRateLimit.resetEpoch).toBe(hourlyReset);
    expect(sessionRateLimit.limitType).toBe('secondary');
    expect(sessionRateLimit.retryAfterSeconds).toBe(45);
    expect(sessionRateLimit.secondaryResetEpoch).toBe(nowSec + 45);
    expect(sessionRateLimit.isLimited).toBe(true);
  });

  it('parses Retry-After HTTP-date headers accurately and clamps past dates to 0s', async () => {
    const nowSec = Math.floor(BASE_NOW_MS / 1000);
    const retryHttpDate = new Date(BASE_NOW_MS + 90 * 1000).toUTCString();
    const pastHttpDate = new Date(BASE_NOW_MS - 30 * 1000).toUTCString();

    expect(parseRetryAfterHeader(retryHttpDate, null, BASE_NOW_MS)).toEqual({
      seconds: 90,
      resetEpoch: nowSec + 90,
    });
    expect(parseRetryAfterHeader(pastHttpDate, null, BASE_NOW_MS)).toEqual({
      seconds: 0,
      resetEpoch: nowSec,
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Too Many Requests' }), {
        status: 429,
        headers: {
          'content-type': 'application/json',
          'retry-after': retryHttpDate,
          'x-ratelimit-remaining': '58',
          'x-ratelimit-limit': '60',
          'x-ratelimit-reset': String(nowSec + 3400),
        },
      })
    );

    const res = await githubFetch('/repos/acme/burst-http-date');
    expect(res.ok).toBe(false);
    expect(res.error.kind).toBe('rate-limit');
    expect(res.error.status).toBe(429);
    expect(res.error.limitType).toBe('secondary');
    expect(res.error.retryAfterSeconds).toBe(90);
    expect(res.error.rateLimitReset).toBe(nowSec + 90);
    expect(sessionRateLimit.secondaryResetEpoch).toBe(nowSec + 90);
    expect(sessionRateLimit.isLimited).toBe(true);
  });

  it('distinguishes primary quota exhaustion, secondary rate limit (with/without Retry-After), and non-limit 403 forbidden', async () => {
    const nowSec = Math.floor(BASE_NOW_MS / 1000);
    const primaryReset = nowSec + 2400; // 40m

    // 1. Primary rate limit exhaustion
    const primaryResp = new Response(JSON.stringify({ message: 'API rate limit exceeded for 1.2.3.4' }), {
      status: 403,
      headers: {
        'x-ratelimit-remaining': '0',
        'x-ratelimit-limit': '60',
        'x-ratelimit-reset': String(primaryReset),
      },
    });
    const primaryErr = normalizeApiError(primaryResp, '', { nowMs: BASE_NOW_MS });
    expect(primaryErr.kind).toBe('rate-limit');
    expect(primaryErr.limitType).toBe('primary');
    expect(primaryErr.retryAfterSeconds).toBeNull();
    expect(primaryErr.rateLimitRemaining).toBe(0);
    expect(primaryErr.rateLimitReset).toBe(primaryReset);
    expect(primaryErr.message).toContain('GitHub is limiting requests from this network');

    const primaryContainer = document.createElement('div');
    renderErrorState(primaryContainer, { error: primaryErr, onRetry: () => {} });
    expect(primaryContainer.textContent).toContain('[403_IP_RATE_LIMIT_EXCEEDED]');
    expect(primaryContainer.querySelector('#btn-error-configure-pat')).not.toBeNull();
    expect(primaryContainer.textContent).not.toContain('RETRY_STREAM');

    // 2. Secondary rate limit without Retry-After header must NOT display hourly X-RateLimit-Reset
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          message: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.',
        }),
        {
          status: 403,
          headers: {
            'content-type': 'application/json',
            'x-ratelimit-remaining': '4995',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-reset': String(nowSec + 3500),
          },
        }
      )
    );
    const secNoRetry = await githubFetch('/repos/acme/secondary-body-only');
    expect(secNoRetry.ok).toBe(false);
    expect(secNoRetry.error.kind).toBe('rate-limit');
    expect(secNoRetry.error.limitType).toBe('secondary');
    expect(secNoRetry.error.rateLimitRemaining).toBe(4995);
    expect(secNoRetry.error.rateLimitReset).toBeNull();
    expect(secNoRetry.error.resetTimeFormatted).toBeNull();
    expect(sessionRateLimit.limitType).toBe('secondary');
    expect(sessionRateLimit.isLimited).toBe(true);

    const secContainer = document.createElement('div');
    renderErrorState(secContainer, { error: secNoRetry.error, onRetry: () => {} });
    expect(secContainer.textContent).toContain('[403_SECONDARY_RATE_LIMIT]');
    expect(secContainer.textContent).toContain('RETRY_STREAM');
    expect(secContainer.querySelector('#btn-error-configure-pat')).toBeNull();

    // 3. 403 permission error with positive remaining and no rate-limit wording stays forbidden
    clearEphemeralToken();
    const forbiddenErr = normalizeApiError(
      new Response(JSON.stringify({ message: 'Resource not accessible by integration' }), {
        status: 403,
        headers: { 'x-ratelimit-remaining': '4990', 'x-ratelimit-limit': '5000' },
      }),
      '',
      { apiMessage: 'Resource not accessible by integration', nowMs: BASE_NOW_MS }
    );
    expect(forbiddenErr.kind).toBe('forbidden');
  });

  it('displays secondary Retry-After cooldown distinctly in header telemetry without claiming primary exhaustion', async () => {
    const nowSec = Math.floor(BASE_NOW_MS / 1000);
    vi.resetModules();
    document.body.innerHTML = buildCoreShellMarkup();
    window.history.replaceState({}, '', '/');

    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).endsWith('/rate_limit')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ resources: { core: { remaining: 59, limit: 60, reset: nowSec + 3500 } } }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        );
      }
      if (String(url).endsWith('/repos/acme/burst-ui')) {
        return Promise.resolve(
          new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit' }), {
            status: 429,
            headers: {
              'content-type': 'application/json',
              'x-ratelimit-remaining': '58',
              'x-ratelimit-limit': '60',
              'x-ratelimit-reset': String(nowSec + 3500),
              'retry-after': '45',
            },
          })
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const mainMod = await import('../src/main.js');
    const apiMod = await import('../src/services/github-api.js');
    apiMod.setEphemeralToken('ghp_secondary_pat_test_1');
    await mainMod.handleExplore('acme/burst-ui');

    expect(document.getElementById('telemetry-rate-remaining').textContent).toBe('58/60');
    expect(document.getElementById('telemetry-rate-reset').textContent).toBe('RETRY 45s');
    expect(document.getElementById('app').textContent).toContain('[429_SECONDARY_RATE_LIMIT]');

    // Verify manual request succeeding after cooldown clears secondary limit cleanly (no auto-recovery timer needed)
    vi.setSystemTime(BASE_NOW_MS + 46 * 1000);
    recordRateLimitHeaders(
      new Headers({
        'x-ratelimit-remaining': '57',
        'x-ratelimit-limit': '60',
        'x-ratelimit-reset': String(nowSec + 3500),
      }),
      { status: 200, nowMs: BASE_NOW_MS + 46 * 1000 }
    );
    expect(sessionRateLimit.limitType).toBeNull();
    expect(sessionRateLimit.isLimited).toBe(false);
    expect(sessionRateLimit.secondaryResetEpoch).toBeNull();
  });

  it('prevents stale or out-of-order responses from overwriting newer quota or secondary cooldown state', async () => {
    const nowSec = Math.floor(BASE_NOW_MS / 1000);
    const window1Reset = nowSec + 3600;
    const window2Reset = nowSec + 7200;

    // 1. Out-of-order responses in the same window without Date: lower remaining (48) arrives before higher (55)
    const slowDeferred = createDeferred();
    const fastDeferred = createDeferred();
    let reqCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      reqCount += 1;
      if (reqCount === 1) return slowDeferred.promise;
      return fastDeferred.promise;
    });

    const reqSlow = githubFetch('/repos/org/ooo-1', { bypassCache: true });
    const reqFast = githubFetch('/repos/org/ooo-2', { bypassCache: true });

    fastDeferred.resolve(
      new Response(JSON.stringify({ ok: 2 }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-ratelimit-remaining': '48',
          'x-ratelimit-limit': '60',
          'x-ratelimit-reset': String(window1Reset),
        },
      })
    );
    await reqFast;
    expect(sessionRateLimit.remaining).toBe(48);

    slowDeferred.resolve(
      new Response(JSON.stringify({ ok: 1 }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-ratelimit-remaining': '55',
          'x-ratelimit-limit': '60',
          'x-ratelimit-reset': String(window1Reset),
        },
      })
    );
    await reqSlow;
    expect(sessionRateLimit.remaining).toBe(48);

    // 2. Older server Date header arriving after a newer server Date + 429 secondary rate limit is rejected
    const tNewer = new Date(BASE_NOW_MS + 10_000).toUTCString();
    const tOlder = new Date(BASE_NOW_MS + 2_000).toUTCString();

    recordRateLimitHeaders(
      new Headers({
        date: tNewer,
        'x-ratelimit-remaining': '46',
        'x-ratelimit-limit': '60',
        'x-ratelimit-reset': String(window1Reset),
        'retry-after': '30',
      }),
      { status: 429, nowMs: BASE_NOW_MS + 10_000 }
    );
    expect(sessionRateLimit.remaining).toBe(46);
    expect(sessionRateLimit.limitType).toBe('secondary');
    expect(sessionRateLimit.isLimited).toBe(true);

    const staleDateRes = recordRateLimitHeaders(
      new Headers({
        date: tOlder,
        'x-ratelimit-remaining': '59',
        'x-ratelimit-limit': '60',
        'x-ratelimit-reset': String(window1Reset),
      }),
      { status: 200, nowMs: BASE_NOW_MS + 11_000 }
    );
    expect(staleDateRes.updated).toBe(false);
    expect(staleDateRes.reason).toBe('stale-server-date');
    expect(sessionRateLimit.remaining).toBe(46);
    expect(sessionRateLimit.limitType).toBe('secondary');
    expect(sessionRateLimit.isLimited).toBe(true);

    // 3. Quota window rollover (reset increases from window1Reset -> window2Reset) accepts higher remaining (60),
    //    and non-core resource bucket ('search') cannot overwrite core counters
    recordRateLimitHeaders(
      new Headers({
        date: new Date(BASE_NOW_MS + 3605_000).toUTCString(),
        'x-ratelimit-remaining': '60',
        'x-ratelimit-limit': '60',
        'x-ratelimit-reset': String(window2Reset),
      }),
      { status: 200, nowMs: BASE_NOW_MS + 3605_000 }
    );
    expect(sessionRateLimit.remaining).toBe(60);
    expect(sessionRateLimit.resetEpoch).toBe(window2Reset);
    expect(sessionRateLimit.limitType).toBeNull();
    expect(sessionRateLimit.isLimited).toBe(false);

    const searchBucketRes = recordRateLimitHeaders(
      new Headers({
        'x-ratelimit-resource': 'search',
        'x-ratelimit-remaining': '3',
        'x-ratelimit-limit': '10',
        'x-ratelimit-reset': String(window2Reset),
      }),
      { status: 200, nowMs: BASE_NOW_MS + 3606_000 }
    );
    expect(searchBucketRes.updated).toBe(false);
    expect(sessionRateLimit.remaining).toBe(60);
    expect(sessionRateLimit.limit).toBe(60);

    // Older window1 response arriving late after window2 rollover cannot roll quota backwards
    recordRateLimitHeaders(
      new Headers({
        'x-ratelimit-remaining': '1',
        'x-ratelimit-limit': '60',
        'x-ratelimit-reset': String(window1Reset),
      }),
      { status: 200, nowMs: BASE_NOW_MS + 3607_000 }
    );
    expect(sessionRateLimit.remaining).toBe(60);
    expect(sessionRateLimit.resetEpoch).toBe(window2Reset);
  });

  it('compensates for both forward and backward local clock skew using server Date header', async () => {
    // Case A: Local clock is 1 hour FAST relative to GitHub server clock
    const localFastMs = BASE_NOW_MS;
    const localFastSec = Math.floor(localFastMs / 1000);
    const serverFastClockBaseSec = localFastSec - 3600; // server thinks it's 1 hour earlier
    const serverResetIn30Min = serverFastClockBaseSec + 1800; // actually 30m from true server time!

    recordRateLimitHeaders(
      new Headers({
        date: new Date(serverFastClockBaseSec * 1000).toUTCString(),
        'x-ratelimit-remaining': '0',
        'x-ratelimit-limit': '60',
        'x-ratelimit-reset': String(serverResetIn30Min),
      }),
      { status: 403, nowMs: localFastMs }
    );

    expect(sessionRateLimit.clockOffsetSeconds).toBe(-3600);
    expect(sessionRateLimit.resetEpoch).toBe(localFastSec + 1800);
    expect(formatResetCountdown(sessionRateLimit.resetEpoch, localFastMs)).toBe('30m 00s');

    // Case B: Local clock is 1 hour SLOW relative to GitHub server clock, with Retry-After HTTP-date
    clearEphemeralToken();
    const localSlowMs = BASE_NOW_MS;
    const localSlowSec = Math.floor(localSlowMs / 1000);
    const serverAheadSec = localSlowSec + 3600; // server is 1h ahead of client clock
    const retryAfterServerDate = new Date((serverAheadSec + 60) * 1000).toUTCString(); // 60s from server now!
    const primaryResetServerSec = serverAheadSec + 3000; // 50m from server now!

    const skewedResp = new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit' }), {
      status: 429,
      headers: {
        date: new Date(serverAheadSec * 1000).toUTCString(),
        'retry-after': retryAfterServerDate,
        'x-ratelimit-remaining': '42',
        'x-ratelimit-limit': '60',
        'x-ratelimit-reset': String(primaryResetServerSec),
      },
    });
    const skewedErr = normalizeApiError(skewedResp, '', { nowMs: localSlowMs });
    expect(skewedErr.retryAfterSeconds).toBe(60);
    expect(skewedErr.rateLimitReset).toBe(localSlowSec + 60);
    expect(formatResetCountdown(skewedErr.rateLimitReset, localSlowMs)).toBe('1m 00s');

    // Also verify probeInitialRateLimit and activateValidatedToken compensate /rate_limit JSON core.reset via Date header
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ resources: { core: { remaining: 5000, limit: 5000, reset: primaryResetServerSec } } }),
          {
            status: 200,
            headers: {
              'content-type': 'application/json',
              date: new Date(serverAheadSec * 1000).toUTCString(),
            },
          }
        )
      )
    );

    const activated = await activateValidatedToken('tok_clock_skew_pat_1');
    expect(activated.ok).toBe(true);
    expect(sessionRateLimit.resetEpoch).toBe(localSlowSec + 3000);
    expect(formatResetCountdown(sessionRateLimit.resetEpoch, localSlowSec * 1000)).toBe('50m 00s');

    const probed = await probeInitialRateLimit();
    expect(probed.ok).toBe(true);
    expect(probed.resetEpoch).toBe(localSlowSec + 3000);
  });

  it('safely ignores missing or malformed rate-limit, Retry-After, and Date headers without producing NaN', () => {
    const nowSec = Math.floor(BASE_NOW_MS / 1000);

    recordRateLimitHeaders(
      new Headers({
        'x-ratelimit-remaining': '44',
        'x-ratelimit-limit': '60',
        'x-ratelimit-reset': String(nowSec + 900),
      }),
      { status: 200, nowMs: BASE_NOW_MS }
    );

    // Malformed headers must not corrupt existing valid numbers or produce NaN
    recordRateLimitHeaders(
      new Headers({
        date: 'not-a-valid-date',
        'x-ratelimit-remaining': '-5',
        'x-ratelimit-limit': '0',
        'x-ratelimit-reset': '123abc',
        'retry-after': '   ',
      }),
      { status: 200, nowMs: BASE_NOW_MS }
    );
    expect(sessionRateLimit.remaining).toBe(44);
    expect(sessionRateLimit.limit).toBe(60);
    expect(sessionRateLimit.resetEpoch).toBe(nowSec + 900);
    expect(sessionRateLimit.clockOffsetSeconds).toBe(0);

    expect(parseRetryAfterHeader('', null, BASE_NOW_MS)).toBeNull();
    expect(parseRetryAfterHeader('   ', null, BASE_NOW_MS)).toBeNull();
    expect(parseRetryAfterHeader('-10', null, BASE_NOW_MS)).toBeNull();
    expect(parseRetryAfterHeader('60s', null, BASE_NOW_MS)).toBeNull();
    expect(parseRetryAfterHeader('invalid-http-date', null, BASE_NOW_MS)).toBeNull();

    expect(formatResetCountdown('bad', BASE_NOW_MS)).toBe('60/HR');
    expect(formatResetCountdown(Number.NaN, BASE_NOW_MS)).toBe('60/HR');
    expect(formatResetCountdown(-100, BASE_NOW_MS)).toBe('60/HR');

    // Missing headers on 429 still classify cleanly as secondary rate-limit without NaN
    const bare429 = normalizeApiError(new Response('Too Many Requests', { status: 429 }), '', {
      nowMs: BASE_NOW_MS,
    });
    expect(bare429.kind).toBe('rate-limit');
    expect(bare429.limitType).toBe('secondary');
    expect(bare429.retryAfterSeconds).toBeNull();
    expect(bare429.rateLimitReset).toBeNull();
    expect(bare429.rateLimitRemaining).toBeNull();
  });

  it('prevents stale 429/Retry-After responses from older auth generations from mutating active token quota', async () => {
    setEphemeralToken('tok_old_gen_rl_1');
    const oldGen = getAuthState().generation;

    const slow429Deferred = createDeferred();
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => slow429Deferred.promise);

    const pendingOld = githubFetch('/repos/org/old-gen-429', { bypassCache: true });

    // Switch to a new token before old 429 settles
    setEphemeralToken('tok_new_gen_rl_2');
    const newGen = getAuthState().generation;
    expect(newGen).toBeGreaterThan(oldGen);

    // Establish clean quota in new generation
    recordRateLimitHeaders(
      new Headers({
        'x-ratelimit-remaining': '4990',
        'x-ratelimit-limit': '5000',
        'x-ratelimit-reset': String(Math.floor(BASE_NOW_MS / 1000) + 3500),
      }),
      { status: 200, authGeneration: newGen, nowMs: BASE_NOW_MS }
    );

    // Late 429 settles for old generation (and direct stale recordRateLimitHeaders call too)
    slow429Deferred.resolve(
      new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit' }), {
        status: 429,
        headers: {
          'content-type': 'application/json',
          'x-ratelimit-remaining': '0',
          'x-ratelimit-limit': '60',
          'x-ratelimit-reset': String(Math.floor(BASE_NOW_MS / 1000) + 120),
          'retry-after': '90',
        },
      })
    );
    const oldRes = await pendingOld;
    expect(oldRes.ok).toBe(false);

    const directStale = recordRateLimitHeaders(
      new Headers({
        'x-ratelimit-remaining': '0',
        'retry-after': '120',
      }),
      { status: 429, authGeneration: oldGen, nowMs: BASE_NOW_MS }
    );
    expect(directStale.updated).toBe(false);
    expect(directStale.reason).toBe('stale-auth-generation');

    // New generation state stays completely intact
    expect(sessionRateLimit.remaining).toBe(4990);
    expect(sessionRateLimit.limit).toBe(5000);
    expect(sessionRateLimit.limitType).toBeNull();
    expect(sessionRateLimit.retryAfterSeconds).toBeNull();
    expect(sessionRateLimit.secondaryResetEpoch).toBeNull();
    expect(sessionRateLimit.isLimited).toBe(false);
  });
});
