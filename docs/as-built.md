# Longbow X: what has been built

As of 2 December 2026, main at PR #29. Board tasks VX-01 to VX-14 are merged, and VX-10 is the last one. This page describes **what runs today**. The spec (`longbow-vercel-x-prototype-spec.md`) describes the target, and `demo-runbook.md` gives the one-take demo script.

## The loop in one line

The owner builds a Territory Plan from the market and approves it. Notes from the field land on the plan's gaps. Code counts them, and once at least 3 outlets say the same thing, a proposed action goes up to the owner. His approval flows down to the rep, to the wholesaler and, as a total only, to the brand.

## Who uses it

Everyone works through 1:1 Slack DMs with the Longbow bot (workspace `Longbow-Xdemo`). A mention in a shared channel only gets a pointer to the DM, so no tier's data reaches a channel.

| Persona | Tier | What they do | What they see |
|---|---|---|---|
| **Nicolas** | owner (distributor) | builds and approves the plan, approves actions, files listed notes, sets standing rules, asks the plan | the whole territory, with totals per wholesaler |
| **Marco** | rep (distributor) | sends field notes by text or voice, asks for briefings, marks plays used | his own outlets by name, the plan, and approved actions |
| **Sandra** | account manager at wholesaler Autoteile Mitte | sends field notes, asks for the weekly summary | her own wholesaler's outlets only, never the other wholesaler |
| **Brand X** | brand | receives alerts, asks questions | territory totals only, and only when they cover at least 3 outlets, with no outlet or wholesaler names |

If someone sends something Longbow doesn't recognise, it replies with a short help line for that persona (`HELP_REPLY` in `lib/personas/index.ts`).

## Features and flows

### 1. Build and approve the plan (VX-04, VX-11): Nicolas

- **Trigger:** `build plan` in DM, or the **Build plan** button on longbow.team/owner.
- **Flow:**
  - Code computes every figure from the seed market facts: market size, addressable volume, capture vs target, and the coverage / share / spec gap split (20/30/50). This is `lib/model/plan.ts`, ported from the original Python.
  - The model writes the text, but it can only reference figures through fact-sheet tokens, so it can't invent a number. That check lives in `plan-writer.ts`.
  - Nicolas gets the draft with **Approve** / **Change**.
  - **Change** takes his reply as the requested change and rebuilds the draft.
  - **Approve** turns the plan from Open to **Live**, and the screen shows it.
- **Base:** capture is always stated against addressable volume: "of addressable (540k L of 1M L), sell-in basis".
- **Rule:** with no Live plan, notes are stored but never routed.

### 2. Field notes, text and voice (VX-05a, VX-05b): Marco and Sandra

- **Trigger:** a text note or a Slack voice note about an outlet.
- **Flow:**
  - A voice note is transcribed by Mistral Voxtral, with a bias list of product terms and the sender's outlet names.
  - The structuring model, on the small route, extracts topic, product, spec and competitor.
  - Code matches the outlet and the competitor, then writes the English summary.
  - The sender gets **Confirm** / **Correct**.
    - **Confirm** stores a confirmed signal on the plan's gap.
    - **Correct**: the sender's next reply is the correction. It rewrites the signal and becomes an eval case.
  - If code can't confidently match an outlet, the note is **listed** for the owner instead of filed.
- **Owner:** `listed` shows the listed notes. Nicolas files each one with one tap, choosing the outlet and gap.

### 3. Patterns (VX-06a): everyone, at their own level

- **Trigger:** recounted after every Confirm, filing or gap fix. `patterns` in DM shows them.
- **Rule:** a pattern needs the same topic on the same gap from at least **3 distinct outlets within 4 weeks**, on a Live plan. Repeats from one outlet count once. The count is done in code (`lib/model/pattern.ts`).
- **Views:**
  - Sandra sees her own outlets by name.
  - Nicolas sees totals per wholesaler, with the gap share and the target.
  - Brand X sees the territory total only.

### 4. Situation pack and actions (VX-06b): Nicolas

- **Trigger:** a territory pattern on a gap goes up.
- **Flow:**
  - Code builds the pack, for example "8 outlets via 2 wholesalers, spec 50% of the gap", with the library action or play for that gap.
  - Nicolas gets **Approve** / **Reject** / **Change**.
    - **Change** takes his reply as the rewritten action.
    - **Approve** records the action and sends Brand X a one-line territory alert.
    - **Reject** is kept. The action only comes back if the pattern grows.
  - While an action is still proposed, a growing pattern updates the pack and sends it again.

### 5. Briefs (VX-07): the answers flow back down

| Who | Trigger | What they get |
|---|---|---|
| Marco | `briefing for tomorrow, Garage Müller` | what he heard there, the approved answer and where to get it, the talk track, and at most 2 coaching tips from the play library, with **P-xx used** / **not used** buttons |
| Sandra | `weekly summary` | her own outlets' notes for the week, including "heard, not in the plan" |
| Nicolas | `monday brief` | a run summary counted in code, progress vs target, patterns, actions, listed notes, plays used as team totals, and "heard, not in the plan" |
| Brand X | an action is approved | a territory alert, for example "Central Switzerland × PCMO: 0W-20 on the spec gap, 8 outlets, distributor action approved" |

Briefs are written in code, with no model call.

