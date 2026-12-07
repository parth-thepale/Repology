# Repology — Security and Privacy Notes

## Security position

Repology is a **read-only static viewer for public GitHub repositories**. It never executes repository code, clones repositories to a server, installs dependencies, or writes to GitHub. Private repositories are explicitly rejected even when a user supplies a Personal Access Token (PAT).

## Threat model & implemented controls

| Threat | Control in codebase |
|---|---|
| **DOM XSS via repo metadata, issues, manifests, filenames** | `escapeHtml()` in `src/core/formatters.js` is applied across all HTML-templated UI modules and `dossier-generator.js`; CSS inline colors are restricted via `safeCssColor()`. |
| **DOM XSS via README Markdown** | `marked` output is sanitized with `DOMPurify` (`src/ui/render-readme.js`) with `SANITIZE_NAMED_PROPS: true`, forbidden active tags/attributes, protocol-relative `//` rejection, and `rewriteRelativeGithubLinks()` stripping dangerous URI schemes. |
| **External link & SSRF / URL spoofing** | `parseRepoUrl()` enforces `github.com` / `www.github.com`, HTTP(S) or `git@github.com:`, and rejects credentials and traversal. `sanitizeExternalUrl()` validates with `new URL()`, strips control characters before trimming, and blocks non-HTTP(S) schemes and embedded credentials. `githubFetch()` validates `urlObj.origin === 'https://api.github.com'` and rejects `..`, `@`, `//`, and `\\` before URL resolution. |
| **Private repository exposure via PAT** | `analyzeRepository()` checks `metadata.private === true` immediately after fetching metadata and aborts with a `private-repo` error without reading contents/README/issues or caching. |
| **Token leakage & cross-context cache contamination** | PAT values are validated against whitespace/control characters (`setEphemeralToken()`), sent only to `https://api.github.com`, never embedded in URLs or cache keys, and never written to `localStorage`. In-memory `responseCache` isolates authenticated scopes and purges authenticated entries when a token is changed or cleared. |
| **Misleading command confidence** | `generateSetupGuides()` labels commands as `Repository-confirmed`, `Suggested`, or `Not verified` (never `Verified` from static analysis alone). README-only commands are explicitly capped at `Not verified`. |
| **Clickjacking & script injection defense-in-depth** | `vercel.json` sets `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and a strict `Content-Security-Policy` (`script-src 'self'`, `connect-src 'self' https://api.github.com`). |

## Browser storage & PAT security boundaries

1. **`localStorage`:** Stores only unauthenticated public JSON API responses (`repology_cache_v2_*`, 30m TTL, max 40 entries, `<= 120 KB`) and up to 4 recent repository names (`repology_recent_repos`). Authenticated responses and private repo payloads are never persisted to `localStorage`.
2. **`sessionStorage` (optional Analyzer PAT):** If a user optionally supplies a GitHub PAT for the Core Analyzer to raise rate limits from 60/hr to 5,000/hr, it is stored in browser `sessionStorage` (`repology_ephemeral_pat`) for that tab session.
   - **Important limitation:** Any JavaScript executing in the same origin or privileged browser extensions can read `sessionStorage`. Therefore, users should only enter a fine-grained **public-read-only token with zero private repository permissions** and clear it when finished.

## Hub serverless proxy security boundaries (Batch 0 + Batch 1)

1. **Zero server credentials (`tokenless`):** Hub endpoints (`GET /api/hub/repos`, `GET /api/hub/issues`) call GitHub's public REST Search API without authentication (`GITHUB_HUB_TOKEN` is neither required nor read, and no `Authorization` headers are sent). `test/security-secrets.test.js` still blocks any accidental `GITHUB_HUB_TOKEN` / PAT leakage into `src/`, `index.html`, or `dist/`, and `redactSensitiveText()` remains active in error handlers as defense-in-depth. (Core Analyzer's optional browser-side `sessionStorage` PAT remains completely separate.)
2. **Public-only & PR exclusion:** `api/_lib/validation.js` builds trusted queries enforcing `is:public archived:false` (and `is:issue` for issue searches), while normalizers in `api/hub/repos.js` and `api/hub/issues.js` defensively drop any `private === true` or `pull_request` items. No N+1 `/repos/*` hydration is performed in `/api/hub/issues`.
3. **SSRF, URL & parameter safety:** `api/_lib/validation.js` enforces strict parameter allowlists, preserves valid quoted phrases while rejecting unquoted GitHub qualifiers (including negative forms) and boolean overrides, rejects unknown parameters, validates HTTPS links (`sanitizeHttpsUrl`), and locks upstream `fetch` destinations solely to `https://api.github.com/search/repositories` and `https://api.github.com/search/issues` (`/graphql` removed).
4. **IP-scoped quota & instance-local limits:** Unauthenticated GitHub Search rate limits (`10 req/min`) are IP-scoped and shared across Vercel egress NAT IPs. Per-instance IP miss limits (`25 req/min/IP`) and upstream dispatch guards (`8 req/min` per instance in `api/_lib/rate-limit.js`) mitigate warm-instance bursts only; they do not provide a global quota across distributed Vercel instances.

## Vulnerability reporting

Before public announcement, configure GitHub Private Vulnerability Reporting / Security Advisories on the repository and document a dedicated maintainer security contact. Do not post unpatched exploit details in public issues.
