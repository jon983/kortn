// lib/ui/table/__tests__/table-view.test.tsx
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('../useMatchStream', () => ({ useMatchStream: (_id: string, initial: any) => ({ view: initial, chat: [], connected: true }) }));
vi.mock('../ChatPanel', () => ({ ChatPanel: () => null })); // avoids pulling in the server action chain

const playAction = vi.fn(async (_id: string, _action: any) => ({ ok: true as const }));
vi.mock('../../../../app/actions/play', () => ({ playAction: (id: string, action: any) => playAction(id, action) }));

import { TableView } from '../TableView';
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

beforeEach(() => { playAction.mockClear(); (globalThis as any).EventSource = class { close() {} } as any; });

describe('TableView', () => {
  it('renders your hand, stock/discard, and submits a draw', async () => {
    render(<TableView matchId="m1" initial={baseView} />);    fireEvent.click(screen.getByRole('button', { name: /draw from stock/i }));
    expect(playAction).toHaveBeenCalledWith('m1', { type: 'draw', source: 'stock' });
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
  it('the volume control has two settings: video and your-turn chime, each saved', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
    render(<TableView matchId="m1" initial={baseView} />);
    fireEvent.click(screen.getByRole('button', { name: 'Volume' }));
    const video = screen.getByRole('slider', { name: 'Video volume' });
    const turn = screen.getByRole('slider', { name: 'Your turn volume' });
    fireEvent.change(video, { target: { value: '25' } });
    fireEvent.change(turn, { target: { value: '60' } });
    expect(store.get('kortn-video-volume')).toBe('0.25');
    expect(store.get('kortn-volume')).toBe('0.6');
    vi.unstubAllGlobals();
  });
  it('the volume control lets you pick the your-turn sound (knock by default), and saves it', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
    render(<TableView matchId="m1" initial={baseView} />);
    fireEvent.click(screen.getByRole('button', { name: 'Volume' }));
    expect(screen.getByRole('button', { name: 'Knock' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Marimba' }));
    expect(screen.getByRole('button', { name: 'Marimba' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Knock' })).toHaveAttribute('aria-pressed', 'false');
    expect(store.get('kortn-turn-sound')).toBe('marimba');
    vi.unstubAllGlobals();
  });
  it('the settings menu can make the meld cards big, and remembers it', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
    const view = { ...baseView, melds: [{ id: 'm1-0', kind: 'run', ownerSeat: 0, cards: [nat(4, 'hearts'), nat(5, 'hearts'), nat(6, 'hearts')] }] };
    const { container, unmount } = render(<TableView matchId="m1" initial={view} />);
    fireEvent.click(screen.getByRole('button', { name: 'Volume' }));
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
