import { Card, NaturalCard, Rank, Suit, meldPoints } from './cards';

export type MeldKind = 'set' | 'run';
export interface ResolvedCard { card: Card; rank: Rank; suit: Suit | null }
export interface ValidMeld { valid: true; kind: MeldKind; resolved: ResolvedCard[]; points: number }
export interface InvalidMeld { valid: false; reason: string }
export type MeldResult = ValidMeld | InvalidMeld;

const naturals = (cards: Card[]) => cards.filter((c): c is NaturalCard => c.kind === 'natural');

export function validateSet(cards: Card[]): MeldResult {
  if (cards.length < 3 || cards.length > 4) return { valid: false, reason: 'A set must have 3 or 4 cards.' };
  const nats = naturals(cards);
  if (nats.length === 0) return { valid: false, reason: 'A set needs at least one natural card to define its rank.' };
  const rank = nats[0].rank;
  if (!nats.every((c) => c.rank === rank)) return { valid: false, reason: 'All cards in a set must share one rank.' };
  const suits = nats.map((c) => c.suit);
  if (new Set(suits).size !== suits.length) return { valid: false, reason: 'A set cannot repeat a suit.' };
  const resolved: ResolvedCard[] = cards.map((c) =>
    c.kind === 'natural' ? { card: c, rank: c.rank, suit: c.suit } : { card: c, rank, suit: null },
  );
  const points = resolved.reduce((sum, r) => sum + meldPoints(r.rank), 0);
  return { valid: true, kind: 'set', resolved, points };
}

/**
 * A run in any order: the cards as given if they already read low to high
 * (respecting where a joker was placed), otherwise sorted into sequence. A
 * spare joker goes on whichever end scores more. `resolved` is in run order.
 */
export function validateRun(cards: Card[]): MeldResult {
  const asGiven = validateRunInOrder(cards);
  if (asGiven.valid) return asGiven;
  let best: ValidMeld | null = null;
  for (const end of ['high', 'low'] as const) {
    const ordered = arrangeRun(cards, end);
    const r = ordered && validateRunInOrder(ordered);
    if (r && r.valid && (!best || r.points > best.points)) best = r;
  }
  return best ?? asGiven;
}

/** A run exactly as ordered: consecutive, low to high. */
function validateRunInOrder(cards: Card[]): MeldResult {
  if (cards.length < 3) return { valid: false, reason: 'A run must have at least 3 cards.' };
  const nats = naturals(cards);
  if (nats.length === 0) return { valid: false, reason: 'A run needs at least one natural card.' };
  const suit = nats[0].suit;
  if (!nats.every((c) => c.suit === suit)) return { valid: false, reason: 'All cards in a run must share one suit.' };

  // Anchor slot ranks off the first natural's position.
  const anchorIdx = cards.findIndex((c) => c.kind === 'natural');
  const startRank = (cards[anchorIdx] as NaturalCard).rank - anchorIdx;
  const resolved: ResolvedCard[] = [];
  for (let i = 0; i < cards.length; i++) {
    const slotRank = startRank + i;
    if (slotRank < 2 || slotRank > 14) return { valid: false, reason: 'Run extends outside 2..Ace.' };
    const c = cards[i];
    if (c.kind === 'natural') {
      if (c.rank !== slotRank) return { valid: false, reason: 'Run cards are not consecutive.' };
      resolved.push({ card: c, rank: c.rank, suit: c.suit });
    } else {
      resolved.push({ card: c, rank: slotRank as Rank, suit });
    }
  }
  const points = resolved.reduce((sum, r) => sum + meldPoints(r.rank), 0);
  return { valid: true, kind: 'run', resolved, points };
}

export function validateMeld(cards: Card[], kind: MeldKind): MeldResult {
  return kind === 'set' ? validateSet(cards) : validateRun(cards);
}

export interface RunExtension {
  cards: Card[];
  /** A joker whose exact rank one of the added naturals took — it leaves the run. */
  freedJoker: Card | null;
  /** The natural that took that joker's place. */
  freedBy: Card | null;
}

