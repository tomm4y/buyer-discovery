"""Runs the pipeline stage by stage for one run, saving each stage's output to Postgres
so any stage can be re-run later from what the stage before it stored."""

import asyncio
import traceback
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable

from sqlalchemy import delete, select, update

import cluster_reviews
import embed_reviews
from clean_reviews import clean_text
from discover import discover, score_business
from scraper import Scraper

from .db import session_scope
from .events import record_event
from .models import Business, Cluster, Review, Run, Stage

# (name, label shown in the UI, built yet?)
STAGE_DEFS: list[tuple[str, str, bool]] = [
    ("discover", "Discover", True),
    ("rank", "Rank", True),
    ("scrape", "Scrape", True),
    ("clean", "Clean", True),
    ("extract", "Extract complaints", False),
    ("embed", "Embed", True),
    ("upsert", "Upsert", True),
    ("cluster", "Cluster", True),
    ("analyze", "Analyze", False),
    ("export", "Export", True),
]
STAGES = [name for name, _, _ in STAGE_DEFS]
BUILT_STAGES = [name for name, _, built in STAGE_DEFS if built]
# stages whose output summarizes every review, so they go stale when a review or business is deleted
AGGREGATE_STAGES = ["cluster", "analyze", "export"]
# stages that "Reuse data from run" copies instead of running
REUSED_STAGES = ["discover", "rank", "scrape", "clean"]
MIN_REVIEWS_TO_CLUSTER = 4


def now() -> datetime:
    return datetime.now(timezone.utc)


class StageSkipped(Exception):
    """Raised by a stage that has nothing to do (for example, no reviews to embed)."""


@dataclass
class StageResult:
    count_in: int | None = None
    count_out: int | None = None
    meta: dict[str, Any] | None = None


@dataclass
class RunContext:
    run_id: int
    zipcode: str
    business_type: str
    settings: dict[str, Any]

    def log(self, stage: str, message: str, *, level: str = "info", place_id: str | None = None,
            data: dict | None = None, kind: str = "log") -> None:
        record_event(self.run_id, kind, message, stage=stage, place_id=place_id, level=level, data=data)


# ---------------------------------------------------------------- Pinecone helpers

def delete_review_vectors(review_filter) -> int:
    """Deletes the Pinecone vectors of the reviews matching `review_filter` (a SQLAlchemy condition)."""
    with session_scope() as session:
        ids = session.scalars(
            select(Review.pinecone_id).where(review_filter, Review.pinecone_id.is_not(None))
        ).all()
    if ids:
        embed_reviews.delete_vectors(list(ids))
    return len(ids)


# ---------------------------------------------------------------- stages

async def stage_discover(ctx: RunContext) -> StageResult:
    s = ctx.settings
    preview = s.get("preview_businesses")
    if preview:
        businesses = preview
        ctx.log("discover", f"Using the {len(businesses)} businesses from the preview (no new Google call)")
        source = "preview"
    else:
        businesses = await asyncio.to_thread(
            discover, ctx.zipcode, ctx.business_type, int(s.get("radius", 10000)),
            lambda message: ctx.log("discover", message),
        )
        source = "google"

    await asyncio.to_thread(delete_review_vectors, Review.run_id == ctx.run_id)
    with session_scope() as session:
        session.execute(delete(Business).where(Business.run_id == ctx.run_id))
        seen = set()
        for b in businesses:
            if b["place_id"] in seen:
                continue
            seen.add(b["place_id"])
            session.add(Business(
                run_id=ctx.run_id, place_id=b["place_id"], name=b.get("name") or "",
                rating=b.get("rating") or 0, review_count=b.get("review_count") or 0,
                types=b.get("types") or [],
            ))
    return StageResult(count_in=None, count_out=len(seen), meta={"source": source, "radius": s.get("radius", 10000)})


