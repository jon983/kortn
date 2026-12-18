import { auth } from '@clerk/nextjs/server';
import { db, kitchenPulse } from '../../../../lib/db';

/**
 * The kitchen's change check: a fingerprint of your tables. KitchenLive polls this and
 * re-renders the page only when it changes, instead of re-rendering on every tick.
 */
export async function GET() {
  const { userId } = await auth();
  if (!userId) return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
  return Response.json({ pulse: await kitchenPulse(db, userId) }, { headers: { 'Cache-Control': 'no-store' } });
}
