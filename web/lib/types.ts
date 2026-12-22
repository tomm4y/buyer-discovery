// Shapes of the JSON the FastAPI backend (api/) returns.

export type RunStatus = "queued" | "running" | "done" | "failed" | "cancelled";
export type StageStatus = "waiting" | "running" | "done" | "failed" | "skipped" | "cancelled" | "stale";

export type StageName =
  | "discover"
  | "rank"
  | "scrape"
  | "clean"
  | "extract"
  | "embed"
  | "upsert"
  | "cluster"
  | "analyze"
  | "export";

export interface StageDef {
  name: StageName;
  label: string;
  built: boolean;
}

export interface SilhouetteScore {
  k: number;
  silhouette: number;
}

export interface StageMeta {
  note?: string;
  reused_from?: number;
  // embed
  model?: string;
  dimensions?: number;
  tokens?: number;
  cost_usd?: number;
  // upsert
  index?: string;
  tags?: Record<string, string | number>;
  // rank
  cutoff?: number;
  top_percent?: number;
  max_businesses?: number;
  hand_picked?: boolean;
  // scrape
  businesses_failed?: number;
  // cluster
  k?: number;
  silhouette?: number;
  scores?: SilhouetteScore[];
  // export / clean / discover
  rows?: number;
  changed?: number;
  source?: string;
  [key: string]: unknown;
}

export interface Stage {
  name: StageName;
  position: number;
  status: StageStatus;
  started_at: string | null;
  finished_at: string | null;
  count_in: number | null;
  count_out: number | null;
  meta: StageMeta;
  error: string | null;
}

export interface RunSummary {
  id: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  zipcode: string;
  business_type: string;
  status: RunStatus;
  error: string | null;
  businesses_found: number;
  businesses: number;
  reviews: number;
  vectors: number;
  duration_s: number | null;
  cost_usd: number;
  active: boolean;
}

export interface RunSettings {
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
  preview_businesses?: PreviewBusiness[] | null;
  selected_place_ids?: string[] | null;
}

export interface RunDetail extends RunSummary {
  settings: RunSettings;
  stages: Stage[];
}

export interface RunEvent {
  id: number;
  run_id: number;
  stage: StageName | null;
  place_id: string | null;
  kind: "log" | "stage" | "run" | "business";
  level: "info" | "warn" | "error";
  message: string;
  data: Record<string, unknown>;
  created_at: string;
}

export interface Business {
  place_id: string;
  name: string;
  rating: number;
  review_count: number;
  types: string[];
  score: number | null;
  rank: number | null;
  kept: boolean;
  scrape_status: "waiting" | "scraping" | "done" | "failed" | null;
  scrape_processed: number | null;
  scrape_kept: number | null;
  scrape_skipped: number | null;
  scrape_stop_reason: string | null;
  scrape_error: string | null;
  reviews_saved: number;
}

export interface CleanReview {
  id: number;
  place_id: string;
  business: string;
  rating: number | null;
  raw_text: string;
  cleaned_text: string | null;
  changed: boolean;
}

export interface ClusterPoint {
  review_id: number;
  cluster: number;
  x: number;
  y: number;
  text: string;
  business: string;
}

export interface ClusterInfo {
  index: number;
  label: string | null;
  size: number;
  samples: string[];
}

export interface ExportRow {
  business_name: string;
  rating: number;
  negative_reviews: number;
  top_complaints: string;
  ai_recommendation: string;
}

export interface StageOutput {
  stage: Stage | null;
  businesses?: Business[];
  reviews?: CleanReview[];
  complaints?: { review_id: number; text: string; category: string | null }[];
  points?: ClusterPoint[];
  clusters?: ClusterInfo[];
  rows?: ExportRow[];
}

export interface PreviewBusiness {
  place_id: string;
  name: string;
  rating: number;
  review_count: number;
  types: string[];
  score: number;
  rank: number;
  selected: boolean;
}

export interface Health {
  keys: Record<"google" | "openai" | "pinecone" | "anthropic", boolean>;
  google_session: { exists: boolean; age_days: number | null };
  postgres: { ok: boolean; error: string | null };
  pinecone?: {
    ok: boolean;
    error: string | null;
    index?: string;
    total_vectors?: number;
    dimension?: number;
    tracked?: { zipcode: string; business_type: string; vectors: number }[];
  };
}

export interface CategoryRow {
  category: string;
  businesses: number;
  share: number;
  reviews: number;
}

export interface ResultReview {
  id: number;
  business: string;
  rating: number | null;
  text: string;
  categories: string[];
  cluster: number | null;
  embedded: boolean;
  in_pinecone: boolean;
}

export interface Results {
  source: "complaints" | "clusters" | null;
  stats: {
    businesses_found: number;
    businesses_scraped: number;
    negative_reviews: number;
    avg_per_business: number;
    complaints: number;
    clusters: number;
  };
  categories: CategoryRow[];
  heatmap: { categories: string[]; rows: { business: string; place_id: string; counts: number[] }[] };
  leaderboard: {
    place_id: string;
    name: string;
    rating: number;
    review_count: number;
    negative_reviews: number;
    top_categories: string[];
    ai_recommendation: string | null;
  }[];
  reviews: ResultReview[];
}

export interface SimilarMatch {
  id: string;
  score: number;
  text: string;
  business: string;
  run_id: number | null;
}

export interface DeleteResult {
  deleted_runs?: number;
  deleted_reviews: number;
  deleted_vectors: number;
  warning?: string | null;
}
