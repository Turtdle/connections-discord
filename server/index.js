import express from 'express';
import { randomUUID, createPublicKey, verify } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getPuzzle, publicView, todayNumber, dailyKey, isDaily, createCustom, pregenerate, regenerateDaily } from './puzzle.js';
import { timingSafeEqual } from 'node:crypto';
import { GAME, publicGame } from './game.js';
import * as rooms from './rooms.js';
import { renderCard, enabled as announceEnabled } from './announce.js';
import { location as resultsLocation } from './storage.js';
import { postRecap, renderRecap } from './recap.js';
import { enabled as aiEnabled } from './generate.js';

// A dev process pointed at the production bucket or bot token would corrupt the live scoreboard and post
// duplicate cards. The container sets NODE_ENV=production; local runs must use .env.dev (see server/package.json).
if (process.env.NODE_ENV !== 'production' && (process.env.RESULTS_S3_BUCKET || process.env.DISCORD_BOT_TOKEN) && process.env.I_KNOW_THIS_IS_PROD !== '1') {
  console.error('Refusing to start: environment contains production RESULTS_S3_BUCKET / DISCORD_BOT_TOKEN but NODE_ENV is not production.');
  console.error('Use `npm run dev` (loads .env.dev) for local work, or set I_KNOW_THIS_IS_PROD=1 if you really mean it.');
  process.exit(1);
}

const PORT = Number(process.env.PORT) || 3001;
const ALLOW_ANON = process.env.ALLOW_ANON === '1';
const ALLOW_WEB = process.env.ALLOW_WEB !== '0'; // no-login play at the public URL, in a shared web lobby
const DIST = fileURLToPath(new URL('../client/dist', import.meta.url));

const app = express();
app.set('trust proxy', true); // behind the ALB

// Entry Point command handler. With APP_HANDLER Discord asks us what to do when someone hits Launch;
// answering LAUNCH_ACTIVITY (12) opens the activity without posting a "Game Invitation" message.
// Needs the raw body for Ed25519 verification, so it's registered before express.json().
const pubKey = process.env.DISCORD_PUBLIC_KEY
  ? createPublicKey({
      key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(process.env.DISCORD_PUBLIC_KEY, 'hex')]),
      format: 'der',
      type: 'spki',
    })
  : null;

app.post('/api/interactions', express.raw({ type: '*/*' }), (req, res) => {
  if (!pubKey) return res.sendStatus(501);
  const sig = req.get('x-signature-ed25519');
  const ts = req.get('x-signature-timestamp');
  if (!sig || !ts) return res.sendStatus(401);
  let ok = false;
  try {
    ok = verify(null, Buffer.concat([Buffer.from(ts), req.body]), pubKey, Buffer.from(sig, 'hex'));
  } catch {}
  if (!ok) return res.sendStatus(401);

  const interaction = JSON.parse(req.body.toString());
  if (interaction.type === 1) return res.json({ type: 1 }); // PING
  if (interaction.type === 2 && interaction.data?.type === 4) return res.json({ type: 12 }); // Entry Point -> LAUNCH_ACTIVITY
  if (interaction.type === 3 && interaction.data?.custom_id === 'play') return res.json({ type: 12 }); // "Play now!" button on the card
  res.json({ type: 4, data: { content: 'Nothing to do here — open the activity from the Apps menu.', flags: 64 } });
});

app.use(express.json());

app.get('/api/health', (_req, res) => res.json({ ok: true }));

// Client id is served at runtime so the built image isn't tied to one Discord app.
app.get('/api/config', (_req, res) => res.json({ clientId: process.env.DISCORD_CLIENT_ID || '', game: publicGame() }));

// Discord Embedded App SDK: browser gets a code from authorize(), we swap it for a token.
app.post('/api/token', async (req, res) => {
  const body = new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID,
    client_secret: process.env.DISCORD_CLIENT_SECRET,
    grant_type: 'authorization_code',
    code: req.body.code,
  });
  const r = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!r.ok) return res.status(r.status).json({ error: await r.text() });
  const { access_token } = await r.json();
  res.json({ access_token });
});

