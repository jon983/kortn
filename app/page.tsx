import { auth, currentUser } from '@clerk/nextjs/server';
import { accountName } from '../lib/account-name';
import { isAdmin } from '../lib/admin';
import { HomeView } from './HomeView';
import { FrontPage } from './FrontPage';
import { playOrderFrom } from '../lib/ui/table-geometry';
import { isYourTurn } from '../lib/ui/deli/yourTurn';
import { db, kitchenPulse, listMatchesForUser, listPlayersWithNames, loadGameState, getUserStats, getHandAggregates, leaderboardsFrom, upsertUser } from '../lib/db';

const MIN_HANDS = 10;

export default async function Home() {
  const { userId } = await auth();
  // Not signed in: the front door, not the kitchen.
  if (!userId) return <FrontPage />;
  const admin = isAdmin(userId);

  // Keep our copy of name + picture in step with the account, so other players
  // see your avatar at the table. (No uploaded picture → initials.)
  // The change marker comes first, so the page can only be newer than it: at worst one
  // extra re-render, never a missed change (see KitchenLive).
  const [me, pulse] = await Promise.all([currentUser(), kitchenPulse(db, userId)]);
  const myName = await upsertUser(db, { id: userId, displayName: accountName(me), avatarUrl: me?.hasImage ? me.imageUrl : null });

  const [matches, hands] = await Promise.all([listMatchesForUser(db, userId), getHandAggregates(db)]);
  // One pass over every hand feeds both the leaderboards and your own record.
  const stats = await getUserStats(db, userId, hands.get(userId) ?? null);
  const boards = leaderboardsFrom(hands, { minHands: MIN_HANDS, limit: 10 });
  const active = matches.filter((m) => m.status === 'lobby' || m.status === 'active');

  // Pull player names + live scores for each active game so the list is informative.
  const summaries = await Promise.all(
    active.map(async (m) => {
      const [players, game] = await Promise.all([
        listPlayersWithNames(db, m.id),
        m.status === 'active' ? loadGameState(db, m.id) : Promise.resolve(null),
      ]);
      const scores = game?.state.scores ?? null;
      const statuses = game?.state.statuses ?? null;
      const mySeat = players.find((p) => p.userId === userId)?.seatIndex ?? null;
      return {
        match: m,
        yourTurn: isYourTurn(game?.state ?? null, mySeat),
        hostName: m.createdBy === userId ? 'You' : (players.find((p) => p.userId === m.createdBy)?.displayName ?? 'the host'),
        // You first, then everyone else in play order (as they sit round the table).
        players: players
          .sort(playOrderFrom(mySeat, m.seats))
          .map((p) => ({
            name: p.userId === userId ? 'You' : p.displayName,
            score: scores?.[p.seatIndex] ?? null,
            out: statuses ? statuses[p.seatIndex] !== 'active' : false,
          })),
      };
    }),
  );

  return (
    <HomeView
      userId={userId}
      myName={myName}
      stats={stats}
      boards={boards}
      minHands={MIN_HANDS}
      pulse={pulse}
      games={summaries.map(({ match: m, players, yourTurn, hostName }) => ({
        id: m.id,
        status: m.status as 'lobby' | 'active',
        number: m.number,
        seats: m.seats,
        lastActiveAt: m.lastActiveAt,
        players,
        isHost: m.createdBy === userId,
        canAbandon: admin,
        yourTurn,
        joinCode: m.joinCode,
        hostName,
      }))}
    />
  );
}
