# Repology — Architecture and API Plan

## 1. Architecture decision

Repology's Core Repository Analyzer ships as a static single-page application using **Vite + vanilla JavaScript ES modules + CSS**. For default (anonymous) repository analysis, the browser calls `GET /api/analyze`, which authenticates to GitHub's REST API (`https://api.github.com`) using a server-only credential (`GITHUB_ANALYSIS_TOKEN`) and applies commit-aware L1 caching. No database, AI API, or code execution environment is used. When a user supplies an optional browser-side `sessionStorage` PAT, `analyzeRepository()` preserves the direct browser → `https://api.github.com` path and never forwards that PAT to `/api/analyze`.

For Phase 1 Open Source Hub backend (Batch 0 + Batch 1), tokenless serverless discovery endpoints live under `api/hub/` (`GET /api/hub/repos`, `GET /api/hub/issues`). Shared server utilities live under `api/_lib/` (excluded from Vercel endpoint deployment by the `_` directory prefix and excluded from SPA routing in `vercel.json` via `/((?!api/|api$|assets/|.*\\.[a-zA-Z0-9]+$).*)`). Core analysis (`api/analyze.js` + `api/_lib/analyze-*.js`) and Hub (`api/hub/*` + `api/_lib/github.js` + `api/_lib/cache.js`) keep separate caches, budget guards, and credential policies.

### Core Repository Analysis Serverless API (`api/analyze.js`)

- `api/analyze.js`: `GET /api/analyze?owner=<owner>&repo=<repo>&mode=full|compare&refresh=0|1` — thin `GET`-only Vercel Node.js ESM function (`Cache-Control: private, no-store`, `Vercel-CDN-Cache-Control: no-store` so CDN edges never bypass live commit SHA resolution).
- `api/_lib/analyze-github.js`: Dedicated authenticated GitHub REST client reading exclusively from `process.env.GITHUB_ANALYSIS_TOKEN`. Missing/malformed credentials return `503 ANALYSIS_UNCONFIGURED` with zero upstream calls. Enforces a strict `api.github.com/repos/...` allowlist, bounded concurrency (`maxConcurrent = 4`), in-flight GET coalescing, an isolated budget guard (`120 req/min`, `lowWaterRemaining = 5`), `x-ratelimit-*` and `Retry-After` cooldowns, `5s` per-request timeout, `9s` total deadline, and at most `1` transient retry on `502`/`503`/`504`.
- `api/_lib/analyze-cache.js`: Bounded, TTL-enforced, failure-safe instance-local L1 cache keyed by `repo-analysis:v1:<owner/repo>@<commit_sha>:<mode>` (canonical lowercased `full_name` + validated 40–64 hex `commit_sha` + `full`/`compare`). Stores serialized normalized JSON (`1h` TTL, `100` entries, `1 MB` max entry, `24 MB` max total) with LRU eviction and in-flight coalescing. Memory caches are ephemeral and not shared across Vercel PoPs or cold starts.
- `api/_lib/analyze-service.js`: Orchestrates live metadata fetch (`private: true` → immediate `403 PRIVATE_REPO`, never cached), live commit SHA lookup (`GET /repos/{owner}/{repo}/commits/{default_branch}`), commit-keyed cache lookup (overlaying fresh `metadata`, `pulse`, and `beginnerScore` on hits), commit-pinned fetches on misses, and reuse of pure `src/core/*` analyzers (`detectProject`, `generateSetupGuides`, `explainRepository`, `env-decoder`, `dependency-scanner`, `beginner-score`, `formatters`). Missing/invalid SHAs bypass cache reads and writes (`BYPASS_NO_SHA`). Transient/quota-skipped/empty results are never cached.
- **Unmigrated browser → GitHub operations:** Lazy issue loading (`getRepoIssues()` in Contribute tab), lazy folder expansion fallback (`getRepoContents()` in Files/Mind Map when tree is unavailable/truncated), and the Core boot/recovery `/rate_limit` probe (`probeInitialRateLimit()`, `runRateLimitRecoveryProbe()`).

### Batch 0 & Batch 1 Serverless API (`api/`)

