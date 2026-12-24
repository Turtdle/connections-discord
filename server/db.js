// The one in-memory document everything reads and writes, persisted as a whole by storage.js.
//   puzzles[pkey]            = { key, kind: 'daily'|'custom', no?, title, author, groups, order, createdAt, model? }
//   players[roomKey][userId] = { name, avatar, guesses, solved, mistakes, status, updatedAt }
//   meta[roomKey]            = { pkey, no, guildId, channelId, messageId }   (messageId = the posted results card)
//   drops[`${guild}:${channel}`] = last puzzle number we announced ("#47 is out!") in that channel
//   discarded[pkey]          = [{ groups }] dailies thrown away by an admin regen (kept so the redo differs)
import * as storage from './storage.js';

export const db = { puzzles: {}, players: {}, meta: {}, drops: {}, discarded: {} };
{
  const data = await storage.load();
  if (data?.version === 3) Object.assign(db, { puzzles: {}, players: {}, meta: {}, drops: {}, discarded: {}, ...data });
}

let saveTimer = null;
export function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => storage.save({ version: 3, ...db }), 500);
}
