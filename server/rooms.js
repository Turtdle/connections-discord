import { db, scheduleSave } from './db.js';
import { getPuzzle } from './puzzle.js';
import { evaluate, levelsOf, GROUPS, GROUP_SIZE, MAX_MISTAKES } from './game.js';
import { score } from './scoring.js';
import * as announce from './announce.js';

const ONLINE_MS = 8000; // a client polls every 2s; silence longer than this = offline

const TZ = process.env.GAME_TZ || 'America/Los_Angeles';
const monthKey = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' }).format(new Date(ms));

// `${roomKey}:${userId}` -> last poll time. In-memory only; presence is transient anyway.
const lastSeen = new Map();

// Rooms are per channel per puzzle, so friends coming back later see the same board.
export function roomKey({ guildId, channelId, pkey }) {
  return `${guildId || 'dm'}:${channelId}:${pkey}`;
}

export function touch(key, userId) {
  lastSeen.set(`${key}:${userId}`, Date.now());
}

const groupView = (puzzle, index) => ({ index, ...puzzle.groups[index] });

// Everything the player's own screen needs: their guesses (as level colors), the groups they found, and — once
// the game is over — every group, so the board can be revealed.
function mine(p, puzzle) {
  const solved = p.solved.map((i) => groupView(puzzle, i));
  const done = p.status !== 'playing';
  return {
    guesses: p.guesses.map((g) => ({ levels: g.levels, result: g.result })),
    solved,
    mistakes: p.mistakes,
    status: p.status,
    reveal: done ? puzzle.groups.map((_, i) => groupView(puzzle, i)).filter((g) => !p.solved.includes(g.index)) : [],
    score: score(p),
  };
}

// Registers the player in the room and returns their own progress (so a refresh doesn't lose it).
export async function join({ key, pkey, guildId, channelId, user }) {
  const puzzle = await getPuzzle(pkey);
  db.players[key] ??= {};
  db.meta[key] ??= { pkey, no: puzzle.no, guildId, channelId, messageId: null };
  const p = (db.players[key][user.id] ??= { guesses: [], solved: [], mistakes: 0, status: 'playing', updatedAt: Date.now() });
  p.name = user.name;
  p.avatar = user.avatar;
  scheduleSave();
  touch(key, user.id);

  // A card that never got posted (bot was missing, Discord was down, ...) gets another go on the next open.
  if (!db.meta[key].messageId && finished(key).length) announceRoom(key);

  return mine(p, puzzle);
}

// What everyone in the room sees: which groups each player has found (as colors) and how many mistakes —
// never which words they picked.
export function snapshot(key) {
  const now = Date.now();
  const puzzle = db.puzzles[db.meta[key]?.pkey];
  const list = Object.entries(db.players[key] || {}).map(([id, p]) => ({
    id,
    name: p.name,
    avatar: p.avatar,
    solved: puzzle ? p.solved.map((i) => puzzle.groups[i].level) : [],
    mistakes: p.mistakes,
    status: p.status,
    done: p.status !== 'playing',
    score: score(p),
    online: now - (lastSeen.get(`${key}:${id}`) || 0) < ONLINE_MS,
    updatedAt: p.updatedAt,
  }));
  list.sort((a, b) => (b.online - a.online) || (b.updatedAt - a.updatedAt));
  return { players: list };
}

// Finished players, best first — what goes on the channel card.
export function finished(key) {
  return snapshot(key)
    .players.filter((p) => p.done)
    .sort((a, b) => b.score - a.score || a.mistakes - b.mistakes);
}

// Applies a guess of 4 words. Returns what the guesser learns, or null if the game is already over.
export async function submitGuess({ key, pkey, userId, words }) {
  const p = db.players[key]?.[userId];
  if (!p || p.status !== 'playing') return null;

  const puzzle = await getPuzzle(pkey);
  const picked = [...new Set(words)];
  if (picked.length !== GROUP_SIZE || !picked.every((w) => puzzle.order.includes(w))) {
    const e = new Error('pick 4 words from the board');
    e.status = 400;
    throw e;
  }
  const solvedWords = new Set(p.solved.flatMap((i) => puzzle.groups[i].words));
  if (picked.some((w) => solvedWords.has(w))) {
    const e = new Error('those words are already solved');
    e.status = 400;
    throw e;
  }
  const sorted = [...picked].sort().join('|');
  if (p.guesses.some((g) => g.key === sorted)) return { already: true, ...mine(p, puzzle) };

  const { result, groupIndex } = evaluate(puzzle, picked);
  const levels = levelsOf(puzzle, picked);
  p.guesses.push({ key: sorted, levels, result });
  if (result === 'correct') {
    p.solved.push(groupIndex);
    if (p.solved.length === GROUPS) p.status = 'won';
  } else {
    p.mistakes++;
    if (p.mistakes >= MAX_MISTAKES) p.status = 'lost';
  }
  p.updatedAt = Date.now();
  scheduleSave();
  touch(key, userId);

  if (p.status !== 'playing') announceRoom(key); // fire and forget
  return { result, levels, group: result === 'correct' ? groupView(puzzle, groupIndex) : null, ...mine(p, puzzle) };
}

