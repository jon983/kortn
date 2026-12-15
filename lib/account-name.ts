/** The name parts of a Clerk user we read (a subset of Clerk's `User`). */
export interface AccountNameParts {
  username?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
}

/**
 * The name the account gives us, or null when it has none (e.g. someone who
 * signed up with only an email). Null means "keep whatever name we already
 * have", not "call them Player": see upsertUser.
 */
export function accountName(u: AccountNameParts | null | undefined): string | null {
  for (const v of [u?.username, u?.firstName, u?.fullName, u?.lastName]) {
    const t = v?.trim();
    if (t) return t;
  }
  return null;
}
