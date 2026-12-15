# Play Again Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the video call up after a game ends, add an all-say-yes Play Again that deals a new game for the same players in the same video room, and make abandoning a game admin-only.

**Architecture:** Server rules live in `lib/server` (pure functions over `deps`, tested against PGlite). Rematch votes are stored on `match_players`; the offer's outcome (new game id, or who left) is stored on `matches`. Changes are pushed to the table over the existing `match:<id>` pub/sub channel as a `{ type: 'rematch' }` message, which the SSE route already forwards untouched. The table navigates to the new game when it learns its id; the call drops and auto-rejoins into the same Daily room.

**Tech Stack:** Next.js 16 App Router (server actions), Drizzle ORM + drizzle-kit, PGlite + Vitest, Clerk, Daily (`@daily-co/daily-react`).

**Spec:** `docs/superpowers/specs/2026-12-15-play-again-design.md`

## Global Constraints

- Admins: env var `ADMIN_USER_IDS`, comma-separated Clerk user IDs; whitespace around IDs ignored; unset or empty means nobody is an admin.
- New game from a rematch: same players, `createdBy` = previous game's `createdBy`, `seats` = number of players, buy-in `bitsPaid: 4` each, seats shuffled, dealt immediately (status `active`, never `lobby`), empty chat.
- Rematch video room: previous game's room (`callRoom ?? roomNameFor(id)`), carried down every rematch in a chain.
- Play Again is offered on games whose status is `finished` or `abandoned`, to seated players only.
- A yes can't be withdrawn. "Back to the kitchen" on the results closes the offer for everyone; reloading or closing the tab does not.
- The results panel (`MatchSummary`) keeps its current look and size; only the Play Again block is added.
- Copy: button `Play again`; closed offer `‹name› has left`; vote marks `✓` (said yes) and `…` (waiting).
- Migrations are generated with `npx drizzle-kit generate --name <name>` and committed under `drizzle/`. Tests run against PGlite migrated from `./drizzle`.

## Review Focus

1. **The last two yeses land at the same moment** → exactly one new game exists, and both callers get its id. Test in Task 3.
2. **A yes arrives after someone pressed Back to the kitchen** → refused, no new game. Test in Task 3.
3. **A player's tab was asleep when the new game was dealt** → on wake, the table resyncs, learns the rematch id, and moves to the new game. Test in Task 4 (`useMatchStream` resync returns rematch).
4. **`ADMIN_USER_IDS` unset in an environment** → nobody can abandon (not everybody). Test in Task 1.
5. **Someone not seated asks for a call pass on a finished game** → refused. Test in Task 2.

Also watch for: a player leaving the results through the header's `Kitchen` link rather than the panel's button. It must close the offer too (Task 4, Step 3).

---

### Task 1: Abandon is admin-only

**Files:**
- Create: `lib/admin.ts`
- Modify: `lib/server/matches.ts` (`endMatch`), `app/actions/lobby.ts` (`endGameAction`), `app/page.tsx`, `app/HomeView.tsx`, `app/GameRow.tsx`, `app/EndGameButton.tsx` (doc comment only)
- Test: `lib/server/__tests__/admin.test.ts`, `lib/server/__tests__/end-match.test.ts`, `lib/ui/__tests__/game-row.test.tsx`

**Interfaces:**
- Produces: `isAdmin(userId: string, adminIds?: string | undefined): boolean` (second arg defaults to `process.env.ADMIN_USER_IDS`).
- Produces: `endMatch(deps, input: { matchId: string; userId: string; isAdmin: boolean }): Promise<SubmitResult>`.
- Produces: `GameRowProps.canAbandon: boolean` (replaces "anyone but the lobby host sees abandon").

- [ ] **Step 1: Write the failing tests**

