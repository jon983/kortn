import { describe, it, expect, vi, afterEach } from 'vitest';
import { sendMove } from '../send-move';

afterEach(() => vi.unstubAllGlobals());

describe('sendMove', () => {
  it('posts the move to the match’s actions route and returns the answer', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    expect(await sendMove('m1', { type: 'draw', source: 'stock' })).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledWith('/api/matches/m1/actions', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ type: 'draw', source: 'stock' }),
    }));
  });

  it('passes on the reason a move was refused', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, reason: 'Not your turn' }), { status: 400 })));
    expect(await sendMove('m1', { type: 'discard', cardId: 'A-clubs-4' })).toEqual({ ok: false, reason: 'Not your turn' });
  });

  it('never throws: a dropped connection or a server error is a refusal with a reason', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const offline = await sendMove('m1', { type: 'discard', cardId: 'A-clubs-4' });
    expect(offline.ok).toBe(false);
    expect(offline.reason).toBeTruthy();

    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>500</html>', { status: 500 })));
    const broken = await sendMove('m1', { type: 'discard', cardId: 'A-clubs-4' });
    expect(broken.ok).toBe(false);
    expect(broken.reason).toBeTruthy();
  });
});
