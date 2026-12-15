import { eq } from 'drizzle-orm';
import type { DB, Match } from '../db';
import {
  getMatch, listPlayers, addPlayer, claimForDeal, deleteMatch, users,
  createMatch, setWantsRematch, claimRematch, closeRematch,
} from '../db';
import type { RuntimeDeps } from './deps';
import { dealIn, makeJoinCode } from './matches';
import { callRoomFor } from './call';

/** Play Again on a game's results. */
export interface RematchView {
  /** Who has said yes, by seat. */
  votes: boolean[];
  /** Display name of the player who left (closing the offer), or null. */
  closedBy: string | null;
  /** The game the rematch dealt, once everyone said yes. */
  rematchId: string | null;
}

export type RematchResult = { ok: true; rematch: RematchView } | { ok: false; reason: string };

export async function getRematchView(db: DB, matchId: string): Promise<RematchView> {
  const match = await getMatch(db, matchId);
  if (!match) return { votes: [], closedBy: null, rematchId: null };
  const players = await listPlayers(db, matchId);
  const votes: boolean[] = [];
  for (const p of players) votes[p.seatIndex] = p.wantsRematch;
  let closedBy: string | null = null;
  if (match.rematchClosedBy) {
    const [row] = await db.select({ name: users.displayName }).from(users).where(eq(users.id, match.rematchClosedBy));
    closedBy = row?.name ?? null;
  }
  return { votes, closedBy, rematchId: match.rematchId };
}

const isOver = (status: Match['status']) => status === 'finished' || status === 'abandoned';

async function publishView(deps: RuntimeDeps, matchId: string): Promise<RematchView> {
  const view = await getRematchView(deps.db, matchId);
  await deps.pubsub.publish('match:' + matchId, { type: 'rematch', ...view });
  return view;
}

/**
 * Say yes to Play Again. When the last player says yes, exactly one new game is dealt:
 * the same players, the same host, the same video room.
 */
export async function voteRematch(
  deps: RuntimeDeps,
  input: { matchId: string; userId: string },
): Promise<RematchResult> {
  const old = await getMatch(deps.db, input.matchId);
  if (!old) return { ok: false, reason: 'No such game' };
  if (!isOver(old.status)) return { ok: false, reason: 'This game isn’t over' };
  const players = await listPlayers(deps.db, input.matchId);
  if (!players.some((p) => p.userId === input.userId)) return { ok: false, reason: 'Not a player in this game' };
  if (old.rematchClosedBy) return { ok: false, reason: 'The offer is off: someone has left' };
  if (old.rematchId) return { ok: true, rematch: await getRematchView(deps.db, input.matchId) };

  await setWantsRematch(deps.db, input.matchId, input.userId);
  const now = await listPlayers(deps.db, input.matchId);
  if (!now.every((p) => p.wantsRematch)) {
    return { ok: true, rematch: await publishView(deps, input.matchId) };
  }

  // Everyone said yes. Build and deal the new table, then race to link it: only one caller
  // wins. Dealing before linking means a visible rematchId always points at a dealt game.
  const fresh = await createMatch(deps.db, {
    createdBy: old.createdBy,
    seats: now.length,
    joinCode: makeJoinCode(deps.rng),
    callRoom: callRoomFor(old),
  });
  for (const p of now) await addPlayer(deps.db, { matchId: fresh.id, userId: p.userId, seatIndex: p.seatIndex });
  await claimForDeal(deps.db, fresh.id);
  await dealIn(deps, fresh.id, now.length);
  if (!(await claimRematch(deps.db, input.matchId, fresh.id))) {
    // Someone else's rematch was linked first (or a player left): drop ours (its state cascades).
    await deleteMatch(deps.db, fresh.id);
    return { ok: true, rematch: await getRematchView(deps.db, input.matchId) };
  }
  return { ok: true, rematch: await publishView(deps, input.matchId) };
}

/** Leave the results ("Back to the kitchen"): a no that closes the offer for everyone. */
export async function leaveRematch(
  deps: RuntimeDeps,
  input: { matchId: string; userId: string },
): Promise<RematchResult> {
  const match = await getMatch(deps.db, input.matchId);
  if (!match) return { ok: false, reason: 'No such game' };
  if (!isOver(match.status)) return { ok: false, reason: 'This game isn’t over' };
  const players = await listPlayers(deps.db, input.matchId);
  if (!players.some((p) => p.userId === input.userId)) return { ok: false, reason: 'Not a player in this game' };
  await closeRematch(deps.db, input.matchId, input.userId);
  return { ok: true, rematch: await publishView(deps, input.matchId) };
}
