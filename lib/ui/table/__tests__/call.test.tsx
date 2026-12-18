// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

// Fake Daily: participants keyed by session id, each with user_id + track states.
const fake = {
  participants: {} as Record<string, { user_id: string; video: boolean; audio: boolean }>,
  localId: '',
  speaker: null as string | null,
  daily: { setLocalAudio: vi.fn(), setLocalVideo: vi.fn() },
};
vi.mock('@daily-co/daily-react', () => ({
  DailyProvider: ({ children }: any) => <>{children}</>,
  DailyAudio: () => <><audio data-testid="call-audio" /><audio data-testid="call-audio" /></>,
  DailyVideo: ({ sessionId }: any) => <video data-testid={`video-${sessionId}`} />,
  useDaily: () => fake.daily,
  useLocalSessionId: () => fake.localId,
  useParticipantIds: ({ filter }: any) =>
    Object.entries(fake.participants).filter(([, p]) => filter(p)).map(([id]) => id),
  useVideoTrack: (id: string) => ({ isOff: !fake.participants[id]?.video, state: fake.participants[id]?.video ? 'playable' : 'off' }),
  useAudioTrack: (id: string) => ({ isOff: !fake.participants[id]?.audio }),
  useActiveSpeakerId: () => fake.speaker,
}));
const join = vi.fn(async (_opts?: unknown) => {});
// Like Daily, one call object per page: getCallInstance returns it until it is destroyed.
// Set destroyGate to hold destroy() open (a slow teardown).
const dailyJs = { instance: undefined as any, destroyGate: null as Promise<void> | null };
const createCallObject = vi.fn(() => {
  const co: any = {
    destroyed: false,
    on: vi.fn(),
    join: vi.fn(async (opts: unknown) => join(opts)),
    leave: vi.fn(async () => {}),
    destroy: vi.fn(async () => {
      if (dailyJs.destroyGate) await dailyJs.destroyGate;
      co.destroyed = true;
      if (dailyJs.instance === co) dailyJs.instance = undefined;
    }),
    isDestroyed: () => co.destroyed,
  };
  dailyJs.instance = co;
  return co;
});
vi.mock('@daily-co/daily-js', () => ({ default: { createCallObject, getCallInstance: () => dailyJs.instance } }));

import { CallProvider, CallControls, SeatVideo } from '../call';

// Node 25's own (flag-gated) localStorage shadows jsdom's; use a simple in-memory one.
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; }, clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); },
  };
}

beforeEach(() => {
  fake.participants = {};
  fake.localId = '';
  fake.speaker = null;
  dailyJs.instance = undefined;
  dailyJs.destroyGate = null;
  vi.clearAllMocks();
  vi.stubGlobal('localStorage', memoryStorage());
});

describe('SeatVideo', () => {
  it('renders nothing when that seat is not in the call (avatar shows instead)', () => {
    const { container } = render(<SeatVideo seat={1} />);
    expect(container).toBeEmptyDOMElement();
  });
  it('renders the seat’s video when their camera is on', () => {
    fake.participants = { s1: { user_id: 'seat-1', video: true, audio: true }, s2: { user_id: 'seat-2', video: true, audio: true } };
    render(<SeatVideo seat={1} />);
    expect(screen.getByTestId('video-s1')).toBeInTheDocument();
    expect(screen.queryByTestId('video-s2')).toBeNull();
  });
  it('falls back (renders nothing) when their camera is off, and shows a muted badge when mic is off', () => {
    fake.participants = { s1: { user_id: 'seat-1', video: false, audio: true } };
    const { container, rerender } = render(<SeatVideo seat={1} />);
    expect(container).toBeEmptyDOMElement();
    fake.participants = { s1: { user_id: 'seat-1', video: true, audio: false } };
    rerender(<SeatVideo seat={1} />);
    expect(screen.getByLabelText('Muted')).toBeInTheDocument();
  });
});

