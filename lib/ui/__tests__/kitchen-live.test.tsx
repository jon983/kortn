// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
const playYourTurn = vi.fn();
const loadSavedVolume = vi.fn();
vi.mock('../table/sounds', () => ({ playYourTurn: () => playYourTurn(), unlockAudioOnce: vi.fn(), loadSavedVolume: () => loadSavedVolume() }));
import { KitchenLive } from '../../../app/KitchenLive';

type G = { id: string; status: 'lobby' | 'active'; yourTurn?: boolean };
const lobby: G[] = [{ id: 'l', status: 'lobby' }];
const active: G[] = [{ id: 'g', status: 'active' }];
const turns = (...ids: string[]): G[] => ids.map((id) => ({ id, status: 'active', yourTurn: true }));

let hidden = false;
let serverPulse = 'p0';
const fetchMock = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  serverPulse = 'p0';
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => ({ ok: true, json: async () => ({ pulse: serverPulse }) }));
  vi.stubGlobal('fetch', fetchMock);
  refresh.mockReset(); playYourTurn.mockReset(); loadSavedVolume.mockReset();
  hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('KitchenLive', () => {
  it('checks for changes every 4 s while a table is being set up, and re-renders only when something changed', async () => {
    render(<KitchenLive games={lobby} pulse="p0" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(3999); });
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/kitchen/pulse');
    expect(refresh).not.toHaveBeenCalled(); // same pulse → no page render
    serverPulse = 'p1';
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('otherwise every 15 s', async () => {
    serverPulse = 'p1';
    render(<KitchenLive games={active} pulse="p0" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(11000); });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('does not re-render again for a change it already re-rendered for', async () => {
    serverPulse = 'p1';
    render(<KitchenLive games={lobby} pulse="p0" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('a failed check changes nothing', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    render(<KitchenLive games={lobby} pulse="p0" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('skips checks while the tab is hidden, and checks on coming back', async () => {
    hidden = true;
    serverPulse = 'p1';
    render(<KitchenLive games={lobby} pulse="p0" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(8000); });
    expect(fetchMock).not.toHaveBeenCalled();
    hidden = false;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('never chimes on first load, only when a game newly becomes your move', () => {
    const { rerender } = render(<KitchenLive games={turns('a')} pulse="p0" />);
    expect(playYourTurn).not.toHaveBeenCalled();
    rerender(<KitchenLive games={turns('a', 'b')} pulse="p0" />);
    expect(playYourTurn).toHaveBeenCalledTimes(1);
    rerender(<KitchenLive games={turns('a', 'b')} pulse="p0" />);
    expect(playYourTurn).toHaveBeenCalledTimes(1);
  });

  it('stays quiet with no tables at all (nothing can change without you)', async () => {
    render(<KitchenLive games={[]} pulse="" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('chimes when a table you are waiting at gets dealt, even if it is not your move', () => {
    const { rerender } = render(<KitchenLive games={[{ id: 'x', status: 'lobby' }]} pulse="p0" />);
    rerender(<KitchenLive games={[{ id: 'x', status: 'active' }]} pulse="p0" />);
    expect(playYourTurn).toHaveBeenCalledTimes(1);
  });

  it('applies the volume saved at the table, so mute holds here too', () => {
    render(<KitchenLive games={[]} pulse="p0" />);
    expect(loadSavedVolume).toHaveBeenCalled();
  });
});
