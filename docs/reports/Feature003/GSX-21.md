# GSX-21 — UP state and national parsers

- Feature: Feature003
- Jira: GSX-21
- PR: #16 (the log recorded "#20"; the PR number above comes from the git history)
- Status: merged
- Date: 2026-12-17

## Implementation summary

`parseNoticeBoard` (UPSSSC, UPPSC; `extra.visibleUpto`), `parseMsmeSchemes`, `RssAdapter`/`parseRssFeed` (RSS 2.0 and Atom, several feeds per source), `pibAdapter`/`parsePibFeedLinks`, `upNationalAdapters()` wired into `FetchingModule`; cabinet, CM press and UPBOCW reuse the dated-links parser

Spec coverage: Feature003 §6 UP and national rows; §11 parser fixtures (11 of 11) and `listingExtra` criteria met ([status](../features/Feature003_IMPLEMENTATION_STATUS.md))

## Verification and tests

18 new; api collection suite 133 passing; typecheck, lint, prettier clean

## Independent review

pending

## Decisions and deviations

Decisions: cabinet, CM press and UPBOCW use the existing dated-links parser (pages are lists of dated PDF links); feed dates are converted to the IST calendar date; one failing feed does not hide the others, all failing raises the first error; PIB's index page is read for `RssMain.aspx` links and the national and Lucknow feeds are chosen by link text; MSME scheme pages are `refetch` items; only page 1 of cabinet and CM press is read

Deviations: none

## Unresolved findings

the PIB feed selection and the MSME scheme matching against live pages once `pnpm reach` runs; hand-written fixtures

## Dependencies and follow-ups

none

## Execution metrics

Measured from local Claude Code transcripts, attributed by git branch or ticket mention (a slice can include side sessions):

| Sessions | Completed | Cut off by a limit | Main turns | Reviews | Output tokens | Cache write | Cache read | Subagent cache read |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 0 | 34 | 1 | 23k | 131k | 3.7M | 181k |

Token counts are measured. They are not charges and not subscription quota.

_Migrated from the former AUTOPILOT_LOG.md (kept in `archive/`). Wording is the original; only the layout changed._
