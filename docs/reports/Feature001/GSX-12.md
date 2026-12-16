# GSX-12 — LocaleFormatter and Hindi slug transliteration

- Feature: Feature001
- Jira: GSX-12
- PR: #5
- Status: merged
- Date: 2026-12-15

## Implementation summary

`LocaleFormatter` (rupees, Hindi dates, days left); `slugify` with a spellings list (`shared/utils/spellings.ts`); IST calendar-date helpers; `toNfc`. No endpoints, models or config

Spec coverage: both Feature001 §9 criteria for this issue (formatter examples, 5 slug examples). `TranslationService` is GSX-56

## Verification and tests

api 168, web 3, integration 4; new files 100% line coverage; CI green

## Independent review

BLOCK (common words and place names misspelled, both `ph`/`f` forms), fixed with tests; round 2 APPROVE; remaining non-blocking spellings moved to GSX-73

## Decisions and deviations

Decisions: slugs are Hinglish as people type it (`bharti`, `sarkari`, `yojana`), not scholarly transliteration, with an exceptions list for places and English loanwords; फ is `f` except a few words (फल, फूल, फिर); formatter is Hindi only; month names include `अक्टूबर` and `फ़रवरी`; amounts show paise only when there are any; `countdown` returns null after the deadline (closed wording is left to the page); IST is a fixed +05:30 and `TZ_DISPLAY` is not read; slugs are capped at 80 characters, uniqueness belongs to the record

Deviations: none

## Unresolved findings

the slug spellings, since published URLs depend on them (try your own titles); whether `lucknow` (not `lakhnau`) style is what you want for place names

## Dependencies and follow-ups

GSX-73

## Execution metrics

Measured from local Claude Code transcripts, attributed by git branch or ticket mention (a slice can include side sessions):

| Sessions | Completed | Cut off by a limit | Main turns | Reviews | Output tokens | Cache write | Cache read | Subagent cache read |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 0 | 25 | 1 | 39k | 161k | 3.4M | 888k |

Token counts are measured. They are not charges and not subscription quota.

_Migrated from the former AUTOPILOT_LOG.md (kept in `archive/`). Wording is the original; only the layout changed._
