// Result lines, one set per spice level. The host picks one at random and broadcasts it,
// so everyone sees the same line. Keep them short: they show on a phone mid-game.

import type { Spice } from './questions.ts';

type Rand = () => number;

export function pick<T>(list: readonly T[], rand: Rand): T {
  return list[Math.floor(rand() * list.length)] ?? list[0];
}

export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} & ${names.at(-1)}`;
}

const byLevel = <T>(spice: Spice, levels: { 1: T[]; 2: T[]; 3: T[] }): T[] => levels[spice] ?? levels[1];

export const L = {
  estimateLoser(spice: Spice, rand: Rand, names: string[], diff: string, sips: number): string {
    const who = joinNames(names);
    const was = names.length > 1 ? 'were' : 'was';
    return pick(
      byLevel(spice, {
        1: [`${who} ${was} furthest off: +${sips}`],
        2: [
          `${who} ${was} off by ${diff}. Embarrassing. +${sips}`,
          `Miles off, ${who}. Drink. +${sips}`,
          `${who} guessed like numbers are a rumour. +${sips}`,
        ],
        3: [
          `${who}, what the fuck was that guess? +${sips}`,
          `${who} ${was} off by ${diff}. Drink and reflect. +${sips}`,
          `Absolute clown guess from ${who}. +${sips}`,
        ],
      }),
      rand,
    );
  },

  estimateGiver(spice: Spice, rand: Rand, name: string, sips: number, exact: boolean): string {
    if (exact) return `${name} nailed it EXACTLY and hands out ${sips} sips`;
    return pick(
      byLevel(spice, {
        1: [`${name} was closest and gives out ${sips} sips`],
        2: [
          `${name} was closest. Pick a victim: ${sips} sips`,
          `${name} nailed it and gets to ruin someone’s night: ${sips} sips`,
        ],
        3: [
          `${name} was closest and gets to fuck someone up: ${sips} sips`,
          `Big brain ${name}. Pick a victim: ${sips} sips`,
        ],
      }),
      rand,
    );
  },

  estimateTie(spice: Spice): string {
    return spice >= 3
      ? 'Everyone was equally wrong. Impressive. Nobody drinks.'
      : 'Everyone was equally close. Nobody drinks!';
  },

  mostLikely(spice: Spice, rand: Rand, names: string[], votes: number): string {
    const who = joinNames(names);
    const v = `${votes} vote${votes > 1 ? 's' : ''}`;
    return pick(
      byLevel(spice, {
        1: [`${who} got ${v}: +${votes}`],
        2: [
          `The people have spoken: ${who}, ${v}. +${votes}`,
          `${who}: ${v}. That’s what your friends think of you. +${votes}`,
        ],
        3: [
          `${who}: ${v}. No further questions. +${votes}`,
          `${who} got ${v}. Your friends have seen enough. +${votes}`,
        ],
      }),
      rand,
    );
  },

  hotTakeMinority(spice: Spice, rand: Rand, names: string[], sips: number): string {
    const who = joinNames(names);
    return pick(
      byLevel(spice, {
        1: [`Minority (${who}): +${sips}`],
        2: [`Minority (${who}): +${sips}. Nobody agrees with you.`, `${who} stood alone. Respect, but drink. +${sips}`],
        3: [
          `${who}, nobody here agrees with your shit take. +${sips}`,
          `Minority (${who}): +${sips}. Get better opinions.`,
        ],
      }),
      rand,
    );
  },

  hotTakeSplit(spice: Spice, sips: number): string {
    return spice >= 2 ? `Perfect split. Everyone drinks ${sips}, cowards.` : `Perfect split. Everyone drinks ${sips}`;
  },

  hotTakeUnanimous(spice: Spice): string {
    return spice >= 2 ? 'Everyone agreed. Boring. Nobody drinks.' : 'Everyone agreed. Nobody drinks!';
  },

  noAnswer(spice: Spice, rand: Rand, names: string[], sips: number): string {
    const who = joinNames(names);
    return pick(
      byLevel(spice, {
        1: [`No answer from ${who}: +${sips}`],
        2: [`Too slow: ${who}. +${sips}`],
        3: [`${who} didn’t even answer. Pathetic. +${sips}`],
      }),
      rand,
    );
  },

  slowpoke(spice: Spice, rand: Rand, name: string, sips: number): string {
    return pick(
      byLevel(spice, {
        1: [`${name} locked in last: +${sips}`],
        2: [`Slowpoke tax: ${name}, +${sips}`],
        3: [`${name} locked in last. Slow as fuck. +${sips}`],
      }),
      rand,
    );
  },

  autoGive(giver: string, target: string, sips: number): string {
    return `${giver} took too long. The game picked ${target}: +${sips}`;
  },

  // ----- Imposter -----

  impostersGotAway(spice: Spice, rand: Rand, names: string[]): string {
    const who = joinNames(names);
    return pick(
      byLevel(spice, {
        1: [`${who} got away. Innocents drink 1`],
        2: [`${who} fooled all of you. Innocents drink 1`, `Nobody suspected ${who}. Innocents drink 1`],
        3: [
          `${who} played you all like fiddles. Innocents drink 1`,
          `${who} lied to your faces and got away with it. Innocents drink 1`,
        ],
      }),
      rand,
    );
  },

  impostersCaught(spice: Spice, rand: Rand, names: string[], sips: number): string {
    const who = joinNames(names);
    return pick(
      byLevel(spice, {
        1: [`Caught: ${who}. +${sips}`],
        2: [`Caught red-handed: ${who}. +${sips}`, `${who}, terrible poker face. +${sips}`],
        3: [`${who}, you lie like shit. +${sips}`, `Busted: ${who}. +${sips}`],
      }),
      rand,
    );
  },

  wrongVoters(spice: Spice, rand: Rand, names: string[], sips: number): string {
    const who = joinNames(names);
    return pick(
      byLevel(spice, {
        1: [`Wrong guess: ${who}. +${sips}`],
        2: [`${who} accused the wrong person. +${sips}`, `Wrong guess, detectives: ${who}. +${sips}`],
        3: [`${who} accused an innocent. Paranoid much? +${sips}`, `Wrong as fuck: ${who}. +${sips}`],
      }),
      rand,
    );
  },

  noImposter(): string {
    return 'There was no imposter. 😈';
  },

  allImposters(sips: number): string {
    return `Everyone was the imposter. 🤡 Everyone drinks ${sips}`;
  },

  // ----- Who said it -----

  whoSaidNobody(spice: Spice, name: string, sips: number): string {
    return spice >= 3
      ? `Nobody guessed it was ${name}. Sneaky bastard: hand out ${sips}`
      : `Nobody guessed it was ${name}. They hand out ${sips}`;
  },

  whoSaidEveryone(spice: Spice, name: string, sips: number): string {
    return spice >= 2 ? `Everyone knew it was ${name}. Predictable. +${sips}` : `Everyone guessed ${name}. +${sips}`;
  },

  whoSaidWrong(spice: Spice, rand: Rand, names: string[], sips: number): string {
    const who = joinNames(names);
    return pick(
      byLevel(spice, {
        1: [`Wrong guess: ${who}. +${sips}`],
        2: [`${who} don’t know their friends at all. +${sips}`, `Wrong guess: ${who}. +${sips}`],
        3: [`${who}, do you even know these people? +${sips}`, `Wrong guess: ${who}. +${sips}`],
      }),
      rand,
    );
  },

  // ----- Room stats -----

  roomStatsTotal(total: number, max: number): string {
    return `Room total: ${total}. Highest single answer: ${max}. 👀`;
  },

  doubledDown(names: string[]): string {
    return `Doubled down: ${joinNames(names)}`;
  },

  notEnough(): string {
    return 'Not enough answers to play this one. Nobody drinks.';
  },

  nobody(): string {
    return 'Nobody drinks this round.';
  },
};
