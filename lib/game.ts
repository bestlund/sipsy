// Pure game engine. The host's device runs `reduce` and `tick`; everyone else
// just renders the state the host broadcasts. No React or network code here.

import { QUESTIONS, type Question, type RoundType, type Spice } from './questions.ts';
import { L } from './lines.ts';

export type { RoundType, Spice } from './questions.ts';

export type Phase = 'lobby' | 'question' | 'reveal' | 'event' | 'paused' | 'ended';
export type Pace = 'blitz' | 'fast' | 'chill';

export interface Player {
  id: string;
  name: string;
  /** Sips owed – the "sip account". Grows when you lose, shrinks when you drink. */
  bank: number;
  /** Sips actually drunk (cashed out) this game. */
  drunk: number;
  joinedAt: number;
  /** When the next interest charge hits. Set while bank > 0, reset whenever you drink. */
  dueAt?: number;
  /** Interest charged so far (clients show a toast when it goes up). */
  interest?: number;
  /** Round number of the last Debt Collector visit. */
  collectedRound?: number;
}

export interface RoundResult {
  /** Sips added to each player's account this round. */
  penalties: Record<string, number>;
  /** Short human-readable summary lines. */
  lines: string[];
  /** Player who gets to hand out sips, if any. */
  giver?: { playerId: string; sips: number; to?: string; auto?: boolean };
}

export interface Round {
  n: number;
  type: RoundType;
  qid: string;
  prompt: string;
  answer?: number;
  unit?: string;
  spice?: Spice;
  startedAt: number;
  endsAt: number;
  answers: Record<string, number | string>;
  /** When each player locked in (host clock). The last one pays the slowpoke tax. */
  times: Record<string, number>;
  result?: RoundResult;
  /** When the reveal moves on by itself (auto next). */
  nextAt?: number;
}

/** The Debt Collector: the biggest debtor has to drink half their tab while everyone watches. */
export interface DebtEvent {
  n: number;
  kind: 'debt';
  target: string;
  owed: number;
  amount: number;
  endsAt: number;
  outcome?: 'paid' | 'late';
  nextAt?: number;
}

export interface Settings {
  types: RoundType[];
  pace: Pace;
  spice: Spice;
  /** Start the next round by itself after the reveal. */
  autoNext: boolean;
  /** Unpaid sips collect interest. */
  interest: boolean;
  /** Last to lock in drinks 1. */
  slowpoke: boolean;
}

export interface GameState {
  v: 2;
  code: string;
  hostId: string;
  phase: Phase;
  pausedFrom?: Phase;
  pausedAt?: number;
  players: Player[];
  kicked: string[];
  round: Round | null;
  event: DebtEvent | null;
  roundNo: number;
  used: string[];
  settings: Settings;
  /** Monotonic counter, bumped on every change. Used to resolve host hand-overs. */
  seq: number;
}

export type Action =
  | { t: 'join'; name: string }
  | { t: 'answer'; value: number | string; at?: number }
  | { t: 'drink'; amount: number }
  | { t: 'give'; to: string }
  | { t: 'pay' }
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

/** Seconds to answer: tap rounds vs. rounds where you type a number, and how long the reveal stays up. */
export const PACE: Record<Pace, { tap: number; type: number; reveal: number; label: string }> = {
  blitz: { tap: 5, type: 9, reveal: 6, label: 'Blitz' },
  fast: { tap: 8, type: 12, reveal: 8, label: 'Fast' },
  chill: { tap: 15, type: 19, reveal: 12, label: 'Chill' },
};

export const SPICE_LABEL: Record<Spice, string> = { 1: 'Mild', 2: 'Spicy', 3: 'Unhinged' };

export const SIPS = {
  estimateLoser: 3,
  estimateGive: 2,
  hotTakeMinority: 2,
  hotTakeSplit: 1,
  noAnswer: 1,
  slowpoke: 1,
};

export const INTEREST = { graceMs: 180_000, everyMs: 120_000, cap: 25 };
export const DEBT = { min: 8, ms: 20_000, lateFee: 2, cooldownRounds: 3, showMs: 3000 };
const GIVE_EXTRA_MS = 4000;
const AFTER_GIVE_MS = 2500;

