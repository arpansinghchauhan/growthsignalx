# ADR-0009: Multi-city from day one

- Status: Accepted
- Date: 2026-12-15

## Context
The service launches in Kanpur but will expand to other cities, starting in Uttar Pradesh. The brand, data model, routing and design must take a new city without code changes.

## Decision
1. **Brands are city-agnostic** (see ADR-0010 for the two brands). The city is shown next to the brand ("जानकार बनो · कानपुर", "GrowthSignal X · Kanpur"), never baked into the name.
2. **City is a first-class entity** (`City`: slug, names, state, centre point, status `live`/`coming_soon`).
3. **Scope of content:**
   - Sources and Areas belong to a city, or to no city (state-level or national sources such as UP Information Department, UPSSSC, RBI, PIB).
   - A Record is linked to one or more cities, or has scope `up_state`/`national`. State records appear in every live city of that state; national records appear in every city.
4. **Configuration per city:** `config/cities/<slug>/` holds `city.yaml`, `sources.yaml`, `areas.seed.csv` and `checklist.yaml`; `config/shared/` holds state/national sources and global settings. Adding a city means adding a folder (and an editor).
5. **Public URLs carry the city:** `/<city>/…` (e.g. `/kanpur/yojana`). Record pages are `/<city>/u/<slug>`, with the canonical URL on the record's primary city.
6. **Choosing a city on the public site** (no accounts in v1):
   1. A saved preference (cookie) wins.
   2. Otherwise, an approximate city from the visitor's IP is used to suggest the nearest live city. It is always shown as a suggestion with a "बदलें" (change) link.
   3. Otherwise, the city picker opens.
   - Browser GPS location is requested only when the visitor taps "मेरी लोकेशन से चुनें" (choose from my location). We never store the visitor's location, only the chosen city slugs.
7. **Several cities:** a visitor can follow more than one city in Settings. The "मेरे शहर" (my cities) dashboard combines them, and each city keeps its own dashboard.
8. **Editors are scoped to cities:** an editor can review and publish only for the cities assigned to them. Admins are global.

## Consequences
- Every query that lists records takes a city filter.
- Every new feature must state how it behaves per city.
