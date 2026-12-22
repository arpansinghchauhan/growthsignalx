# GSX-84 — Harden the GSX-21 parsers (review follow-ups)

- Feature: Feature003
- Jira: GSX-84
- PR: pending
- Status: in-review
- Date: 2026-12-22

## Implementation summary

1. `RssAdapter`: when feed discovery finds no feed link on an index page, a `FetchError('parse')` is recorded; it is raised when no feed could be read at all (one working feed still lists its items).
2. `feedDate`: RFC 822 and ISO strings still go through the IST conversion; anything else is read day-first with `findDate` before `Date` (which read `01/02/2027` as 2 January).
3. `parsePibFeedLinks`: the dead `^\s*$` alternative is gone and only the link text is tested: "Lucknow", "All Ministries" or a bare "Press Release". "Press Release - Chennai" is no longer picked.
4. `parseMsmeSchemes`: links inside `nav`, `header` or `footer`, and menu labels such as "All Schemes", "Schemes" and "योजना", are not schemes; a name that contains the word ("Margin Money Scheme") still is. Fixture extended.
5. `parseNoticeBoard`: a container that holds several links gives each link its own text (shared `contextOf`, now exported). A "Visible upto" date in such a container is not read, because whose it is cannot be told. `VISIBLE_UPTO` now matches a date shape instead of 6 to 24 characters of anything, which had swallowed the first letter of the next word. `parseDatedDocumentLinks` already did this.
6. Tests: the vacuous `expect(ADAPTERS).toBeDefined()` is dropped; the cabinet test asserts the row text is the title when the link says "Download".
7. Docs: ARCHITECTURE gotchas note the PIB volume against the 3 s per-host gap and the 150-item cap.

## Verification and tests

New or changed cases in `up-national-parsers.spec.ts`: 5 feed-date forms, a missing date, PIB label narrowing, no-feed index page, MSME menu links and a still-accepted scheme name, shared-element notices, cabinet title. Collection specs: 19 suites, 287 tests passed. Lint, typecheck and format clean; full-suite numbers in the PR.

## Independent review

See the PR's `REVIEW-RECORD` comment.

## Decisions and deviations

Decisions:
- Shared-element notices lose their visible-upto date rather than risk crediting a neighbour's; the source then falls back to its normal schedule.
- PIB label matching uses link text only, so a URL can no longer make a link match.

Deviations: none.

## Unresolved findings

- Item 5 asks for a check against live markup after `pnpm reach` (GSX-22). Tests never call live government sites, so that check is still open; the fixtures are the only evidence.

## Dependencies and follow-ups

GSX-22 reachability run, for the live-markup check of items 3 to 5.

## Execution metrics

Not recorded
