// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MatchSummary } from '../table/overlays';

// A finished game of three; you sit at seat 2.
const view: any = {
  seat: 2, seatNames: ['Ines', 'Caroline', 'You'], pot: 12,
  matchFinished: true, matchWinnerSeat: 0, matchAbandoned: false, payout: null,
};
const open = (votes: boolean[]) => ({ votes, closedBy: null, rematchId: null });
const noop = () => {};

describe('MatchSummary: Play again', () => {
  it('offers Play again, with a ✓ or … for each seat, and votes on click', () => {
    const onPlayAgain = vi.fn();
    render(<MatchSummary view={view} rematch={open([true, false, false])} onPlayAgain={onPlayAgain} onLeave={noop} />);
    const line = screen.getByRole('list', { name: 'Play again votes' });
    const items = within(line).getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual(['Ines ✓', 'Caroline …', 'You …']);
    fireEvent.click(screen.getByRole('button', { name: 'Play again' }));
    expect(onPlayAgain).toHaveBeenCalledTimes(1);
  });

  it('once you have said yes, the button gives way to waiting', () => {
    render(<MatchSummary view={view} rematch={open([true, false, true])} onPlayAgain={noop} onLeave={noop} />);
    expect(screen.queryByRole('button', { name: 'Play again' })).toBeNull();
    expect(screen.getByText('Waiting for the others…')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Play again votes' })).toHaveTextContent('You ✓');
  });

  it('when someone has left, the offer is off: just who left and the way out', () => {
    render(<MatchSummary view={view} rematch={{ votes: [true, false, false], closedBy: 'Caroline', rematchId: null }} onPlayAgain={noop} onLeave={noop} />);
    expect(screen.queryByRole('button', { name: 'Play again' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Play again votes' })).toBeNull();
    expect(screen.getByText('Caroline has left')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to the kitchen' })).toBeInTheDocument();
  });

  it('Back to the kitchen calls onLeave', () => {
    const onLeave = vi.fn();
    render(<MatchSummary view={view} rematch={open([false, false, false])} onPlayAgain={noop} onLeave={onLeave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to the kitchen' }));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('an abandoned game offers Play again too', () => {
    const onPlayAgain = vi.fn();
    const onLeave = vi.fn();
    render(<MatchSummary view={{ ...view, matchAbandoned: true, matchWinnerSeat: null }} rematch={open([false, true, false])}
      onPlayAgain={onPlayAgain} onLeave={onLeave} />);
    expect(screen.getByText(/game ended/i)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Play again votes' })).toHaveTextContent('Caroline ✓');
    fireEvent.click(screen.getByRole('button', { name: 'Play again' }));
    expect(onPlayAgain).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Back to the kitchen' }));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});
