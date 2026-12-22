"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Health } from "@/lib/types";
import { ErrorBox } from "./ErrorBox";

// how old a saved Google login can get before we warn that it may have expired
export const GOOGLE_SESSION_WARN_DAYS = 30;

function Light({ ok, label, detail }: { ok: boolean; label: string; detail?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm" title={detail}>
      <span aria-hidden style={{ color: ok ? "var(--status-good)" : "var(--status-critical)", fontWeight: 700 }}>
        {ok ? "✓" : "✕"}
      </span>
      {label}
      {detail && <span className="text-muted">({detail})</span>}
    </span>
  );
}

export function googleSessionText(session: Health["google_session"]): { ok: boolean; text: string } {
  if (!session.exists) return { ok: false, text: "missing" };
  const days = Math.round(session.age_days ?? 0);
  return { ok: days <= GOOGLE_SESSION_WARN_DAYS, text: `${days} days old` };
}

/** Which API keys are set and whether the saved Google login exists (values never leave the backend). */
export function HealthLights({ health }: { health: Health }) {
  const google = googleSessionText(health.google_session);
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      <Light ok={health.keys.google} label="Google key" />
      <Light ok={health.keys.openai} label="OpenAI key" />
      <Light ok={health.keys.pinecone} label="Pinecone key" />
      <Light ok={health.keys.anthropic} label="Anthropic key" />
      <Light ok={health.postgres.ok} label="Postgres" />
      <Light ok={google.ok} label="Google session" detail={google.text} />
    </div>
  );
}

export function HealthStrip() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    api.health().then(setHealth, setError);
  }, []);

  if (error) return <ErrorBox error={error} />;
  if (!health) return <div className="card text-sm text-muted">Checking keys…</div>;
  const google = googleSessionText(health.google_session);
  return (
    <div className="card space-y-2">
      <HealthLights health={health} />
      {!google.ok && (
        <p className="text-sm">
          <span style={{ color: "var(--status-warning)", fontWeight: 700 }}>! </span>
          {health.google_session.exists
            ? "Your saved Google login is over a month old and may have expired, so scraping could get Google's limited view. "
            : "No saved Google login, so scraping will get Google's limited view. "}
          Refresh it with <code>venv/bin/python google_auth/login.py</code>, sign in, then press Resume in the Playwright window.
        </p>
      )}
    </div>
  );
}
