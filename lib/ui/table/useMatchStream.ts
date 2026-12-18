'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientView, RematchView } from '../../server';

export interface ChatLine {
  id: string;
  seat: number;
  body: string;
  at: string;
}

export interface MatchStreamOptions {
  /** Fetch the current table from the server — used to re-sync after a gap. */
  fetchView?: () => Promise<ClientView | null>;
  /** Play again votes as the page loaded them. */
  initialRematch?: RematchView;
  /** Fetch the current Play again votes — used alongside fetchView to re-sync after a gap. */
  fetchRematch?: () => Promise<RematchView | null>;
}

const NO_REMATCH: RematchView = { votes: [], closedBy: null, rematchId: null };

/**
 * Votes, the leaver and the new game only ever get set, never cleared, so keep the
 * furthest-along of two snapshots: a late, older one (a slow action reply or resync)
 * can't take back a vote or a leave the stream already showed.
 */
export function mergeRematch(a: RematchView, b: RematchView): RematchView {
  const n = Math.max(a.votes.length, b.votes.length);
  return {
    votes: Array.from({ length: n }, (_, i) => Boolean(a.votes[i] || b.votes[i])),
    closedBy: b.closedBy ?? a.closedBy,
    rematchId: b.rematchId ?? a.rematchId,
  };
}

const CLOSED = 2; // EventSource.CLOSED (avoid touching the global in SSR)

/**
 * How long the tab may sit in the background before the stream is closed. Long enough that
 * a player waiting in another tab still hears their turn come round; short enough that a
 * forgotten tab doesn't hold a server open (and reconnect it every few minutes) for days.
 */
export const PARK_AFTER_MS = 15 * 60_000;

/**
 * Live table updates over SSE, kept healthy:
 *  - If the browser gives up on the stream (a reconnect that got a non-200,
 *    e.g. an expired session after the tab slept), reopen it with backoff
 *    instead of leaving the table frozen until a manual refresh.
 *  - Whenever the stream (re)opens, or the tab comes back to the foreground /
 *    the network returns, re-fetch the current table so nothing missed in the
 *    gap is lost.
 *  - After PARK_AFTER_MS in the background, close the stream; coming back
 *    reopens it and re-fetches as above.
 */
export function useMatchStream(
  matchId: string,
  initial: ClientView,
  initialChat: ChatLine[] = [],
  opts: MatchStreamOptions = {},
): {
  view: ClientView; chat: ChatLine[]; connected: boolean;
  rematch: RematchView;
  /** Fold in a Play again snapshot from elsewhere (an action's reply). */
  applyRematch: (r: RematchView) => void;
} {
  const [view, setView] = useState<ClientView>(initial);
  const [chat, setChat] = useState<ChatLine[]>(initialChat);
  const [connected, setConnected] = useState(true);
  const [rematch, setRematch] = useState<RematchView>(opts.initialRematch ?? NO_REMATCH);
  const applyRematch = useCallback((r: RematchView) => setRematch((cur) => mergeRematch(cur, r)), []);
  const fetchViewRef = useRef(opts.fetchView);
  fetchViewRef.current = opts.fetchView;
  const fetchRematchRef = useRef(opts.fetchRematch);
  fetchRematchRef.current = opts.fetchRematch;

  useEffect(() => {
    let disposed = false;
    let es: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let parkTimer: ReturnType<typeof setTimeout> | null = null;
    let parked = false;
    let attempt = 0;

    // Offline / transient failures are fine: the stream or the next resync will catch up.
    const resyncRematch = async () => {
      const fetchRematch = fetchRematchRef.current;
      if (!fetchRematch) return;
      try {
        const fresh = await fetchRematch();
        if (!disposed && fresh) applyRematch(fresh);
      } catch { /* see above */ }
    };
    const resync = async () => {
      const fetchView = fetchViewRef.current;
      if (fetchView) {
        try {
          const fresh = await fetchView();
          if (!disposed && fresh) setView(fresh);
        } catch { /* see above */ }
      }
      await resyncRematch();
    };

    const open = () => {
      if (disposed) return;
      es = new EventSource(`/api/matches/${matchId}/stream`);
      es.onopen = () => {
        attempt = 0;
        setConnected(true);
        // Every open, the browser's own reconnects included: the stream's catch-up sends the
        // table but not the Play again votes, so fetch those, or one lost in the gap (or
        // between the page load and the first subscribe) could strand this player.
        void resyncRematch();
      };
      es.onerror = () => {
        setConnected(false);
        // readyState CLOSED means the browser won't retry on its own.
        if (es && es.readyState === CLOSED) scheduleReopen();
      };
      es.onmessage = (e) => {
        let data: unknown;
        try { data = JSON.parse(e.data); } catch { return; } // ignore keep-alives
        if (!data || typeof data !== 'object') return;
        const rec = data as Record<string, unknown>;
        if (rec.type === 'chat') {
          const line: ChatLine = { id: String(rec.id), seat: Number(rec.seat), body: String(rec.body), at: String(rec.at) };
          setChat((c) => (c.some((m) => m.id === line.id) ? c : [...c, line]));
        } else if (rec.type === 'rematch') {
          applyRematch({
            votes: Array.isArray(rec.votes) ? rec.votes.map(Boolean) : [],
            closedBy: typeof rec.closedBy === 'string' ? rec.closedBy : null,
            rematchId: typeof rec.rematchId === 'string' ? rec.rematchId : null,
          });
        } else if ('you' in rec) {
          setConnected(true);
          setView(data as ClientView);
        }
      };
    };

    const scheduleReopen = () => {
      if (disposed || retryTimer || parked) return;
      const delay = Math.min(1000 * 2 ** attempt, 15000);
      attempt++;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        es?.close();
        open();
        void resync();
      }, delay);
    };

    const park = () => {
      parkTimer = null;
      parked = true;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      es?.close();
      es = null;
    };

    const onWake = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        if (!parkTimer && !parked) parkTimer = setTimeout(park, PARK_AFTER_MS);
        return;
      }
      if (parkTimer) { clearTimeout(parkTimer); parkTimer = null; }
      parked = false;
      if (!es || es.readyState === CLOSED) {
        if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
        attempt = 0;
        open();
      }
      void resync();
    };

    open();
    // Opened straight into a background tab: no visibilitychange will start the clock.
    if (document.visibilityState === 'hidden') parkTimer = setTimeout(park, PARK_AFTER_MS);
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('online', onWake);
    window.addEventListener('pageshow', onWake);
    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (parkTimer) clearTimeout(parkTimer);
      es?.close();
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('online', onWake);
      window.removeEventListener('pageshow', onWake);
    };
  }, [matchId, applyRematch]);

  return { view, chat, connected, rematch, applyRematch };
}
