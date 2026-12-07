# Repology

**Understand any public GitHub repository before opening the code.**

Repology is a free, open-source, static client-side orientation platform for **public GitHub repositories**. Paste a repository URL or `owner/repo` shorthand to get a three-step newcomer roadmap, source-tree architecture overview, source-backed setup guidance, dependency & environment analysis, navigable file explorer, sanitized README preview, and real beginner-friendly contribution opportunities.

> **Status:** Working v0.1.0 web application (Vite + vanilla JavaScript ES modules + CSS), verified with Vitest unit/security/UI tests and production Vite build. See [Name and brand status](#name-and-brand-status) before public promotion.

## What Repology provides

For a **public GitHub repository**, Repology delivers:

1. **Your First Contribution Path (3-step newcomer guide):**
   - **Understand the project:** Plain-English mission summary, entry-point identification, and architecture overview.
   - **Set up and run:** Source-backed commands categorized as `Verified`, `Repository-confirmed`, `Suggested`, or `Not verified` (static analysis never claims execution `Verified`).
   - **Make your first contribution:** Detected `CONTRIBUTING` guide, open issues/PR context, and lazy-loaded `good first issue` tickets from GitHub.
2. **Source-code-based Architecture (`02 // ARCHITECTURE`):** Inspects the GitHub git tree, entry point, module layers, execution flow, file responsibility links, and optional entry-source imports/exports—alongside an explicit evidence/limitation breakdown.
3. **Setup & Cross-Checked Signals (`03 // SETUP`):** Inspects `package.json` scripts, lockfiles (`npm`, `pnpm`, `yarn`, `bun`, `poetry`, `uv`, `cargo`, `go`), `.github/workflows/*.yml`, build/test configs, Docker manifests, and README code blocks.
4. **Dependencies & Environment (`04 // DEPENDENCIES`, `05 // ENVIRONMENT`):** Parses `package.json`, `requirements.txt`, `pyproject.toml`, `go.mod`, and `Cargo.toml` dependencies, plus `.env.example` / `.env.sample` / inferred environment variables with `.env.local` boilerplate export.
5. **File Explorer & Sanitized README (`06 // FILE_EXPLORER`, `08 // README`):** Lazy folder expansion (reusing the pre-fetched tree when untruncated to save API calls) and `marked` + `DOMPurify`-sanitized Markdown preview.
6. **Side-by-Side Comparison (`[VS_COMPARE]`) & Exports:** Compare two public repositories or export Markdown, JSON, and standalone offline HTML dossiers.
7. **Explicit Offline Demo Mode (`?demo=1`):** Preview the UI with static fixture data without touching live repository routes.

## Local setup & verification

```bash
npm install
npm run dev      # Start Vite dev server
npm test         # Run Vitest unit, security, and UI regression suite
npm run build    # Build static production assets to dist/
npm run preview  # Preview the production build locally
```

No environment variables or backend secrets are required to run the Core Repository Analyzer under Vite.

### Open Source Hub local setup (Vercel Serverless Functions)

Running only Vite (`npm run dev`) serves the static frontend and Core Analyzer, **not** the Vercel Serverless Functions under `api/` (Vite's SPA fallback does not execute `api/**/*.js` handlers). To test Hub serverless endpoints locally:

1. **Install Vercel CLI globally** (do not add `vercel` to project dependencies):
   ```bash
   npm install -g vercel
   vercel login
   vercel link
   ```
2. **Run the full-stack local dev server** (zero backend tokens or `GITHUB_HUB_TOKEN` required):
   ```bash
   vercel dev
   ```

#### Unauthenticated Hub rate limits & serverless cache limitations

- **Tokenless REST Search:** Hub serverless endpoints (`/api/hub/repos`, `/api/hub/issues`) call GitHub's public REST Search API (`GET /search/repositories`, `GET /search/issues`) without authentication or GraphQL. No server-side token is required or sent.
- **IP-scoped Search quota & Vercel egress contention:** Unauthenticated GitHub Search is limited to **10 requests/minute per originating IP**. On Vercel, serverless instances sharing a regional egress NAT IP (and potentially neighboring Vercel deployments on shared IPs) contend for that same 10/min GitHub quota.
- **Instance-local guards (not global):** Server-side L1 caching (`api/_lib/cache.js`) and per-instance IP miss / upstream dispatch guards (`api/_lib/rate-limit.js`, `8 req/min` local REST Search budget) are **instance-local and ephemeral**; they reduce bursts on warm Node.js instances but do **not** enforce globally synchronized quotas or share cache across Vercel regions or instances.
- **Edge CDN caching & issue enrichment:** Vercel Edge CDN caching (`s-maxage=300` for repos, `s-maxage=120` for issues, with `stale-while-revalidate`) is region/PoP-scoped and mitigates upstream load without inventing a global quota. `/api/hub/issues` uses REST Search alone and performs **no** N+1 `/repos/{owner}/{repo}` hydration, so repository-level enrichment fields (`stargazersCount`, `primaryLanguage`, `pushedAt`, `isArchived`, `licenseSpdx`) remain `null` and `repoCadence` is `'UNKNOWN'`.

## Architecture, caching & API rate-limit notes

- **Static client-side SPA:** Built with Vite + vanilla ES modules + CSS (`vercel.json` enforces strict CSP headers on Vercel).
- **Rate limits & quota efficiency:** Unauthenticated browser requests to `api.github.com` share GitHub's 60 requests/hour per-IP quota. Repology uses:
  - Token-isolated in-memory caching (40 entries, 30-minute TTL) and in-flight request deduplication.
  - Persistent `localStorage` caching (`30m` TTL, capped size) strictly for **unauthenticated public** JSON responses.
  - Conditional `If-None-Match` / `ETag` revalidation (`304 Not Modified`) to refresh cached responses without consuming rate-limit quota.
  - Lazy fetching for `/issues` and README renderer chunk splitting.
- **Optional session PAT (`sessionStorage`):** Power users may enter an optional GitHub Personal Access Token in the quota modal to increase GitHub's quota to 5,000 requests/hour.
  - The token is stored in browser `sessionStorage` for the current tab session and sent only to `https://api.github.com`.
  - Because same-origin scripts or browser extensions can access `sessionStorage`, use a fine-grained **public-read-only token with zero private scopes** and clear it when done.
  - Authenticated responses are isolated in memory by session token scope and are **never** written to `localStorage`.
- **Public repositories only:** Private repositories (`metadata.private === true`) are explicitly rejected even when a PAT is configured.

## Documentation

- [Architecture and API plan](docs/ARCHITECTURE.md)
- [Security and privacy](docs/SECURITY.md)
- [Product Requirements Document](docs/PRD.md)
- [Decision log](docs/DECISIONS.md)
- [QA and acceptance tests](docs/QA_TEST_PLAN.md)
- [Launch checklist](docs/LAUNCH_CHECKLIST.md)
- [Brand/name review](docs/BRAND_NAME_REVIEW.md)
- [Contributing guide](CONTRIBUTING.md)

## License

Licensed under the [MIT License](LICENSE).

## Name and brand status

**Repology is a working project name, not a cleared public brand.** An established open-source package-version tracking service already operates at [[https://repology.vercel.app/](https://repology.vercel.app/)] and under [https://github.com/parth-thepale/repology](https://github.com/parth-thepale/repology). This project has a different purpose (GitHub repository orientation), but the exact name collision creates user confusion, search overlap, and trademark/brand risk. See [docs/BRAND_NAME_REVIEW.md](docs/BRAND_NAME_REVIEW.md) for the branding assessment and rename recommendation before public promotion.
