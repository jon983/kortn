// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useMatchStream } from '../table/useMatchStream';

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
});
