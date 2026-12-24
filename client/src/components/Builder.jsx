import { useState } from 'react';
import { base, fetchJson } from '../discord.js';
import { LEVELS } from '../format.js';

const DIFF = ['easy', 'medium', 'medium-hard', 'hard'];
const empty = () => LEVELS.map((_, level) => ({ name: '', level, words: ['', '', '', ''] }));

// Make a puzzle for friends: 4 categories, 4 words each, easiest to hardest. Returns a link to share.
export default function Builder({ game, author, onAuthor, onDone }) {
  const [title, setTitle] = useState('');
  const [groups, setGroups] = useState(empty);
  const [error, setError] = useState(null);
  const [link, setLink] = useState(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const setGroup = (i, patch) => setGroups((gs) => gs.map((g, k) => (k === i ? { ...g, ...patch } : g)));
  const setWord = (i, j, v) => setGroup(i, { words: groups[i].words.map((w, k) => (k === j ? v : w)) });

  const words = groups.flatMap((g) => g.words.map((w) => w.trim().toUpperCase()).filter(Boolean));
  const dupes = words.filter((w, i) => words.indexOf(w) !== i);
  const complete = groups.every((g) => g.name.trim() && g.words.every((w) => w.trim())) && !dupes.length;

  const publish = async () => {
    setBusy(true);
    setError(null);
    try {
      const { path } = await fetchJson(`${base}/api/puzzles`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title, author, groups }),
      }, 1);
      setLink(`${location.origin}${path}`);
    } catch (e) {
      setError(e.message.replace(/^.*→ /, 'could not publish: '));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };

  if (link) {
    return (
      <>
        <header className="bar">
          <span className="brand">{game.brand}</span>
          <span className="no">new puzzle</span>
        </header>
        <div className="builder done">
          <p className="name-title">it's live</p>
          <p className="name-sub">send this link to your friends — everyone who opens it plays the same board and shows up in the sidebar</p>
          <input className="name-input link" readOnly value={link} onFocus={(e) => e.target.select()} />
          <button className="cta" onClick={copy}>
            {copied ? 'COPIED' : 'COPY LINK'}
          </button>
          <button className="key" onClick={() => onDone(link)}>
            play it
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <header className="bar">
        <span className="brand">{game.brand}</span>
        <span className="no">new puzzle</span>
      </header>
      <div className="builder">
        <div className="field-row">
          <input className="name-input" placeholder="puzzle title" maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} />
          <input className="name-input" placeholder="your name" maxLength={20} value={author} onChange={(e) => onAuthor(e.target.value)} />
        </div>
        {groups.map((g, i) => (
          <div key={i} className="group" style={{ '--c': LEVELS[i].color }}>
            <input
              className="name-input cat"
              placeholder={`${DIFF[i]} category`}
              maxLength={48}
              value={g.name}
              onChange={(e) => setGroup(i, { name: e.target.value })}
            />
            <div className="words">
              {g.words.map((w, j) => (
                <input
                  key={j}
                  className={`name-input word ${w && dupes.includes(w.trim().toUpperCase()) ? 'dupe' : ''}`}
                  placeholder={`word ${j + 1}`}
                  maxLength={24}
                  value={w}
                  onChange={(e) => setWord(i, j, e.target.value)}
                />
              ))}
            </div>
          </div>
        ))}
        {dupes.length ? <p className="form-error">duplicate: {[...new Set(dupes)].join(', ')}</p> : null}
        {error ? <p className="form-error">{error}</p> : null}
        <button className="cta" disabled={!complete || busy} onClick={publish}>
          {busy ? '…' : 'PUBLISH'}
        </button>
      </div>
    </>
  );
}
