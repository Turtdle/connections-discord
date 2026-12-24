# Connections

Find the four groups of four. A new puzzle every day written by Claude Sonnet (Amazon Bedrock), or make your own
and send the link to friends. Runs as a website and as a
Discord Activity from the same server.

A fan project, not affiliated with or endorsed by The New York Times.

## How it works

- **Daily puzzle** `#N` = days since `PUZZLE_EPOCH`; rolls over at midnight in `GAME_TZ`. The first time anyone asks
  for a day's puzzle the server asks Claude in two steps — *choose four categories (easy / medium / medium-hard / hard)*,
  then *choose the words for those categories* — validates the result (16 distinct words, one group per level), and
  saves it. Tomorrow's is pre-generated so nobody waits. If Bedrock is unreachable a bundled puzzle from
  `server/data/fallback-puzzles.json` is used.
  With `AI_GENERATE=0` (the default in the example settings) the game never calls the AI and costs nothing: it replays
  that file's 105 puzzles in a loop. Set it to `1`, with AWS credentials for Bedrock, for new puzzles from Claude.
- **Prompts** are `server/prompts/system.txt`, `categories.txt`, `words.txt`. Edit them, or override per deployment with
  `AI_SYSTEM_PROMPT` / `AI_CATEGORIES_PROMPT` / `AI_WORDS_PROMPT` (single line, literal `\n`). Try one with
  `npm run generate -w server` (prints, doesn't save).
- **Custom puzzles**: `/new` is the builder. Publishing gives a link like `/p/abc1234`; everyone who opens it plays the
  same board and appears in the sidebar together.
- **Answers never leave the server.** The browser only receives the 16 tiles; every guess is checked server-side.
  Other players only ever see *which colors* you found and how many mistakes — never your words.
- **Rooms** are keyed `guild:channel:puzzle` (web players share `web:lobby`). Progress lives on the server, so a
  refresh restores it.
- **Live sidebar** is 2-second HTTP polling (`POST /api/session`, `GET /api/room`, `POST /api/guess`).
- **Score** = 20 per group found + 5 per unused mistake on a win (max 100), so standings have a number to rank by.
- **Web play needs no login**: a random id in localStorage and an auto-picked guest name (click your row to rename).
- **Discord** (when `DISCORD_*` are set): results card posted to the channel when someone finishes and replaced as
  more finish; a "#N is out!" recap with yesterday's results, season standings and streaks when the puzzle rolls over;
  *Play now!* buttons that launch the activity via `/api/interactions`. Inside Discord all requests go through the
  `/.proxy/` prefix required by the Embedded App SDK.

## Local development

```
npm install
npm run dev          # server on :3001 (+ .env.dev), Vite on :5173
```

Open several tabs with `?user=Alice`, `?user=Bob` to test the sidebar. Local data lives in `.data/results.json`.

## Regenerate a daily puzzle

Throws away that day's puzzle (and everyone's progress on it) and asks Claude for a new one under the current prompts:

```
npm.cmd run regen -w server          # today
npm.cmd run regen -w server -- 4     # puzzle #4
```

Needs `DOMAIN` and `ADMIN_TOKEN` in `.env` (the same token as on your server). Use
`npm.cmd` rather than `npm` if PowerShell complains about execution policy.

## Deploy

Any machine with Node 22 works, behind an HTTPS reverse proxy such as Caddy:

```
npm ci
npm run build
npm start
```

Copy `.env.example` to `.env` for the settings. The scoreboard is a JSON file in `.data/`; set `RESULTS_S3_BUCKET` to
keep it in S3 instead, for hosts whose disk is wiped on deploy.

## Discord setup

1. https://discord.com/developers/applications → New Application → **Activities → Getting Started → Enable**.
2. Activities → URL Mappings: root `/` → your domain.
3. Put `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN`, `DISCORD_PUBLIC_KEY` in `.env` on the server,
   then restart it.
4. General Information → Interactions Endpoint URL: `https://<domain>/api/interactions`.
5. `node set-handler.mjs` so *Launch* opens the activity without an invite message.
6. Bot → Privileged intents aren't needed; invite the bot with *Send Messages* + *Attach Files* to the channels.
