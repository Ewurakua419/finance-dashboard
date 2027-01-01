import type { ReactNode } from "react";

/**
 * A section that starts closed. Its heading says what's inside, so the owner
 * can tell whether to open it. Warnings never go in one: put them beside it.
 */
export function Fold({ title, level = 3, id, summary, testId, children }: { title: string; level?: 2 | 3 | 4 | 5; id?: string; summary?: string | undefined; testId: string; children: ReactNode }) {
  const Heading = `h${level}` as const;
  return (
    <details className="fold" data-testid={testId}>
      <summary data-testid={`${testId}-open`}>
        <Heading className="fold-title" id={id}>{title}</Heading>
        {summary && <span className="fold-summary">{summary}</span>}
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}
