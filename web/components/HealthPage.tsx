"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { humanize } from "@/lib/format";
import type { Health } from "@/lib/types";
import { ErrorBox, Notice } from "./ErrorBox";
import { HealthLights, googleSessionText } from "./HealthStrip";

export function HealthPage() {
  const [health, setHealth] = useState<Health | null>(null);
  const [orphans, setOrphans] = useState<{ total: number; orphans: number; sample: string[] } | null>(null);
  const [busy, setBusy] = useState<"check" | "delete" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    try {
      setHealth(await api.health(true));
    } catch (e) {
      setError(e);
    }
  }, []);

  useEffect(() => {
    api.health(true).then(setHealth, setError);
  }, []);

  async function checkOrphans() {
    setBusy("check");
    setError(null);
    try {
      setOrphans(await api.orphans());
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  async function deleteOrphans() {
    if (!orphans) return;
    const ok = window.confirm(
      `Delete ${orphans.orphans} Pinecone vectors that no run in Postgres knows about?\n\n` +
        "This includes anything uploaded by running embed_reviews.py from the terminal. This can't be undone.",
    );
    if (!ok) return;
    setBusy("delete");
    try {
      const result = await api.deleteOrphans();
      setMessage(`Deleted ${result.deleted_vectors} orphaned vectors.`);
      setOrphans(null);
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  const pinecone = health?.pinecone;
  const tracked = pinecone?.tracked?.reduce((sum, t) => sum + t.vectors, 0) ?? 0;
  const google = health ? googleSessionText(health.google_session) : null;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Health</h1>
      <ErrorBox error={error} />
      {message && <Notice>{message}</Notice>}

      <div className="card space-y-3">
        <h2 className="font-medium">Keys and connections</h2>
        {health ? <HealthLights health={health} /> : <p className="text-sm text-muted">Checking…</p>}
        {health?.postgres.error && <ErrorBox error={health.postgres.error} />}
        {google && !google.ok && (
          <p className="text-sm text-muted">
            Refresh the Google login with <code>venv/bin/python google_auth/login.py</code>: sign in in the window that opens,
            then press Resume in the Playwright inspector.
          </p>
        )}
      </div>

      <div className="card space-y-3">
        <h2 className="font-medium">Pinecone</h2>
        {!pinecone && <p className="text-sm text-muted">Loading index stats…</p>}
        {pinecone && !pinecone.ok && <ErrorBox error={pinecone.error} />}
        {pinecone?.ok && (
          <>
            <p className="text-sm">
              Index <code>{pinecone.index}</code>: <strong>{pinecone.total_vectors}</strong> vectors ({pinecone.dimension}{" "}
              dimensions). {tracked} of them belong to runs in Postgres.
              <span className="label"> Pinecone&apos;s count can lag a few seconds behind recent writes.</span>
            </p>
            <table className="table max-w-xl">
              <thead>
                <tr>
                  <th>Zip</th>
                  <th>Business type</th>
                  <th className="num">Vectors</th>
                </tr>
              </thead>
              <tbody>
                {pinecone.tracked?.map((t) => (
                  <tr key={`${t.zipcode}-${t.business_type}`}>
                    <td>{t.zipcode}</td>
                    <td>{humanize(t.business_type)}</td>
                    <td className="num">{t.vectors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        <div className="space-y-2 border-t border-border pt-3">
          <h3 className="text-sm font-medium">Orphaned vectors</h3>
          <p className="label">Vectors in Pinecone that don&apos;t belong to any run here, such as ones from deleted runs or from running embed_reviews.py in the terminal.</p>
          <div className="flex gap-2">
            <button className="btn" disabled={!!busy} onClick={checkOrphans}>
              {busy === "check" ? "Checking…" : "Check for orphaned vectors"}
            </button>
            {orphans && orphans.orphans > 0 && (
              <button className="btn btn-danger" disabled={!!busy} onClick={deleteOrphans}>
                {busy === "delete" ? "Deleting…" : `Delete ${orphans.orphans} orphaned vectors`}
              </button>
            )}
          </div>
          {orphans && (
            <p className="text-sm">
              {orphans.orphans} of {orphans.total} vectors are orphaned.
              {orphans.sample.length > 0 && <span className="text-muted"> Examples: {orphans.sample.slice(0, 5).join(", ")}</span>}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
