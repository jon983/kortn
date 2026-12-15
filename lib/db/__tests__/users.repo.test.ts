import { describe, it, expect, afterEach } from 'vitest';
import { makeTestDb } from './helpers';
import { upsertUser, incrementUserStats } from '../repositories/users';
import { users } from '../schema';
import { eq } from 'drizzle-orm';

let close: (() => Promise<void>) | null = null;
afterEach(async () => { if (close) await close(); close = null; });

describe('upsertUser', () => {
  it('inserts a new user and updates on conflict without resetting stats', async () => {
    const { db, client } = await makeTestDb();
    close = () => client.close();

    await upsertUser(db as any, { id: 'u1', displayName: 'Alice' });
    // bump a stat directly to prove upsert doesn't clobber it
    await db.update(users).set({ gamesPlayed: 5 }).where(eq(users.id, 'u1'));

    await upsertUser(db as any, { id: 'u1', displayName: 'Alice Renamed', avatarUrl: 'x.png' });
    const [u] = await db.select().from(users).where(eq(users.id, 'u1'));
    expect(u.displayName).toBe('Alice Renamed');
    expect(u.avatarUrl).toBe('x.png');
    expect(u.gamesPlayed).toBe(5); // untouched
  });
});

describe('upsertUser without an account name', () => {
  it('keeps a stored name (set by hand) when the account has none, and returns it', async () => {
    const { db, client } = await makeTestDb();
    close = () => client.close();
    // First visit, no name on the account: a placeholder.
    expect(await upsertUser(db as any, { id: 'u1', displayName: null })).toBe('Player');
    // Name fixed in the database by hand…
    await db.update(users).set({ displayName: 'Caroline' }).where(eq(users.id, 'u1'));
    // …survives the next visit.
    expect(await upsertUser(db as any, { id: 'u1', displayName: null, avatarUrl: null })).toBe('Caroline');
    const [u] = await db.select().from(users).where(eq(users.id, 'u1'));
    expect(u.displayName).toBe('Caroline');
    // A real account name still wins.
    expect(await upsertUser(db as any, { id: 'u1', displayName: 'Caz' })).toBe('Caz');
  });
});

describe('incrementUserStats', () => {
  it('keeps a stored avatar when re-upserted without one (create/join only know the name)', async () => {
    const { db, client } = await makeTestDb();
    close = () => client.close();
    await upsertUser(db as any, { id: 'u1', displayName: 'A', avatarUrl: 'https://img/a.png' });
    await upsertUser(db as any, { id: 'u1', displayName: 'A2' });
    let [row] = await db.select().from(users).where(eq(users.id, 'u1'));
    expect(row.displayName).toBe('A2');
    expect(row.avatarUrl).toBe('https://img/a.png');
    await upsertUser(db as any, { id: 'u1', displayName: 'A2', avatarUrl: 'https://img/b.png' });
    [row] = await db.select().from(users).where(eq(users.id, 'u1'));
    expect(row.avatarUrl).toBe('https://img/b.png');
  });

  it('atomically increments provided stat columns', async () => {
    const { db, client } = await makeTestDb();
    close = () => client.close();

    await upsertUser(db as any, { id: 'u2', displayName: 'Bob' });
    await incrementUserStats(db as any, 'u2', { gamesPlayed: 1, bitsNet: -3 });
    await incrementUserStats(db as any, 'u2', { bitsNet: 5 });

    const [u] = await db.select().from(users).where(eq(users.id, 'u2'));
    expect(u.gamesPlayed).toBe(1);
    expect(u.bitsNet).toBe(2);
    expect(u.roundsWon).toBe(0); // untouched
  });

  it('empty delta is a no-op and does not throw', async () => {
    const { db, client } = await makeTestDb();
    close = () => client.close();

    await upsertUser(db as any, { id: 'u3', displayName: 'Carol' });
    await expect(incrementUserStats(db as any, 'u3', {})).resolves.toBeUndefined();

    const [u] = await db.select().from(users).where(eq(users.id, 'u3'));
    expect(u.gamesPlayed).toBe(0);
  });
});
