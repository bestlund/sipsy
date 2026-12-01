# Sipsy

Ad-free party drinking game for you and your friends. One person hosts, everyone joins with a
4-letter room code (or QR) and plays on their own phone.

## How it works

- **Next.js** (App Router), deployed on **Vercel**.
- **Supabase Realtime** only: one broadcast channel per room (`sipsy:CODE`) plus presence.
  No database tables, so nothing to migrate.
- The **host's phone is the source of truth**. It runs the game engine (`lib/game.ts`),
  applies players' actions and broadcasts the full state (on every change + a 5 s heartbeat).
  Its state is also saved in localStorage, so the host can refresh without losing the game.
- If the host disappears for 15 s, any player can tap **Take over as host** and the game continues.
- Players are identified by a random id in localStorage, so reloading or reopening the link
  keeps your sips.

## Round types

| Type | Who drinks |
| --- | --- |
| Estimate | Furthest from the answer: +3. Closest hands out 2 (4 if exact). |
| Most likely to | Everyone votes; the most-voted drinks one per vote. |
| Hot take | Agree/disagree; the minority drinks 2, a tie means everyone drinks 1. |

Not answering in time costs 1 sip. Sips go into your **sip account**; tap *Drink* when you've
actually drunk them.

Questions live in `lib/questions.ts` – add your own there.

## Dev

```bash
cp .env.example .env.local   # fill in Supabase URL + anon/publishable key
npm install
npm run dev
npm test                     # engine tests
```

Without Supabase env vars the app runs in **offline demo mode** (rooms work between tabs in one
browser via BroadcastChannel). Add `?tab` to a URL to make a tab its own player when testing
with Supabase on one device.

## Deploy (Vercel)

```bash
npm install
npx vercel --prod      # first time: log in + accept the defaults (Next.js is auto-detected)
```

Supabase defaults (project `sipsy`, publishable key) are baked into `lib/transport.ts`, so no env
vars are needed. Override with `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`.

`tests/e2e_flow.py` is a Playwright script that plays a full 3-player game against a running
instance (`python3 tests/e2e_flow.py https://your-url`).
