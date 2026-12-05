import { describe, it, expect } from 'vitest';
import { applyAction } from '../actions';
import type { MatchState } from '../state';
import type { Card } from '../cards';

const nat = (rank: number, suit: string, pack = 'A'): Card =>
  ({ id: `${pack}-${suit}-${rank}`, kind: 'natural', rank: rank as any, suit: suit as any, pack: pack as any });
const joker = (pack = 'A'): Card => ({ id: `${pack}-joker`, kind: 'joker', pack: pack as any });

// Every hand keeps a spare card, so a lay-off never leaves nothing to discard.
const SPARE = nat(13, 'spades', 'B');

function fixture(meld: { kind: 'run' | 'set'; cards: Card[] }, hand: Card[]): MatchState {
  const round = {
    players: [{ seat: 0, hand: [...hand, SPARE], hasOpened: true }, { seat: 1, hand: [], hasOpened: true }],
    melds: [{ id: 'm1-0', ownerSeat: 1, ...meld }],
    stock: [nat(2, 'clubs')], discard: [nat(3, 'clubs')], turn: 0, dealerSeat: 1,
    phase: 'awaitingDiscard' as const, drawObligation: null, addedToOpponentThisTurn: false,
    finished: false, winnerSeat: null, goOutType: null,
  };
  return { seats: 2, pot: 8, treasureUsed: false, scores: [0, 0], bits: [0, 0], statuses: ['active', 'active'],
    rebought: [false, false], round, roundNumber: 1, finished: false, winnerSeat: null };
}