- `api/hub/repos.js`: `GET /api/hub/repos` — queries GitHub REST `GET /search/repositories` unauthenticated with enforced `is:public archived:false`, normalized fields, `Repology-estimated` activity cadence (`ACTIVE` / `MODERATE` / `DORMANT` / `UNKNOWN` from `pushedAt`), `5m` fresh / `30m` stale L1 cache, and `s-maxage=300` CDN headers (`stale-while-revalidate=600`).
- `api/hub/issues.js`: `GET /api/hub/issues` — uses GitHub REST `GET /search/issues` unauthenticated as the sole issue-search backend (`source: 'github-rest-search'`, `rest_page_N` cursors with `startCursor` pointing to `rest_page_(N-1)`, `1,000`-result Search API cap, `graphqlCost: null`). Performs **no** N+1 `/repos/{owner}/{repo}` hydration; repository enrichment fields (`primaryLanguage`, `stargazersCount`, `pushedAt`, `isArchived`, `licenseSpdx`) remain `null`, `repoCadence` is `'UNKNOWN'`, and `categoryLabeling` / `difficultyEstimate` distinguish `GitHub-labeled` vs `Unverified`.
- `api/_lib/validation.js`: Strict parameter allowlists, quote-aware `sanitizeSearchKeywords()`, trusted `buildRepoSearchQuery()` / `buildIssueSearchQuery()`, UTC day-bucketed cache keys, and `api.github.com` endpoint allowlisting (`/search/repositories`, `/search/issues` only; `/graphql` removed).
- `api/_lib/cache.js`: Bounded instance-local L1 memory cache (`150` entries max, explicit fresh/stale/expired windows, in-flight coalescing, and `executeCachedDiscoveryRequest()`). Warm `L1_HIT` lookups run before the per-IP miss limiter so cached reads do not consume upstream protection capacity; stale entries are served only on eligible upstream failures/cooldowns (`no-store`). CDN `s-maxage` (`300s` repos / `120s` issues) stays aligned with L1 fresh TTLs to balance freshness against GitHub's 10/min unauthenticated Search cap.
- `api/_lib/rate-limit.js`: Best-effort per-instance IP miss limiter (`25 req/min/IP`) and bounded upstream REST Search dispatch guard (`8 req/min` per instance, `lowWaterRemaining: 2`), honoring upstream `Retry-After` and `x-ratelimit-reset` without shortening longer upstream cooldowns. **Not** globally synchronized across Vercel regions or instances, and unauthenticated GitHub Search limits (10/min) are IP-scoped across shared Vercel egress NAT IPs.
- `api/_lib/github.js`: Unauthenticated server-side GitHub REST client (`8s` timeout, max `1` jittered retry on transient `502`/`503`/`504` only when quota and cooldown permit, consuming budget per actual attempt, zero `Authorization` headers or `GITHUB_HUB_TOKEN` dependency).
- `api/_lib/response.js`: Web Standard `Response` JSON helpers (`export async function GET(request)` contract for Vercel Node.js ESM functions), shared `computeActivityCadence()`, `no-store` error headers, and credential redaction defense-in-depth.

