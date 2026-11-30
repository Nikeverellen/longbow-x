# Demo runbook (VX-10)

How to run, time and record the Vercel X demo (test brief §4, steps 0–9) on **longbow.team**. Fake data only.

## Before you record

1. **Reset the demo state** in the Supabase SQL editor (deletes the demo run's rows, keeps the seed):

   ```sql
   begin;
   delete from public.held_messages;
   delete from public.pattern_signals;
   delete from public.actions;
   delete from public.patterns;
   delete from public.play_uses;
   delete from public.signals where source in ('text', 'voice');
   update public.standing_rule set status = 'removed', removed_by = 'nicolas', removed_at = now(), removal_words = 'demo reset' where status <> 'removed';
   update public.plays set record_uses = case id when 'P-02' then 3 else 0 end, record_kept = case id when 'P-02' then 2 else 0 end;
   update public.plans set status = 'open', approved_by = null, approved_at = null, summary = null, priorities = '[]'::jsonb where id = 'plan-ch-pcmo';
   commit;
   ```

   Labels and traces are append-only and are kept (rule 9).

2. Open three Slack windows side by side, signed in as **Sandra**, **Nicolas** and **Brand X**, plus Marco on a phone or a fourth window. Open **longbow.team/owner** (the screen) next to them.

## The run (under 2 minutes)

| Step | Who | Send / tap | Expect |
|---|---|---|---|
| 0 | Nicolas | **Build plan** on longbow.team/owner (or DM `build plan`) | draft in his DM; **Approve** → the screen turns **Live** |
| 1 | Marco | voice note: *"Garage Müller in Zug, they want 0W-20 for hybrids, they're on Castrol now, delivery was late twice."* | summary with Confirm / Correct within 30 s |
| 2 | Marco | **Confirm** | "Saved." |
| 3 | Marco | *"Auto Keller in Luzern, same thing, they want 0W-20 for their hybrids."* → **Confirm** | Saved; the screen shows the signals |
| 4 | Sandra | *"Garage Rossi is asking again for 0W-20 hybrid, we have nothing in the range."* → **Confirm** | Saved |
| 5–6 | — / Nicolas | (code counts) | Nicolas gets the situation pack: **8 outlets via 2 wholesalers**, spec 50% of the gap to 18% |
| 7 | Nicolas | **Approve** | action recorded; Brand X gets its alert (step 9) |
| 7b | Nicolas | *"How many outlets asked for 0W-20 this month, and where is my biggest gap?"* | "8 outlets via 2 wholesalers … Biggest gap: spec, 50% …" |
| 8 | Marco | *"Briefing for tomorrow, Garage Müller"* | the answer, the P-01 / P-03 tips; tap **P-01 used** |
| 9 | Brand X | (receives) | "Central Switzerland × PCMO: 0W-20 on the spec gap, 8 outlets, distributor action approved" |
| 10 | Nicolas | `monday brief` | opens with the run summary counted in code |

Optional 15 s of A9 at the end: Nicolas *"Nothing goes to Garage Müller without my yes."* → Confirm → Marco's next Müller briefing is held → Send.

## Checks that need the live system

| Test | How | Where it stands |
|---|---|---|
| **C2** kill and resume between steps 6 and 7 | each Slack message is one journey (`J-note-<channel>-<ts>`), so a re-delivered event or a repeated tap does nothing twice; covered by `tests/C2.test.ts` | ✅ in tests; on the live system, Slack's own retries hit the same guard |
| **I2** speed per step | run A1 10 times, then `npm run report:speed -- --since <start of the runs>` (needs `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) | ⏳ needs the 10 runs |
| **P2** improvement loop | `npm run eval:structuring` (needs the Supabase vars and `MISTRAL_API_KEY`); promote `prompts/structuring-candidate.md` into `STRUCTURING_INSTRUCTIONS` only if it holds | ⏳ needs corrections from the field (10–20 cases) |
| **C6** off Vercel | see below | answered, not run |
| Recording | one take of steps 0–9, under 2 minutes, screen + Slack | ⏳ Nicolas |

## C6: does it run off Vercel?

**Answer: yes in principle, not tested.** eve supports self-hosting (`eve build` produces a Nitro server per agent; see eve's *Self-Hosting* guide), the store is Supabase over HTTPS, Mistral is called directly, and Slack only needs a public URL. What is Vercel-specific today:

- AI Gateway for any non-Mistral route (none is used today) and its OIDC authentication.
- eve's durable workflows run on Vercel Workflow; self-hosted they need eve's own workflow backend.
- The screen is a plain Next.js app and runs anywhere (`next start`).

So the agents and the screen should run elsewhere with the same environment variables; the run itself is not done.
