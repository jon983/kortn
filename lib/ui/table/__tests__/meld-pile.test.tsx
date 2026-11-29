// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { MeldPile } from '../MeldPile';
import { BigMeldsContext } from '../meldSize';

const nat = (rank: number) => ({ id: `A-hearts-${rank}`, kind: 'natural', rank, suit: 'hearts', pack: 'A' }) as any;

describe('MeldPile', () => {
  it('big melds use hand-size cards, still fanned so each index shows', () => {
    const meld = { id: 'm1', kind: 'run', ownerSeat: 0, cards: [nat(4), nat(5), nat(6)] } as any;
    const small = render(<MeldPile meld={meld} />);
    expect(small.container.querySelector('.w-16.h-24')).not.toBeNull();
    small.unmount();
    const { container } = render(<BigMeldsContext.Provider value><MeldPile meld={meld} /></BigMeldsContext.Provider>);
    expect(container.querySelector('.w-16.h-24')).toBeNull();
    expect(container.querySelectorAll('.w-24.h-32')).toHaveLength(3);
    expect(container.querySelector('[data-meld]')!.children[1].className).toContain('-ml-12');
  });
  it('a big set of four keeps its pile of backs at the bigger size', () => {
    const set = { id: 's1', kind: 'set', ownerSeat: 0, cards: ['hearts', 'clubs', 'spades', 'diamonds'].map((suit) => ({ id: `A-${suit}-9`, kind: 'natural', rank: 9, suit, pack: 'A' })) } as any;
    const { container } = render(<BigMeldsContext.Provider value><MeldPile meld={set} /></BigMeldsContext.Provider>);
    expect(container.querySelectorAll('span.h-32.w-24')).toHaveLength(3);
  });
  it('a meld settles in when it lands', () => {
    const { container } = render(<MeldPile meld={{ id: 'm1', kind: 'run', ownerSeat: 0, cards: [nat(4), nat(5), nat(6)] } as any} />);
    expect(container.querySelector('[data-meld]')!.className).toContain('meld-land');
  });
  it('after landing, a lay-off flash still pulses (the settle no longer overrides it)', () => {
    vi.useFakeTimers();
    const meld = { id: 'm1', kind: 'run', ownerSeat: 0, cards: [nat(4), nat(5), nat(6)] } as any;
    const { container, rerender } = render(<MeldPile meld={meld} />);
    act(() => { vi.advanceTimersByTime(400); });
    rerender(<MeldPile meld={{ ...meld, cards: [...meld.cards, nat(7)] }} flash />);
    const el = container.querySelector('[data-meld]')!;
    expect(el.className).toContain('animate-pulse');
    expect(el.className).not.toContain('meld-land');
  });
});
afterEach(() => { vi.useRealTimers(); });
