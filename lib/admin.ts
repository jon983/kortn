/** Admins are the Clerk user ids listed (comma-separated) in ADMIN_USER_IDS. */
export function isAdmin(userId: string, adminIds: string | undefined = process.env.ADMIN_USER_IDS): boolean {
  if (!userId || !adminIds) return false;
  return adminIds.split(',').some((id) => id.trim() === userId);
}
