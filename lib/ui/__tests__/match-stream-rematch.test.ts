// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useMatchStream, mergeRematch } from '../table/useMatchStream';
import type { RematchView } from '../../server';

/** Just enough EventSource to hand the hook messages. */
class FakeES {
  static instances: FakeES[] = [];
  onmessage: ((e: { data: string }) => void) | null = null;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 1;
  constructor(public url: string) { FakeES.instances.push(this); }
  close() { this.readyState = 2; }
}
const last = () => FakeES.instances[FakeES.instances.length - 1];

beforeEach(() => {
  FakeES.instances = [];
  (globalThis as any).EventSource = FakeES;
});

const initial: any = { seat: 0, you: {}, phase: 'awaitingDraw', matchFinished: true };
const initialRematch = { votes: [false, false], closedBy: null, rematchId: null };

describe('useMatchStream: rematch', () => {
  it('starts from initialRematch and takes rematch messages off the stream', () => {
    const { result } = renderHook(() => useMatchStream('m1', initial, [], { initialRematch }));
    expect(result.current.rematch).toEqual(initialRematch);
    act(() => { last().onmessage?.({ data: JSON.stringify({ type: 'rematch', votes: [true, true], closedBy: null, rematchId: null }) }); });
    expect(result.current.rematch).toEqual({ votes: [true, true], closedBy: null, rematchId: null });
    expect(result.current.view).toBe(initial); // not mistaken for a table update
  });

  it('re-fetches the rematch when the tab comes back', async () => {
    const fresh = { votes: [true, false], closedBy: 'Sol', rematchId: null };
    const fetchRematch = vi.fn(async () => fresh);
    const { result } = renderHook(() => useMatchStream('m1', initial, [], { initialRematch, fetchRematch }));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await Promise.resolve(); });
    expect(fetchRematch).toHaveBeenCalled();
    expect(result.current.rematch).toEqual(fresh);
  });

  it('re-fetches the rematch each time the stream opens, so nothing published in a gap is lost', async () => {
    const fetchRematch = vi.fn(async (): Promise<RematchView> => ({ votes: [true, false], closedBy: null, rematchId: null }));
    const { result } = renderHook(() => useMatchStream('m1', initial, [], { initialRematch, fetchRematch }));
    // First open: covers votes cast between the page load and the subscribe.
    await act(async () => { last().onopen?.(); await Promise.resolve(); });
    expect(fetchRematch).toHaveBeenCalledTimes(1);
    expect(result.current.rematch.votes).toEqual([true, false]);
    // The browser's own reconnect after the server ended the stream: the last vote landed in the gap.
    fetchRematch.mockResolvedValueOnce({ votes: [true, true], closedBy: null, rematchId: 'next' });
    await act(async () => { last().onopen?.(); await Promise.resolve(); });
    expect(fetchRematch).toHaveBeenCalledTimes(2);
    expect(result.current.rematch).toEqual({ votes: [true, true], closedBy: null, rematchId: 'next' });
  });
});

describe('mergeRematch', () => {
  const later: RematchView = { votes: [true, false, true], closedBy: 'Sol', rematchId: 'next' };

  it('an older snapshot can’t take back a vote, a leave or the new game', () => {
    const older: RematchView = { votes: [false, false, false], closedBy: null, rematchId: null };
    expect(mergeRematch(later, older)).toEqual(later);
  });

  it('an older, shorter snapshot keeps the votes it doesn’t cover', () => {
    expect(mergeRematch(later, { votes: [], closedBy: null, rematchId: null }).votes).toEqual([true, false, true]);
  });

  it('a newer snapshot adds votes, the leaver and the new game', () => {
    const before: RematchView = { votes: [true, false, false], closedBy: null, rematchId: null };
    expect(mergeRematch(before, { votes: [true, true, false], closedBy: null, rematchId: null }))
      .toEqual({ votes: [true, true, false], closedBy: null, rematchId: null });
    expect(mergeRematch(before, { votes: [true, false, false], closedBy: 'Sol', rematchId: null }).closedBy).toBe('Sol');
    expect(mergeRematch(before, { votes: [true, true, true], closedBy: null, rematchId: 'next' }))
      .toEqual({ votes: [true, true, true], closedBy: null, rematchId: 'next' });
  });
});
