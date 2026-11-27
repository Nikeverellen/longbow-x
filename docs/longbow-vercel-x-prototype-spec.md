# Vercel X prototype — what to build (spec)

*Spec. Written with Nicolas 23 Nov 2026; split out of the former `longbow-board-build-test-brief.md` on 24 Nov 2026, which held both this spec and the Board workflow. How it is built now lives in `longbow-software-factory.md`. What it must do and how it is tested: `longbow-slack-loop-test-brief.md`. What we say in the form: `longbow-vercel-x-application.md`. The task list: `longbow-vx-board-tasks.md`. The weekend schedule: `longbow-weekend-build-plan.md`.*

*Updated 24 Nov 2026: the plan is built first (signals are only actionable on a Territory Plan); §4 records which Longbow workflows the prototype covers and which it leaves to the Deltrian run, from the inference manual's workload table; §10 sets out how the Deltrian run joins the prototype after the deadline.*

*Updated 27 Nov 2026 (Nicolas): **six agents** (the ask agent added for test A10); **language: English only**; **voice-to-text** candidates chosen (§5); §7 task list moved to `longbow-vx-board-tasks.md`; §9 decided: **live prototype**, full scope, built this weekend after a reuse review of the Deltrian run.*

**Deadline:** Vercel X applications close Sun 29 Nov 2026, 11:59 p.m. PT (Mon 30 Nov, 08:59 Zurich).

---

## 1. What the prototype proves

> **Longbow works outside-in. It starts from the market, picks or recruits the partner, and runs one Territory Plan across every tier. What the channel hears flows up; actions flow down.**

The screen is the deck slide brought to life: **the Territory Plan in the centre**, the outside-in market picture on top, signals rising on one side, actions coming down on the other. The plan comes first: built from the market on screen, approved, and only then do signals land on its gaps. Without a plan a signal is just a note in a CRM; the plan says which gap it explains, how big that gap is, and which number an action must move.

It is a **new, small app**, not a port of the full Longbow prototype.

## 2. The one screen

```
┌───────────────────────────────────────────────────────────┐
│  OUTSIDE-IN  ·  Switzerland × PCMO via independent workshops│
│  market size · who holds which doors · competitors          │
├───────────────┬─────────────────────────┬─────────────────┤
│  ▲ SIGNALS UP │     TERRITORY PLAN      │  ACTIONS DOWN ▼ │
│  rep, counter │  Open → Live            │  approved       │
│  notes →      │  target 18% · capture   │  actions →      │
│  patterns     │  gap: coverage / share  │  rep briefing,  │
│  (with quotes)│       / spec            │  wholesaler     │
│  each on a gap│  voice panel on the gap │  listing        │
│               │  leading indicator      │                 │
└───────────────┴─────────────────────────┴─────────────────┘
```

- **Build plan** (step 0): code sizes the market and splits the gap from the seeded facts; the planner writes the summary and three priorities from those numbers only; the owner approves in Slack; status turns Open → Live.
- Updates live as signals arrive and actions are approved. Every signal shows which gap it sits on.
- Every number shows where it came from (seeded market data, code count, or target).
- Owner view only. Everyone else works in Slack.

## 3. Where each role works (demo: Slack for all, in English)

| Role | Puts in | Gets back | In the real product |
|---|---|---|---|
| Rep (distributor) | Voice note after each visit, one-tap confirm | Pre-visit briefing with the answer | WhatsApp |
| Wholesaler account manager | Counter notes | Weekly field summary | WhatsApp |
| Territory owner | Plan approval, approvals, corrections | Monday brief; situation packs to approve | Teams or email + the screen |
| Brand | Decisions | Alerts when material, as totals only | Slack or Teams |

Push, never pull. Quiet rules: no change, no message. 1:1 DMs only, no mixed-tier channels.

## 4. Which Longbow workflows the prototype covers (added 24 Nov)

The inference manual lists Longbow's workflows with what each must measure and which model it needs. That table predates the signals-up / actions-down loop, so it lacked the prototype's main flow; it is added here as row 8.

