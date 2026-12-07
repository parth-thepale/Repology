# Repology — Architecture and API Plan

## 1. Architecture decision

Repology's Core Repository Analyzer ships as a static single-page application using **Vite + vanilla JavaScript ES modules + CSS**. The browser communicates directly with GitHub's REST API (`https://api.github.com`) with zero backend server, database, AI API, or code execution environment.

For Phase 1 Open Source Hub backend (Batch 0 + Batch 1), serverless discovery endpoints live under `api/hub/` (`GET /api/hub/repos`, `GET /api/hub/issues`) and shared utilities live under `api/_lib/` (excluded from Vercel endpoint deployment by the `_` directory prefix and excluded from SPA routing in `vercel.json` via `/((?!api/|api$|assets/|.*\\.[a-zA-Z0-9]+$).*)`). The Core Analyzer remains completely isolated and never routes its traffic through `api/`.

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
  SVC --> API[GitHub REST Client + Cache/ETag]
  API --> G[https://api.github.com]
  G --> API
  API --> ANALYZERS[Detect / Setup / Explainer / Env / Deps]
  ANALYZERS --> UI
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
2. Fetch `GET /repos/{owner}/{repo}`.
   - If `metadata.private === true`, abort immediately with `private-repo` error and do not cache or inspect contents.
3. Concurrently fetch:
   - `GET /repos/{owner}/{repo}/contents?ref={default_branch}`
   - `GET /repos/{owner}/{repo}/readme?ref={default_branch}` (raw text)
   - `GET /repos/{owner}/{repo}/languages`
   - `GET /repos/{owner}/{repo}/git/trees/{default_branch}?recursive=1` (used for source architecture and 0-API folder expansion when `!truncated`)
4. Detect empty repositories (`404` with `"This repository is empty."` or `size === 0` with no entries).
5. Selectively inspect high-signal files (`package.json` or primary secondary manifest, `.env*` template, up to 1 CI workflow YAML, and up to 1 small entry source file when rate-limit headroom allows).
6. Lazily load `/repos/{owner}/{repo}/issues?labels=good+first+issue` only when the user opens `07 // CONTRIBUTE` or clicks `FIND_BEGINNER_ISSUES`.

## 5. Rate-limit, caching, and demo mode behavior

- **Unauthenticated default:** 60 requests/hour per IP (`x-ratelimit-*` headers tracked in `sessionRateLimit` and `/rate_limit` probed on boot).
- **Optional session PAT:** Stored in `sessionStorage` (`repology_ephemeral_pat`), elevating GitHub quota to 5,000/hr.
- **Token-aware cache isolation:**
  - In-memory `responseCache` (40 entries, 30m TTL) keys every entry by an internal non-reversible auth scope (`anon` vs `auth_<id>`). Changing or clearing a PAT purges all authenticated memory cache entries.
  - Persistent `localStorage` (`repology_cache_v2_*`, `<= 120 KB` per entry, max 40 entries) is used **only** for unauthenticated public JSON responses (`!token && !data.private`).
  - Expired cache entries retaining an `ETag` send `If-None-Match` and handle `304 Not Modified` to refresh TTL with **0 rate-limit cost**.
- **Request cancellation:** Switching targets aborts prior `AbortController` signals and increments `currentRequestId`.
- **Explicit Demo Mode:** Static fixture data (`DEMO_SNAPSHOT`, `DEMO_DIRECTORY_CONTENTS`, `DEMO_ISSUES`) is served **only** when explicitly requested (`?demo=1` or explicit demo trigger), never by intercepting live `vitejs/vite` requests.