export const DEFAULT_SETTINGS: Settings = {
  types: [...ALL_TYPES],
  pace: 'fast',
  spice: 2,
  autoNext: true,
  interest: true,
  slowpoke: true,
};

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I/O to avoid confusion

export function makeCode(rand: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length)];
  return s;
}

export function normalizeCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 4);
}

export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
}

export function createGame(code: string, hostId: string, hostName: string, now: number): GameState {
  return {
    v: 2,
    code,
    hostId,
    phase: 'lobby',
    players: [{ id: hostId, name: cleanName(hostName) || 'Host', bank: 0, drunk: 0, joinedAt: now }],
    kicked: [],
    round: null,
    event: null,
    roundNo: 0,
    used: [],
    settings: { ...DEFAULT_SETTINGS, types: [...ALL_TYPES] },
    seq: 1,
  };
}

export function getPlayer(s: GameState, id: string): Player | undefined {
  return s.players.find((p) => p.id === id);
}

export function roundSeconds(settings: Settings, type: RoundType): number {
  const p = PACE[settings.pace] ?? PACE.fast;
  return type === 'estimate' ? p.type : p.tap;
}

function bump(s: GameState): GameState {
  return { ...s, seq: s.seq + 1 };
}

function addSips(players: Player[], penalties: Record<string, number>, now: number): Player[] {
  return players.map((p) => {
    const add = penalties[p.id];
    if (!add) return p;
    // The interest clock starts when the tab goes from empty to owing.
    const dueAt = p.bank > 0 && p.dueAt ? p.dueAt : now + INTEREST.graceMs;
    return { ...p, bank: p.bank + add, dueAt };
  });
}

function drinkFrom(players: Player[], id: string, amount: number, now: number): Player[] {
  return players.map((x) => {
    if (x.id !== id) return x;
    const bank = x.bank - amount;
    // Any drink resets the interest clock.
    return { ...x, bank, drunk: x.drunk + amount, dueAt: bank > 0 ? now + INTEREST.graceMs : undefined };
  });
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
  const hi = s.settings.spice;
  const lo = Math.max(1, hi - 1);
  const fits = (q: Question) => usable.includes(q.type) && q.spice >= lo && q.spice <= hi;
  let used = s.used;
  let candidates = pool.filter((q) => fits(q) && !used.includes(q.id));
  if (!candidates.length) {
    // Ran out: recycle the questions that fit the current settings.
    used = used.filter((id) => !pool.some((q) => q.id === id && fits(q)));
    candidates = pool.filter(fits);
  }
  if (!candidates.length) return null;
  // Pick a type first so one big category doesn't dominate, then a question,
  // leaning toward the chosen spice level over the one below it.
  const typesLeft = usable.filter((t) => candidates.some((q) => q.type === t));
  const type = typesLeft[Math.floor(rand() * typesLeft.length)];
  const ofType = candidates.filter((q) => q.type === type);
  const top = ofType.filter((q) => q.spice === hi);
  const lower = ofType.filter((q) => q.spice !== hi);
  const bucket = top.length && (!lower.length || rand() < 0.65) ? top : lower;
  const q = bucket[Math.floor(rand() * bucket.length)];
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
    pausedAt: undefined,
    event: null,
    roundNo: n,
    used,
    round: {
      n,
      type: q.type,
      qid: q.id,
      prompt: q.prompt,
      answer: q.answer,
      unit: q.unit,
      spice: q.spice,
      startedAt: now,
      endsAt: now + roundSeconds(s.settings, q.type) * 1000,
      answers: {},
      times: {},
    },
  });
}

