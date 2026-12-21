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

Unit tests (`pii/tests/personal-data.spec.ts`, `tests/pii.service.spec.ts`); full API unit suite (branch merged with `main` at fca8821) 70 suites, 1031 tests passing and 1 skipped; integration suite 9 suites, 19 tests passing (including pg-boss queue behaviour) on a disposable local PostgreSQL 18 cluster; typecheck, lint and prettier clean. Integration test `test/pii.int-spec.ts` covers persistence. All test data is synthetic.

## Independent review

PR: #22. First review (head `9607bad`): BLOCK on four High findings; the PR's CI had also failed at "Initialize containers" (Docker pull of postgres:18 refused: "authentication required"), so no application check ran. Workflow left unchanged. Fixes below, on this PR only.

1. Public URL: the extract step now stores an opaque slug `record-<id8>`; the pii step sets the readable slug from the stripped title for a never-published draft (opaque if the title changed), so existing unpublished drafts are remediated on re-run. Published slugs are never rewritten; one that already carries personal data makes the check incomplete (`published_slug_unsafe`).
2. Completion: new nullable `Record.piiCheckedAt` / `piiCheckedVersion` (migration `20261220000000_record_pii_check`, for owner review; not applied anywhere but the isolated test DB). Set only for a complete check: valid model schema (`personalValues` no longer defaults), every page image read, no contradiction. Otherwise stripping and flags are saved, the record stays unchecked, `PiiCheckedEvent` is not emitted, and the job throws so the queue retries. Feature005 §6 rule 3 and the GSX-31 acceptance now say a pending or failed check cannot be cleared via the risk flag.
3. Matching: numbers are scanned (also nested); listed values match across canonical equivalents (NFKD), case, punctuation, zero-width marks, word order, and multi-word values are also matched by words of 4+ letters. Not covered: transliteration between scripts; this stays with the editor review (flag always set when the model lists values) and the GSX-28 evaluation.
4. Persistence: `applyPii` is one transaction (record text, evidence, document flag, intake item, completion marker); risk is monotonic. New `test/pii.int-spec.ts` runs the real service on the isolated test database: success, incomplete, retry, monotonic risk, atomic rollback.

Second review (head `58d1bdb`): two blockers, fixed. (a) Stale snapshot: `applyPii` now takes the analysed `version`, lifecycle and publication state and updates the record with those as the `where`, first in the transaction; a mismatch throws `PiiStaleSnapshotError` with nothing written or certified, and the queue retries on a fresh read (integration test: version bumped, and record published, during the model call). Feature005 §6 now requires edits to bump `version` atomically. (b) Incomplete analysis: a true flag with no listed values is always incomplete, even when a phone is found; an incomplete check keeps an opaque slug (readable only after a complete check; published URLs immutable); an answer stopped at `max_tokens` is rejected (`AiResponse.stopReason`, set by the Anthropic client).

Non-blocking: `MockAiClient` answers the `pii` task deterministically.


Third review (head `f5698d1`, BLOCK) and the integration with `main` (GSX-26 dedupe/score), corrected on the existing branch:

