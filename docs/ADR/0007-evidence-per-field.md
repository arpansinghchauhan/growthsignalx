# ADR-0007: Every extracted fact carries evidence

- Status: Accepted
- Date: 2026-12-15

## Decision
- Extraction returns `{ value, pageNumber, quote }` for every field.
- A field without a quote is discarded, never guessed.
- Editors verify field by field against the highlighted quote.
- Editor edits also require evidence.

## Consequences
- Fast, reliable verification.
- A clear audit trail for every public fact.
