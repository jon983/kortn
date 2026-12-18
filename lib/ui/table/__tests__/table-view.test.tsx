// lib/ui/table/__tests__/table-view.test.tsx
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

vi.mock('../useMatchStream', () => ({
  useMatchStream: (_id: string, initial: any) => ({
    view: initial, chat: [], connected: true, rematch: { votes: [], closedBy: null, rematchId: null }, applyRematch: () => {},
  }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('../ChatPanel', () => ({ ChatPanel: () => null })); // avoids pulling in the server action chain

const sendMove = vi.fn(async (_id: string, _action: any): Promise<{ ok: boolean; reason?: string }> => ({ ok: true }));
vi.mock('../send-move', () => ({ sendMove: (id: string, action: any) => sendMove(id, action) }));

import { TableView, splitMeldsByWidth } from '../TableView';
import type { Card } from '../../../kalooki';
const nat = (r: number, s: string, p = 'A'): Card => ({ id: `${p}-${s}-${r}`, kind: 'natural', rank: r as any, suit: s as any, pack: p as any });

const baseView: any = {
  seat: 0, currentTurn: 0, phase: 'awaitingDraw', seatNames: ['Ruth', 'Sol'],
  you: { seat: 0, hand: [nat(4, 'clubs'), nat(5, 'hearts')], handCount: 2, score: 0, bits: 0, status: 'active', hasOpened: false, drawObligationId: null },
  opponents: [{ seat: 1, handCount: 13, score: 0, bits: 0, status: 'active', hasOpened: false }],
  stockCount: 40, discard: [nat(9, 'diamonds')], melds: [],
  pot: 8, roundNumber: 1, roundFinished: false, roundWinnerSeat: null, goOutType: null,
  matchFinished: false, matchWinnerSeat: null,
};

beforeEach(() => { sendMove.mockClear(); (globalThis as any).EventSource = class { close() {} } as any; });

describe('TableView', () => {
  it('renders your hand, stock/discard, and submits a draw', async () => {
    render(<TableView matchId="m1" initial={baseView} />);    fireEvent.click(screen.getByRole('button', { name: /draw from stock/i }));
    expect(sendMove).toHaveBeenCalledWith('m1', { type: 'draw', source: 'stock' });
  });
  it('a second tap on the stock while the first draw is on its way sends nothing more', async () => {
    let answer!: (r: { ok: boolean }) => void;
    sendMove.mockImplementationOnce(() => new Promise((res) => { answer = res; }));
    render(<TableView matchId="m1" initial={baseView} />);
    const stock = screen.getByRole('button', { name: /draw from stock/i });
    fireEvent.click(stock);
    fireEvent.click(stock);
    fireEvent.click(stock);
    expect(sendMove).toHaveBeenCalledTimes(1);
    await act(async () => answer({ ok: true }));
  });
  it('a discard the server refuses comes back into your hand, with the reason', async () => {
    sendMove.mockResolvedValueOnce({ ok: false, reason: 'Not your turn' });
    const view = { ...baseView, phase: 'awaitingDiscard' };
    const { container } = render(<TableView matchId="m1" initial={view} />);
    const card = container.querySelector('[data-hand] [data-card-id="A-clubs-4"]')!;
    fireEvent.pointerDown(card, { pointerId: 1, clientX: 0, clientY: 0 });
    fireEvent.pointerUp(card, { pointerId: 1, clientX: 0, clientY: 0 });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^discard$/i })); });
    expect(sendMove).toHaveBeenCalledWith('m1', { type: 'discard', cardId: 'A-clubs-4' });
    expect(await screen.findByText('Not your turn')).toBeInTheDocument();
    expect(container.querySelector('[data-hand] [data-card-id="A-clubs-4"]')!.className).not.toContain('opacity-0');
  });
  it('is read-only when not your turn', () => {
    render(<TableView matchId="m1" initial={{ ...baseView, currentTurn: 1 }} />);
    // Whose turn it is shows in the top bar; the draw affordance is not offered.
    expect(screen.getByText("Sol's turn")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /draw stock/i })).toBeNull();
  });
  it('adds a space at the left end of your hand', () => {
    const { container } = render(<TableView matchId="m1" initial={baseView} />);
    const handIds = () => [...container.querySelectorAll('[data-hand] [data-card-id]')].map((el) => el.getAttribute('data-card-id'));
    expect(handIds()[0]).toBe('A-clubs-4');
    fireEvent.click(screen.getByRole('button', { name: /add space/i }));
    const ids = handIds();
    expect(ids).toHaveLength(3);
    expect(ids[0]).not.toMatch(/^A-/); // the new spacer leads
    expect(ids.slice(1)).toEqual(['A-clubs-4', 'A-hearts-5']);
  });
  it('shows the Your turn ribbon on your turn', () => {
    render(<TableView matchId="m1" initial={baseView} />);
    expect(screen.getAllByText(/your turn/i)).toHaveLength(1);
  });
  it('your hand sits in the middle of three columns with equal sides (stays centred)', () => {
    const { container } = render(<TableView matchId="m1" initial={baseView} />);
    const row = container.querySelector('[data-hand-row]')!;
    expect(row.className).toContain('grid-cols-[1fr_minmax(0,auto)_1fr]');
    expect(row.children[1].hasAttribute('data-hand')).toBe(true);
  });
  it('the table photo starts below the header (landscape, or portrait on upright screens)', () => {
    const { container } = render(<TableView matchId="m1" initial={baseView} />);
    const surface = container.querySelector('[data-table-surface]')!;
    const header = container.querySelector('[data-table-header]')!;
    expect(surface).not.toBeNull();
    expect(surface.parentElement!.contains(header)).toBe(false);
    // the photo is drawn as a nine-piece frame that fits the area exactly (see .table-frame)
    expect(surface.querySelector('[data-table-photo]')!.className).toContain('table-frame');
  });
  it('a cream trim line separates the header from the table', () => {
    const { container } = render(<TableView matchId="m1" initial={baseView} />);
    expect(container.querySelector('[data-table-header]')!.className).toContain('var(--color-deli-cream)');
  });
  it('side players keep to the screen edges (plates may sit over the rim)', () => {
    const view = { ...baseView, seatNames: ['Ruth', 'Sol', 'Ines'], opponents: [...baseView.opponents, { ...baseView.opponents[0], seat: 2 }] };
    const { container } = render(<TableView matchId="m1" initial={view} />);
    expect(container.querySelector('[data-seat-column="left"]')!.className).not.toContain('table-seat-inset');
    expect(container.querySelector('[data-seat-column="right"]')!.className).not.toContain('table-seat-inset');
  });
  it('phones: the hand gets the full width, with the four buttons in a row above it', () => {
    const { container } = render(<TableView matchId="m1" initial={baseView} />);
    const row = container.querySelector('[data-hand-row]')!;
    expect(row.className).toContain('grid-cols-2');
    expect(row.className).toContain('sm:grid-cols-[1fr_minmax(0,auto)_1fr]');
    const hand = row.querySelector('[data-hand]')!;
    expect(hand.className).toContain('col-span-2');
    expect(hand.className).toContain('row-start-2');
  });
  it('the piles sit between two equal spaces that the empty one gives up first (no 1fr/auto/1fr grid)', () => {
    const view = { ...baseView, melds: [{ id: 'm1-0', kind: 'run', ownerSeat: 0, cards: [nat(4, 'hearts'), nat(5, 'hearts'), nat(6, 'hearts')] }] };
    const { container } = render(<TableView matchId="m1" initial={view} />);
    const piles = container.querySelector('[data-piles]')!;
    expect(piles.className).toContain('flex-col');
    expect(piles.className).not.toContain('grid-rows');
    const [space, , mine] = Array.from(piles.children);
    expect(space.hasAttribute('data-piles-space')).toBe(true);
    expect(space.className).toContain('min-h-0'); // the empty space can shrink to nothing
    expect(mine.hasAttribute('data-my-melds')).toBe(true);
    expect(mine.className).not.toContain('min-h-0'); // your melds keep their height
    expect(space.className).toContain('flex-[1_1_0%]');
    expect(mine.className).toContain('flex-[1_1_0%]');
  });
  it('when the page would run off the bottom, your melds move up beside the piles (wider screens)', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    // The page is 1000px tall with your melds in their own row, 790px with them beside the piles.
    const tall = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => (document.querySelector('[data-my-melds-beside]') ? 790 : 1000));
    vi.stubGlobal('innerHeight', 800);
    const melds = [1, 2, 3].map((i) => ({ id: `m1-${i}`, kind: 'set', ownerSeat: 0, cards: ['hearts', 'clubs', 'spades'].map((suit) => nat(i + 4, suit)) }));
    const { container, unmount } = render(<TableView matchId="m1" initial={{ ...baseView, melds }} />);
    const left = container.querySelector('[data-my-melds-beside="left"]')!;
    const right = container.querySelector('[data-my-melds-beside="right"]')!;
    expect(left.querySelectorAll('[data-meld]').length + right.querySelectorAll('[data-meld]').length).toBe(3);
    expect(left.querySelectorAll('[data-meld]').length).toBeGreaterThan(0);
    expect(right.querySelectorAll('[data-meld]').length).toBeGreaterThan(0);
    expect(container.querySelector('[data-my-melds]')!.children).toHaveLength(0);
    unmount();
    // Room to spare: they stay in their own row in front of you.
    tall.mockImplementation(() => 700);
    const roomy = render(<TableView matchId="m1" initial={{ ...baseView, melds }} />);
    expect(roomy.container.querySelector('[data-my-melds-beside]')).toBeNull();
    expect(roomy.container.querySelector('[data-my-melds]')!.querySelectorAll('[data-meld]')).toHaveLength(3);
    tall.mockRestore();
    vi.unstubAllGlobals();
  });
  it('...but stay in their own row if beside the piles would be no shorter (a side had to wrap)', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const tall = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => 1000);
    vi.stubGlobal('innerHeight', 800);
    const melds = [1, 2].map((i) => ({ id: `m1-${i}`, kind: 'set', ownerSeat: 0, cards: ['hearts', 'clubs', 'spades'].map((suit) => nat(i + 4, suit)) }));
    const { container } = render(<TableView matchId="m1" initial={{ ...baseView, melds }} />);
    expect(container.querySelector('[data-my-melds-beside]')).toBeNull();
    expect(container.querySelector('[data-my-melds]')!.querySelectorAll('[data-meld]')).toHaveLength(2);
    tall.mockRestore();
    vi.unstubAllGlobals();
  });
  it('if a side would wrap inside the cream line, the sides stop wrapping and overhang the rim', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    // Normal row: 1000px. Beside, wrapping: still 1000. Beside, overhanging: 790.
    const tall = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => {
      const side = document.querySelector('[data-my-melds-beside]');
      return !side ? 1000 : side.className.includes('flex-nowrap') ? 790 : 1000;
    });
    vi.stubGlobal('innerHeight', 800);
    const melds = [1, 2].map((i) => ({ id: `m1-${i}`, kind: 'set', ownerSeat: 0, cards: ['hearts', 'clubs', 'spades'].map((suit) => nat(i + 4, suit)) }));
    const { container } = render(<TableView matchId="m1" initial={{ ...baseView, melds }} />);
    const side = container.querySelector('[data-my-melds-beside]')!;
    expect(side.className).toContain('flex-nowrap');
    expect(side.className).not.toContain('flex-wrap');
    tall.mockRestore();
    vi.unstubAllGlobals();
  });
  it('melds beside the piles are split by width, so a long run sits alone on its side', () => {
    const m = (id: string, kind: string, n: number) => ({ id, kind, ownerSeat: 0, cards: Array.from({ length: n }, (_, i) => nat(i + 2, 'hearts')) }) as any;
    const { left, right } = splitMeldsByWidth([m('a', 'set', 3), m('b', 'run', 4), m('c', 'set', 3)]);
    expect(left.map((x) => x.id)).toEqual(['b']);
    expect(right.map((x) => x.id)).toEqual(['a', 'c']); // table order kept
  });
  it('your plate says "1 card" when you hold one', () => {
    const { container } = render(<TableView matchId="m1" initial={{ ...baseView, you: { ...baseView.you, hand: [nat(4, 'clubs')], handCount: 1, score: 1 } }} />);
    expect(container.querySelector('[data-you-seat]')!.textContent).toContain('1 card · 1 pt');
  });
  it('header shows hand and pot tags', () => {
    render(<TableView matchId="m1" initial={baseView} />);
    expect(screen.getByText('Hand 1')).toBeInTheDocument();
    expect(screen.getByText('Pot 8 bits')).toBeInTheDocument();
  });
  it('your plate has no name, and wears the ribbon on your turn', () => {
    const { container } = render(<TableView matchId="m1" initial={baseView} />);
    const you = container.querySelector('[data-you-seat]')!;
    expect(you.textContent).toContain('2 cards · 0 pts');
    expect(you.textContent).not.toContain('Ruth');
    expect(you.querySelector('[data-turn-ribbon]')).not.toBeNull();
  });
  it('the settings cog has two volumes: video and your-turn chime, each saved', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
    render(<TableView matchId="m1" initial={baseView} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const video = screen.getByRole('slider', { name: 'Video volume' });
    const turn = screen.getByRole('slider', { name: 'Your turn volume' });
    fireEvent.change(video, { target: { value: '25' } });
    fireEvent.change(turn, { target: { value: '60' } });
    expect(store.get('kortn-video-volume')).toBe('0.25');
    expect(store.get('kortn-volume')).toBe('0.6');
    vi.unstubAllGlobals();
  });
  it('the settings cog lets you pick the your-turn sound (knock by default), and saves it', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
    render(<TableView matchId="m1" initial={baseView} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('button', { name: 'Knock' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Marimba' }));
    expect(screen.getByRole('button', { name: 'Marimba' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Knock' })).toHaveAttribute('aria-pressed', 'false');
    expect(store.get('kortn-turn-sound')).toBe('marimba');
    vi.unstubAllGlobals();
  });
  it('the settings cog can make the meld cards big, and remembers it', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
    const view = { ...baseView, melds: [{ id: 'm1-0', kind: 'run', ownerSeat: 0, cards: [nat(4, 'hearts'), nat(5, 'hearts'), nat(6, 'hearts')] }] };
    const { container, unmount } = render(<TableView matchId="m1" initial={view} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'true');
    expect(container.querySelector('[data-meld="m1-0"]')!.hasAttribute('data-big')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Big' }));
    expect(screen.getByRole('button', { name: 'Big' })).toHaveAttribute('aria-pressed', 'true');
    expect(container.querySelector('[data-meld="m1-0"]')!.hasAttribute('data-big')).toBe(true);
    expect(store.get('kortn-big-melds')).toBe('1');
    unmount();
    // next visit: still big
    const again = render(<TableView matchId="m1" initial={view} />);
    expect(again.container.querySelector('[data-meld="m1-0"]')!.hasAttribute('data-big')).toBe(true);
    vi.unstubAllGlobals();
  });
  it('Scores opens the order pad', () => {
    render(<TableView matchId="m1" initial={{ ...baseView, history: [] }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Scores' }));
    expect(screen.getByRole('heading', { name: 'Scores' })).toBeInTheDocument();
    expect(screen.queryByText(/scorecard/i)).toBeNull();
  });
});
