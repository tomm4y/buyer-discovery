"""Endpoints for creating, watching, re-running, exploring and deleting runs."""

import asyncio
import csv
import io
import json
from collections import Counter, defaultdict
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response, StreamingResponse
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

import embed_reviews
from discover import ALLOWED_BUSINESS_TYPES, discover, score_business

from .db import get_db, session_scope
from .events import bus, load_events, record_event
from .models import Business, Cluster, Complaint, Review, Run, Stage
from .runner import (
    BUILT_STAGES,
    STAGE_DEFS,
    STAGES,
    copy_run_data,
    create_stage_rows,
    delete_review_vectors,
    manager,
    mark_aggregates_stale,
)
from .schemas import BulkDelete, PreviewRequest, RunCreate, SimilarRequest

router = APIRouter()


# ---------------------------------------------------------------- helpers

def iso(value) -> str | None:
    return value.isoformat() if value else None


def get_run_or_404(session: Session, run_id: int) -> Run:
    run = session.get(Run, run_id)
    if run is None:
        raise HTTPException(404, f"Run #{run_id} not found")
    return run


def ensure_idle(run_id: int) -> None:
    if manager.is_active(run_id):
        raise HTTPException(409, "This run is still in progress. Cancel it first.")


def run_summaries(session: Session, run_ids: list[int] | None = None, *, status: str | None = None,
                  zipcode: str | None = None, business_type: str | None = None) -> list[dict[str, Any]]:
    """One row per run for the Run History table, counted in SQL with GROUP BY subqueries."""
    business_counts = (
        select(Business.run_id,
               func.count().label("businesses_found"),
               func.count().filter(Business.kept.is_(True)).label("businesses_kept"))
        .group_by(Business.run_id).subquery()
    )
    review_counts = (
        select(Review.run_id,
               func.count().label("reviews"),
               func.count(Review.pinecone_id).label("vectors"))
        .group_by(Review.run_id).subquery()
    )
    costs = (
        select(Stage.run_id, func.sum(Stage.meta["cost_usd"].as_float()).label("cost_usd"))
        .group_by(Stage.run_id).subquery()
    )
    query = (
        select(Run,
               func.coalesce(business_counts.c.businesses_found, 0),
               func.coalesce(business_counts.c.businesses_kept, 0),
               func.coalesce(review_counts.c.reviews, 0),
               func.coalesce(review_counts.c.vectors, 0),
               func.coalesce(costs.c.cost_usd, 0.0))
        .outerjoin(business_counts, business_counts.c.run_id == Run.id)
        .outerjoin(review_counts, review_counts.c.run_id == Run.id)
        .outerjoin(costs, costs.c.run_id == Run.id)
        .order_by(Run.id.desc())
    )
    if run_ids is not None:
        query = query.where(Run.id.in_(run_ids))
    if status:
        query = query.where(Run.status == status)
    if zipcode:
        query = query.where(Run.zipcode == zipcode)
    if business_type:
        query = query.where(Run.business_type == business_type)

    rows = []
    for run, found, kept, reviews, vectors, cost in session.execute(query).all():
        duration = None
        if run.started_at and run.finished_at:
            duration = (run.finished_at - run.started_at).total_seconds()
        rows.append({
            "id": run.id, "created_at": iso(run.created_at), "started_at": iso(run.started_at),
            "finished_at": iso(run.finished_at), "zipcode": run.zipcode, "business_type": run.business_type,
            "status": run.status, "error": run.error, "businesses_found": found, "businesses": kept,
            "reviews": reviews, "vectors": vectors, "duration_s": duration, "cost_usd": float(cost or 0),
            "active": manager.is_active(run.id),
        })
    return rows


def stage_to_dict(stage: Stage) -> dict[str, Any]:
    return {
        "name": stage.name, "position": stage.position, "status": stage.status,
        "started_at": iso(stage.started_at), "finished_at": iso(stage.finished_at),
        "count_in": stage.count_in, "count_out": stage.count_out, "meta": stage.meta or {}, "error": stage.error,
    }


def business_to_dict(b: Business, **extra: Any) -> dict[str, Any]:
    return {
        "place_id": b.place_id, "name": b.name, "rating": b.rating, "review_count": b.review_count,
        "types": b.types or [], "score": b.score, "rank": b.rank, "kept": b.kept,
        "scrape_status": b.scrape_status, "scrape_processed": b.scrape_processed, "scrape_kept": b.scrape_kept,
        "scrape_skipped": b.scrape_skipped, "scrape_stop_reason": b.scrape_stop_reason,
        "scrape_error": b.scrape_error, **extra,
    }


