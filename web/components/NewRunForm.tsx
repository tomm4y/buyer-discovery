"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { formatNumber, humanize } from "@/lib/format";
import type { PreviewBusiness, RunSummary, StageDef, StageName } from "@/lib/types";
import { ErrorBox, Notice } from "./ErrorBox";
import { HealthStrip } from "./HealthStrip";

// stages "Reuse data from run" copies instead of running
const REUSED: StageName[] = ["discover", "rank", "scrape", "clean"];

interface FormState {
  zipcode: string;
  business_type: string;
  radius: number;
  top_percent: number;
  max_businesses: number;
  max_concurrent: number;
  min_text_len: number;
  show_browser: boolean;
  stages: StageName[];
  reuse_run_id: number | null;
}

const DEFAULTS: FormState = {
  zipcode: "",
  business_type: "",
  radius: 10000,
  top_percent: 25,
  max_businesses: 0,
  max_concurrent: 5,
  min_text_len: 20,
  show_browser: false,
  stages: [],
  reuse_run_id: null,
};

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="label">{hint}</span>}
    </label>
  );
}

export function NewRunForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const duplicateOf = searchParams.get("from");

  const [form, setForm] = useState<FormState>(DEFAULTS);
  const [stageDefs, setStageDefs] = useState<StageDef[]>([]);
  const [businessTypes, setBusinessTypes] = useState<string[]>([]);
  const [pastRuns, setPastRuns] = useState<RunSummary[]>([]);
  const [preview, setPreview] = useState<{ key: string; businesses: PreviewBusiness[] } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<"preview" | "run" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [duplicateNote, setDuplicateNote] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.stages(), api.businessTypes(), api.runs()]).then(([stages, types, runs]) => {
      setStageDefs(stages);
      setBusinessTypes(types);
      setPastRuns(runs.filter((r) => r.reviews > 0 && !r.active));
      setForm((f) => (f.stages.length ? f : { ...f, stages: stages.filter((s) => s.built).map((s) => s.name) }));
    }, setError);
  }, []);

  // "Duplicate" from Run History opens this page with ?from=<run id>: copy that run's settings
  useEffect(() => {
    if (!duplicateOf) return;
    api.run(Number(duplicateOf)).then((run) => {
      const s = run.settings;
      setForm({
        zipcode: s.zipcode,
        business_type: s.business_type,
        radius: s.radius ?? DEFAULTS.radius,
        top_percent: s.top_percent ?? DEFAULTS.top_percent,
        max_businesses: s.max_businesses ?? DEFAULTS.max_businesses,
        max_concurrent: s.max_concurrent ?? DEFAULTS.max_concurrent,
        min_text_len: s.min_text_len ?? DEFAULTS.min_text_len,
        show_browser: s.show_browser ?? false,
        stages: s.stages,
        reuse_run_id: s.reuse_run_id ?? null,
      });
      setDuplicateNote(`Settings copied from run #${run.id}.`);
    }, setError);
  }, [duplicateOf]);

  const reuseRun = pastRuns.find((r) => r.id === form.reuse_run_id) ?? null;
  const zipcode = reuseRun?.zipcode ?? form.zipcode;
  const businessType = reuseRun?.business_type ?? form.business_type;
  const searchKey = JSON.stringify([zipcode, businessType, form.radius, form.top_percent, form.max_businesses]);
  // a preview only counts while the search settings it was made with are unchanged
  const activePreview = preview && preview.key === searchKey && !reuseRun ? preview : null;
  const valid = /^\d{5}$/.test(zipcode) && !!businessType;

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  function toggleStage(name: StageName) {
    setForm((f) => ({
      ...f,
      stages: f.stages.includes(name) ? f.stages.filter((s) => s !== name) : [...f.stages, name],
    }));
  }

  async function runPreview() {
    setBusy("preview");
    setError(null);
    try {
      const result = await api.preview({
        zipcode,
        business_type: businessType,
        radius: form.radius,
        top_percent: form.top_percent,
        max_businesses: form.max_businesses,
      });
      setPreview({ key: searchKey, businesses: result.businesses });
      setPicked(new Set(result.businesses.filter((b) => b.selected).map((b) => b.place_id)));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  async function start() {
    setBusy("run");
    setError(null);
    try {
      const { id } = await api.createRun({
        ...form,
        zipcode,
        business_type: businessType,
        reuse_run_id: form.reuse_run_id,
        preview_businesses: activePreview?.businesses ?? null,
        selected_place_ids: activePreview ? [...picked] : null,
      });
      router.push(`/runs/${id}`);
    } catch (e) {
      setError(e);
      setBusy(null);
    }
  }

  const reusedSet = useMemo(() => new Set(reuseRun ? REUSED : []), [reuseRun]);

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">New run</h1>
      <HealthStrip />
      {duplicateNote && <Notice>{duplicateNote}</Notice>}

      <div className="card space-y-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Zip code" hint={reuseRun ? `From run #${reuseRun.id}` : "5 digits"}>
            <input
              className="input"
              inputMode="numeric"
              placeholder="75080"
              disabled={!!reuseRun}
              value={zipcode}
              onChange={(e) => set("zipcode", e.target.value.replace(/\D/g, "").slice(0, 5))}
            />
          </Field>
          <Field label="Business type" hint={reuseRun ? `From run #${reuseRun.id}` : undefined}>
            <select className="input" disabled={!!reuseRun} value={businessType} onChange={(e) => set("business_type", e.target.value)}>
              <option value="">Choose…</option>
              {businessTypes.map((t) => (
                <option key={t} value={t}>
                  {humanize(t)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Search radius (m)" hint="Around the zip code's center">
            <input className="input" type="number" min={500} max={50000} step={500} value={form.radius} onChange={(e) => set("radius", Number(e.target.value))} />
          </Field>
          <Field label={`Keep top ${form.top_percent}%`} hint="Of businesses, by rating × review count">
            <input type="range" min={5} max={100} step={5} value={form.top_percent} onChange={(e) => set("top_percent", Number(e.target.value))} />
          </Field>
          <Field label="Max businesses" hint="0 = no limit">
            <input className="input" type="number" min={0} value={form.max_businesses} onChange={(e) => set("max_businesses", Number(e.target.value))} />
          </Field>
          <Field label="Max concurrent scrapers" hint="Browser tabs at once">
            <input className="input" type="number" min={1} max={10} value={form.max_concurrent} onChange={(e) => set("max_concurrent", Number(e.target.value))} />
          </Field>
          <Field label="Min review length" hint="Shorter reviews are skipped">
            <input className="input" type="number" min={0} value={form.min_text_len} onChange={(e) => set("min_text_len", Number(e.target.value))} />
          </Field>
          <Field label="Show browser" hint="Watch the scraper work (for debugging)">
            <input type="checkbox" className="h-4 w-4" checked={form.show_browser} onChange={(e) => set("show_browser", e.target.checked)} />
          </Field>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <Field label="Reuse data from run" hint="Skips Discover → Clean and starts from that run's saved reviews">
            <select
              className="input"
              value={form.reuse_run_id ?? ""}
              onChange={(e) => set("reuse_run_id", e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">None (scrape fresh data)</option>
              {pastRuns.map((r) => (
                <option key={r.id} value={r.id}>
                  #{r.id} · {r.zipcode} · {humanize(r.business_type)} · {r.reviews} reviews
                </option>
              ))}
            </select>
          </Field>
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">Stages to run</span>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {stageDefs.map((s) => (
                <label key={s.name} className={`inline-flex items-center gap-1.5 text-sm ${!s.built || reusedSet.has(s.name) ? "text-muted" : ""}`}>
                  <input
                    type="checkbox"
                    disabled={!s.built || reusedSet.has(s.name)}
                    checked={s.built && (reusedSet.has(s.name) || form.stages.includes(s.name))}
                    onChange={() => toggleStage(s.name)}
                  />
                  {s.label}
                  {!s.built && " (not built yet)"}
                  {reusedSet.has(s.name) && " (reused)"}
                </label>
              ))}
            </div>
          </div>
        </div>

        <ErrorBox error={error} />

        <div className="flex flex-wrap items-center gap-3">
          <button className="btn" disabled={!valid || !!busy || !!reuseRun} onClick={runPreview}>
            {busy === "preview" ? "Searching Google…" : "Preview businesses"}
          </button>
          <button className="btn btn-primary" disabled={!valid || !!busy || (!!activePreview && picked.size === 0)} onClick={start}>
            {busy === "run" ? "Starting…" : activePreview ? `Run pipeline on ${picked.size} businesses` : "Run pipeline"}
          </button>
          {!valid && <span className="label">Enter a 5-digit zip code and a business type.</span>}
        </div>
      </div>

      {activePreview && (
        <div className="card space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="font-medium">
              {activePreview.businesses.length} businesses found · {picked.size} picked
            </h2>
            <span className="label">Ticked by default: the top {form.top_percent}%{form.max_businesses ? `, capped at ${form.max_businesses}` : ""}. Untick any to skip them.</span>
          </div>
          <div className="max-h-[420px] overflow-y-auto">
            <table className="table">
              <thead>
                <tr>
                  <th className="w-8" />
                  <th className="num">Rank</th>
                  <th>Name</th>
                  <th className="num">Rating</th>
                  <th className="num">Reviews</th>
                  <th className="num">Score</th>
                </tr>
              </thead>
              <tbody>
                {activePreview.businesses.map((b) => (
                  <tr key={b.place_id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Scrape ${b.name}`}
                        checked={picked.has(b.place_id)}
                        onChange={() =>
                          setPicked((prev) => {
                            const next = new Set(prev);
                            if (next.has(b.place_id)) next.delete(b.place_id);
                            else next.add(b.place_id);
                            return next;
                          })
                        }
                      />
                    </td>
                    <td className="num">{b.rank}</td>
                    <td>{b.name}</td>
                    <td className="num">{b.rating || "—"}</td>
                    <td className="num">{b.review_count}</td>
                    <td className="num">{formatNumber(b.score, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
