import { createContext, useContext, useEffect, useMemo, useReducer, type ReactNode } from "react";

/** The newest first, so that one left unanswered never hides a newer one. */
const ORDER = ["calendar", "meetings", "system-audio", "speaker-labels"] as const;
type Card = (typeof ORDER)[number];

type State = { wants: Partial<Record<Card, boolean>>; picked: Card | null };
type Answer = { card: Card; wants: boolean };

function hear(state: State, { card, wants: answer }: Answer): State {
  const wants = { ...state.wants, [card]: answer };
  // One that hasn't answered yet holds back those after it.
  const first = ORDER.find((c) => wants[c] !== false);
  return { wants, picked: state.picked ?? (first && wants[first] ? first : null) };
}

const Cards = createContext<{ picked: Card | null; tell: (answer: Answer) => void } | null>(null);

/** Shows one of the cards in it at a time, and none in the place of one that
 *  was closed until Home is opened again. */
export function HomeCards({ children }: { children: ReactNode }) {
  const [{ picked }, tell] = useReducer(hear, { wants: {}, picked: null });
  const cards = useMemo(() => ({ picked, tell }), [picked]);
  return <Cards value={cards}>{children}</Cards>;
}

/** Whether `card` may show. `wants` is whether it has something to say, `null`
 *  until it knows. */
export function useHomeCard(card: Card, wants: boolean | null): boolean {
  const cards = useContext(Cards);
  const tell = cards?.tell;
  useEffect(() => {
    if (wants !== null) tell?.({ card, wants });
  }, [tell, card, wants]);
  return wants === true && (cards === null || cards.picked === card);
}