*(Note: Core Analyzer's separate optional browser `sessionStorage` PAT in `src/services/github-api.js` remains unchanged and completely isolated from `api/`.)*

## 2. System context

```mermaid
flowchart LR
  U[User browser] --> UI[Repology UI Modules]
  UI --> VAL[parseRepoUrl Validator]
  VAL --> SVC[Repository Service Orchestrator]
  SVC -->|No browser PAT| BE["GET /api/analyze (Vercel)"]
  BE --> CACHE[Commit-Aware L1 Cache]
  BE -->|GITHUB_ANALYSIS_TOKEN| G[https://api.github.com]
  BE --> ANALYZERS[src/core Pure Analyzers]
  SVC -->|Optional browser PAT / unmigrated ops| G
  G --> BE
  G --> SVC
  ANALYZERS --> BE
  BE --> UI
```

## 3. Source layout

```text
index.html                         # App shell, SEO JSON-LD, PAT dialog, header telemetry
vercel.json                        # CSP headers and SPA rewrite rules
src/
  main.js                          # Routing (?target, ?vs, ?demo=1, #tab), history, PAT dialog, shortcuts
  styles/
    tokens.css                     # Monochrome dark design tokens
    global.css                     # Reset, structural rails, header, footer
    components.css                 # Landing, roadmap, architecture, switchboard, tables, modals
  core/
    config.js                      # Centralized brand/config constants
    parse-repo-url.js              # Pure GitHub URL/shorthand parser & host/scheme validator
    detect-project.js              # Manifest, lockfile, Docker, CI, doc file detection
    setup-guides.js                # 4-tier setup commands cross-checked with CI/lockfiles/README
    repo-explainer.js              # Plain-English mission, contribution path, source architecture & confidence
    env-decoder.js                 # Quote-aware .env parser, type inference, .env.local generator
    dependency-scanner.js          # package.json, requirements.txt, pyproject.toml, go.mod, Cargo.toml parser
    formatters.js                  # escapeHtml, sanitizeExternalUrl, safeCssColor, encodePathSegments
  services/
    github-api.js                  # Origin-locked fetch, token-isolated cache, localStorage anon cache, ETag/304, errors
    repository-service.js          # Analysis orchestrator, private-repo guard, report/comparison generators
    dossier-generator.js           # Standalone offline HTML dossier export
    demo-snapshot.js               # Explicit offline demo fixtures (demo mode only)
  ui/
    render-landing.js              # Focused initial screen (1 input, 1 example, public-only note)
    render-results.js              # Telemetry deck, Contribution Path, 8-tab developer journey
    render-architecture.js         # Source-code-grounded architecture layers, flow & file responsibilities
    render-setup.js                # Confidence-tiered setup cards & cross-check metadata
    render-dependencies.js         # Technology signatures, categories & searchable registry
    render-env.js                  # Environment variable matrix & .env.local copy actions
    render-files.js                # Filterable file explorer with tree-backed & lazy folder expansion
    render-contribute.js           # Contributor scorecard, lazy good-first-issue stream & PR checklist
    render-readme.js               # Lazy-loaded marked + DOMPurify README terminal & TOC
    render-compare.js              # Side-by-side repository comparison console
    render-palette.js              # Cmd+K command palette
    render-states.js               # Actionable error, empty, private-repo, rate-limit, and loading states
test/                              # Vitest unit, security, UI, and regression suites (jsdom)
```

## 4. Data flow & GitHub API requests

1. Validate user input in `parseRepoUrl()` before any network call:
   - Accepts `owner/repo`, `http(s)://github.com/owner/repo(.git)` (with `/tree/...` or `/blob/...` normalized to repo root), and `git@github.com:owner/repo.git`.
   - Rejects embedded credentials (`user:pass@`), non-HTTP(S) schemes (`ftp:`, `javascript:`, etc.), non-`github.com` hosts, path traversal (`..`), and missing segments.
2. Default (anonymous) analysis calls `GET /api/analyze?owner={owner}&repo={repo}&mode=full|compare`:
   - `api/_lib/analyze-service.js` fetches `GET /repos/{owner}/{repo}` live (aborting immediately with `403 PRIVATE_REPO` if `metadata.private === true`).
   - Resolves live commit SHA via `GET /repos/{owner}/{repo}/commits/{default_branch}` (`Accept: application/vnd.github.sha`).
   - Same-commit warm hit serves cached normalized analysis overlaid with fresh `metadata`, `pulse`, and `beginnerScore` (**2 upstream calls**).
   - Cache miss fetches `/readme`, `/languages`, `/git/trees/{sha}?recursive=1` (falling back to root `/contents` if truncated/failed), plus budget-gated manifest, `.env*`, CI workflow, and small entry source file pinned to `commitSha`.
3. Detect empty repositories (`404`/`409` empty-repo or `size === 0` with no entries).
4. Optional user PAT path keeps the direct browser → `https://api.github.com` sequence inside `repository-service.js` so user tokens never touch Repology's backend.
5. Unmigrated browser-side operations remain direct GitHub REST calls: lazy `GET /repos/{owner}/{repo}/issues` (Contribute tab), lazy `getRepoContents()` folder expansion fallback (Files/Mind Map), and Core `/rate_limit` probes.

## 5. Rate-limit, caching, and demo mode behavior

- **Backend commit-aware cache (`/api/analyze`):** Keyed by `repo-analysis:v1:<owner/repo>@<commit_sha>:<mode>` (`1h` TTL, `100` entries, `1 MB` max entry, `24 MB` max total). Always resolves live metadata + commit SHA before serving a hit; `private, no-store` HTTP/CDN headers prevent CDN staleness. New commits miss into distinct entries, branch changes resolve the new branch head, missing SHAs bypass cache (`BYPASS_NO_SHA`), and transient/quota-skipped results are never cached. Memory cache and rate-limit guards are instance-local on Vercel (not shared across PoPs/cold starts).
- **Backend rate-limit protection:** `maxConcurrent = 4`, isolated `analysisBudgetGuard` (`120 req/min`, `lowWaterRemaining = 5`), `Retry-After` and `x-ratelimit-*` cooldowns, per-IP limiter (`30 req/min/IP`), and quota guards seeded from metadata/commit headers.
- **Unauthenticated / optional PAT browser state:** Core `/rate_limit` probe tracks the user's browser quota (`60/hr` unauthenticated IP or `5,000/hr` with optional `sessionStorage` PAT in `repology_ephemeral_pat`). Separate from `GITHUB_ANALYSIS_TOKEN`.
- **Browser token-aware cache isolation:**
  - In-memory `responseCache` (40 entries, 30m TTL) keys every entry by an internal non-reversible auth scope (`anon` vs `auth_<id>`). Changing or clearing a PAT purges all authenticated memory cache entries.
  - Persistent `localStorage` (`repology_cache_v2_*`, `<= 120 KB` per entry, max 40 entries) is used **only** for unauthenticated public JSON responses (`!token && !data.private`).
  - Expired cache entries retaining an `ETag` send `If-None-Match` and handle `304 Not Modified` to refresh TTL with **0 rate-limit cost**.
- **Request cancellation:** Switching targets aborts prior `AbortController` signals and increments `currentRequestId`.
- **Explicit Demo Mode:** Static fixture data (`DEMO_SNAPSHOT`, `DEMO_DIRECTORY_CONTENTS`, `DEMO_ISSUES`) is served **only** when explicitly requested (`?demo=1` or explicit demo trigger), never by intercepting live `vitejs/vite` requests.
