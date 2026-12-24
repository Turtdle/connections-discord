// Branding + the rules of Connections. One codebase, one image; the daily puzzle comes from Claude, custom ones from friends.
export const GAME = {
  id: 'connections',
  title: 'Connections',
  brand: 'CONNECTIONS',
  hint: 'new puzzle at midnight Pacific',
  accent: '#121212',
  accentDark: '#000000',
};

// Difficulty tiers, easiest first — same colors people know from the NYT game.
export const LEVELS = [
  { id: 'yellow', color: '#f9df6d', emoji: '🟨' },
  { id: 'green', color: '#a0c35a', emoji: '🟩' },
  { id: 'blue', color: '#b0c4ef', emoji: '🟦' },
  { id: 'purple', color: '#ba81c5', emoji: '🟪' },
];
// Byline shown on daily puzzles (custom ones show "by <author>").
export const DAILY_AUTHOR = 'the house';
export const GROUPS = 4;
export const GROUP_SIZE = 4;
export const MAX_MISTAKES = 4;

// What the browser gets to see.
export function publicGame() {
  const { id, title, brand, hint, accent, accentDark } = GAME;
  return { id, title, brand, hint, accent, accentDark, levels: LEVELS, maxMistakes: MAX_MISTAKES };
}

export const norm = (w) => String(w ?? '').replace(/\s+/g, ' ').trim().toUpperCase();

function bad(msg) {
  const e = new Error(msg);
  e.status = 400;
  return e;
}

// Validates a puzzle from the builder (or from Claude) and returns a clean copy: 4 groups × 4 words,
// 16 distinct words, one group per level. Levels default to the order given.
export function validatePuzzle({ title, author, groups }) {
  if (!Array.isArray(groups) || groups.length !== GROUPS) throw bad(`need exactly ${GROUPS} groups`);
  const seen = new Set();
  const levelsUsed = new Set();
  const clean = groups.map((g, i) => {
    const name = String(g?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 48);
    if (!name) throw bad(`group ${i + 1} needs a name`);
    if (!Array.isArray(g.words) || g.words.length !== GROUP_SIZE) throw bad(`"${name}" needs exactly ${GROUP_SIZE} words`);
    const words = g.words.map(norm);
    for (const w of words) {
      if (!w || w.length > 24) throw bad(`"${name}" has a bad word`);
      if (seen.has(w)) throw bad(`"${w}" appears twice`);
      seen.add(w);
    }
    const level = Number.isInteger(g.level) && g.level >= 0 && g.level < GROUPS ? g.level : i;
    if (levelsUsed.has(level)) throw bad('each difficulty level must be used once');
    levelsUsed.add(level);
    return { name, level, words };
  });
  clean.sort((a, b) => a.level - b.level);
  return {
    title: String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 60),
    author: String(author ?? '').replace(/[^\p{L}\p{N} _.'-]/gu, '').trim().slice(0, 20),
    groups: clean,
  };
}

// The 16 tiles in a fixed shuffled order so everyone in a room sees the same board.
export function boardOrder(groups) {
  const words = groups.flatMap((g) => g.words);
  for (let i = words.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [words[i], words[j]] = [words[j], words[i]];
  }
  return words;
}

// Which level each guessed word belongs to; the only thing other players ever learn about a guess.
export function levelsOf(puzzle, words) {
  return words.map((w) => puzzle.groups.find((g) => g.words.includes(w))?.level ?? -1);
}

// correct | one_away | wrong. groupIndex is set when correct.
export function evaluate(puzzle, words) {
  let best = { count: 0, index: -1 };
  puzzle.groups.forEach((g, index) => {
    const count = words.filter((w) => g.words.includes(w)).length;
    if (count > best.count) best = { count, index };
  });
  if (best.count === GROUP_SIZE) return { result: 'correct', groupIndex: best.index };
  if (best.count === GROUP_SIZE - 1) return { result: 'one_away', groupIndex: -1 };
  return { result: 'wrong', groupIndex: -1 };
}
