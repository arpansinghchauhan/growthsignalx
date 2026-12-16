# GSX-25 — Personal-data detection and stripping

- Feature: Feature004
- Jira: GSX-25
- PR: #TBD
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

41 new unit tests (`pii/tests/personal-data.spec.ts`, `tests/pii.service.spec.ts`); full API unit suite 45 suites, 559 tests passing; typecheck, lint and prettier clean. No integration test: Jest cannot run Prisma, so `applyPii` is not exercised against a database. All test data is synthetic.

## Independent review

PR: see header. The verdict is the PR comment starting `REVIEW-RECORD`.

## Decisions and deviations

Decisions: the model only reads and lists values, the stripping is deterministic code, so a hallucinated "clean" answer cannot leak a value the regexes catch; flags only go up so a re-run never clears them; a value-bearing evidence row is deleted rather than masked (a masked value is meaningless and ADR-0007 wants real values); landlines and e-mail are not treated as personal (offices publish them); official mobile numbers are stripped too (fail-safe); `MODEL_TRIAGE` is reused for the check, no new config key; the record exists in draft with unstripped text until the job runs.

Deviations: none against the spec or ADRs.

## Unresolved findings

1. Window between `createDraft` and `processing.pii` where a draft holds unstripped text: Feature005's publish gate must require the pii step to have run. 2. `pii_v1` and the model choice are unevaluated on real scans. 3. Over-redaction of plain 12-digit numbers and official mobiles.

## Dependencies and follow-ups

Blocked by GSX-24 (done). Follow-ups to propose: publish-gate check for `PiiCheckedEvent` in Feature005; add `pii_v1` to the eval (GSX-28).

## Execution metrics

Not recorded
