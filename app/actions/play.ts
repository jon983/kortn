'use server';
import { auth } from '@clerk/nextjs/server';
import { loadClientView, type ClientView } from '../../lib/server';
import { db } from '../../lib/db';

// Moves go to POST /api/matches/[id]/actions (see lib/ui/table/send-move.ts), not
// a Server Action: a Server Action's id changes with every build, so tabs open
// across a deploy couldn't play until they reloaded.

/** Current table for the signed-in player — used to re-sync after a dropped connection. */
export async function getTableView(matchId: string): Promise<ClientView | null> {
  const { userId } = await auth();
  if (!userId) return null;
  return loadClientView(db, matchId, userId);
}
