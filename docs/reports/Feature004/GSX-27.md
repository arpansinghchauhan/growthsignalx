# GSX-27 — Editionize step: per-edition relevance and drafted copy

- Feature: Feature004
- Jira: GSX-27
- PR: #42
- Status: in-review
- Date: 2026-12-22

## Implementation summary

- `processing.editionize` job, queued when a record is scored (so only checked, deduplicated records reach it).
- For each live edition, plus those in `EDITIONIZE_DRAFT_EDITIONS`, the model suggests `fits` with a reason and drafts a `RecordEditionCopy` in the edition's voice and language (`MODEL_EXTRACT`, prompt `editionize_v1.md`).
- Code keeps a sentence only if it names existing evidence fields, every number and month in it is in those fields (decimals whole, date parts not reusable) and it holds no personal data. Banned words are rewritten once, then flagged.
- `buy` added to the GrowthSignal X banned words (ADR-0010 lists it; the config did not).

Spec coverage: Feature004 §4 step 6a and the editionize acceptance criterion in §12, with mocked model fixtures. The schema part of this issue is in [GSX-27-schema.md](GSX-27-schema.md).

## Verification and tests

Full unit suite: 1059 passed, 1 skipped. Integration (`editionize`, `entrypoints`, `schema-constraints`, `pii`): 44 passed on a throwaway local PostgreSQL 18. Lint, typecheck, format clean. CI result: see the PR. No real model call was made.

## Independent review

See the `REVIEW-RECORD` comment on the PR.

## Decisions and deviations

Decisions:
- GrowthSignal X drafting is off by default and switched on with `EDITIONIZE_DRAFT_EDITIONS=growthsignalx`.
- Sentence references are checked, not stored: `RecordEditionCopy` has no column for them.
- A flag is written at the start of `fitReason` (`CHECK (…)`): there is no flag column.
- The pipeline never replaces a copy that is not a draft or that has `updatedBy` set. Feature005 edits must therefore set `updatedBy`.
- Token counts per edition are logged; there is no column for them on the copy.

Deviations: none.

## Unresolved findings

- The evidence check is structural (field names and numbers). It cannot prove a sentence says only what the quote says; the editor's review remains the control.
- Feature005's publish gate must run the banned-words check again on the final copy.
- The personal-data step does not strip or invalidate `RecordEditionCopy` rows. Nothing publishes copies yet; Feature005's publish gate must require a current certificate and re-check the copy text.
- A re-score that arrives while the editionize job is finishing is dropped (same job key), leaving drafts from the earlier version.

## Dependencies and follow-ups

GSX-24 (done). Follow-up for the owner to consider: a column for per-sentence evidence references if the review UI should show them.

## Execution metrics

Not recorded
