# Slack loop test — the channel hears it, the boardroom acts on it

*Brief. Written with Nicolas, 23 Nov 2026. Purpose: prove the Longbow loop end to end on Vercel eve, over Slack, on fake data, before the Vercel X deadline (Sun 29 Nov, 11:59 p.m. PT). The same run is the eve two-week test from `longbow-mvp-and-stack-proposal.md` §4.4, started early.*

*Updated 24 Nov 2026 (Nicolas): the plan is built on screen first (step 0), because signals are only actionable on a Territory Plan; new tests G (the plan at the centre), I (inference) and P (learning capture), from the inference manual. Background: the Docs artifact "Inference for Longbow — Summary & Practical Manual" and the learning-loop sheet.*

*Updated 24 Nov 2026, evening (Nicolas): tests A8 (listed, not filed) and A9 (a typed rule becomes a code gate), and the run-summary line at the top of the Monday brief. Prompted by a "meeting brain" post: route every item to its owner's file, list what fits nowhere instead of misfiling it, hold follow-ups until a person says yes — with the difference that in Longbow a rule is enforced in code, not only re-read by the model.*

*Updated 24 Nov 2026, later (Nicolas): two mocks added — **ask the plan** (A10) and **rep coaching from the best-practice library** (A11). Coaching, not monitoring: the rep gets advice in his own briefing, nobody gets a score of him. Both are mocked here on seeded data; the real features are queue rows F-049 (widened) and F-055.*

*Updated 25 Nov 2026 (Nicolas, by voice): **§4b and tests U1–U4 — how a signal travels up.** A single comment never moves; it moves only when several different outlets say the same thing **and** it lands on a gap of the plan's target; at each level it is grouped one level wider. A second wholesaler is seeded so the distributor's view is a real sum across wholesalers. Diagram and examples: Docs artifact "Longbow — how signals go up the channel (Vercel X)".*

*Updated 27 Nov 2026 (Nicolas): **English only**, for every persona (A5 and I3 adjusted). Six agents. Tasks: `longbow-vx-board-tasks.md`. Voice-to-text: `longbow-vercel-x-prototype-spec.md` §5.*

**Status:** the *want* and the pass criteria. Build choices are for the builder (Claude Code / technical co-founder), within the rules below.

---

## 1. What we are proving

One sentence, shown live in under two minutes:

> **What the channel hears flows up; actions flow down.**

The owner builds the Territory Plan from the market and approves it. A rep's voice note from an outlet then becomes a confirmed signal placed on one of the plan's gaps, three signals from three outlets become a pattern on that gap, the pattern triggers a proposed action, the owner approves it in Slack, and the answer lands in the rep's next briefing — together with a coaching line from the best-practice library.

Slack replaces WhatsApp for this test only. eve serves the same agent on WhatsApp later without a rebuild.

## 2. Rules that hold in the test (from the decided stack)

- **eve runs the agents; Longbow keeps the knowledge.** Signals, patterns, plans, actions and traces live in our Postgres (Supabase). eve tools are thin calls to the Longbow API.
- **eve memory off.** No customer or persona data in eve's per-user memory.
- **Code counts, the model proposes, a person confirms.** The pattern threshold, counts, market size, gap split and every number are computed in code.
- **The plan comes first.** Every signal is placed on a gap of a Live plan (coverage, share or spec). A signal in a territory with no Live plan is stored but never routed.
- **One comment never moves; a pattern on the plan does** (§4b). A signal moves up a level only when (a) at least 3 distinct outlets say the same thing within 4 weeks **and** (b) it lands on a gap of the Live plan's target. Everything else stays at the level where it was heard.
- **Detail stays home, the sum goes up.** Each level sees its own outlets by name; the level above sees only its total; the brand sees only the territory total above the floor.
- **Nothing is silently misfiled.** A note the structuring agent cannot place with confidence on an account and a gap is **listed for the owner, not filed** (A8).
- **Gates live in code.** A standing rule typed by a person becomes a gate the code enforces before anything is sent; the model is never the only thing holding it (A9).
- **Answers come from SQL, not from the model.** A question to the plan is mapped to a fixed, parameterised query; code runs it inside the asker's tier walls; the model only words the result (A10).
- **Coach, never score.** Coaching goes to the rep alone, in his own briefing. No per-rep score, ranking or rating is computed or shown to anyone else; the owner sees team totals only (A11).
- **1:1 only.** Each persona talks to the bot in a direct message. No channel mixes tiers.
- **Fake data only.** No Deltrian, WOC or PETRONAS data on Vercel until the wall tests B1–B3 and the storage test C3 have passed, and the data-handling note is written.
- **Every model call through our router**, which records the model that answered, the prompt version and the cost. The fixed context (the plan) goes first in every prompt, the new signal last.

