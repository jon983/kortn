// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const replace = vi.fn();
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, push }) }));

let streamRematch: any;
const applyRematch = vi.fn();
vi.mock('../table/useMatchStream', () => ({
  useMatchStream: (_id: string, initial: any) => ({ view: initial, chat: [], connected: true, rematch: streamRematch, applyRematch }),
}));
vi.mock('../table/ChatPanel', () => ({ ChatPanel: () => null }));
vi.mock('../../../app/actions/play', () => ({ playAction: vi.fn(), getTableView: vi.fn() }));
const playAgainAction = vi.fn();
const leaveTableAfterGameAction = vi.fn();
vi.mock('../../../app/actions/rematch', () => ({
  playAgainAction: (id: string) => playAgainAction(id),
  leaveTableAfterGameAction: (id: string) => leaveTableAfterGameAction(id),
  getRematchAction: vi.fn(),
}));

import { TableView } from '../table/TableView';

const view: any = {
  seat: 0, currentTurn: 0, phase: 'awaitingDraw', seatNames: ['Ruth', 'Sol'], seatAvatars: [null, null],
  you: { seat: 0, hand: [], handCount: 0, score: 0, bits: 0, status: 'active', hasOpened: false, drawObligationId: null },
  opponents: [{ seat: 1, handCount: 0, score: 0, bits: 0, status: 'active', hasOpened: false, handPacks: [] }],
  stockCount: 40, discard: [], melds: [], pot: 8, roundNumber: 3, roundFinished: true, roundWinnerSeat: 0, goOutType: null,
  matchFinished: true, matchWinnerSeat: 0, matchAbandoned: false, payout: null, readyNext: [false, false], history: [],
};
const rematch = { votes: [false, false], closedBy: null, rematchId: null };
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

beforeEach(() => {
  replace.mockReset(); push.mockReset(); applyRematch.mockReset();
  playAgainAction.mockReset(); leaveTableAfterGameAction.mockReset();
  streamRematch = rematch;
  (globalThis as any).EventSource = class { close() {} };
});

describe('TableView: Play again', () => {
  it('moves to the new game as soon as the rematch is dealt', () => {
    streamRematch = { votes: [true, true], closedBy: null, rematchId: 'next' };
    render(<TableView matchId="m1" initial={view} initialRematch={streamRematch} />);
    expect(replace).toHaveBeenCalledWith('/match/next/table');
  });

  it('Play again applies the server’s answer, never its own guess', async () => {
    const answer = { votes: [true, false], closedBy: null, rematchId: null };
    playAgainAction.mockResolvedValue({ ok: true, rematch: answer });
    render(<TableView matchId="m1" initial={view} initialRematch={rematch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play again' }));
    expect(applyRematch).not.toHaveBeenCalled();
    await flush();
    expect(playAgainAction).toHaveBeenCalledWith('m1');
    expect(applyRematch).toHaveBeenCalledWith(answer);
  });

  it('a refused vote says why and leaves the button to try again', async () => {
    playAgainAction.mockResolvedValue({ ok: false, reason: 'The offer is off: someone has left' });
    render(<TableView matchId="m1" initial={view} initialRematch={rematch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play again' }));
    await flush();
    expect(screen.getByText('The offer is off: someone has left')).toBeInTheDocument();
    expect(applyRematch).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Play again' })).toBeInTheDocument();
  });

  it('Back to the kitchen leaves the offer, then goes home (even if leaving fails)', async () => {
    leaveTableAfterGameAction.mockRejectedValue(new Error('offline'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<TableView matchId="m1" initial={view} initialRematch={rematch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to the kitchen' }));
    await flush();
    expect(leaveTableAfterGameAction).toHaveBeenCalledWith('m1');
    expect(push).toHaveBeenCalledWith('/');
    err.mockRestore();
  });

  it('once the game is over, the header’s Kitchen link leaves the offer too', async () => {
    leaveTableAfterGameAction.mockResolvedValue({ ok: true, rematch: { ...rematch, closedBy: 'Ruth' } });
    render(<TableView matchId="m1" initial={view} initialRematch={rematch} />);
    fireEvent.click(screen.getByRole('link', { name: 'Kitchen' }));
    await flush();
    expect(leaveTableAfterGameAction).toHaveBeenCalledWith('m1');
    expect(push).toHaveBeenCalledWith('/');
  });

  it('during play the Kitchen link is a plain link', () => {
    streamRematch = rematch;
    render(<TableView matchId="m1" initial={{ ...view, matchFinished: false, roundFinished: false }} initialRematch={rematch} />);
    fireEvent.click(screen.getByRole('link', { name: 'Kitchen' }));
    expect(leaveTableAfterGameAction).not.toHaveBeenCalled();
  });
});
