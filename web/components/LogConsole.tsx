"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatTime } from "@/lib/format";
import type { RunEvent, StageDef } from "@/lib/types";

const LEVEL_COLOR: Record<RunEvent["level"], string> = {
  info: "var(--muted)",
  warn: "var(--status-warning)",
  error: "var(--status-critical)",
};
const MAX_LINES = 1500;

interface Props {
  events: RunEvent[];
  defs: StageDef[];
  businessNames: Record<string, string>;
  connected: boolean;
}

/** Every log line from every stage, live. Filter by stage or business. */
export function LogConsole({ events, defs, businessNames, connected }: Props) {
  const [stage, setStage] = useState("");
  const [placeId, setPlaceId] = useState("");
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);

  const businesses = useMemo(() => {
    const ids = new Set(events.map((e) => e.place_id).filter((id): id is string => !!id));
    return [...ids].map((id) => ({ id, name: businessNames[id] ?? id })).sort((a, b) => a.name.localeCompare(b.name));
  }, [events, businessNames]);

  const visible = useMemo(() => {
    const filtered = events.filter((e) => (!stage || e.stage === stage) && (!placeId || e.place_id === placeId));
    return filtered.slice(-MAX_LINES);
  }, [events, stage, placeId]);

  // keep the newest line in view unless you've scrolled up to read something
  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [visible, follow]);

  return (
    <div className="card space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-medium">Log</h2>
        <span className="text-xs text-muted">
          <span aria-hidden style={{ color: connected ? "var(--status-good)" : "var(--muted)" }}>
            ●{" "}
          </span>
          {connected ? "Live" : "Reconnecting…"} · {events.length} events
        </span>
        <select className="input ml-auto text-xs" value={stage} onChange={(e) => setStage(e.target.value)} aria-label="Filter by stage">
          <option value="">All stages</option>
          {defs.map((d) => (
            <option key={d.name} value={d.name}>
              {d.label}
            </option>
          ))}
        </select>
        <select className="input max-w-56 text-xs" value={placeId} onChange={(e) => setPlaceId(e.target.value)} aria-label="Filter by business">
          <option value="">All businesses</option>
          {businesses.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </div>
      <div
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
        }}
        className="h-72 overflow-y-auto rounded-md p-2 font-mono text-xs leading-5"
        style={{ background: "var(--background)", border: "1px solid var(--border)" }}
      >
        {visible.map((e) => (
          <div key={e.id} className="flex gap-2">
            <span className="shrink-0 text-muted">{formatTime(e.created_at)}</span>
            <span className="w-16 shrink-0 text-muted">{e.stage ?? "run"}</span>
            <span style={{ color: e.level === "info" ? (e.kind === "log" ? "var(--foreground)" : "var(--accent)") : LEVEL_COLOR[e.level] }}>
              {e.level !== "info" && <strong>{e.level === "error" ? "✕ " : "! "}</strong>}
              {e.place_id && businessNames[e.place_id] ? e.message.replace(e.place_id, businessNames[e.place_id]) : e.message}
            </span>
          </div>
        ))}
        {!visible.length && <p className="text-muted">No log lines yet.</p>}
      </div>
    </div>
  );
}
