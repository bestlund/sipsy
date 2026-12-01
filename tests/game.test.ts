import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame,
  reduce,
  tick,
  scoreRound,
  takeOver,
  pickQuestion,
  imposterCount,
  isEarlyStage,
  DEBT,
  INTEREST,
  PACE,
  type GameState,
  type Round,
} from '../lib/game.ts';
import { QUESTIONS } from '../lib/questions.ts';

const seeded =
  (seed = 1) =>
  () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

const ALL = ['h', 'a', 'b'];

function lobby(): GameState {
  let s = createGame('ABCD', 'h', 'Host', 0);
  s = reduce(s, { t: 'join', name: 'Anna' }, 'a', 1);
  s = reduce(s, { t: 'join', name: 'Bo' }, 'b', 2);
  return s;
}

const get = (s: GameState, id: string) => s.players.find((p) => p.id === id)!;
const withTypes = (s: GameState, types: GameState['settings']['types'], extra: Partial<GameState['settings']> = {}) =>
  reduce(s, { t: 'settings', settings: { types, ...extra } }, 'h', 5);

test('players join, rejoin keeps sips, names are cleaned', () => {
  let s = lobby();
  assert.equal(s.players.length, 3);
  s = reduce(s, { t: 'join', name: '   Anna   ' }, 'a', 3);
  assert.equal(s.players.length, 3);
  s = reduce(s, { t: 'join', name: '' }, 'z', 3);
  assert.equal(s.players.length, 3);
});

test('only host can start; pace sets the timer per round type', () => {
  const s = lobby();
  assert.equal(reduce(s, { t: 'start' }, 'a', 10), s);
  const est = reduce(withTypes(s, ['estimate'], { pace: 'blitz' }), { t: 'start' }, 'h', 10, [], seeded());
  assert.equal(est.phase, 'question');
  assert.equal(est.round!.endsAt, 10 + PACE.blitz.type * 1000, 'typing rounds get extra time');
  const tap = reduce(withTypes(s, ['hotTake'], { pace: 'blitz' }), { t: 'start' }, 'h', 10, [], seeded());
  assert.equal(tap.round!.endsAt, 10 + PACE.blitz.tap * 1000);
  assert.equal(PACE.blitz.tap, 5);
});

test('estimate round: furthest drinks, closest gives, slowpoke pays', () => {
  let s = reduce(withTypes(lobby(), ['estimate']), { t: 'start' }, 'h', 10, [], seeded(3));
  const ans = s.round!.answer!;
  s = reduce(s, { t: 'answer', value: ans + 1, at: 11 }, 'h', 11, ALL);
  s = reduce(s, { t: 'answer', value: ans + 1000, at: 12 }, 'a', 12, ALL);
  assert.equal(s.phase, 'question');
  s = reduce(s, { t: 'answer', value: ans, at: 13 }, 'b', 13, ALL);
  assert.equal(s.phase, 'reveal', 'closes when everyone present answered');
  assert.equal(get(s, 'a').bank, 3);
  assert.equal(get(s, 'b').bank, 1, 'b was exact but locked in last: slowpoke +1');
  assert.deepEqual(s.round!.result!.giver, { playerId: 'b', sips: 4 });
  // only the giver can give, once, not to themselves
  assert.equal(reduce(s, { t: 'give', to: 'h' }, 'a', 14), s);
  assert.equal(reduce(s, { t: 'give', to: 'b' }, 'b', 14), s);
  s = reduce(s, { t: 'give', to: 'h' }, 'b', 14);
  assert.equal(get(s, 'h').bank, 4);
  assert.equal(reduce(s, { t: 'give', to: 'a' }, 'b', 15), s);
});

