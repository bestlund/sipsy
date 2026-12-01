// Pure game engine. The host's device runs `reduce` and `tick`; everyone else
// just renders the state the host broadcasts. No React or network code here.

import { QUESTIONS, type Question, type RoundType } from './questions.ts';

export type { RoundType } from './questions.ts';

export type Phase = 'lobby' | 'question' | 'reveal' | 'paused' | 'ended';

export interface Player {
  id: string;
  name: string;
  /** Sips owed – the "sip account". Grows when you lose, shrinks when you drink. */
  bank: number;
  /** Sips actually drunk (cashed out) this game. */
  drunk: number;
  joinedAt: number;
}

export interface RoundResult {
  /** Sips added to each player's account this round. */
  penalties: Record<string, number>;
  /** Short human-readable summary lines. */
  lines: string[];
  /** Player who gets to hand out sips, if any. */
  giver?: { playerId: string; sips: number; to?: string };
}

export interface Round {
  n: number;
  type: RoundType;
  qid: string;
  prompt: string;
  answer?: number;
  unit?: string;
  startedAt: number;
  endsAt: number;
  answers: Record<string, number | string>;
  result?: RoundResult;
}

export interface Settings {
  types: RoundType[];
  seconds: number;
}

export interface GameState {
  v: 1;
  code: string;
  hostId: string;
  phase: Phase;
  pausedFrom?: Phase;
  players: Player[];
  kicked: string[];
  round: Round | null;
  roundNo: number;
  used: string[];
  settings: Settings;
  /** Monotonic counter, bumped on every change. Used to resolve host hand-overs. */
  seq: number;
}

export type Action =
  | { t: 'join'; name: string }
  | { t: 'answer'; value: number | string }
  | { t: 'drink'; amount: number }
  | { t: 'give'; to: string }
  // host only
  | { t: 'start' }
  | { t: 'next' }
  | { t: 'close' }
  | { t: 'pause' }
  | { t: 'resume' }
  | { t: 'end' }
  | { t: 'restart' }
  | { t: 'kick'; target: string }
  | { t: 'settings'; settings: Partial<Settings> };

const HOST_ONLY = new Set(['start', 'next', 'close', 'pause', 'resume', 'end', 'restart', 'kick', 'settings']);

export const MAX_PLAYERS = 20;
export const MAX_NAME = 16;
export const ALL_TYPES: RoundType[] = ['estimate', 'mostLikely', 'hotTake'];

export const TYPE_LABEL: Record<RoundType, string> = {
  estimate: 'Estimate',
  mostLikely: 'Most likely to',
  hotTake: 'Hot take',
};

export const SIPS = {
  estimateLoser: 3,
  estimateGive: 2,
  hotTakeMinority: 2,
  hotTakeSplit: 1,
  noAnswer: 1,
};

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I/O to avoid confusion

export function makeCode(rand: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length)];
  return s;
}

export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
}

export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
}

export function createGame(code: string, hostId: string, hostName: string, now: number): GameState {
  return {
    v: 1,
    code,
    hostId,
    phase: 'lobby',
    players: [{ id: hostId, name: cleanName(hostName) || 'Host', bank: 0, drunk: 0, joinedAt: now }],
    kicked: [],
    round: null,
    roundNo: 0,
    used: [],
    settings: { types: [...ALL_TYPES], seconds: 30 },
    seq: 1,
  };
}

export function getPlayer(s: GameState, id: string): Player | undefined {
  return s.players.find((p) => p.id === id);
}

function bump(s: GameState): GameState {
  return { ...s, seq: s.seq + 1 };
}

function addSips(players: Player[], penalties: Record<string, number>): Player[] {
  return players.map((p) => (penalties[p.id] ? { ...p, bank: p.bank + penalties[p.id] } : p));
}

export function pickQuestion(
  s: GameState,
  rand: () => number,
  pool: Question[] = QUESTIONS,
): { q: Question; used: string[] } | null {
  const types = s.settings.types.length ? s.settings.types : ALL_TYPES;
  // Most likely to needs at least 2 players to vote between.
  const usable = types.filter((t) => t !== 'mostLikely' || s.players.length >= 2);
  if (!usable.length) return null;
  let used = s.used;
  let candidates = pool.filter((q) => usable.includes(q.type) && !used.includes(q.id));
  if (!candidates.length) {
    // Ran out: recycle the pool for the enabled types.
    used = used.filter((id) => !pool.some((q) => q.id === id && usable.includes(q.type)));
    candidates = pool.filter((q) => usable.includes(q.type));
  }
  if (!candidates.length) return null;
  // Pick a type first so one big category doesn't dominate, then a question.
  const typesLeft = usable.filter((t) => candidates.some((q) => q.type === t));
  const type = typesLeft[Math.floor(rand() * typesLeft.length)];
  const ofType = candidates.filter((q) => q.type === type);
  const q = ofType[Math.floor(rand() * ofType.length)];
  return { q, used: [...used, q.id] };
}

