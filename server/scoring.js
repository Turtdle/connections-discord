import { GROUPS, MAX_MISTAKES } from './game.js';

// 20 per group found, plus 5 for every mistake you didn't make once you've won. Perfect game = 100,
// a win with 3 mistakes = 85, a loss with 3 groups = 60. Gives the standings and recap a number to rank by.
export const MAX_SCORE = GROUPS * 20 + MAX_MISTAKES * 5;

export function score({ solved = [], mistakes = 0, status = 'playing' }) {
  let s = solved.length * 20;
  if (status === 'won') s += (MAX_MISTAKES - mistakes) * 5;
  return s;
}

// Color tier for a finished score, used on the cards and in the sidebar.
export function tier(s, status) {
  if (s == null) return 'empty';
  if (status === 'won' && s >= MAX_SCORE) return 'perfect';
  if (status === 'won') return 'great';
  if (s >= 40) return 'ok';
  if (s > 0) return 'far';
  return 'miss';
}
