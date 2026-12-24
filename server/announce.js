// Posts (and keeps replacing) a results card in the Discord channel, like the Wordle/Connections apps do.
import { existsSync, readdirSync } from 'node:fs';
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { GAME, LEVELS, GROUPS, MAX_MISTAKES } from './game.js';
import { MAX_SCORE, tier } from './scoring.js';

export const TOKEN = process.env.DISCORD_BOT_TOKEN;
const APP_ID = process.env.DISCORD_CLIENT_ID;
export const API = 'https://discord.com/api/v10';

export const enabled = Boolean(TOKEN && APP_ID);

// Register DejaVu from wherever the system installed it (fonts-dejavu-core on Debian/Ubuntu).
for (const dir of ['/usr/share/fonts/dejavu', '/usr/share/fonts/TTF', '/usr/share/fonts/truetype/dejavu']) {
  if (!existsSync(dir)) continue;
  for (const f of readdirSync(dir)) if (f.startsWith('DejaVuSans') && f.endsWith('.ttf')) GlobalFonts.registerFromPath(`${dir}/${f}`, 'DejaVu Sans');
}
export const FONT = '"DejaVu Sans", Arial, Helvetica, sans-serif';

// NYT-style light card.
export const COLORS = {
  bg: '#ffffff',
  card: '#f4f4f0',
  edge: '#e3e3dd',
  text: '#121212',
  muted: '#7a7a76',
  orange: GAME.accent,
  perfect: '#2f9e44',
  great: '#58a85f',
  ok: '#c9a227',
  far: '#c9782e',
  miss: '#b5b5ad',
  empty: '#e6e6e0',
};

export const tierColor = (s, status) => COLORS[tier(s, status)];
export const levelColor = (level) => LEVELS[level]?.color || COLORS.empty;

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

export async function fetchAvatar(url) {
  if (!url) return null;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    return await loadImage(Buffer.from(await r.arrayBuffer()));
  } catch {
    return null;
  }
}

export function ellipsize(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxWidth) t = t.slice(0, -1);
  return t + '…';
}

// Four squares: the groups this player found, in the order they found them, colored by difficulty.
export function drawSquares(ctx, solved, x, y, sq, gap) {
  for (let k = 0; k < GROUPS; k++) {
    ctx.fillStyle = solved[k] != null ? levelColor(solved[k]) : COLORS.empty;
    roundRect(ctx, x + k * (sq + gap), y, sq, sq, Math.max(2, sq / 4));
    ctx.fill();
  }
}

// players: [{ name, avatar, solved, mistakes, status, score }] — render a horizontal strip of player cards.
export async function renderCard(title, players) {
  const PAD = 24, CARD_W = 136, CARD_H = 206, GAP = 12, TITLE_H = 56;
  const n = Math.max(players.length, 1);
  const W = PAD * 2 + n * CARD_W + (n - 1) * GAP;
  const H = TITLE_H + CARD_H + PAD;

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = COLORS.bg;
  roundRect(ctx, 0, 0, W, H, 16);
  ctx.fill();

  ctx.fillStyle = COLORS.orange;
  ctx.font = `bold 20px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, W / 2, TITLE_H / 2 + 4);

  const avatars = await Promise.all(players.map((p) => fetchAvatar(p.avatar)));

  players.forEach((p, i) => {
    const x = PAD + i * (CARD_W + GAP);
    const y = TITLE_H;

    ctx.fillStyle = COLORS.card;
    ctx.strokeStyle = COLORS.edge;
    ctx.lineWidth = 1;
    roundRect(ctx, x, y, CARD_W, CARD_H, 12);
    ctx.fill();
    ctx.stroke();

    // avatar
    const cx = x + CARD_W / 2, cy = y + 44, r = 28;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    if (avatars[i]) {
      ctx.drawImage(avatars[i], cx - r, cy - r, r * 2, r * 2);
    } else {
      ctx.fillStyle = '#efefe6';
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      ctx.fillStyle = COLORS.orange;
      ctx.font = `bold 24px ${FONT}`;
      ctx.fillText((p.name || '?').slice(0, 1).toUpperCase(), cx, cy + 1);
    }
    ctx.restore();

    // name
    ctx.fillStyle = COLORS.text;
    ctx.font = `bold 13px ${FONT}`;
    ctx.fillText(ellipsize(ctx, p.name || 'player', CARD_W - 20), cx, y + 92);

    // group squares
    const sq = 18, sgap = 5;
    drawSquares(ctx, p.solved, cx - (GROUPS * sq + (GROUPS - 1) * sgap) / 2, y + 112, sq, sgap);

    // mistakes
    ctx.fillStyle = COLORS.muted;
    ctx.font = `11px ${FONT}`;
    ctx.fillText(p.status === 'lost' ? 'out of mistakes' : p.mistakes === 0 ? 'no mistakes' : `${p.mistakes} mistake${p.mistakes === 1 ? '' : 's'}`, cx, y + 144);

    // score
    ctx.fillStyle = p.status === 'won' ? COLORS.orange : COLORS.muted;
    ctx.font = `bold 18px ${FONT}`;
    ctx.fillText(String(p.score), cx, y + 170);
    ctx.fillStyle = COLORS.muted;
    ctx.font = `11px ${FONT}`;
    ctx.fillText(`/ ${MAX_SCORE}`, cx, y + 188);
  });

  return canvas.encode('png');
}

export function joinNames(names) {
  if (names.length <= 1) return names[0] || 'Someone';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// Posts a fresh card every time someone finishes and removes the previous one, so the latest card is always
// the newest message in the channel. Returns the new message id (or the old one if posting failed).
export async function postOrEdit({ title, channelId, players, messageId }) {
  const png = await renderCard(title, players);
  const payload = {
    content: `${joinNames(players.map((p) => p.name))} ${players.length === 1 ? 'was' : 'were'} playing ${title}`,
    embeds: [], // plain attachment, no embed frame
    attachments: [{ id: 0, filename: 'connections.png' }],
    components: [
      // Primary (blue) button; the click comes back to /api/interactions, which answers LAUNCH_ACTIVITY.
      { type: 1, components: [{ type: 2, style: 1, label: 'Play now!', custom_id: 'play' }] },
    ],
    allowed_mentions: { parse: [] },
  };

  const form = new FormData();
  form.append('payload_json', JSON.stringify(payload));
  form.append('files[0]', new Blob([png], { type: 'image/png' }), 'connections.png');

  const r = await fetch(`${API}/channels/${channelId}/messages`, { method: 'POST', headers: { authorization: `Bot ${TOKEN}` }, body: form });
  if (!r.ok) {
    console.warn(`[announce] post failed ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return messageId || null;
  }
  const { id } = await r.json();

  if (messageId) {
    // Best effort; a card someone already deleted just 404s.
    fetch(`${API}/channels/${channelId}/messages/${messageId}`, { method: 'DELETE', headers: { authorization: `Bot ${TOKEN}` } }).catch(() => {});
  }
  return id;
}

export { MAX_MISTAKES };
