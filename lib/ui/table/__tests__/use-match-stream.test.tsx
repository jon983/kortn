// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useMatchStream } from '../useMatchStream';

class FakeES {
  onmessage: ((e: { data: string }) => void) | null = null;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 0;
  static last: FakeES | null = null;
  static count = 0;
  constructor(public url: string) { FakeES.last = this; FakeES.count++; }
  close() { this.readyState = 2; }
}
let visibility: 'visible' | 'hidden' = 'visible';
const setVisibility = (v: 'visible' | 'hidden') => {
  visibility = v;
  document.dispatchEvent(new Event('visibilitychange'));
};
beforeEach(() => {
  (globalThis as any).EventSource = FakeES as any;
  FakeES.count = 0;
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});
afterEach(() => { vi.useRealTimers(); });

describe('useMatchStream', () => {
  it('starts with initial and updates view on a state message', () => {
    const initial: any = { seat: 0, you: {}, currentTurn: 0, phase: 'awaitingDraw' };
    const { result } = renderHook(() => useMatchStream('m1', initial));
    expect(result.current.view.phase).toBe('awaitingDraw');
    act(() => { FakeES.last!.onmessage?.({ data: JSON.stringify({ ...initial, phase: 'awaitingDiscard' }) }); });
    expect(result.current.view.phase).toBe('awaitingDiscard');
  });

  it('collects chat messages separately from view', () => {
    const initial: any = { seat: 0, you: {}, currentTurn: 0, phase: 'awaitingDraw' };
    const { result } = renderHook(() => useMatchStream('m1', initial));
    act(() => { FakeES.last!.onmessage?.({ data: JSON.stringify({ type: 'chat', id: 'c1', seat: 1, body: 'hi', at: 't' }) }); });
    expect(result.current.chat).toEqual([{ id: 'c1', seat: 1, body: 'hi', at: 't' }]);
    expect(result.current.view.phase).toBe('awaitingDraw'); // unchanged
    // duplicate id ignored
    act(() => { FakeES.last!.onmessage?.({ data: JSON.stringify({ type: 'chat', id: 'c1', seat: 1, body: 'hi', at: 't' }) }); });
    expect(result.current.chat).toHaveLength(1);
  });

  it('reopens the stream after the browser gives up on it (e.g. a rejected reconnect)', async () => {
    vi.useFakeTimers();
    const initial: any = { seat: 0, you: {}, currentTurn: 0, phase: 'awaitingDraw' };
    const fetchView = vi.fn(async () => null);
    const { result } = renderHook(() => useMatchStream('m1', initial, [], { fetchView }));
    const first = FakeES.last!;
    act(() => { first.readyState = 1; first.onopen?.(); });
    expect(result.current.connected).toBe(true);
    act(() => { first.readyState = 2; first.onerror?.(); });
    expect(result.current.connected).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(FakeES.count).toBe(2);
    expect(FakeES.last).not.toBe(first);
    expect(fetchView).toHaveBeenCalled();
  });

  it('re-syncs the table when the tab becomes visible again', async () => {
    const initial: any = { seat: 0, you: {}, currentTurn: 0, phase: 'awaitingDraw' };
    const fresh: any = { ...initial, phase: 'awaitingDiscard' };
    const fetchView = vi.fn(async () => fresh);
    const { result } = renderHook(() => useMatchStream('m1', initial, [], { fetchView }));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await Promise.resolve(); });
    expect(fetchView).toHaveBeenCalled();
    expect(result.current.view.phase).toBe('awaitingDiscard');
  });

  it('closes the stream once the tab has sat in the background a long while, and reopens it on return', async () => {
    vi.useFakeTimers();
    const initial: any = { seat: 0, you: {}, currentTurn: 0, phase: 'awaitingDraw' };
    const fresh: any = { ...initial, phase: 'awaitingDiscard' };
    const fetchView = vi.fn(async () => fresh);
    const { result } = renderHook(() => useMatchStream('m1', initial, [], { fetchView }));
    const first = FakeES.last!;
    act(() => { first.readyState = 1; first.onopen?.(); });

    act(() => { setVisibility('hidden'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(15 * 60_000); });
    expect(first.readyState).toBe(2); // closed: no server held open for a forgotten tab
    await act(async () => { await vi.advanceTimersByTimeAsync(60 * 60_000); });
    expect(FakeES.count).toBe(1); // and nothing reopens it while it stays hidden

    await act(async () => { setVisibility('visible'); await vi.advanceTimersByTimeAsync(0); });
    expect(FakeES.count).toBe(2);
    expect(fetchView).toHaveBeenCalled();
    expect(result.current.view.phase).toBe('awaitingDiscard');
  });

  it('keeps the stream open for a short trip to another tab (the your-turn chime still sounds)', async () => {
    vi.useFakeTimers();
    const initial: any = { seat: 0, you: {}, currentTurn: 0, phase: 'awaitingDraw' };
    renderHook(() => useMatchStream('m1', initial, [], { fetchView: async () => null }));
    const first = FakeES.last!;
    act(() => { first.readyState = 1; first.onopen?.(); });

    act(() => { setVisibility('hidden'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(14 * 60_000); });
    act(() => { setVisibility('visible'); });
    act(() => { setVisibility('hidden'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(14 * 60_000); });
    expect(first.readyState).toBe(1); // the clock restarts on each trip away
    expect(FakeES.count).toBe(1);
  });

  it('also closes a table opened straight into a background tab', async () => {
    vi.useFakeTimers();
    visibility = 'hidden';
    const initial: any = { seat: 0, you: {}, currentTurn: 0, phase: 'awaitingDraw' };
    renderHook(() => useMatchStream('m1', initial, [], { fetchView: async () => null }));
    const first = FakeES.last!;
    act(() => { first.readyState = 1; first.onopen?.(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(15 * 60_000); });
    expect(first.readyState).toBe(2);
  });
});
