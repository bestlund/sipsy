'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import {
  ALL_TYPES,
  INTEREST,
  PACE,
  SPICE_LABEL,
  TYPE_LABEL,
  formatNumber,
  type Action,
  type GameState,
  type Pace,
  type Player,
  type RoundType,
  type Settings,
  type Spice,
} from '@/lib/game';
import { useGame } from '@/lib/useGame';
import { useSounds } from '@/lib/useSounds';
import { loadSoundMode, saveSoundMode, synth, type SoundMode } from '@/lib/sound';

type Dispatch = (a: Action) => void;
type G = ReturnType<typeof useGame>;

interface Toast {
  id: number;
  text: string;
}

export default function Game({ code }: { code: string }) {
  const g = useGame(code);
  const { state, me, isHost, dispatch } = g;
  const [sheet, setSheet] = useState<null | 'drink' | 'scores' | 'menu'>(null);
  const [waitedLong, setWaitedLong] = useState(false);
  const [sound, setSound] = useState<SoundMode>('off');
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);

  useEffect(() => {
    const t = setTimeout(() => setWaitedLong(true), 8000);
    setSound(loadSoundMode());
    return () => clearTimeout(t);
  }, []);

  // Browsers keep audio locked until a tap; unlock on the first one.
  useEffect(() => {
    if (sound === 'off') return setSoundBlocked(false);
    setSoundBlocked(!synth.ready);
    const unlock = () => {
      if (synth.unlock()) setTimeout(() => setSoundBlocked(!synth.ready), 100);
    };
    window.addEventListener('pointerdown', unlock);
    return () => window.removeEventListener('pointerdown', unlock);
  }, [sound]);

  const changeSound = useCallback((mode: SoundMode) => {
    setSound(mode);
    saveSoundMode(mode);
    if (mode !== 'off' && synth.unlock()) setTimeout(() => synth.test(), 120);
  }, []);

  const toast = useCallback((text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);

  useSounds(state, sound, g.hostNow, g.clock);
  usePersonalAlerts(state, me, toast);

  if (g.kicked) {
    return (
      <main>
        <h1>You were removed</h1>
        <p className="muted">The host removed you from this game.</p>
        <Link className="btn" href="/">
          Back to start
        </Link>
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
            <Link className="btn" href="/">
              Back
            </Link>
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
        <header className="topbar">
          <div>
            <strong className="code-small">{code}</strong> {isHost && <span className="pill">host</span>}{' '}
            <span className="pill">{SPICE_LABEL[state.settings.spice]}</span>
          </div>
          <div className="row-tight">
            {g.status !== 'connected' && <span className="pill bad">{g.status}</span>}
            {sound !== 'off' && <span className="pill">🔊</span>}
            <button className="small ghost" onClick={() => setSheet('menu')} aria-label="Menu">
              ☰
            </button>
          </div>
        </header>

        {!g.online && <div className="banner warn">Offline demo mode (tabs in this browser only).</div>}
        {soundBlocked && <div className="banner">Tap anywhere to turn the sound on.</div>}
        {g.hostAway && (
          <div className="banner warn stack">
            <span>{host?.name ?? 'The host'} seems to have left.</span>
            <button className="small" onClick={g.becomeHost}>
              Take over as host
            </button>
          </div>
        )}
        {!mePlayer && <p className="muted">Joining…</p>}

        {state.phase === 'lobby' && <Lobby g={g} state={state} sound={sound} setSound={changeSound} />}
        {state.phase === 'question' && <Question g={g} state={state} />}
        {state.phase === 'reveal' && <Reveal g={g} state={state} />}
        {state.phase === 'event' && <DebtScreen g={g} state={state} />}
        {state.phase === 'paused' && (
          <div className="card center">
            <h2>Paused ⏸</h2>
            <p className="muted">Refill your drinks.</p>
            {isHost && (
              <button className="primary" onClick={() => dispatch({ t: 'resume' })}>
                Resume
              </button>
            )}
          </div>
        )}
        {state.phase === 'ended' && <Ended g={g} state={state} />}
      </main>

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            {t.text}
          </div>
        ))}
      </div>

      {mePlayer && <TabBar g={g} state={state} player={mePlayer} open={setSheet} />}

      {sheet && (
        <div className="overlay" onClick={() => setSheet(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            {sheet === 'drink' && mePlayer && (
              <DrinkSheet player={mePlayer} dispatch={dispatch} close={() => setSheet(null)} />
            )}
            {sheet === 'scores' && <Scoreboard g={g} state={state} />}
            {sheet === 'menu' && (
              <Menu g={g} state={state} sound={sound} setSound={changeSound} close={() => setSheet(null)} />
            )}
            <div className="spacer" />
            <button className="ghost" onClick={() => setSheet(null)}>
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** Toasts + vibration for things that happen to *your* account outside the normal reveal. */
function usePersonalAlerts(state: GameState | null, me: string, toast: (t: string) => void) {
  const prev = useRef<GameState | null>(null);
  useEffect(() => {
    const p = prev.current;
    prev.current = state;
    if (!state || !p) return;
    const mine = state.players.find((x) => x.id === me);
    const was = p.players.find((x) => x.id === me);
    if (!mine || !was) return;
    const spicy = state.settings.spice >= 2;
    let hit = false;
    if ((mine.interest ?? 0) > (was.interest ?? 0)) {
      toast(spicy ? '💸 Interest: +1. Drink, coward.' : '💸 Interest: +1 for sitting on your sips.');
      hit = true;
    }
    const g = state.round?.result?.giver;
    const pg = p.round?.result?.giver;
    if (g?.to === me && !pg?.to && state.round?.n === p.round?.n) {
      const from = state.players.find((x) => x.id === g.playerId)?.name ?? 'Someone';
      toast(g.auto ? `🎲 The game picked you: +${g.sips}` : `😈 ${from} gave you ${g.sips} sips`);
      hit = true;
    }
    if (state.event?.target === me && state.event.outcome === 'late' && !p.event?.outcome) {
      toast('⏰ Late fee: +2. Should have paid.');
      hit = true;
    }
    if (hit || (state.phase === 'reveal' && p.phase === 'question' && (state.round?.result?.penalties[me] ?? 0) > 0)) {
      try {
        navigator.vibrate?.([70, 40, 70]);
      } catch {
        /* not supported (iPhone) */
      }
    }
  }, [state, me, toast]);
}

function nameOf(state: GameState, id: string) {
  return state.players.find((p) => p.id === id)?.name ?? '?';
}

function mmss(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function TabBar({
  g,
  state,
  player,
  open,
}: {
  g: G;
  state: GameState;
  player: Player;
  open: (s: 'drink' | 'scores') => void;
}) {
  const active = state.phase === 'question' || state.phase === 'reveal' || state.phase === 'event';
  const dueIn = player.dueAt ? player.dueAt - g.hostNow : null;
  const showInterest = state.settings.interest && active && player.bank > 0 && dueIn !== null;
  const [flash, setFlash] = useState(false);
  const last = useRef(player.bank);
  useEffect(() => {
    if (player.bank > last.current) {
      setFlash(true);
      const t = setTimeout(() => setFlash(false), 900);
      last.current = player.bank;
      return () => clearTimeout(t);
    }
    last.current = player.bank;
  }, [player.bank]);

  return (
    <nav className="tabbar">
      <div className="tabbar-inner">
        <div className="sips">
          <div className="muted small">Your tab</div>
          <strong className={flash ? 'flash' : ''}>{player.bank}</strong>{' '}
          <span className="muted small">owed · {player.drunk} drunk</span>
          {showInterest && (
            <div className={`small ${dueIn! < 30_000 ? 'bad-text' : 'muted'}`}>
              {player.bank >= INTEREST.cap ? 'Interest maxed out' : `+1 interest in ${mmss(dueIn!)}`}
            </div>
          )}
        </div>
        <button onClick={() => open('scores')}>Scores</button>
        <button className="primary" disabled={player.bank === 0} onClick={() => open('drink')}>
          Drink
        </button>
      </div>
    </nav>
  );
}

function Segmented<T extends string | number>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="segmented" role="radiogroup">
      {options.map((o) => (
        <button
          key={String(o.value)}
          role="radio"
          aria-checked={o.value === value}
          className={o.value === value ? 'on' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Toggle({
  on,
  label,
  hint,
  onChange,
}: {
  on: boolean;
  label: string;
  hint: string;
  onChange: (v: boolean) => void;
}) {
  return (
    <button className={`toggle ${on ? 'on' : ''}`} role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span>
        <strong>{label}</strong>
        <span className="muted small block">{hint}</span>
      </span>
      <span className="knob" aria-hidden />
    </button>
  );
}

const SPICE_HINT: Record<Spice, string> = {
  1: 'Clean party questions.',
  2: 'Exes, hookups, bad decisions. Swearing in the results.',
  3: 'Sex, roasts, no mercy. Only if everyone is up for it.',
};

const SOUND_HINT: Record<SoundMode, string> = {
  off: 'No sound from this phone.',
  sfx: 'Countdown, lock-ins, reveals, sirens. Works on top of your own music.',
  beat: 'Effects plus a beat that speeds up as time runs out. For a pure pre-game.',
};

function SoundPicker({ sound, setSound }: { sound: SoundMode; setSound: (m: SoundMode) => void }) {
  return (
    <>
      <Segmented
        value={sound}
        onChange={setSound}
        options={[
          { value: 'off', label: 'Off' },
          { value: 'sfx', label: 'Effects' },
          { value: 'beat', label: 'Beat' },
        ]}
      />
      <p className="muted small">{SOUND_HINT[sound]}</p>
    </>
  );
}

function Lobby({
  g,
  state,
  sound,
  setSound,
}: {
  g: G;
  state: GameState;
  sound: SoundMode;
  setSound: (m: SoundMode) => void;
}) {
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const url = typeof window !== 'undefined' ? `${window.location.origin}/g/${state.code}` : '';
  const set = (settings: Partial<Settings>) => g.dispatch({ t: 'settings', settings });

  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 360 })
      .then(setQr)
      .catch(() => {});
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
    if (types.length) set({ types });
  };

  const st = state.settings;
  const pace = PACE[st.pace];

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
        <>
          <button className="primary big" onClick={() => g.dispatch({ t: 'start' })}>
            Start game
          </button>
          {state.players.length < 2 && <p className="muted small center">Waiting for at least one more player…</p>}
          <div className="spacer" />
          <details
            className="card settings"
            open={settingsOpen}
            onToggle={(e) => setSettingsOpen((e.target as HTMLDetailsElement).open)}
          >
            <summary>
              <strong>Settings</strong>
              <span className="muted small block">
                {SPICE_LABEL[st.spice]} · {pace.label} · {st.types.length} round type{st.types.length > 1 ? 's' : ''} ·
                Sound {sound === 'off' ? 'off' : sound === 'sfx' ? 'effects' : 'beat'}
              </span>
            </summary>
            <div className="stack">
              <h2>Spice</h2>
              <Segmented<Spice>
                value={st.spice}
                onChange={(spice) => set({ spice })}
                options={[1, 2, 3].map((v) => ({ value: v as Spice, label: SPICE_LABEL[v as Spice] }))}
              />
              <p className="muted small">{SPICE_HINT[st.spice]}</p>

              <h2>Pace</h2>
              <Segmented<Pace>
                value={st.pace}
                onChange={(p) => set({ pace: p })}
                options={(['blitz', 'fast', 'chill'] as Pace[]).map((p) => ({ value: p, label: PACE[p].label }))}
              />
              <p className="muted small">
                {pace.tap} s to tap, {pace.type} s when you type a number.
              </p>

              <h2>Rounds</h2>
              {ALL_TYPES.map((t) => (
                <Toggle
                  key={t}
                  on={st.types.includes(t)}
                  label={TYPE_LABEL[t]}
                  hint={
                    t === 'estimate'
                      ? 'Guess a number. Furthest off drinks 3, closest hands out 2.'
                      : t === 'mostLikely'
                        ? 'Vote on someone in the room. One sip per vote.'
                        : 'Agree or disagree. The minority drinks 2.'
                  }
                  onChange={() => toggleType(t)}
                />
              ))}

              <h2>Rules</h2>
              <Toggle
                on={st.slowpoke}
                label="Slowpoke tax"
                hint="Last to lock in drinks 1."
                onChange={(v) => set({ slowpoke: v })}
              />
              <Toggle
                on={st.interest}
                label="Interest"
                hint="Sit on sips for 3 min without drinking: +1, then +1 every 2 min."
                onChange={(v) => set({ interest: v })}
              />
              <Toggle
                on={st.autoNext}
                label="Auto next round"
                hint="Keeps it moving. You can always hold it."
                onChange={(v) => set({ autoNext: v })}
              />
              <p className="muted small">Owe 8+ sips and the Debt Collector stops the game until you drink half.</p>

              <h2>Sound on this phone</h2>
              <SoundPicker sound={sound} setSound={setSound} />
              <p className="muted small">Connect this phone to a speaker. Only this phone needs sound on.</p>
            </div>
          </details>
        </>
      ) : (
        <div className="card center">
          <p>Waiting for {nameOf(state, state.hostId)} to start…</p>
          <p className="muted small">
            {SPICE_LABEL[st.spice]} · {PACE[st.pace].label} · {st.types.map((t) => TYPE_LABEL[t]).join(', ')}
          </p>
        </div>
      )}
    </>
  );
}

function PlayerList({ g, state, scores }: { g: G; state: GameState; scores?: boolean }) {
  const players = scores ? [...state.players].sort((a, b) => b.drunk + b.bank - (a.drunk + a.bank)) : state.players;
  return (
    <ul className="list">
      {players.map((p) => (
        <li key={p.id}>
          <span>
            <span className={`dot ${g.present.includes(p.id) ? 'on' : ''}`} />
            <span className={p.id === g.me ? 'me' : ''}>{p.name}</span>
            {p.id === state.hostId && ' 👑'}
          </span>
          <span className="row-tight">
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
  const secs = Math.ceil(left / 1000);
  return (
    <>
      <div className="timer">
        <span>
          Round {r.n} · {TYPE_LABEL[r.type]}
        </span>
        <span className={`secs ${secs <= 3 ? 'hot' : ''}`}>{secs}</span>
      </div>
      <div className="bar">
        <div className={secs <= 3 ? 'hot' : ''} style={{ width: `${Math.min(100, (left / total) * 100)}%` }} />
      </div>
    </>
  );
}

function Question({ g, state }: { g: G; state: GameState }) {
  const r = state.round!;
  const mine = r.answers[g.me];
  const [value, setValue] = useState('');
  const [sent, setSent] = useState<{ v: string | number; at: number } | null>(null);
  const { dispatch, clock } = g;

  // reset local input between rounds
  useEffect(() => {
    setValue('');
    setSent(null);
  }, [r.n]);

  const answer = (v: string | number) => {
    const at = clock();
    setSent({ v, at });
    dispatch({ t: 'answer', value: v, at });
  };

  // Resend if the host hasn't registered our answer yet (e.g. a dropped message).
  useEffect(() => {
    if (sent === null || mine !== undefined) return;
    const id = setInterval(() => dispatch({ t: 'answer', value: sent.v, at: sent.at }), 2000);
    return () => clearInterval(id);
  }, [sent, mine, dispatch]);

  const waitingFor = state.players.filter((p) => g.present.includes(p.id) && r.answers[p.id] === undefined);
  const lockedCount = Object.keys(r.answers).length;
  const locked = mine !== undefined || sent !== null;
  const shown = mine ?? sent?.v;

  return (
    <div className="card">
      <Countdown g={g} state={state} />
      <div className="prompt">{r.prompt}</div>

      {locked ? (
        <div className="stack">
          <p>
            ✓ Locked in:{' '}
            <strong>
              {r.type === 'mostLikely'
                ? nameOf(state, String(shown))
                : r.type === 'estimate'
                  ? formatNumber(Number(shown))
                  : shown === 'agree'
                    ? 'Agree'
                    : 'Disagree'}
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
          <input
            inputMode="decimal"
            enterKeyHint="go"
            autoFocus
            placeholder="First instinct…"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <button className="primary" type="submit" disabled={!value.trim()}>
            Lock in
          </button>
        </form>
      ) : r.type === 'hotTake' ? (
        <div className="row">
          <button className="primary big" onClick={() => answer('agree')}>
            Agree 👍
          </button>
          <button className="big" onClick={() => answer('disagree')}>
            Disagree 👎
          </button>
        </div>
      ) : (
        <div className="grid2">
          {state.players.map((p) => (
            <button key={p.id} onClick={() => answer(p.id)}>
              {p.name}
              {p.id === g.me ? ' (you)' : ''}
            </button>
          ))}
        </div>
      )}

      <p className="muted small center" style={{ marginTop: 12 }}>
        {lockedCount}/{state.players.filter((p) => g.present.includes(p.id)).length} locked in
      </p>

      {g.isHost && (
        <button className="ghost small" style={{ width: '100%' }} onClick={() => dispatch({ t: 'close' })}>
          End round now
        </button>
      )}
    </div>
  );
}

function NextIn({ g, at }: { g: G; at?: number }) {
  if (!at) return null;
  const secs = Math.max(0, Math.ceil((at - g.hostNow) / 1000));
  return <p className="muted small center">Next up in {secs}…</p>;
}

function Reveal({ g, state }: { g: G; state: GameState }) {
  const r = state.round!;
  const res = r.result!;
  const myPenalty = res.penalties[g.me] ?? 0;
  const debtor = [...state.players].sort((a, b) => b.bank - a.bank)[0];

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
      <div className="card center">
        <h2 className={myPenalty > 0 ? 'bad-text' : ''}>
          {myPenalty > 0 ? `You: +${myPenalty} sip${myPenalty > 1 ? 's' : ''} 🍺` : "You're safe 😇"}
        </h2>
        {res.lines.map((l, i) => (
          <p key={i} className="small">
            {l}
          </p>
        ))}
      </div>

      {res.giver && <Giver g={g} state={state} />}

      <div className="card">
        <div className="timer">
          <span>
            Round {r.n} · {TYPE_LABEL[r.type]}
          </span>
        </div>
        <div className="prompt small-prompt">{r.prompt}</div>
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
                {res.penalties[row.id] ? <strong className="bad-text"> +{res.penalties[row.id]}</strong> : null}
              </span>
            </li>
          ))}
        </ul>
        {debtor && debtor.bank >= 5 && (
          <p className="muted small" style={{ marginTop: 10 }}>
            Biggest tab: <strong>{debtor.name}</strong> owes {debtor.bank}. Everyone look at{' '}
            {debtor.id === g.me ? 'you' : debtor.name}.
          </p>
        )}
      </div>

      {state.settings.autoNext && <NextIn g={g} at={r.nextAt} />}
      {g.isHost && (
        <div className="row">
          <button className="primary" onClick={() => g.dispatch({ t: 'next' })}>
            Next now
          </button>
          <button onClick={() => g.dispatch({ t: 'pause' })}>Hold</button>
        </div>
      )}
    </>
  );
}

function Giver({ g, state }: { g: G; state: GameState }) {
  const giver = state.round!.result!.giver!;
  if (giver.to) {
    return (
      <div className="card center">
        <p>
          {giver.auto ? '🎲 The game' : nameOf(state, giver.playerId)} gave {giver.sips} sips to{' '}
          <strong>{nameOf(state, giver.to)}</strong> 😈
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
    <div className="card stack accent-card">
      <h2>Give {giver.sips} sips to…</h2>
      <div className="grid2">
        {state.players
          .filter((p) => p.id !== g.me)
          .map((p) => (
            <button key={p.id} onClick={() => g.dispatch({ t: 'give', to: p.id })}>
              {p.name}
            </button>
          ))}
      </div>
      <p className="muted small center">Too slow and the game picks for you.</p>
    </div>
  );
}

function DebtScreen({ g, state }: { g: G; state: GameState }) {
  const ev = state.event!;
  const name = nameOf(state, ev.target);
  const mine = ev.target === g.me;
  const left = Math.max(0, Math.ceil((ev.endsAt - g.hostNow) / 1000));

  if (ev.outcome) {
    return (
      <div className="card center debt">
        <h1>{ev.outcome === 'paid' ? '✅' : '⏰'}</h1>
        <h2>{ev.outcome === 'paid' ? `${mine ? 'You' : name} paid up.` : `${mine ? 'You' : name} didn't pay.`}</h2>
        <p className="muted">
          {ev.outcome === 'paid' ? `${ev.amount} sips down. Respect.` : 'Late fee: +2. The debt stays.'}
        </p>
        {g.isHost && !state.settings.autoNext && (
          <button className="primary" onClick={() => g.dispatch({ t: 'next' })}>
            Next round
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="card center debt">
      <div className="siren">🚨 Debt Collector 🚨</div>
      {mine ? (
        <>
          <h2>You owe {ev.owed} sips.</h2>
          <p>Drink {ev.amount} right now. Everyone is watching.</p>
        </>
      ) : (
        <>
          <h2>
            {name} owes {ev.owed} sips.
          </h2>
          <p>
            Stare at {name} until they drink {ev.amount}.
          </p>
        </>
      )}
      <div className="secs big-secs">{left}</div>
      {mine && (
        <button className="primary big" onClick={() => g.dispatch({ t: 'pay' })}>
          I drank {ev.amount}
        </button>
      )}
      {g.isHost && (
        <button className="ghost small" style={{ marginTop: 12 }} onClick={() => g.dispatch({ t: 'next' })}>
          Skip
        </button>
      )}
    </div>
  );
}

function Ended({ g, state }: { g: G; state: GameState }) {
  const ranked = [...state.players].sort((a, b) => b.drunk + b.bank - (a.drunk + a.bank));
  const deadbeat = [...state.players].sort((a, b) => b.bank - a.bank)[0];
  return (
    <>
      <div className="card center">
        <h2>Game over 🏁</h2>
        {ranked[0] && ranked[0].drunk + ranked[0].bank > 0 && (
          <p>
            🏆 Thirstiest: <strong>{ranked[0].name}</strong> ({ranked[0].drunk + ranked[0].bank} sips)
          </p>
        )}
        {deadbeat && deadbeat.bank > 0 && (
          <p>
            💸 Still owes: <strong>{deadbeat.name}</strong> ({deadbeat.bank}). Settle up.
          </p>
        )}
      </div>
      <div className="card">
        <h2>Scores</h2>
        <PlayerList g={g} state={state} scores />
      </div>
      {g.isHost ? (
        <button className="primary" onClick={() => g.dispatch({ t: 'restart' })}>
          Play again
        </button>
      ) : (
        <p className="muted center small">The host can start a new game.</p>
      )}
      <div className="spacer" />
      <Link className="btn" href="/">
        Leave
      </Link>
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
      <h2>
        You owe {player.bank} sip{player.bank === 1 ? '' : 's'}
      </h2>
      <p className="muted small">
        Tap after you&apos;ve actually drunk them. Drinking anything resets your interest clock.
      </p>
      <button onClick={() => drink(1)} disabled={player.bank < 1}>
        I drank 1
      </button>
      {player.bank >= 3 && <button onClick={() => drink(3)}>I drank 3</button>}
      <button className="primary" onClick={() => drink(player.bank)} disabled={player.bank < 1}>
        I drank all {player.bank}
      </button>
    </div>
  );
}

function Menu({
  g,
  state,
  sound,
  setSound,
  close,
}: {
  g: G;
  state: GameState;
  sound: SoundMode;
  setSound: (m: SoundMode) => void;
  close: () => void;
}) {
  const act = (a: Action) => {
    g.dispatch(a);
    close();
  };
  const playing = state.phase !== 'paused' && state.phase !== 'ended' && state.phase !== 'lobby';
  return (
    <div className="stack">
      <h2>Menu</h2>
      {g.isHost && playing && <button onClick={() => act({ t: 'pause' })}>Pause game</button>}
      {g.isHost && state.phase === 'paused' && <button onClick={() => act({ t: 'resume' })}>Resume game</button>}
      {g.isHost && state.phase !== 'ended' && state.phase !== 'lobby' && (
        <button className="danger" onClick={() => confirm('End the game?') && act({ t: 'end' })}>
          End game
        </button>
      )}
      <div className="muted small">Sound on this phone</div>
      <SoundPicker sound={sound} setSound={setSound} />
      <div className="muted small">
        Room {state.code} · {SPICE_LABEL[state.settings.spice]} · {PACE[state.settings.pace].label} ·{' '}
        {g.online ? 'online' : 'demo mode'} · {g.status}
      </div>
      <Link className="btn" href="/">
        Leave game
      </Link>
    </div>
  );
}
