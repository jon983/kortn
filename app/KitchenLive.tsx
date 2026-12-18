'use client';
import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { loadSavedVolume, playYourTurn, unlockAudioOnce } from '../lib/ui/table/sounds';

type LiveGame = { id: string; status: 'lobby' | 'active'; yourTurn?: boolean };

/**
 * Keeps the kitchen current without a live connection: on a timer (quicker while a table is
 * being set up; not at all with no tables), and on coming back to the tab, asks the server
 * for a cheap fingerprint of your tables (`pulse`) and re-renders the page only when it has
 * changed: a full kitchen render is costly, the check is one small query. Pauses while the
 * tab is hidden, and chimes when a table you're waiting at is dealt or a game becomes your
 * move. Renders nothing.
 */
export function KitchenLive({ games, pulse }: { games: LiveGame[]; pulse: string }) {
  const router = useRouter();
  const cadence = games.some((g) => g.status === 'lobby') ? 4000 : games.length > 0 ? 15000 : null;

  // The pulse the page on screen reflects: the server's, refreshed with each render, or the
  // newest one a check has already asked a re-render for (so one change re-renders once).
  const known = useRef(pulse);
  useEffect(() => { known.current = pulse; }, [pulse]);

  useEffect(() => {
    if (cadence === null) return;
    let busy = false;
    const check = async () => {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const res = await fetch('/api/kitchen/pulse', { cache: 'no-store' });
        if (!res.ok) return;
        const { pulse: now } = (await res.json()) as { pulse: string };
        if (now !== known.current) {
          known.current = now;
          router.refresh();
        }
      } catch { /* offline: the next check catches up */ } finally {
        busy = false;
      }
    };
    const id = setInterval(check, cadence);
    document.addEventListener('visibilitychange', check);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', check); };
  }, [cadence, router]);

  // Respect the volume chosen at the table, and arm the unlock (browsers block sound until a tap).
  useEffect(() => { loadSavedVolume(); unlockAudioOnce(); }, []);

  // Chime once per change worth stepping in for — never for what was already showing on load.
  const seen = useRef<Set<string> | null>(null);
  const key = games.flatMap((g) => [...(g.status === 'active' ? [`dealt:${g.id}`] : []), ...(g.yourTurn ? [`turn:${g.id}`] : [])]).join(',');
  useEffect(() => {
    const now = new Set(key ? key.split(',') : []);
    if (seen.current && [...now].some((k) => !seen.current!.has(k))) playYourTurn();
    seen.current = now;
  }, [key]);

  return null;
}