export function formatNumber(n: number): string {
  return Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export interface ScoreOptions {
  spice?: Spice;
  slowpoke?: boolean;
  rand?: () => number;
}

/** Works out who drinks for a finished round. `present` = players who were expected to answer. */
export function scoreRound(round: Round, players: Player[], present: string[], opts: ScoreOptions = {}): RoundResult {
  const spice = opts.spice ?? 1;
  const rand = opts.rand ?? Math.random;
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
        const diff = `${formatNumber(max)}${round.unit ? ` ${round.unit}` : ''}`;
        lines.push(L.estimateLoser(spice, rand, furthest.map(name), diff, SIPS.estimateLoser));
        if (closest.length === 1) {
          giver = { playerId: closest[0], sips: min === 0 ? SIPS.estimateGive * 2 : SIPS.estimateGive };
          lines.push(L.estimateGiver(spice, rand, name(closest[0]), giver.sips, min === 0));
        }
      } else if (answered.length > 1) {
        lines.push(L.estimateTie(spice));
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
      lines.push(L.mostLikely(spice, rand, winners.map(name), top));
    }
  } else if (round.type === 'hotTake') {
    const agree = answered.filter((id) => round.answers[id] === 'agree');
    const disagree = answered.filter((id) => round.answers[id] === 'disagree');
    if (agree.length && disagree.length) {
      if (agree.length === disagree.length) {
        answered.forEach((id) => add(id, SIPS.hotTakeSplit));
        lines.push(L.hotTakeSplit(spice, SIPS.hotTakeSplit));
      } else {
        const minority = agree.length < disagree.length ? agree : disagree;
        minority.forEach((id) => add(id, SIPS.hotTakeMinority));
        lines.push(L.hotTakeMinority(spice, rand, minority.map(name), SIPS.hotTakeMinority));
      }
    } else if (answered.length > 1) {
      lines.push(L.hotTakeUnanimous(spice));
    }
  }

  if (silent.length) {
    silent.forEach((id) => add(id, SIPS.noAnswer));
    lines.push(L.noAnswer(spice, rand, silent.map(name), SIPS.noAnswer));
  } else if (opts.slowpoke && answered.length >= 2) {
    // Everyone answered: the last one to lock in pays the slowpoke tax (no tax on a dead heat).
    const t = (id: string) => round.times?.[id] ?? round.endsAt;
    const last = Math.max(...answered.map(t));
    const slow = answered.filter((id) => t(id) === last);
    if (slow.length === 1) {
      add(slow[0], SIPS.slowpoke);
      lines.push(L.slowpoke(spice, rand, name(slow[0]), SIPS.slowpoke));
    }
  }
  if (!lines.length) lines.push(L.nobody());
  return { penalties, lines, giver };
}

function closeRound(s: GameState, present: string[], now: number, rand: () => number): GameState {
  if (s.phase !== 'question' || !s.round) return s;
  const result = scoreRound(s.round, s.players, present, {
    spice: s.settings.spice,
    slowpoke: s.settings.slowpoke,
    rand,
  });
  const reveal = (PACE[s.settings.pace] ?? PACE.fast).reveal * 1000 + (result.giver ? GIVE_EXTRA_MS : 0);
  return bump({
    ...s,
    phase: 'reveal',
    players: addSips(s.players, result.penalties, now),
    round: { ...s.round, result, nextAt: now + reveal },
  });
}

/** The tab big enough to send the Debt Collector after, if any. */
export function findDebtor(s: GameState, present: string[]): Player | undefined {
  const due = s.players.filter(
    (p) =>
      p.bank >= DEBT.min &&
      present.includes(p.id) &&
      (p.collectedRound === undefined || s.roundNo - p.collectedRound >= DEBT.cooldownRounds),
  );
  return due.sort((a, b) => b.bank - a.bank)[0];
}

function startDebt(s: GameState, debtor: Player, now: number): GameState {
  return bump({
    ...s,
    phase: 'event',
    players: s.players.map((p) => (p.id === debtor.id ? { ...p, collectedRound: s.roundNo } : p)),
    event: {
      n: s.roundNo,
      kind: 'debt',
      target: debtor.id,
      owed: debtor.bank,
      amount: Math.ceil(debtor.bank / 2),
      endsAt: now + DEBT.ms,
    },
  });
}

/** After a reveal: the Debt Collector if someone owes too much, otherwise the next question. */
function advance(s: GameState, now: number, present: string[], rand: () => number): GameState {
  const debtor = findDebtor(s, present);
  return debtor ? startDebt(s, debtor, now) : startRound(s, now, rand);
}

