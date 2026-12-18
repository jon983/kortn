import type { ServerAction } from '../../server';

export interface MoveResult { ok: boolean; reason?: string }

/**
 * Send a move to the table's actions route.
 *
 * A plain route, not a Server Action: a Server Action's id changes with every
 * build, so a tab opened before a deploy can no longer reach it (Next throws
 * "Server Action was not found"), and every move fails silently until the page
 * is reloaded. The route's address never changes.
 *
 * Never throws: a dropped connection or a server error comes back as a refusal
 * with a reason, so the table can undo what it showed and say why.
 */
export async function sendMove(matchId: string, action: ServerAction): Promise<MoveResult> {
  let res: Response;
  try {
    res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/actions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(action),
    });
  } catch {
    return { ok: false, reason: 'Couldn’t reach the table. Check your connection and try again.' };
  }
  try {
    const body = (await res.json()) as MoveResult;
    if (typeof body?.ok === 'boolean') return body.ok ? { ok: true } : { ok: false, reason: body.reason };
  } catch { /* not JSON: fall through */ }
  return { ok: false, reason: 'Something went wrong. Try again.' };
}
