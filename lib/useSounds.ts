'use client';

import { useEffect, useRef } from 'react';
import type { GameState } from './game';
import { synth, type SoundMode } from './sound';

const totalInterest = (s: GameState) => s.players.reduce((n, p) => n + (p.interest ?? 0), 0);

/** Plays game sounds on this phone, driven by state changes. Does nothing while mode is 'off'. */
export function useSounds(state: GameState | null, mode: SoundMode, hostNow: number, clock: () => number) {
  const prev = useRef<GameState | null>(null);
  const lastSecond = useRef(-1);

  // One-off effects on transitions
  useEffect(() => {
    const p = prev.current;
    prev.current = state;
    if (mode === 'off' || !state || !p || !synth.ready) return;
    const r = state.round;
    const pr = p.round;
    const sameRound = !!r && !!pr && r.n === pr.n;

    const count = (x: typeof r) => Object.keys(x?.answers ?? {}).length + Object.keys(x?.secrets ?? {}).length;
    if (state.phase === 'question' && (p.phase !== 'question' || !sameRound || r!.stage !== pr!.stage)) synth.start();
    else if (state.phase === 'question' && sameRound && count(r) > count(pr)) synth.lock();
    if (state.phase === 'reveal' && p.phase === 'question') {
      synth.reveal();
      if (r?.result && Object.keys(r.result.penalties).length) setTimeout(() => synth.horn(), 450);
    }
    if (sameRound && r!.result?.giver?.to && !pr!.result?.giver?.to) synth.evil();
    if (state.phase === 'event' && p.phase !== 'event') synth.siren();
    if (state.event?.outcome && !p.event?.outcome) {
      if (state.event.outcome === 'paid') synth.paid();
      else synth.horn();
    }
    if (totalInterest(state) > totalInterest(p)) synth.coin();
    if (state.phase === 'ended' && p.phase !== 'ended') synth.fanfare();
  }, [state, mode]);

  // Ticks in the last three seconds of a question
  useEffect(() => {
    const r = state?.round;
    if (mode === 'off' || state?.phase !== 'question' || !r) {
      lastSecond.current = -1;
      return;
    }
    const left = Math.ceil((r.endsAt - hostNow) / 1000);
    if (left !== lastSecond.current && left >= 1 && left <= 3) synth.tick();
    lastSecond.current = left;
  }, [hostNow, state, mode]);

  // The beat runs during questions and speeds up as the time runs out
  const phase = state?.phase;
  const roundN = state?.round?.n;
  const endsAt = state?.round?.endsAt;
  const startedAt = state?.round?.startedAt;
  useEffect(() => {
    if (mode === 'beat' && phase === 'question' && endsAt && startedAt && synth.ready) {
      const total = Math.max(1, endsAt - startedAt);
      synth.startBeat(() => 1 - Math.max(0, endsAt - clock()) / total);
    } else {
      synth.stopBeat();
    }
  }, [mode, phase, roundN, endsAt, startedAt, clock]);

  useEffect(() => () => synth.stopBeat(), []);
}
