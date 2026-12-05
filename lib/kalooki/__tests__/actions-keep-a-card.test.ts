import { describe, it, expect } from 'vitest';
import { applyAction } from '../actions';
import type { MatchState } from '../state';
import type { Card } from '../cards';

// You go out by discarding, so no play may leave you without a card you can
// discard: a meld, lay-off or joker swap that would empty the hand (or leave
// only a reclaimed joker you still owe a meld) is refused.

const nat = (rank: number, suit: string, pack = 'A'): Card =>
  ({ id: `${pack}-${suit}-${rank}`, kind: 'natural', rank: rank as any, suit: suit as any, pack: pack as any });
const joker = (pack = 'A'): Card => ({ id: `${pack}-joker`, kind: 'joker', pack: pack as any });

function fixture(hand: Card[], melds: MatchState['round']['melds'] = [], hasOpened = true): MatchState {
  const round = {
    players: [{ seat: 0, hand, hasOpened }, { seat: 1, hand: [nat(4, 'clubs', 'B')], hasOpened: true }],
    melds, stock: [nat(2, 'diamonds', 'B')], discard: [nat(3, 'diamonds', 'B')], turn: 0, dealerSeat: 1,
    phase: 'awaitingDiscard' as const, drawObligation: null, addedToOpponentThisTurn: false,
    finished: false, winnerSeat: null, goOutType: null,
  };
  return { seats: 2, pot: 8, treasureUsed: false, scores: [0, 0], bits: [0, 0], statuses: ['active', 'active'],
    rebought: [false, false], round, roundNumber: 1, finished: false, winnerSeat: null };
}

const NEED_A_CARD = /discard/i;

describe('keep a card to discard', () => {
  it('refuses a meld that uses every card in hand', () => {
    const hand = [nat(13, 'clubs'), nat(13, 'hearts'), nat(13, 'spades'), nat(12, 'clubs'), nat(12, 'hearts'), nat(12, 'spades')];
    const r = applyAction(fixture(hand, [], false), 0, {
      type: 'meld',
      groups: [
        { kind: 'set', cardIds: hand.slice(0, 3).map((c) => c.id) },
        { kind: 'set', cardIds: hand.slice(3).map((c) => c.id) },
      ],
    }, () => 0.5);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(NEED_A_CARD);
  });

  it('allows a meld that leaves one card behind', () => {
    const hand = [nat(13, 'clubs'), nat(13, 'hearts'), nat(13, 'spades'), nat(12, 'clubs'), nat(12, 'hearts'), nat(12, 'spades'), nat(5, 'clubs')];
    const r = applyAction(fixture(hand, [], false), 0, {
      type: 'meld',
      groups: [
        { kind: 'set', cardIds: hand.slice(0, 3).map((c) => c.id) },
        { kind: 'set', cardIds: hand.slice(3, 6).map((c) => c.id) },
      ],
    }, () => 0.5);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.match.round.players[0].hand.map((c) => c.id)).toEqual(['A-clubs-5']);
  });

  it('refuses melding a reclaimed joker with your last two cards (the reported bug)', () => {
    // Run 10d-11d-[joker as Qd]-13d on the table; hand 2c, 2s, Qd.
    const run = [nat(10, 'diamonds', 'B'), nat(11, 'diamonds'), joker('B'), nat(13, 'diamonds')];
    const start = fixture([nat(2, 'clubs', 'B'), nat(2, 'spades', 'B'), nat(12, 'diamonds')],
      [{ id: 'm1-0', kind: 'run', ownerSeat: 0, cards: run }]);
    const laid = applyAction(start, 0, { type: 'layoff', cardIds: ['A-diamonds-12'], meldId: 'm1-0' }, () => 0.5);
    expect(laid.ok).toBe(true);
    if (!laid.ok) return;
    expect(laid.match.round.players[0].hand.map((c) => c.id).sort()).toEqual(['B-clubs-2', 'B-joker', 'B-spades-2']);

    const r = applyAction(laid.match, 0, {
      type: 'meld', groups: [{ kind: 'set', cardIds: ['B-clubs-2', 'B-spades-2', 'B-joker'] }],
    }, () => 0.5);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(NEED_A_CARD);

    // The way out is still open: put the joker back.
    const back = applyAction(laid.match, 0, { type: 'returnJoker' }, () => 0.5);
    expect(back.ok).toBe(true);
  });

  it('refuses laying off your last card', () => {
    const run = [nat(4, 'hearts'), nat(5, 'hearts'), nat(6, 'hearts')];
    const r = applyAction(fixture([nat(7, 'hearts')], [{ id: 'm1-0', kind: 'run', ownerSeat: 0, cards: run }]), 0,
      { type: 'layoff', cardIds: ['A-hearts-7'], meldId: 'm1-0' }, () => 0.5);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(NEED_A_CARD);
  });

  it('refuses a lay-off whose only card left is the joker it reclaims', () => {
    const run = [nat(4, 'hearts', 'B'), joker(), nat(6, 'hearts', 'B')];
    const r = applyAction(fixture([nat(5, 'hearts')], [{ id: 'm1-0', kind: 'run', ownerSeat: 1, cards: run }]), 0,
      { type: 'layoff', cardIds: ['A-hearts-5'], meldId: 'm1-0' }, () => 0.5);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(NEED_A_CARD);
  });

  it('refuses a joker swap that re-melds your last cards', () => {
    const run = [nat(4, 'hearts', 'B'), joker(), nat(6, 'hearts', 'B')];
    const r = applyAction(fixture([nat(5, 'hearts'), nat(9, 'clubs'), nat(9, 'diamonds')],
      [{ id: 'm1-0', kind: 'run', ownerSeat: 1, cards: run }]), 0, {
      type: 'replaceJoker', meldId: 'm1-0', jokerId: 'A-joker', naturalCardId: 'A-hearts-5',
      newMeld: { kind: 'set', cardIds: ['A-joker', 'A-clubs-9', 'A-diamonds-9'] },
    }, () => 0.5);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(NEED_A_CARD);
  });
});
