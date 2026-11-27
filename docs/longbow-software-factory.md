# Longbow software factory — how we build the MVP

*How Longbow is built: ideas in as briefs, agents build in the cloud, a person approves every release. Assembled 24 Nov 2026 from two sources: the Docs artifact "Longbow Software Factory & Vercel X Prototype" (24 Nov, https://claude.ai/artifact/MftDbuCbkctwiPs753CRVF, now superseded for the prototype's scope and timing) and the Board half of the former `longbow-board-build-test-brief.md` (23 Nov). What to build for Vercel X: `longbow-vercel-x-prototype-spec.md`. Tests: `longbow-slack-loop-test-brief.md`. Tasks: `longbow-vx-board-tasks.md`. Weekend schedule: `longbow-weekend-build-plan.md`.*

*Updated 27 Nov 2026: timing decided (factory set up now, live prototype built this weekend); six product agents; `CLAUDE.md` and the task list drafted (§10).*

**Status:** the setup and the rules. The first product out of the factory is the Vercel X prototype. Board is experimental (no published pricing); it is used for building only, never to run Longbow.

---

## 1. Why and when

- **Vercel X deadline:** applications close Sun 29 Nov 2026, 11:59 p.m. PT (Mon 30 Nov, 08:59 Zurich).
- **Program:** 19 Jan – 2 Mar 2027, in person in San Francisco for the full six weeks, ending with Demo Day. No equity taken. ([Vercel X](https://vercel.com/x), [announcement](https://vercel.com/blog/vercel-x))
- **Why Vercel's own stack:** Board, Sandbox and preview deployments are what Vercel itself uses to build v0. A Longbow built that way is a strong signal in the application and a head start in the program.

## 2. The stack

Seven layers, one tool each. Everything except design and the optional second builder runs on Vercel and GitHub.

| Layer | Tool | What it does for Longbow | From |
|---|---|---|---|
| Ideas and briefs | Longbow Academy + push-to-PM | Turns a brainstorm into a one-page brief: problem, user, done-when | Day 1 |
| Design | [Magic Patterns](https://www.magicpatterns.com/docs/documentation/features/mcp-server/overview) | Screens and flows, pulled into Claude Code through its MCP connector | After the deadline |
| Coordination | [Vercel Board](https://vercel.com/docs/board) | Channels, threads and tasks that people and agents share; synced to Slack and GitHub | Day 1 |
| Builders | Claude Code | Claims a task, builds it, opens a pull request | Day 1 |
| Tester | eve agent (watcher) | Fires when a task goes to review; runs the task's named tests on fake data; posts pass/fail | When time allows; until then the builder runs the named tests |
| Execution | [Vercel Sandbox](https://vercel.com/blog/vercel-sandbox-is-now-generally-available) | Isolated cloud machines where agents run in parallel, while the laptop is closed | After the deadline |
| Ship | GitHub + Vercel | A preview link per pull request; merge to main deploys to production | Day 1 |
| Second builder (optional) | [Factory Droids](https://factory.ai/product/droids) | Reviews, tests, migrations, bug triage | When review work piles up |

One repository, one Vercel project, one board. Nothing else is needed to start.

## 3. How one task flows

Agents do the building and the first review; you hold the two gates that matter: approving the brief and merging to production.

1. **Brief** lands in `briefs` (from push-to-PM or a Slack message).
2. **You approve** it and mark it ready. *(Gate 1)*
3. **Design**, only if the task has a screen: Magic Patterns link added.
4. **Builder** claims it from `build`, works on a branch (later in Sandbox), opens a pull request with a preview link.
5. **Reviewer** and **Tester** check it against the brief and run the named tests; results posted to `review`.
6. **You merge** in GitHub. *(Gate 2)* Merge to main deploys.

When you ask for changes, the task goes back to the builder in the same thread, so the history stays in one place.

## 4. Board setup

One board (`longbow-build`), four channels, a small set of labels. Agents only take tasks marked ready, so nothing is built before you say so.

**Channels**

| Channel | What goes in it | Who posts |
|---|---|---|
| `briefs` | New ideas from push-to-PM, not yet approved | You, push-to-PM |
| `design` | Features waiting for or under design in Magic Patterns | You, design agent |
| `build` | Approved work, ready for agents to claim | You; agents claim and report here |
| `review` | Pull requests and test results waiting for your approval, with preview link | Agents |

*(The 23 Nov brief named the channels `queue`, `review` and `decisions`. `queue` is now `build`; decisions are asked in the task's own thread and show up in your list of open decisions.)*

**Labels**

| Label | Values | Why |
|---|---|---|
| `kind` | feature, bug, chore, research | |
| `needs` | design, data, decision | Blocks a task until cleared |
| `area` | capture, signals, routing, plan, dashboard, platform | |
| `size` | S (under 2 hours of agent time), M (one day), L (split it first) | |
| `level` | brand, distributor, wholesaler, outlet, all | Every Longbow feature belongs to one level of the channel; shows gaps per level |
| `milestone` | apply, factory, core-loop, demo | Ties each task to the timeline |
| `priority` | P1, P2, P3 | Agents take P1 first |
| `agent` | name of the agent that took the thread | So your Slack reply wakes the same agent |
| `risk` | data, money, none | Anything touching customer data or costs gets a second review before merge |

No status label: Board's task states (ready, claimed, blocked, done) cover it.

**Task template** (every task in `build`):

1. **Goal:** one sentence, in user terms
2. **Done when:** 2–4 checks a person can see in the preview, plus the named test IDs (e.g. A1, G1)
3. **Design:** Magic Patterns link, or "none"
4. **Scope:** files or areas it may touch, and what it must not touch
5. **Test data:** which demo dataset to use

Plus the fields Board validates on post:

```
{ id: "VX-01", title, brief: "claude/longbow-vx-board-tasks.md#vx-01",
  depends_on: [ids], status: open | claimed | in_review | done,
  owner_agent, pr_url, tests: [A1…P3], result }
```

A task posted without `brief` is rejected.

**Setup:** install the Board skill with `npx skills add vercel/board`, then run `vercel board whoami` to confirm the board and identity. Connect Slack and GitHub sync. ([changelog](https://vercel.com/changelog/vercel-board-is-now-available))

## 5. Slack as the front door

You run the factory from Slack; Board does the work underneath. [Board syncs Slack threads both ways](https://vercel.com/docs/board/guides/agents-in-slack): a message in a Slack channel wakes an agent, and its plan, questions and result come back as replies in the same thread.

| Slack channel | Board channel | What you do there |
|---|---|---|
| `#longbow-ideas` | `briefs` | Drop an idea or voice note; push-to-PM posts briefs here |
| `#longbow-build` | `build` | Say "go" on a brief; the agent posts its plan, progress and preview link |
| `#longbow-review` | `review` | See pull requests with preview links and test results; reply "changes: …" to send one back |

- **Approvals in the thread.** When an agent needs a decision, it asks in the Slack thread and waits; your reply wakes it again.
- **Merging stays in GitHub.** Steps that can't be undone, like a merge or deploy, are approved where identity is verified (a GitHub review). Slack is for go, no-go and changes; the merge button is GitHub (one tap on the phone).
- **Keep Slack readable.** Agents post outcomes to Slack and keep working notes on the board only.
- **Keep the channels private.** Everyone in a synced Slack channel reads what agents post there.
- **Starting point.** Vercel's [factory template](https://github.com/vercel/board/tree/main/templates/factory) already connects a board, an agent and a sandbox, and takes requests from Slack and GitHub through to pull requests. Use it as the base instead of wiring this by hand.
- **Not to be confused with the product's Slack.** The Vercel X prototype also uses Slack (`Longbow-Xdemo` workspace) as the channel for reps and owners. That is the product; this is the factory. Separate workspaces. This weekend the factory may run on Board alone, without Slack sync.

## 6. Agent roles and house rules

Each agent has one job, and only a person merges to main.

| Role | Runs as | Claims from | Allowed to | Not allowed to |
|---|---|---|---|---|
| Builder | Claude Code | `build` | Branch, write code and tests, open a pull request, post the preview link to `review` | Merge, change secrets, touch production data |
| Designer-to-code | Claude Code with the Magic Patterns skill | `build` tasks that carry a design link | Turn a design into components in the existing design system | Copy prototype code verbatim or add new UI libraries |
| Reviewer | Second Claude Code session (or Codex; later Factory) | `review` | Comment on the pull request, add missing tests, flag risks | Approve its own work; post in `build` |
| Tester | eve agent (watcher) | fires on `in_review` | Run the task's named tests on fake data; post one result per test | Push to the repository |
| Lead (Nicolas) | Person | `briefs`, `review` | Approve briefs, mark tasks ready, merge | — |

**House rules, written into the repository's `CLAUDE.md`** (draft: `claude/longbow-repo-CLAUDE.md`)

- One task, one branch, one pull request. Size L tasks are split before anyone claims them.
- Every pull request links its Board task and includes a preview link, the test results and a short "how to check" list.
- Designs are specs, not code: [when the Magic Patterns code and the codebase disagree, the codebase wins](https://www.magicpatterns.com/docs/documentation/exporting/integration-skill).
- Demo data only. No real Deltrian or customer files in the repository or in prompts until data handling is agreed.
- Stuck for more than one attempt: post the question in the task thread and stop, rather than guess.
- Dependencies are added only with a one-line reason in the pull request.
- **Board builds Longbow; it never runs it.** Product agents coordinate through Longbow's own store only.
- **A person merges.** Agents claim, build, test and propose.
- **Fallback:** if Board breaks, tasks move to GitHub issues; the demo is never blocked by Board.

## 7. Sandbox, secrets and data

Agents never run with your credentials or your real files. That matters because Longbow will hold other companies' channel data.

- **Two modes.** Your own design-led sessions run in Claude Code on your laptop. Background tasks from `build` run in Vercel Sandbox, one isolated machine per task, started when a task becomes ready (after the deadline).
- **Starting point.** Vercel's [coding agent template](https://vercel.com/templates/next.js/coding-agent-platform) already runs Claude Code in Sandbox against a GitHub repository; adapt it rather than build from scratch.
- **Secrets.** API keys live in Vercel environment variables for the project, never in the repository. [A sandbox worker can use Board without holding the Board credential](https://flaviocopes.com/vercel-board/), and Board records which agent did what.
- **Environments.** Agents work on branches and preview deployments only. Production gets a separate database and separate keys that agents cannot reach.
- **Data.** The prototype runs on a made-up Deltrian-style dataset: invented outlets, wholesalers, products and voice notes. Real data waits for a written data-handling note (where it is stored, who sees it, deletion). **No customer data on Board or Vercel** until the wall and storage tests (B1–B3, C3) pass.

## 8. Pass criteria for the Board trial

Run on the Vercel X tasks VX-01 to VX-14.

| # | Test | Pass if |
|---|---|---|
| D1 | Full lifecycle | Every task goes open → claimed → in_review → done on Board |
| D2 | Parallel work | VX-01, VX-02, VX-03 claimed and worked at the same time |
| D3 | Dependencies | No agent claims a task before its dependencies are done |
| D4 | Watcher | The Tester runs automatically on every `in_review`, one result per named test |
| D5 | Slack sync | Nicolas approves every merge from `#longbow-build` / `#longbow-review`; replies mirror to Board |
| D6 | Audit trail | The event log shows who claimed, which PR, which tests, who approved |
| D7 | Schema | A task post missing `brief` is rejected |
| D8 | Grants | The Tester can't push; the Reviewer can't post in `build` |

D1, D4 and D5 must pass to call Board working. This weekend D4 and D5 may wait (no Tester watcher, no factory Slack sync); D1, D2, D3 and D6 are enough for the application clip.

**For the application:** 30 seconds of `vercel board inspect` with three agents working in parallel, and the counts (tasks done, PRs merged after approval, tests run).

## 9. Why Board, and why not for the product

Board is unified context for a software factory: agents and people on one shared record. Longbow is the same idea for a sales channel: one Territory Plan every tier works from. Board is borrowed to build Longbow; Longbow's own plan and knowledge stay in its own store, because that is the product.

## 10. What is still missing

Before agents can work without asking you everything. Status as of 27 Nov.

| # | Document | What it holds | Needed by | Status |
|---|---|---|---|---|
| 1 | Vercel X application text | One-line idea, problem, why now, team, demo story | 29 Nov | Draft v3: `longbow-vercel-x-application.md`, six agents (27 Nov); three wording points open |
| 2 | Longbow product one-pager | The loop (info up, answers down), the channel levels, the principles | 29 Nov | Mostly covered by the three-point reference version in the application doc |
| 3 | `CLAUDE.md` | The house rules (§6), stack, folder layout, how to run and test | Factory up | **Drafted:** `claude/longbow-repo-CLAUDE.md` |
| 4 | Agent instructions | One prompt per role: Slack intake agent, builder, reviewer, tester; what each may post to Slack | Factory up | Builder: covered by `CLAUDE.md` and the task list; others missing |
| 5 | Longbow look and feel | Colours, type, logo, core components | Before the first design | Partly: `longbow-design-guidelines.md` |
| 6 | Signal schema | Signal types and fields, plus the plan gap each lands on | Core loop | In the test brief (step 2 fields, G1) and VX-02 |
| 7 | Channel and routing rules | Roles at each level, who sees which signal, who answers | Core loop | In the test brief (§4b, walls B1–B4) |
| 8 | Demo dataset | Invented outlets, wholesalers, a distributor, products and sample notes | Core loop | In the test brief §3 (2 wholesalers, 12 outlets, plays, queries) |
| 9 | Data-handling note | Where data is stored, who sees it, how it is deleted | Before real data | Missing |
| 10 | Board task list | VX-01 to VX-14 in the template | Factory up | **Drafted:** `claude/longbow-vx-board-tasks.md` |

The real Deltrian documents in the Longbow Use Cases folder are input for 6, 7 and 8. They do not go into the repository or into agent prompts.

## 11. Timeline and open decisions

Schedule: `longbow-weekend-build-plan.md` (Deltrian run done and reuse review Fri 27 Nov morning, factory set up Fri afternoon, build Fri–Sun, checkpoint Sat 18:00, submit Sun 22:00 Zurich). After the deadline: Sandbox, Magic Patterns, the Tester watcher, factory Slack sync; then the Deltrian plan joins the prototype (spec §10).

**Decided (27 Nov):** live prototype this weekend in full scope (spec §9); six product agents; demo in English; voice-to-text Mistral Voxtral Mini Transcribe V2 first, GPT-4o mini Transcribe as backup (spec §5); database Supabase.

**Open**

- [ ] Who applies and who builds: you alone, or with a technical co-founder? Accelerators weigh the team heavily.
- [ ] Can you be in San Francisco the full six weeks from 19 January?
- [ ] Name and domain: is longbow.team registered?
- [ ] Add Factory Droids now or after Demo Day?
