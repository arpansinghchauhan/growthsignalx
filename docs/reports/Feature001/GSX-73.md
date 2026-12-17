# GSX-73 — Slug spellings: more loanwords and Kanpur localities

- Feature: Feature001
- Jira: GSX-73
- PR: #29
- Status: in-review
- Date: 2026-12-17

## Implementation summary

- `spellings.ts`: added the loanwords from the GSX-12 review (home-guard, admit, result, free, machine, interview, apprentice, counselling, registry, subsidy, phone, smartphone, file, fund, toolkit, pump, drone, circle, rate, record, award, warden), the spelling `phool-bagh`, and the plural variants of योजना (योजनायें, योजनाये, योजनाए, योजनाएं all give `yojanayen`).
- `COMPOUND_ENDINGS` now includes नगर, so श्यामनगर gives `shyamnagar`, गोविंदनगर `govindnagar`; महानगर still gives `mahanagar`.
- `slugify` throws `RangeError` for a non-positive or non-integer `maxLength` instead of returning a cut slug.

Spec coverage: Feature001 §6 (shared utils) slug rules met. Not met: the Kanpur locality list could not be checked against `areas.seed.csv` because it is still empty.

## Verification and tests

`slug.spec.ts`: 60 tests pass (new cases for each word, localities, plurals, invalid maxLength). Lint, typecheck and format run before the PR.

## Independent review

See the PR review record.

## Decisions and deviations

Decisions: compound words stay joined without a hyphen (the existing rule for लोकसभा), so the nagar localities are `shyamnagar`, not `shyam-nagar`. `सर्किल रेट` is two words, so each word has its own entry. फूलबाग is `phool-bagh` as required by the ticket's pilot acceptance. Shyam Nagar and Govind Nagar are joined (`shyamnagar`, `govindnagar`), matching the existing compound rule; the owner should confirm this canonical choice. The areas seed is empty, so localities are unchecked against it. No stored slugs are rewritten.

Deviations: none.

## Unresolved findings

Locality spellings need an owner check against the filled areas seed before the first record is saved.

## Dependencies and follow-ups

none

## Execution metrics

Not recorded