`admin.test.ts`:
```ts
expect(isAdmin('user_a', 'user_a, user_b')).toBe(true);
expect(isAdmin('user_b', 'user_a,user_b')).toBe(true);
expect(isAdmin('user_c', 'user_a,user_b')).toBe(false);
expect(isAdmin('user_a', undefined)).toBe(false);
expect(isAdmin('user_a', '')).toBe(false);
expect(isAdmin('', ' , ')).toBe(false);
```

`end-match.test.ts`: change the existing "any player can end…" cases to pass `isAdmin: true`, and add:
```ts
it('refuses a seated player who is not an admin', async () => {
  const { d, matchId, db } = await setup('active');
  const res = await endMatch(d as any, { matchId, userId: 'u2', isAdmin: false });
  expect(res).toEqual({ ok: false, reason: 'Only an admin can end a game' });
  expect((await getMatch(db as any, matchId))!.status).toBe('active');
});
it('lets an admin end a game they are not seated in', async () => {
  const { d, matchId } = await setup('active');
  expect(await endMatch(d as any, { matchId, userId: 'u3', isAdmin: true })).toEqual({ ok: true });
});
```

`game-row.test.tsx`: an active row with `canAbandon: false` has no "abandon" control; with `canAbandon: true` it has one; a lobby row with `isHost: true` still shows "delete" whatever `canAbandon` is.

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run lib/server/__tests__/admin.test.ts lib/server/__tests__/end-match.test.ts lib/ui/__tests__/game-row.test.tsx`
Expected: FAIL (`isAdmin` missing; non-admin still allowed; abandon always shown).

- [ ] **Step 3: Implement**

- `lib/admin.ts`: `isAdmin` as above (split on `,`, trim, drop empties).
- `endMatch`: first check after loading the match: `if (!input.isAdmin) return { ok: false, reason: 'Only an admin can end a game' }`. Drop the "must be seated" check (admins may end any game). Everything else unchanged.
- `endGameAction`: pass `isAdmin: isAdmin(userId)`.
- `app/page.tsx`: compute `const admin = isAdmin(userId)` once; each game gets `canAbandon: admin`. `HomeView` passes it through untouched (it already spreads `GameRowProps`).
- `GameRow`: `status === 'lobby' && isHost` → delete (unchanged); else `canAbandon` → abandon; else nothing.
- Update the `EndGameButton` doc comment: "Admins only."

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/server/__tests__ lib/ui/__tests__/game-row.test.tsx lib/ui/__tests__/home-view.test.tsx && npx tsc --noEmit`
Expected: PASS, no type errors.

- [ ] **Step 5: Commit** — `feat(admin): only admins can abandon a game`

---

### Task 2: The call stays on after the game ends

**Files:**
- Modify: `lib/server/call.ts`, `lib/ui/table/call/index.tsx`, `lib/ui/table/TableView.tsx:618,642,652`
- Test: `lib/server/__tests__/call.test.ts`

**Interfaces:**
- Produces: `getCallCredentials` accepts games in `active`, `finished` or `abandoned`.
- Produces: `CallProvider` without the `enabled` prop.

- [ ] **Step 1: Write the failing tests** (in `call.test.ts`; extend `setup` to take `'lobby' | 'active' | 'finished' | 'abandoned'`)

```ts
it.each(['finished', 'abandoned'] as const)('still gives a seated player a pass once the game is %s', async (status) => {
  const { db, matchId } = await setup(status);
  const res = await getCallCredentials({ db: db as any, daily: fakeDaily() }, { matchId, userId: 'u1', displayName: 'A' });
  expect(res.ok).toBe(true);
});
it('refuses someone not seated, even after the game', async () => {
  const { db, matchId } = await setup('finished');
  const res = await getCallCredentials({ db: db as any, daily: fakeDaily() }, { matchId, userId: 'u3', displayName: 'X' });
  expect(res).toEqual({ ok: false, reason: 'Not a player in this game' });
});
```
Keep the existing lobby-refusal test; its reason text changes to `'This game hasn’t started'`.

- [ ] **Step 2: Run to see them fail**

Run: `npx vitest run lib/server/__tests__/call.test.ts`
Expected: FAIL (finished/abandoned refused with "This game isn’t in play").

