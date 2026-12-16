# GSX-25 — Personal-data detection and stripping

- Feature: Feature004
- Jira: GSX-25
- PR: #22
- Status: in-review
- Date: 2026-12-17

## Implementation summary

- `processing.pii` job (`PiiJob`, `PiiService`), queued by `RecordDraftedListener` when extract emits `processing.record.drafted`; emits `processing.pii.checked`.
- Pure detector `processing/pii/personal-data.ts`: Indian mobile numbers (+91/91/0 prefixes, grouped, Devanagari digits), Aadhaar-like twelve-digit numbers, house addresses (`House No.`, `H.No`, `मकान नं.`, `प्लॉट संख्या`, …) and any value the model listed; `redactText` replaces each with `[हटाया गया]`.
- Model-assisted step: prompt `pii_v1.md`, task `pii`, reads the page images (ADR-0005), answers `{containsPersonalData, personalValues[]}` (zod `piiSchema`, 3 attempts), model `MODEL_TRIAGE`.
- Strips every Record text column (title, summary, what-to-do, issuing body, tags, suggested audiences and areas), evidence quotes, and the intake `rawText`; an evidence row whose value is personal is deleted. Sets `Document.containsPersonalData` (`DocumentRepository.markContainsPersonalData`) and `Record.hasPersonalDataRisk`, in one transaction for the record side (`RecordRepository.applyPii`).
- Fails closed: invalid model answer after retries sets both flags and still applies regex stripping; a transport error is rethrown for the queue retry and writes nothing; output that re-scans dirty throws instead of writing.

Spec coverage: Feature004 §4 step 4 and the PII acceptance criterion (documents with allottee lists set both flags; no extracted field or public text contains a name or phone from them) are met at service level with synthetic data. Not in this story: publish gate that requires the step to have run (Feature005), eval of `pii_v1` (GSX-28).

## Verification and tests

Unit tests (`pii/tests/personal-data.spec.ts`, `tests/pii.service.spec.ts`); full API unit suite 45 suites, 559 tests passing; typecheck, lint and prettier clean. Integration test `test/pii.int-spec.ts` covers persistence. All test data is synthetic.

## Independent review

PR: #22. First review (head `9607bad`): BLOCK on four High findings; the PR's CI had also failed at "Initialize containers" (Docker pull of postgres:18 refused: "authentication required"), so no application check ran. Workflow left unchanged. Fixes below, on this PR only.

1. Public URL: the extract step now stores an opaque slug `record-<id8>`; the pii step sets the readable slug from the stripped title for a never-published draft (opaque if the title changed), so existing unpublished drafts are remediated on re-run. Published slugs are never rewritten; one that already carries personal data makes the check incomplete (`published_slug_unsafe`).
2. Completion: new nullable `Record.piiCheckedAt` / `piiCheckedVersion` (migration `20261220000000_record_pii_check`, for owner review; not applied anywhere but the isolated test DB). Set only for a complete check: valid model schema (`personalValues` no longer defaults), every page image read, no contradiction. Otherwise stripping and flags are saved, the record stays unchecked, `PiiCheckedEvent` is not emitted, and the job throws so the queue retries. Feature005 §6 rule 3 and the GSX-31 acceptance now say a pending or failed check cannot be cleared via the risk flag.
3. Matching: numbers are scanned (also nested); listed values match across canonical equivalents (NFKD), case, punctuation, zero-width marks, word order, and multi-word values are also matched by words of 4+ letters. Not covered: transliteration between scripts; this stays with the editor review (flag always set when the model lists values) and the GSX-28 evaluation.
4. Persistence: `applyPii` is one transaction (record text, evidence, document flag, intake item, completion marker); risk is monotonic. New `test/pii.int-spec.ts` runs the real service on the isolated test database: success, incomplete, retry, monotonic risk, atomic rollback.

Second review (head `58d1bdb`): two blockers, fixed. (a) Stale snapshot: `applyPii` now takes the analysed `version`, lifecycle and publication state and updates the record with those as the `where`, first in the transaction; a mismatch throws `PiiStaleSnapshotError` with nothing written or certified, and the queue retries on a fresh read (integration test: version bumped, and record published, during the model call). Feature005 §6 now requires edits to bump `version` atomically. (b) Incomplete analysis: a true flag with no listed values is always incomplete, even when a phone is found; an incomplete check keeps an opaque slug (readable only after a complete check; published URLs immutable); an answer stopped at `max_tokens` is rejected (`AiResponse.stopReason`, set by the Anthropic client).

Non-blocking: `MockAiClient` answers the `pii` task deterministically.

## Decisions and deviations

Decisions: the model only reads and lists values, the stripping is deterministic code, so a hallucinated "clean" answer cannot leak a value the regexes catch; flags only go up so a re-run never clears them; a value-bearing evidence row is deleted rather than masked (a masked value is meaningless and ADR-0007 wants real values); landlines and e-mail are not treated as personal (offices publish them); official mobile numbers are stripped too (fail-safe); `MODEL_TRIAGE` is reused for the check, no new config key; the record exists in draft with unstripped text until the job runs.

Deviations: none against the spec or ADRs.

## Unresolved findings

1. Window between `createDraft` and `processing.pii` where a draft holds unstripped text: Feature005's publish gate (updated) requires `piiCheckedVersion = version`; GSX-31 must implement it. 2. `pii_v1` and the model choice are unevaluated on real scans. 3. Over-redaction of plain 12-digit numbers and official mobiles.

## Dependencies and follow-ups

Blocked by GSX-24 (done). Follow-ups to propose: publish-gate check for `PiiCheckedEvent` in Feature005; add `pii_v1` to the eval (GSX-28).

## Execution metrics

Not recorded
