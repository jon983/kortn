'use server';
import { auth } from '@clerk/nextjs/server';
import { db, listPlayers } from '../../lib/db';
import {
  getProdDeps, voteRematch, leaveRematch, getRematchView,
  type RematchResult, type RematchView,
} from '../../lib/server';

/** Say yes to Play again on a finished game's results. */
export async function playAgainAction(matchId: string): Promise<RematchResult> {
  const { userId } = await auth();
  if (!userId) return { ok: false, reason: 'unauthorized' };
  return voteRematch(getProdDeps(), { matchId, userId });
}

/** Leave a finished game's results: a no that closes Play again for everyone. */
export async function leaveTableAfterGameAction(matchId: string): Promise<RematchResult> {
  const { userId } = await auth();
  if (!userId) return { ok: false, reason: 'unauthorized' };
  return leaveRematch(getProdDeps(), { matchId, userId });
}

/** The Play again votes, for a seated player — used to re-sync after a dropped connection. */
export async function getRematchAction(matchId: string): Promise<RematchView | null> {
  const { userId } = await auth();
  if (!userId) return null;
  const players = await listPlayers(db, matchId);
  if (!players.some((p) => p.userId === userId)) return null;
  return getRematchView(db, matchId);
}
