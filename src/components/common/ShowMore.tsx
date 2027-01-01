"use client";

import { useState, type ReactNode } from "react";

/** Above this, "Show all" would make a page too heavy to scroll. */
const ALL_LIMIT = 500;

/** How many rows of a long table to show. `hidden` says what the rows not shown would have warned about. */
export function useShowMore(total: number, step: number) {
  const [wanted, setWanted] = useState(step);
  return { shown: Math.min(wanted, total), step, total, set: setWanted, reset: () => setWanted(step) };
}

export function ShowMore({ more, noun, hidden, testId }: { more: ReturnType<typeof useShowMore>; noun: string; hidden?: ReactNode; testId: string }) {
  const { shown, step, total, set, reset } = more;
  if (total <= step) return null;
  const left = total - shown;
  return (
    <div className="toolbar" data-testid={testId}>
      <span role="status">Showing {shown.toLocaleString("en-GB")} of {total.toLocaleString("en-GB")} {noun}.</span>
      {left > 0 && <button type="button" className="button button-secondary" onClick={() => set(shown + step)} data-testid={`${testId}-more`}>Show {Math.min(step, left)} more</button>}
      {left > step && total <= ALL_LIMIT && <button type="button" className="button button-secondary" onClick={() => set(Infinity)} data-testid={`${testId}-all`}>Show all {total}</button>}
      {shown > step && <button type="button" className="button button-secondary" onClick={reset} data-testid={`${testId}-fewer`}>Show fewer</button>}
      {left > 0 && hidden}
    </div>
  );
}
