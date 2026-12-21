# GSX-28 — Extraction eval harness

- Feature: Feature004
- Jira: GSX-28
- PR: #27
- Status: in-review
- Date: 2026-12-17

## Implementation summary

- `pnpm eval` (`apps/api/src/scripts/eval.ts`) loads `eval/expected/*.json` and page images from `eval/documents/<id>/`, runs triage then extract through the same prompts, schemas and `cleanFields` as the pipeline (no database), and writes `EVAL_REPORT.md`.
- `modules/processing/eval/`: `eval-score.ts` (per-field accuracy, `lastDate`, key fields, fields without quote, PII recall, tokens, cost, projection at 100 documents/day, set-shape check), `eval-report.ts`, `eval-runner.ts`, `eval-types.ts`.
- `eval/README.md` documents the label format and the set the spec needs.

Review corrections (independent review of PR #27, 21 Dec 2026):
- A case with no page images is `invalid` (the pipeline's `no_pages`) and never reaches the model; a schema-failed answer is `schema_failed`, not a triage decision; `localRelevance` `none` is triaged out exactly like `TriageService`.
- Page limits come from the pipeline: triage sees `TRIAGE_PAGES` (2, was 3) and extraction at most `renderMaxPages`; the script reads model names and `RENDER_MAX_PAGES` from `loadProcessing` (now exported) instead of a second copy of the defaults.
- "Fields without a quote" is judged on fields that would be **stored** without a quote; candidates `cleanFields` drops for lacking one are reported separately as informational.
- Qualification: a target can be reported met only for a real run on a complete set (20 documents, 5 DevLys, 3 named lists) in which every case reached extraction. An empty, mock, partial or failed run shows `not measured`/`MISSED`, never a pass, and the report lists why it is not qualified.
- PII: `readPiiFlag` remains a hook. PII recall is `not measured` in a mock run and until the GSX-25 privacy stage (PR #22) is integrated; a flag alone would not prove redaction, so the real evaluation must check the stored fields.

Spec coverage: Feature004 §8 harness and report. Not met: the 20-document labelled set and a real-model run; the acceptance criterion is met only as a reported gap (see status.md).

## Verification and tests

`tests/eval.spec.ts`: 31 tests pass (21 after the first review, 7 originally), covering qualification (empty, mock, incomplete set, triaged-out, invalid, schema-failed, missing case), dropped versus stored unquoted fields, `localRelevance` none, missing images, schema failure and the page limits. Branch merged with `main` at fca8821: apps/api full suite, typecheck, eslint and prettier are clean (see the PR for CI).

## Independent review

Second review (head `ce3ef88`), corrections made on the same branch:

1. **Mock is the default.** `pnpm eval` (`src/scripts/eval.ts`, `eval/eval-mode.ts`) uses the mock even when `ANTHROPIC_API_KEY` is configured. A real (paid) run needs `--real`, `EVAL_REAL_AUTHORIZATION` (the reference of the owner's separate data and spend approval) and the key; without them it stops before any client is built. The paid client is constructed only for a real decision. No paid call was made.
2. **Unique, valid IDs and coverage.** A repeated case id, an empty id, an unknown content type or a case with no expected fields is reported and not scored, so one document can no longer satisfy the 20 / 5 DevLys / 3 named-list shape. A result id that appears twice is unusable, and a result with no labelled case is reported. All of this disqualifies the run.
3. **Expected type versus triage.** The runner records triage's label; if it is a content type other than the labelled one the case is `wrong_type` and extraction is skipped. The scorer also treats an extracted result whose label differs as `wrong_type`, never a hit.

Real PII flag and redaction evaluation remains unmeasured; nothing here claims PII acceptance.

See the PR (REVIEW-RECORD comment).

## Decisions and deviations

Decisions: a mock run is labelled as such in the report; a target that cannot be measured (no PII flag, no data) shows "not measured", never met; prices come from `EVAL_PRICE_*` env vars read in the script, not hard-coded; `EVAL_REPORT.md` is written to the repo root and not committed.

Deviations: none.

## Unresolved findings

1. The labelled set needs real documents and hand labels (owner task) and a real API key to produce real numbers.
2. PII recall is not measured: it needs the GSX-25 privacy stage (PR #22) and a check that stored fields are redacted, not only flagged. This PR makes no PII-recall or acceptance claim.
3. Acceptance criteria not met and reported as gaps: no 20-document labelled set, no real-model run, PII recall unmeasured. The harness can merge as infrastructure; real-data acceptance remains separate.
4. `package.json` and `apps/api/package.json` gain only `eval` script entries; these are protected paths and need explicit owner authorization to merge.

## Dependencies and follow-ups

Blocked-by GSX-24 (done). Owner: supply the 20 documents and labels.

## Execution metrics

Not recorded
