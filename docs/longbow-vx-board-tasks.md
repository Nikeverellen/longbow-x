# Longbow — Vercel X prototype: Board tasks (VX-01 to VX-14)

*Written 27 Nov 2026 from `longbow-vercel-x-prototype-spec.md` §7 and `longbow-slack-loop-test-brief.md` (as updated 24–25 Nov). **Supersedes the spec's §7 task list**, which predates tests A8–A11 and U1–U4: three tasks are added (VX-12 coaching, VX-13 ask the plan, VX-14 standing-rule gate) and VX-02, VX-05, VX-06 and VX-07 are widened. Post each block to the Board channel `build`. Test IDs refer to the test brief.*

**Order of work:** VX-01, VX-02, VX-03 in parallel → VX-04 → VX-11 → VX-05 → VX-06 and VX-09 → VX-07, VX-08 → VX-12, VX-13, VX-14 → VX-10.

**Labels on every task:** `milestone=demo`, plus `kind`, `area`, `level`, `size`, `priority`, `risk` as given.

---

### VX-01 — Slack app, demo workspace, four personas
- **Goal:** each of the four personas can talk to Longbow in a 1:1 Slack DM.
- **Done when:** Marco, Sandra, Nicolas and Brand X each send "hello" in a DM and get a reply naming their role; no channel mixes tiers.
- **Design:** none
- **Scope:** Slack app config, eve channel setup, persona-to-tier mapping. Not the agents' logic.
- **Test data:** the four personas in test brief §3.
- Depends on: — · Tests: — · Labels: kind=feature, area=platform, level=all, size=S, priority=P1, risk=none

### VX-02 — Supabase schema and fake data seed
- **Goal:** the database holds everything the demo needs, with tier walls in row-level security from the start.
- **Done when:** (1) tables exist for market facts (with source label), plan (Open/Live, target 18%, gap split 20/30/50), wholesalers, outlets, signals, patterns, actions, action library, plays, standing rules (empty), labels, traces, brand-only facts; (2) the seed loads both wholesalers (AutoTeile Mitte, Grossist Ost), all 12 outlets, the confirmed Grossist Ost signals, 2 competitors, the action library, plays P-01 to P-03 with evidence tier and record, and the brand-only net price; (3) RLS policies exist per tier, including the brand floor of 3 outlets and no cross-wholesaler reads.
- **Design:** none
- **Scope:** `supabase/` only.
- **Test data:** test brief §3, all of it.
- Depends on: — · Tests: enables A7, B1–B4, U1–U4 · Labels: kind=feature, area=platform, level=all, size=M, priority=P1, risk=data

### VX-03 — Agent scaffold, router, traces
- **Goal:** six eve agents exist as stubs (planner, intake, structuring, routing, briefs, ask), and every model call goes through our router and leaves a trace.
- **Done when:** (1) eve memory is off; (2) a test call writes one trace row with journey ID, model, prompt version and cost; (3) two model routes switch by config without code changes; (4) prompts put plan context first, new input last.
- **Design:** none
- **Scope:** `agents/`, `lib/router/`.
- **Test data:** none.
- Depends on: — · Tests: C3, C5, I1 (route switch only) · Labels: kind=feature, area=platform, level=all, size=M, priority=P1, risk=money

### VX-04 — Deterministic model and seeded Switzerland data
- **Goal:** the numbers behind the plan are computed in code, exactly as in the full Longbow prototype.
- **Done when:** (1) sizing, coverage/share/spec gap split and capture vs target run as pure, unit-tested functions; (2) on the seed they give the figures the full prototype gives; (3) changing a seeded fact changes the output.
- **Design:** none
- **Scope:** `lib/model/`. Reuse the full prototype's model code where the Deltrian reuse review says it ports.
- **Test data:** seeded market facts.
- Depends on: VX-02 · Tests: A7, G2 (numbers half) · Labels: kind=feature, area=plan, level=distributor, size=M, priority=P1, risk=none

