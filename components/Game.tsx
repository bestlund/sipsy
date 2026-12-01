'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import {
  ALL_TYPES,
  TYPE_LABEL,
  formatNumber,
  type Action,
  type GameState,
  type Player,
  type RoundType,
} from '@/lib/game';
import { useGame } from '@/lib/useGame';

type Dispatch = (a: Action) => void;

export default function Game({ code }: { code: string }) {
  const g = useGame(code);
  const { state, me, isHost, dispatch } = g;
  const [sheet, setSheet] = useState<null | 'drink' | 'scores' | 'menu'>(null);
  const [waitedLong, setWaitedLong] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setWaitedLong(true), 8000);
    return () => clearTimeout(t);
  }, []);

  if (g.kicked) {
    return (
      <main>
        <h1>You were removed</h1>
        <p className="muted">The host removed you from this game.</p>
        <Link className="btn" href="/">Back to start</Link>
      </main>
    );
  }

  if (!state) {
    return (
      <main>
        <h1>{code}</h1>
        <p className="muted">{g.status === 'connected' ? 'Looking for the host…' : 'Connecting…'}</p>
        {waitedLong && (
          <div className="card">
            <p>Can&apos;t find this game.</p>
            <p className="muted small">Check the code, or ask the host to open the game on their phone.</p>
            <Link className="btn" href="/">Back</Link>
          </div>
        )}
      </main>
    );
  }

  const mePlayer = state.players.find((p) => p.id === me);
  const host = state.players.find((p) => p.id === state.hostId);

  return (
    <>
      <main>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div>
            <strong style={{ letterSpacing: '0.15em' }}>{code}</strong>{' '}
            {isHost && <span className="pill">host</span>}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {g.status !== 'connected' && <span className="pill bad">{g.status}</span>}{' '}
            <button className="small ghost" onClick={() => setSheet('menu')} aria-label="Menu">☰</button>
          </div>
        </header>

        {!g.online && <div className="banner warn">Offline demo mode (tabs in this browser only).</div>}
        {g.hostAway && (
          <div className="banner warn stack">
            <span>{host?.name ?? 'The host'} seems to have left.</span>
            <button className="small" onClick={g.becomeHost}>Take over as host</button>
          </div>
        )}
        {!mePlayer && <p className="muted">Joining…</p>}

        {state.phase === 'lobby' && <Lobby g={g} state={state} />}
        {state.phase === 'question' && <Question g={g} state={state} />}
        {state.phase === 'reveal' && <Reveal g={g} state={state} />}
        {state.phase === 'paused' && (
          <div className="card center">
            <h2>Paused ⏸</h2>
            <p className="muted">Refill your drinks.</p>
            {isHost && <button className="primary" onClick={() => dispatch({ t: 'resume' })}>Resume</button>}
          </div>
        )}
        {state.phase === 'ended' && <Ended g={g} state={state} />}
      </main>

      {mePlayer && (
        <nav className="tabbar">
          <div className="tabbar-inner">
            <div className="sips">
              <div className="muted small">Your sip account</div>
              <strong>{mePlayer.bank}</strong> <span className="muted small">owed · {mePlayer.drunk} drunk</span>
            </div>
            <button onClick={() => setSheet('scores')}>Scores</button>
            <button className="primary" disabled={mePlayer.bank === 0} onClick={() => setSheet('drink')}>
              Drink
            </button>
          </div>
        </nav>
      )}

      {sheet && (
        <div className="overlay" onClick={() => setSheet(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            {sheet === 'drink' && mePlayer && <DrinkSheet player={mePlayer} dispatch={dispatch} close={() => setSheet(null)} />}
            {sheet === 'scores' && <Scoreboard g={g} state={state} />}
            {sheet === 'menu' && <Menu g={g} state={state} close={() => setSheet(null)} />}
            <div className="spacer" />
            <button className="ghost" onClick={() => setSheet(null)}>Close</button>
          </div>
        </div>
      )}
    </>
  );
}

type G = ReturnType<typeof useGame>;

function nameOf(state: GameState, id: string) {
  return state.players.find((p) => p.id === id)?.name ?? '?';
}

function Lobby({ g, state }: { g: G; state: GameState }) {
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState(false);
  const url = typeof window !== 'undefined' ? `${window.location.origin}/g/${state.code}` : '';

  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 360 }).then(setQr).catch(() => {});
  }, [url]);

  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ title: 'Join my game', url });
      else {
        await navigator.clipboard.writeText(url);
        setCopied(true);
      }
    } catch {
      /* user cancelled */
    }
  };

  const toggleType = (t: RoundType) => {
    const has = state.settings.types.includes(t);
    const types = has ? state.settings.types.filter((x) => x !== t) : [...state.settings.types, t];
    if (types.length) g.dispatch({ t: 'settings', settings: { types } });
  };

  return (
    <>
      <div className="card center">
        <div className="muted small">Room code</div>
        <div className="code-big">{state.code}</div>
        {qr && <img className="qr" src={qr} alt="QR code to join" />}
        <button className="small ghost" style={{ margin: '8px auto 0' }} onClick={share}>
          {copied ? 'Link copied!' : 'Share link'}
        </button>
      </div>

      <div className="card">
        <h2>Players ({state.players.length})</h2>
        <PlayerList g={g} state={state} />
      </div>

      {g.isHost ? (
        <div className="card stack">
          <h2>Settings</h2>
          <div className="muted small">Round types</div>
          {ALL_TYPES.map((t) => (
            <button key={t} className={state.settings.types.includes(t) ? 'selected' : ''} onClick={() => toggleType(t)}>
              {state.settings.types.includes(t) ? '✓ ' : ''}
              {TYPE_LABEL[t]}
            </button>
          ))}
          <div className="muted small">Time per question</div>
          <div className="row">
            {[15, 30, 45, 60].map((s) => (
              <button
                key={s}
                className={state.settings.seconds === s ? 'selected' : ''}
                onClick={() => g.dispatch({ t: 'settings', settings: { seconds: s } })}
              >
                {s}s
              </button>
            ))}
          </div>
          <div className="spacer" />
          <button className="primary" onClick={() => g.dispatch({ t: 'start' })}>
            Start game
          </button>
          {state.players.length < 2 && <p className="muted small center">Waiting for at least one more player…</p>}
        </div>
      ) : (
        <p className="muted center">Waiting for {nameOf(state, state.hostId)} to start…</p>
      )}
    </>
  );
}

