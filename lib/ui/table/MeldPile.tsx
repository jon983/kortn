import { useEffect, useState } from 'react';
import { Card as CardFace } from './Card';
import { cardColor, layoutMeld, type Card, type TableMeld } from '../../kalooki';
import { useBigMelds } from './meldSize';

export function MeldPile({ meld, onClick, armed, flash }: { meld: TableMeld; onClick?: () => void; armed?: boolean; flash?: boolean }) {
  const ordered = layoutMeld(meld.cards, meld.kind);
  // Big melds use hand-size cards, each still showing its index past the next one.
  const big = useBigMelds();
  const size = big ? 'md' : 'sm';
  const back = big ? 'h-32 w-24' : 'h-24 w-16';
  const overlap = big ? '-ml-12' : '-ml-8';
  // Settle in once when the meld first lands; after that, step aside so a lay-off's pulse can show
  // (the settle is unlayered CSS and would otherwise override Tailwind's animate-pulse).
  const [landing, setLanding] = useState(true);
  useEffect(() => { const t = setTimeout(() => setLanding(false), 300); return () => clearTimeout(t); }, []);
  const motion = landing ? 'meld-land' : '';
  const armedCls = armed ? 'cursor-pointer ring-2 ring-deli-gold ring-offset-2 ring-offset-transparent' : '';
  const flashCls = flash ? 'animate-pulse ring-2 ring-deli-gold ring-offset-2 ring-offset-transparent' : '';

  // A completed set of four collapses into a single tidy pile. The visible top
  // card signals whether the set contains a joker: red if it does, black if not.
  const isCompleteSet = meld.kind === 'set' && meld.cards.length === 4;
  if (isCompleteSet) {
    const hasJoker = meld.cards.some((c) => c.kind === 'joker');
    const naturals = meld.cards.filter((c): c is Extract<Card, { kind: 'natural' }> => c.kind === 'natural');
    const wantRed = hasJoker;
    const top =
      naturals.find((c) => (wantRed ? cardColor(c) === 'red' : cardColor(c) === 'black')) ??
      naturals[0] ??
      meld.cards[0];
    return (
      <div className={`${motion} relative rounded-lg p-1 ${armedCls} ${landing ? '' : flashCls}`} onClick={onClick} data-meld={meld.id} data-big={big || undefined}>
        {/* stacked shadows behind, to read as a pile of four */}
        <span className={`pointer-events-none absolute left-2.5 top-2.5 ${back} rounded-md border border-[#cfc9b4] bg-[#eae4d3] shadow`} />
        <span className={`pointer-events-none absolute left-2 top-2 ${back} rounded-md border border-[#cfc9b4] bg-[#efe9d8] shadow`} />
        <span className={`pointer-events-none absolute left-1.5 top-1.5 ${back} rounded-md border border-[#cfc9b4] bg-[#f3edda] shadow`} />
        <div className="relative"><CardFace card={top} size={size} /></div>
      </div>
    );
  }

  return (
    <div
      className={`${motion} flex rounded-lg p-1 ${armedCls} ${landing ? '' : flashCls}`}
      onClick={onClick}
      data-meld={meld.id}
      data-big={big || undefined}
    >
      {ordered.map((c) => (
        <div key={c.id} className={`${overlap} first:ml-0`}><CardFace card={c} size={size} /></div>
      ))}
    </div>
  );
}