test('slowpoke uses the lock-in time the phone reports, clamped to the round', () => {
  let s = reduce(withTypes(lobby(), ['hotTake']), { t: 'start' }, 'h', 1000, [], seeded());
  s = reduce(s, { t: 'answer', value: 'agree', at: 1500 }, 'a', 1900, ALL);
  s = reduce(s, { t: 'answer', value: 'agree', at: 1200 }, 'b', 2000, ALL);
  s = reduce(s, { t: 'answer', value: 'agree', at: 999999 }, 'h', 2100, ALL);
  assert.equal(s.round!.times.h, 2100, 'a claimed time in the future is clamped to now');
  assert.deepEqual(s.round!.result!.penalties, { h: 1 });
  const off = reduce(withTypes(lobby(), ['hotTake'], { slowpoke: false }), { t: 'start' }, 'h', 0, [], seeded());
  let o = reduce(off, { t: 'answer', value: 'agree' }, 'a', 1, ALL);
  o = reduce(o, { t: 'answer', value: 'agree' }, 'b', 2, ALL);
  o = reduce(o, { t: 'answer', value: 'agree' }, 'h', 3, ALL);
  assert.deepEqual(o.round!.result!.penalties, {});
});

test('timer closes the round and silent players get a sip (no slowpoke then)', () => {
  let s = reduce(withTypes(lobby(), ['hotTake']), { t: 'start' }, 'h', 10, [], seeded());
  s = reduce(s, { t: 'answer', value: 'agree' }, 'h', 11, ALL);
  s = reduce(s, { t: 'answer', value: 'disagree' }, 'a', 11, ALL);
  assert.equal(tick(s, 100, ALL), s);
  s = tick(s, s.round!.endsAt + 1, ALL);
  assert.equal(s.phase, 'reveal');
  assert.deepEqual(s.round!.result!.penalties, { h: 1, a: 1, b: 1 });
});

test('players who left are not waited for', () => {
  let s = reduce(withTypes(lobby(), ['hotTake']), { t: 'start' }, 'h', 10, [], seeded());
  s = reduce(s, { t: 'answer', value: 'agree' }, 'h', 11, ['h', 'a']);
  s = reduce(s, { t: 'answer', value: 'agree' }, 'a', 11, ['h', 'a']);
  assert.equal(s.phase, 'reveal');
  assert.equal(s.round!.result!.penalties.b, undefined, 'offline player not punished');
});

test('most likely to: top voted drinks number of votes', () => {
  const round: Round = {
    n: 1,
    type: 'mostLikely',
    qid: 'm1',
    prompt: '?',
    startedAt: 0,
    endsAt: 1,
    answers: { h: 'a', a: 'b', b: 'a' },
    times: {},
  };
  const r = scoreRound(round, lobby().players, ALL);
  assert.deepEqual(r.penalties, { a: 2 });
});

test('auto next: reveal moves on by itself, a slow giver gets picked for', () => {
  let s = reduce(withTypes(lobby(), ['estimate'], { slowpoke: false }), { t: 'start' }, 'h', 0, [], seeded(3));
  const ans = s.round!.answer!;
  s = reduce(s, { t: 'answer', value: ans }, 'h', 1, ALL);
  s = reduce(s, { t: 'answer', value: ans + 5 }, 'a', 1, ALL);
  s = reduce(s, { t: 'answer', value: ans + 500 }, 'b', 1, ALL);
  assert.equal(s.phase, 'reveal');
  const nextAt = s.round!.nextAt!;
  assert.equal(nextAt, 1 + (PACE.fast.reveal + 4) * 1000, 'giver gets extra time');
  assert.equal(tick(s, nextAt - 1, ALL), s);
  const given = tick(s, nextAt, ALL, seeded(9));
  assert.ok(given.round!.result!.giver!.to, 'the game picked a victim');
  assert.equal(given.round!.result!.giver!.auto, true);
  const victim = given.round!.result!.giver!.to!;
  assert.equal(get(given, victim).bank - get(s, victim).bank, 4);
  const moved = tick(given, given.round!.nextAt!, ALL, seeded(2));
  assert.equal(moved.phase, 'question');
  assert.equal(moved.round!.n, 2);
  // auto next off: the reveal waits for the host
  const manual = reduce(s, { t: 'settings', settings: { autoNext: false } }, 'h', 2);
  assert.equal(tick(manual, nextAt + 60_000, ALL).phase, 'reveal');
});

