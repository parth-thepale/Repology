# Contributing to Repology

Thanks for helping make open-source repositories easier to enter. Repology values small, evidence-backed improvements and strict security hygiene.

## Before opening an issue

- Search existing issues for the same problem.
- For bugs, include the repository URL tested, browser/viewport, steps to reproduce, expected result, and actual result.
- Redact tokens, private URLs, personal data, and sensitive headers.
- Do not paste exploit details in a public issue; report security issues privately through GitHub Security Advisories or maintainer private contact when configured.

## Development setup

```bash
npm install
npm run dev      # Local dev server
npm test         # Run full Vitest suite (jsdom)
npm run build    # Verify Vite production bundle
```

## Contribution guidelines

- Keep the app static (Vite + vanilla ES modules + CSS), read-only, and public-repository-only.
- Never add a feature that executes repository code, installs repository packages, or silently returns mock/demo fixtures for live repository queries.
- Make source-backed claims: clearly separate observed file/API evidence from Repology inferences, and never label static-analysis commands as execution-`Verified`.
- Escape untrusted repository data with `escapeHtml()`, validate external URLs with `sanitizeExternalUrl()`, and sanitize Markdown via `DOMPurify`.
- Keep PAT handling strictly confined to `https://api.github.com`, never log tokens, and never persist authenticated API responses to `localStorage`.
- Add or update regression tests in `test/` for bug fixes and new behavior, and keep documentation synchronized.

## Pull request checklist

- [ ] Change solves a clearly described problem.
- [ ] No secret or token added.
- [ ] `npm test` passes.
- [ ] `npm run build` succeeds.
- [ ] Documentation (`README.md` / `docs/*`) is updated if behavior changed.
- [ ] Error, empty, and mobile (`360px`+) states remain usable.
- [ ] No unsafe `innerHTML` or unvalidated external URL path introduced.