- [ ] **Step 3: Implement**

- `call.ts`: refuse only `status === 'lobby'` (`'This game hasn’t started'`).
- `CallProvider`: remove the `enabled` prop and the effect that calls `leave()` when it turns false. The mount effect auto-rejoins whenever `remembered()`. Ending a game no longer touches the remembered setting; only `leave()` (the Leave button) clears it.
- `TableView`: drop `enabled={…}` and both `!view.matchFinished &&` guards around `<CallControls />`. The header is `z-30` and the results scrim `z-20`, so the buttons stay usable over the results. Leave as is.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/server/__tests__/call.test.ts lib/ui/__tests__ && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit** — `feat(call): keep the video call up after the game ends`

---

### Task 3: Rematch on the server

**Files:**
- Modify: `lib/db/schema.ts`, `lib/db/repositories/matches.ts`, `lib/db/repositories/players.ts`, `lib/server/matches.ts` (extract dealing from `startGame`), `lib/server/call.ts` (room), `lib/server/index.ts`
- Create: `lib/server/rematch.ts`, `drizzle/0002_play_again.sql` (generated)
- Test: `lib/server/__tests__/rematch.test.ts`, `lib/server/__tests__/call.test.ts`

**Interfaces:**
- Consumes: Task 2's `getCallCredentials`.
- Produces, schema:
  - `matches.callRoom: text('call_room')` nullable. Null means `roomNameFor(id)`.
  - `matches.rematchId: uuid('rematch_id')` nullable, no FK. The game the rematch dealt.
  - `matches.rematchClosedBy: text('rematch_closed_by')` nullable, FK `users.id`. Who left.
  - `matchPlayers.wantsRematch: boolean('wants_rematch').notNull().default(false)`.
- Produces, `lib/server/rematch.ts`:
  ```ts
  export interface RematchView { votes: boolean[]; closedBy: string | null; rematchId: string | null } // votes by seat; closedBy is a display name
  export type RematchResult = { ok: true; rematch: RematchView } | { ok: false; reason: string };
  export function getRematchView(db: DB, matchId: string): Promise<RematchView>;
  export function voteRematch(deps: RuntimeDeps, input: { matchId: string; userId: string }): Promise<RematchResult>;
  export function leaveRematch(deps: RuntimeDeps, input: { matchId: string; userId: string }): Promise<RematchResult>;
  ```
  Both mutations publish `{ type: 'rematch', ...RematchView }` on `'match:' + matchId` after any change.
- Produces: `callRoomFor(match: Match): string` in `lib/server/call.ts` (`match.callRoom ?? roomNameFor(match.id)`), used by `getCallCredentials`.
- Produces: `dealIn(deps: RuntimeDeps, matchId: string, seats: number): Promise<MatchState>` in `lib/server/matches.ts`, the part of `startGame` after the claim: buy-ins, `reseatPlayers`, `engineStartMatch`, `initGameState`, publish. `startGame` calls it; behaviour unchanged.

- [ ] **Step 1: Schema and migration**

Add the columns above, then run `npx drizzle-kit generate --name play_again`. Expected: `drizzle/0002_play_again.sql` with three `ALTER TABLE "matches" ADD COLUMN` statements, one on `match_players`, and the `rematch_closed_by` FK. Commit it with this task.

- [ ] **Step 2: Write the failing tests** (`rematch.test.ts`; set up a 3-player game, deal it with `startGame`, then mark it finished via `setMatchWinner` or abandoned via `abandonMatch`)

