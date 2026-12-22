# GSX-76 — Web shell follow-ups from the GSX-14 review

- Feature: Feature001
- Jira: GSX-76
- PR: pending
- Status: in-review
- Date: 2026-12-22

## Implementation summary

- Raw-colour lint (`eslint.config.mjs`) and the vitest scan now also catch `lab(`, `lch(`, `color(` and `color-mix(`. Named colours (`red`) are not caught: they cannot be told from ordinary words.
- `isValidHostname` in `lib/edition-routing.ts`: a Host that is not a DNS name (labels of 1 to 63 letters, digits, hyphens; at most 253 characters) is refused. `EditionResolver.resolve` throws for it and `proxy.ts` answers 404 before any API call (an `EDITION_OVERRIDE` still skips the check, as it skips the lookup).
- `EditionResolver` shares one in-flight API call per host, so a burst of requests for a cold host makes one call; a failed call is not remembered.
- `app/admin/layout.tsx` now checks the Host against `ADMIN_HOST` and answers not-found elsewhere (defence in depth behind the proxy). `isAdminHost` is shared with `classifyRequest`.
- Deploy note: the reverse proxy must pass the original `Host` header. Recorded in ARCHITECTURE living conventions and on GSX-49, which has no deploy document yet.

## Verification and tests

New tests: `edition-routing.test.ts` (valid and invalid names, admin host comparison, shared lookup, invalid host without a call), `proxy.test.ts` (404 without an API call), `admin-layout.test.tsx` (renders on ADMIN_HOST, not-found on other or missing Host), `no-raw-colours.test.ts` (new colour forms). A probe file confirmed the ESLint rule fires on `lab(`, `color-mix(` in a template and `color(`. Lint, typecheck and format clean; full-suite numbers in the PR.

## Independent review

See the PR's `REVIEW-RECORD` comment.

## Decisions and deviations

Decisions:
- EDITION_LOCK: a refusal without asking the API needs the lock edition's domains locally. They live in the API database, so a local list would be a second source of truth; not built.

Deviations: none.

## Unresolved findings

- Under EDITION_LOCK an unknown but well-formed host still costs one API call (now shared and cached for 60 s per host, and the cache is bounded).

## Dependencies and follow-ups

GSX-49 should list the `Host` header requirement in its deploy notes.

## Execution metrics

Not recorded
