'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { cleanName, createGame, makeCode, normalizeCode } from '@/lib/game';
import { getName, getPlayerId, saveHostState, setName } from '@/lib/identity';
import { hasSupabase } from '@/lib/transport';

export default function Home() {
  const router = useRouter();
  const [name, setNameInput] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const stored = getName();
    if (stored) setNameInput((prev) => prev || stored);
    const c = new URLSearchParams(window.location.search).get('code');
    if (c) setCode(normalizeCode(c));
  }, []);

  const validName = cleanName(name).length > 0;

  const create = () => {
    if (!validName) return;
    setBusy(true);
    setName(cleanName(name));
    const newCode = makeCode();
    saveHostState(createGame(newCode, getPlayerId(), cleanName(name), Date.now()));
    router.push(`/g/${newCode}`);
  };

  const join = () => {
    const c = normalizeCode(code);
    if (!validName || c.length !== 4) return;
    setBusy(true);
    setName(cleanName(name));
    router.push(`/g/${c}`);
  };

  return (
    <main>
      <h1>Sipsy 🍻</h1>
      <p className="muted">Party drinking game. Everyone plays on their own phone. No ads, no tracking.</p>
      {!hasSupabase && (
        <div className="banner warn">Offline demo mode: rooms only work between tabs in this browser.</div>
      )}

      <div className="card stack">
        <label className="muted small" htmlFor="name">
          Your name
        </label>
        <input
          id="name"
          autoComplete="nickname"
          maxLength={16}
          placeholder="Name"
          value={name}
          onChange={(e) => setNameInput(e.target.value)}
        />
      </div>

      <div className="card stack">
        <h2>Join a game</h2>
        <input
          className="code"
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="off"
          placeholder="CODE"
          maxLength={4}
          value={code}
          onChange={(e) => setCode(normalizeCode(e.target.value))}
          onKeyDown={(e) => e.key === 'Enter' && join()}
        />
        <button className="primary" disabled={busy || !validName || code.length !== 4} onClick={join}>
          Join
        </button>
      </div>

      <div className="card stack">
        <h2>Host a game</h2>
        <p className="muted small">You get a room code to share. You play too.</p>
        <button disabled={busy || !validName} onClick={create}>
          Create game
        </button>
      </div>

      <p className="muted small center">Drink responsibly. Water counts as a sip.</p>
    </main>
  );
}
