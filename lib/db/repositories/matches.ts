import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { DB } from '../client';
import { matches, matchPlayers, gameStates, type MatchSettings } from '../schema';

export type Match = typeof matches.$inferSelect;

export interface CreateMatchInput {
  createdBy: string;
  seats: number;
  joinCode: string;
  settings?: MatchSettings;
  /** Video room to use; omit for the game's own (roomNameFor(id)). */
  callRoom?: string | null;
  /** Omit for a table being set up ('lobby'); a rematch is created already 'active'. */
  status?: Match['status'];
}

export async function createMatch(db: DB, input: CreateMatchInput): Promise<Match> {
  const [row] = await db
    .insert(matches)
    .values({
      createdBy: input.createdBy,
      seats: input.seats,
      joinCode: input.joinCode,
      settings: input.settings ?? {},
      callRoom: input.callRoom ?? null,
      ...(input.status ? { status: input.status } : {}),
    })
    .returning();
  return row;
}

export async function getMatch(db: DB, id: string): Promise<Match | null> {
  const [row] = await db.select().from(matches).where(eq(matches.id, id)).limit(1);
  return row ?? null;
}

export async function getMatchByJoinCode(db: DB, joinCode: string): Promise<Match | null> {
  const [row] = await db.select().from(matches).where(eq(matches.joinCode, joinCode)).limit(1);
  return row ?? null;
}

export type MatchListItem = Match & {
  /** Game number: order of creation across all games, so every player sees the same one. */
  number: number;
  /** Last move / state change, else when the game was set up. */
  lastActiveAt: Date;
};

export async function listMatchesForUser(db: DB, userId: string): Promise<MatchListItem[]> {
  const lastActive = sql<Date>`coalesce(${gameStates.updatedAt}, ${matches.createdAt})`;
  const rows = await db
    .select({
      match: matches,
      number: sql<number>`(select count(*) from ${matches} m2 where m2.created_at <= ${matches.createdAt})`,
      lastActiveMs: sql<number>`(extract(epoch from ${lastActive}) * 1000)::bigint`,
    })
    .from(matchPlayers)
    .innerJoin(matches, eq(matches.id, matchPlayers.matchId))
    .leftJoin(gameStates, eq(gameStates.matchId, matches.id))
    .where(eq(matchPlayers.userId, userId))
    // Most recently active first.
    .orderBy(desc(lastActive));
  return rows.map((r) => ({
    ...r.match,
    number: Number(r.number),
    lastActiveAt: new Date(Number(r.lastActiveMs)),
  }));
}

/**
 * A cheap fingerprint of your kitchen list: one indexed query instead of a full page
 * render. It changes when a table you sit at is set up, gains or loses a player, is
 * dealt, takes a move, or leaves the list (finished, abandoned, deleted). '' with no
 * tables. Compare it for equality only; its format is not a contract.
 */
export async function kitchenPulse(db: DB, userId: string): Promise<string> {
  const rows = await db
    .select({
      id: matches.id,
      status: matches.status,
      version: gameStates.version,
      players: sql<number>`(select count(*) from ${matchPlayers} mp2 where mp2.match_id = ${matches.id})`,
    })
    .from(matchPlayers)
    .innerJoin(matches, eq(matches.id, matchPlayers.matchId))
    .leftJoin(gameStates, eq(gameStates.matchId, matches.id))
    .where(and(eq(matchPlayers.userId, userId), inArray(matches.status, ['lobby', 'active'])))
    .orderBy(matches.id);
  return rows.map((r) => `${r.id}:${r.status}:${r.version ?? '-'}:${Number(r.players)}`).join(',');
}

export async function updateMatchStatus(db: DB, id: string, status: Match['status']): Promise<void> {
  await db.update(matches).set({ status }).where(eq(matches.id, id));
}

/** Atomically move a table from setting-up to dealt; false if it was no longer in the lobby. */
export async function claimForDeal(db: DB, id: string): Promise<boolean> {
  const rows = await db.update(matches).set({ status: 'active' }).where(and(eq(matches.id, id), eq(matches.status, 'lobby'))).returning();
  return rows.length > 0;
}

export async function deleteMatch(db: DB, id: string): Promise<void> {
  // matchPlayers / gameStates / rounds / moves all cascade on match delete.
  await db.delete(matches).where(eq(matches.id, id));
}

export async function setMatchWinner(db: DB, id: string, winnerUserId: string): Promise<void> {
  await db
    .update(matches)
    .set({ winnerUserId, status: 'finished', finishedAt: sql`now()` })
    .where(eq(matches.id, id));
}

/** Ended early by a player: no winner, nothing paid out. */
export async function abandonMatch(db: DB, id: string): Promise<void> {
  await db
    .update(matches)
    .set({ status: 'abandoned', finishedAt: sql`now()` })
    .where(eq(matches.id, id));
}

/** The Play Again offer is still open: nobody has left and no rematch has been dealt. */
const rematchOpen = (id: string) => and(eq(matches.id, id), isNull(matches.rematchId), isNull(matches.rematchClosedBy));

/** Close the Play Again offer (someone left). False if it was already closed or dealt. */
export async function closeRematch(db: DB, matchId: string, userId: string): Promise<boolean> {
  const rows = await db.update(matches).set({ rematchClosedBy: userId }).where(rematchOpen(matchId)).returning();
  return rows.length > 0;
}

/** Atomically link this game to the rematch dealt from it; false if one was already linked or the offer closed. */
export async function claimRematch(db: DB, matchId: string, newId: string): Promise<boolean> {
  const rows = await db.update(matches).set({ rematchId: newId }).where(rematchOpen(matchId)).returning();
  return rows.length > 0;
}
