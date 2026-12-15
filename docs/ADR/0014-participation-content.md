# ADR-0014: Rules for "मैं क्या कर सकता हूँ / Get involved" (participation content)

- Status: Accepted
- Date: 2026-12-15

## Context
Feature011 lists places where residents can take part: drives, camps, consultations, programmes. Such listings can be misused for political mobilisation, religious events, donation scams or harvesting personal data, any of which would damage both brands' neutrality and trust.

## Decision
- Organisers: government bodies, public institutions and official programmes. Registered NGOs and RWAs only after editor verification (registration seen, Tier D confirmation logged).
- Never listed: political party or candidate events, religious events, events that collect money or donations, paid volunteering, private commercial events, or anything asking for personal data beyond an official form.
- Voting-related awareness drives are only the Election Commission's non-partisan ones, tagged `election`, and follow `ELECTION_SILENCE`.
- Only official contacts are shown. Evidence and publish-gate rules (ADR-0003, ADR-0007) apply in full.

## Consequences
The editor checklist gains a participation check, and the publish gate gains a rule for community initiatives. Some genuine community events will be left out; that is the price of neutrality.
