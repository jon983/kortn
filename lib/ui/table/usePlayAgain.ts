'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import type { RematchView } from '../../server';
import { playAgainAction, leaveTableAfterGameAction } from '../../../app/actions/rematch';

/**
 * Play again on a finished game's results.
 *  - The moment the rematch is dealt (seen on load, on the stream, on a resync or in a
 *    vote's reply), move to its table. The page remounts and the call rejoins.
 *  - `playAgain` votes and shows only what the server answers: a refusal is toasted and
 *    the button stays, so the player can try again.
 *  - `leave` closes the offer for everyone, then goes home; home even if that fails.
 */
export function usePlayAgain(
  matchId: string,
  rematch: RematchView,
  applyRematch: (r: RematchView) => void,
  onError: (reason: string) => void,
): { playAgain: () => Promise<void>; leave: () => Promise<void> } {
  const router = useRouter();
  const { rematchId } = rematch;
  useEffect(() => {
    if (rematchId) router.replace(`/match/${rematchId}/table`);
  }, [rematchId, router]);

  async function playAgain() {
    try {
      const r = await playAgainAction(matchId);
      if (r.ok) applyRematch(r.rematch);
      else onError(r.reason);
    } catch {
      onError('Couldn’t reach the table — try again');
    }
  }

  async function leave() {
    try {
      await leaveTableAfterGameAction(matchId);
    } catch (e) {
      console.error('leaveTableAfterGameAction', e); // they asked to leave: go anyway
    }
    router.push('/');
  }

  return { playAgain, leave };
}