/**
 * Lay cards off onto a run that's already on the table. Every card in it —
 * jokers included — keeps the rank it stands for: added naturals go at their
 * own rank, added jokers fill gaps then extend the ends (endPref first). A
 * natural landing on a joker's rank frees that joker (one per lay-off); a
 * natural that merely extends the run leaves its joker where it is.
 */
export function extendRun(meld: Card[], adds: Card[], endPref: 'low' | 'high' = 'low'): RunExtension | null {
  const current = validateRunInOrder(meld);
  const v = current.valid ? current : validateRun(meld);
  if (!v.valid) return null;
  const suit = v.resolved.find((r) => r.suit)!.suit;
  const slots = new Map<number, Card>(v.resolved.map((r) => [r.rank, r.card]));
  let freedJoker: Card | null = null;
  let freedBy: Card | null = null;
  for (const c of naturals(adds)) {
    if (c.suit !== suit) return null;
    const there = slots.get(c.rank);
    if (there && !(there.kind === 'joker' && !freedJoker)) return null;
    if (there) { freedJoker = there; freedBy = c; }
    slots.set(c.rank, c);
  }
  const jq = adds.filter((c) => c.kind === 'joker');
  let lo = Math.min(...slots.keys());
  let hi = Math.max(...slots.keys());
  for (let r = lo; r <= hi; r++) {
    if (slots.has(r)) continue;
    if (!jq.length) return null;
    slots.set(r, jq.shift()!);
  }
  const grow = (end: 'low' | 'high') => {
    while (jq.length && (end === 'low' ? lo > 2 : hi < 14)) slots.set(end === 'low' ? --lo : ++hi, jq.shift()!);
  };
  grow(endPref);
  grow(endPref === 'low' ? 'high' : 'low');
  if (jq.length) return null;
  const cards: Card[] = [];
  for (let r = lo; r <= hi; r++) cards.push(slots.get(r)!);
  return { cards, freedJoker, freedBy };
}

/**
 * Order an unordered bag of cards into a valid run (naturals in sequence, jokers
 * filling internal gaps and — if spare — extending the ends within 2..Ace).
 * Returns the ordered cards, or null if they can't form a run. Used when laying
 * off multiple cards or reclaiming a joker, where the caller doesn't know the
 * final order in advance.
 */
export function arrangeRun(cards: Card[], endPref: 'low' | 'high' = 'low'): Card[] | null {
  const nats = naturals(cards);
  const jokerCards = cards.filter((c) => c.kind === 'joker');
  if (nats.length === 0) return null;
  const suit = nats[0].suit;
  if (!nats.every((c) => c.suit === suit)) return null;
  const ranks = nats.map((c) => c.rank);
  if (new Set(ranks).size !== ranks.length) return null;
  const minR = Math.min(...ranks);
  const maxR = Math.max(...ranks);
  const gaps = (maxR - minR + 1) - nats.length;
  if (gaps < 0) return null;
  let extra = jokerCards.length - gaps;
  if (extra < 0) return null; // not enough jokers to bridge the interior gaps
  let start = minR;
  let end = maxR;
  // Spare jokers extend the ends; endPref decides which end fills first.
  if (endPref === 'high') {
    while (extra > 0 && end < 14) { end++; extra--; }
    while (extra > 0 && start > 2) { start--; extra--; }
  } else {
    while (extra > 0 && start > 2) { start--; extra--; }
    while (extra > 0 && end < 14) { end++; extra--; }
  }
  if (extra > 0) return null; // spare jokers can't fit within 2..Ace
  const byRank = new Map(nats.map((c) => [c.rank, c] as const));
  const jq = jokerCards.slice();
  const out: Card[] = [];
  for (let r = start; r <= end; r++) {
    const nat = byRank.get(r as Rank);
    out.push(nat ?? jq.shift()!);
  }
  return jq.length === 0 ? out : null;
}
