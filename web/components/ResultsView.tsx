"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, exportCsvUrl } from "@/lib/api";
import { formatNumber, humanize } from "@/lib/format";
import type { ResultReview, Results, RunDetail, SimilarMatch } from "@/lib/types";
import { CategoryBars } from "./charts/CategoryBars";
import { Heatmap } from "./charts/Heatmap";
import { ErrorBox, Notice } from "./ErrorBox";

function StatTile({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="card">
      <div className="label">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
    </div>
  );
}

function ReviewRow({ review, onDeleted }: { review: ResultReview; onDeleted: () => void }) {
  const [matches, setMatches] = useState<SimilarMatch[] | null>(null);
  const [scope, setScope] = useState<"run" | "all">("run");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [expanded, setExpanded] = useState(false);
  const long = review.text.length > 400;

  async function findSimilar(nextScope: "run" | "all") {
    setScope(nextScope);
    setBusy(true);
    setError(null);
    try {
      setMatches((await api.similar(review.id, nextScope)).matches);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm("Delete this review and its Pinecone vector? Cluster, Analyze and Export will need a re-run.")) return;
    try {
      await api.deleteReview(review.id);
      onDeleted();
    } catch (e) {
      setError(e);
    }
  }

  return (
    <li className="border-b border-border py-3 last:border-b-0">
      <div className="flex gap-3">
        <div className="flex-1 space-y-1">
          <div className="text-xs text-muted">
            {review.business}
            {review.rating != null && ` · ${review.rating}★`}
            {review.categories.length > 0 && ` · ${review.categories.join(", ")}`}
          </div>
          <p className={`text-sm ${long && !expanded ? "line-clamp-4" : ""}`}>{review.text}</p>
          {long && (
            <button className="text-xs text-accent hover:underline" onClick={() => setExpanded(!expanded)}>
              {expanded ? "Show less" : "Show full review"}
            </button>
          )}
        </div>
        <div className="flex shrink-0 flex-col gap-1.5">
          <button
            className="btn"
            disabled={!review.in_pinecone || busy}
            title={review.in_pinecone ? "Nearest reviews in Pinecone" : "Run Embed and Upsert first"}
            onClick={() => findSimilar(scope)}
          >
            {busy ? "Searching…" : "Find similar"}
          </button>
          <button className="btn btn-danger" onClick={remove}>
            Delete review
          </button>
        </div>
      </div>
      <ErrorBox error={error} className="mt-2" />
      {matches && (
        <div className="mt-2 rounded-md border border-border p-2">
          <div className="mb-1 flex items-center gap-3 text-xs">
            <span className="font-medium">Most similar reviews</span>
            <label className="inline-flex items-center gap-1">
              <input type="radio" checked={scope === "run"} onChange={() => findSimilar("run")} /> this run
            </label>
            <label className="inline-flex items-center gap-1">
              <input type="radio" checked={scope === "all"} onChange={() => findSimilar("all")} /> whole index
            </label>
            <button className="ml-auto text-muted hover:text-foreground" onClick={() => setMatches(null)}>
              Close
            </button>
          </div>
          <ol className="space-y-1.5 text-xs">
            {matches.map((m) => (
              <li key={m.id} className="flex gap-2">
                <span className="w-12 shrink-0 font-semibold tabular-nums">{m.score.toFixed(3)}</span>
                <span>
                  <span className="text-muted">
                    {m.business}
                    {m.run_id != null && ` · run #${m.run_id}`} ·{" "}
                  </span>
                  {m.text.length > 240 ? `${m.text.slice(0, 240)}…` : m.text}
                </span>
              </li>
            ))}
            {!matches.length && <li className="text-muted">No matches.</li>}
          </ol>
        </div>
      )}
    </li>
  );
}