function PlayerList({ g, state, scores }: { g: G; state: GameState; scores?: boolean }) {
  const players = scores
    ? [...state.players].sort((a, b) => b.drunk + b.bank - (a.drunk + a.bank))
    : state.players;
  return (
    <ul className="list">
      {players.map((p) => (
        <li key={p.id}>
          <span>
            <span className={`dot ${g.present.includes(p.id) ? 'on' : ''}`} />
            <span className={p.id === g.me ? 'me' : ''}>{p.name}</span>
            {p.id === state.hostId && ' 👑'}
          </span>
          <span className="row" style={{ flex: 'none' }}>
            {scores && (
              <span className="small">
                <strong>{p.drunk}</strong> drunk · {p.bank} owed
              </span>
            )}
            {g.isHost && p.id !== g.me && (
              <button
                className="small ghost"
                aria-label={`Remove ${p.name}`}
                onClick={() => confirm(`Remove ${p.name} from the game?`) && g.dispatch({ t: 'kick', target: p.id })}
              >
                ✕
              </button>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Countdown({ g, state }: { g: G; state: GameState }) {
  const r = state.round!;
  const total = r.endsAt - r.startedAt;
  const left = Math.max(0, r.endsAt - g.hostNow);
  return (
    <>
      <div className="timer">
        <span>
          Round {r.n} · {TYPE_LABEL[r.type]}
        </span>
        <span>{Math.ceil(left / 1000)}s</span>
      </div>
      <div className="bar">
        <div style={{ width: `${Math.min(100, (left / total) * 100)}%` }} />
      </div>
    </>
  );
}

function Question({ g, state }: { g: G; state: GameState }) {
  const r = state.round!;
  const mine = r.answers[g.me];
  const [value, setValue] = useState('');
  const [sent, setSent] = useState<string | number | null>(null);

  // reset local input between rounds
  useEffect(() => {
    setValue('');
    setSent(null);
  }, [r.n]);

  const answer = (v: string | number) => {
    setSent(v);
    g.dispatch({ t: 'answer', value: v });
  };

  // Resend if the host hasn't registered our answer yet (e.g. a dropped message).
  const { dispatch } = g;
  useEffect(() => {
    if (sent === null || mine !== undefined) return;
    const id = setInterval(() => dispatch({ t: 'answer', value: sent }), 2500);
    return () => clearInterval(id);
  }, [sent, mine, dispatch]);

  const waitingFor = state.players.filter((p) => g.present.includes(p.id) && r.answers[p.id] === undefined);
  const locked = mine !== undefined || sent !== null;
  const shown = mine ?? sent;

  return (
    <div className="card">
      <Countdown g={g} state={state} />
      <div className="prompt">{r.prompt}</div>

      {locked ? (
        <div className="stack">
          <p>
            ✓ Locked in:{' '}
            <strong>
              {r.type === 'mostLikely' ? nameOf(state, String(shown)) : r.type === 'estimate' ? formatNumber(Number(shown)) : String(shown)}
            </strong>
          </p>
          {waitingFor.length > 0 && (
            <p className="muted small">Waiting for {waitingFor.map((p) => p.name).join(', ')}</p>
          )}
        </div>
      ) : r.type === 'estimate' ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(value.replace(/\s/g, '').replace(',', '.'));
            if (value.trim() && Number.isFinite(n)) answer(n);
          }}
        >
          <input inputMode="decimal" autoFocus placeholder="Your guess" value={value} onChange={(e) => setValue(e.target.value)} />
          <button className="primary" type="submit" disabled={!value.trim()}>
            Lock in
          </button>
        </form>
      ) : r.type === 'hotTake' ? (
        <div className="row">
          <button className="primary" onClick={() => answer('agree')}>Agree 👍</button>
          <button onClick={() => answer('disagree')}>Disagree 👎</button>
        </div>
      ) : (
        <div className="stack">
          {state.players.map((p) => (
            <button key={p.id} onClick={() => answer(p.id)}>
              {p.name}
              {p.id === g.me ? ' (you)' : ''}
            </button>
          ))}
        </div>
      )}

      {g.isHost && (
        <>
          <div className="spacer" />
          <button className="ghost small" style={{ width: '100%' }} onClick={() => g.dispatch({ t: 'close' })}>
            End round now
          </button>
        </>
      )}
    </div>
  );
}

function Reveal({ g, state }: { g: G; state: GameState }) {
  const r = state.round!;
  const res = r.result!;
  const myPenalty = res.penalties[g.me] ?? 0;

  const answerRows = useMemo(() => {
    const ids = Object.keys(r.answers);
    if (r.type === 'estimate' && r.answer !== undefined) {
      return ids
        .sort((a, b) => Math.abs(Number(r.answers[a]) - r.answer!) - Math.abs(Number(r.answers[b]) - r.answer!))
        .map((id) => ({ id, label: formatNumber(Number(r.answers[id])) }));
    }
    if (r.type === 'mostLikely') {
      return ids.map((id) => ({ id, label: `→ ${nameOf(state, String(r.answers[id]))}` }));
    }
    return ids.map((id) => ({ id, label: r.answers[id] === 'agree' ? 'Agree 👍' : 'Disagree 👎' }));
  }, [r, state]);

  return (
    <>
      <div className="card">
        <div className="timer">
          <span>
            Round {r.n} · {TYPE_LABEL[r.type]}
          </span>
        </div>
        <div className="prompt">{r.prompt}</div>
        {r.type === 'estimate' && r.answer !== undefined && (
          <p>
            Answer: <strong style={{ fontSize: 28 }}>{formatNumber(r.answer)}</strong> {r.unit ?? ''}
          </p>
        )}
        <ul className="list">
          {answerRows.map((row) => (
            <li key={row.id}>
              <span className={row.id === g.me ? 'me' : ''}>{nameOf(state, row.id)}</span>
              <span>
                {row.label}
                {res.penalties[row.id] ? <strong style={{ color: 'var(--bad)' }}> +{res.penalties[row.id]}</strong> : null}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="card center">
        <h2>{myPenalty > 0 ? `You: +${myPenalty} sip${myPenalty > 1 ? 's' : ''} 🍺` : "You're safe 😇"}</h2>
        {res.lines.map((l, i) => (
          <p key={i} className="muted small">{l}</p>
        ))}
      </div>

      {res.giver && <Giver g={g} state={state} />}

      {g.isHost && (
        <div className="stack">
          <button className="primary" onClick={() => g.dispatch({ t: 'next' })}>Next round</button>
          <div className="row">
            <button onClick={() => g.dispatch({ t: 'pause' })}>Pause</button>
            <button className="danger" onClick={() => confirm('End the game?') && g.dispatch({ t: 'end' })}>End game</button>
          </div>
        </div>
      )}
      {!g.isHost && <p className="muted center small">Waiting for {nameOf(state, state.hostId)} to start the next round…</p>}
    </>
  );
}

function Giver({ g, state }: { g: G; state: GameState }) {
  const giver = state.round!.result!.giver!;
  if (giver.to) {
    return (
      <div className="card center">
        <p>
          {nameOf(state, giver.playerId)} gave {giver.sips} sips to <strong>{nameOf(state, giver.to)}</strong> 😈
        </p>
      </div>
    );
  }
  if (giver.playerId !== g.me) {
    return (
      <div className="card center muted">
        {nameOf(state, giver.playerId)} is choosing who gets {giver.sips} sips…
      </div>
    );
  }
  return (
    <div className="card stack">
      <h2>Give {giver.sips} sips to…</h2>
      {state.players
        .filter((p) => p.id !== g.me)
        .map((p) => (
          <button key={p.id} onClick={() => g.dispatch({ t: 'give', to: p.id })}>
            {p.name}
          </button>
        ))}
    </div>
  );
}

function Ended({ g, state }: { g: G; state: GameState }) {
  const ranked = [...state.players].sort((a, b) => b.drunk + b.bank - (a.drunk + a.bank));
  return (
    <>
      <div className="card center">
        <h2>Game over 🏁</h2>
        {ranked[0] && (ranked[0].drunk + ranked[0].bank) > 0 && (
          <p>
            🏆 Thirstiest: <strong>{ranked[0].name}</strong> ({ranked[0].drunk + ranked[0].bank} sips)
          </p>
        )}
      </div>
      <div className="card">
        <h2>Scores</h2>
        <PlayerList g={g} state={state} scores />
      </div>
      {g.isHost ? (
        <button className="primary" onClick={() => g.dispatch({ t: 'restart' })}>Play again</button>
      ) : (
        <p className="muted center small">The host can start a new round.</p>
      )}
      <div className="spacer" />
      <Link className="btn" href="/">Leave</Link>
    </>
  );
}

function Scoreboard({ g, state }: { g: G; state: GameState }) {
  return (
    <>
      <h2>Scores</h2>
      <PlayerList g={g} state={state} scores />
    </>
  );
}

function DrinkSheet({ player, dispatch, close }: { player: Player; dispatch: Dispatch; close: () => void }) {
  const drink = (n: number) => {
    dispatch({ t: 'drink', amount: n });
    close();
  };
  return (
    <div className="stack">
      <h2>You owe {player.bank} sip{player.bank === 1 ? '' : 's'}</h2>
      <p className="muted small">Drink some now or save them up. Tap after you&apos;ve actually drunk them.</p>
      <button onClick={() => drink(1)} disabled={player.bank < 1}>I drank 1</button>
      {player.bank >= 3 && <button onClick={() => drink(3)}>I drank 3</button>}
      <button className="primary" onClick={() => drink(player.bank)} disabled={player.bank < 1}>
        I drank all {player.bank}
      </button>
    </div>
  );
}

function Menu({ g, state, close }: { g: G; state: GameState; close: () => void }) {
  const act = (a: Action) => {
    g.dispatch(a);
    close();
  };
  return (
    <div className="stack">
      <h2>Menu</h2>
      {g.isHost && state.phase !== 'paused' && state.phase !== 'ended' && state.phase !== 'lobby' && (
        <button onClick={() => act({ t: 'pause' })}>Pause game</button>
      )}
      {g.isHost && state.phase === 'paused' && <button onClick={() => act({ t: 'resume' })}>Resume game</button>}
      {g.isHost && state.phase !== 'ended' && state.phase !== 'lobby' && (
        <button className="danger" onClick={() => confirm('End the game?') && act({ t: 'end' })}>End game</button>
      )}
      <div className="muted small">Room {state.code} · {g.online ? 'online' : 'demo mode'} · {g.status}</div>
      <Link className="btn" href="/">Leave game</Link>
    </div>
  );
}
