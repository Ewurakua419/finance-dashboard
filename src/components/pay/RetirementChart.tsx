"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import type { RetirementYear } from "@/lib/retirement";
import { wholeMoney } from "./fields";

/** Each kind of money always has the same colour (globals.css, .money-*), in this order from the axis up. */
const SERIES = [
  { key: "cash", label: "Cash" },
  { key: "investments", label: "Investments" },
  { key: "pensions", label: "Pensions" },
  { key: "locked", label: "Can't be used yet" },
] as const;

const W = 960;
const H = 300;
const LEFT = 64;
const RIGHT = 12;
const TOP = 26;
const BOTTOM = 44;
const GAP = 2;
const TIP = { w: 236, line: 18 };

/** A round number at or above `n`, and its step. */
function scale(n: number): { top: number; step: number } {
  if (n <= 0) return { top: 1, step: 1 };
  const power = 10 ** Math.floor(Math.log10(n / 4));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s * 4 >= n) as number;
  return { top: Math.ceil(n / step) * step, step };
}

/** A column segment: square at its base, rounded only at the free end of the stack. */
function segment(x: number, y: number, w: number, h: number, rounded: boolean): string {
  const r = rounded ? Math.min(4, h, w / 2) : 0;
  return `M${x},${y + h}V${y + r}${r ? `Q${x},${y} ${x + r},${y}` : ""}H${x + w - r}${r ? `Q${x + w},${y} ${x + w},${y + r}` : ""}V${y + h}Z`;
}