function ReviewExplorer({ reviews, onChanged }: { reviews: ResultReview[]; onChanged: () => void }) {
  const [query, setQuery] = useState("");
  const [business, setBusiness] = useState("");
  const [category, setCategory] = useState("");
  const [limit, setLimit] = useState(30);
  const businesses = useMemo(() => [...new Set(reviews.map((r) => r.business))].sort(), [reviews]);
  const categories = useMemo(() => [...new Set(reviews.flatMap((r) => r.categories))].sort(), [reviews]);
  const filtered = reviews.filter(
    (r) =>
      (!query || r.text.toLowerCase().includes(query.toLowerCase())) &&
      (!business || r.business === business) &&
      (!category || r.categories.includes(category)),
  );
  return (
    <div className="card space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-medium">Reviews</h2>
        <span className="text-xs text-muted">
          {filtered.length} of {reviews.length}
        </span>
        <input className="input ml-auto w-56 text-sm" placeholder="Search text…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select className="input text-sm" value={business} onChange={(e) => setBusiness(e.target.value)} aria-label="Filter by business">
          <option value="">All businesses</option>
          {businesses.map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
        <select className="input text-sm" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category">
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>
      <ul>
        {filtered.slice(0, limit).map((r) => (
          <ReviewRow key={r.id} review={r} onDeleted={onChanged} />
        ))}
      </ul>
      {filtered.length > limit && (
        <button className="btn" onClick={() => setLimit(limit + 50)}>
          Show more ({filtered.length - limit} left)
        </button>
      )}
    </div>
  );
}

export function ResultsView() {
  const params = useParams<{ id: string }>();
  const runId = Number(params.id);
  const [results, setResults] = useState<Results | null>(null);
  const [run, setRun] = useState<RunDetail | null>(null);
  const [error, setError] = useState<unknown>(null);

  const fetchAll = useCallback(() => Promise.all([api.results(runId), api.run(runId)]), [runId]);
  const show = useCallback(([r, detail]: [Results, RunDetail]) => {
    setResults(r);
    setRun(detail);
  }, []);
  const load = () => fetchAll().then(show, setError);

  useEffect(() => {
    fetchAll().then(show, setError);
  }, [fetchAll, show]);

  if (error) return <ErrorBox error={error} />;
  if (!results || !run) return <p className="text-sm text-muted">Loading results…</p>;
  const { stats } = results;
  const stale = run.stages.some((s) => s.status === "stale");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Results · run #{run.id}</h1>
          <p className="text-sm text-muted">
            {run.zipcode} · {humanize(run.business_type)}
          </p>
        </div>
        <div className="flex gap-2">
          <Link className="btn" href={`/runs/${run.id}`}>
            Back to pipeline
          </Link>
          <a className="btn btn-primary" href={exportCsvUrl(run.id)}>
            Export CSV
          </a>
        </div>
      </div>

      {stale && <Notice tone="warn">Reviews or businesses were deleted since clustering ran. Re-run from Cluster on the pipeline page to refresh these numbers.</Notice>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        <StatTile label="Businesses found" value={stats.businesses_found} />
        <StatTile label="Businesses scraped" value={stats.businesses_scraped} />
        <StatTile label="Negative reviews" value={stats.negative_reviews} />
        <StatTile label="Reviews per business" value={formatNumber(stats.avg_per_business, 1)} />
        <StatTile label="Complaints extracted" value={stats.complaints} />
        <StatTile label="Clusters" value={stats.clusters} />
      </div>

      {results.source === "clusters" && (
        <Notice>
          Categories are K-means clusters for now (Cluster 1, Cluster 2…), so they don&apos;t have meaningful names. They become
          real complaint types once the Extract complaints stage is built.
        </Notice>
      )}
      {results.source === null && <Notice>No categories yet. Run the Cluster stage to group the reviews.</Notice>}

      {results.categories.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="card">
            <h2 className="mb-1 font-medium">Share of businesses with each problem</h2>
            <p className="label mb-3">A business counts if at least one of its negative reviews falls in the category.</p>
            <CategoryBars rows={results.categories} totalBusinesses={results.leaderboard.length} />
          </div>
          <div className="card">
            <h2 className="mb-3 font-medium">Businesses × categories</h2>
            <Heatmap categories={results.heatmap.categories} rows={results.heatmap.rows} />
          </div>
        </div>
      )}

      <div className="card overflow-x-auto">
        <h2 className="mb-2 font-medium">Business leaderboard</h2>
        <table className="table">
          <thead>
            <tr>
              <th>Business</th>
              <th className="num">Rating</th>
              <th className="num">Google reviews</th>
              <th className="num">Negative reviews</th>
              <th>Top problems</th>
              <th>AI recommendation</th>
            </tr>
          </thead>
          <tbody>
            {results.leaderboard.map((b) => (
              <tr key={b.place_id}>
                <td>{b.name}</td>
                <td className="num">{b.rating || "—"}</td>
                <td className="num">{b.review_count}</td>
                <td className="num">{b.negative_reviews}</td>
                <td>{b.top_categories.join(", ") || "—"}</td>
                <td className="text-muted">{b.ai_recommendation ?? "Not built yet"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ReviewExplorer reviews={results.reviews} onChanged={load} />
    </div>
  );
}
