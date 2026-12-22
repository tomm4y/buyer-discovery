"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatCost, formatDate, formatDuration, humanize } from "@/lib/format";
import type { RunStatus, RunSummary } from "@/lib/types";
import { ErrorBox, Notice } from "./ErrorBox";
import { StatusBadge } from "./StatusBadge";

const STATUSES: RunStatus[] = ["queued", "running", "done", "failed", "cancelled"];

export function deleteConfirmText(runs: Pick<RunSummary, "id" | "reviews" | "vectors">[]) {
  const reviews = runs.reduce((sum, r) => sum + r.reviews, 0);
  const vectors = runs.reduce((sum, r) => sum + r.vectors, 0);
  const which = runs.length === 1 ? `run #${runs[0].id}` : `${runs.length} runs (${runs.map((r) => `#${r.id}`).join(", ")})`;
  return (
    `Delete ${which}?\n\n` +
    `${runs.length} run${runs.length === 1 ? "" : "s"} · ${reviews} reviews · ${vectors} Pinecone vectors\n\n` +
    "Everything these runs produced is removed from Postgres and Pinecone. This can't be undone."
  );
}

export function RunHistory() {
  const router = useRouter();
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [businessTypes, setBusinessTypes] = useState<string[]>([]);
  const [filters, setFilters] = useState({ status: "", zipcode: "", business_type: "" });
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const rows = await api.runs({ ...filters, zipcode: filters.zipcode.length === 5 ? filters.zipcode : "" });
      setRuns(rows);
      setError(null);
      setSelected((prev) => new Set([...prev].filter((id) => rows.some((r) => r.id === id))));
    } catch (e) {
      setError(e);
    }
  }, [filters]);

  useEffect(() => {
    api.businessTypes().then(setBusinessTypes, () => {});
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    // refresh every few seconds so running runs update their status and counts
    const tick = async () => {
      await load();
      if (!stopped) timer = setTimeout(tick, 4000);
    };
    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [load]);

  async function remove(ids: number[]) {
    const targets = (runs ?? []).filter((r) => ids.includes(r.id));
    if (!targets.length || !window.confirm(deleteConfirmText(targets))) return;
    setBusy(true);
    try {
      const result = ids.length === 1 ? await api.deleteRun(ids[0]) : await api.bulkDelete(ids);
      setMessage(
        `Deleted ${result.deleted_runs} run${result.deleted_runs === 1 ? "" : "s"}, ${result.deleted_reviews} reviews and ${result.deleted_vectors} vectors.` +
          (result.warning ? ` ${result.warning}` : ""),
      );
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  function toggle(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const selectedIds = [...selected];
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Runs</h1>
        <Link href="/runs/new" className="btn btn-primary">
          New run
        </Link>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="label">Status</span>
          <select className="input" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
            <option value="">Any</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">Zip code</span>
          <input
            className="input w-28"
            inputMode="numeric"
            placeholder="Any"
            value={filters.zipcode}
            onChange={(e) => setFilters({ ...filters, zipcode: e.target.value.replace(/\D/g, "").slice(0, 5) })}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">Business type</span>
          <select
            className="input"
            value={filters.business_type}
            onChange={(e) => setFilters({ ...filters, business_type: e.target.value })}
          >
            <option value="">Any</option>
            {businessTypes.map((t) => (
              <option key={t} value={t}>
                {humanize(t)}
              </option>
            ))}
          </select>
        </label>
        <div className="ml-auto flex gap-2">
          <button className="btn" disabled={selectedIds.length !== 2} onClick={() => router.push(`/runs/compare?a=${selectedIds[0]}&b=${selectedIds[1]}`)}>
            Compare{selectedIds.length === 2 ? "" : " (pick 2)"}
          </button>
          <button className="btn btn-danger" disabled={!selectedIds.length || busy} onClick={() => remove(selectedIds)}>
            Delete selected{selectedIds.length ? ` (${selectedIds.length})` : ""}
          </button>
        </div>
      </div>

      <ErrorBox error={error} />
      {message && <Notice>{message}</Notice>}

      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th className="w-8">
                <input
                  type="checkbox"
                  aria-label="Select all runs"
                  checked={!!runs?.length && selected.size === runs.length}
                  onChange={(e) => setSelected(e.target.checked ? new Set(runs?.map((r) => r.id)) : new Set())}
                />
              </th>
              <th>Run</th>
              <th>Date</th>
              <th>Zip</th>
              <th>Business type</th>
              <th>Status</th>
              <th className="num">Businesses</th>
              <th className="num">Reviews</th>
              <th className="num">Duration</th>
              <th className="num">Est. cost</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {runs?.map((run) => (
              <tr key={run.id}>
                <td>
                  <input type="checkbox" aria-label={`Select run ${run.id}`} checked={selected.has(run.id)} onChange={() => toggle(run.id)} />
                </td>
                <td>
                  <Link href={`/runs/${run.id}`} className="font-medium text-accent hover:underline">
                    #{run.id}
                  </Link>
                </td>
                <td className="whitespace-nowrap">{formatDate(run.created_at)}</td>
                <td>{run.zipcode}</td>
                <td>{humanize(run.business_type)}</td>
                <td title={run.error ?? undefined}>
                  <StatusBadge status={run.status} />
                </td>
                <td className="num">{run.businesses}</td>
                <td className="num">{run.reviews}</td>
                <td className="num">{formatDuration(run.duration_s)}</td>
                <td className="num">{formatCost(run.cost_usd)}</td>
                <td>
                  <div className="flex justify-end gap-1.5">
                    <Link href={`/runs/${run.id}`} className="btn">
                      Open
                    </Link>
                    <Link href={`/runs/new?from=${run.id}`} className="btn">
                      Duplicate
                    </Link>
                    <button className="btn btn-danger" disabled={busy} onClick={() => remove([run.id])}>
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {runs && !runs.length && (
          <p className="p-6 text-center text-sm text-muted">
            No runs yet. <Link href="/runs/new" className="text-accent hover:underline">Start one</Link>.
          </p>
        )}
        {!runs && !error && <p className="p-6 text-center text-sm text-muted">Loading…</p>}
      </div>
    </div>
  );
}
