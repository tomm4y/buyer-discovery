// Thin typed wrapper around the FastAPI backend. Every page talks to the backend through these.
import type {
  DeleteResult,
  Health,
  PreviewBusiness,
  Results,
  RunDetail,
  RunSettings,
  RunSummary,
  SimilarMatch,
  StageDef,
  StageName,
  StageOutput,
} from "./types";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// FastAPI errors are either {"detail": "text"} or {"detail": [{loc, msg}, ...]} for validation
function errorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === "object" && "detail" in body) {
    const detail = (body as { detail: unknown }).detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      return detail
        .map((d: { loc?: (string | number)[]; msg?: string }) => `${(d.loc ?? []).slice(1).join(".")}: ${d.msg}`)
        .join("; ");
    }
  }
  return fallback;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, `Can't reach the backend at ${API_URL}. Is it running? (./dev.sh starts it)`);
  }
  const body = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
  if (!response.ok) throw new ApiError(response.status, errorMessage(body, `${response.status} ${response.statusText}`));
  return body as T;
}

const post = <T>(path: string, body?: unknown) =>
  request<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

export type RunCreate = Omit<RunSettings, "reuse_run_id"> & { reuse_run_id?: number | null };

export const api = {
  stages: () => request<StageDef[]>("/stages"),
  businessTypes: () => request<string[]>("/business-types"),
  health: (pinecone = false) => request<Health>(`/health${pinecone ? "?pinecone=true" : ""}`),

  preview: (body: Pick<RunSettings, "zipcode" | "business_type" | "radius" | "top_percent" | "max_businesses">) =>
    post<{ businesses: PreviewBusiness[]; cutoff: number }>("/runs/preview", body),
  createRun: (body: RunCreate) => post<{ id: number }>("/runs", body),

  runs: (filters: { status?: string; zipcode?: string; business_type?: string } = {}) => {
    const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]);
    return request<RunSummary[]>(`/runs${query.size ? `?${query}` : ""}`);
  },
  run: (id: number) => request<RunDetail>(`/runs/${id}`),
  stageOutput: (id: number, stage: StageName) => request<StageOutput>(`/runs/${id}/stages/${stage}/output`),
  results: (id: number) => request<Results>(`/runs/${id}/results`),

  cancel: (id: number) => post<{ cancelled: boolean }>(`/runs/${id}/cancel`),
  rerun: (id: number, stage: StageName) => post<{ started: string }>(`/runs/${id}/stages/${stage}/rerun`),

  deleteRun: (id: number) => request<DeleteResult>(`/runs/${id}`, { method: "DELETE" }),
  bulkDelete: (ids: number[]) => post<DeleteResult>("/runs/bulk-delete", { ids }),
  deleteBusiness: (id: number, placeId: string) =>
    request<DeleteResult>(`/runs/${id}/businesses/${encodeURIComponent(placeId)}`, { method: "DELETE" }),
  deleteReview: (reviewId: number) => request<DeleteResult>(`/reviews/${reviewId}`, { method: "DELETE" }),

  similar: (reviewId: number, scope: "run" | "all" = "run") =>
    post<{ matches: SimilarMatch[] }>("/search/similar", { review_id: reviewId, scope }),

  orphans: () => request<{ total: number; orphans: number; sample: string[] }>("/pinecone/orphans"),
  deleteOrphans: () => post<{ deleted_vectors: number }>("/pinecone/delete-orphans"),
};

export const eventsUrl = (id: number) => `${API_URL}/runs/${id}/events`;
export const exportCsvUrl = (id: number) => `${API_URL}/runs/${id}/export.csv`;

// saves any JSON value as a file download
export function downloadJson(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