async def stage_rank(ctx: RunContext) -> StageResult:
    s = ctx.settings
    top_percent = float(s.get("top_percent", 25))
    max_businesses = int(s.get("max_businesses", 0) or 0)
    selected = set(s.get("selected_place_ids") or [])

    with session_scope() as session:
        rows = session.scalars(select(Business).where(Business.run_id == ctx.run_id)).all()
        if not rows:
            raise StageSkipped("No businesses to rank")
        for row in rows:
            row.score = score_business({"rating": row.rating, "review_count": row.review_count})
        ordered = sorted(rows, key=lambda r: r.score, reverse=True)
        cutoff = -(-len(ordered) * top_percent // 100)  # ceil, like filter_top_25()
        cutoff = int(cutoff)
        for position, row in enumerate(ordered):
            row.rank = position + 1
            if selected:
                row.kept = row.place_id in selected
            else:
                row.kept = position < cutoff and (max_businesses <= 0 or position < max_businesses)
        kept = sum(1 for r in rows if r.kept)

    how = "hand-picked in the preview" if selected else f"top {top_percent:g}%" + (
        f", capped at {max_businesses}" if max_businesses > 0 else "")
    ctx.log("rank", f"Kept {kept} of {len(rows)} businesses ({how})")
    return StageResult(count_in=len(rows), count_out=kept,
                       meta={"top_percent": top_percent, "cutoff": cutoff, "max_businesses": max_businesses,
                             "hand_picked": bool(selected)})


async def stage_scrape(ctx: RunContext) -> StageResult:
    s = ctx.settings
    await asyncio.to_thread(delete_review_vectors, Review.run_id == ctx.run_id)
    with session_scope() as session:
        session.execute(delete(Review).where(Review.run_id == ctx.run_id))
        session.execute(
            update(Business).where(Business.run_id == ctx.run_id).values(
                scrape_status=None, scrape_processed=None, scrape_kept=None, scrape_skipped=None,
                scrape_stop_reason=None, scrape_error=None)
        )
        session.execute(
            update(Business).where(Business.run_id == ctx.run_id, Business.kept.is_(True)).values(scrape_status="waiting")
        )
        targets = session.execute(
            select(Business.id, Business.place_id).where(Business.run_id == ctx.run_id, Business.kept.is_(True))
            .order_by(Business.rank)
        ).all()
    if not targets:
        raise StageSkipped("No businesses were kept by Rank")
    business_ids = {place_id: business_id for business_id, place_id in targets}

    def on_event(kind: str, place_id: str | None, message: str, data: dict) -> None:
        values: dict[str, Any] = {}
        if kind == "business_start":
            values = {"scrape_status": "scraping"}
        elif kind == "business_done":
            values = {"scrape_status": "done", "scrape_processed": data.get("processed"),
                      "scrape_kept": data.get("kept"), "scrape_skipped": data.get("skipped"),
                      "scrape_stop_reason": data.get("stop_reason")}
        elif kind == "business_error":
            values = {"scrape_status": "failed", "scrape_error": data.get("error")}
        elif kind == "log" and "processed" in data:
            values = {"scrape_processed": data["processed"], "scrape_kept": data["kept"],
                      "scrape_skipped": data["skipped"]}
        if values and place_id in business_ids:
            with session_scope() as session:
                session.execute(update(Business).where(Business.id == business_ids[place_id]).values(**values))
        ctx.log("scrape", message, place_id=place_id, data={**data, "event": kind},
                kind="log" if kind == "log" else "business",
                level="error" if kind == "business_error" else "info")

    scraper = Scraper(headless=not s.get("show_browser", False), on_event=on_event)
    await scraper.start()
    try:
        reviews = await scraper.scrape_many(
            list(business_ids), max_concurrent=int(s.get("max_concurrent", 5)),
            min_text_len=int(s.get("min_text_len", 20)),
        )
    finally:
        await scraper.close()

    with session_scope() as session:
        for r in reviews:
            session.add(Review(run_id=ctx.run_id, business_id=business_ids[r["place_id"]], place_id=r["place_id"],
                               rating=r.get("rating"), raw_text=r["text"]))
        failed = session.scalars(
            select(Business.place_id).where(Business.run_id == ctx.run_id, Business.scrape_status == "failed")
        ).all()
    return StageResult(count_in=len(targets), count_out=len(reviews),
                       meta={"businesses_failed": len(failed), "max_concurrent": s.get("max_concurrent", 5)})


async def stage_clean(ctx: RunContext) -> StageResult:
    with session_scope() as session:
        rows = session.scalars(select(Review).where(Review.run_id == ctx.run_id)).all()
        if not rows:
            raise StageSkipped("No reviews to clean")
        changed = 0
        for row in rows:
            row.cleaned_text = clean_text(row.raw_text)
            changed += row.cleaned_text != row.raw_text
    ctx.log("clean", f"Cleaned {len(rows)} reviews ({changed} changed)")
    return StageResult(count_in=len(rows), count_out=len(rows), meta={"changed": changed})


async def stage_embed(ctx: RunContext) -> StageResult:
    with session_scope() as session:
        rows = session.execute(
            select(Review.id, Review.cleaned_text, Review.raw_text).where(Review.run_id == ctx.run_id).order_by(Review.id)
        ).all()
    if not rows:
        raise StageSkipped("No reviews to embed")
    texts = [cleaned or raw for _, cleaned, raw in rows]
    ctx.log("embed", f"Embedding {len(texts)} reviews with {embed_reviews.EMBEDDING_MODEL}")
    embeddings, tokens = await asyncio.to_thread(embed_reviews.embed_texts_with_usage, texts)
    with session_scope() as session:
        for (review_id, _, _), vector in zip(rows, embeddings):
            session.execute(update(Review).where(Review.id == review_id).values(embedding=vector))
    cost = tokens / 1_000_000 * embed_reviews.EMBEDDING_USD_PER_MILLION_TOKENS
    ctx.log("embed", f"{len(embeddings)} vectors, {tokens} tokens, about ${cost:.5f}")
    return StageResult(count_in=len(rows), count_out=len(embeddings), meta={
        "model": embed_reviews.EMBEDDING_MODEL, "dimensions": len(embeddings[0]) if embeddings else 0,
        "tokens": tokens, "cost_usd": cost})


async def stage_upsert(ctx: RunContext) -> StageResult:
    with session_scope() as session:
        rows = session.execute(
            select(Review.id, Review.place_id, Review.cleaned_text, Review.raw_text, Review.embedding, Business.name)
            .join(Business, Business.id == Review.business_id)
            .where(Review.run_id == ctx.run_id, Review.embedding.is_not(None))
        ).all()
    if not rows:
        raise StageSkipped("No embeddings to upload (run Embed first)")
    vectors = [{
        "id": f"{ctx.run_id}_{review_id}",
        "values": list(embedding),
        "metadata": {"run_id": ctx.run_id, "place_id": place_id, "business_name": name,
                     "zipcode": ctx.zipcode, "business_type": ctx.business_type, "text": cleaned or raw},
    } for review_id, place_id, cleaned, raw, embedding, name in rows]
    await asyncio.to_thread(embed_reviews.upsert_vectors, vectors)
    with session_scope() as session:
        for review_id, *_ in rows:
            session.execute(update(Review).where(Review.id == review_id).values(pinecone_id=f"{ctx.run_id}_{review_id}"))
    ctx.log("upsert", f"Wrote {len(vectors)} vectors to Pinecone index '{embed_reviews.INDEX_NAME}'")
    return StageResult(count_in=len(rows), count_out=len(vectors), meta={
        "index": embed_reviews.INDEX_NAME,
        "tags": {"run_id": ctx.run_id, "zipcode": ctx.zipcode, "business_type": ctx.business_type}})


async def stage_cluster(ctx: RunContext) -> StageResult:
    with session_scope() as session:
        session.execute(delete(Cluster).where(Cluster.run_id == ctx.run_id))
        session.execute(update(Review).where(Review.run_id == ctx.run_id).values(cluster=None, pca_x=None, pca_y=None))
        rows = session.execute(
            select(Review.id, Review.embedding).where(Review.run_id == ctx.run_id, Review.embedding.is_not(None))
            .order_by(Review.id)
        ).all()
    if len(rows) < MIN_REVIEWS_TO_CLUSTER:
        raise StageSkipped(f"Need at least {MIN_REVIEWS_TO_CLUSTER} embedded reviews to cluster, have {len(rows)}")
    embeddings = [list(e) for _, e in rows]

    def compute():
        scores = cluster_reviews.score_k_range(embeddings)
        best = max(scores, key=lambda x: x["silhouette"])
        labels = cluster_reviews.cluster_labels(embeddings, best["k"])
        points = cluster_reviews.project_2d(embeddings)
        return scores, best, labels, points

    ctx.log("cluster", f"Trying k = 2 to {min(6, len(rows) - 1)} on {len(rows)} reviews")
    scores, best, labels, points = await asyncio.to_thread(compute)
    for score in scores:
        ctx.log("cluster", f"k={score['k']}: silhouette {score['silhouette']:.4f}")
    with session_scope() as session:
        for (review_id, _), label, (x, y) in zip(rows, labels, points):
            session.execute(update(Review).where(Review.id == review_id).values(cluster=label, pca_x=x, pca_y=y))
        for index in range(best["k"]):
            session.add(Cluster(run_id=ctx.run_id, cluster_index=index, k=best["k"], size=labels.count(index),
                                silhouette=best["silhouette"]))
    ctx.log("cluster", f"Picked k={best['k']} (highest silhouette, {best['silhouette']:.4f})")
    return StageResult(count_in=len(rows), count_out=best["k"],
                       meta={"scores": scores, "k": best["k"], "silhouette": best["silhouette"]})


async def stage_export(ctx: RunContext) -> StageResult:
    with session_scope() as session:
        rows = session.scalars(
            select(Business.id).where(Business.run_id == ctx.run_id, Business.kept.is_(True))
        ).all()
    ctx.log("export", f"CSV ready with {len(rows)} businesses (download it from the Results page)")
    return StageResult(count_in=len(rows), count_out=len(rows), meta={"rows": len(rows)})


STAGE_FUNCS: dict[str, Callable[[RunContext], Awaitable[StageResult]]] = {
    "discover": stage_discover,
    "rank": stage_rank,
    "scrape": stage_scrape,
    "clean": stage_clean,
    "embed": stage_embed,
    "upsert": stage_upsert,
    "cluster": stage_cluster,
    "export": stage_export,
}


# ---------------------------------------------------------------- run lifecycle

def set_stage(run_id: int, name: str, **values: Any) -> None:
    with session_scope() as session:
        session.execute(update(Stage).where(Stage.run_id == run_id, Stage.name == name).values(**values))
    record_event(run_id, "stage", f"{name}: {values.get('status', 'updated')}", stage=name,
                 data={"status": values.get("status")}, level="error" if values.get("status") == "failed" else "info")


def set_run(run_id: int, **values: Any) -> None:
    with session_scope() as session:
        session.execute(update(Run).where(Run.id == run_id).values(**values))
    if "status" in values:
        record_event(run_id, "run", f"Run {values['status']}", data={"status": values["status"]},
                     level="error" if values["status"] == "failed" else "info")


def create_stage_rows(session, run_id: int) -> None:
    for position, name in enumerate(STAGES):
        session.add(Stage(run_id=run_id, name=name, position=position, status="waiting", meta={}))


async def execute_run(run_id: int, from_stage: str | None = None) -> None:
    with session_scope() as session:
        run = session.get(Run, run_id)
        ctx = RunContext(run_id, run.zipcode, run.business_type, dict(run.settings or {}))
    enabled = set(ctx.settings.get("stages") or BUILT_STAGES)
    start = STAGES.index(from_stage) if from_stage else 0

    # every stage from the starting point onward starts fresh
    with session_scope() as session:
        session.execute(
            update(Stage).where(Stage.run_id == run_id, Stage.position >= start).values(
                status="waiting", started_at=None, finished_at=None, count_in=None, count_out=None, meta={}, error=None)
        )
    # durations always describe the latest execution (a re-run restarts the clock)
    set_run(run_id, status="running", error=None, finished_at=None, started_at=now())
    if from_stage:
        record_event(run_id, "log", f"Re-running from {from_stage}", stage=from_stage)

    current = None
    try:
        for name, label, built in STAGE_DEFS[start:]:
            current = name
            if not built:
                set_stage(run_id, name, status="skipped", meta={"note": "Not built yet"})
                continue
            if name not in enabled:
                set_stage(run_id, name, status="skipped", meta={"note": "Turned off for this run"})
                continue
            set_stage(run_id, name, status="running", started_at=now())
            try:
                result = await STAGE_FUNCS[name](ctx)
            except StageSkipped as skip:
                ctx.log(name, str(skip), level="warn")
                set_stage(run_id, name, status="skipped", finished_at=now(), meta={"note": str(skip)})
                continue
            set_stage(run_id, name, status="done", finished_at=now(), count_in=result.count_in,
                      count_out=result.count_out, meta=result.meta or {})
        current = None
        set_run(run_id, status="done", finished_at=now())
    except asyncio.CancelledError:
        if current:
            set_stage(run_id, current, status="cancelled", finished_at=now())
        set_run(run_id, status="cancelled", finished_at=now())
        raise
    except Exception as e:
        message = f"{type(e).__name__}: {e}"
        if current:
            set_stage(run_id, current, status="failed", finished_at=now(), error=traceback.format_exc())
            ctx.log(current, message, level="error")
        set_run(run_id, status="failed", error=message, finished_at=now())


class RunManager:
    """Keeps track of runs executing in this server process."""

    def __init__(self) -> None:
        self.tasks: dict[int, asyncio.Task] = {}

    def is_active(self, run_id: int) -> bool:
        task = self.tasks.get(run_id)
        return task is not None and not task.done()

    def start(self, run_id: int, from_stage: str | None = None) -> None:
        if self.is_active(run_id):
            raise RuntimeError("This run is already in progress")
        task = asyncio.create_task(execute_run(run_id, from_stage))
        self.tasks[run_id] = task
        task.add_done_callback(lambda _: self.tasks.pop(run_id, None) if self.tasks.get(run_id) is task else None)

    async def cancel(self, run_id: int, timeout: float = 15) -> bool:
        task = self.tasks.get(run_id)
        if task is None or task.done():
            return False
        task.cancel()
        try:
            await asyncio.wait_for(asyncio.shield(task), timeout)
        except (asyncio.CancelledError, asyncio.TimeoutError):
            pass
        return True


manager = RunManager()


def mark_interrupted_runs() -> int:
    """On startup: runs that were in progress when the server stopped can't continue, so mark them failed."""
    with session_scope() as session:
        ids = session.scalars(select(Run.id).where(Run.status.in_(["queued", "running"]))).all()
        if ids:
            session.execute(update(Stage).where(Stage.run_id.in_(ids), Stage.status == "running")
                            .values(status="failed", error="The server stopped while this stage was running"))
            session.execute(update(Run).where(Run.id.in_(ids)).values(
                status="failed", error="Interrupted: the server stopped while this run was in progress",
                finished_at=now()))
    return len(ids)


def mark_aggregates_stale(run_id: int, reason: str) -> None:
    with session_scope() as session:
        session.execute(update(Stage).where(Stage.run_id == run_id, Stage.name.in_(AGGREGATE_STAGES),
                                            Stage.status == "done").values(status="stale"))
    record_event(run_id, "stage", f"Cluster, Analyze and Export need a re-run: {reason}", stage="cluster",
                 data={"status": "stale"}, level="warn")


def copy_run_data(source_run_id: int, target_run_id: int) -> dict[str, int]:
    """For 'Reuse data from run': copies businesses and reviews (raw + cleaned), not embeddings."""
    with session_scope() as session:
        id_map: dict[int, int] = {}
        businesses = session.scalars(select(Business).where(Business.run_id == source_run_id)).all()
        for b in businesses:
            copy = Business(run_id=target_run_id, place_id=b.place_id, name=b.name, rating=b.rating,
                            review_count=b.review_count, types=b.types, score=b.score, rank=b.rank, kept=b.kept,
                            scrape_status=b.scrape_status, scrape_processed=b.scrape_processed,
                            scrape_kept=b.scrape_kept, scrape_skipped=b.scrape_skipped,
                            scrape_stop_reason=b.scrape_stop_reason, scrape_error=b.scrape_error)
            session.add(copy)
            session.flush()
            id_map[b.id] = copy.id
        reviews = session.scalars(select(Review).where(Review.run_id == source_run_id)).all()
        for r in reviews:
            session.add(Review(run_id=target_run_id, business_id=id_map[r.business_id], place_id=r.place_id,
                               rating=r.rating, raw_text=r.raw_text, cleaned_text=r.cleaned_text))
        source_stages = {s.name: s for s in session.scalars(select(Stage).where(Stage.run_id == source_run_id))}
        for name in REUSED_STAGES:
            src = source_stages.get(name)
            session.execute(update(Stage).where(Stage.run_id == target_run_id, Stage.name == name).values(
                status="skipped", count_in=src.count_in if src else None, count_out=src.count_out if src else None,
                meta={"note": f"Reused from run #{source_run_id}", "reused_from": source_run_id}))
        return {"businesses": len(businesses), "reviews": len(reviews)}