test('interest: sitting on sips costs sips, drinking resets the clock, pausing stops it', () => {
  let s = reduce(withTypes(lobby(), ['hotTake'], { autoNext: false }), { t: 'start' }, 'h', 0, [], seeded());
  s = reduce(s, { t: 'close' }, 'h', 1, ALL); // sit in the reveal, which waits for the host
  s = {
    ...s,
    players: s.players.map((p) =>
      p.id === 'a' ? { ...p, bank: 2, dueAt: INTEREST.graceMs } : { ...p, bank: 0, dueAt: undefined },
    ),
  };
  let t = tick(s, INTEREST.graceMs - 1, ALL);
  assert.equal(get(t, 'a').bank, 2);
  t = tick(s, INTEREST.graceMs, ALL);
  assert.equal(get(t, 'a').bank, 3);
  assert.equal(get(t, 'a').interest, 1);
  assert.equal(get(t, 'a').dueAt, INTEREST.graceMs + INTEREST.everyMs);
  // not charged while disconnected
  assert.equal(get(tick(s, INTEREST.graceMs, ['h', 'b']), 'a').bank, 2);
  // drinking one resets the clock
  const d = reduce(s, { t: 'drink', amount: 1 }, 'a', 100_000);
  assert.equal(get(d, 'a').dueAt, 100_000 + INTEREST.graceMs);
  // drinking everything clears it
  assert.equal(get(reduce(s, { t: 'drink', amount: 2 }, 'a', 5), 'a').dueAt, undefined);
  // a 10 minute pause pushes the clock out by 10 minutes
  const p = reduce(s, { t: 'pause' }, 'h', 1000);
  const r = reduce(p, { t: 'resume' }, 'h', 601_000);
  assert.equal(get(r, 'a').dueAt, INTEREST.graceMs + 600_000);
  // turned off: no interest
  const off = reduce(s, { t: 'settings', settings: { interest: false } }, 'h', 2);
  assert.equal(get(tick(off, INTEREST.graceMs * 5, ALL), 'a').bank, 2);
});

test('debt collector: big debtor is called out, pays half or gets a late fee', () => {
  let s = reduce(withTypes(lobby(), ['hotTake'], { slowpoke: false }), { t: 'start' }, 'h', 0, [], seeded());
  s = reduce(s, { t: 'close' }, 'h', 1, ALL);
  s = { ...s, players: s.players.map((p) => (p.id === 'b' ? { ...p, bank: 9, dueAt: 10_000_000 } : p)) };
  const ev = reduce(s, { t: 'next' }, 'h', 10, ALL, seeded());
  assert.equal(ev.phase, 'event');
  assert.equal(ev.event!.target, 'b');
  assert.equal(ev.event!.amount, 5, 'half, rounded up');
  // only the target can pay
  assert.equal(reduce(ev, { t: 'pay' }, 'a', 11), ev);
  const paid = reduce(ev, { t: 'pay' }, 'b', 12);
  assert.equal(paid.event!.outcome, 'paid');
  assert.deepEqual([get(paid, 'b').bank, get(paid, 'b').drunk], [4, 5]);
  const after = tick(paid, paid.event!.nextAt!, ALL, seeded());
  assert.equal(after.phase, 'question');
  assert.equal(after.event, null);
  // not paying in time: late fee
  const late = tick(ev, ev.event!.endsAt, ALL);
  assert.equal(late.event!.outcome, 'late');
  assert.equal(get(late, 'b').bank, 9 + DEBT.lateFee);
  // drinking enough through the normal Drink button also counts
  const viaDrink = reduce(ev, { t: 'drink', amount: 5 }, 'b', 13);
  assert.equal(viaDrink.event!.outcome, 'paid');
  // cooldown: not collected again right away
  const again = { ...after, phase: 'reveal' as const };
  assert.equal(reduce(again, { t: 'next' }, 'h', 20, ALL, seeded()).phase, 'question');
});

test('spice level picks from that level and the one below, leaning to the chosen one', () => {
  const count = (spice: 1 | 2 | 3) => {
    let s = reduce(lobby(), { t: 'settings', settings: { spice } }, 'h', 5);
    const seen = { 1: 0, 2: 0, 3: 0 } as Record<number, number>;
    const rand = seeded(11);
    for (let i = 0; i < 60; i++) {
      // about one evening of rounds
      const p = pickQuestion(s, rand)!;
      seen[p.q.spice]++;
      s = { ...s, used: p.used };
    }
    return seen;
  };
  const mild = count(1);
  assert.equal(mild[2] + mild[3], 0);
  const spicy = count(2);
  assert.equal(spicy[3], 0);
  assert.ok(spicy[2] > spicy[1], `spicy leans spicy: ${JSON.stringify(spicy)}`);
  const unhinged = count(3);
  assert.equal(unhinged[1], 0);
  assert.ok(unhinged[3] > unhinged[2], `unhinged leans unhinged: ${JSON.stringify(unhinged)}`);
});

