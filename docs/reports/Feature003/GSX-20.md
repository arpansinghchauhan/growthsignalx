# GSX-20 — Kanpur parsers

- Feature: Feature003
- Jira: GSX-20
- PR: #15 (the log recorded "#20"; the PR number above comes from the git history)
- Status: merged
- Date: 2026-12-17

## Implementation summary

`HtmlListAdapter` (single page or numbered pages, stops at 404, empty page or first already-archived item); parsers for the district office notices/tenders/recruitment/past notices (one shared parser), Nagar Nigam tenders and the KDA homepage; `kanpurAdapters()` wired into `FetchingModule`; `AdapterContext.isKnown`; `cheerio` 1.2.0 dependency

Spec coverage: Feature003 §6 Kanpur rows done; the "each parser has a fixture test" criterion is 6 of 11 modules and stays open for GSX-21 ([status](../features/Feature003_IMPLEMENTATION_STATUS.md))

## Verification and tests

api collection suite 115 passing (23 new); full api suite 522 passing; typecheck and prettier clean

## Independent review

pending

## Decisions and deviations

Decisions: cheerio as the HTML parser (static pages only); past notices read at most 30 pages (300 rows) per run and never more than 50; `isKnown` added to the adapter context so the crawl stops at the first known item without the adapter touching the database; the KDA parser records the named-people list link like any other document (Feature004 flags it later)

Deviations: none

## Unresolved findings

the fixtures are hand-written from §6, not saved live pages; compare against the live sites when `pnpm reach` runs from the India server; the 30-page cap

## Dependencies and follow-ups

none

## Execution metrics

Measured from local Claude Code transcripts. Only sessions that ran on exactly this ticket's git branch are attributed:

| Sessions | Completed | Cut off by a limit | Main turns | Reviews | Output tokens | Cache write | Cache read | Subagent cache read |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 2 | 1 | 0 | 46 | 1 | 30k | 210k | 3.7M | 296k |

Token counts are measured. They are not charges and not subscription quota.

Unknown attribution: 1 other session(s) mention this ticket without having run on its branch. They are not included above and are not guessed.

_Migrated from the former AUTOPILOT_LOG.md (kept in `archive/`). Wording is the original; only the layout changed._
