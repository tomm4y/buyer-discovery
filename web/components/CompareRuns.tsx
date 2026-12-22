"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatCost, formatDate, formatDuration, humanize } from "@/lib/format";
import type { RunDetail, StageOutput } from "@/lib/types";
import { ClusterScatter } from "./charts/ClusterScatter";
import { SilhouetteChart } from "./charts/SilhouetteChart";
import { ErrorBox } from "./ErrorBox";
import { StatusBadge } from "./StatusBadge";

interface Side {
  run: RunDetail;
  cluster: StageOutput;
}

export function CompareRuns() {
  const searchParams = useSearchParams();
  const ids = [searchParams.get("a"), searchParams.get("b")].map(Number);
  const [sides, setSides] = useState<Side[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [a, b] = ids;

  useEffect(() => {
    if (!a || !b) return;
    Promise.all(
      [a, b].map(async (id) => {
        const [run, cluster] = await Promise.all([api.run(id), api.stageOutput(id, "cluster")]);
        return { run, cluster };
      }),
    ).then(setSides, setError);
  }, [a, b]);

  if (!a || !b) return <ErrorBox error="Pick two runs to compare from the Runs page." />;
  if (error) return <ErrorBox error={error} />;
  if (!sides) return <p className="text-sm text-muted">Loading runs #{a} and #{b}…</p>;

  const clusterStage = (s: Side) => s.run.stages.find((st) => st.name === "cluster");
  // both silhouette charts share one y-axis range so their bars compare fairly
  const allScores = sides.flatMap((s) => clusterStage(s)?.meta.scores ?? []).map((x) => x.silhouette);
  const yDomain: [number, number] = [Math.min(0, ...allScores), Math.max(0.1, ...allScores) * 1.15];

  const rows: [string, (s: Side) => React.ReactNode][] = [
    ["Status", (s) => <StatusBadge status={s.run.status} />],
    ["Started", (s) => formatDate(s.run.started_at ?? s.run.created_at)],
    ["Zip · type", (s) => `${s.run.zipcode} · ${humanize(s.run.business_type)}`],
    ["Reused data from", (s) => (s.run.settings.reuse_run_id ? `run #${s.run.settings.reuse_run_id}` : "—")],
    ["Search radius", (s) => `${s.run.settings.radius ?? "—"} m`],
    ["Top % · max businesses", (s) => `${s.run.settings.top_percent ?? "—"}% · ${s.run.settings.max_businesses || "no limit"}`],
    ["Businesses kept", (s) => s.run.businesses],
    ["Reviews", (s) => s.run.reviews],
    ["Vectors", (s) => s.run.vectors],
    ["Clusters picked (k)", (s) => clusterStage(s)?.meta.k ?? "—"],
    ["Best silhouette", (s) => clusterStage(s)?.meta.silhouette?.toFixed(4) ?? "—"],
    ["Cluster sizes", (s) => (s.cluster.clusters ?? []).map((c) => c.size).join(" / ") || "—"],
    ["Duration", (s) => formatDuration(s.run.duration_s)],
    ["Est. cost", (s) => formatCost(s.run.cost_usd)],
  ];

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">
        Compare run #{a} and run #{b}
      </h1>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th />
              {sides.map((s, i) => (
                <th key={i}>
                  <Link href={`/runs/${s.run.id}`} className="text-accent hover:underline">
                    Run #{s.run.id}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label}>
                <td className="text-muted">{label}</td>
                {sides.map((s, i) => (
                  <td key={i}>{value(s)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {sides.map((s, i) => {
          const stage = clusterStage(s);
          return (
            <div key={i} className="card space-y-4">
              <h2 className="font-medium">Run #{s.run.id}</h2>
              {stage?.meta.scores ? (
                <section>
                  <h3 className="mb-2 text-sm font-medium">Silhouette score by k</h3>
                  <SilhouetteChart scores={stage.meta.scores} chosenK={stage.meta.k} yDomain={yDomain} height={180} />
                </section>
              ) : (
                <p className="text-sm text-muted">This run hasn&apos;t been clustered.</p>
              )}
              {!!s.cluster.points?.length && (
                <section>
                  <h3 className="mb-2 text-sm font-medium">Reviews by cluster</h3>
                  <ClusterScatter points={s.cluster.points} clusters={s.cluster.clusters ?? []} height={260} />
                </section>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