describe('layoff → joker retrieval', () => {
  it('a run: laying off the joker’s exact card reclaims the joker', () => {
    // 4h-[joker as 5h]-6h; laying off 5h reclaims the joker.
    const m = fixture({ kind: 'run', cards: [nat(4, 'hearts', 'B'), joker(), nat(6, 'hearts', 'B')] }, [nat(5, 'hearts'), nat(8, 'spades')]);
    const r = applyAction(m, 0, { type: 'layoff', cardIds: ['A-hearts-5'], meldId: 'm1-0' }, () => 0.5);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const run = r.match.round.melds[0];
    expect(run.cards.some((c) => c.kind === 'joker')).toBe(false);
    expect(run.cards.map((c) => c.id)).toEqual(['B-hearts-4', 'A-hearts-5', 'B-hearts-6']);
    expect(r.match.round.players[0].hand.some((c) => c.kind === 'joker')).toBe(true);
    expect(r.match.round.jokerObligation).toEqual(['A-joker']);
  });

  it('a run: laying off an end card just extends it, joker stays', () => {
    const m = fixture({ kind: 'run', cards: [nat(4, 'hearts', 'B'), joker(), nat(6, 'hearts', 'B')] }, [nat(7, 'hearts')]);
    const r = applyAction(m, 0, { type: 'layoff', cardIds: ['A-hearts-7'], meldId: 'm1-0' }, () => 0.5);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.match.round.melds[0].cards).toHaveLength(4);
    expect(r.match.round.melds[0].cards.some((c) => c.kind === 'joker')).toBe(true);
    expect(r.match.round.jokerObligation ?? []).toEqual([]);
  });

  it('a set: laying off the two missing suits completes four of a kind and reclaims the joker', () => {
    const m = fixture({ kind: 'set', cards: [nat(9, 'clubs', 'B'), nat(9, 'hearts', 'B'), joker()] }, [nat(9, 'diamonds'), nat(9, 'spades')]);
    const r = applyAction(m, 0, { type: 'layoff', cardIds: ['A-diamonds-9', 'A-spades-9'], meldId: 'm1-0' }, () => 0.5);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const set = r.match.round.melds[0];
    expect(set.cards).toHaveLength(4);
    expect(set.cards.some((c) => c.kind === 'joker')).toBe(false);
    expect(r.match.round.players[0].hand.some((c) => c.kind === 'joker')).toBe(true);
  });

  it('a set: laying off a single natural just extends to four cards, joker stays', () => {
    const m = fixture({ kind: 'set', cards: [nat(9, 'clubs', 'B'), nat(9, 'hearts', 'B'), joker()] }, [nat(9, 'diamonds')]);
    const r = applyAction(m, 0, { type: 'layoff', cardIds: ['A-diamonds-9'], meldId: 'm1-0' }, () => 0.5);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.match.round.melds[0].cards).toHaveLength(4);
    expect(r.match.round.melds[0].cards.some((c) => c.kind === 'joker')).toBe(true);
  });

  it('lays a plain joker (dealt / drawn from stock) off onto a run', () => {
    const m = fixture({ kind: 'run', cards: [nat(4, 'hearts', 'B'), nat(5, 'hearts', 'B'), nat(6, 'hearts', 'B')] }, [joker()]);
    const r = applyAction(m, 0, { type: 'layoff', cardIds: ['A-joker'], meldId: 'm1-0' }, () => 0.5);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.match.round.melds[0].cards.some((c) => c.kind === 'joker')).toBe(true);
    expect(r.match.round.players[0].hand.map((c) => c.id)).toEqual([SPARE.id]);
    expect(r.match.round.jokerObligation ?? []).toEqual([]); // a plain lay-off, no obligation
  });

  it('lays a joker onto a run at the chosen end', () => {
    const cards = [nat(4, 'hearts', 'B'), nat(5, 'hearts', 'B'), nat(6, 'hearts', 'B')];
    const low = applyAction(fixture({ kind: 'run', cards }, [joker()]), 0,
      { type: 'layoff', cardIds: ['A-joker'], meldId: 'm1-0', end: 'low' }, () => 0.5);
    const high = applyAction(fixture({ kind: 'run', cards }, [joker()]), 0,
      { type: 'layoff', cardIds: ['A-joker'], meldId: 'm1-0', end: 'high' }, () => 0.5);
    expect(low.ok && high.ok).toBe(true);
    if (!low.ok || !high.ok) return;
    // low end → joker leads (as 3h); high end → joker trails (as 7h)
    expect(low.match.round.melds[0].cards[0].kind).toBe('joker');
    expect(high.match.round.melds[0].cards[3].kind).toBe('joker');
  });

  it('lays a plain joker off onto a three-card set (becomes four)', () => {
    const m = fixture({ kind: 'set', cards: [nat(9, 'clubs', 'B'), nat(9, 'hearts', 'B'), nat(9, 'diamonds', 'B')] }, [joker()]);
    const r = applyAction(m, 0, { type: 'layoff', cardIds: ['A-joker'], meldId: 'm1-0' }, () => 0.5);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.match.round.melds[0].cards).toHaveLength(4);
  });

  it('blocks discarding a reclaimed joker (must go into a new meld)', () => {
    const m = fixture({ kind: 'run', cards: [nat(4, 'hearts', 'B'), joker(), nat(6, 'hearts', 'B')] }, [nat(5, 'hearts'), nat(8, 'spades')]);
    const r1 = applyAction(m, 0, { type: 'layoff', cardIds: ['A-hearts-5'], meldId: 'm1-0' }, () => 0.5);
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    const r2 = applyAction(r1.match, 0, { type: 'discard', cardId: 'A-spades-8' }, () => 0.5);
    expect(r2.ok).toBe(false);
    const r3 = applyAction(r1.match, 0, { type: 'layoff', cardIds: ['A-joker'], meldId: 'm1-0' }, () => 0.5);
    expect(r3.ok).toBe(false);
  });

  it('a run: a natural that extends past the joker leaves the joker where it is', () => {
    // [joker as 3h]-4h-5h; laying off 6h extends the run — the joker still stands for the 3h.
    const m = fixture({ kind: 'run', cards: [joker(), nat(4, 'hearts', 'B'), nat(5, 'hearts', 'B')] }, [nat(6, 'hearts'), nat(2, 'hearts')]);
    const r = applyAction(m, 0, { type: 'layoff', cardIds: ['A-hearts-6'], meldId: 'm1-0', end: 'high' }, () => 0.5);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.match.round.melds[0].cards.map((c) => c.id)).toEqual(['A-joker', 'B-hearts-4', 'B-hearts-5', 'A-hearts-6']);
    expect(r.match.round.players[0].hand.map((c) => c.id)).toEqual(['A-hearts-2', SPARE.id]);
    expect(r.match.round.jokerObligation ?? []).toEqual([]);
    // ...and the 2h still goes on the low end, below the joker.
    const r2 = applyAction(r.match, 0, { type: 'layoff', cardIds: ['A-hearts-2'], meldId: 'm1-0' }, () => 0.5);
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.match.round.melds[0].cards.map((c) => c.id)).toEqual(['A-hearts-2', 'A-joker', 'B-hearts-4', 'B-hearts-5', 'A-hearts-6']);
  });

  it('a run: an end joker comes back only for its own card', () => {
    // 4h-5h-[joker as 6h]: the 3h extends; the 6h reclaims.
    const cards = [nat(4, 'hearts', 'B'), nat(5, 'hearts', 'B'), joker()];
    const low = applyAction(fixture({ kind: 'run', cards }, [nat(3, 'hearts')]), 0, { type: 'layoff', cardIds: ['A-hearts-3'], meldId: 'm1-0' }, () => 0.5);
    expect(low.ok && low.match.round.melds[0].cards.map((c) => c.id)).toEqual(['A-hearts-3', 'B-hearts-4', 'B-hearts-5', 'A-joker']);
    const own = applyAction(fixture({ kind: 'run', cards }, [nat(6, 'hearts')]), 0, { type: 'layoff', cardIds: ['A-hearts-6'], meldId: 'm1-0' }, () => 0.5);
    expect(own.ok && own.match.round.jokerObligation).toEqual(['A-joker']);
  });

  it('a run: laying off the joker’s card plus an extension reclaims the joker, and putting it back restores its slot', () => {
    const m = fixture({ kind: 'run', cards: [joker(), nat(4, 'hearts', 'B'), nat(5, 'hearts', 'B')] }, [nat(3, 'hearts'), nat(6, 'hearts'), nat(9, 'clubs')]);
    const r = applyAction(m, 0, { type: 'layoff', cardIds: ['A-hearts-3', 'A-hearts-6'], meldId: 'm1-0' }, () => 0.5);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.match.round.melds[0].cards.map((c) => c.id)).toEqual(['A-hearts-3', 'B-hearts-4', 'B-hearts-5', 'A-hearts-6']);
    expect(r.match.round.jokerRetrievals?.[0].naturalIds).toEqual(['A-hearts-3']);
    const back = applyAction(r.match, 0, { type: 'returnJoker' }, () => 0.5);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.match.round.melds[0].cards.map((c) => c.id)).toEqual(['A-joker', 'B-hearts-4', 'B-hearts-5', 'A-hearts-6']);
    expect(back.match.round.players[0].hand.map((c) => c.id).sort()).toEqual(['A-clubs-9', 'A-hearts-3', SPARE.id]);
  });
});
