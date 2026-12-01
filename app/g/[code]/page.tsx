'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import Game from '@/components/Game';
import { cleanName, normalizeCode } from '@/lib/game';
import { getName, setName } from '@/lib/identity';

export default function GamePage() {
  const params = useParams<{ code: string }>();
  const code = normalizeCode(params.code ?? '');
  const [mounted, setMounted] = useState(false);
  const [name, setNameState] = useState('');
  const [draft, setDraft] = useState('');

  useEffect(() => {
    setMounted(true);
    setNameState(getName());
  }, []);

  if (!mounted) return null;

  if (code.length !== 4) {
    return (
      <main>
        <h1>Invalid code</h1>
        <Link className="btn" href="/">
          Back
        </Link>
      </main>
    );
  }

  if (!name) {
    const save = () => {
      const n = cleanName(draft);
      if (!n) return;
      setName(n);
      setNameState(n);
    };
    return (
      <main>
        <h1>Join {code}</h1>
        <div className="card stack">
          <label className="muted small" htmlFor="name">
            Your name
          </label>
          <input
            id="name"
            autoFocus
            maxLength={16}
            placeholder="Name"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && save()}
          />
          <button className="primary" disabled={!cleanName(draft)} onClick={save}>
            Join game
          </button>
        </div>
      </main>
    );
  }

  return <Game code={code} />;
}
