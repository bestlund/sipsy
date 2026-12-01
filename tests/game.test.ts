import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, reduce, tick, scoreRound, takeOver, type GameState, type Round } from '../lib/game.ts';

const seeded = (seed = 1) => () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};

function lobby(): GameState {
  let s = createGame('ABCD', 'h', 'Host', 0);
  s = reduce(s, { t: 'join', name: 'Anna' }, 'a', 1);
  s = reduce(s, { t: 'join', name: 'Bo' }, 'b', 2);
  return s;
}

test('players join, rejoin keeps sips, names are cleaned', () => {
  let s = lobby();
  assert.equal(s.players.length, 3);
  s = reduce(s, { t: 'join', name: '   Anna   ' }, 'a', 3);
  assert.equal(s.players.length, 3);
  s = reduce(s, { t: 'join', name: '' }, 'z', 3);
  assert.equal(s.players.length, 3);
});

test('only host can start', () => {
  const s = lobby();
  assert.equal(reduce(s, { t: 'start' }, 'a', 10), s);
  const started = reduce(s, { t: 'start' }, 'h', 10, [], seeded());
  assert.equal(started.phase, 'question');
  assert.ok(started.round);
  assert.equal(started.round!.endsAt, 10 + 30_000);
});

test('estimate round: furthest drinks, closest gives', () => {
  let s = reduce(lobby(), { t: 'settings', settings: { types: ['estimate'] } }, 'h', 5);
  s = reduce(s, { t: 'start' }, 'h', 10, [], seeded(3));
  const ans = s.round!.answer!;
  const present = ['h', 'a', 'b'];
  s = reduce(s, { t: 'answer', value: ans + 1 }, 'h', 11, present);
  s = reduce(s, { t: 'answer', value: ans + 1000 }, 'a', 12, present);
  assert.equal(s.phase, 'question');
  s = reduce(s, { t: 'answer', value: ans }, 'b', 13, present);
  assert.equal(s.phase, 'reveal', 'closes when everyone present answered');
  const get = (id: string) => s.players.find((p) => p.id === id)!;
  assert.equal(get('a').bank, 3);
  assert.equal(get('h').bank, 0);
  assert.deepEqual(s.round!.result!.giver, { playerId: 'b', sips: 4 });
  // only the giver can give, once, not to themselves
  assert.equal(reduce(s, { t: 'give', to: 'h' }, 'a', 14), s);
  assert.equal(reduce(s, { t: 'give', to: 'b' }, 'b', 14), s);
  s = reduce(s, { t: 'give', to: 'h' }, 'b', 14);
  assert.equal(get('h').bank, 4);
  assert.equal(reduce(s, { t: 'give', to: 'a' }, 'b', 15), s);
});

test('timer closes the round and silent players get a sip', () => {
  let s = reduce(lobby(), { t: 'settings', settings: { types: ['hotTake'] } }, 'h', 5);
  s = reduce(s, { t: 'start' }, 'h', 10, [], seeded());
  const present = ['h', 'a', 'b'];
  s = reduce(s, { t: 'answer', value: 'agree' }, 'h', 11, present);
  s = reduce(s, { t: 'answer', value: 'disagree' }, 'a', 11, present);
  assert.equal(tick(s, 100, present), s);
  s = tick(s, 10 + 30_001, present);
  assert.equal(s.phase, 'reveal');
  // 1 v 1 split -> both drink 1, b silent -> 1
  assert.deepEqual(s.round!.result!.penalties, { h: 1, a: 1, b: 1 });
});

test('players who left are not waited for', () => {
  let s = reduce(lobby(), { t: 'settings', settings: { types: ['hotTake'] } }, 'h', 5);
  s = reduce(s, { t: 'start' }, 'h', 10, [], seeded());
  s = reduce(s, { t: 'answer', value: 'agree' }, 'h', 11, ['h', 'a']);
  s = reduce(s, { t: 'answer', value: 'agree' }, 'a', 11, ['h', 'a']);
  assert.equal(s.phase, 'reveal');
  assert.equal(s.round!.result!.penalties.b, undefined, 'offline player not punished');
});

test('most likely to: top voted drinks number of votes', () => {
  const round: Round = {
    n: 1, type: 'mostLikely', qid: 'm1', prompt: '?', startedAt: 0, endsAt: 1,
    answers: { h: 'a', a: 'b', b: 'a' },
  };
  const r = scoreRound(round, lobby().players, ['h', 'a', 'b']);
  assert.deepEqual(r.penalties, { a: 2 });
});

test('drinking cashes out the sip account', () => {
  let s = lobby();
  s = { ...s, players: s.players.map((p) => (p.id === 'a' ? { ...p, bank: 5 } : p)) };
  s = reduce(s, { t: 'drink', amount: 2 }, 'a', 1);
  let a = s.players.find((p) => p.id === 'a')!;
  assert.deepEqual([a.bank, a.drunk], [3, 2]);
  s = reduce(s, { t: 'drink', amount: 99 }, 'a', 1);
  a = s.players.find((p) => p.id === 'a')!;
  assert.deepEqual([a.bank, a.drunk], [0, 5]);
});

test('pause/resume, kick, restart, takeover', () => {
  let s = reduce(lobby(), { t: 'start' }, 'h', 10, [], seeded());
  s = reduce(s, { t: 'pause' }, 'h', 20);
  assert.equal(s.phase, 'paused');
  s = reduce(s, { t: 'resume' }, 'h', 1000);
  assert.equal(s.phase, 'question');
  assert.equal(s.round!.endsAt, 1000 + 30_000);
  s = reduce(s, { t: 'kick', target: 'b' }, 'h', 1001);
  assert.equal(s.players.length, 2);
  assert.equal(reduce(s, { t: 'join', name: 'Bo' }, 'b', 1002), s, 'kicked players cannot rejoin');
  s = reduce(s, { t: 'end' }, 'h', 1003);
  assert.equal(s.phase, 'ended');
  s = reduce(s, { t: 'restart' }, 'h', 1004);
  assert.equal(s.phase, 'lobby');
  const t = takeOver(s, 'a');
  assert.equal(t.hostId, 'a');
  assert.ok(t.seq > s.seq);
});

test('questions do not repeat until the pool is used up', () => {
  let s = reduce(lobby(), { t: 'settings', settings: { types: ['hotTake'] } }, 'h', 5);
  const seen = new Set<string>();
  const rand = seeded(7);
  for (let i = 0; i < 40; i++) {
    s = reduce(s, i === 0 ? { t: 'start' } : { t: 'next' }, 'h', i * 100, [], rand);
    assert.ok(!seen.has(s.round!.qid), 'no repeats');
    seen.add(s.round!.qid);
    s = reduce(s, { t: 'close' }, 'h', i * 100 + 1, []);
  }
  // pool of 40 exhausted -> recycles
  s = reduce(s, { t: 'next' }, 'h', 99999, [], rand);
  assert.equal(s.phase, 'question');
});