describe('CallControls', () => {
  it('joins with server-issued credentials, then offers mute / camera / leave', async () => {
    const creds = vi.fn(async () => ({ ok: true as const, url: 'https://x.daily.co/r', token: 'T' }));
    fake.localId = 'me';
    fake.participants = { me: { user_id: 'seat-0', video: true, audio: true } };
    render(<CallProvider fetchCredentials={creds}><CallControls /></CallProvider>);
    fireEvent.click(screen.getByRole('button', { name: /join video call/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: /leave video call/i })).toBeInTheDocument());
    expect(join).toHaveBeenCalledWith({ url: 'https://x.daily.co/r', token: 'T' });
    expect(localStorage.getItem('kortn:call:auto')).toBe('1');

    fireEvent.click(screen.getByRole('button', { name: /^mute$/i }));
    expect(fake.daily.setLocalAudio).toHaveBeenCalledWith(false);
  });

  it('shows the reason and lets you retry when joining is refused', async () => {
    const creds = vi.fn(async () => ({ ok: false as const, reason: 'Not a player in this game' }));
    render(<CallProvider fetchCredentials={creds}><CallControls /></CallProvider>);
    fireEvent.click(screen.getByRole('button', { name: /join video call/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: /join video call/i }).getAttribute('title')).toMatch(/Not a player/));
    expect(createCallObject).not.toHaveBeenCalled();
  });

  it('rejoins automatically if you were in the call last time on this device', async () => {
    localStorage.setItem('kortn:call:auto', '1');
    const creds = vi.fn(async () => ({ ok: true as const, url: 'u', token: 't' }));
    render(<CallProvider fetchCredentials={creds}><CallControls /></CallProvider>);
    await waitFor(() => expect(creds).toHaveBeenCalled());
  });
});

describe('moving to another table (Play again)', () => {
  const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

  it('the new table waits for the old call to be destroyed, then makes its own', async () => {
    localStorage.setItem('kortn:call:auto', '1');
    const creds = async () => ({ ok: true as const, url: 'u', token: 't' });
    const old = render(<CallProvider fetchCredentials={creds}><CallControls /></CallProvider>);
    await waitFor(() => expect(screen.getByRole('button', { name: /leave video call/i })).toBeInTheDocument());
    const first = createCallObject.mock.results[0].value;

    let finishDestroy!: () => void;
    dailyJs.destroyGate = new Promise<void>((r) => { finishDestroy = r; });
    old.unmount(); // old table: leave() then a slow destroy()
    render(<CallProvider fetchCredentials={creds}><CallControls /></CallProvider>);
    await flush();
    expect(first.destroy).toHaveBeenCalled();
    expect(createCallObject).toHaveBeenCalledTimes(1); // still waiting: not adopting the dying call
    expect(first.join).toHaveBeenCalledTimes(1);

    await act(async () => { finishDestroy(); });
    await waitFor(() => expect(createCallObject).toHaveBeenCalledTimes(2));
    const second = createCallObject.mock.results[1].value;
    expect(second).not.toBe(first);
    await waitFor(() => expect(second.join).toHaveBeenCalledTimes(1));
    expect(first.join).toHaveBeenCalledTimes(1);
  });

  it('a join still fetching credentials when the table unmounts never starts a call', async () => {
    localStorage.setItem('kortn:call:auto', '1');
    let answer!: (c: { ok: true; url: string; token: string }) => void;
    const creds = vi.fn(() => new Promise<{ ok: true; url: string; token: string }>((r) => { answer = r; }));
    const { unmount } = render(<CallProvider fetchCredentials={creds}><CallControls /></CallProvider>);
    await waitFor(() => expect(creds).toHaveBeenCalled());
    unmount();
    await act(async () => { answer({ ok: true, url: 'u', token: 't' }); });
    await flush();
    expect(createCallObject).not.toHaveBeenCalled();
    expect(join).not.toHaveBeenCalled();
  });

  it('a call that finishes joining after the table unmounts is torn down', async () => {
    localStorage.setItem('kortn:call:auto', '1');
    let joined!: () => void;
    join.mockImplementationOnce(() => new Promise<void>((r) => { joined = r; }));
    const creds = async () => ({ ok: true as const, url: 'u', token: 't' });
    const { unmount } = render(<CallProvider fetchCredentials={creds}><CallControls /></CallProvider>);
    await waitFor(() => expect(join).toHaveBeenCalled());
    const co = createCallObject.mock.results[0].value;
    unmount();
    await act(async () => { joined(); });
    await flush();
    expect(co.leave).toHaveBeenCalled();
    expect(co.destroy).toHaveBeenCalled();
    expect(co.isDestroyed()).toBe(true);
  });
});

describe('call volume', () => {
  it('the video slider sets how loud the other players are (0 mutes them)', async () => {
    localStorage.setItem('kortn:call:auto', '1'); // rejoin automatically
    const creds = async () => ({ ok: true as const, url: 'u', token: 't' });
    const { rerender } = render(<CallProvider fetchCredentials={creds} volume={0.3}><i /></CallProvider>);
    const audios = await screen.findAllByTestId('call-audio') as HTMLAudioElement[];
    expect(audios).toHaveLength(2);
    for (const a of audios) { expect(a.volume).toBeCloseTo(0.3); expect(a.muted).toBe(false); }
    rerender(<CallProvider fetchCredentials={creds} volume={0}><i /></CallProvider>);
    for (const a of screen.getAllByTestId('call-audio') as HTMLAudioElement[]) expect(a.muted).toBe(true);
  });
});
