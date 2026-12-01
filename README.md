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

## Settings (host, in the lobby)

- **Spice:** Mild / Spicy / Unhinged. A level draws from itself and the one below, leaning to the chosen one.
- **Pace:** Blitz (5 s tap / 9 s type), Fast (8 / 12, default), Chill (15 / 19).
- **Rules:** slowpoke tax (last to lock in drinks 1), interest (sit on sips for 3 min: +1, then +1 every 2 min,
  capped at 25), auto next round. Owe 8+ and the **Debt Collector** gives you 20 s to drink half, or a late fee of 2.
- **Sound:** only the phone with sound on plays it (normally the host, on a speaker). Effects only, or effects + a beat
  that speeds up as time runs out. Everything is synthesised with Web Audio (`lib/sound.ts`), no audio files.

## Round types

| Type | Who drinks |
| --- | --- |
| Estimate | Furthest from the answer: +3. Closest hands out 2 (4 if exact). |
| Most likely to | Everyone votes; the most-voted drinks one per vote. |
| Hot take | Agree/disagree; the minority drinks 2, a tie means everyone drinks 1. |
| Room stats | Everyone secretly types a number about themselves, then guesses the room total. Scored like Estimate. |
| Who said it | Everyone writes an anonymous answer; one is read out and the room guesses the author. Wrong guesses drink 1. Nobody right: the author hands out 3. Everyone right: the author drinks 2. |
| Imposter | Everyone gets a secret word, imposters only the category. Nobody knows how many imposters there are (0, 1, 2 or everyone). Talk in real life, then vote. Wrong votes drink 2, caught imposters 2, and if one gets away every innocent drinks 1. Off by default. |

On Estimate and Room stats you can **double down**: furthest off drinks 6, closest hands out double.

Not answering in time costs 1 sip. Sips go into your **sip account**; tap *Drink* when you've
actually drunk them.

Questions live in `lib/questions.ts` (each has a spice level), result lines in `lib/lines.ts`.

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