test('question pack: unique ids, sane estimates', () => {
  const ids = new Set(QUESTIONS.map((q) => q.id));
  assert.equal(ids.size, QUESTIONS.length);
  for (const q of QUESTIONS) {
    if (q.type === 'estimate') assert.ok(Number.isFinite(q.answer), q.id);
    if (q.type === 'imposter') assert.ok(q.word && q.prompt.length >= 3, q.id);
    else assert.ok(q.prompt.length > 8 && q.prompt.length < 120, q.id);
  }
});

test('drinking cashes out the sip account', () => {
  let s = lobby();
  s = { ...s, players: s.players.map((p) => (p.id === 'a' ? { ...p, bank: 5 } : p)) };
  s = reduce(s, { t: 'drink', amount: 2 }, 'a', 1);
  assert.deepEqual([get(s, 'a').bank, get(s, 'a').drunk], [3, 2]);
  s = reduce(s, { t: 'drink', amount: 99 }, 'a', 1);
  assert.deepEqual([get(s, 'a').bank, get(s, 'a').drunk], [0, 5]);
});

test('pause/resume keeps the remaining time, kick, restart, takeover', () => {
  let s = reduce(withTypes(lobby(), ['hotTake']), { t: 'start' }, 'h', 10, [], seeded());
  const endsAt = s.round!.endsAt;
  s = reduce(s, { t: 'pause' }, 'h', 20);
  assert.equal(s.phase, 'paused');
  s = reduce(s, { t: 'resume' }, 'h', 1020);
  assert.equal(s.phase, 'question');
  assert.equal(s.round!.endsAt, endsAt + 1000);
  s = reduce(s, { t: 'kick', target: 'b' }, 'h', 1001);
  assert.equal(s.players.length, 2);
  assert.equal(reduce(s, { t: 'join', name: 'Bo' }, 'b', 1002), s, 'kicked players cannot rejoin');
  s = reduce(s, { t: 'end' }, 'h', 1003);
  assert.equal(s.phase, 'ended');
  s = reduce(s, { t: 'restart' }, 'h', 1004);
  assert.equal(s.phase, 'lobby');
  assert.equal(s.event, null);
  const t = takeOver(s, 'a');
  assert.equal(t.hostId, 'a');
  assert.ok(t.seq > s.seq);
});

test('questions do not repeat until the pool is used up', () => {
  let s = withTypes(lobby(), ['hotTake'], { spice: 1, autoNext: false });
  const seen = new Set<string>();
  const rand = seeded(7);
  for (let i = 0; i < 40; i++) {
    s = reduce(s, i === 0 ? { t: 'start' } : { t: 'next' }, 'h', i * 100, [], rand);
    assert.equal(s.phase, 'question', `round ${i}`);
    assert.ok(!seen.has(s.round!.qid), 'no repeats');
    seen.add(s.round!.qid);
    s = reduce(s, { t: 'close' }, 'h', i * 100 + 1, []);
  }
  // pool of 40 mild hot takes exhausted -> recycles
  s = reduce(s, { t: 'next' }, 'h', 99999, [], rand);
  assert.equal(s.phase, 'question');
});

// ---------- Phase 2: multi-step rounds ----------

function four(): GameState {
  let s = lobby();
  s = reduce(s, { t: 'join', name: 'Cleo' }, 'c', 3);
  return s;
}
const ALL4 = ['h', 'a', 'b', 'c'];

test('group rounds need 3+ players; imposter is off by default', () => {
  const s = lobby();
  assert.ok(!s.settings.types.includes('imposter'));
  const two = reduce(createGame('ABCD', 'h', 'Host', 0), { t: 'join', name: 'Anna' }, 'a', 1);
  const only = withTypes(two, ['whoSaid', 'roomStats', 'imposter']);
  assert.equal(pickQuestion(only, seeded()), null);
  assert.ok(pickQuestion(withTypes(lobby(), ['whoSaid']), seeded()));
});

