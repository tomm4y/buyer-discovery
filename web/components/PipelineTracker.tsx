"use client";

import { durationBetween, formatDuration } from "@/lib/format";
import type { RunEvent, Stage, StageDef, StageName } from "@/lib/types";
import { StatusBadge } from "./StatusBadge";

/** Live scrape progress, counted from the event stream since Scrape last started. */
export function scrapeProgress(events: RunEvent[]) {
  let start = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.kind === "stage" && e.stage === "scrape" && e.data.status === "running") {
      start = i;
      break;
    }
  }
  let finished = 0;
  let reviews = 0;
  if (start >= 0) {
    for (const e of events.slice(start)) {
      if (e.kind !== "business") continue;
      if (e.data.event === "business_done") {
        finished += 1;
        reviews += Number(e.data.kept ?? 0);
      } else if (e.data.event === "business_error") {
        finished += 1;
      }
    }
  }
  return { finished, reviews };
}

function countsText(stage: Stage, stages: Stage[], events: RunEvent[]): string {
  const { count_in: cin, count_out: cout, meta, status } = stage;
  if (status === "running" && stage.name === "scrape") {
    const total = stages.find((s) => s.name === "rank")?.count_out ?? "?";
    const progress = scrapeProgress(events);
    return `${progress.finished}/${total} businesses · ${progress.reviews} reviews`;
  }
  if (status === "skipped" && meta.note) return meta.note;
  if (cout == null) return "";
  switch (stage.name) {
    case "discover":
      return `${cout} found`;
    case "rank":
      return `${cin} → ${cout} kept`;
    case "scrape":
      return `${cin} businesses · ${cout} reviews`;
    case "clean":
      return `${cout} reviews`;
    case "embed":
      return `${cout} vectors`;
    case "upsert":
      return `${cout} upserted`;
    case "cluster":
      return meta.silhouette != null ? `k=${meta.k} · silhouette ${meta.silhouette.toFixed(2)}` : `${cout} clusters`;
    case "export":
      return `${cout} rows`;
    default:
      return `${cin ?? "–"} → ${cout}`;
  }
}

interface Props {
  defs: StageDef[];
  stages: Stage[];
  events: RunEvent[];
  selected: StageName;
  onSelect: (name: StageName) => void;
  now: number;
}

export function PipelineTracker({ defs, stages, events, selected, onSelect, now }: Props) {
  const byName = new Map(stages.map((s) => [s.name, s]));
  return (
    <div className="overflow-x-auto pb-1">
      <ol className="flex min-w-[1000px] items-stretch">
        {defs.map((def, i) => {
          const stage = byName.get(def.name);
          if (!stage) return null;
          const isSelected = selected === def.name;
          const duration = durationBetween(stage.started_at, stage.finished_at, now);
          return (
            <li key={def.name} className="flex min-w-0 flex-1 items-center">
              <button
                onClick={() => onSelect(def.name)}
                aria-pressed={isSelected}
                className="flex h-full min-w-0 flex-1 flex-col items-start gap-1 rounded-lg border px-2.5 py-2 text-left"
                style={{
                  background: "var(--surface)",
                  borderColor: isSelected ? "var(--accent)" : "var(--border)",
                  boxShadow: isSelected ? "0 0 0 1px var(--accent)" : "none",
                  opacity: def.built ? 1 : 0.6,
                }}
              >
                <span className="text-sm leading-tight font-medium">{def.label}</span>
                <StatusBadge status={stage.status} />
                <span className="text-xs leading-snug text-muted" style={{ minHeight: 32 }}>
                  {countsText(stage, stages, events)}
                  {duration != null && stage.status !== "skipped" && (
                    <>
                      <br />
                      {formatDuration(duration)}
                    </>
                  )}
                </span>
              </button>
              {i < defs.length - 1 && (
                <span aria-hidden className="px-0.5 text-xs text-muted">
                  →
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