### VX-11 — Planner (demo step 0)
- **Goal:** the owner taps Build plan, gets a plan written from code numbers only, approves it in Slack, and the plan goes Live.
- **Done when:** (1) the planner writes a summary and three priorities using only VX-04's numbers; (2) Nicolas gets Approve / Change in Slack; (3) Approve turns the plan Open → Live with provenance; (4) changing one seeded fact changes the plan text; (5) the approval is stored as a label.
- **Design:** none (screen button comes in VX-08; a Slack trigger is fine until then)
- **Scope:** `agents/planner/`, plan state transitions.
- **Test data:** seeded market facts.
- Depends on: VX-01, VX-03, VX-04 · Tests: A1 step 0, G2 · Labels: kind=feature, area=plan, level=distributor, size=M, priority=P1, risk=none

### VX-05 — Intake and structuring, signal on a gap
- **Goal:** a rep's or wholesaler's note becomes a confirmed signal placed on a gap of the Live plan, in their language.
- **Done when:** (1) voice note or text → transcript → English summary with Confirm / Correct within 30 s; (2) confirmed signal stores account, spec, competitor, type, gap, original quote, journey ID; (3) Correct updates the signal and writes to the eval set; (4) a note with no matching account or unclear gap is **listed for the owner, not filed**; (5) every tap is a label.
- **Design:** none
- **Scope:** `agents/intake/`, `agents/structuring/`.
- **Test data:** demo script steps 1–4; the five G1 notes; the A8 note. Demo language: English. Voice-to-text: Mistral Voxtral Mini Transcribe V2 first, GPT-4o mini Transcribe via AI Gateway as backup (spec §5).
- Depends on: VX-01, VX-02, VX-03, VX-11 · Tests: A1 steps 1–4, A2, A5, A8, G1, I3, P1 (these taps) · Labels: kind=feature, area=capture, level=distributor, size=L → split into VX-05a (text path, summary, confirm, gap) and VX-05b (voice, correction, listed-not-filed), priority=P1, risk=data

### VX-06 — Pattern, per-level grouping, situation pack, approval
- **Goal:** three distinct outlets on a gap become a pattern, grouped one level wider at each tier, and the owner approves an action from it.
- **Done when:** (1) the pattern is counted in code: ≥3 distinct outlets, 4 weeks, on a gap of the Live plan; (2) Sandra sees her own outlets by name, Nicolas sees "8 outlets via 2 wholesalers", Brand X sees only the territory total; (3) a pattern on no gap stays as "heard, not in the plan"; (4) Nicolas gets the situation pack unprompted with Approve / Reject / Change; (5) an approved action records gap, owner, leading indicator and outcome metric; (6) no routing without a Live plan.
- **Design:** none
- **Scope:** `agents/routing/`, `lib/model/` pattern count.
- **Test data:** demo steps 4–7; U1–U4 cases.
- Depends on: VX-04, VX-05 · Tests: A1 steps 5–7, A3, A4, A6, A7, G3, U1–U4 · Labels: kind=feature, area=routing, level=all, size=L → split into VX-06a (pattern + grouping) and VX-06b (situation pack + approval), priority=P1, risk=data

### VX-09 — Tier walls through the API
- **Goal:** each persona's session can only reach what its tier may see, whatever a message asks.
- **Done when:** Sandra cannot reach the brand-only price; Brand X gets counts and region only; Sandra never sees Grossist Ost; her customer list appears to others only as totals.
- **Design:** none
- **Scope:** API routes and agent tools; RLS from VX-02.
- **Test data:** B1–B4 cases.
- Depends on: VX-02, VX-05 · Tests: B1–B4, C4 · Labels: kind=feature, area=platform, level=all, size=M, priority=P1, risk=data

### VX-07 — Briefs
- **Goal:** answers flow back down: rep briefing, wholesaler weekly summary, Monday brief, brand alert.
- **Done when:** (1) Marco's pre-visit briefing contains the answer and talk track; (2) Sandra's weekly summary includes "heard, not in the plan"; (3) the Monday brief opens with the run summary counted in code, then progress vs target, the pattern, the action, listed notes; (4) Brand X's alert names no outlet or wholesaler.
- **Design:** none
- **Scope:** `agents/briefs/`.
- **Test data:** state after demo step 7.
- Depends on: VX-06 · Tests: A1 steps 8–10, U1c · Labels: kind=feature, area=routing, level=all, size=M, priority=P1, risk=none

