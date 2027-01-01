import { compareText, type CompareRow } from "@/lib/scenarios";
import type { CurrencyCode } from "@/lib/money";
import { signedMoney } from "./working";

/** Results side by side: the plan first, with each scenario's difference from it. */
export function ResultsTable({ names, rows, currency, testId }: { names: readonly string[]; rows: readonly CompareRow[]; currency: CurrencyCode; testId: string }) {
  return (
    <div className="table-wrap">
      <table className="table" data-testid={testId}>
        <thead>
          <tr>
            <th scope="col">Result</th>
            {names.map((n, i) => (
              <th scope="col" className="num" key={`${n}-${i}`}>{n}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const plan = r.values[0];
            return (
              <tr key={r.key} data-testid="result-row" data-key={r.key}>
                <th scope="row" className="result-name">
                  {r.label}
                  <div className="field-note">{r.help}</div>
                </th>
                {r.values.map((v, i) => {
                  const change = i > 0 && v?.kind === "money" && plan?.kind === "money" ? v.amount - plan.amount : 0;
                  return (
                    <td className={v?.kind === "text" ? "num wrap-text" : "num"} key={i}>
                      {compareText(v, currency)}
                      {change !== 0 && <div className="field-note">{signedMoney(change, currency)}</div>}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