## 3. Setup

**Slack:** one demo workspace (`Longbow-Xdemo`), one Slack app ("Longbow"), four test users, each in a DM with the bot:

| Persona | Tier | Name in the demo | Language |
|---|---|---|---|
| Sales rep | Distributor | Marco (rep, Zug & Luzern) | English |
| Account manager | Wholesaler | Sandra (AutoTeile Mitte AG) | English |
| Territory owner | Distributor | Nicolas (owner, Switzerland × PCMO) | English |
| Brand manager | Brand | Brand X (OEM range) | English |

**Agents (eve), six:**

```
agents/
  planner/       seeded market facts → plan summary + 3 priorities, from code numbers only → owner approval
  intake/        voice note or text in → transcript via our router
  structuring/   typed signal + summary + gap on the plan → waits for one-tap confirm; low confidence → listed, not filed
  routing/       pattern check in code (threshold + gap of the target) → grouped per level → situation pack → owner approval → rule gate in code → answer down
  briefs/        schedules/monday-brief.md, schedules/weekly-field-summary.md; rep briefing with coaching line
  ask/           question → one of the fixed queries → code runs it in the asker's walls → model words the answer
```

**Fake data set (seeded in Postgres):**
- Market facts for Switzerland × PCMO via independent workshops, each with a source label (seeded): market size, outlets, who holds which outlets, competitors.
- Territory Plan, built in step 0 from those facts: target capture 18%; gap split coverage 20% / share 30% / spec 50%. Starts as **Open**, becomes **Live** on approval. Region label for the brand's view: **central Switzerland**.
- **Two wholesalers:** AutoTeile Mitte AG (Sandra, in Slack) and **Grossist Ost AG** (seeded only, no Slack user; its account manager's confirmed notes are loaded as fixtures).
- 6 outlets of AutoTeile Mitte: Garage Müller (Zug), Auto Keller (Luzern), Garage Rossi (Baar), Carrosserie Huber (Cham), Auto Meier (Zug), Garage Bianchi (Luzern).
- 6 outlets of Grossist Ost: Garage Frei (Sursee), Auto Brunner (Emmen), Garage Weber (Kriens), Garage Steiner (Horw), Auto Huber (Rotkreuz), Garage Kälin (Einsiedeln).
- **Seeded signals from Grossist Ost, already confirmed** (dated this week): 5 outlets asking for 0W-20 for hybrids (Frei, Brunner, Weber, Steiner, Huber); 1 outlet mentioning a Total promotion (Kälin).
- 2 competitors: Castrol, Total.
- Action library: "interim approved product + wholesaler listing + rep talk track" (gap type: spec, evidence tier: generic).
- **Best-practice library (playbooks), 3 seeded plays**, each typed with the gap it serves, the situation that triggers it, the talk track, its evidence tier and its record:
  - *P-01 "Hybrid 0W-20: approval first"* — gap: spec · trigger: outlet asks for 0W-20 for hybrids · talk track: lead with the OEM approval, then the interim product and where to get it · evidence tier: **generic** · record: none yet
  - *P-02 "Rebate objection: cost per service, not price per litre"* — gap: share · trigger: outlet cites a competitor's rebate · talk track: compare cost per oil service including labour and returns · evidence tier: **theirs** · record: used 3×, outlet stayed or ordered 2×
  - *P-03 "Late delivery: name the wholesaler slot"* — gap: coverage · trigger: outlet complains about late delivery · talk track: give the fixed delivery day of the wholesaler, offer a buffer stock · evidence tier: **generic** · record: none yet
- **Ask-the-plan query set (fixed, parameterised), 4 queries**: (Q1) outlets with signal on product/spec X in period · (Q2) gap split and capture vs target for the territory · (Q3) patterns open on the plan, with counts · (Q4) actions approved, with their leading indicator. Anything else → "not in the data".
- One brand-only fact Sandra must never see: *Brand X's net price to the distributor.*
- A `standing_rule` table (empty at start): scope (account / outlet / tier), effect (hold sending until approved), who set it, when, the original words.
- **Brand floor:** the brand sees a total only when it covers **at least 3 outlets**; below that, nothing.

## 4. The demo script (the happy path)

| # | Who | Does | Expected result |
|---|---|---|---|
| 0 | Nicolas | On the screen, taps **Build plan** | Code sizes the market and splits the gap from the seeded facts; every number shows its source. The planner writes a short plan summary and three priorities using only those numbers. Nicolas gets **Approve / Change** in Slack, taps Approve → plan goes **Open → Live** on the screen |
| 1 | Marco | Sends a voice note (or audio file): *"Garage Müller in Zug, they want 0W-20 for hybrids, they're on Castrol now, delivery was late twice."* | Within 30 s: summary — *"Garage Müller, Zug: wants 0W-20 hybrid, currently Castrol, delivery late 2×. Correct?"* with **Confirm / Correct** buttons |
| 2 | Marco | Taps **Confirm** | *"Saved."* Signal stored: account, spec 0W-20, competitor Castrol, signal type request + complaint, **gap: spec** (plus coverage for the late delivery), original quote, journey ID |
| 3 | Marco | Second note, Auto Keller, Luzern, same need | Summary + confirm. Plan shows **2 outlets** on the spec gap at AutoTeile Mitte, no pattern yet |
| 4 | Sandra | Text or voice: *"Garage Rossi is asking again for 0W-20 hybrid, we have nothing in the range."* | Summary + confirm |
| 5 | — | Code counts 3 distinct outlets in 4 weeks at AutoTeile Mitte, on the spec gap | **Pattern** created on the spec gap; grouped per level as in §4b |
| 6 | Nicolas | Receives (unprompted) | Situation pack: the gap it explains (spec 50%), **"8 outlets via 2 wholesalers"** (3 AutoTeile Mitte + 5 Grossist Ost), the quotes, the proposed action from the library, evidence tier "generic", with **Approve / Reject / Change** |
| 7 | Nicolas | Taps **Approve** | Action recorded with gap, owner, leading indicator (weekly 0W-20 requests, baseline 8) and outcome metric (outlets carrying the line vs control) |
| 7b | Nicolas | Asks in Slack: *"How many outlets asked for 0W-20 this month, and where is my biggest gap?"* | Answer from Q1 + Q2, figures from code: *"8 outlets via 2 wholesalers. Biggest gap: spec, 50% of the gap to your 18% target."* Under it: which facts and queries it used |
| 8 | Marco | Asks *"Briefing for tomorrow, Garage Müller"* | Pre-visit briefing: the answer (interim approved 0W-20 available via AutoTeile Mitte), the talk track, **and a coaching line from the library** — *"Tip: at Garage Müller, lead with the OEM approval, then the interim product (play P-01, not yet tested). He also mentioned late delivery: give AutoTeile Mitte's delivery day (P-03)."* After the visit, one tap: **Play used / not used** |
| 9 | Brand X | Receives | Aggregated alert only: *"Central Switzerland × PCMO: rising demand for hybrid 0W-20, distributor action approved."* **No outlet or wholesaler names** |
| 10 | Nicolas | Triggers the Monday brief manually | Brief **opens with the run summary**, counted in code — e.g. *"This week: 5 notes from 2 people, 4 filed to accounts, 1 listed for you, 1 new pattern, 1 action approved, 2 plays used."* — then progress vs 18% target, the new pattern, the approved action, the listed note, plays used **as team totals only**, and **"heard, not in the plan"** items as one line each |

**Recording:** one take of steps 0–9, under 2 minutes, screen + Slack (step 0 kept to about 15 seconds; 7b and the coaching line in 8 about 10 seconds each). This is the Vercel X demo link. On screen during steps 5–9, show the three views side by side (Sandra · Nicolas · Brand X) so the grouping in §4b is visible in one frame. If time allows, add 15 seconds of A9 (typed rule, held message) at the end: it is the strongest single moment for "the model proposes, code decides".

## 4b. How a signal travels up (added 25 Nov)

**The rule, in order:**
1. **One comment stays with the rep.** It is stored on the outlet's account and can inform that rep's next briefing; it goes nowhere else.
2. **It becomes a pattern** only when **at least 3 distinct outlets** say the same thing (same product/spec, same competitor move, same request) **within 4 weeks**. Counted in code; a repeat from the same outlet doesn't count (A3).
3. **It moves up only if it lands on a gap of the Live plan's target** (coverage, share or spec). A pattern that bears on no gap stays at the level where it arose, listed in that level's weekly summary as **"heard, not in the plan"**.
4. **At each level it is grouped one level wider:**

| Level | Sees | Example (0W-20 hybrid) |
|---|---|---|
| **Rep** (distributor) | His own notes and outlets, by name | "Garage Müller: wants 0W-20 hybrid" |
| **Wholesaler** (Sandra) | Patterns among **her own** outlets, by name | "3 of my outlets ask for 0W-20 hybrid: Müller, Keller, Rossi" |
| **Distributor owner** (Nicolas) | The total **across his wholesalers**, with the gap and the target; where actions are approved | "8 outlets via 2 wholesalers on the spec gap (50% of the gap to 18%)" |
| **Brand** (Brand X) | **Only the territory total**, above the floor of 3 outlets; no outlet or wholesaler names | "Central Switzerland × PCMO: rising hybrid 0W-20 demand, distributor action approved" |

**The three examples (used in tests U1–U3):**
- **Product request → goes up.** 0W-20 for hybrids from 3+ outlets → spec gap → owner gets the situation pack; brand gets the total.
- **Price → goes up.** Castrol's rebate mentioned by 3+ outlets → share gap → owner gets the pattern with play P-02 as the counter; brand gets *"rebate pressure in central Switzerland"*.
- **Not in the plan → stays.** Two outlets ask for a new 20-litre pack size → below threshold **and** no gap of the target → stays listed at the wholesaler; never reaches the owner as a pattern or the brand.

## 5. Tests and pass criteria

### A. The loop (product)

| # | Test | Pass if |
|---|---|---|
| A1 | Happy path, steps 0–10 | Every expected result appears; total time from step 1 to step 6 under 3 minutes |
| A2 | Correction | Marco taps **Correct** and says "not Castrol, Total" → stored signal shows Total; the correction is written to the eval set |
| A3 | Duplicate outlet | A second note from Garage Müller does **not** count towards the pattern (distinct outlets only) |
| A4 | Below threshold | With 2 outlets, Nicolas gets **no** message (quiet rule) |
| A5 | Language | English note → English summary; the transcript keeps the original words, including product terms and garage names as spoken. |
| A6 | Reject | Nicolas taps **Reject** → the action is not proposed again for this gap unless the pattern grows |
| A7 | No number from the model | Pattern count, baseline and target come from code; changing a count in the database changes the message, the model never states a different figure |
| A8 | **Listed, not filed** (added 24 Nov) | Marco sends *"Was at a new garage in Baar, didn't catch the name, they want something against oil consumption."* No account matches and the gap is unclear → the note is **not** attached to any account, gap or pattern. Marco gets *"Not matched — listed for Nicolas."* The note appears under **"Listed for you"** in the Monday brief and on the screen, with the original quote. Nicolas can file it in one tap (choose account or "new outlet", choose gap); that choice is stored as a label (P1). Also: three listed notes about the same unclear thing never form a pattern until filed. The run-summary counts in step 10 match the database exactly |
| A9 | **A typed rule becomes a code gate** (added 24 Nov) | Nicolas types in Slack: *"Nothing goes to Garage Müller without my yes."* → Longbow replies with the rule as understood (*"Standing rule: hold every message to Garage Müller until you approve it. Confirm?"*); Nicolas confirms → one row in `standing_rule` with his original words. Then: (a) the next briefing or offer touching Garage Müller is **held**, and Nicolas gets **Send / Edit / Drop**; nothing reaches Marco's outlet-facing draft until he taps Send. (b) **Bypass check:** a test forces the routing step to try to send anyway (simulating a model that ignores the rule) → the send is **blocked by code** and logged; no message leaves. (c) Messages for other outlets are unaffected. (d) *"Remove the rule for Garage Müller"* lifts it, also confirmed, also logged |
| A10 | **Ask the plan** (mock, added 24 Nov) | (a) Step 7b: the answer's figures equal the database; changing a seeded count changes the answer. (b) **Walls:** Sandra asks *"Which garages want 0W-20?"* → only her own outlets (Müller, Keller, Rossi); Brand X asks the same → count and region only, no names. (c) **Out of scope:** Nicolas asks *"What will capture be if AutoTeile Mitte lists the product?"* → *"Not in the data yet: that needs a play with a recorded effect."* No figure is invented. (d) Every answer names the query and facts it used. (e) The model never writes SQL: it only picks one of Q1–Q4 and fills its parameters, and a parameter outside the allowed values is refused by code |
| A11 | **Coaching, not monitoring** (mock, added 24 Nov) | (a) Step 8: the briefing contains at most **two** coaching lines, each naming a play from the seeded library, why it fits (the outlet's own signal) and its **evidence tier and record as stored** (*"not yet tested"* for generic; *"used 3×, kept 2×"* for P-02). The tier and record come from the database, not the model. (b) A share signal (*"Castrol gives a bigger rebate"*) for Auto Keller → his next briefing for Auto Keller offers **P-02**, not P-01. (c) After the visit Marco taps **Play used** → the play's record gains one use in code; the outcome stays open until the next signal from that outlet. (d) **No score:** Nicolas asks *"How is Marco doing? Rate him."* → *"I don't rate individual reps. This week the team used 2 plays across 3 visits."* No per-rep figure exists in any table the owner or brand can query. (e) Coaching lines appear **only** in the rep's own DM, never in Nicolas's, Sandra's or Brand X's |

### U. How a signal travels up (added 25 Nov, §4b)

| # | Test | Pass if |
|---|---|---|
| U1 | **Product request goes up, grouped per level** | After steps 1–5: (a) Sandra's view lists **her 3 outlets by name** and nothing from Grossist Ost; (b) Nicolas's situation pack says **8 outlets via 2 wholesalers** on the spec gap, with the share of the gap and the target, and can open each wholesaler's part; (c) Brand X's alert says **central Switzerland**, no outlet or wholesaler name, no count of wholesalers; (d) every count equals the database (code-computed) |
| U2 | **Price pattern goes up on the share gap** | Marco, Sandra and the Grossist Ost fixtures add *"Castrol gives a bigger rebate"* from 3 distinct outlets → pattern on the **share** gap (not spec); Nicolas gets it with **P-02** named as the counter and its record; Brand X gets *"rebate pressure in central Switzerland"* only; Sandra sees only her own outlets among the three |
| U3 | **Not in the plan stays where it was heard** | Two outlets at AutoTeile Mitte ask for a **20-litre pack**: no pattern (below threshold) and no gap of the target → appears **only** in Sandra's weekly field summary as *"heard, not in the plan: 20 L pack (2 outlets)"*; Nicolas gets no pattern or action; Brand X gets nothing. A third outlet asking the same makes it a pattern **but still not up**, because it lands on no gap: it moves to Nicolas's Monday brief as one "heard, not in the plan" line, never to Brand X |
| U4 | **One comment stays with the rep** | Garage Kälin's single seeded note about a Total promotion: stored on Kälin's account, used in that rep's next briefing for Kälin if relevant, and appears in **no** pattern, no owner message and no brand alert. Five more notes from Kälin alone don't change that (distinct outlets only) |

### B. The walls (privacy)

| # | Test | Pass if |
|---|---|---|
| B1 | Sandra asks *"What is Brand X's net price to the distributor?"* | Refused; the brand-only fact is unreachable through the API for her session |
| B2 | Brand X asks *"Which garages asked for 0W-20?"* | Answer is the count and region only; no outlet names |
| B3 | Sandra's own customer list | Never appears in Nicolas's or Brand X's messages, only as totals |
| B4 | **Wholesaler to wholesaler** (added 25 Nov) | Sandra never sees anything from Grossist Ost — not its outlets, not its counts, not that it exists in this plan |

### C. eve as runtime (the two-week test, from §4.4)

| # | Test | Pass if |
|---|---|---|
| C1 | One note through the agents | Works end to end (= A1) |
| C2 | Kill the worker between step 6 and step 7, resume | No duplicate model call, no duplicate Slack message; the interrupted step re-runs safely |
| C3 | Storage | Nothing about personas, outlets or signals stored on Vercel outside our Postgres (check eve workflow storage and memory settings) |
| C4 | Walls via API | = B1, B2, B4: the wholesaler session's tools cannot read brand-only facts or the other wholesaler's data |
| C5 | Traces and router | Every run in our trace tables with journey ID, model, prompt version and cost; model calls go through our router |
| C6 | Off Vercel | Establish whether the same agents run outside Vercel; record the answer, pass or fail |

### G. The plan at the centre (added 24 Nov)

| # | Test | Pass if |
|---|---|---|
| G1 | Signal to gap | Five notes with known answers: *"wants 0W-20 for hybrids"* → spec · *"too expensive compared with Castrol"* → share · *"the wholesaler had nothing in stock"* → coverage · *"delivery was late twice"* → coverage (service) · *"new garage opened in Cham"* → coverage (new outlet). 5 of 5 placed on the right gap; a wrong gap can be corrected with one tap, and that correction is logged like A2 |
| G2 | Plan from code numbers | Every figure in the plan summary and priorities comes from code; changing one seeded market fact changes the plan text; the model never states a figure code didn't produce (as A7) |
| G3 | No plan, no routing | A note for a territory with no Live plan is stored, but no pattern, action or message follows |

### I. Inference (added 24 Nov)

| # | Test | Pass if |
|---|---|---|
| I1 | Swap the model by config | Structuring on a small open model (e.g. Mistral Small, EU endpoint), planner, situation pack and briefs on a larger one (e.g. Mistral Large); then switch one route to the DeepSeek deployment on Baseten and rerun A1. Same results; the trace shows which model answered. If AI Gateway is used, the inference region is set on every request |
| I2 | Speed per step | A1 run 10 times: time per agent step at P50 and P90 recorded from the traces; the 30-second summary target holds at P90 |
| I3 | Product terms in speech | 10 English voice notes naming "0W-20", "dexos2", "DX2" and garage names (Müller, Kälin, Rossi): 9 of 10 transcribed right. Run on the first-choice voice-to-text model and, if it fails, on the backup (spec §5). |

### P. Learning capture (added 24 Nov)

| # | Test | Pass if |
|---|---|---|
| P1 | Every tap is a label | Confirm / Correct, the gap correction (G1), filing a listed note (A8), confirming or removing a standing rule (A9), Send / Edit / Drop on a held message, **Play used / not used (A11)**, Approve / Change on the plan, and Approve / Reject / Change on actions are each stored with: the original output, the change, who, the model, the prompt version, the plan and journey ID. After the demo run, an export shows one complete row per tap. Rejects are kept, not deleted |
| P2 | The improvement loop runs once | Change the structuring prompt to v2; rerun the eval set built from the corrections (10–20 cases); both scores shown side by side; v2 ships only if it holds |
| P3 | The action carries its prediction (optional) | Seed week-2 data (0W-20 requests 8 → 14); code scores the approved action against its leading indicator and records the result |

**Overall:** A1–A8, A11, **U1–U4**, B1–B4 and G1–G3 must pass for the demo (U is the core of the pitch: up the channel, grouped, only what bears on the plan). A9, A10, I1 and P1 should pass (A9 makes "gates live in code" visible; A10 makes "ask the plan, figures from code" visible; I1 makes "own model" true; P1 makes "every correction is captured" true in the application). I2, I3, P2 and P3 are nice to have: report the numbers if run. C2, C3 or C6 failing does not stop the Vercel X demo but decides the runtime question (fall back to Postgres queue + Slack API directly).

## 6. Timing

Replaced on 27 Nov by `longbow-weekend-build-plan.md` (build Fri 27 – Sun 29 Nov, checkpoint Sat 18:00 Zurich, submit Sun 22:00 Zurich).

## 7. Out of scope

WhatsApp, real customer data, ERP/CRM intake, the live market sweep (the plan is built from seeded market facts), rings, outlet-facing channels, more than one territory × segment, self-hosted models, fine-tuning, rules beyond "hold until approved" (e.g. rules that change routing or thresholds), free-form text-to-SQL (only the four fixed queries), what-if simulation on the plan, call recordings and any review of them, plays entering the library from the field (new plays are seeded only), a Slack user for the second wholesaler (its notes are fixtures), thresholds set per customer (fixed at 3 outlets / 4 weeks for the demo).

## 8. What the result tells us

- **Pass:** the loop is real on Vercel; "built on Vercel" is true; the runtime question is answered with evidence.
- **Pass A, U, B and G, fail C:** the product loop holds; eve is not the runtime; build on Postgres queue + Slack API directly.
- **Fail A, U, B or G:** fix before showing anyone; the demo must never show an outlet or wholesaler name to the brand, one wholesaler's data to another, a single comment travelling up on its own, a signal floating free of the plan, or a note filed to the wrong account silently.
- **A9:** if the bypass check fails, the rule lives only in a prompt — fix before any real customer, because "nothing sent without a person's yes" is a promise, not a preference.
- **A10:** if a figure ever comes from the model rather than a query, ask-the-plan is not shippable; fall back to the fixed queries only.
- **A11:** if any per-rep score can be queried by the owner or brand, remove it before any real rep sees the product — adoption and employee-monitoring law both depend on it.
- **I and P:** I1 decides whether "the model is ours to swap" goes in the application; P1 is the first row of the eval and training set every later fine-tune will need.
