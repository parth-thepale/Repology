# Repology — Launch Checklist

## Code quality & security (local verified)

- [x] `npm install` and `npm test` run cleanly (`17` test files, `123` tests passing as of latest build).
- [x] `npm run build` succeeds cleanly.
- [x] URL parser, `githubFetch` origin/traversal guards, `escapeHtml`, `sanitizeExternalUrl`, and `DOMPurify` README sanitization tested against XSS/SSRF payloads.
- [x] Token-isolated in-memory caching, anonymous-only `localStorage` caching, and ETag `304` revalidation implemented and tested.
- [x] Private repositories (`metadata.private === true`) rejected even with PAT configured.
- [x] Hardcoded `vitejs/vite` demo interception removed; demo mode is explicit (`?demo=1`).
- [x] Zero setup command auto-execution; setup cards use honest `Repository-confirmed` / `Suggested` / `Not verified` labels.
- [x] `npm audit` reports 0 production vulnerabilities (3 dev-only advisories remain in `vitest` 3.x / `tinypool` / `@vitest/mocker`).

## Pre-launch governance & branding (maintainer action required)

- [ ] Resolve the brand collision with [repology.org](https://repology.org/) / [github.com/repology](https://github.com/repology) (rename recommended before public launch; see [BRAND_NAME_REVIEW.md](BRAND_NAME_REVIEW.md)).
- [ ] Enable GitHub Private Vulnerability Reporting / Security Advisories and publish security contact details.
- [ ] Review uncommitted working tree changes and commit intentionally when ready.

## Live browser & Vercel deployment smoke checks (post-deploy action required)

- [ ] Verify deployed Vercel URL (`vercel.json` headers & SPA rewrites) in a clean incognito browser session.
- [ ] Test `360px`, `390px`, tablet (`768px`), and desktop (`1280px+`) viewports against the live bundle for overflow, focus visibility, and keyboard navigation.
- [ ] Test a JS/TS repository (`vitejs/vite`), a non-JS repository (`fastapi/fastapi`), an invalid URL, a 404 repository, and rate-limit / offline error states against live `api.github.com`.
- [ ] Verify deep links (`/?target=owner/repo#architecture`, `/?demo=1`) and browser Back/Forward navigation on Vercel without 404s.