1. **Wiring (neither side chosen wholesale).** `RecordDraftedListener` queues `processing.pii` only; the `processing.pii.checked` event (emitted only after a COMPLETE, certified check) queues `processing.dedupe`. `DedupeService.run` also refuses any record whose `piiCheckedVersion` is not its current `version` (never checked, failed, incomplete or stale), so a direct enqueue cannot bypass the gate. Score is reached only through dedupe.
2. **Merge invalidation and re-check.** `RecordPipelineRepository.mergeDuplicate` now moves the survivor's `version`, clears its certificate and carries the duplicate's `hasPersonalDataRisk` across (risk only goes up), in the same transaction as the evidence copy and the intake repoint. `DedupeJob` then queues a re-check instead of scoring. `PiiService.run` checks the WHOLE record: it reads every intake item that points at it (so every source document of a merged record), strips with the union of the listed values, flags all of those documents, and certifies only when every document was read completely. A published record keeps its URL (slug rewrite stays draft-only). NOTE: the claim made here earlier that published evidence reaches an editor through an existing pending-correction path was wrong; see the fourth review below.
3. **Concurrency.** `applyPii` is a compare-and-set on `version`/lifecycle/publication that ALSO advances `version` and certifies at the new version, so two checks that read the same version cannot both write, an interleaved merge or edit (anything that moves `version`) makes the certificate stale, and a stale analysis is refused with `PiiStaleSnapshotError` (the queue retries on fresh data). An incomplete retry saves only stripped text and flags and never certifies. Note for GSX-31/Feature005: every editor write to a record (including evidence edits) must also advance `version`, otherwise it cannot invalidate a certificate.
4. **Rollback regression.** `test/pii.int-spec.ts` now supplies the genuine `expected` snapshot and a missing intake item as the LAST write, asserts the failure is that late not-found error (not a stale snapshot or a missing argument), and asserts the earlier writes rolled back (title, evidence, version, flags, certificate unchanged).
5. **Tests added.** Unit: dedupe refuses uncertified or stale records; the job re-checks a merged survivor and never scores it; the listener sends drafted to pii only and only `pii.checked` to dedupe; multi-document check strips the union and is never certified if any document is incomplete. Integration (disposable local PostgreSQL 18 cluster, synthetic data): the combined drafted-to-dedupe path with a pending and an incomplete check that never advance, a merge that invalidates the survivor, carries risk and re-checks both documents before the survivor can advance, a two-way race with exactly one winner, and a certificate going stale after any later change.

Real model recall is still unmeasured (GSX-28 needs the labelled set and a key). No public release until GSX-28 and the server-side publication gate (GSX-31) are validated. The migration `20261220000000_record_pii_check` is unchanged by this correction, still needs explicit owner approval, and was applied only to a throw-away local database for the tests.


Fourth review (head `13ed229`, BLOCK), corrected on the same branch (base `main` at 28f3657):

1. **Per-document check.** A document whose model answer says personal data is present but lists no values is incomplete ON ITS OWN (`model_flagged_without_values`); another document that lists names can no longer mask it. The record is flagged, not certified, and no `processing.pii.checked` is emitted. Integration test on the real database.
2. **Published evidence.** `mergeDuplicate` never replaces the live evidence of a published target (lifecycle `published` or a `publishedAt`). It returns `pendingCorrection: true`, leaves the duplicate's evidence on the soft-deleted duplicate (not applied, not lost), and `RecordDedupedEvent` carries `pendingCorrection` and `supersededRecordId`. **Known gap:** there is no pending-edit store yet, so Feature005's editor flow must read the superseded record's evidence; routing it into a real pending edit and a public Correction belongs to GSX-31/Feature005 and needs that design (and possibly a migration, which is not made here). An unpublished target still takes the correction, unverified.
3. **Transaction boundaries.** `mergeDuplicate` claims the duplicate (live, certified at the version dedupe read) and the target (version, lifecycle, publication unchanged) with compare-and-set inside the transaction before writing anything; either claim failing throws `PipelineStaleError` and rolls everything back. `saveScore` writes only if the record is live and certified at the version it was scored at, and `ScoreService` emits `processing.record.scored` only when the write happened; an uncertified record is not scored at all. The nightly pass now refreshes AVAILABILITY only (it needs no certificate, writes nothing else and emits nothing), so unchecked records still close on time but can never be scored by it.
4. **Recoverable, version-aware re-check.** `PiiJob` takes an optional `recordVersion` that is part of its idempotency key (`<item>:pii:v<version>`), so a check for a new version is never suppressed by older work still queued or running; the older one fails its compare-and-set and retries. `DedupeService.run` returns `{recordId, merged, version}`. Because the duplicate is soft-deleted in the merge transaction, a failed enqueue cannot be repeated by retrying the dedupe job; a new `PiiRecheckSweeperService` (every 10 minutes, 15-minute grace) finds live records with no current certificate (never queued, or the queue gave up) and queues their check at their current version. (Superseded by the fifth review: markers are now per record version and bounded.) Integration test: the dedupe job's enqueue fails after the merge, a retry finds nothing, the sweep query finds the survivor and its re-check re-certifies it.
5. **Full source coverage.** The check also reads documents reachable only through `RecordSource` or evidence rows that no intake item links to, flags them, and fails closed if one cannot be found. Integration test with an orphan document.

Tests: unit (full API) and integration results are in the PR; all on the disposable local PostgreSQL 18 with synthetic data. (The pg-boss behaviour left unproved here is covered in the fifth review below.)


