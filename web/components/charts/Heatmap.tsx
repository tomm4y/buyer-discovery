"use client";

import { useState } from "react";

// one-hue sequential ramp, light -> dark (steps from the validated default palette)
const STEPS = ["var(--seq-100)", "var(--seq-250)", "var(--seq-400)", "var(--seq-550)", "var(--seq-700)"];

function cellColor(count: number, max: number): string {
  if (count <= 0 || max <= 0) return "transparent";
  const step = Math.min(STEPS.length - 1, Math.floor((count / max) * STEPS.length - 1e-9));
  return STEPS[Math.max(0, step)];
}

interface Props {
  categories: string[];
  rows: { business: string; place_id: string; counts: number[] }[];
}

/** Businesses × complaint categories: darker cell = more negative reviews in that category. */
export function Heatmap({ categories, rows }: Props) {
  const [showNumbers, setShowNumbers] = useState(false);
  const [hover, setHover] = useState<{ row: number; col: number } | null>(null);
  const max = Math.max(0, ...rows.flatMap((r) => r.counts));
  if (!categories.length || !rows.length) return <p className="text-sm text-muted">Nothing to show yet.</p>;

  return (
    <div>
      <div className="mb-2 flex items-center gap-3 text-xs text-muted">
        <span>Fewer</span>
        <span className="inline-flex">
          {STEPS.map((color) => (
            <span key={color} style={{ background: color, width: 22, height: 10, marginRight: 2, borderRadius: 2 }} />
          ))}
        </span>
        <span>More reviews (max {max})</span>
        <label className="ml-auto inline-flex items-center gap-1">
          <input type="checkbox" checked={showNumbers} onChange={(e) => setShowNumbers(e.target.checked)} />
          Show numbers
        </label>
      </div>
      <div className="overflow-x-auto">
        <table className="text-xs" style={{ borderCollapse: "separate", borderSpacing: 2 }}>
          <thead>
            <tr>
              <th />
              {categories.map((c) => (
                <th key={c} className="px-1 pb-1 text-left font-normal text-muted" style={{ maxWidth: 110 }}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={row.place_id}>
                <td className="pr-3 whitespace-nowrap">{row.business}</td>
                {row.counts.map((count, c) => {
                  const hovered = hover?.row === r && hover?.col === c;
                  const label = `${row.business}, ${categories[c]}: ${count} review${count === 1 ? "" : "s"}`;
                  return (
                    <td
                      key={c}
                      tabIndex={0}
                      aria-label={label}
                      title={label}
                      onPointerEnter={() => setHover({ row: r, col: c })}
                      onPointerLeave={() => setHover(null)}
                      onFocus={() => setHover({ row: r, col: c })}
                      onBlur={() => setHover(null)}
                      className="text-center"
                      style={{
                        width: 56,
                        height: 26,
                        borderRadius: 4,
                        background: cellColor(count, max),
                        border: count > 0 ? "none" : "1px solid var(--chart-grid)",
                        outline: hovered ? "2px solid var(--chart-ink)" : "none",
                        color: count / max > 0.5 ? "var(--heat-ink-strong)" : "var(--chart-ink)",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {showNumbers ? count : ""}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hover && (
        <p className="mt-1 text-xs">
          <strong>{rows[hover.row].counts[hover.col]}</strong>{" "}
          <span className="text-muted">
            reviews · {rows[hover.row].business} · {categories[hover.col]}
          </span>
        </p>
      )}
    </div>
  );
}