test('imposter count: mostly 1, sometimes 2, now and then none or everyone', () => {
  const rand = seeded(5);
  const counts: Record<string, number> = {};
  for (let i = 0; i < 2000; i++) {
    const n = imposterCount(5, rand);
    counts[n] = (counts[n] ?? 0) + 1;
  }
  assert.deepEqual(Object.keys(counts).sort(), ['0', '1', '2', '5']);
  assert.ok(counts[1] > counts[2] && counts[2] > counts[0], JSON.stringify(counts));
  assert.notEqual(
    imposterCount(3, () => 0.3),
    2,
    'no 2 imposters with 3 players',
  );
});

function imposterRound(imposters: string[]): GameState {
  let s = reduce(withTypes(four(), ['imposter'], { slowpoke: false }), { t: 'start' }, 'h', 0, ALL4, seeded());
  return { ...s, round: { ...s.round!, imposters } };
}

function toVote(s: GameState): GameState {
  for (const id of ALL4) s = reduce(s, { t: 'answer', value: 'ready' }, id, 10, ALL4);
  assert.equal(s.round!.stage, 'talk', 'everyone tapped got it');
  assert.equal(reduce(s, { t: 'answer', value: 'x' }, 'a', 11, ALL4), s, 'nothing to submit while talking');
  s = reduce(s, { t: 'close' }, 'h', 12, ALL4); // host starts the vote
  assert.equal(s.round!.stage, 'vote');
  return s;
}

test('imposter: roles -> talk -> vote; wrong voters and caught imposters drink', () => {
  let s = imposterRound(['b']);
  assert.equal(s.round!.stage, 'roles');
  assert.ok(s.round!.word);
  assert.ok(isEarlyStage(s.round));
  s = toVote(s);
  assert.equal(reduce(s, { t: 'answer', value: 'h' }, 'h', 13, ALL4), s, 'no voting for yourself');
  s = reduce(s, { t: 'answer', value: 'b' }, 'h', 13, ALL4);
  s = reduce(s, { t: 'answer', value: 'c' }, 'a', 13, ALL4);
  s = reduce(s, { t: 'answer', value: 'a' }, 'b', 13, ALL4); // imposter deflecting: not judged
  s = reduce(s, { t: 'answer', value: 'b' }, 'c', 13, ALL4);
  assert.equal(s.phase, 'reveal');
  assert.deepEqual(s.round!.result!.penalties, { a: 2, b: 2 });
});

test('imposter: an uncaught imposter makes every innocent drink; "nobody" is right when there is none', () => {
  let s = toVote(imposterRound(['c']));
  for (const [id, v] of [
    ['h', 'a'],
    ['a', 'h'],
    ['b', 'a'],
    ['c', 'a'],
  ])
    s = reduce(s, { t: 'answer', value: v }, id, 20, ALL4);
  assert.deepEqual(s.round!.result!.penalties, { h: 3, a: 3, b: 3 }, 'wrong vote 2 + escaped 1');
  let z = toVote(imposterRound([]));
  for (const [id, v] of [
    ['h', 'nobody'],
    ['a', 'nobody'],
    ['b', 'c'],
    ['c', 'nobody'],
  ])
    z = reduce(z, { t: 'answer', value: v }, id, 20, ALL4);
  assert.deepEqual(z.round!.result!.penalties, { b: 2 });
  let all = toVote(imposterRound([...ALL4]));
  for (const [id, v] of [
    ['h', 'a'],
    ['a', 'h'],
    ['b', 'nobody'],
    ['c', 'a'],
  ])
    all = reduce(all, { t: 'answer', value: v }, id, 20, ALL4);
  assert.deepEqual(all.round!.result!.penalties, { h: 2, a: 2, b: 2, c: 2 });
});

test('imposter stages also move on when the timer runs out', () => {
  let s = imposterRound(['a']);
  s = tick(s, s.round!.endsAt, ALL4);
  assert.equal(s.round!.stage, 'talk');
  s = tick(s, s.round!.endsAt, ALL4);
  assert.equal(s.round!.stage, 'vote');
  s = tick(s, s.round!.endsAt, ALL4);
  assert.equal(s.phase, 'reveal');
});

