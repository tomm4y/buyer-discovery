"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, downloadJson } from "@/lib/api";
import { durationBetween, formatCost, formatDate, formatDuration, humanize } from "@/lib/format";
import type { RunDetail, RunEvent, StageDef, StageName, StageOutput } from "@/lib/types";
import { useRunEvents, useThrottled } from "@/lib/useRunEvents";
import { ErrorBox } from "./ErrorBox";
import { LogConsole } from "./LogConsole";
import { PipelineTracker } from "./PipelineTracker";
import { deleteConfirmText } from "./RunHistory";
import { StagePanel } from "./StagePanel";
import { StatusBadge } from "./StatusBadge";

function pickDefaultStage(run: RunDetail): StageName {
  const running = run.stages.find((s) => s.status === "running");
  if (running) return running.name;
  const failed = run.stages.find((s) => s.status === "failed");
  if (failed) return failed.name;
  const lastDone = [...run.stages].reverse().find((s) => s.status === "done" && s.name !== "export");
  return lastDone?.name ?? "discover";
}

// re-renders once a second while something is running, so durations tick
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export function LiveRun() {
  const params = useParams<{ id: string }>();
  const runId = Number(params.id);
  const router = useRouter();

  const [run, setRun] = useState<RunDetail | null>(null);
  const [defs, setDefs] = useState<StageDef[]>([]);
  // the stage you clicked; until you click one, the panel follows the running stage
  const [clicked, setClicked] = useState<StageName | null>(null);
  const [followRunning, setFollowRunning] = useState(true);
  const [output, setOutput] = useState<{ stage: StageName; data: StageOutput } | null>(null);
  const [businessNames, setBusinessNames] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const loadRun = useCallback(async () => {
    try {
      const detail = await api.run(runId);
      setRun(detail);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [runId]);

  const loadNames = useCallback(async () => {
    try {
      const data = await api.stageOutput(runId, "discover");
      setBusinessNames(Object.fromEntries((data.businesses ?? []).map((b) => [b.place_id, b.name])));
    } catch {
      // names are only a nicety for the log filter
    }
  }, [runId]);

  const autoStage = run ? pickDefaultStage(run) : null;
  const selected: StageName | null = followRunning ? autoStage : clicked ?? autoStage;

  const loadOutput = useCallback(async (stage: StageName | null) => {
    if (!stage) return;
    try {
      const data = await api.stageOutput(runId, stage);
      setOutput({ stage, data });
    } catch (e) {
      setActionError(e);
    }
  }, [runId]);

  const refreshRun = useThrottled(loadRun, 300);
  const refreshOutput = useThrottled(() => loadOutput(selected), 800);
  const refreshNames = useThrottled(loadNames, 1000);

  const onEvent = useCallback(
    (event: RunEvent) => {
      if (event.kind === "stage" || event.kind === "run") {
        refreshRun();
        if (event.stage === "discover" || event.stage === "rank") refreshNames();
      }
      if (event.stage && event.stage === selected) refreshOutput();
    },
    [refreshRun, refreshOutput, refreshNames, selected],
  );
  const { events, connected } = useRunEvents(Number.isFinite(runId) ? runId : null, onEvent);

  useEffect(() => {
    api.stages().then(setDefs, setError);
  }, []);

  useEffect(() => {
    // first load; later loads are triggered by live events
    api.run(runId).then(setRun, setError);
    api.stageOutput(runId, "discover").then(
      (data) => setBusinessNames(Object.fromEntries((data.businesses ?? []).map((b) => [b.place_id, b.name]))),
      () => {},
    );
  }, [runId]);

  useEffect(() => {
    if (!selected) return;
    let current = true;
    api.stageOutput(runId, selected).then(
      (data) => current && setOutput({ stage: selected, data }),
      (e) => current && setActionError(e),
    );
    return () => {
      current = false;
    };
  }, [runId, selected]);

  const now = useNow(!!run?.active);

  async function act(action: () => Promise<unknown>) {
    setActionError(null);
    try {
      await action();
      await loadRun();
    } catch (e) {
      setActionError(e);
    }
  }

  async function deleteRun() {
    if (!run || !window.confirm(deleteConfirmText([run]))) return;
    try {
      await api.deleteRun(run.id);
      router.push("/runs");
    } catch (e) {
      setActionError(e);
    }
  }

  if (error && !run) return <ErrorBox error={error} />;
  if (!run || !selected) return <p className="text-sm text-muted">Loading run #{params.id}…</p>;

  const stage = run.stages.find((s) => s.name === selected)!;
  const def = defs.find((d) => d.name === selected);
  const runDuration = durationBetween(run.started_at, run.finished_at, now);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-semibold">Run #{run.id}</h1>
            <StatusBadge status={run.status} />
          </div>
          <p className="text-sm text-muted">
            {run.zipcode} · {humanize(run.business_type)} · started {formatDate(run.started_at ?? run.created_at)} ·{" "}
            {formatDuration(runDuration)} · est. cost {formatCost(run.cost_usd)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {run.active && (
            <button className="btn btn-danger" onClick={() => act(() => api.cancel(run.id))}>
              Cancel run
            </button>
          )}
          <Link className="btn" href={`/runs/${run.id}/results`}>
            Results
          </Link>
          <Link className="btn" href={`/runs/new?from=${run.id}`}>
            Duplicate
          </Link>
          <button className="btn btn-danger" onClick={deleteRun}>
            Delete run
          </button>
        </div>
      </div>

      {run.status === "failed" && run.error && <ErrorBox error={run.error} />}
      <ErrorBox error={actionError} />

      <PipelineTracker
        defs={defs}
        stages={run.stages}
        events={events}
        selected={selected}
        now={now}
        onSelect={(name) => {
          setFollowRunning(false);
          setClicked(name);
        }}
      />

      <div className="card space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-medium">{def?.label ?? selected}</h2>
          <StatusBadge status={stage.status} />
          {!followRunning && run.active && (
            <button className="text-xs text-accent hover:underline" onClick={() => setFollowRunning(true)}>
              Follow the running stage
            </button>
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            {stage.status === "failed" && (
              <button className="btn btn-primary" disabled={run.active} onClick={() => act(() => api.rerun(run.id, selected))}>
                Retry
              </button>
            )}
            <button
              className="btn"
              disabled={run.active || !def?.built}
              title={run.active ? "Wait for the run to finish, or cancel it" : !def?.built ? "Not built yet" : "Runs this stage and every stage after it"}
              onClick={() => act(() => api.rerun(run.id, selected))}
            >
              Re-run from here
            </button>
            <button
              className="btn"
              disabled={!output || output.stage !== selected}
              onClick={() => output && downloadJson(output.data, `run_${run.id}_${selected}.json`)}
            >
              Download output
            </button>
          </div>
        </div>
        <StagePanel
          runId={run.id}
          stage={stage}
          output={output?.stage === selected ? output.data : null}
          settings={run.settings}
          active={run.active}
          onChanged={() => {
            loadRun();
            loadOutput(selected);
          }}
        />
      </div>

      <LogConsole events={events} defs={defs} businessNames={businessNames} connected={connected} />
    </div>
  );
}
