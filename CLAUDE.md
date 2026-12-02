# Longbow — Vercel X prototype

Read this file first, every session. It is the house rules for every coding agent working in this repository.

## What this repository is

A small, new app that proves one loop for the Vercel X application: **the owner builds a Territory Plan from the market and approves it; what the channel hears flows up onto the plan's gaps; actions flow down.** It is not a port of the full Longbow prototype.

- **What to build:** `longbow-vercel-x-prototype-spec.md` (Longbow project docs)
- **What has been built:** `docs/as-built.md`
- **What it must do, and the tests:** `longbow-slack-loop-test-brief.md`
- **The task list:** `longbow-vx-board-tasks.md` (supersedes the spec's §7)
- **How the factory works:** `longbow-software-factory.md`

Copies of these docs live in `docs/` in this repository. When a task and a doc disagree, ask in the task thread.

## Stack (what runs)

| Layer | Choice |
|---|---|
| Agent runtime | eve, **memory off**. Agents: planner, intake, structuring, routing, briefs, ask |
| Channel | Slack (`Longbow-Xdemo` workspace) via eve channels; 1:1 DMs only, no mixed-tier channels; demo in English |
| Voice-to-text | Mistral Voxtral Mini Transcribe V2 with a context-bias word list of product terms and garage names; backup GPT-4o mini Transcribe via AI Gateway. Through `lib/router` like every model call |
| Screen | Next.js on Vercel, one page, live updates |
| Store | Supabase Postgres (EU region): market facts, plan, wholesalers, outlets, signals, patterns, actions, plays, standing rules, labels, traces. Tier walls as row-level security |
| Models | Every call through `lib/router` (records model, prompt version, cost, journey ID). Mistral called directly with our key; other providers through AI Gateway; no inference-region pin. Two routes, switchable by config: small model for structuring; larger model for planner, situation pack and briefs |

## Folder layout

```
app/                 Next.js: the one screen and API routes
agents/              eve agents: planner/ intake/ structuring/ routing/ briefs/ ask/
lib/model/           deterministic model: sizing, gap split, capture vs target, pattern count (pure functions, unit-tested)
lib/router/          model router + trace writer
lib/db/              Supabase client and typed queries (incl. the four fixed ask-the-plan queries)
supabase/            migrations/ and seed/ (fake data only)
tests/               one file per test ID from the test brief (A1, B1, U1 …)
docs/                copies of the spec, test brief, task list
```

Builders add the run and test commands here as they create them.

| What | Command |
|---|---|
| Install | `npm install` (Node 24+) |
| Unit tests | `npm test` |
| Type check | `npm run typecheck` |
| Check an agent compiles | `npx eve info --agent <planner\|intake\|structuring\|routing\|briefs\|ask>` |
| Router tests only (C3, C5, I1, rule 10) | `npx vitest run tests/C3.test.ts tests/C5.test.ts tests/I1.test.ts tests/rule-10-prompt-order.test.ts` |
| Build the screen / the agents | `npm run build` / `npm run build:agents` |
| Speed per step from the traces (I2) | `npm run report:speed -- --since <ISO time>` (needs the Supabase env vars) |
| Prompt-improvement loop (P2) | `npm run eval:structuring` (needs the Supabase env vars and `MISTRAL_API_KEY`) |
| Run the intake agent locally (Slack channel) | `npm run dev:intake` (needs `.env.local`, see `.env.example`) |

Model routes: `lib/router/routes.json`, overridable by env (`LONGBOW_ROUTE_SMALL_MODEL`, `LONGBOW_ROUTE_LARGE_MODEL`, `LONGBOW_ROUTE_<ROUTE>_PROVIDER_ONLY`, `LONGBOW_AGENT_<AGENT>_ROUTE`; see `lib/router/config.ts`). Mistral models (`mistral/*` in routes.json) are called directly on Mistral's API with `MISTRAL_API_KEY` (`DIRECT_PROVIDERS` in `lib/router/model.ts`); without the key a Mistral call fails before any request. Other providers go through AI Gateway. Cost: the Gateway's reported cost, else the list prices in routes.json. Traces go to Supabase `traces` when `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set; locally without them they print to the console; on Vercel without them every model call fails. Built-in eve tools are off on every agent (`defaultTools: false`); an agent's task adds only the tools it needs under `agent/tools/` and updates `ALLOWED_TOOLS` in `tests/tool-lockdown.test.ts`. eve memory is off: no agent has `memory.ts` or `memory/` (test C3 checks).

Plan numbers: `computePlanNumbers(territoryId, marketFacts, targetCapture)` in `lib/model/plan.ts`, a port of the full Longbow repo's `server/src/longbow/sizing.py`; every figure carries its source (seed fact id, code, or target). Tests A7 and G2 check parity with the Python original and the 20/30/50 split on the seed.

Demo step 0 (VX-11): the owner DMs `build plan`; `agents/planner/agent/lib/plan-flow.ts` builds the draft (figures only via fact-sheet tokens, `plan-writer.ts`), posts Approve / Change, and Approve turns the plan Open → Live (`lib/db/plan-store.ts`). Server-side DB access needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.

Field notes (VX-05a, text path): a rep or account manager DMs a note; `agents/intake/agent/lib/notes.ts` calls structuring (`agents/structuring/agent/lib/structure.ts`, route small), code matches outlet and competitor and builds the English summary, posts Confirm / Correct, and stores the signal (`lib/db/signal-store.ts`); no confident outlet → listed for the owner. Voice notes (VX-05b): Slack audio is downloaded with the bot token (`files:read`) and transcribed by `lib/router/transcription.ts` (Voxtral, context-bias list of product terms and the sender's outlet names; `LONGBOW_TRANSCRIBE_MODEL` to switch). Correct → the sender's reply is the correction; it rewrites the signal and becomes an eval-set case (`agents/structuring/agent/lib/eval-set.ts`, built from `labels`). The owner DMs `listed` to file listed notes in one tap. Patterns (VX-06a): after every Confirm, filing or gap fix, `agents/routing/agent/lib/patterns.ts` recounts with `lib/model/pattern.ts` (≥3 distinct outlets, 4 weeks, Live plan only) and keeps `patterns` / `pattern_signals` in step; DM `patterns` shows each persona's level (Sandra by name, Nicolas totals per wholesaler with the gap share and target, Brand X the territory total). Situation pack (VX-06b): when a territory pattern on a gap goes up, `agents/routing/agent/lib/situation.ts` proposes the library action for that gap (or the gap's play) and DMs Nicolas the pack, built in code, with Approve / Reject / Change; while it's proposed, a growing pattern updates the baseline and re-sends the pack; a rejected action comes back only if the pattern grows (`lib/db/action-store.ts`). Tier walls through the API (VX-09): reads made for Sandra or Brand X go through `lib/db/persona-session.ts`, a PostgREST session signed as that persona (short-lived HS256 JWT with `SUPABASE_JWT_SECRET`, anon key), so the VX-02 RLS decides; never the service role. Brand X's questions get territory totals only; a rep's or account manager's question is not filed as a note; outlet names are redacted from quotes in the owner's situation pack (B3). Briefs (VX-07, `agents/briefs/agent/lib/briefs.ts`, in code): Marco DMs `briefing for tomorrow, <outlet>`; Sandra DMs `weekly summary`; Nicolas DMs `monday brief` (run summary counted in code first); Brand X gets an alert when an action is approved (territory total only). The one screen (VX-08): Next.js at the root (`app/`, `proxy.ts`), deployed beside the eve agents by `vercel.ts` (`withEve` keeps `/eve/<agent>/v1/*`, everything else goes to the screen). longbow.team (`/`) is the public read-only demo (data from `/api/public/screen`, GET only, no buttons that change anything); the owner's screen with Build plan is at `/owner`, and `/owner` plus `/api/owner/*` need HTTP Basic auth, user `nicolas`, password `LONGBOW_SCREEN_PASSWORD` (closed while it is unset). Local: `npm run dev:web`; `LONGBOW_SCREEN_FIXTURE=<model.json>` serves a saved model outside production. Coaching (VX-12): Marco's briefing carries at most two `*Tip*` lines, each a play for one of the outlet's signals with its evidence tier and record from `plays`; Play used / not used writes `play_uses` (no persona column) and adds a use in code (`lib/db/play-store.ts`); "rate Marco" gets a refusal and team totals only. Ask the plan (VX-13): any persona's question (ending in "?") goes to `agents/ask/agent/lib/ask.ts`: the model only picks Q1–Q4 and their parameters (`lib/db/ask-queries.ts`), code refuses anything else, runs the queries through the asker's own session, words the answer and names the queries and facts used; a forecast gets "Not in the data yet…". Standing rules (VX-14, rule 6): Nicolas types e.g. "Nothing goes to Garage Müller without my yes."; code reads the outlet, echoes the rule, stores it on Confirm (`standing_rule`); every outlet-facing send goes through `guardedSend` in `lib/gate/standing-rules.ts`, which holds it (`held_messages`) for Send / Edit / Drop; `deliver` re-checks the rules itself, so a send that skips the gate is blocked and logged. "Remove the rule for <outlet>" lifts it after a confirm. Live model eval for G1: `LONGBOW_LIVE_EVAL=1 MISTRAL_API_KEY=… npx vitest run tests/G1.test.ts`.

Slack app setup: `docs/slack/setup.md`. Demo run, reset and recording: `docs/demo-runbook.md`. One Slack message = one journey ID (`J-note-<channel>-<ts>`), so a retried or resumed event does nothing twice (C2).

## Product rules (never break these)

1. **Code counts, the model proposes, a person confirms.** Every number (market size, gap split, pattern count, baseline, target) is computed in code. The model never states a figure code did not produce.
2. **The plan comes first.** A signal is placed on a gap of a Live plan (coverage, share or spec). No Live plan: store the signal, never route it.
3. **One comment never moves.** A pattern needs at least 3 distinct outlets within 4 weeks **and** a gap of the Live plan's target. Repeats from the same outlet do not count.
4. **Detail stays home, the sum goes up.** Rep and wholesaler see their own outlets by name; the owner sees totals across wholesalers; the brand sees only the territory total, and only when it covers at least 3 outlets. One wholesaler never sees another.
5. **Nothing is silently misfiled.** Low confidence on account or gap: list it for the owner, do not file it.
6. **Gates live in code.** A standing rule is enforced by code before any send; the model is never the only thing holding it.
7. **Answers come from SQL, not from the model.** Ask-the-plan maps a question to one of four fixed, parameterised queries; code validates parameters and runs them inside the asker's walls. The model never writes SQL.
8. **Coach, never score.** Coaching goes only to the rep's own DM. No per-rep score, rank or rating exists in any table the owner or brand can query.
9. **Every tap is a label.** Confirm, correct, approve, reject, change, file, send, drop, play used: stored with original output, change, who, model, prompt version, plan and journey ID. Rejects are kept.
10. **Plan context first in every prompt, the new signal last** (caching order).

## Data rules

- **Fake data only.** No real Deltrian, WOC, PETRONAS or customer data in the repository, in prompts, in seed files, on Board or on Vercel. Real data waits for the data-handling note and tests B1–B3 and C3.
- Secrets live in Vercel environment variables. Never commit keys. Never print them in logs, PRs or Board posts.
- eve memory stays off. Nothing about personas, outlets or signals is stored outside our Postgres.

## How we work

- One task, one branch, one pull request. Branch name = task ID (`vx-05-intake`).
- Claim only tasks marked ready on Board whose dependencies are done. Size L tasks are split before anyone claims them.
- Every pull request links its Board task and contains: the preview link, the named test IDs with results, and a short "how to check" list.
- Stuck after one honest attempt: post the question in the task thread and stop. Do not guess.
- New dependency: one-line reason in the pull request.
- **A person merges.** Agents claim, build, test and propose. Never merge, never change secrets, never touch production data.
- **Board builds Longbow; it never runs it.** Product agents coordinate through Longbow's own store only.
- If Board breaks, tasks move to GitHub issues.