export function RetirementChart({ years, currency, stops, label }: { years: readonly RetirementYear[]; currency: string; stops: number | null; label: string }) {
  const [active, setActive] = useState<number | null>(null);
  const compact = new Intl.NumberFormat("en-GB", { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 });
  // Everything in today's money, so decades can be compared.
  const points = years.map((y) => {
    const real = y.total === 0 ? 0 : y.totalToday / y.total;
    return { year: y, parts: SERIES.map((s) => Math.round(y[s.key] * real)) };
  });
  const shown = SERIES.filter((_, i) => points.some((p) => (p.parts[i] as number) > 0));
  const { top, step } = scale(Math.max(...points.map((p) => p.year.totalToday), 0) / 100);
  const plot = { w: W - LEFT - RIGHT, h: H - TOP - BOTTOM };
  const band = plot.w / Math.max(1, points.length);
  const bar = Math.min(24, band * 0.72);
  const y = (minor: number) => TOP + plot.h - (minor / 100 / top) * plot.h;
  const every = Math.max(1, Math.ceil((years[0]?.ages.length ?? 1) > 1 ? 88 / band : 60 / band));
  const at = active === null ? null : points[active];
  const short = points.some((p) => p.year.shortfallToday > 0);
  const stopIndex = stops === null ? -1 : points.findIndex((p) => p.year.start >= stops);

  function point(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * W;
    const i = Math.floor((x - LEFT) / band);
    setActive(i >= 0 && i < points.length ? i : null);
  }
  function key(event: KeyboardEvent) {
    const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (move) setActive((a) => Math.max(0, Math.min(points.length - 1, a === null ? 0 : a + move)));
    else if (event.key === "Home") setActive(0);
    else if (event.key === "End") setActive(points.length - 1);
    else if (event.key === "Escape") setActive(null);
    else return;
    event.preventDefault();
  }

  const rows = at ? [...shown.map((s) => ({ key: s.key as string, label: s.label as string, value: at.parts[SERIES.indexOf(s)] as number })), ...(at.year.shortfallToday > 0 ? [{ key: "short", label: "Not covered", value: at.year.shortfallToday }] : [])] : [];
  const tipH = 30 + rows.length * TIP.line + TIP.line;
  const tipX = active === null ? 0 : Math.max(LEFT, Math.min(W - RIGHT - TIP.w, LEFT + band * (active + 0.5) + (active > points.length / 2 ? -TIP.w - bar : bar)));
  return (
    <figure className="chart" data-testid="retirement-chart">
      <figcaption>
        <strong>Money left at the end of each tax year, in today&apos;s money</strong>
        <ul className="chart-legend">
          {shown.map((s) => <li key={s.key}><svg className="chart-swatch" viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="3" className={`money-${s.key}`} /></svg>{s.label}</li>)}
          {short && <li><svg className="chart-swatch" viewBox="0 0 12 12" aria-hidden="true"><path d="M6,1 L11.5,11 H0.5 Z" className="money-short" /></svg>Costs not covered</li>}
        </ul>
      </figcaption>
      <div className="table-wrap">
        {/* The same figures are in the table under "Year by year". Arrow keys move between years. */}
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} tabIndex={0} onPointerMove={point} onPointerLeave={() => setActive(null)} onKeyDown={key} onBlur={() => setActive(null)}>
          {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step).map((v) => (
            <g key={v}>
              <line x1={LEFT} x2={W - RIGHT} y1={y(v * 100)} y2={y(v * 100)} className="chart-grid" />
              <text x={LEFT - 8} y={y(v * 100) + 4} textAnchor="end" className="chart-text">{compact.format(v)}</text>
            </g>
          ))}
          {points.map((p, i) => {
            const x = LEFT + band * i + (band - bar) / 2;
            const parts = SERIES.map((s, k) => ({ s, value: p.parts[k] as number })).filter((q) => q.value > 0);
            let below = 0;
            return (
              <g key={p.year.start} className={active === null || active === i ? "chart-column" : "chart-column chart-dim"}>
                {parts.map(({ s, value }, k) => {
                  const from = y(below);
                  below += value;
                  const to = y(below);
                  // A small amount still shows as a line.
                  const h = Math.max(1.5, from - to - (k < parts.length - 1 ? GAP : 0));
                  return <path key={s.key} d={segment(x, from - h, bar, h, k === parts.length - 1)} className={`money-${s.key}`} />;
                })}
                {p.year.shortfallToday > 0 && <path d={`M${x + bar / 2},${y(below) - 14} l6,10 h-12 Z`} className="money-short" />}
              </g>
            );
          })}
          {points.map((p, i) => (i % every === 0 ? (
            <g key={p.year.start}>
              <text x={LEFT + band * (i + 0.5)} y={H - BOTTOM + 18} textAnchor="middle" className="chart-text">{p.year.year}</text>
              <text x={LEFT + band * (i + 0.5)} y={H - BOTTOM + 34} textAnchor="middle" className="chart-text">{p.year.ages.length > 0 ? `age ${p.year.ages.map((a) => a.age).join(", ")}` : ""}</text>
            </g>
          ) : null))}
          {stopIndex > 0 && (
            <g>
              <line x1={LEFT + band * stopIndex} x2={LEFT + band * stopIndex} y1={TOP - 8} y2={H - BOTTOM} className="chart-reference" />
              <text x={LEFT + band * stopIndex + (stopIndex > points.length * 0.8 ? -6 : 6)} y={TOP - 10} textAnchor={stopIndex > points.length * 0.8 ? "end" : "start"} className="chart-text">Work has stopped</text>
            </g>
          )}
          {at && (
            <g className="chart-tip" data-testid="chart-tip">
              <rect x={tipX} y={TOP} width={TIP.w} height={tipH} rx="6" />
              <text x={tipX + 12} y={TOP + 20} className="chart-text">{at.year.year}{at.year.ages.length > 0 && `, age ${at.year.ages.map((a) => a.age).join(" and ")}`}</text>
              {[...rows, { key: "total", label: "In all", value: at.year.totalToday }].map((r, i) => (
                <g key={r.key}>
                  {r.key !== "total" && <rect x={tipX + 12} y={TOP + 32 + i * TIP.line} width="12" height="3" className={`money-${r.key}`} />}
                  <text x={tipX + 30} y={TOP + 38 + i * TIP.line} className="chart-text">{r.label}</text>
                  <text x={tipX + TIP.w - 12} y={TOP + 38 + i * TIP.line} textAnchor="end" className="chart-strong">{wholeMoney(r.value, currency)}</text>
                </g>
              ))}
            </g>
          )}
        </svg>
      </div>
    </figure>
  );
}
