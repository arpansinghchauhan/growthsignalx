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

Measured on the branch merged with `main` at fca8821 (`pnpm --filter api exec jest`): `slug.spec.ts` has **71** passing tests (the earlier figure of 60 was from before the phool-bagh fix and the missing loanword cases were added; Jira's 71 is correct), and `src/shared/utils` has 2 suites with 79 passing tests. New cases cover each word, localities, plurals, compounds and invalid `maxLength`. Lint, typecheck and format are recorded in the PR.

## Independent review

See the PR review record.

## Decisions and deviations

Decisions: compound words stay joined without a hyphen (the existing rule for लोकसभा), so the nagar localities are `shyamnagar`, not `shyam-nagar`. `सर्किल रेट` is two words, so each word has its own entry. फूलबाग is `phool-bagh` as required by the ticket's pilot acceptance. Shyam Nagar and Govind Nagar are joined (`shyamnagar`, `govindnagar`), matching the existing compound rule; the owner should confirm this canonical choice. The areas seed is empty, so localities are unchecked against it. No stored slugs are rewritten.

Deviations: none.

## Unresolved findings

Owner decision (GSX-73 Jira comment 10141, 21 Dec 2026): `shyamnagar` (श्यामनगर) and `govindnagar` (गोविंदनगर) are the canonical spellings; existing URLs and stored slugs are preserved and the existing mappings and tests are kept. No locality seed data was invented and no stored slug was rewritten. Still open: the locality list cannot be checked against `areas.seed.csv`, which is still empty, so every later seed must be validated against these spellings when it is filled.

## Dependencies and follow-ups

none

## Execution metrics

Not recorded
