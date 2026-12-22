"use client";

import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatPercent } from "@/lib/format";
import type { CategoryRow } from "@/lib/types";
import { AXIS_TICK, TooltipBox, TooltipRenderProps, TooltipValue, hoveredRow } from "./ChartTooltip";

/** Share of businesses with at least one review in each complaint category (one horizontal bar each). */
export function CategoryBars({ rows, totalBusinesses }: { rows: CategoryRow[]; totalBusinesses: number }) {
  const height = Math.max(120, rows.length * 36 + 40);
  return (
    <div>
      <div style={{ width: "100%", height }}>
        <ResponsiveContainer>
          <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 48, bottom: 4, left: 8 }}>
            <CartesianGrid horizontal={false} stroke="var(--chart-grid)" />
            <XAxis
              type="number"
              domain={[0, 1]}
              ticks={[0, 0.25, 0.5, 0.75, 1]}
              tickFormatter={formatPercent}
              tick={AXIS_TICK}
              tickLine={false}
              axisLine={{ stroke: "var(--chart-axis)" }}
            />
            <YAxis type="category" dataKey="category" width={150} tick={AXIS_TICK} tickLine={false} axisLine={false} />
            <Tooltip
              cursor={{ fill: "var(--chart-grid)", opacity: 0.5 }}
              content={(props: TooltipRenderProps) => {
                const row = hoveredRow<CategoryRow>(props);
                return row ? (
                  <TooltipBox>
                    <TooltipValue
                      value={`${formatPercent(row.share)} of businesses`}
                      label={`${row.category}: ${row.businesses} of ${totalBusinesses} businesses, ${row.reviews} reviews`}
                    />
                  </TooltipBox>
                ) : null;
              }}
            />
            <Bar dataKey="share" fill="var(--series-1)" radius={[0, 4, 4, 0]} barSize={20} isAnimationActive={false}>
              <LabelList
                dataKey="share"
                position="right"
                formatter={(value) => formatPercent(Number(value))}
                style={{ fill: "var(--chart-ink)", fontSize: 12 }}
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
              <th>Category</th>
              <th className="num">Businesses</th>
              <th className="num">Share</th>
              <th className="num">Reviews</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.category}>
                <td>{row.category}</td>
                <td className="num">{row.businesses}</td>
                <td className="num">{formatPercent(row.share)}</td>
                <td className="num">{row.reviews}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