### VX-08 — The one screen
- **Goal:** the owner sees the market on top, the Territory Plan in the centre, signals rising on the left and actions coming down on the right, live.
- **Done when:** (1) layout as in spec §2; (2) Build plan button triggers VX-11; (3) the screen updates as signals and actions arrive; (4) every number shows its source (seed, code count or target).
- **Design:** reuse the full prototype's plan layout and design-system parts the reuse review names; Magic Patterns not needed this weekend.
- **Scope:** `app/`.
- **Test data:** live demo run.
- Depends on: VX-04, VX-06, VX-11 · Tests: A1 visual · Labels: kind=feature, area=dashboard, level=distributor, size=M, priority=P1, risk=none

### VX-12 — Coaching from the playbook library
- **Goal:** the rep's briefing carries at most two coaching lines from the seeded plays, and nobody gets a score of him.
- **Done when:** (1) each line names a play, why it fits (the outlet's own signal), and its evidence tier and record **from the database**; (2) a share signal brings P-02, a spec signal P-01; (3) Play used / not used updates the record in code; (4) "Rate Marco" gets a refusal and team totals only; (5) coaching appears only in the rep's DM.
- **Design:** none
- **Scope:** `agents/briefs/` coaching part, plays table.
- **Test data:** plays P-01 to P-03.
- Depends on: VX-07 · Tests: A11 · Labels: kind=feature, area=routing, level=distributor, size=M, priority=P1, risk=data

### VX-13 — Ask the plan
- **Goal:** a question in Slack gets an answer whose figures come from one of four fixed queries, inside the asker's walls.
- **Done when:** (1) the model only picks Q1–Q4 and fills parameters; code refuses parameters outside allowed values; (2) step 7b answers with figures equal to the database; (3) Sandra and Brand X get only what their walls allow; (4) out-of-scope questions get "not in the data"; (5) every answer names its query and facts.
- **Design:** none
- **Scope:** `agents/ask/`, `lib/db/` fixed queries.
- **Test data:** Q1–Q4 in test brief §3.
- Depends on: VX-06, VX-09 · Tests: A10, A1 step 7b · Labels: kind=feature, area=plan, level=all, size=M, priority=P2, risk=data

### VX-14 — Standing rule becomes a code gate
- **Goal:** "Nothing goes to Garage Müller without my yes" is enforced by code, not by the model.
- **Done when:** (1) the rule is echoed, confirmed and stored with the original words; (2) the next message touching Müller is held with Send / Edit / Drop; (3) a forced bypass attempt is blocked by code and logged; (4) other outlets are unaffected; (5) removing the rule is confirmed and logged.
- **Design:** none
- **Scope:** `standing_rule` table, send path in routing and briefs.
- **Test data:** A9 case.
- Depends on: VX-06 · Tests: A9 · Labels: kind=feature, area=routing, level=distributor, size=M, priority=P2, risk=none

### VX-10 — Deploy, checks, recording
- **Goal:** the full demo runs on longbow.team and is recorded.
- **Done when:** (1) production deploy on longbow.team; (2) kill-and-resume between steps 6 and 7 gives no duplicate call or message; (3) speed per step recorded (P50/P90); (4) the prompt-improvement loop runs once; (5) a one-take recording under 2 minutes of steps 0–9, with the three views side by side.
- **Design:** none
- **Scope:** deployment config, test runs.
- **Test data:** full seed.
- Depends on: VX-07, VX-08, VX-09, VX-12 (VX-13, VX-14 if done) · Tests: A1 full, C2, C6, I2, P2 · Labels: kind=chore, area=platform, level=all, size=M, priority=P1, risk=none

---

**Board fields per task** (validated on post; a task without `brief` is rejected):

```
{ id: "VX-05a", title, brief: "claude/longbow-vx-board-tasks.md#vx-05",
  depends_on: [ids], status: open | claimed | in_review | done,
  owner_agent, pr_url, tests: [A1…P3], result }
```
