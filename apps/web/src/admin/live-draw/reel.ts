import type { LiveDrawEntrant } from '@tamas/shared';

/** Where the reel stops, and how many cards follow it so its edge never shows. */
export const WINNER_INDEX = 58;
const TAIL = 8;

/**
 * The cards that pass by. Names appear about as often as their chances, but
 * never twice in a row, and at least a quarter are picked evenly so people with
 * a single chance are seen too. This is only the show: the winner is already known.
 */
export function buildReel(
  entrants: readonly LiveDrawEntrant[],
  winner: Pick<LiveDrawEntrant, 'name' | 'phone' | 'points'>,
  random: () => number = Math.random,
): LiveDrawEntrant[] {
  const winnerCard: LiveDrawEntrant = { name: winner.name, phone: winner.phone, points: winner.points, from: 0, to: 0 };
  const same = (a: LiveDrawEntrant | undefined, b: LiveDrawEntrant) => a !== undefined && a.name === b.name && a.phone === b.phone;
  const pick = (avoid: Array<LiveDrawEntrant | undefined>): LiveDrawEntrant => {
    const free = entrants.filter((row) => !avoid.some((card) => same(card, row)));
    const pool = free.length ? free : entrants;
    if (!pool.length) return winnerCard;
    if (random() < 0.25) return pool[Math.floor(random() * pool.length)]!;
    const chances = (row: LiveDrawEntrant) => row.to - row.from + 1;
    let ticket = random() * pool.reduce((sum, row) => sum + chances(row), 0);
    return pool.find((row) => (ticket -= chances(row)) < 0) ?? pool.at(-1)!;
  };
  const cards: LiveDrawEntrant[] = [];
  for (let index = 0; index < WINNER_INDEX + TAIL; index++) {
    cards.push(index === WINNER_INDEX ? winnerCard : pick([cards[index - 1], index === WINNER_INDEX - 1 ? winnerCard : undefined]));
  }
  return cards;
}
