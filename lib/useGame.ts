'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isGameState, reduce, takeOver, tick, type Action, type GameState } from './game';
import { connect, hasSupabase, type EventName, type Transport } from './transport';
import { getPlayerId, getName, loadHostState, saveHostState } from './identity';

export type ConnStatus = 'connecting' | 'connected' | 'disconnected';

const HEARTBEAT_MS = 5000;
const TICK_MS = 400;
const HOST_AWAY_MS = 15000;

interface StateMsg {
  s: GameState;
  sentAt: number;
}
interface ActionMsg {
  from: string;
  a: Action;
}

export function useGame(code: string) {
  const [me] = useState(() => getPlayerId());
  const [state, setState] = useState<GameState | null>(() => loadHostState(code, me));
  const [present, setPresent] = useState<string[]>([]);
  const [status, setStatus] = useState<ConnStatus>('connecting');
  const [hostAwaySince, setHostAwaySince] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const stateRef = useRef(state);
  const presentRef = useRef<string[]>([]);
  const transportRef = useRef<Transport | null>(null);
  const offsetRef = useRef(0); // host clock - my clock

  const isHostNow = () => !!stateRef.current && stateRef.current.hostId === me;

  const broadcast = useCallback(() => {
    const s = stateRef.current;
    if (s && s.hostId === me) transportRef.current?.send('state', { s, sentAt: Date.now() } satisfies StateMsg);
  }, [me]);

  const commit = useCallback(
    (next: GameState) => {
      if (next === stateRef.current) return;
      stateRef.current = next;
      setState(next);
      if (next.hostId === me) {
        saveHostState(next);
        broadcast();
      }
    },
    [me, broadcast],
  );

  const sendJoin = useCallback(() => {
    const t = transportRef.current;
    if (!t) return;
    t.send('hello', { from: me });
    t.send('action', { from: me, a: { t: 'join', name: getName() } } satisfies ActionMsg);
  }, [me]);

  // Connection lifecycle
  useEffect(() => {
    const onEvent = (event: EventName, payload: unknown) => {
      if (event === 'state') {
        const { s, sentAt } = (payload ?? {}) as StateMsg;
        if (!isGameState(s) || s.code !== code) return;
        const cur = stateRef.current;
        if (cur && cur.hostId === me && s.hostId !== me) {
          // Someone else claims host. Higher seq wins (a take-over); otherwise re-assert.
          if (s.seq <= cur.seq) return broadcast();
        } else if (cur && s.seq < cur.seq) {
          return;
        }
        offsetRef.current = typeof sentAt === 'number' ? sentAt - Date.now() : 0;
        stateRef.current = s;
        setState(s);
        if (s.hostId !== me) saveHostState(null, code); // drop stale host snapshot
      } else if (event === 'action') {
        const { from, a } = (payload ?? {}) as ActionMsg;
        const cur = stateRef.current;
        if (!cur || cur.hostId !== me || typeof from !== 'string' || !a || typeof a.t !== 'string') return;
        const next = reduce(cur, a, from, Date.now(), presentRef.current);
        if (next === cur)
          broadcast(); // e.g. a join retry: just resend the state
        else commit(next);
      } else if (event === 'hello') {
        if (isHostNow()) broadcast();
      }
    };

    const t = connect(code, me, {
      onEvent,
      onPresence(ids) {
        const prev = presentRef.current;
        if (ids.length === prev.length && ids.every((id) => prev.includes(id))) return;
        presentRef.current = ids;
        setPresent(ids);
        if (isHostNow()) broadcast();
      },
      onStatus(st) {
        setStatus(st);
        if (st === 'connected') {
          if (isHostNow()) broadcast();
          else sendJoin();
        }
      },
    });
    transportRef.current = t;

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (isHostNow()) broadcast();
      else sendJoin();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
      t.close();
      transportRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, me]);

  // Players: keep asking to join until the host has us in the game.
  const needJoin = !(state?.hostId === me || state?.players.some((p) => p.id === me) || state?.kicked.includes(me));
  useEffect(() => {
    if (!needJoin) return;
    const id = setInterval(sendJoin, 2000);
    return () => clearInterval(id);
  }, [needJoin, sendJoin]);

  // Host: timers + heartbeat. Everyone: local clock for countdowns.
  useEffect(() => {
    const tickId = setInterval(() => {
      setNow(Date.now());
      const cur = stateRef.current;
      if (cur && cur.hostId === me) commit(tick(cur, Date.now(), presentRef.current));
    }, TICK_MS);
    const beatId = setInterval(() => {
      if (isHostNow()) broadcast();
    }, HEARTBEAT_MS);
    return () => {
      clearInterval(tickId);
      clearInterval(beatId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, commit, broadcast]);

  // Detect a missing host so someone can take over.
  const hostPresent = !!state && present.includes(state.hostId);
  useEffect(() => {
    if (!state || state.hostId === me || hostPresent || status !== 'connected') setHostAwaySince(null);
    else setHostAwaySince((t) => t ?? Date.now());
  }, [state, me, hostPresent, status]);

  const dispatch = useCallback(
    (a: Action) => {
      const cur = stateRef.current;
      if (cur && cur.hostId === me) commit(reduce(cur, a, me, Date.now(), presentRef.current));
      else transportRef.current?.send('action', { from: me, a } satisfies ActionMsg);
    },
    [me, commit],
  );

  const clock = useCallback(() => Date.now() + offsetRef.current, []);

  const becomeHost = useCallback(() => {
    const cur = stateRef.current;
    if (cur) commit(takeOver(cur, me));
  }, [me, commit]);

  return {
    me,
    state,
    present,
    status,
    isHost: !!state && state.hostId === me,
    kicked: !!state?.kicked.includes(me),
    hostAway: hostAwaySince !== null && now - hostAwaySince > HOST_AWAY_MS,
    /** Host clock "now" – use for countdowns. */
    hostNow: now + offsetRef.current,
    /** Host clock at this instant (for lock-in times). */
    clock,
    dispatch,
    becomeHost,
    online: hasSupabase,
  };
}