# ---------------------------------------------------------------- reference data

@router.get("/stages")
def list_stages():
    return [{"name": name, "label": label, "built": built} for name, label, built in STAGE_DEFS]


@router.get("/business-types")
def business_types():
    return ALLOWED_BUSINESS_TYPES


# ---------------------------------------------------------------- creating runs

@router.post("/runs/preview")
async def preview_businesses(body: PreviewRequest):
    """Runs only Discover + Rank and returns the ranked list, without saving anything."""
    try:
        found = await asyncio.to_thread(discover, body.zipcode, body.business_type, body.radius, lambda _: None)
    except Exception as e:
        raise HTTPException(502, f"Google Places search failed: {type(e).__name__}: {e}")
    unique = list({b["place_id"]: b for b in found}.values())
    ranked = sorted(unique, key=score_business, reverse=True)
    cutoff = -(-len(ranked) * body.top_percent // 100)
    results = []
    for position, b in enumerate(ranked):
        selected = position < cutoff and (body.max_businesses <= 0 or position < body.max_businesses)
        results.append({**b, "score": score_business(b), "rank": position + 1, "selected": selected})
    return {"businesses": results, "cutoff": int(cutoff)}


@router.post("/runs", status_code=201)
async def create_run(body: RunCreate):
    settings = body.model_dump()
    zipcode, business_type = body.zipcode, body.business_type
    with session_scope() as session:
        if body.reuse_run_id is not None:
            source = get_run_or_404(session, body.reuse_run_id)
            zipcode, business_type = source.zipcode, source.business_type
            settings.update(zipcode=zipcode, business_type=business_type)
            settings.pop("preview_businesses", None)
            settings.pop("selected_place_ids", None)
        run = Run(zipcode=zipcode, business_type=business_type, settings=settings, status="queued")
        session.add(run)
        session.flush()
        run_id = run.id
        create_stage_rows(session, run_id)

    from_stage = None
    if body.reuse_run_id is not None:
        copied = copy_run_data(body.reuse_run_id, run_id)
        record_event(run_id, "log", f"Copied {copied['businesses']} businesses and {copied['reviews']} reviews "
                                    f"from run #{body.reuse_run_id}")
        from_stage = "extract"
    manager.start(run_id, from_stage)
    return {"id": run_id}


# ---------------------------------------------------------------- reading runs

@router.get("/runs")
def list_runs(status: str | None = None, zipcode: str | None = None, business_type: str | None = None,
              db: Session = Depends(get_db)):
    return run_summaries(db, status=status, zipcode=zipcode, business_type=business_type)


@router.get("/runs/{run_id}")
def get_run(run_id: int, db: Session = Depends(get_db)):
    run = get_run_or_404(db, run_id)
    summary = run_summaries(db, [run_id])[0]
    stages = db.scalars(select(Stage).where(Stage.run_id == run_id).order_by(Stage.position)).all()
    return {**summary, "settings": run.settings, "stages": [stage_to_dict(s) for s in stages]}


@router.get("/runs/{run_id}/events")
async def stream_events(run_id: int, request: Request, after: int = 0):
    """Server-Sent Events: replays the saved log, then streams new events as they happen."""
    last_header = request.headers.get("last-event-id")
    last_id = int(last_header) if last_header and last_header.isdigit() else after
    queue = bus.subscribe(run_id)

    def frame(event: dict) -> str:
        return f"id: {event['id']}\ndata: {json.dumps(event)}\n\n"

    async def generate():
        nonlocal last_id
        try:
            for event in await asyncio.to_thread(load_events, run_id, last_id):
                last_id = event["id"]
                yield frame(event)
            yield "event: ready\ndata: {}\n\n"
            while not await request.is_disconnected():
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15)
                except asyncio.TimeoutError:
                    yield ": keep-alive\n\n"
                    continue
                if event["id"] <= last_id:
                    continue
                last_id = event["id"]
                yield frame(event)
        finally:
            bus.unsubscribe(run_id, queue)

    return StreamingResponse(generate(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.get("/runs/{run_id}/stages/{stage}/output")
def stage_output(run_id: int, stage: str, db: Session = Depends(get_db)):
    get_run_or_404(db, run_id)
    if stage not in STAGES:
        raise HTTPException(404, f"Unknown stage '{stage}'")
    stage_row = db.scalar(select(Stage).where(Stage.run_id == run_id, Stage.name == stage))
    base = {"stage": stage_to_dict(stage_row) if stage_row else None}

    if stage in ("discover", "rank", "scrape"):
        review_counts = dict(db.execute(
            select(Review.business_id, func.count()).where(Review.run_id == run_id).group_by(Review.business_id)
        ).all())
        query = select(Business).where(Business.run_id == run_id)
        if stage == "scrape":
            query = query.where(Business.kept.is_(True))
        query = query.order_by(Business.rank.nulls_last(), Business.name)
        businesses = [business_to_dict(b, reviews_saved=review_counts.get(b.id, 0)) for b in db.scalars(query)]
        return {**base, "businesses": businesses}

    if stage == "clean":
        reviews = db.execute(
            select(Review.id, Review.place_id, Business.name, Review.rating, Review.raw_text, Review.cleaned_text)
            .join(Business, Business.id == Review.business_id).where(Review.run_id == run_id).order_by(Review.id)
        ).all()
        return {**base, "reviews": [
            {"id": i, "place_id": p, "business": n, "rating": r, "raw_text": raw, "cleaned_text": cleaned,
             "changed": cleaned is not None and cleaned != raw}
            for i, p, n, r, raw, cleaned in reviews]}

    if stage == "extract":
        complaints = db.execute(
            select(Complaint.review_id, Complaint.text, Complaint.category).where(Complaint.run_id == run_id)
        ).all()
        return {**base, "complaints": [{"review_id": r, "text": t, "category": c} for r, t, c in complaints]}

    if stage == "cluster":
        points = db.execute(
            select(Review.id, Review.cluster, Review.pca_x, Review.pca_y, Review.cleaned_text, Review.raw_text,
                   Business.name)
            .join(Business, Business.id == Review.business_id)
            .where(Review.run_id == run_id, Review.cluster.is_not(None)).order_by(Review.id)
        ).all()
        clusters = db.scalars(select(Cluster).where(Cluster.run_id == run_id).order_by(Cluster.cluster_index)).all()
        samples: dict[int, list[str]] = defaultdict(list)
        for _, cluster, _, _, cleaned, raw, _ in points:
            if len(samples[cluster]) < 5:
                samples[cluster].append(cleaned or raw)
        return {**base,
                "points": [{"review_id": i, "cluster": c, "x": x, "y": y, "text": cleaned or raw, "business": name}
                           for i, c, x, y, cleaned, raw, name in points],
                "clusters": [{"index": c.cluster_index, "label": c.label, "size": c.size,
                              "samples": samples.get(c.cluster_index, [])} for c in clusters]}

    if stage == "export":
        return {**base, "rows": export_rows(db, run_id)}

    # embed, upsert, analyze: everything worth showing is in the stage's meta
    return base


# ---------------------------------------------------------------- results / analytics

def category_assignments(db: Session, run_id: int) -> tuple[str | None, dict[int, list[str]]]:
    """Which complaint categories each review falls into.
    Uses extracted complaints when they exist, otherwise falls back to the review's cluster."""
    complaints = db.execute(
        select(Complaint.review_id, Complaint.category).where(Complaint.run_id == run_id,
                                                              Complaint.category.is_not(None))
    ).all()
    if complaints:
        by_review: dict[int, list[str]] = defaultdict(list)
        for review_id, category in complaints:
            if category not in by_review[review_id]:
                by_review[review_id].append(category)
        return "complaints", by_review

    clusters = db.scalars(select(Cluster).where(Cluster.run_id == run_id)).all()
    if not clusters:
        return None, {}
    names = {c.cluster_index: c.label or f"Cluster {c.cluster_index + 1}" for c in clusters}
    rows = db.execute(select(Review.id, Review.cluster).where(Review.run_id == run_id,
                                                              Review.cluster.is_not(None))).all()
    return "clusters", {review_id: [names[cluster]] for review_id, cluster in rows}


def export_rows(db: Session, run_id: int) -> list[dict[str, Any]]:
    source, by_review = category_assignments(db, run_id)
    reviews = db.execute(select(Review.id, Review.business_id).where(Review.run_id == run_id)).all()
    per_business: dict[int, Counter] = defaultdict(Counter)
    review_totals: Counter = Counter()
    for review_id, business_id in reviews:
        review_totals[business_id] += 1
        # only real complaint categories go in the CSV, not cluster numbers
        if source == "complaints":
            per_business[business_id].update(by_review.get(review_id, []))
    businesses = db.scalars(
        select(Business).where(Business.run_id == run_id, Business.kept.is_(True)).order_by(Business.rank)
    ).all()
    return [{
        "business_name": b.name, "rating": b.rating, "negative_reviews": review_totals[b.id],
        "top_complaints": "; ".join(c for c, _ in per_business[b.id].most_common(3)),
        "ai_recommendation": "",
    } for b in businesses]


@router.get("/runs/{run_id}/results")
def run_results(run_id: int, db: Session = Depends(get_db)):
    get_run_or_404(db, run_id)
    businesses = db.scalars(select(Business).where(Business.run_id == run_id).order_by(Business.rank)).all()
    kept = [b for b in businesses if b.kept]
    reviews = db.execute(
        select(Review.id, Review.business_id, Review.rating, Review.cleaned_text, Review.raw_text, Review.cluster,
               Review.embedding.is_not(None), Review.pinecone_id)
        .where(Review.run_id == run_id).order_by(Review.id)
    ).all()
    complaints = db.scalar(select(func.count()).select_from(Complaint).where(Complaint.run_id == run_id)) or 0
    cluster_count = db.scalar(select(func.count()).select_from(Cluster).where(Cluster.run_id == run_id)) or 0
    source, by_review = category_assignments(db, run_id)

    names = {b.id: b.name for b in businesses}
    per_business: dict[int, Counter] = defaultdict(Counter)
    review_totals: Counter = Counter()
    for review_id, business_id, *_ in reviews:
        review_totals[business_id] += 1
        per_business[business_id].update(by_review.get(review_id, []))

    scraped = [b for b in kept if b.scrape_status == "done"]
    categories = sorted({c for cats in by_review.values() for c in cats})
    category_rows = []
    for category in categories:
        with_category = [b for b in kept if per_business[b.id][category] > 0]
        category_rows.append({
            "category": category,
            "businesses": len(with_category),
            "share": len(with_category) / len(kept) if kept else 0,
            "reviews": sum(per_business[b.id][category] for b in kept),
        })
    category_rows.sort(key=lambda row: row["share"], reverse=True)

    return {
        "source": source,
        "stats": {
            "businesses_found": len(businesses), "businesses_scraped": len(scraped),
            "negative_reviews": len(reviews),
            "avg_per_business": len(reviews) / len(scraped) if scraped else 0,
            "complaints": complaints, "clusters": cluster_count,
        },
        "categories": category_rows,
        "heatmap": {
            "categories": [row["category"] for row in category_rows],
            "rows": [{"business": b.name, "place_id": b.place_id,
                      "counts": [per_business[b.id][row["category"]] for row in category_rows]} for b in kept],
        },
        "leaderboard": sorted([{
            "place_id": b.place_id, "name": b.name, "rating": b.rating, "review_count": b.review_count,
            "negative_reviews": review_totals[b.id],
            "top_categories": [c for c, _ in per_business[b.id].most_common(3)],
            "ai_recommendation": None,
        } for b in kept], key=lambda row: row["negative_reviews"], reverse=True),
        "reviews": [{
            "id": review_id, "business": names.get(business_id, ""), "rating": rating, "text": cleaned or raw,
            "categories": by_review.get(review_id, []), "cluster": cluster, "embedded": embedded,
            "in_pinecone": pinecone_id is not None,
        } for review_id, business_id, rating, cleaned, raw, cluster, embedded, pinecone_id in reviews],
    }


@router.get("/runs/{run_id}/export.csv")
def export_csv(run_id: int, db: Session = Depends(get_db)):
    run = get_run_or_404(db, run_id)
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=["business_name", "rating", "negative_reviews", "top_complaints",
                                                "ai_recommendation"])
    writer.writeheader()
    writer.writerows(export_rows(db, run_id))
    filename = f"run_{run_id}_{run.zipcode}_{run.business_type}.csv"
    return Response(buffer.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@router.post("/search/similar")
async def search_similar(body: SimilarRequest):
    with session_scope() as session:
        review = session.get(Review, body.review_id)
        if review is None:
            raise HTTPException(404, "Review not found")
        if review.embedding is None:
            raise HTTPException(400, "This review has no embedding yet. Run the Embed and Upsert stages first.")
        vector, run_id, own_id = list(review.embedding), review.run_id, review.pinecone_id
    query_filter = {"run_id": {"$eq": run_id}} if body.scope == "run" else None
    try:
        matches = await asyncio.to_thread(embed_reviews.query_similar, vector, body.top_k + 1, query_filter)
    except Exception as e:
        raise HTTPException(502, f"Pinecone search failed: {type(e).__name__}: {e}")
    results = [{
        "id": m["id"], "score": m["score"], "text": m["metadata"].get("text", ""),
        "business": m["metadata"].get("business_name") or m["metadata"].get("place_id", ""),
        "run_id": m["metadata"].get("run_id"),
    } for m in matches if m["id"] != own_id]
    return {"matches": results[:body.top_k]}


# ---------------------------------------------------------------- controlling runs

@router.post("/runs/{run_id}/cancel")
async def cancel_run(run_id: int):
    with session_scope() as session:
        get_run_or_404(session, run_id)
    cancelled = await manager.cancel(run_id)
    return {"cancelled": cancelled}


@router.post("/runs/{run_id}/stages/{stage}/rerun")
async def rerun_stage(run_id: int, stage: str):
    if stage not in BUILT_STAGES:
        raise HTTPException(400, f"'{stage}' can't be run" + (" (not built yet)" if stage in STAGES else ""))
    ensure_idle(run_id)
    with session_scope() as session:
        run = get_run_or_404(session, run_id)
        if stage == "discover":
            # a fresh Discover means a fresh Google search, not the businesses from the original preview
            settings = dict(run.settings or {})
            settings.pop("preview_businesses", None)
            settings.pop("selected_place_ids", None)
            run.settings = settings
        stages = set(run.settings.get("stages") or BUILT_STAGES)
        if stage not in stages:
            run.settings = {**run.settings, "stages": sorted(stages | {stage}, key=STAGES.index)}
    manager.start(run_id, stage)
    return {"started": stage}


# ---------------------------------------------------------------- deleting

async def delete_runs(run_ids: list[int]) -> dict[str, Any]:
    with session_scope() as session:
        summaries = run_summaries(session, run_ids)
    if len(summaries) != len(set(run_ids)):
        found = {s["id"] for s in summaries}
        raise HTTPException(404, f"Runs not found: {sorted(set(run_ids) - found)}")
    for run_id in run_ids:
        await manager.cancel(run_id)
    warning = None
    vectors = 0
    try:
        vectors = await asyncio.to_thread(delete_review_vectors, Review.run_id.in_(run_ids))
    except Exception as e:
        warning = (f"Pinecone vectors were not deleted ({type(e).__name__}: {e}). "
                   "Use Health → Delete orphaned vectors later.")
    with session_scope() as session:
        session.execute(delete(Run).where(Run.id.in_(run_ids)))
    return {"deleted_runs": len(run_ids), "deleted_reviews": sum(s["reviews"] for s in summaries),
            "deleted_vectors": vectors, "warning": warning}


@router.delete("/runs/{run_id}")
async def delete_run(run_id: int):
    return await delete_runs([run_id])


@router.post("/runs/bulk-delete")
async def bulk_delete_runs(body: BulkDelete):
    return await delete_runs(body.ids)


@router.delete("/runs/{run_id}/businesses/{place_id}")
async def delete_business(run_id: int, place_id: str):
    ensure_idle(run_id)
    with session_scope() as session:
        get_run_or_404(session, run_id)
        business = session.scalar(select(Business).where(Business.run_id == run_id, Business.place_id == place_id))
        if business is None:
            raise HTTPException(404, "Business not found in this run")
        business_id, name = business.id, business.name
        reviews = session.scalar(select(func.count()).select_from(Review).where(Review.business_id == business_id))
    vectors = await asyncio.to_thread(delete_review_vectors, Review.business_id == business_id)
    with session_scope() as session:
        session.execute(delete(Business).where(Business.id == business_id))
    record_event(run_id, "log", f"Removed {name}: {reviews} reviews and {vectors} vectors deleted", level="warn")
    mark_aggregates_stale(run_id, f"{name} was removed")
    return {"deleted_reviews": reviews, "deleted_vectors": vectors}


@router.delete("/reviews/{review_id}")
async def delete_review(review_id: int):
    with session_scope() as session:
        review = session.get(Review, review_id)
        if review is None:
            raise HTTPException(404, "Review not found")
        run_id = review.run_id
    ensure_idle(run_id)
    vectors = await asyncio.to_thread(delete_review_vectors, Review.id == review_id)
    with session_scope() as session:
        session.execute(delete(Review).where(Review.id == review_id))
    record_event(run_id, "log", f"Deleted review #{review_id}", level="warn")
    mark_aggregates_stale(run_id, "a review was deleted")
    return {"deleted_reviews": 1, "deleted_vectors": vectors}