// One announce at a time per room so two near-simultaneous finishes don't post two cards.
const announcing = new Map();
function announceRoom(key) {
  const m = db.meta[key];
  if (!announce.enabled || !/^\d+$/.test(m?.channelId || '')) return; // only real Discord channels
  const puzzle = db.puzzles[m.pkey];
  const next = (announcing.get(key) || Promise.resolve())
    .then(async () => {
      const id = await announce.postOrEdit({ title: puzzle?.title || 'Connections', channelId: m.channelId, players: finished(key), messageId: m.messageId });
      if (id !== m.messageId) {
        m.messageId = id;
        scheduleSave();
      }
    })
    .catch((err) => console.warn('[announce]', err.message));
  announcing.set(key, next);
}

// ---- daily drop announcements ----

// Channels worth telling about a new puzzle: anyone opened a daily there in the last two weeks.
export function activeChannels(todayNo) {
  const seen = new Map();
  for (const m of Object.values(db.meta)) {
    if (!/^\d+$/.test(m?.channelId || '') || m.no == null || m.no < todayNo - 14) continue; // only real Discord channels
    seen.set(`${m.guildId || 'dm'}:${m.channelId}`, { guildId: m.guildId, channelId: m.channelId });
  }
  return [...seen.values()];
}

export const getDrop = (chKey) => db.drops[chKey];
export function setDrop(chKey, no) {
  db.drops[chKey] = no;
  scheduleSave();
}

// Everything the recap card needs for one channel, as of puzzle `todayNo` (yesterday = todayNo - 1). Dailies only.
export function channelStats(guildId, channelId, todayNo) {
  const prefix = `${guildId || 'dm'}:${channelId}:`;
  const finishedByNo = new Map(); // no -> [{ id, name, avatar, solved, mistakes, status, total, updatedAt }]
  for (const [key, room] of Object.entries(db.players)) {
    if (!key.startsWith(prefix)) continue;
    const m = db.meta[key];
    if (m?.no == null) continue;
    const puzzle = db.puzzles[m.pkey];
    const fin = Object.entries(room)
      .filter(([, p]) => p.status !== 'playing')
      .map(([id, p]) => ({
        id,
        name: p.name,
        avatar: p.avatar,
        solved: puzzle ? p.solved.map((i) => puzzle.groups[i].level) : [],
        mistakes: p.mistakes,
        status: p.status,
        total: score(p),
        updatedAt: p.updatedAt,
      }));
    if (fin.length) finishedByNo.set(m.no, fin);
  }

  const yesterday = (finishedByNo.get(todayNo - 1) || []).sort((a, b) => b.total - a.total || a.mistakes - b.mistakes);

  let streak = 0;
  for (let n = todayNo - 1; finishedByNo.has(n); n--) streak++;
  let longest = 0;
  for (const n of [...finishedByNo.keys()].sort((a, b) => a - b)) {
    let run = 0;
    for (let k = n; finishedByNo.has(k); k++) run++;
    longest = Math.max(longest, run);
  }

  const month = monthKey(Date.now());
  const perUser = new Map();
  let sum = 0, count = 0;
  for (const [no, fin] of finishedByNo) {
    if (no >= todayNo) continue;
    for (const p of fin) {
      if (monthKey(p.updatedAt) !== month) continue;
      const u = perUser.get(p.id) || { id: p.id, name: p.name, avatar: p.avatar, days: 0, pts: 0 };
      u.days++;
      u.pts += p.total;
      u.name = p.name;
      u.avatar = p.avatar;
      perUser.set(p.id, u);
      sum += p.total;
      count++;
    }
  }
  const standings = [...perUser.values()].sort((a, b) => b.pts - a.pts);
  const monthLabel = new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short' }).format(new Date()).toUpperCase();

  return { yesterdayNo: todayNo - 1, yesterday, streak, longest, avg: count ? Math.round(sum / count) : 0, standings, month: monthLabel };
}

// Forget daily rooms older than two months so the S3 object stays small. Custom puzzles and their rooms are kept.
export function prune(todayNo) {
  let removed = 0;
  for (const [key, m] of Object.entries(db.meta)) {
    if (m?.no != null && m.no < todayNo - 60) {
      delete db.meta[key];
      delete db.players[key];
      removed++;
    }
  }
  if (removed) scheduleSave();
}