**Coach, never score:** coaching goes only to the rep's own DM. If Nicolas asks Longbow to "rate Marco", it refuses and gives team totals instead. No per-rep score exists anywhere.

### 6. Coaching plays (VX-12): Marco, Nicolas

The play library is P-01 to P-03 in the seed. Marco taps **used** or **not used** under a briefing tip, and each tap updates the play's record. Nicolas sees play use as team totals only.

### 7. Ask the plan (VX-13): everyone

- **Trigger:** any DM question ending in "?".
- **Flow:**
  - The model only picks one of four fixed queries and fills in its parameters.
  - Code validates the parameters and runs the query through the asker's own session, so the database walls decide what comes back. The model never writes SQL.
- **The four queries:**
  - **Q1:** outlets with a signal on a spec in a period.
  - **Q2:** gap split and capture vs target.
  - **Q3:** open patterns, with counts.
  - **Q4:** approved actions, with their leading indicator.
- A rep's or account manager's question about brand-only facts is refused before any query runs.

### 8. Walls and persona sessions (VX-02, VX-09)

- Each persona's reads go through Supabase as that persona: a short-lived JWT with a `persona` claim, signed with `SUPABASE_JWT_SECRET`, using the anon key. Row-level security then decides what comes back.
- Writes go only through the server's service role.
- The brand reads only through `brand_signal_totals()`, `brand_pattern_totals()` and `brand_action_totals()`. These return totals only, on a Live plan, on a gap, with at least 3 outlets.

### 9. Standing rules (VX-14): Nicolas

- **Trigger:** for example "Nothing goes to Garage Müller without my yes."
- **Flow:**
  - Code reads the outlet from his words and echoes the rule back.
  - The rule becomes active only after he taps **Confirm**.
  - From then on, any outlet-facing message, such as Marco's Müller briefing, is **held**. Nicolas gets **Send** / **Edit** / **Drop**.
  - `deliver` re-checks the rules itself, so nothing leaves even if a caller skips the gate.
  - "Remove the rule for Garage Müller" lifts the rule, again after a Confirm.

### 10. The screen (VX-08): longbow.team

- **`/`** is a public, read-only demo view of the plan, signals, patterns and actions, updated live.
- **`/owner`** is Nicolas's screen. It adds the **Build plan** button and is protected by Basic auth (user `nicolas`, password in `LONGBOW_SCREEN_PASSWORD`).

### 11. Run safety and checks (VX-10)

- **Resume safety:** each Slack message is one journey (`J-<kind>-<channel>-<ts>`). If Slack resends a message or a run is resumed, nothing happens twice.
- **Speed report:** `npm run report:speed` prints the median and 90th-percentile time per step from the traces, against the 30-second target from note to summary.
- **Prompt loop:** `npm run eval:structuring` scores the structuring prompt against a candidate, using the corrections people made. The candidate replaces the current prompt only if it scores at least as well.

### Across everything

- **Model calls:** every call goes through `lib/router`. Both routes use Mistral `mistral-small-latest`, called directly with `MISTRAL_API_KEY`. Each call writes a trace with the model, prompt version, cost and journey ID.
- **Labels:** every tap is stored as a label, with the original output, the change, who made it, the model, the prompt version, the plan and the journey. Rejects are kept.
- **Data:** fake data only. The seed is in `supabase/seed/seed.sql`.

## Where the code is

| Area | Path |
|---|---|
| Slack front door (all DM commands and buttons) | `agents/intake/agent/lib/dm.ts`, `agents/intake/agent/channels/slack.ts` |
| Personas and help replies | `lib/personas/index.ts` |
| Plan | `agents/planner/agent/lib/`, `lib/model/plan.ts`, `lib/model/sizing.ts`, `lib/db/plan-store.ts` |
| Notes | `agents/intake/agent/lib/notes.ts`, `agents/structuring/agent/lib/`, `lib/db/signal-store.ts`, `lib/router/transcription.ts` |
| Patterns and actions | `agents/routing/agent/lib/`, `lib/model/pattern.ts`, `lib/db/pattern-store.ts`, `lib/db/action-store.ts` |
| Briefs and plays | `agents/briefs/agent/lib/briefs.ts`, `lib/db/brief-store.ts`, `lib/db/play-store.ts` |
| Ask the plan | `agents/ask/agent/lib/ask.ts`, `lib/db/ask-queries.ts` |
| Standing rules | `lib/gate/standing-rules.ts`, `lib/db/rule-store.ts` |
| Walls | `supabase/migrations/`, `lib/db/persona-session.ts` |
| Screen | `app/`, `lib/screen/`, `proxy.ts` |
| Reports | `lib/report/`, `scripts/` |

## Not built yet (known gaps)

- **New outlets from listed notes:** a listed note can't be filed as a new outlet. Only existing outlets can be chosen.
- **Play outcomes:** a play's outcome is never set to "kept" or "lost", so only use is recorded.
- **Lost situation pack:** if the worker dies after an action is saved but before the pack is posted, the pack only goes out again when the pattern next grows. Fixing that would need an outbox.
- **Wording:** situation packs and briefs are worded in code, not by a model.
- **Still to run on live data:**
  - I2: 10 demo runs, then the speed report.
  - P2: 10–20 field corrections, then the prompt loop.
  - C6: running off Vercel has been answered in the runbook, but not tried.
  - The demo recording.
