"use client";

import { Bar, BarChart, CartesianGrid, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { SilhouetteScore } from "@/lib/types";
import { AXIS_TICK, TooltipBox, TooltipRenderProps, TooltipValue, hoveredRow } from "./ChartTooltip";

interface Props {
  scores: SilhouetteScore[];
  chosenK?: number;
  height?: number;
  // pass the same domain to charts shown side by side so their bars compare fairly
  yDomain?: [number, number];
}

/** Silhouette score for each k tried: one column per k, the chosen k labeled at its cap. */
export function SilhouetteChart({ scores, chosenK, height = 200, yDomain }: Props) {
  const data = scores.map((s) => ({ ...s, label: `k=${s.k}` }));
  return (
    <div>
      <div style={{ width: "100%", height }}>
        <ResponsiveContainer>
          <BarChart data={data} margin={{ top: 22, right: 8, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: "var(--chart-axis)" }} />
            <YAxis
              tick={AXIS_TICK}
              tickLine={false}
              axisLine={false}
              width={44}
              domain={yDomain ?? [0, "auto"]}
              tickFormatter={(v: number) => v.toFixed(2)}
            />
            <ReferenceLine y={0} stroke="var(--chart-axis)" />
            <Tooltip
              cursor={{ fill: "var(--chart-grid)", opacity: 0.5 }}
              content={(props: TooltipRenderProps) => {
                const row = hoveredRow<SilhouetteScore>(props);
                return row ? (
                  <TooltipBox>
                    <TooltipValue
                      value={row.silhouette.toFixed(4)}
                      label={`Silhouette score at k=${row.k}${row.k === chosenK ? " (picked)" : ""}`}
                    />
                  </TooltipBox>
                ) : null;
              }}
            />
            <Bar dataKey="silhouette" fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false}>
              <LabelList
                dataKey="silhouette"
                position="top"
                content={(props) => {
                  const { x, y, width, index } = props as { x: number; y: number; width: number; index: number };
                  const score = data[index];
                  if (!score || score.k !== chosenK) return null;
                  return (
                    <text x={x + width / 2} y={y - 6} textAnchor="middle" fontSize={12} fill="var(--chart-ink)">
                      {score.silhouette.toFixed(3)} picked
                    </text>
                  );
                }}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details className="mt-1 text-xs">
        <summary className="cursor-pointer text-muted">Table view</summary>
        <table className="table mt-1">
          <thead>
            <tr>
              <th>k</th>
              <th className="num">Silhouette</th>
            </tr>
          </thead>
          <tbody>
            {scores.map((s) => (
              <tr key={s.k}>
                <td>
                  {s.k}
                  {s.k === chosenK ? " (picked)" : ""}
                </td>
                <td className="num">{s.silhouette.toFixed(4)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
