import { createContext, useContext } from 'react';

/** Whether this player chose big meld cards (the size of their own hand), saved in this browser. */
export const BigMeldsContext = createContext(false);
export const useBigMelds = () => useContext(BigMeldsContext);
export const BIG_MELDS_KEY = 'kortn-big-melds';
