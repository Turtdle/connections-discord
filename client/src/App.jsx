import { useCallback, useEffect, useRef, useState } from 'react';
import { connectDiscord, base, fetchJson, saveWebName, inDiscord } from './discord.js';
import { transition } from './transition.js';
import Sidebar from './components/Sidebar.jsx';
import Game from './components/Game.jsx';
import Summary from './components/Summary.jsx';
import Builder from './components/Builder.jsx';

const POLL_MS = 2000; // room / sidebar
const TODAY_MS = 60000; // how often to ask which puzzle is current
const DEV_W = 340, DEV_H = 560; // the "device" is laid out at this size and scaled to fit

// URL -> what to show. /p/<id> is a custom puzzle, /new the builder, anything else today's daily.
function route(pathname = location.pathname) {
  const m = pathname.match(/^\/p\/([a-z0-9]{1,12})\/?$/i);
  if (m) return { page: 'play', pkey: `c${m[1].toLowerCase()}` };
  if (/^\/new\/?$/.test(pathname) && !inDiscord) return { page: 'new' };
  return { page: 'play', pkey: null }; // daily
}

export default function App() {
  const [game, setGame] = useState(null); // branding from the server
  const [nav, setNav] = useState(route);
  const [no, setNo] = useState(null); // today's puzzle number, decided by the server
  const [session, setSession] = useState(null);
  const [puzzle, setPuzzle] = useState(null);
  const [me, setMe] = useState(null); // my progress, from the server
  const [players, setPlayers] = useState([]);
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const noRef = useRef(null);
  const sidRef = useRef(null);
  const stageRef = useRef(null);
  const toastTimer = useRef(null);

  const pkey = nav.page === 'play' ? nav.pkey || (no ? `d${no}` : null) : null;

  // Scale the fixed device to fill the stage (Discord activity windows vary a lot).
  useEffect(() => {
    const stage = stageRef.current;
    const fit = () => {
      const { width, height } = stage.getBoundingClientRect();
      const avail = inDiscord && width > 640 ? width - 2 * 180 : width; // keep clear of the floating sidebar, stay centered
      const scale = Math.max(0.5, Math.min(avail / DEV_W, (height - (inDiscord ? 0 : 32)) / DEV_H) * 0.96);
      stage.style.setProperty('--scale', scale.toFixed(3));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(stage);
    return () => ro.disconnect();
  }, []);

  // Back/forward + in-app navigation.
  useEffect(() => {
    const onPop = () => setNav(route());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const go = (path) => {
    history.pushState(null, '', path);
    transition(() => {
      setPuzzle(null);
      setMe(null);
      setPlayers([]);
      setNav(route(path));
    });
  };

  // 1. branding, then identity (the Discord SDK needs the client id from the server)
  useEffect(() => {
    fetchJson(`${base}/api/config`)
      .then((cfg) => {
        setGame(cfg.game);
        document.title = cfg.game.title;
        document.documentElement.style.setProperty('--orange', cfg.game.accent);
        document.documentElement.style.setProperty('--orange-dark', cfg.game.accentDark);
        return connectDiscord(cfg.clientId);
      })
      .then(setSession)
      .catch((e) => setError(`Discord: ${e.message}`));
  }, []);

  // 2. which puzzle is "today". Re-checked every minute so the game rolls over at midnight.
  useEffect(() => {
    let timer;
    let cancelled = false;
    const check = async () => {
      try {
        const r = await fetch(`${base}/api/today`, { cache: 'no-store' });
        if (cancelled) return;
        if (r.ok) {
          const { no: latest } = await r.json();
          if (latest !== noRef.current) {
            noRef.current = latest;
            transition(() => {
              if (!nav.pkey) {
                setPuzzle(null);
                setMe(null);
              }
              setNo(latest);
            });
          }
        }
      } catch {
        /* transient; next check retries */
      }
      timer = setTimeout(check, noRef.current === null ? 5000 : TODAY_MS);
    };
    check();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [nav.pkey]);

  // 3. the puzzle itself (16 tiles only — the groups stay on the server)
  useEffect(() => {
    if (!pkey) return;
    let timer;
    let cancelled = false;
    const load = async () => {
      let r;
      try {
        r = await fetch(`${base}/api/puzzle/${pkey}`, { cache: 'no-store' });
      } catch {
        timer = setTimeout(load, 3000);
        return;
      }
      if (cancelled) return;
      if (r.status >= 500) {
        timer = setTimeout(load, 3000); // deploy cutover, or Claude still writing today's
        return;
      }
      if (!r.ok) return setError(r.status === 404 ? 'That puzzle doesn’t exist.' : `Puzzle: ${r.status}`);
      const data = await r.json();
      transition(() => setPuzzle(data));
    };
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pkey]);

  // Join the room. The server is the source of truth for progress, so this also restores state
  // after a refresh, and is re-run whenever the server forgets our session (401).
  const joinRoom = useCallback(async () => {
    const r = await fetch(`${base}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        pkey,
        guildId: session.guildId,
        channelId: session.channelId,
        access_token: session.access_token,
        anon: session.anon,
        web: session.web,
      }),
    });
    if (r.status === 401) throw new Error('Not authorized to join this room.');
    if (!r.ok) throw new Error(`join failed (${r.status})`);
    const data = await r.json();
    sidRef.current = data.sid;
    transition(() => {
      setMe(data);
      setPlayers(data.room.players);
    });
  }, [session, pkey]);

  // 4. poll the room for the live sidebar
  useEffect(() => {
    if (!session || !pkey || !puzzle) return;
    let stopped = false;
    sidRef.current = null;
    joinRoom().catch((e) => setError(e.message));

    const tick = async () => {
      if (stopped || !sidRef.current) return;
      try {
        const r = await fetch(`${base}/api/room?sid=${sidRef.current}`, { cache: 'no-store' });
        if (r.status === 401) return joinRoom(); // server restarted
        if (r.ok) setPlayers((await r.json()).players);
      } catch {
        /* transient network error; next tick retries */
      }
    };
    const id = setInterval(tick, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [session, pkey, puzzle, joinRoom]);

  const showToast = (kind, text) => {
    clearTimeout(toastTimer.current);
    setToast({ kind, text });
    toastTimer.current = setTimeout(() => setToast(null), kind === 'correct' ? 1200 : 1800);
  };

  // Resolves to { result, group?, commit? }. For a correct guess the board stays busy until Game has run the
  // tile animation and calls commit(), which applies the new state and shows the group name.
  const submitGuess = async (words) => {
    setBusy(true);
    try {
      const r = await fetch(`${base}/api/guess`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sid: sidRef.current, words }),
      });
      if (r.status === 401) {
        await joinRoom(); // resyncs progress from the server
        setBusy(false);
        return null;
      }
      if (!r.ok) throw new Error(`guess failed (${r.status})`);
      const data = await r.json();
      const { room, ...mine } = data;
      setPlayers(room.players);
      if (data.already) {
        showToast('info', 'already guessed');
        setBusy(false);
        return null;
      }
      if (data.result === 'correct') {
        // busy stays true until Game finishes the animation and commits.
        return {
          result: 'correct',
          group: data.group,
          commit: () => {
            showToast('correct', data.group.name);
            transition(() => setMe(mine));
            setBusy(false);
          },
        };
      }
      showToast(data.result === 'one_away' ? 'near' : 'wrong', data.result === 'one_away' ? 'one away…' : 'nope');
      // The reveal on a finished game waits a beat so the last toast lands first.
      setTimeout(() => transition(() => setMe(mine)), mine.status !== 'playing' ? 1200 : 0);
      setBusy(false);
      return { result: data.result };
    } catch (e) {
      console.warn(e);
      setBusy(false);
      return null;
    }
  };

  const rename = (name) => {
    saveWebName(name);
    setSession({ ...session, web: { ...session.web, name }, user: { ...session.user, name } });
  };

  const shareUrl = nav.pkey ? location.href : location.origin;

  return (
    <div className="app">
      {/* The live player strip is a Discord thing; the website is just the board. */}
      {inDiscord && nav.page === 'play' ? <Sidebar players={players} me={session?.user} onRename={null} /> : null}
      <main className="stage" ref={stageRef}>
        <div className="device" style={{ width: DEV_W, height: DEV_H }}>
          {error ? (
            <div className="notice error">{error}</div>
          ) : !game || !session ? (
            <div className="notice">loading…</div>
          ) : nav.page === 'new' ? (
            <Builder game={game} author={session.user.name} onAuthor={(n) => n.trim().length >= 2 && rename(n)} onDone={(link) => go(new URL(link).pathname)} />
          ) : !puzzle || !me ? (
            <div className="notice">
              loading…
              {!nav.pkey && no ? <small>Claude may be writing today’s puzzle — a few seconds</small> : null}
            </div>
          ) : me.status !== 'playing' ? (
            <Summary game={game} puzzle={puzzle} me={me} shareUrl={shareUrl} />
          ) : (
            <Game game={game} puzzle={puzzle} me={me} toast={toast} busy={busy} onGuess={submitGuess} />
          )}
        </div>
        {!inDiscord && game ? (
          <nav className="footer">
            {nav.page === 'play' && nav.pkey ? (
              <a href="/" onClick={(e) => (e.preventDefault(), go('/'))}>today’s puzzle</a>
            ) : null}
            {nav.page !== 'new' ? (
              <a href="/new" onClick={(e) => (e.preventDefault(), go('/new'))}>make a puzzle for friends</a>
            ) : (
              <a href="/" onClick={(e) => (e.preventDefault(), go('/'))}>back to today’s puzzle</a>
            )}
          </nav>
        ) : null}
      </main>
    </div>
  );
}