// "Today" = days since launch. Everyone in a channel is on the same puzzle regardless of timezone.
app.get('/api/today', (_req, res) => {
  res.set('cache-control', 'no-store');
  res.json({ no: todayNumber() });
});

// Only the 16 tiles leave the server; the groups stay here until you guess.
app.get('/api/puzzle/:key', async (req, res) => {
  const { key } = req.params;
  if (!/^[cd][a-z0-9]{1,12}$/.test(key)) return res.status(400).json({ error: 'bad puzzle key' });
  try {
    const entry = await getPuzzle(key);
    res.set('cache-control', isDaily(key) ? 'public, max-age=300' : 'public, max-age=3600');
    res.json(publicView(entry));
    if (isDaily(key)) pregenerate();
  } catch (err) {
    res.set('cache-control', 'no-store');
    res.status(err.status || 500).json({ error: err.message });
  }
});

// The builder: friends make a puzzle and get a link to share.
app.post('/api/puzzles', (req, res) => {
  try {
    const key = createCustom(req.body || {});
    res.json({ key, path: `/p/${key.slice(1)}` });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// ---- admin: regenerate a daily (e.g. after a prompt change). `npm run regen -- <no>` calls this. ----
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
function isAdmin(req) {
  const given = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  return ADMIN_TOKEN.length >= 16 && given.length === ADMIN_TOKEN.length && timingSafeEqual(Buffer.from(given), Buffer.from(ADMIN_TOKEN));
}
app.post('/api/admin/regenerate', async (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ error: 'unauthorized' });
  const no = Number(req.body?.no);
  if (!Number.isInteger(no) || no < 1 || no > todayNumber() + 1) return res.status(400).json({ error: 'bad puzzle number' });
  try {
    const p = await regenerateDaily(no);
    res.json({ no, model: p.model, groups: p.groups.map((g) => ({ level: g.level, name: g.name, words: g.words })) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// ---- rooms: plain HTTP + short polling (the host doesn't pass WebSockets) ----

async function verifyUser(token) {
  const r = await fetch('https://discord.com/api/users/@me', { headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) {
    console.warn(`[session] token verify failed: ${r.status}`);
    return null;
  }
  const u = await r.json();
  return {
    id: u.id,
    name: u.global_name || u.username,
    avatar: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64` : null,
  };
}

// sid -> { user, key, pkey }. In-memory: a restart just makes clients re-join (they handle 401).
const sessions = new Map();

app.post('/api/session', async (req, res) => {
  let { access_token, anon, web, pkey, guildId, channelId } = req.body || {};
  let user = null;
  if (access_token) user = await verifyUser(access_token);
  else if (ALLOW_ANON && anon?.name) user = { id: `anon:${anon.name}`, name: String(anon.name).slice(0, 32), avatar: null };
  else if (ALLOW_WEB && web?.id && web?.name) {
    // Browser-generated id (kept in localStorage) + self-chosen name. Web players only ever join the web lobby,
    // never a Discord channel's room, so nobody can impersonate their way onto a channel's board.
    if (!/^[0-9a-f-]{16,64}$/i.test(web.id)) return res.status(400).json({ error: 'bad id' });
    const name = String(web.name).replace(/[^\p{L}\p{N} _.'-]/gu, '').trim().slice(0, 20) || 'guest';
    user = { id: `web:${web.id.toLowerCase()}`, name, avatar: null };
    guildId = 'web';
    channelId = 'lobby';
  }
  if (!user) return res.status(401).json({ error: 'unauthorized' });

  if (typeof pkey !== 'string' || !/^[cd][a-z0-9]{1,12}$/.test(pkey)) return res.status(400).json({ error: 'bad puzzle key' });

  const key = rooms.roomKey({ guildId, channelId, pkey });
  const sid = randomUUID();
  sessions.set(sid, { user, key, pkey });
  console.log(`[session] ${user.name} joined ${key}`);

  try {
    const me = await rooms.join({ key, pkey, guildId, channelId, user });
    res.json({ sid, ...me, room: rooms.snapshot(key) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

function getSession(req, res) {
  const s = sessions.get(req.query.sid || req.body?.sid);
  if (!s) res.status(401).json({ error: 'no session' });
  return s;
}

app.get('/api/room', (req, res) => {
  const s = getSession(req, res);
  if (!s) return;
  rooms.touch(s.key, s.user.id);
  res.set('cache-control', 'no-store');
  res.json(rooms.snapshot(s.key));
});

app.post('/api/guess', async (req, res) => {
  const s = getSession(req, res);
  if (!s) return;
  const words = Array.isArray(req.body.words) ? req.body.words.map((w) => String(w).toUpperCase()) : [];
  try {
    const out = await rooms.submitGuess({ key: s.key, pkey: s.pkey, userId: s.user.id, words });
    if (!out) return res.status(409).json({ error: 'game over' });
    res.json({ ...out, room: rooms.snapshot(s.key) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Preview of the results card that gets posted to the channel (handy for checking the rendering).
app.get('/api/card', async (req, res) => {
  const s = getSession(req, res);
  if (!s) return;
  const list = rooms.finished(s.key);
  if (!list.length) return res.status(404).json({ error: 'nobody has finished yet' });
  res.set('content-type', 'image/png');
  res.send(await renderCard((await getPuzzle(s.pkey)).title, list));
});

// Preview of the daily recap card for the session's channel (as of the current puzzle).
app.get('/api/recap', async (req, res) => {
  const s = getSession(req, res);
  if (!s) return;
  const [guildId, channelId] = s.key.split(':');
  res.set('content-type', 'image/png');
  res.send(await renderRecap(rooms.channelStats(guildId, channelId, todayNumber())));
});

// ---- daily drop watcher: when the puzzle number advances, post a recap to every active channel ----
async function dropWatch() {
  const no = todayNumber();
  rooms.prune(no);
  for (const ch of rooms.activeChannels(no)) {
    const chKey = `${ch.guildId || 'dm'}:${ch.channelId}`;
    const last = rooms.getDrop(chKey);
    if (last == null) {
      rooms.setDrop(chKey, no); // first time we see this channel: don't announce the puzzle they're already on
      continue;
    }
    if (no > last) {
      rooms.setDrop(chKey, no);
      try {
        await getPuzzle(dailyKey(no)); // make sure it exists before inviting people to play it
        await postRecap({ channelId: ch.channelId, no, stats: rooms.channelStats(ch.guildId, ch.channelId, no) });
      } catch (err) {
        console.warn('[recap]', err.message);
      }
    }
  }
}
if (announceEnabled) {
  setInterval(dropWatch, 60_000).unref();
  setTimeout(dropWatch, 5_000).unref();
}
// Keep tomorrow's puzzle warm even on quiet days.
setInterval(pregenerate, 30 * 60_000).unref();

// Legal pages (Discord's developer portal wants public ToS / privacy URLs).
const PUBLIC = fileURLToPath(new URL('./public', import.meta.url));
app.get('/terms', (_req, res) => res.sendFile(`${PUBLIC}/terms.html`));
app.get('/privacy', (_req, res) => res.sendFile(`${PUBLIC}/privacy.html`));
app.use(express.static(PUBLIC));

if (existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get('/{*path}', (_req, res) => res.sendFile(`${DIST}/index.html`));
}

// Meant to sit behind a reverse proxy on the same machine, so it only listens locally.
app.listen(PORT, '127.0.0.1', () =>
  console.log(
    `${GAME.title} server on http://localhost:${PORT} (ai=${aiEnabled ? process.env.BEDROCK_MODEL || 'us.anthropic.claude-sonnet-5' : 'off'}, anon=${ALLOW_ANON}, web=${ALLOW_WEB}, channel-cards=${announceEnabled}, results=${resultsLocation})`,
  ),
);
