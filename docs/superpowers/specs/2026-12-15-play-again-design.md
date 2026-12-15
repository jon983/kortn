# Play Again, and a call that outlasts the game

## Why
When a game ends, the players are usually still on the video call, talking it over and deciding whether to go again. Today the call cuts out the moment the last hand ends, and a second game means going back to the kitchen, making a table and sharing a join code. We want the call to stay up until people hang up, and a rematch to take one tap from each player.

Separately, any player can abandon a game in play. Nothing bad has happened, but a losing player shouldn't be able to end a game. Only the site admin should.

## Goals
- The call stays connected when a game ends (finished or ended early), until each player hangs up or leaves the table page.
- **Play Again** on the results. When every player says yes, everyone goes straight into a new game with the same players.
- Only admins can abandon a game.

## Non-goals
- Keeping the call going back into the kitchen. Leaving the table page hangs up, as it does today.
- Rematches with fewer players. Everyone says yes, or there's no rematch.
- A seamless call into the new game. A short drop and automatic rejoin, like a page refresh, is fine.
- Seeing each other on the results. The results panel stays as it is and covers the seat videos; hearing each other is enough.

## Anti-goals
- Anyone left waiting on a Play Again offer that's already dead.
- Two new games made from one rematch (for example, when the last two yeses land at the same moment).
- Stats or leaderboards changing for the game that just ended.

## Approaches considered (call into the new game)
1. **Keep the call above the table page.** No drop at all, but the call code has to move into a shared layout. Not needed, because a brief drop is fine.
2. **Same room, quick redial.** *Picked.* The new game uses the previous game's video room. The table page reloads for the new game, and the call rejoins automatically (as it does after a refresh). Least change.
3. **Deal the next game inside the same game record.** Rejected: pot, winner and stats are stored per game, so this would overwrite the last game's results.

## Approaches considered (who can abandon)
1. **Admins only.** *Picked.* Admins are a list of account IDs in an environment variable (`ADMIN_USER_IDS`, comma-separated Clerk user IDs), so adding one needs no code change. Cost: stalled games wait for an admin to clear them.
2. Host only. Rejected: a losing host could still bail.
3. Admins plus automatic after N days idle. Deferred: can be added on top of 1 later.

## Design

### The call after the game
- The table no longer turns the call off when the game ends. Call buttons (join, mute, camera, leave) stay in the header on the results.
- The server gives out call passes for finished and ended-early games too, to seated players only, so someone who drops or refreshes can rejoin.
- Ending a game no longer clears the device's "rejoin automatically next time" setting. Only pressing Leave does (as today).
- The results panel is unchanged. It still covers the seat videos, but the call keeps playing everyone's audio.
- The call buttons in the header must stay usable while the results are showing, so people can mute or hang up.

### Play Again
- Shown on the results of finished and ended-early games, to seated players.
- Each player taps **Play again** to say yes. They can't take it back. Under the button, each player's name shows ✓ once they've said yes and … while waiting.
- Votes are stored on the server and pushed to everyone over the game's existing live stream, so reloading the page keeps them.
- When the last yes lands, the server creates exactly one new game:
  - the same players, hosted by the previous host;
  - dealt straight away, with no lobby: the usual 4-bit buy-in and shuffled seats, the same as starting any game;
  - using the previous game's video room;
  - with an empty chat.
- Every player's table moves to the new game automatically. The call drops for a moment and rejoins.
- **Back to the kitchen** on the results counts as no. It closes the offer for everyone: the others see "‹name› has left", Play Again goes away, and they leave with the same button. Reloading or closing the tab is not a no.
- Rematches can chain: a rematch's results offer Play Again too, still in the same video room.

### Abandon: admins only
- The server refuses to end a game for anyone not in `ADMIN_USER_IDS`, whatever the game's state.
- The kitchen's **abandon** link shows only for admins. The host's **delete** on a table still in its lobby is unchanged, and so is a guest's **Leave**.
- Admins still only see the games they're in, because the kitchen list shows only your own games. Clearing someone else's stalled game is out of scope for now.

## Left to the builder
- How votes and the link to the new game are stored (columns or a table), and the migration.
- How the room is carried over (e.g. a stored room name on the game, copied from the previous one).
- Making the creation of the new game happen exactly once.
- The look of the vote line and the "has left" message, in the existing deli style.
