# Feature011 — "मैं क्या कर सकता हूँ" / "Get involved"

- **Status:** Planned (v1.1, right after launch)
- **Last Updated:** 2026-12-15
- **Depends on:** Feature003–006 (sources, extraction, review, public site); Feature008 for the GrowthSignal X page
- **Decision record:** ADR-0014 (participation content rules)

## 1. Summary
A section that shows residents **where they can take part**: official drives, camps, volunteering, public consultations and civic initiatives in their city, with exactly what to do, when, where and who runs it. It turns readers into participants.

- Jaankar Bano: **"मैं क्या कर सकता हूँ"** at `/[city]/yogdan`
- GrowthSignal X: **"Get involved"** at `/[city]/get-involved`, leading with public consultations ("have your say") and civic initiatives

## 2. What it lists (content type `participation`)
| Kind (`participationKind`) | Examples | Typical official source |
|---|---|---|
| `volunteer_drive` | cleanliness drives, tree plantation, Swachh Survekshan activities | Nagar Nigam, district administration, MY Bharat |
| `camp` | blood donation, health and Ayushman card camps, Aadhaar/document camps (volunteer roles, or attend-and-benefit) | district health department, e-RaktKosh blood banks, CSC |
| `public_consultation` | objections and suggestions on a master plan or draft rules, ward-level Jan Sunwai, budget suggestions | KDA, Nagar Nigam, state departments, MyGov |
| `civic_program` | NSS/NCC/Nehru Yuva Kendra (MY Bharat) programmes, school and college outreach, road-safety week, disaster-preparedness training | MY Bharat, education and transport departments |
| `awareness_drive` | official awareness campaigns, including the Election Commission's non-partisan voter registration drives (SVEEP) | Election Commission, departments |
| `community_initiative` | initiatives run by registered NGOs or RWAs (**only after verification**, ADR-0014) | the organisation, confirmed by the editor |

## 3. Rules (ADR-0014)
- **Organisers:** government bodies, public institutions and official programmes; registered NGOs and RWAs only after editor verification (registration number seen, Tier D phone confirmation logged).
- **Never listed:** political party or candidate events, religious events, events collecting money or donations, paid "volunteering", private commercial events, or any request for personal data beyond the official form.
- `awareness_drive` items about voting are tagged `election` and follow `ELECTION_SILENCE`.
- Contact details shown are official contacts only, never a private person's phone.
- Same evidence and publish-gate rules as every record (ADR-0003, ADR-0007).

## 4. Data
- New content type `participation` with fields: `participationKind`, `organiser`, `whatYouDoHi`/`whatYouDoEn`, `startAt`, `endAt` or `lastDate`, `whereText` + `areas`, `howToJoin` (link or steps), `whoCanJoin`, `officialContact`, `isRecurring`.
- Required fields (add to `config/shared/required-fields.yaml`): `participation: [titleHi, organiser, whatYouDoHi, [startAt, lastDate], whereText, howToJoin, officialLink]`.
- Audiences and areas work as for other records. Availability: upcoming / today / closed, from the dates.
- Edition relevance (editionize): `participation` weight 1.0 for both editions; GrowthSignal X leads with `public_consultation` and `civic_program`.

## 5. Pages
- **List:** "इस हफ्ते" (this week) and "आगे" (upcoming), filters by kind, area and audience; each card: what you do, when, where, organiser, the "कैसे जुड़ें" (how to join) button.
- **Home:** a "मैं क्या कर सकता हूँ" strip (top 3 upcoming) on Jaankar Bano; "Have your say" strip on GrowthSignal X when a consultation is open.
- **Record page:** what you do, who can join, where and when (map link), how to join, organiser and official contact, source box; "मैंने भाग लिया" share line for WhatsApp.
- Navigation: in the "More" menu and on the home page; not a sixth bottom-nav item.

## 6. Sources to add (Feature003 registry)
MY Bharat (Kanpur events), MyGov (open consultations), Nagar Nigam drives and notices, district health department camps, e-RaktKosh camps for Kanpur, KDA public notices for objections, Election Commission (SVEEP) Uttar Pradesh. Check reachability and terms first; mark any that block automation as manual sources.

## 7. Acceptance criteria
- [ ] `participation` records go through extraction, review and the publish gate like other types; required fields enforced.
- [ ] The section lists only upcoming or open items; past items move to an archive automatically.
- [ ] Political, religious, fundraising and private commercial items are rejected at review with a reason (checklist + gate rule test).
- [ ] Community initiatives cannot publish without the verification fields (registration seen, confirmation logged).
- [ ] Election-tagged items disappear during `ELECTION_SILENCE`.
- [ ] Both editions show the section with their own wording and lead items; filters by kind, area and audience work.
- [ ] No private phone numbers or personal data on any page (rendered-HTML scan test).
