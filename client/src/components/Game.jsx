import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MAX_MISTAKES, GROUPS, levelColor } from '../format.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// The board. `me` is the server's view of this player (guesses, solved groups, mistakes, status).
// onGuess resolves to { result, group?, commit? }; for a correct guess we run the tile animation, then commit().
export default function Game({ game, puzzle, me, toast, busy, onGuess }) {
  const [selected, setSelected] = useState([]);
  const [order, setOrder] = useState(puzzle.words);
  const [shake, setShake] = useState(false);
  const [fly, setFly] = useState(null); // { words, level, phase: 'bounce' | 'move' | 'merge' }
  const tileEls = useRef(new Map()); // word -> element, for the FLIP move
  const beforeMove = useRef(null); // word -> rect captured just before the reorder

  const solvedWords = useMemo(() => new Set(me.solved.flatMap((g) => g.words)), [me.solved]);
  const remaining = order.filter((w) => !solvedWords.has(w));

  // FLIP: after the reorder renders, animate every tile from where it was to where it is now.
  useLayoutEffect(() => {
    const before = beforeMove.current;
    if (!before) return;
    beforeMove.current = null;
    const stage = document.querySelector('.stage');
    const scale = parseFloat(stage && getComputedStyle(stage).getPropertyValue('--scale')) || 1; // device is CSS-scaled
    for (const [w, el] of tileEls.current) {
      const a = before.get(w);
      if (!a || !el.isConnected) continue;
      const b = el.getBoundingClientRect();
      const dx = (a.left - b.left) / scale, dy = (a.top - b.top) / scale;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
    }
  }, [order]);

  // A correct guess clears the selection; a wrong one shakes it.
  useEffect(() => {
    setSelected((s) => s.filter((w) => !solvedWords.has(w)));
  }, [solvedWords]);
  useEffect(() => {
    if (!toast || toast.kind === 'correct') return;
    setShake(true);
    const t = setTimeout(() => setShake(false), 500);
    return () => clearTimeout(t);
  }, [toast]);

  const toggle = (w) => {
    if (busy) return;
    setSelected((s) => (s.includes(w) ? s.filter((x) => x !== w) : s.length < GROUPS ? [...s, w] : s));
  };

  const submit = async () => {
    if (selected.length !== GROUPS || busy || fly) return;
    const words = [...selected];
    const res = await onGuess(words);
    if (res?.result !== 'correct') return;

    // 1. the four tiles hop in turn
    setFly({ words, level: res.group.level, phase: 'bounce' });
    await sleep(GROUPS * 90 + 420);
    // 2. they slide into the top row (FLIP against the positions captured here)
    const rects = new Map();
    for (const [w, el] of tileEls.current) if (el.isConnected) rects.set(w, el.getBoundingClientRect());
    beforeMove.current = rects;
    setOrder((o) => [...words, ...o.filter((w) => !words.includes(w))]);
    setFly((f) => ({ ...f, phase: 'move' }));
    await sleep(460);
    // 3. they take on the group color and fuse into the solved bar
    setFly((f) => ({ ...f, phase: 'merge' }));
    await sleep(320);
    res.commit();
    setFly(null);
  };

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Enter') submit();
      if (e.key === 'Escape') setSelected([]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const guessed = me.guesses.filter((g) => g.result !== 'correct').length;
  const left = MAX_MISTAKES - me.mistakes;

  return (
    <>
      <header className="bar">
        <span className="brand">{game.brand}</span>
        <span className="no">{puzzle.no ? `#${puzzle.no}` : puzzle.title}</span>
        <span className="points">{puzzle.kind === 'custom' ? `by ${puzzle.author}` : puzzle.author}</span>
      </header>

      <div className="board">
        {me.solved.map((g, k) => (
          <div key={g.index} className={`solved ${k === me.solved.length - 1 ? 'fresh' : ''}`} style={{ background: levelColor(g.level) }}>
            <strong>{g.name}</strong>
            <span>{g.words.join(', ')}</span>
          </div>
        ))}
        <div className={`grid ${shake ? 'shake' : ''}`} style={{ '--rows': Math.ceil(remaining.length / 4) }}>
          {remaining.map((w) => {
            const i = fly?.words.indexOf(w) ?? -1;
            return (
              <button
                key={w}
                ref={(el) => (el ? tileEls.current.set(w, el) : tileEls.current.delete(w))}
                className={`tile ${selected.includes(w) ? 'on' : ''} ${w.length > 9 ? 'long' : ''} ${w.length > 12 ? 'xlong' : ''} ${i >= 0 ? `fly-${fly.phase}` : ''}`}
                style={i >= 0 ? { '--i': i, '--level': levelColor(fly.level) } : undefined}
                onClick={() => toggle(w)}
                disabled={busy || !!fly}
              >
                {w}
              </button>
            );
          })}
        </div>
      </div>

      <div className="toast-slot">{toast ? <div className={`toast ${toast.kind}`}>{toast.text}</div> : null}</div>

      <div className="mistakes">
        <span className="label">mistakes left</span>
        <span className="pips">
          {Array.from({ length: MAX_MISTAKES }, (_, i) => (
            <span key={i} className={`pip ${i < left ? 'on' : ''}`} />
          ))}
        </span>
        <span className="count">{guessed ? `${guessed} guess${guessed === 1 ? '' : 'es'}` : ''}</span>
      </div>

      <div className="actions">
        <button className="key" onClick={() => setOrder(shuffle(order))} disabled={busy || !!fly}>
          shuffle
        </button>
        <button className="key" onClick={() => setSelected([])} disabled={!selected.length || busy || !!fly}>
          deselect
        </button>
        <button className="key guess" onClick={submit} disabled={selected.length !== GROUPS || busy || !!fly}>
          SUBMIT
        </button>
      </div>
    </>
  );
}
