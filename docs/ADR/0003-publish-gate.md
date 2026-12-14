# ADR-0003: Official sources only, human-verified, enforced at the API

- Status: Accepted
- Date: 2026-12-15

## Context
Trust is the product. A wrong or unsourced fact harms readers and the brand.

## Decision
A record can move to `approved`/`published` only when **all** of the following hold:
1. At least one Tier A (official document) or Tier B (official account) source is attached.
2. Every required field for its content type has evidence (document, page, quote) and is marked verified by an editor.
3. Its personal-data risk is cleared.
4. It is not tagged `election` while `ELECTION_SILENCE` is on.

These checks live in one service (the publish gate) and are enforced by the API. The UI only reflects them.

## Consequences
- Tier C items (newspapers, aggregators, tips) can start a record but can never be the cited source.
- Publishing takes an editor's time; this is intended.
