import { useState } from 'react';
import { LEVELS, MAX_SCORE, levelColor, shareText } from '../format.js';

// End screen: every group revealed (found ones first), the emoji grid of your guesses, and a share button.
export default function Summary({ game, puzzle, me, shareUrl }) {
  const [copied, setCopied] = useState(false);
  const groups = [...me.solved, ...me.reveal];
  const won = me.status === 'won';

  const copy = async () => {
    const text = shareText(puzzle.title, me.guesses, shareUrl);
    try {
      if (navigator.share && /Mobi/i.test(navigator.userAgent)) await navigator.share({ text });
      else await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };

  return (
    <>
      <header className="bar">
        <span className="brand">{game.brand}</span>
        <span className="no">{puzzle.no ? `#${puzzle.no}` : puzzle.title}</span>
        <span className="points">{me.score} points</span>
      </header>

      <div className="summary">
        <div className={`big-score ${won ? '' : 'lost'}`}>
          {won ? (me.mistakes === 0 ? 'Perfect!' : me.mistakes === 1 ? 'Great!' : me.mistakes === 2 ? 'Solid!' : 'Phew!') : 'Next time!'}
          <small>
            {' '}
            {me.score} / {MAX_SCORE} · {me.mistakes} mistake{me.mistakes === 1 ? '' : 's'}
          </small>
        </div>

        <ol className="results">
          {groups.map((g, i) => (
            <li key={g.index} className={`result ${me.solved.includes(g) ? '' : 'missed'}`} style={{ '--i': i, background: levelColor(g.level) }}>
              <span className="result-title">{g.name}</span>
              <span className="result-words">{g.words.join(', ')}</span>
            </li>
          ))}
        </ol>

        <div className="emoji-grid" aria-label="your guesses">
          {me.guesses.map((g, i) => (
            <div key={i} className="emoji-row">
              {g.levels.map((l, k) => (
                <span key={k} className="emoji-cell" style={{ background: levelColor(l) }} />
              ))}
            </div>
          ))}
        </div>

        <button className="cta" onClick={copy}>
          {copied ? 'COPIED' : 'SHARE RESULTS'}
        </button>
        <p className="hint">{puzzle.kind === 'custom' ? `a puzzle by ${puzzle.author}` : game.hint}</p>
      </div>
    </>
  );
}