function autoGive(s: GameState, now: number, present: string[], rand: () => number): GameState {
  const round = s.round!;
  const g = round.result!.giver!;
  const pool = s.players.filter((p) => p.id !== g.playerId);
  const online = pool.filter((p) => present.includes(p.id));
  const options = online.length ? online : pool;
  if (!options.length) return { ...s, round: { ...round, nextAt: undefined } };
  const target = options[Math.floor(rand() * options.length)];
  const giverName = getPlayer(s, g.playerId)?.name ?? '?';
  return bump({
    ...s,
    players: addSips(s.players, { [target.id]: g.sips }, now),
    round: {
      ...round,
      nextAt: now + AFTER_GIVE_MS,
      result: {
        ...round.result!,
        lines: [...round.result!.lines, L.autoGive(giverName, target.name, g.sips)],
        giver: { ...g, to: target.id, auto: true },
      },
    },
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
      // Lock-in time as the player's phone saw it (host clock), kept inside the round's window.
      const claimed = Number(a.at);
      const at = Math.min(now, Math.max(s.round.startedAt, Number.isFinite(claimed) ? claimed : now));
      const next = bump({
        ...s,
        round: {
          ...s.round,
          answers: { ...s.round.answers, [from]: value },
          times: { ...(s.round.times ?? {}), [from]: at },
        },
      });
      return everyoneAnswered(next, present) ? closeRound(next, present, now, rand) : next;
    }

    case 'drink': {
      const p = getPlayer(s, from);
      const amount = Math.min(Math.max(0, Math.floor(a.amount)), p?.bank ?? 0);
      if (!p || amount <= 0) return s;
      let next: GameState = { ...s, players: drinkFrom(s.players, from, amount, now) };
      const ev = s.event;
      if (s.phase === 'event' && ev && !ev.outcome && ev.target === from && amount >= ev.amount) {
        next = { ...next, event: { ...ev, outcome: 'paid', nextAt: now + DEBT.showMs } };
      }
      return bump(next);
    }

    case 'pay': {
      const ev = s.event;
      const p = getPlayer(s, from);
      if (s.phase !== 'event' || !ev || ev.outcome || ev.target !== from || !p) return s;
      const amount = Math.min(ev.amount, p.bank);
      return bump({
        ...s,
        players: amount > 0 ? drinkFrom(s.players, from, amount, now) : s.players,
        event: { ...ev, outcome: 'paid', nextAt: now + DEBT.showMs },
      });
    }

    case 'give': {
      const g = s.round?.result?.giver;
      if (s.phase !== 'reveal' || !g || g.playerId !== from || g.to || !getPlayer(s, a.to) || a.to === from) return s;
      const round = s.round!;
      return bump({
        ...s,
        players: addSips(s.players, { [a.to]: g.sips }, now),
        round: {
          ...round,
          nextAt: round.nextAt ? Math.min(round.nextAt, now + AFTER_GIVE_MS) : round.nextAt,
          result: { ...round.result!, giver: { ...g, to: a.to } },
        },
      });
    }

    case 'start':
      if (s.phase !== 'lobby') return s;
      return startRound(s, now, rand);

    case 'next':
      if (s.phase === 'lobby') return startRound(s, now, rand);
      if (s.phase === 'reveal') return advance(s, now, present, rand);
      if (s.phase === 'event') return startRound(s, now, rand);
      return s;

    case 'close':
      return closeRound(s, present, now, rand);

    case 'pause':
      if (s.phase === 'paused' || s.phase === 'ended') return s;
      return bump({ ...s, pausedFrom: s.phase, pausedAt: now, phase: 'paused' });

    case 'resume': {
      if (s.phase !== 'paused') return s;
      const back = s.pausedFrom ?? 'lobby';
      // Time stands still while paused: push every clock forward by the pause.
      const delta = Math.max(0, now - (s.pausedAt ?? now));
      const players = s.players.map((p) => (p.dueAt ? { ...p, dueAt: p.dueAt + delta } : p));
      let round = s.round;
      if (round && back === 'question') round = { ...round, endsAt: Math.max(round.endsAt + delta, now + 3000) };
      if (round && back === 'reveal' && round.nextAt) round = { ...round, nextAt: round.nextAt + delta };
      let event = s.event;
      if (event && back === 'event') {
        event = { ...event, endsAt: event.endsAt + delta, nextAt: event.nextAt ? event.nextAt + delta : undefined };
      }
      return bump({ ...s, phase: back, pausedFrom: undefined, pausedAt: undefined, players, round, event });
    }

    case 'end':
      if (s.phase === 'ended') return s;
      return bump({ ...s, phase: 'ended', pausedFrom: undefined, pausedAt: undefined });

    case 'restart':
      return bump({
        ...s,
        phase: 'lobby',
        pausedFrom: undefined,
        pausedAt: undefined,
        round: null,
        event: null,
        roundNo: 0,
        players: s.players.map((p) => ({ id: p.id, name: p.name, joinedAt: p.joinedAt, bank: 0, drunk: 0 })),
      });

    case 'kick': {
      if (a.target === s.hostId || !getPlayer(s, a.target)) return s;
      const round = s.round ? { ...s.round, answers: { ...s.round.answers } } : null;
      if (round) delete round.answers[a.target];
      const next = bump({
        ...s,
        players: s.players.filter((p) => p.id !== a.target),
        kicked: [...s.kicked, a.target],
        round,
      });
      // Kicking the person the Debt Collector is waiting on moves the game along.
      return s.phase === 'event' && s.event?.target === a.target ? startRound(next, now, rand) : next;
    }

    case 'settings': {
      const x = a.settings ?? {};
      const st: Settings = { ...s.settings };
      if (Array.isArray(x.types)) {
        const types = x.types.filter((t) => ALL_TYPES.includes(t));
        if (!types.length) return s;
        st.types = types;
      }
      if (x.pace && x.pace in PACE) st.pace = x.pace;
      if (x.spice === 1 || x.spice === 2 || x.spice === 3) st.spice = x.spice;
      if (typeof x.autoNext === 'boolean') st.autoNext = x.autoNext;
      if (typeof x.interest === 'boolean') st.interest = x.interest;
      if (typeof x.slowpoke === 'boolean') st.slowpoke = x.slowpoke;
      return bump({ ...s, settings: st });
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

function chargeInterest(s: GameState, now: number, present: string[]): GameState {
  if (!s.settings.interest || !(s.phase === 'question' || s.phase === 'reveal' || s.phase === 'event')) return s;
  let changed = false;
  const players = s.players.map((p) => {
    if (p.bank <= 0) return p;
    if (!p.dueAt) {
      changed = true;
      return { ...p, dueAt: now + INTEREST.graceMs };
    }
    if (now < p.dueAt) return p;
    changed = true;
    // No interest while you're disconnected or already deep in debt.
    if (!present.includes(p.id) || p.bank >= INTEREST.cap) return { ...p, dueAt: now + INTEREST.everyMs };
    return { ...p, bank: p.bank + 1, interest: (p.interest ?? 0) + 1, dueAt: now + INTEREST.everyMs };
  });
  return changed ? bump({ ...s, players }) : s;
}

/** Called on an interval by the host: timers, auto next, interest, the Debt Collector. */
export function tick(s: GameState, now: number, present: string[], rand: () => number = Math.random): GameState {
  const next = chargeInterest(s, now, present);

  if (next.phase === 'question' && next.round) {
    if (now >= next.round.endsAt || everyoneAnswered(next, present)) return closeRound(next, present, now, rand);
    return next;
  }

  if (next.phase === 'reveal' && next.round?.nextAt && next.settings.autoNext && now >= next.round.nextAt) {
    const g = next.round.result?.giver;
    if (g && !g.to) return autoGive(next, now, present, rand);
    return advance(next, now, present, rand);
  }

  if (next.phase === 'event' && next.event) {
    const ev = next.event;
    if (!ev.outcome && now >= ev.endsAt) {
      return bump({
        ...next,
        players: addSips(next.players, { [ev.target]: DEBT.lateFee }, now),
        event: { ...ev, outcome: 'late', nextAt: now + DEBT.showMs },
      });
    }
    if (ev.outcome && ev.nextAt && now >= ev.nextAt && next.settings.autoNext) return startRound(next, now, rand);
  }

  return next;
}

/** A player taking over as host (when the old host is gone for good). */
export function takeOver(s: GameState, newHost: string): GameState {
  if (!getPlayer(s, newHost)) return s;
  return { ...s, hostId: newHost, seq: s.seq + 1 };
}

export function isGameState(x: unknown): x is GameState {
  const s = x as GameState;
  return !!s && s.v === 2 && typeof s.code === 'string' && Array.isArray(s.players) && typeof s.seq === 'number';
}
