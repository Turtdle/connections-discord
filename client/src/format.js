export const GROUPS = 4;
export const MAX_MISTAKES = 4;
export const MAX_SCORE = GROUPS * 20 + MAX_MISTAKES * 5;

export const LEVELS = [
  { id: 'yellow', color: '#f9df6d', emoji: '🟨' },
  { id: 'green', color: '#a0c35a', emoji: '🟩' },
  { id: 'blue', color: '#b0c4ef', emoji: '🟦' },
  { id: 'purple', color: '#ba81c5', emoji: '🟪' },
];

export const levelColor = (level) => LEVELS[level]?.color || 'var(--empty)';

// Mirrors server/scoring.js.
export function tier(score, status) {
  if (score == null) return 'empty';
  if (status === 'won' && score >= MAX_SCORE) return 'perfect';
  if (status === 'won') return 'great';
  if (score >= 40) return 'ok';
  if (score > 0) return 'far';
  return 'miss';
}

// The shareable text, like the real thing: title + one emoji row per guess.
export function shareText(title, guesses, url) {
  const rows = guesses.map((g) => g.levels.map((l) => LEVELS[l]?.emoji || '⬛').join('')).join('\n');
  return `${title}\n${rows}${url ? `\n${url}` : ''}`;
}