| # | Workflow | In the prototype? | How | Tests | Proven instead by |
|---|---|---|---|---|---|
| 1 | Country go/no-go, TAM, competitor scan (Enter) | **No** (seeded) | Market facts are seeded with source labels; the live sweep is out of scope | — | The Deltrian country run (application challenge #1; see §10) |
| 2 | Distributor/importer sourcing and shortlist (Enter) | No | — | — | The Deltrian country run (§10) |
| 3 | Territory Plan drafting (Run) | **Light** | Step 0: code builds the numbers from seeded facts; the planner writes summary and priorities from code numbers only; owner approves Open → Live. Plan context goes first in every prompt (caching order) | G2, G3 | Full planning on real sweep data after the deadline (§10) |
| 4 | Reconcile plan vs ERP/CRM actuals, "At risk" (Run) | Stand-in only | The pattern count in code; optional P3 scores an approved action against its leading indicator on seeded week-2 data | A7, P3 | ERP/CRM intake, later |
| 5 | Plan Q&A and agent chat with partners (Run) | **Yes** | Rep briefing (step 8), ask the plan (step 7b), the questions in B1/B2; online, so speed matters | A1, A10, B1–B2, I1, I2 | — |
| 6 | Lead generation and outreach for distributors (Fill) | No | — | — | Later stage |
| 7 | Cross-customer knowledge base | No | Nothing to search at 12 outlets and one action library | — | At real volume |
| **8** | **Field signal capture** (voice or text → transcript → typed signal on a gap → one-tap confirm) | **Yes: the core** | Near-online (summary back within 30 s); small model structures, larger model for planner, situation pack and briefs; every confirm/correct stored as a label | A1–A6, A8, G1, I1, I3, P1, P2 | — |

Row 8 in the manual's terms: measure transcription accuracy on product terms, extraction accuracy per field, cost per confirmed signal and correction rate; it is also the first workflow where post-training pays off, because rep corrections are narrow, labelled data.

**Not in the prototype:** self-hosted models and fine-tuning. Fake data can't teach a model anything real; they start with real corrections and outcomes from the Deltrian run.

## 5. Product stack (what the prototype runs on)

How it is *built* (Board, builders, sandbox) is in `longbow-software-factory.md`. This is what *runs*.

| Layer | Choice |
|---|---|
| Agent runtime | **eve**: six agents (planner, intake, structuring, routing, briefs, ask), memory off |
| Channel | **Slack** via eve channels; demo in **English** |
| Screen | **Next.js on Vercel**, live updates |
| Store | Supabase Postgres (EU region): market facts, plan, signals, patterns, actions, plays, standing rules, traces, labels; tier walls as row-level security |
| Models | Through our router (or AI Gateway for the demo only, noted as a deviation, with the inference region set on every request). Small open model (e.g. Mistral Small, EU) for structuring; larger model (e.g. Mistral Large) for planner, situation pack and briefs; one route switchable to the DeepSeek deployment on Baseten (test I1) |
| Voice-to-text | **First choice: Mistral Voxtral Mini Transcribe V2** (EU, about $0.003/min), with a context-bias word list of product terms and outlet names (0W-20, dexos2, DX2, garage names); context biasing is optimised for English. **Backup: GPT-4o mini Transcribe via AI Gateway** (no extra account). Same router, same trace row. Decide on the first run of test I3 |
| Data | Fake data only |

## 6. Reuse vs build

*To be confirmed by the reuse review of the Deltrian run (27 Nov, `longbow-weekend-build-plan.md` §3).*

**Reuse from the full Longbow prototype**
- The deterministic model: sizing, the coverage / share / spec gap split, capture against target (pure code, ports cleanly)
- Seeded Switzerland data and the Territory Plan layout, with the market picture (size + who holds it)
- The Open → Live transition with provenance
- The Auditor rules (already in JavaScript and Python)
- Parts of the TypeScript design system for the screen (expect rewiring: it has never talked to a real backend)

**Build new**
- The six eve agents, including the planner (summary and priorities from code numbers only) and the ask agent (four fixed queries)
- A small Supabase schema: market facts, plan, signals, patterns, actions, plays, standing rules, traces, labels (every confirm, correct, approve, reject and change)
- Signal-to-gap placement in structuring
- The one-screen Next.js page with the Build plan button
- Tier walls through the API
- The Slack app

**Leave out:** the live sweep engine (the plan is built from seeded market facts), the review queue, the other agents, ERP/CRM intake, WhatsApp, rings, self-hosted models, fine-tuning.

## 7. The tasks

Moved on 27 Nov to **`longbow-vx-board-tasks.md`** (VX-01 to VX-14). The original list here (VX-01 to VX-11) predated tests A8–A11 and U1–U4; the new list adds VX-12 coaching, VX-13 ask the plan and VX-14 the standing-rule gate, and widens VX-02, VX-05, VX-06 and VX-07. Schedule: `longbow-weekend-build-plan.md`.

## 8. Proof for Vercel X

- **Demo link:** the one screen live on longbow.team, plus the under-two-minute recording: plan built and approved, then the Slack loop.
- **Build clip:** 30 seconds of `vercel board inspect` with three agents working in parallel (see the factory doc).
- **One line in "Anything else":** *"Longbow is built by one founder and a crew of coding agents coordinated on Vercel Board; its agents run on eve; everything deploys on Vercel."*
- **If I1 and P1 pass, one more line:** *"Every correction from the channel is captured as training data, and the model behind each agent is ours to swap."*
- **Count to report:** tasks done, PRs merged after approval, tests run by the watcher.

## 9. Decided: one version of the prototype (27 Nov)

On 24 Nov the Docs artifact "Longbow Software Factory & Vercel X Prototype" described a different prototype (a mock now and the build in December; a 5W-30 voice-note story across outlet, wholesaler and distributor; no Territory Plan). **Decided by Nicolas, 27 Nov:** this spec stands, in full scope, built as a **live prototype on longbow.team this weekend**, after a short reuse review of the Deltrian run. The Docs artifact is superseded. The 5W-30 note can still join later as a second signal on the share gap. Fallback if the build is not running by the Saturday 18:00 checkpoint: application Stage = Idea (`longbow-weekend-build-plan.md` §2).

## 10. After the deadline: the Deltrian run, and how it joins the prototype (added 24 Nov)

The prototype proves the loop on an invented plan. The Deltrian run proves the plan itself on real data: that Longbow can find the real market (size, distributors, wholesalers, competitors) from public sources, with every figure traced to a page that was read. That is application challenge #1, and it covers workflows 1 and 2 of §4, plus 3 on real data. It runs in the full Longbow prototype (sweep, channel reader, Auditor), not in this app.

**Order**

| When | What | Proves |
|---|---|---|
| This week | Vercel X prototype on an invented Swiss plan | The loop: signals up onto the plan's gaps, actions down |
| Dec – Jan | Deltrian country run in the full prototype, checked against what Deltrian's own people know | The plan: the outside-in picture holds on a real country |
| After both, before Demo Day | The two join: the Deltrian plan becomes the plan the loop runs on | Real plan, real signals, one loop: the Demo Day story |

**What carries over from the run into the prototype**

1. **The real plan replaces the invented one.** The run's market picture, gaps and target become the plan that signals land on, instead of fake Switzerland.
2. **The sources that worked.** The learned source registry (F-043) keeps only pages that were read and cited by a figure that passed the Auditor; the next country starts from them.
3. **The first real labels.** Deltrian's corrections to the run ("that distributor is industrial only", "you missed this importer") go into the same label store as the prototype's taps (test P1): the start of the real eval set, and later of a tuned small model (`longbow-academy.md`, Lesson 31).
4. **What a model can do vs. what code must do.** The first run had the model recall sources instead of reading them (34 facts recalled, 26 rejected by the Auditor). The next run shows which steps are now reliable enough to automate.

**Gates before any real Deltrian data enters the prototype**

- The data-handling note is written (where data is stored, who sees it, deletion): `longbow-software-factory.md` §10, item 9.
- The wall and storage tests pass: B1–B3 and C3 in `longbow-slack-loop-test-brief.md`.
- A live run works outside the Claude desktop app: the sweep engine on a server (F-025), or the run is done in the desktop app and its output imported.

Until all three hold, the prototype stays on invented data.