Fifth review (head `0f6205d`, BLOCK), corrected on the same branch (base `main` at 28f3657, no schema change, no new migration):

1. **Published or ever-published targets are never rewritten by the re-check.** `PiiService.run` marks a record with `publishedAt` or lifecycle `published` as content-frozen: `applyPii` then writes no text, evidence or slug (only flags, risk and the private intake text). If the check would have changed any public text or evidence (for example incoming source names that overlap published evidence) the check fails closed with `published_content_needs_review`: terminal at once, record uncertified and flagged, no `processing.pii.checked`, so dedupe, score and publication are blocked. Public state is untouched; an editor decides in GSX-31/Feature005. A published record with nothing to change is certified normally. Integration test: the full path merge (dedupe job) → queued re-check for the new version → re-check, with incoming names overlapping public evidence, proves the public text, evidence, slug and publication state are identical before and after.
2. **Durable association.** For any merge into a published or ever-published target `mergeDuplicate` writes an `AuditLog` row in the same transaction (`record.merge.pending_correction` or `record.merge.into_published`, entity = the target, `after.supersededRecordId`, `after.correctionNotApplied`), in addition to the event. The superseded record keeps its own evidence (soft-deleted). `AuditLog` is an existing table: no schema decision was made. The editor flow that reads these rows and applies, rejects or republishes a correction is GSX-31/Feature005 work and still has to be built.
3. **No repeated model calls.** `PiiService.run(intakeItemId, recordVersion?)` returns before any model call when the record is already certified at its current version, or when the job was queued for an older version (the current version has its own check); `PiiJob.handle` passes the version through. Integration test: zero model calls and no version change for certified and obsolete work.
4. **Bounded, durable, version-aware outcomes.** The outcome of a check that did not certify is stored on the intake items as `pii_incomplete|pii_failed:<reason>#<attempts>@v<version>` (`pii/pii-marker.ts`, existing `IntakeItem.error` column). An incomplete run no longer moves the record version (only a complete one does), so attempts at one version are counted; a marker for an earlier version is history and never blocks a later one. At `PII_MAX_ATTEMPTS` (3) the record is terminal at that version; published-content and unsafe-slug outcomes, and a missing source document, are terminal at once and durable. An exception before anything is saved (model transport error) is counted by `PiiService.recordFailure` and the job stops retrying at the bound; a stale snapshot is contention and is retried without counting. `findUncertified` honours the markers at the current version only, leaves a record alone for the grace period after an attempt, and orders by the oldest attempt, so a failing record cannot starve others. Integration tests: history at an earlier version does not block, a terminal marker at the current version does and a later version releases it, recent attempts back off, three model-down attempts then stop with the record untouched.
5. **Real queue behaviour (disposable test database, pg-boss).** `test/pii-queue.int-spec.ts`: a check for version 2 is queued while version 1 is still running, the same version is refused; a job that always fails stops after 3 runs (not the queue's 6); the sweeper queues a stuck record once and a second pass queues nothing.

Not done here, by design: no pending-edit store or editor flow (GSX-31/Feature005; proposing one needs an owner decision and possibly a migration), no change to the existing PR migration, no live resources.

## Decisions and deviations

Decisions: the model only reads and lists values, the stripping is deterministic code, so a hallucinated "clean" answer cannot leak a value the regexes catch; flags only go up so a re-run never clears them; a value-bearing evidence row is deleted rather than masked (a masked value is meaningless and ADR-0007 wants real values); landlines and e-mail are not treated as personal (offices publish them); official mobile numbers are stripped too (fail-safe); `MODEL_TRIAGE` is reused for the check, no new config key; the record exists in draft with unstripped text until the job runs.

Deviations: none against the spec or ADRs.

## Unresolved findings

1. Window between `createDraft` and `processing.pii` where a draft holds unstripped text: Feature005's publish gate (updated) requires `piiCheckedVersion = version`; GSX-31 must implement it. 2. `pii_v1` and the model choice are unevaluated on real scans. 3. Over-redaction of plain 12-digit numbers and official mobiles.

## Dependencies and follow-ups

Blocked by GSX-24 (done). Follow-ups to propose: publish-gate check for `PiiCheckedEvent` in Feature005; add `pii_v1` to the eval (GSX-28).

## Execution metrics

Not recorded
