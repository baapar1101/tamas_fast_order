import assert from 'node:assert/strict';
import test from 'node:test';
import { yaldaTicketRanges } from '@tamas/shared';
import { buildReel, WINNER_INDEX } from '../src/admin/live-draw/reel';

test('the reel stops on the winner and never shows one name twice in a row', () => {
  const entrants = yaldaTicketRanges([
    { name: 'الف', phone: '0911***0001', points: 500 },
    { name: 'ب', phone: '0912***0002', points: 20 },
    { name: 'پ', phone: '0913***0003', points: 0 },
  ]);
  for (const winner of entrants) {
    for (let run = 0; run < 200; run++) {
      const cards = buildReel(entrants, winner);
      assert.equal(cards[WINNER_INDEX]!.phone, winner.phone);
      assert.ok(cards.length > WINNER_INDEX + 4, 'cards follow the winner');
      assert.ok(cards.every((card, index) => index === 0 || card.phone !== cards[index - 1]!.phone));
    }
  }
});

test('a single entrant still gets a full reel', () => {
  const [only] = yaldaTicketRanges([{ name: 'تنها', phone: '0914***0004', points: 0 }]);
  assert.equal(buildReel([only!], only!)[WINNER_INDEX]!.name, 'تنها');
});
