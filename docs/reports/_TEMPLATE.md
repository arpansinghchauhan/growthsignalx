# GSX-<n> — <title>

- Feature: Feature00N
- Jira: GSX-<n>
- PR: #<number>
- Status: merged | needs-owner | in-review
- Date: YYYY-MM-DD

## Implementation summary

3–6 bullets: what now exists (modules, endpoints, models, pages, jobs). Then `Spec coverage:` criteria met and not met, with the Feature section.

## Verification and tests

Unit / integration / e2e counts, coverage, lint, typecheck, format, CI result on the merged head.

## Independent review

Link the PR. The authoritative verdict is the PR comment starting `REVIEW-RECORD` (it names the approved head sha); do not copy a verdict that would need a new commit. Summarise findings and how each was handled.

## Decisions and deviations

Decisions: every choice the spec did not settle, with the reason.

Deviations: what differs from the spec or ADRs and why, or `none`.

## Unresolved findings

The 1–3 things most worth a human look, and any finding left open.

## Dependencies and follow-ups

Blocking stories, owner tasks still open, follow-up issue keys (or `none`).

## Execution metrics

`Not recorded` until `node scripts/reports/enrich.mjs` fills it from telemetry (only sessions that ran on this ticket's branch are attributed).
