# GSX-83 — Harden Kanpur HTML parsers and link handling (review follow-ups from GSX-20)

- Feature: Feature003
- Jira: GSX-83
- PR: pending (linked in the Jira comment)
- Status: in-review
- Date: 2026-12-17

## Implementation summary

- **Link guard (1):** `isCollectableLink` (`html-utils.ts`) always refuses `localhost` and private, loopback and link-local IP literals; with `allowedHosts` it also requires `https` and a listed host or subdomain. `HtmlListAdapter` applies it to every parsed item (option `allowedHosts`); `kanpur-adapters.ts` lists the hosts: district (`kanpurnagar.nic.in`, `cdn.s3waas.gov.in`), KMC, KDA.
- **District parser (2, 4):** a row whose File cell holds no document link is skipped (it no longer takes any link); the default column order is used only for a row with exactly five cells.
- **Dated links (3):** in a list item or paragraph holding several links, each link takes its own title and date (text back to the previous link) instead of the whole container; new fixture `kda_home/multi-link.html`.
- **Months (5):** `findDate` accepts whole month names and abbreviations only (`Decision`, `Marching` no longer read as December or March; `Sept` works).
- **Tests (6):** the weak `ADAPTERS` assertion is replaced by an exact match between Kanpur adapter keys and configured `html_list` sources; added tests for off-host, plain-http and private-address links, and a 503 on a later page.

Spec coverage: Feature003 §6 (Kanpur adapters); all six ticket items met.

## Verification and tests

Adapters suite: 72 tests pass. ESLint, Prettier and `tsc --noEmit` clean for the changed files (the untracked `zz.spec.ts` in the working tree is not part of this change and fails lint on its own).

## Independent review

See the PR review record (comment starting `REVIEW-RECORD`).

## Decisions and deviations

Decisions: the allowlist is per adapter in code (the adapter knows its CDN), not in `sources.yaml`; text after the last link of a multi-link item belongs to no link. Deviations: none.

## Unresolved findings

None. The allowlist is not applied to the UP/national adapters (out of this ticket's scope).

## Dependencies and follow-ups

Blocked by none.

## Execution metrics

`Not recorded`
