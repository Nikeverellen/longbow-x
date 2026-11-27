# Slack setup: Longbow app in Longbow-Xdemo (VX-01)

One Slack app, **Longbow**, in the `Longbow-Xdemo` workspace. Four test users, each in a 1:1 DM with the bot. No channels: the app has no `channels:history` or `groups:history` scope, so it cannot read any channel, and a mention in one only gets a pointer to the DM.

| Persona | Slack user | Persona ID | Tier |
|---|---|---|---|
| Marco, sales rep (Zug & Luzern) | test user 1 | `marco` | Distributor |
| Sandra, account manager (AutoTeile Mitte AG) | test user 2 | `sandra` | Wholesaler |
| Nicolas, territory owner (Switzerland × PCMO) | test user 3 | `nicolas` | Distributor |
| Brand X, brand manager (OEM range) | test user 4 | `brand_x` | Brand |

## Steps (Nicolas, with your accounts)

1. **Create the app.** At <https://api.slack.com/apps> choose *Create New App → From a manifest*, pick `Longbow-Xdemo`, and paste [`longbow-app-manifest.json`](./longbow-app-manifest.json). Replace `REPLACE-WITH-DEPLOYMENT-HOST` with the deployment's host (the preview of this branch, or production later). Slack verifies the URL, so the deployment must be up first; you can also leave the URL out at creation and add it under *Event Subscriptions* after deploying.
2. **Install it** in the workspace.
3. **Set Vercel env vars** on the project (Preview and Production):
   - `SLACK_BOT_TOKEN`: *OAuth & Permissions → Bot User OAuth Token*
   - `SLACK_SIGNING_SECRET`: *Basic Information → Signing Secret*
   - `LONGBOW_SLACK_PERSONAS`: the four Slack user IDs (profile → ⋮ → *Copy member ID*), as `{"U…":"marco","U…":"sandra","U…":"nicolas","U…":"brand_x"}`
4. **Deployment Protection.** Slack cannot pass Vercel Authentication. Either exempt the branch domain, or append `?x-vercel-protection-bypass=<secret>` to both Request URLs.
5. **Check (VX-01 done-when).** Each of the four users opens a DM with Longbow and sends `hello`. Each gets `Hello <name>. You're set up as <role> (<tier> tier, <scope>).` Mention `@Longbow` in any channel: it only answers "Longbow only works in a direct message…".

Alternative to steps 1–3: `npx eve add channel/slack --agent intake` with Vercel Connect, which creates and installs the app for you and keeps the token out of env vars. It rewrites `agents/intake/agent/channels/slack.ts`; keep the hooks when it does.

## What answers

`agents/intake/agent/channels/slack.ts` decides every message in code with `lib/personas` and never starts a model turn yet:

- known persona, DM, greeting → reply naming name, role, tier and scope
- known persona, DM, anything else → a holding reply (VX-05 replaces this)
- unknown Slack user → silence
- mention anywhere but a DM → pointer to the DM, no persona data
