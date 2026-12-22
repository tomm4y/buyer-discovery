"use client";

import { ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";
import type { ClusterInfo, ClusterPoint } from "@/lib/types";
import { TooltipBox, TooltipRenderProps, hoveredRow } from "./ChartTooltip";

// up to three clusters share one plot (the palette's first three slots stay distinguishable
// for color-blind readers); more than three are drawn as small multiples, one panel per cluster
const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)"];
const MAX_COLORED = 3;

export function clusterName(index: number, label?: string | null) {
  return label || `Cluster ${index + 1}`;
}

// a visible 8px dot with a 2px surface ring, inside a 24px invisible hit area
function Dot(fill: string) {
  return function DotShape(props: unknown) {
    const { cx, cy } = props as { cx?: number; cy?: number };
    if (cx == null || cy == null) return <g />;
    return (
      <g>
        <circle cx={cx} cy={cy} r={12} fill="transparent" />
        <circle cx={cx} cy={cy} r={4} fill={fill} stroke="var(--chart-surface)" strokeWidth={2} />
      </g>
    );
  };
}

function PointTooltip(props: TooltipRenderProps) {
  const point = hoveredRow<ClusterPoint & { name: string }>(props);
  if (!point) return null;
  return (
    <TooltipBox>
      <div className="font-semibold">{point.name}</div>
      <div style={{ color: "var(--chart-ink-2)" }}>{point.business}</div>
      <p className="mt-1">{point.text.length > 220 ? `${point.text.slice(0, 220)}…` : point.text}</p>
    </TooltipBox>
  );
}

function Plot({
  series,
  height,
}: {
  series: { key: string; points: (ClusterPoint & { name: string })[]; fill: string }[];
  height: number;
}) {
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <ScatterChart margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
          <XAxis type="number" dataKey="x" hide domain={["dataMin", "dataMax"]} />
          <YAxis type="number" dataKey="y" hide domain={["dataMin", "dataMax"]} />
          <Tooltip content={PointTooltip} cursor={false} isAnimationActive={false} />
          {series.map((s) => (
            <Scatter key={s.key} data={s.points} shape={Dot(s.fill)} isAnimationActive={false} />
          ))}
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Each review's embedding squashed to 2-D with PCA, grouped by the cluster K-means put it in. */
export function ClusterScatter({ points, clusters, height = 320 }: { points: ClusterPoint[]; clusters: ClusterInfo[]; height?: number }) {
  if (!points.length) return <p className="text-sm text-muted">No clustered reviews yet.</p>;
  const named = points.map((p) => ({ ...p, name: clusterName(p.cluster, clusters[p.cluster]?.label) }));
  const caption = (
    <p className="label mt-1">
      Each dot is a review. Position comes from PCA on its embedding, so nearby dots have similar wording; the
      axes have no units.
    </p>
  );

  if (clusters.length <= MAX_COLORED) {
    return (
      <div>
        <div className="mb-2 flex flex-wrap gap-4 text-xs" aria-label="Legend">
          {clusters.map((c) => (
            <span key={c.index} className="inline-flex items-center gap-1.5">
              <svg width="10" height="10" aria-hidden>
                <circle cx="5" cy="5" r="4" fill={SERIES[c.index]} />
              </svg>
              {clusterName(c.index, c.label)} · {c.size} reviews
            </span>
          ))}
        </div>
        <Plot
          height={height}
          series={clusters.map((c) => ({
            key: String(c.index),
            fill: SERIES[c.index],
            points: named.filter((p) => p.cluster === c.index),
          }))}
        />
        {caption}
      </div>
    );
  }

  return (
    <div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {clusters.map((c) => (
          <div key={c.index} className="rounded-md border border-border p-2">
            <div className="text-xs">
              <span className="font-medium">{clusterName(c.index, c.label)}</span>{" "}
              <span className="text-muted">· {c.size} reviews</span>
            </div>
            <Plot
              height={Math.round(height * 0.6)}
              series={[
                { key: "others", fill: "var(--chart-muted-mark)", points: named.filter((p) => p.cluster !== c.index) },
                { key: "this", fill: "var(--series-1)", points: named.filter((p) => p.cluster === c.index) },
              ]}
            />
          </div>
        ))}
      </div>
      {caption}
    </div>
  );
}
