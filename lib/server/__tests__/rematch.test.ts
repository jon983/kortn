import { describe, it, expect, afterEach, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { makeTestDb } from '../../db/__tests__/helpers';
import { InMemoryPubSub } from '../pubsub';
import { startGame } from '../matches';
import { voteRematch, leaveRematch, getRematchView } from '../rematch';
import { roomNameFor } from '../daily';
import { resolveSeat } from '../seats';
import {
  upsertUser, createMatch, addPlayer, getMatch, listPlayers, loadGameState, getUserStats,
  setMatchWinner, abandonMatch,
} from '../../db';
import { makeRng } from '../../kalooki';

let close: (() => Promise<void>) | null = null;
afterEach(async () => { if (close) await close(); close = null; });

const USERS = ['u1', 'u2', 'u3'] as const;
const NAMES: Record<string, string> = { u1: 'Ann', u2: 'Ben', u3: 'Cal' };

/** A dealt 3-player game, hosted by u1. */
async function dealtGame() {
  const { db, client } = await makeTestDb();
  close = () => client.close();
  const pubsub = new InMemoryPubSub();
  const d = { db: db as any, pubsub, rng: makeRng(11) };
  for (const u of USERS) await upsertUser(db as any, { id: u, displayName: NAMES[u] });
  const m = await createMatch(db as any, { createdBy: 'u1', seats: 3, joinCode: 'R1' });
  for (let i = 0; i < USERS.length; i++) await addPlayer(db as any, { matchId: m.id, userId: USERS[i], seatIndex: i });
  expect(await startGame(d, { matchId: m.id, userId: 'u1' })).toEqual({ ok: true });
  return { db, d, pubsub, matchId: m.id };
}

/** A dealt game that has since been won by u1. */
async function finishedGame() {
  const g = await dealtGame();
  await setMatchWinner(g.db as any, g.matchId, 'u1');
  return g;
}

async function voteAll(d: any, matchId: string) {
  let last;
  for (const u of USERS) last = await voteRematch(d, { matchId, userId: u });
  return last!;
}

async function matchCount(db: any): Promise<number> {
  const res = await db.execute(sql`select count(*)::int as n from matches`);
  return Number(res.rows[0].n);
}

describe('voteRematch', () => {
  it('votes are recorded by seat and pushed to the table', async () => {
    const { db, d, pubsub, matchId } = await finishedGame();
    const published: any[] = [];
    await pubsub.subscribe('match:' + matchId, (msg) => { published.push(msg); });

    const res = await voteRematch(d, { matchId, userId: 'u1' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const seat = (await resolveSeat(db as any, matchId, 'u1'))!;
    const expected = [false, false, false];
    expected[seat] = true;
    expect(res.rematch).toEqual({ votes: expected, closedBy: null, rematchId: null });
    expect(published).toContainEqual({ type: 'rematch', votes: expected, closedBy: null, rematchId: null });
    expect(await getRematchView(db as any, matchId)).toEqual(res.rematch);
  });

  it('the last yes deals one new game for the same players', async () => {
    const { db, d, matchId } = await finishedGame();
    const res = await voteAll(d, matchId);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const newId = res.rematch.rematchId;
    expect(newId).toBeTruthy();

    const old = (await getMatch(db as any, matchId))!;
    const fresh = (await getMatch(db as any, newId!))!;
    expect(old.rematchId).toBe(newId);
    expect(fresh.status).toBe('active');
    expect(fresh.createdBy).toBe(old.createdBy);
    expect(fresh.seats).toBe(3);
    expect(fresh.callRoom).toBe(roomNameFor(matchId));
    expect(fresh.joinCode).not.toBe(old.joinCode);

    const players = await listPlayers(db as any, newId!);
    expect(players.map((p) => p.userId).sort()).toEqual([...USERS]);
    expect(players.map((p) => p.seatIndex).sort()).toEqual([0, 1, 2]);
    for (const p of players) {
      expect(p.bitsPaid).toBe(4);
      expect(p.wantsRematch).toBe(false);
    }
    expect(await loadGameState(db as any, newId!)).not.toBeNull();
  });

  it('works from a game that was ended early', async () => {
    const { db, d, matchId } = await dealtGame();
    await abandonMatch(db as any, matchId);
    const res = await voteAll(d, matchId);
    expect(res.ok && res.rematch.rematchId).toBeTruthy();
  });

  it('a rematch of a rematch keeps the first room', async () => {
    const { db, d, matchId: firstId } = await finishedGame();
    const r1 = await voteAll(d, firstId);
    const secondId = r1.ok ? r1.rematch.rematchId! : '';
    await setMatchWinner(db as any, secondId, 'u2');
    const r2 = await voteAll(d, secondId);
    const thirdId = r2.ok ? r2.rematch.rematchId! : '';
    expect(thirdId).toBeTruthy();
    expect((await getMatch(db as any, thirdId))!.callRoom).toBe(roomNameFor(firstId));
  });

  it('simultaneous last votes deal exactly once', async () => {
    const { db, d, matchId } = await finishedGame();
    await voteRematch(d, { matchId, userId: 'u1' });
    await voteRematch(d, { matchId, userId: 'u2' });
    // Whenever a rematchId is visible, that game must already be dealt: check the
    // moment each caller gets its answer, before the other caller has finished.
    const voteAndCheck = async () => {
      const r = await voteRematch(d, { matchId, userId: 'u3' });
      const id = r.ok ? r.rematch.rematchId : null;
      return { r, id, dealt: id ? (await loadGameState(db as any, id)) !== null : false };
    };
    const [a, b] = await Promise.all([voteAndCheck(), voteAndCheck()]);
    expect(a.r.ok && b.r.ok).toBe(true);
    expect(a.id).toBeTruthy();
    expect(a.id).toBe(b.id);
    expect(a.dealt).toBe(true);
    expect(b.dealt).toBe(true);
    expect((await getMatch(db as any, matchId))!.rematchId).toBe(a.id);
    expect(await matchCount(db)).toBe(2);
  });

  it('a failure while dealing leaves no ghost game, and a later vote deals exactly one', async () => {
    const { db, d, pubsub, matchId } = await finishedGame();
    await voteRematch(d, { matchId, userId: 'u1' });
    await voteRematch(d, { matchId, userId: 'u2' });
    // Publishing to any game but the old one fails: the new game's deal can't be pushed.
    const broken = {
      ...d,
      pubsub: {
        publish: async (channel: string, msg: unknown) => {
          if (channel !== 'match:' + matchId) throw new Error('pubsub down');
          await pubsub.publish(channel, msg);
        },
        subscribe: pubsub.subscribe.bind(pubsub),
      },
    };
    await expect(voteRematch(broken, { matchId, userId: 'u3' })).rejects.toThrow('pubsub down');
    expect(await matchCount(db)).toBe(1);
    expect((await getMatch(db as any, matchId))!.rematchId).toBeNull();
    const seat = (await resolveSeat(db as any, matchId, 'u3'))!;
    expect((await getRematchView(db as any, matchId)).votes[seat]).toBe(true);

    const res = await voteRematch(d, { matchId, userId: 'u3' });
    expect(res.ok && res.rematch.rematchId).toBeTruthy();
    expect(await matchCount(db)).toBe(2);
  });

  it('a failure pushing the votes after the deal still reports the new game', async () => {
    const { db, d, pubsub, matchId } = await finishedGame();
    await voteRematch(d, { matchId, userId: 'u1' });
    await voteRematch(d, { matchId, userId: 'u2' });
    // Only the old game's channel fails, so the deal goes out but the votes don't.
    const broken = {
      ...d,
      pubsub: {
        publish: async (channel: string, msg: unknown) => {
          if (channel === 'match:' + matchId) throw new Error('pubsub down');
          await pubsub.publish(channel, msg);
        },
        subscribe: pubsub.subscribe.bind(pubsub),
      },
    };
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await voteRematch(broken, { matchId, userId: 'u3' });
    err.mockRestore();
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.rematch.rematchId).toBeTruthy();
    expect((await getMatch(db as any, matchId))!.rematchId).toBe(res.rematch.rematchId);
    expect(await loadGameState(db as any, res.rematch.rematchId!)).not.toBeNull();
    expect(await matchCount(db)).toBe(2);
  });

  it('voting again is harmless', async () => {
    const { d, matchId } = await finishedGame();
    await voteRematch(d, { matchId, userId: 'u1' });
    const res = await voteRematch(d, { matchId, userId: 'u1' });
    expect(res.ok && res.rematch.votes.filter(Boolean)).toHaveLength(1);
  });

  it('refuses a game that is still in play', async () => {
    const { d, matchId } = await dealtGame();
    expect(await voteRematch(d, { matchId, userId: 'u1' })).toEqual({ ok: false, reason: 'This game isn’t over' });
  });

  it('refuses someone not seated in the game', async () => {
    const { db, d, matchId } = await finishedGame();
    await upsertUser(db as any, { id: 'u9', displayName: 'Zed' });
    expect(await voteRematch(d, { matchId, userId: 'u9' })).toEqual({ ok: false, reason: 'Not a player in this game' });
  });

  it('refuses an unknown game', async () => {
    const { d } = await finishedGame();
    expect(await voteRematch(d, { matchId: '00000000-0000-0000-0000-000000000000', userId: 'u1' }))
      .toEqual({ ok: false, reason: 'No such game' });
  });

  it('leaves the old game’s stats untouched', async () => {
    const { db, d, matchId } = await finishedGame();
    const before = await Promise.all(USERS.map((u) => getUserStats(db as any, u)));
    const res = await voteAll(d, matchId);
    expect(res.ok && res.rematch.rematchId).toBeTruthy();
    const after = await Promise.all(USERS.map((u) => getUserStats(db as any, u)));
    expect(after).toEqual(before);
  });
});

describe('leaveRematch', () => {
  it('leaving closes the offer', async () => {
    const { db, d, pubsub, matchId } = await finishedGame();
    const published: any[] = [];
    await pubsub.subscribe('match:' + matchId, (msg) => { published.push(msg); });

    const res = await leaveRematch(d, { matchId, userId: 'u2' });
    expect(res.ok && res.rematch.closedBy).toBe('Ben');
    expect(published).toContainEqual(expect.objectContaining({ type: 'rematch', closedBy: 'Ben' }));

    expect(await voteRematch(d, { matchId, userId: 'u1' }))
      .toEqual({ ok: false, reason: 'The offer is off: someone has left' });
    expect(await matchCount(db)).toBe(1);
  });

  it('leaving after the rematch was dealt changes nothing', async () => {
    const { db, d, matchId } = await finishedGame();
    const dealt = await voteAll(d, matchId);
    const res = await leaveRematch(d, { matchId, userId: 'u2' });
    expect(res.ok).toBe(true);
    if (!res.ok || !dealt.ok) return;
    expect(res.rematch.closedBy).toBeNull();
    expect(res.rematch.rematchId).toBe(dealt.rematch.rematchId);
    expect((await getMatch(db as any, matchId))!.rematchClosedBy).toBeNull();
  });

  it('refuses while the game is in play, leaving the offer open', async () => {
    const { db, d, matchId } = await dealtGame();
    expect(await leaveRematch(d, { matchId, userId: 'u2' })).toEqual({ ok: false, reason: 'This game isn’t over' });
    expect((await getMatch(db as any, matchId))!.rematchClosedBy).toBeNull();
    await setMatchWinner(db as any, matchId, 'u1');
    const res = await voteRematch(d, { matchId, userId: 'u1' });
    expect(res.ok && res.rematch.closedBy).toBeNull();
    expect(res.ok && res.rematch.votes.filter(Boolean)).toHaveLength(1);
  });

  it('refuses someone not seated, and an unknown game', async () => {
    const { db, d, matchId } = await finishedGame();
    await upsertUser(db as any, { id: 'u9', displayName: 'Zed' });
    expect(await leaveRematch(d, { matchId, userId: 'u9' })).toEqual({ ok: false, reason: 'Not a player in this game' });
    expect(await leaveRematch(d, { matchId: '00000000-0000-0000-0000-000000000000', userId: 'u1' }))
      .toEqual({ ok: false, reason: 'No such game' });
  });
});
