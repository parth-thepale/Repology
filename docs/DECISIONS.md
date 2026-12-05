# Repology — Decision Log

## D-001: Static browser app (Vite + vanilla JS)

**Decision:** Keep Repology as a static SPA calling `https://api.github.com` directly from the browser with no backend server, database, or OAuth proxy.  
**Reason:** Minimal attack surface, zero infrastructure cost, fast deployment on Vercel, and straightforward open-source auditing.  
**Trade-off:** Unauthenticated requests share GitHub's 60/hr per-IP limit; mitigated via ETag (`If-None-Match`) revalidation, anonymous `localStorage` caching, lazy loading of issues/trees/README, and an optional user-provided `sessionStorage` PAT.

## D-002: Deterministic, source-grounded analysis (no AI API)

**Decision:** Build repository explanations, architecture layers, setup guides, dependency audits, and `.env` decoding deterministically from GitHub REST responses, git trees, manifests, CI workflows, and README markdown.  
**Reason:** Zero paid APIs, full evidence trail, and honest uncertainty reporting.  
**Trade-off:** Cannot perform deep semantic AST reasoning across arbitrary multi-file codebases.

## D-003: Public repositories only (even with optional PAT)

**Decision:** Enforce public-repository-only analysis (`metadata.private === true` is rejected even when a PAT is configured).  
**Reason:** Prevents accidental exposure of private source/metadata in browser state or shared screens while still allowing optional PATs solely to increase public API rate-limit quota.  
**Trade-off:** Private repositories cannot be explored without an explicit future architecture and security review.

## D-004: 4-tier setup confidence & zero execution

**Decision:** Classify setup guidance into `Verified` (execution-validated; never claimed by static browser inspection), `Repository-confirmed` (config/scripts/CI-backed), `Suggested` (structure-inferred), and `Not verified` (insufficient evidence or README-only).  
**Reason:** Prevents misleading newcomers with untested README commands or guessed scripts.

## D-005: Explicit demo mode only (`?demo=1`)

**Decision:** Never intercept live repository queries (such as `vitejs/vite`) with static demo fixtures; serve `DEMO_SNAPSHOT` only when demo mode is explicitly requested (`?demo=1`, landing link, command palette, or explicit fallback button on error).  
**Reason:** Preserves strict data honesty so users never mistake fixture data for live repository state.

## D-006: Repology is a working name with a known brand collision

**Decision:** Document the conflict with the established Repology package-version tracker (`https://repology.org/`, `https://github.com/repology`) and avoid claiming public brand clearance.  
**Required action before public launch:** Select a distinct product name or obtain qualified brand/legal advice.