function startRound(s: GameState, now: number, rand: () => number): GameState {
  const picked = pickQuestion(s, rand);
  if (!picked) return s;
  const { q, used } = picked;
  const n = s.roundNo + 1;
  return bump({
    ...s,
    phase: 'question',
    pausedFrom: undefined,
    roundNo: n,
    used,
    round: {
      n,
      type: q.type,
      qid: q.id,
      prompt: q.prompt,
      answer: q.answer,
      unit: q.unit,
      startedAt: now,
      endsAt: now + s.settings.seconds * 1000,
      answers: {},
    },
  });
}

export function formatNumber(n: number): string {
  return Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/** Works out who drinks for a finished round. `present` = players who were expected to answer. */
export function scoreRound(round: Round, players: Player[], present: string[]): RoundResult {
  const name = (id: string) => players.find((p) => p.id === id)?.name ?? '?';
  const penalties: Record<string, number> = {};
  const lines: string[] = [];
  const add = (id: string, n: number) => (penalties[id] = (penalties[id] ?? 0) + n);
  const expected = players.filter((p) => present.includes(p.id) || round.answers[p.id] !== undefined).map((p) => p.id);
  const answered = expected.filter((id) => round.answers[id] !== undefined);
  const silent = expected.filter((id) => round.answers[id] === undefined);
  let giver: RoundResult['giver'];

  if (round.type === 'estimate' && round.answer !== undefined) {
    const target = round.answer;
    const dist = (id: string) => Math.abs(Number(round.answers[id]) - target);
    if (answered.length) {
      const ds = answered.map(dist);
      const max = Math.max(...ds);
      const min = Math.min(...ds);
      const furthest = answered.filter((id) => dist(id) === max);
      const closest = answered.filter((id) => dist(id) === min);
      if (answered.length > 1 && max !== min) {
        furthest.forEach((id) => add(id, SIPS.estimateLoser));
        lines.push(`${furthest.map(name).join(' & ')} ${furthest.length > 1 ? 'were' : 'was'} furthest off: +${SIPS.estimateLoser}`);
      } else if (answered.length > 1) {
        lines.push('Everyone was equally close. Nobody drinks!');
      }
      if (closest.length === 1 && answered.length > 1 && max !== min) {
        giver = { playerId: closest[0], sips: min === 0 ? SIPS.estimateGive * 2 : SIPS.estimateGive };
        lines.push(
          min === 0
            ? `${name(closest[0])} nailed it exactly and gives out ${giver.sips} sips`
            : `${name(closest[0])} was closest and gives out ${giver.sips} sips`,
        );
      }
    }
  } else if (round.type === 'mostLikely') {
    const votes: Record<string, number> = {};
    for (const id of answered) {
      const v = String(round.answers[id]);
      if (players.some((p) => p.id === v)) votes[v] = (votes[v] ?? 0) + 1;
    }
    const top = Math.max(0, ...Object.values(votes));
    if (top > 0) {
      const winners = Object.keys(votes).filter((id) => votes[id] === top);
      winners.forEach((id) => add(id, top));
      lines.push(`${winners.map(name).join(' & ')} got ${top} vote${top > 1 ? 's' : ''}: +${top}`);
    }
  } else if (round.type === 'hotTake') {
    const agree = answered.filter((id) => round.answers[id] === 'agree');
    const disagree = answered.filter((id) => round.answers[id] === 'disagree');
    if (agree.length && disagree.length) {
      if (agree.length === disagree.length) {
        answered.forEach((id) => add(id, SIPS.hotTakeSplit));
        lines.push(`Perfect split. Everyone drinks ${SIPS.hotTakeSplit}`);
      } else {
        const minority = agree.length < disagree.length ? agree : disagree;
        minority.forEach((id) => add(id, SIPS.hotTakeMinority));
        lines.push(`Minority (${minority.map(name).join(', ')}): +${SIPS.hotTakeMinority}`);
      }
    } else if (answered.length > 1) {
      lines.push('Everyone agreed. Nobody drinks!');
    }
  }

  if (silent.length) {
    silent.forEach((id) => add(id, SIPS.noAnswer));
    lines.push(`No answer from ${silent.map(name).join(', ')}: +${SIPS.noAnswer}`);
  }
  if (!lines.length) lines.push('Nobody drinks this round.');
  return { penalties, lines, giver };
}

function closeRound(s: GameState, present: string[]): GameState {
  if (s.phase !== 'question' || !s.round) return s;
  const result = scoreRound(s.round, s.players, present);
  return bump({
    ...s,
    phase: 'reveal',
    players: addSips(s.players, result.penalties),
    round: { ...s.round, result },
  });
}

/**
 * Apply an action sent by player `from`. Returns the same object if nothing changed.
 * `present` is the list of player ids currently connected (from presence).
 */
export function reduce(
  s: GameState,
  a: Action,
  from: string,
  now: number,
  present: string[] = [],
  rand: () => number = Math.random,
): GameState {
  if (HOST_ONLY.has(a.t) && from !== s.hostId) return s;
  if (s.kicked.includes(from)) return s;

  switch (a.t) {
    case 'join': {
      const name = cleanName(a.name);
      if (!name) return s;
      const existing = getPlayer(s, from);
      if (existing) {
        if (existing.name === name) return s;
        return bump({ ...s, players: s.players.map((p) => (p.id === from ? { ...p, name } : p)) });
      }
      if (s.players.length >= MAX_PLAYERS) return s;
      return bump({ ...s, players: [...s.players, { id: from, name, bank: 0, drunk: 0, joinedAt: now }] });
    }

    case 'answer': {
      if (s.phase !== 'question' || !s.round || !getPlayer(s, from)) return s;
      if (s.round.answers[from] !== undefined) return s; // answers are final
      let value: number | string = a.value;
      if (s.round.type === 'estimate') {
        value = Number(a.value);
        if (!Number.isFinite(value)) return s;
      } else if (s.round.type === 'hotTake') {
        if (value !== 'agree' && value !== 'disagree') return s;
      } else if (s.round.type === 'mostLikely') {
        if (!getPlayer(s, String(value))) return s;
      }
      const next = bump({ ...s, round: { ...s.round, answers: { ...s.round.answers, [from]: value } } });
      return everyoneAnswered(next, present) ? closeRound(next, present) : next;
    }

    case 'drink': {
      const p = getPlayer(s, from);
      const amount = Math.min(Math.max(0, Math.floor(a.amount)), p?.bank ?? 0);
      if (!p || amount <= 0) return s;
      return bump({
        ...s,
        players: s.players.map((x) => (x.id === from ? { ...x, bank: x.bank - amount, drunk: x.drunk + amount } : x)),
      });
    }

    case 'give': {
      const g = s.round?.result?.giver;
      if (s.phase !== 'reveal' || !g || g.playerId !== from || g.to || !getPlayer(s, a.to) || a.to === from) return s;
      const round = s.round!;
      return bump({
        ...s,
        players: addSips(s.players, { [a.to]: g.sips }),
        round: { ...round, result: { ...round.result!, giver: { ...g, to: a.to } } },
      });
    }

    case 'start':
    case 'next':
      if (s.phase !== 'lobby' && s.phase !== 'reveal') return s;
      return startRound(s, now, rand);

    case 'close':
      return closeRound(s, present);

    case 'pause':
      if (s.phase === 'paused' || s.phase === 'ended') return s;
      return bump({ ...s, pausedFrom: s.phase, phase: 'paused' });

    case 'resume': {
      if (s.phase !== 'paused') return s;
      const back = s.pausedFrom ?? 'lobby';
      // Give everyone a fresh timer when coming back to a question.
      const round =
        back === 'question' && s.round ? { ...s.round, endsAt: now + s.settings.seconds * 1000 } : s.round;
      return bump({ ...s, phase: back, pausedFrom: undefined, round });
    }

    case 'end':
      if (s.phase === 'ended') return s;
      return bump({ ...s, phase: 'ended', pausedFrom: undefined });

    case 'restart':
      return bump({
        ...s,
        phase: 'lobby',
        pausedFrom: undefined,
        round: null,
        roundNo: 0,
        players: s.players.map((p) => ({ ...p, bank: 0, drunk: 0 })),
      });

    case 'kick': {
      if (a.target === s.hostId || !getPlayer(s, a.target)) return s;
      const round = s.round ? { ...s.round, answers: { ...s.round.answers } } : null;
      if (round) delete round.answers[a.target];
      return bump({
        ...s,
        players: s.players.filter((p) => p.id !== a.target),
        kicked: [...s.kicked, a.target],
        round,
      });
    }

    case 'settings': {
      const types = (a.settings.types ?? s.settings.types).filter((t) => ALL_TYPES.includes(t));
      const seconds = Math.min(120, Math.max(10, Math.round(a.settings.seconds ?? s.settings.seconds)));
      if (!types.length) return s;
      return bump({ ...s, settings: { types, seconds } });
    }
  }
  return s;
}

function everyoneAnswered(s: GameState, present: string[]): boolean {
  if (!s.round) return false;
  const expected = s.players.filter((p) => present.includes(p.id));
  if (!expected.length) return false;
  return expected.every((p) => s.round!.answers[p.id] !== undefined);
}

/** Called on an interval by the host: closes rounds when the timer runs out. */
export function tick(s: GameState, now: number, present: string[]): GameState {
  if (s.phase === 'question' && s.round && now >= s.round.endsAt) return closeRound(s, present);
  if (s.phase === 'question' && everyoneAnswered(s, present)) return closeRound(s, present);
  return s;
}

/** A player taking over as host (when the old host is gone for good). */
export function takeOver(s: GameState, newHost: string): GameState {
  if (!getPlayer(s, newHost)) return s;
  return { ...s, hostId: newHost, seq: s.seq + 1 };
}

export function isGameState(x: unknown): x is GameState {
  const s = x as GameState;
  return !!s && s.v === 1 && typeof s.code === 'string' && Array.isArray(s.players) && typeof s.seq === 'number';
}
