# GSX-89 — Renderer: block link rel=prefetch request

- Feature: Feature004
- Jira: GSX-89
- PR: pending
- Status: in-review
- Date: 2026-12-22

## Implementation summary

`withBase` (the page the screenshot is taken from) removes every `<link>` element before the `<base>` is added. Stylesheets were already refused, so the picture does not change; icons, preload, prefetch, preconnect and the rest can no longer start a request. Found by the GSX-87 Chromium counting-server test, where `<link rel="prefetch">` reached the origin although `context.route` aborts all requests (ADR-0004: a render must not fetch).

Spec coverage: Feature004 §4 step 1 (the render makes no network request).

## Verification and tests

- `html-renderer.spec.ts`: a page with prefetch, stylesheet and preconnect links comes out without any `<link>`; title and body kept.
- `html-renderer.chromium.spec.ts` with `RUN_CHROMIUM_TESTS=1`: the former `it.failing` prefetch case is now a normal case and passes, with the other counting-server cases (13 renderer tests passed).
- Lint, typecheck, format clean; full-suite numbers in the PR.

## Independent review

See the PR's `REVIEW-RECORD` comment.

## Decisions and deviations

Decisions: remove all `<link>` rather than only `prefetch`, because every link kind is useless in the archived render and the removal cannot miss a new hint type. Stacked on GSX-87 (PR #51), whose test it completes. Deviations: none.

## Unresolved findings

None.

## Dependencies and follow-ups

Merge after GSX-87 (PR #51).

## Execution metrics

Not recorded
