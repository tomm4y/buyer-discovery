"use client";

import { Fragment, useState } from "react";
import { api, exportCsvUrl } from "@/lib/api";
import { formatNumber, humanize } from "@/lib/format";
import type { Business, RunSettings, Stage, StageOutput } from "@/lib/types";
import { ClusterScatter, clusterName } from "./charts/ClusterScatter";
import { SilhouetteChart } from "./charts/SilhouetteChart";
import { ErrorBox, Notice } from "./ErrorBox";
import { StatusBadge } from "./StatusBadge";

interface Props {
  runId: number;
  stage: Stage;
  output: StageOutput | null;
  settings: RunSettings;
  active: boolean;
  onChanged: () => void;
}

function MetaList({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-sm">
      {items.map(([label, value]) => (
        <Fragment key={label}>
          <dt className="text-muted">{label}</dt>
          <dd>{value ?? "—"}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

function RemoveBusinessButton({ runId, business, active, onChanged }: { runId: number; business: Business; active: boolean; onChanged: () => void }) {
  const [error, setError] = useState<unknown>(null);
  async function remove() {
    const ok = window.confirm(
      `Remove ${business.name} from this run?\n\nDeletes its ${business.reviews_saved} reviews and their Pinecone vectors. ` +
        "Cluster, Analyze and Export will need a re-run.",
    );
    if (!ok) return;
    try {
      await api.deleteBusiness(runId, business.place_id);
      onChanged();
    } catch (e) {
      setError(e);
    }
  }
  return (
    <>
      <button className="btn btn-danger" disabled={active} title={active ? "Wait for the run to finish" : undefined} onClick={remove}>
        Remove
      </button>
      {error ? <ErrorBox error={error} className="mt-1" /> : null}
    </>
  );
}

function DiscoverPanel({ businesses }: { businesses: Business[] }) {
  return (
    <table className="table">
      <thead>
        <tr>
          <th>Name</th>
          <th className="num">Rating</th>
          <th className="num">Google reviews</th>
          <th>Types</th>
        </tr>
      </thead>
      <tbody>
        {businesses.map((b) => (
          <tr key={b.place_id}>
            <td>{b.name}</td>
            <td className="num">{b.rating || "—"}</td>
            <td className="num">{b.review_count}</td>
            <td className="text-muted">{b.types.map(humanize).join(", ")}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RankPanel({ businesses, stage, ...rest }: { businesses: Business[]; stage: Stage; runId: number; active: boolean; onChanged: () => void }) {
  const cutoff = stage.meta.cutoff ?? 0;
  const handPicked = !!stage.meta.hand_picked;
  return (
    <div className="space-y-2">
      <p className="label">
        Score = rating × (1 + log₁₀(reviews + 1)) for ratings ≥ 3.5, and rating ÷ (1 + log₁₀(reviews + 1)) below that.
        {handPicked ? " The businesses kept were hand-picked in the preview." : ` The top ${stage.meta.top_percent ?? 25}% are kept.`}
      </p>
      <table className="table">
        <thead>
          <tr>
            <th className="num">Rank</th>
            <th>Name</th>
            <th className="num">Rating</th>
            <th className="num">Google reviews</th>
            <th className="num">Score</th>
            <th>Kept</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {businesses.map((b, i) => (
            <Fragment key={b.place_id}>
              {!handPicked && i === cutoff && cutoff > 0 && (
                <tr>
                  <td colSpan={7} className="py-1 text-center text-xs text-muted" style={{ borderBottom: "1.5px dashed var(--muted)" }}>
                    Top {stage.meta.top_percent ?? 25}% cutoff
                  </td>
                </tr>
              )}
              <tr style={{ opacity: b.kept ? 1 : 0.55 }}>
                <td className="num">{b.rank ?? "—"}</td>
                <td>{b.name}</td>
                <td className="num">{b.rating || "—"}</td>
                <td className="num">{b.review_count}</td>
                <td className="num">{b.score != null ? formatNumber(b.score, 2) : "—"}</td>
                <td>{b.kept ? "Yes" : "No"}</td>
                <td>{b.kept && <RemoveBusinessButton business={b} {...rest} />}</td>
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ScrapePanel({ businesses, settings, ...rest }: { businesses: Business[]; settings: RunSettings; runId: number; active: boolean; onChanged: () => void }) {
  const lanes = businesses.filter((b) => b.scrape_status === "scraping");
  const laneCount = settings.max_concurrent ?? 5;
  return (
    <div className="space-y-3">
      <div>
        <div className="label mb-1">Scraping now ({lanes.length} of {laneCount} lanes busy)</div>
        <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${laneCount}, minmax(0, 1fr))` }}>
          {Array.from({ length: laneCount }, (_, i) => lanes[i]).map((b, i) => (
            <div key={i} className="truncate rounded-md border border-border px-2 py-1.5 text-xs" title={b?.name}>
              {b ? (
                <>
                  <span className="animate-running" style={{ color: "var(--accent)" }}>● </span>
                  {b.name}
                  <div className="text-muted">{b.scrape_processed ?? 0} cards read</div>
                </>
              ) : (
                <span className="text-muted">Idle</span>
              )}
            </div>
          ))}
        </div>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Business</th>
            <th>Status</th>
            <th className="num">Cards read</th>
            <th className="num">Kept</th>
            <th className="num">Skipped</th>
            <th>Why it stopped</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {businesses.map((b) => (
            <tr key={b.place_id}>
              <td>{b.name}</td>
              <td>{b.scrape_status ? <StatusBadge status={b.scrape_status === "scraping" ? "running" : b.scrape_status} /> : "—"}</td>
              <td className="num">{b.scrape_processed ?? "—"}</td>
              <td className="num">{b.scrape_kept ?? "—"}</td>
              <td className="num">{b.scrape_skipped ?? "—"}</td>
              <td className="text-muted">{b.scrape_error ?? b.scrape_stop_reason ?? ""}</td>
              <td>
                <RemoveBusinessButton business={b} {...rest} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CleanPanel({ output }: { output: StageOutput }) {
  const [changedOnly, setChangedOnly] = useState(true);
  const [limit, setLimit] = useState(40);
  const reviews = (output.reviews ?? []).filter((r) => !changedOnly || r.changed);
  return (
    <div className="space-y-2">
      <label className="inline-flex items-center gap-1.5 text-sm">
        <input type="checkbox" checked={changedOnly} onChange={(e) => setChangedOnly(e.target.checked)} />
        Only reviews the cleaner changed ({(output.reviews ?? []).filter((r) => r.changed).length} of {output.reviews?.length ?? 0})
      </label>
      <table className="table">
        <thead>
          <tr>
            <th>Business</th>
            <th>Before</th>
            <th>After</th>
          </tr>
        </thead>
        <tbody>
          {reviews.slice(0, limit).map((r) => (
            <tr key={r.id}>
              <td className="whitespace-nowrap text-muted">{r.business}</td>
              <td className="whitespace-pre-wrap">{r.raw_text}</td>
              <td className="whitespace-pre-wrap">{r.cleaned_text ?? <span className="text-muted">not cleaned</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {reviews.length > limit && (
        <button className="btn" onClick={() => setLimit(limit + 100)}>
          Show more ({reviews.length - limit} left)
        </button>
      )}
    </div>
  );
}

function ClusterPanel({ stage, output }: { stage: Stage; output: StageOutput }) {
  const clusters = output.clusters ?? [];
  return (
    <div className="space-y-5">
      {stage.meta.scores && (
        <section>
          <h3 className="mb-1 text-sm font-medium">Silhouette score by number of clusters (k)</h3>
          <p className="label mb-2">
            From −1 to 1: how cleanly the reviews split into k groups. The highest k wins. Scores under about 0.25 mean
            there&apos;s no real grouping, which is expected when raw reviews mix several complaints.
          </p>
          <SilhouetteChart scores={stage.meta.scores} chosenK={stage.meta.k} />
        </section>
      )}
      <section>
        <h3 className="mb-2 text-sm font-medium">Reviews by cluster</h3>
        <ClusterScatter points={output.points ?? []} clusters={clusters} />
      </section>
      <section>
        <h3 className="mb-2 text-sm font-medium">Clusters</h3>
        <div className="grid gap-3 md:grid-cols-2">
          {clusters.map((c) => (
            <div key={c.index} className="rounded-md border border-border p-3">
              <div className="text-sm font-medium">
                {clusterName(c.index, c.label)} <span className="font-normal text-muted">· {c.size} reviews</span>
              </div>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-xs">
                {c.samples.map((text, i) => (
                  <li key={i}>{text.length > 200 ? `${text.slice(0, 200)}…` : text}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function StagePanel({ runId, stage, output, settings, active, onChanged }: Props) {
  const meta = stage.meta;
  const businesses = output?.businesses ?? [];
  const common = { runId, active, onChanged };

  let body: React.ReactNode = null;
  if (stage.name === "extract" || stage.name === "analyze") {
    body = (
      <Notice>
        {stage.name === "extract"
          ? "Not built yet. This stage will have Claude pull each review's individual complaints, so they can be clustered instead of whole reviews. Each review will show on the left with its complaints on the right."
          : "Not built yet. This stage will have Claude write a recommendation for each business."}
      </Notice>
    );
  } else if (!output) {
    body = <p className="text-sm text-muted">Loading…</p>;
  } else if (stage.name === "discover") {
    body = businesses.length ? <DiscoverPanel businesses={businesses} /> : null;
  } else if (stage.name === "rank") {
    body = businesses.length ? <RankPanel businesses={businesses} stage={stage} {...common} /> : null;
  } else if (stage.name === "scrape") {
    body = businesses.length ? <ScrapePanel businesses={businesses} settings={settings} {...common} /> : null;
  } else if (stage.name === "clean") {
    body = output.reviews?.length ? <CleanPanel output={output} /> : null;
  } else if (stage.name === "embed" && stage.status === "done") {
    body = (
      <MetaList
        items={[
          ["Model", meta.model],
          ["Dimensions", meta.dimensions],
          ["Vectors", stage.count_out],
          ["Tokens", meta.tokens != null ? formatNumber(meta.tokens) : null],
          ["Estimated cost", meta.cost_usd != null ? `$${meta.cost_usd.toFixed(5)}` : null],
        ]}
      />
    );
  } else if (stage.name === "upsert" && stage.status === "done") {
    body = (
      <MetaList
        items={[
          ["Pinecone index", meta.index],
          ["Vectors written", stage.count_out],
          ["Vector IDs", `${runId}_<review id>`],
          ["Tagged with", meta.tags ? Object.entries(meta.tags).map(([k, v]) => `${k}=${v}`).join(", ") : null],
        ]}
      />
    );
  } else if (stage.name === "cluster") {
    body = output.points?.length ? <ClusterPanel stage={stage} output={output} /> : null;
  } else if (stage.name === "export") {
    body = output.rows?.length ? (
      <div className="space-y-2">
        <a className="btn btn-primary" href={exportCsvUrl(runId)}>
          Download CSV
        </a>
        <table className="table">
          <thead>
            <tr>
              <th>business_name</th>
              <th className="num">rating</th>
              <th className="num">negative_reviews</th>
              <th>top_complaints</th>
              <th>ai_recommendation</th>
            </tr>
          </thead>
          <tbody>
            {output.rows.map((row) => (
              <tr key={row.business_name}>
                <td>{row.business_name}</td>
                <td className="num">{row.rating}</td>
                <td className="num">{row.negative_reviews}</td>
                <td className="text-muted">{row.top_complaints || "empty until Extract complaints is built"}</td>
                <td className="text-muted">{row.ai_recommendation || "empty until Analyze is built"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : null;
  }

  return (
    <div className="space-y-3">
      {stage.status === "skipped" && meta.note && <Notice>{meta.note}</Notice>}
      {stage.status === "stale" && <Notice tone="warn">Something this stage used was deleted. Re-run it to update its output.</Notice>}
      {stage.status === "failed" && stage.error && (
        <details open className="rounded-md border p-2 text-xs" style={{ borderColor: "var(--status-critical)" }}>
          <summary className="cursor-pointer text-sm">
            <span style={{ color: "var(--status-critical)", fontWeight: 700 }}>✕ </span>
            This stage failed. Traceback:
          </summary>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono">{stage.error}</pre>
        </details>
      )}
      {body ?? (stage.status === "waiting" || stage.status === "running" ? (
        <p className="text-sm text-muted">{stage.status === "running" ? "Working…" : "Hasn't run yet."}</p>
      ) : (
        <p className="text-sm text-muted">No output.</p>
      ))}
    </div>
  );
}
