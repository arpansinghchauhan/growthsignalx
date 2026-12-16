# GSX-24 — Triage and extract

- Feature: Feature004
- Jira: GSX-24
- PR: #20
- Status: merged
- Date: 2026-12-16

## Implementation summary

`AI_CLIENT` (`AnthropicAiClient`, deterministic `MockAiClient` used when no key is set); `AiCallService` (zod validation, first try + 2 retries, then `AI_OUTPUT_INVALID`); `processing.triage` and `processing.extract` jobs with `TriageService` / `ExtractService`; `DocumentRenderedListener`; `RescueService`; prompts `triage_v1.md` and `extract_v1.md`; models `Record`, `RecordFieldEvidence`, `RecordSource` + migration `20261219000000_records_evidence`; `MODEL_TRIAGE` / `MODEL_EXTRACT` / `ANTHROPIC_API_KEY` config

Spec coverage: Feature004 §4 steps 2–3 and §7 met; criteria met: no field without page and quote, retry twice then `AI_OUTPUT_INVALID`, prompt/model/tokens on every item, rescue re-runs with the editor's label (service level). Not in this story: PII, dedupe, score, editionize, eval, endpoints ([status](../features/Feature004_IMPLEMENTATION_STATUS.md))

## Verification and tests

651 api unit tests passing (about 60 new), coverage 88.5% statements; typecheck, lint, prettier clean; no integration test for `RecordRepository.createDraft` (Jest cannot run Prisma, no integration DB step was added)

## Independent review

APPROVE; non-blocking: mock client in production (fixed: production now refuses to start without the key), draft records with zero evidence still carry model-written text (publish gate, Feature005), up to 30 page images per request may exceed API limits, PDF quotes are not machine-checked (ADR-0007: editor verifies), quotes/`eligibility` could hold personal data until GSX-25, token under-count after a transport error, non-atomic recordId guard, no tests for the Anthropic client or `createDraft`

## Decisions and deviations

Decisions: `zod` 3.25.76 added (spec names zod; not installed; pinned below the 3-day release hold); `Record` carries only identity, Hindi text, state and trust columns, structured values live as evidence rows (the opportunity columns come when a story needs them); suggested audiences and areas are stored as string arrays; pillar mapping benefit/price_change → money_benefit, opportunity/deadline → opportunity, rest → civic; a field is dropped, not the whole answer, when its quote, page (1..pageCount), type or date format is wrong, and for HTML its quote must appear in the page text; the whole answer is invalid (retried) only when the JSON shape is wrong or `titleHi` is empty or over 90 characters; the retry prompt tells the model what was rejected; model default `claude-haiku-5-5` (triage) and `claude-sonnet-5-5` (extract); triage sees the first 2 pages, extract all rendered pages; `promptVersion` and `model` are comma-joined across steps and tokens summed; an item ends `linked` after extract (the later steps of §4 will insert themselves), so a record can exist before the PII check; rescue accepts only `triaged_out` items and treats relevance `none` as `city`; no `temperature` (SDK 1.20 does not accept it); logs carry field names and reason codes, never values

Deviations: `Record` is a subset of the §3 table (see above); rescue has no HTTP endpoint yet; none against the ADRs

## Unresolved findings

the two prompts (`apps/api/prompts/`) and the model names before the eval; that a drafted record is not publishable before GSX-25 and Feature005's gate; set `ANTHROPIC_API_KEY` on a dev machine and run one document through

## Dependencies and follow-ups

none

## Execution metrics

Measured from local Claude Code transcripts, attributed by git branch or ticket mention (a slice can include side sessions):

| Sessions | Completed | Cut off by a limit | Main turns | Reviews | Output tokens | Cache write | Cache read | Subagent cache read |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 2 | 1 | 0 | 88 | 1 | 119k | 339k | 12.3M | 534k |

Token counts are measured. They are not charges and not subscription quota.

_Migrated from the former AUTOPILOT_LOG.md (kept in `archive/`). Wording is the original; only the layout changed._
