# GSX-28 — Extraction eval harness

- Feature: Feature004
- Jira: GSX-28
- PR: #TBD
- Status: in-review
- Date: 2026-12-17

## Implementation summary

- `pnpm eval` (`apps/api/src/scripts/eval.ts`) loads `eval/expected/*.json` and page images from `eval/documents/<id>/`, runs triage then extract through the same prompts, schemas and `cleanFields` as the pipeline (no database), and writes `EVAL_REPORT.md`.
- `modules/processing/eval/`: `eval-score.ts` (per-field accuracy, `lastDate`, key fields, fields without quote, PII recall, tokens, cost, projection at 100 documents/day, set-shape check), `eval-report.ts`, `eval-runner.ts`, `eval-types.ts`.
- `eval/README.md` documents the label format and the set the spec needs.

Spec coverage: Feature004 §8 harness and report. Not met: the 20-document labelled set and a real-model run; the acceptance criterion is met only as a reported gap (see status.md).

## Verification and tests

7 new unit tests (`tests/eval.spec.ts`); typecheck, lint and prettier clean.

## Independent review

See the PR (REVIEW-RECORD comment).

## Decisions and deviations

Decisions: a mock run is labelled as such in the report; a target that cannot be measured (no PII flag, no data) shows "not measured", never met; prices come from `EVAL_PRICE_*` env vars read in the script, not hard-coded; `EVAL_REPORT.md` is written to the repo root and not committed.

Deviations: none.

## Unresolved findings

1. The labelled set needs real documents and hand labels (owner task) and a real API key to produce real numbers.
2. PII recall needs a pipeline personal-data flag; `readPiiFlag` is the hook.

## Dependencies and follow-ups

Blocked-by GSX-24 (done). Owner: supply the 20 documents and labels.

## Execution metrics

Not recorded