test('room stats: secret numbers -> guess the total -> estimate scoring with double down', () => {
  let s = reduce(withTypes(four(), ['roomStats'], { slowpoke: false }), { t: 'start' }, 'h', 0, ALL4, seeded());
  assert.equal(s.round!.stage, 'secret');
  for (const [id, v] of [
    ['h', 3],
    ['a', 0],
    ['b', 9],
    ['c', 2],
  ] as const)
    s = reduce(s, { t: 'answer', value: v }, id, 5, ALL4);
  assert.equal(s.round!.stage, 'guess');
  assert.equal(s.round!.answer, 14);
  s = reduce(s, { t: 'answer', value: 14, bet: true }, 'h', 6, ALL4);
  s = reduce(s, { t: 'answer', value: 13 }, 'a', 6, ALL4);
  s = reduce(s, { t: 'answer', value: 100, bet: true }, 'b', 6, ALL4);
  s = reduce(s, { t: 'answer', value: 20 }, 'c', 6, ALL4);
  assert.equal(s.phase, 'reveal');
  assert.equal(s.round!.result!.penalties.b, 6, 'doubled down and furthest: 3 x 2');
  assert.deepEqual(s.round!.result!.giver, { playerId: 'h', sips: 8 }, 'exact 4 x 2');
  assert.ok(s.round!.result!.lines.some((l) => l.includes('Room total: 14')));
});

test('room stats: too few secrets skips the round', () => {
  let s = reduce(withTypes(four(), ['roomStats']), { t: 'start' }, 'h', 0, ALL4, seeded());
  s = reduce(s, { t: 'answer', value: 4 }, 'h', 1, ALL4);
  s = tick(s, s.round!.endsAt, ALL4);
  assert.equal(s.phase, 'reveal');
  assert.deepEqual(s.round!.result!.penalties, {});
});

test('who said it: anonymous texts -> guess the author', () => {
  let s = reduce(withTypes(four(), ['whoSaid'], { slowpoke: false }), { t: 'start' }, 'h', 0, ALL4, seeded(3));
  assert.equal(s.round!.stage, 'write');
  assert.equal(reduce(s, { t: 'answer', value: '   ' }, 'h', 1, ALL4), s, 'empty text rejected');
  const long = 'x'.repeat(200);
  for (const id of ALL4) s = reduce(s, { t: 'answer', value: id === 'a' ? long : `answer from ${id}` }, id, 2, ALL4);
  assert.equal(String(s.round!.secrets!.a).length, 80);
  assert.equal(s.round!.stage, 'guess');
  const author = s.round!.author!;
  assert.ok(ALL4.includes(author));
  assert.equal(reduce(s, { t: 'answer', value: 'h' }, author, 3, ALL4), s, 'the author cannot guess');
  const others = ALL4.filter((id) => id !== author);
  // two right, one wrong
  s = reduce(s, { t: 'answer', value: author }, others[0], 3, ALL4);
  s = reduce(s, { t: 'answer', value: author }, others[1], 3, ALL4);
  s = reduce(s, { t: 'answer', value: others[0] }, others[2], 3, ALL4);
  assert.equal(s.phase, 'reveal', 'closes without waiting for the author');
  assert.deepEqual(s.round!.result!.penalties, { [others[2]]: 1 });
});

test('who said it: nobody guesses -> author hands out; everyone guesses -> author drinks', () => {
  const play = (right: boolean) => {
    let s = reduce(withTypes(four(), ['whoSaid'], { slowpoke: false }), { t: 'start' }, 'h', 0, ALL4, seeded(8));
    for (const id of ALL4) s = reduce(s, { t: 'answer', value: `hi ${id}` }, id, 2, ALL4);
    const author = s.round!.author!;
    const others = ALL4.filter((id) => id !== author);
    others.forEach((id, i) => {
      s = reduce(s, { t: 'answer', value: right ? author : others[(i + 1) % others.length] }, id, 3, ALL4);
    });
    return { s, author };
  };
  const nobody = play(false);
  assert.deepEqual(nobody.s.round!.result!.giver, { playerId: nobody.author, sips: 3 });
  const all = play(true);
  assert.deepEqual(all.s.round!.result!.penalties, { [all.author]: 2 });
});
