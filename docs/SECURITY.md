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
2. **`sessionStorage` (optional PAT):** If a user optionally supplies a GitHub PAT to raise rate limits from 60/hr to 5,000/hr, it is stored in browser `sessionStorage` (`repology_ephemeral_pat`) for that tab session.
   - **Important limitation:** Any JavaScript executing in the same origin or privileged browser extensions can read `sessionStorage`. Therefore, users should only enter a fine-grained **public-read-only token with zero private repository permissions** and clear it when finished.

## Vulnerability reporting

Before public announcement, configure GitHub Private Vulnerability Reporting / Security Advisories on the repository and document a dedicated maintainer security contact. Do not post unpatched exploit details in public issues.
