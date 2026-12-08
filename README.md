# Repology

**Understand any public GitHub repository before diving into its code.**

Repology is a free, open-source platform that helps developers understand public GitHub repositories before contributing to them. Built as a static, client-side application, it turns repository metadata and source structure into a practical starting point for exploring an unfamiliar project.

Paste a GitHub repository URL or `owner/repo` shorthand to get a three-step newcomer roadmap, an architecture overview, source-backed setup guidance, dependency and environment analysis, a navigable file explorer, a sanitized README preview, and beginner-friendly contribution opportunities.

> **Status:** Working v0.1.0 web application built with Vite, vanilla JavaScript ES modules, and CSS. The application is covered by Vitest unit, security, and UI regression tests, and the production Vite build has been verified. Review [Name and brand status](#name-and-brand-status) before public promotion.

## What Repology provides

For a **public GitHub repository**, Repology provides the following:

1. **Your First Contribution Path — a three-step newcomer guide**
   - **Understand the project:** Get a plain-English summary of the project's purpose, identify its entry points, and explore its architecture.
   - **Set up and run:** Review setup commands backed by repository evidence. Commands are classified as `Verified`, `Repository-confirmed`, `Suggested`, or `Not verified`. Static analysis does not execute commands, so it never labels a command `Verified`.
   - **Make your first contribution:** Find the project's `CONTRIBUTING` guide, review open issues and pull request context, and explore lazily loaded `good first issue` opportunities from GitHub.

2. **Source-code-based architecture overview**

   Repology examines the GitHub repository tree to identify entry points, module layers, execution flow, and file responsibilities. It can also inspect imports and exports from selected entry-point source files. An evidence and limitations breakdown helps distinguish repository-backed findings from inferred information.

3. **Setup and cross-checked repository signals**

   The analyzer inspects `package.json` scripts, supported lockfiles, CI workflows, build and test configurations, Docker manifests, and README code blocks. Supported ecosystem files include:

   - `npm`, `pnpm`, `yarn`, and `bun`
   - `poetry` and `uv`
   - `cargo` and `go`
   - `.github/workflows/*.yml`

4. **Dependencies and environment analysis**

   Repology parses dependency information from `package.json`, `requirements.txt`, `pyproject.toml`, `go.mod`, and `Cargo.toml`.

   It also examines `.env.example` and `.env.sample` files, along with environment variables inferred from repository content. The environment view can provide `.env.local` boilerplate for developers to use as a starting point.

5. **File explorer and sanitized README preview**

   - **Files:** Explore repository folders lazily. When the initial Git tree is complete, Repology reuses the prefetched tree to avoid unnecessary API requests.
   - **README:** View repository documentation as rendered Markdown using `marked` and `DOMPurify` sanitization.

6. **Repository comparison and exports**

   Compare two public repositories side by side. Export repository analysis as Markdown, JSON, or a standalone HTML dossier that can be viewed offline.

7. **Offline demo mode**

   Open `?demo=1` to explore the interface using static fixture data. Demo mode does not make requests to live repository analysis routes.

## Local setup and verification

### Requirements

- Node.js
- npm

### Installation

```bash
npm install
```

### Development and verification

```bash
npm run dev      # Start the Vite development server
npm test         # Run Vitest unit, security, and UI regression tests
npm run build    # Build production assets into dist/
npm run preview  # Preview the production build locally
```

The Core Repository Analyzer runs as a client-side application under Vite. No environment variables or backend credentials are required.

### Open Source Hub local setup

The Open Source Hub uses Vercel Serverless Functions. Running `npm run dev` starts only the static frontend and Core Analyzer. It does not execute the serverless handlers under `api/`. Vite's SPA fallback does not run `api/**/*.js` functions.

To test Hub endpoints locally:

1. Install and configure the Vercel CLI globally. It is not required as a project dependency.

   ```bash
   npm install -g vercel
   vercel login
   vercel link
   ```

2. Start the full-stack local development environment:

   ```bash
   vercel dev
   ```

No backend token or `GITHUB_HUB_TOKEN` is required for the unauthenticated Hub endpoints.

### Unauthenticated Hub rate limits and serverless cache limitations

- **Tokenless REST Search:** The Hub endpoints, `/api/hub/repos` and `/api/hub/issues`, use GitHub's public REST Search API through `GET /search/repositories` and `GET /search/issues`. Requests are unauthenticated and do not use GraphQL or a server-side GitHub token.

- **IP-scoped Search quota:** GitHub limits unauthenticated Search API requests to 10 requests per minute per originating IP address. On Vercel, serverless instances may share a regional egress NAT IP. As a result, requests from multiple deployments or instances can compete for the same upstream GitHub quota.

- **Instance-local guards:** The server-side L1 cache (`api/_lib/cache.js`) and per-instance IP miss and upstream dispatch guards (`api/_lib/rate-limit.js`) use an 8 requests-per-minute local REST Search budget. These controls are instance-local and ephemeral. They help reduce bursts on warm instances but do not provide globally synchronized quotas or shared caching across Vercel regions and instances.

- **Edge CDN caching:** Vercel Edge CDN caching uses `s-maxage=300` for repository results and `s-maxage=120` for issue results, with `stale-while-revalidate`. CDN caching is scoped to regions and points of presence, so it can reduce upstream requests but does not establish a global quota.

- **Issue enrichment limitations:** `/api/hub/issues` uses REST Search alone and does not perform N+1 requests to `GET /repos/{owner}/{repo}`. Consequently, repository-level enrichment fields such as `stargazersCount`, `primaryLanguage`, `pushedAt`, `isArchived`, and `licenseSpdx` remain `null`. The `repoCadence` field remains `'UNKNOWN'`.

## Architecture, caching, and API rate limits

### Application architecture

Repology's Core Analyzer is a static client-side application built with Vite, vanilla JavaScript ES modules, and CSS. The Vercel deployment uses `vercel.json` to configure strict Content Security Policy headers.

The Core Analyzer and Open Source Hub are separate application areas with different request paths and authentication models.

### GitHub API usage and quota efficiency

Unauthenticated browser requests to `api.github.com` share GitHub's standard limit of 60 requests per hour per originating IP address.

Repology uses several mechanisms to reduce unnecessary API traffic:

- **In-memory caching:** Token-isolated LRU cache with 40 entries and a 30-minute TTL.
- **Persistent caching:** `localStorage` caching with a 30-minute TTL and capped storage size. Only unauthenticated public JSON responses are eligible.
- **In-flight request deduplication:** Concurrent requests for the same resource can share a single network request.
- **Conditional requests:** `If-None-Match` and `ETag` support allow cached responses to be revalidated using `304 Not Modified` responses.
- **Lazy loading:** Issues are fetched when needed, and the README renderer is split into a separate chunk to avoid loading it unnecessarily.

### Optional GitHub Personal Access Token

Power users can provide an optional GitHub Personal Access Token through the quota modal to increase the GitHub API quota from 60 requests per hour to up to 5,000 requests per hour for authenticated requests.

The token handling model is intentionally browser-side:

- The token is stored in browser `sessionStorage` for the current tab session.
- It is sent only to `https://api.github.com`.
- Same-origin JavaScript and browser extensions may be able to access `sessionStorage`. Use a fine-grained token with public-read-only permissions and no private repository scopes.
- Clear the token when it is no longer needed.
- Authenticated responses are isolated in memory by session token scope and are never written to `localStorage`.

### Public repository restriction

Repology is designed for public GitHub repositories. Private repositories are explicitly rejected when GitHub reports `metadata.private === true`, even when a PAT is configured.

## Documentation

- [Architecture and API plan](docs/ARCHITECTURE.md)
- [Security and privacy](docs/SECURITY.md)
- [Product Requirements Document](docs/PRD.md)
- [Decision log](docs/DECISIONS.md)
- [QA and acceptance tests](docs/QA_TEST_PLAN.md)
- [Launch checklist](docs/LAUNCH_CHECKLIST.md)
- [Brand and name review](docs/BRAND_NAME_REVIEW.md)
- [Contributing guide](CONTRIBUTING.md)

## License

Repology is licensed under the [MIT License](LICENSE).

## Name and brand status

**Repology is a working project name and has not been cleared for public branding.**

An established open-source package-version tracking service also uses the Repology name. Although the two projects serve different purposes, the shared name may cause confusion in search results, project discovery, and community references. It may also present trademark or brand-related risks.

The current application and repository retain the Repology name for development purposes. Review [docs/BRAND_NAME_REVIEW.md](docs/BRAND_NAME_REVIEW.md) for the existing assessment and rename recommendation before public promotion.