- `votes are recorded by seat and pushed to the table`: u1 votes → `rematch.votes` has `true` at u1's seat only; a `{ type: 'rematch' }` message was published on `match:<id>`; `rematchId` null.
- `the last yes deals one new game for the same players`: all three vote → `rematchId` set. The new match has `status 'active'`, `createdBy` = old `createdBy`, `seats` 3, the same three user ids, each `bitsPaid` 4, a game state, and `callRoom` = `roomNameFor(oldId)`. Old match's `rematchId` points to it.
- `a rematch of a rematch keeps the first room`: rematch twice → third game's `callRoom` = `roomNameFor(firstId)`.
- `simultaneous last votes deal exactly once`: u1 and u2 vote; then `await Promise.all([voteRematch(u3), voteRematch(u3)])` → both ok with the same `rematchId`. `select count(*) from matches` = 2.
- `voting again is harmless`: u1 votes twice → still one `true`.
- `leaving closes the offer`: u2 calls `leaveRematch` → `closedBy` = u2's display name. A later `voteRematch` by u1 returns `{ ok: false, reason: 'The offer is off: someone has left' }` and no new game exists.
- `leaving after the rematch was dealt changes nothing`: all vote, then `leaveRematch` → ok, `closedBy` stays null.
- `refusals`: game still `active` → `'This game isn’t over'`; unseated user → `'Not a player in this game'`; unknown match → `'No such game'`.
- Old game's stats untouched: `getUserStats` for each player is the same before and after the rematch is dealt.

In `call.test.ts`: `a rematch uses the stored room` — a match with `callRoom: 'kortn-abc'` gets a token for room `kortn-abc`.

- [ ] **Step 3: Run to see them fail**

Run: `npx vitest run lib/server/__tests__/rematch.test.ts lib/server/__tests__/call.test.ts`
Expected: FAIL (module missing).

- [ ] **Step 4: Implement**

