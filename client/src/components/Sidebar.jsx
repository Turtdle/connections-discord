import { useState } from 'react';
import { GROUPS, levelColor, tier } from '../format.js';

function Avatar({ p }) {
  return p.avatar ? (
    <img className="avatar" src={p.avatar} alt="" />
  ) : (
    <div className="avatar fallback">{p.name.slice(0, 1).toUpperCase()}</div>
  );
}

// Four squares: the groups this player has found so far, in the order they found them.
function Squares({ solved }) {
  return (
    <div className="dots">
      {Array.from({ length: GROUPS }, (_, i) => (
        <span key={i} className="dot" style={solved[i] != null ? { background: levelColor(solved[i]) } : undefined} />
      ))}
    </div>
  );
}

// The live strip: everyone in this room who has opened the puzzle. Your own row can be renamed on the web.
export default function Sidebar({ players, me, onRename }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  return (
    <aside className="sidebar">
      {players.map((p) => {
        const isMe = me && p.id === me.id;
        const status = p.done ? 'done' : p.online ? 'live' : 'idle';
        const t = tier(p.done ? p.score : null, p.status);
        return (
          <div key={p.id} className={`player ${status} ${isMe ? 'me' : ''}`} title={p.name}>
            <div className="avatar-wrap">
              <Avatar p={p} />
              {p.online && <span className="presence" />}
            </div>
            <div className="player-body">
              {isMe && editing ? (
                <input
                  className="rename"
                  autoFocus
                  maxLength={20}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={() => setEditing(false)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setEditing(false);
                    if (e.key === 'Enter' && draft.trim().length >= 2) {
                      onRename(draft.trim().slice(0, 20));
                      setEditing(false);
                    }
                  }}
                />
              ) : (
                <div
                  className={`player-name ${isMe && onRename ? 'editable' : ''}`}
                  onClick={isMe && onRename ? () => (setDraft(p.name), setEditing(true)) : undefined}
                  title={isMe && onRename ? 'click to rename' : p.name}
                >
                  {p.name}
                  {isMe && onRename ? <span className="pencil" aria-hidden> ✎</span> : null}
                </div>
              )}
              <Squares solved={p.solved} />
              <div className={`player-score t-${t}`}>
                {p.done ? `${p.score} pts · ${p.status === 'won' ? 'solved' : 'out of mistakes'}` : status === 'live' ? `playing… ${p.mistakes ? `${p.mistakes} ✕` : ''}` : '—'}
              </div>
            </div>
          </div>
        );
      })}
    </aside>
  );
}