- Repos: `setWantsRematch(db, matchId, userId)`; `closeRematch(db, matchId, userId): Promise<boolean>`, which sets `rematchClosedBy` only `WHERE rematch_id IS NULL AND rematch_closed_by IS NULL`; `claimRematch(db, matchId, newId): Promise<boolean>`, which sets `rematchId` only `WHERE rematch_id IS NULL AND rematch_closed_by IS NULL`, true if a row changed.
- `voteRematch`, in order: load the match and check refusals (as above; closed → `'The offer is off: someone has left'`). If `rematchId` is already set, return the view. Otherwise `setWantsRematch`. If not every player wants it, publish and return. If all do: `createMatch` (fresh `makeJoinCode(deps.rng)`, old `createdBy`, `seats` = players, `callRoom` = `callRoomFor(old)`), `addPlayer` each at their old seat, `claimForDeal`, then `claimRematch(old.id, new.id)`. **If the claim fails, `deleteMatch(new.id)`** (someone else won) and return the stored view. If it succeeds, `dealIn(deps, new.id, seats)`, then publish.
- `leaveRematch`: seated check, then `closeRematch`, publish, return the view.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run lib/server/__tests__ lib/db/__tests__ && npx tsc --noEmit`
Expected: PASS (including the old `startGame` tests, which prove `dealIn` changed nothing).

- [ ] **Step 6: Commit** — `feat(rematch): all-say-yes rematch dealt in the same video room`

---

### Task 4: Play Again on the table

**Files:**
- Create: `app/actions/rematch.ts`
- Modify: `app/match/[id]/table/page.tsx`, `lib/ui/table/useMatchStream.ts`, `lib/ui/table/TableView.tsx`, `lib/ui/table/overlays.tsx` (`MatchSummary`)
- Test: `lib/ui/__tests__/match-summary-rematch.test.tsx`, `lib/ui/__tests__/match-stream-rematch.test.ts`

**Interfaces:**
- Consumes: `RematchView`, `voteRematch`, `leaveRematch`, `getRematchView` from Task 3.
- Produces, server actions in `app/actions/rematch.ts` (`'use server'`, `auth()` then call through with `getProdDeps()`):
  `playAgainAction(matchId): Promise<RematchResult>`, `leaveTableAfterGameAction(matchId): Promise<RematchResult>`, `getRematchAction(matchId): Promise<RematchView | null>` (null if not seated).
- Produces: `useMatchStream(matchId, initial, initialChat, opts)` returns `{ view, chat, connected, rematch }`. New options `initialRematch: RematchView` and `fetchRematch?: () => Promise<RematchView | null>`. `rematch` is updated from `{ type: 'rematch' }` messages and, on every resync, from `fetchRematch`.
- Produces: `MatchSummary({ view, rematch, onPlayAgain, onLeave })` where `onPlayAgain: () => void` and `onLeave: () => void`.

- [ ] **Step 1: Write the failing tests**

`match-summary-rematch.test.tsx` (render `MatchSummary` with a finished view of 3 seats named Ines, Caroline, You):
- With `votes [true,false,false]` and you at seat 2: a `Play again` button; the line reads `Ines ✓`, `Caroline …`, `You …`. Clicking it calls `onPlayAgain`.
- With `votes[you] = true`: the button is replaced by waiting text, no second vote possible.
- With `closedBy: 'Caroline'`: no `Play again` button; the text `Caroline has left` is shown; `Back to the kitchen` is still there.
- Clicking `Back to the kitchen` calls `onLeave`.
- Shown for an abandoned game too (the "Game ended" panel).

`match-stream-rematch.test.ts` (no existing test mocks `EventSource`: stub `globalThis.EventSource` with a minimal fake class that records instances, so the test can call `onmessage`; render the hook with `renderHook` from `@testing-library/react`):
- A `{ type: 'rematch', votes: [true,true], closedBy: null, rematchId: null }` message updates `rematch`.
- Firing `visibilitychange` (visible) calls `fetchRematch` and applies its result.

- [ ] **Step 2: Run to see them fail**

Run: `npx vitest run lib/ui/__tests__/match-summary-rematch.test.tsx lib/ui/__tests__/match-stream-rematch.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `page.tsx`: load `getRematchView(db, id)` and pass `initialRematch` to `TableView`.
- `useMatchStream`: handle `rec.type === 'rematch'`; call `fetchRematch` inside `resync`.
- `TableView`: when `rematch.rematchId` is set (on load or later), `router.replace('/match/' + rematch.rematchId + '/table')`. The page remounts, the call tears down and auto-rejoins the same room. `onPlayAgain` calls `playAgainAction` and toasts `reason` on failure. `onLeave` calls `leaveTableAfterGameAction`, then `router.push('/')`. Once the game is over, the header's `Kitchen` link does the same (it's the other way out, and leaving through it must not strand the others).
- `MatchSummary`: replace the `Back to the kitchen` `<Link>` with a button calling `onLeave`. Above it, add the Play Again block in the existing deli style: the `Play again` pill (`deli-pill deli-pill--red btn-lift`) until you've voted, then `Waiting for the others…`; the vote line of seat names with `✓`/`…`; or, if `closedBy`, `‹closedBy› has left` instead of both. Same block in the abandoned panel. Don't change the panel's size or layout otherwise.

- [ ] **Step 4: Run all tests and typecheck**

Run: `npx vitest run && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Try it in the browser**

Run `npm run dev`, play a 2-player game to the end in two browser profiles (or end it as an admin with `ADMIN_USER_IDS` set in `.env.local`). Check: the call stays up on the results; both tap Play again; both tables move to a new dealt game; the call rejoins. Then repeat and press Back to the kitchen in one: the other sees `‹name› has left`.

- [ ] **Step 6: Commit** — `feat(table): Play again on the results`

---

## After the tasks

- Apply `drizzle/0002_play_again.sql` to production **before** the deploy, the same way the earlier migrations were applied. Not "with": the new code selects the new columns, so until they exist every match query fails (500s). The migration is additive (new nullable / defaulted columns only), so the old code keeps working once it's applied.
- Previews: a PR's Neon branch is a copy of production as it was when the branch was cut. Unless production already had the migration then, apply it to the PR's Neon branch too, or the preview 500s the same way.
- Set `ADMIN_USER_IDS` on Vercel in both Production and Preview to your Clerk user ID. Until it's set, nobody can abandon a game.
