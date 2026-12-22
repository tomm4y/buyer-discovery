"""Health checks and Pinecone housekeeping."""

import asyncio
import os
import time

from fastapi import APIRouter
from sqlalchemy import func, select, text

import embed_reviews
from scraper import AUTH_STATE_PATH

from .db import session_scope
from .models import Review, Run

router = APIRouter()

API_KEYS = {
    "google": "GOOGLE_API_KEY",
    "openai": "OPENAI_API_KEY",
    "pinecone": "PINECONE_API_KEY",
    "anthropic": "ANTHROPIC_API_KEY",
}


def tracked_vector_ids() -> set[str]:
    with session_scope() as session:
        return set(session.scalars(select(Review.pinecone_id).where(Review.pinecone_id.is_not(None))).all())


@router.get("/health")
async def health(pinecone: bool = False):
    """Key presence, Google session, Postgres; Pinecone stats only when ?pinecone=true (it's slower)."""
    google_session = {"exists": os.path.exists(AUTH_STATE_PATH), "age_days": None}
    if google_session["exists"]:
        google_session["age_days"] = (time.time() - os.path.getmtime(AUTH_STATE_PATH)) / 86400

    postgres = {"ok": True, "error": None}
    try:
        with session_scope() as session:
            session.execute(text("SELECT 1"))
    except Exception as e:
        postgres = {"ok": False, "error": f"{type(e).__name__}: {e}"}

    result = {
        "keys": {name: bool(os.getenv(var)) for name, var in API_KEYS.items()},
        "google_session": google_session,
        "postgres": postgres,
    }

    if pinecone:
        pinecone_info: dict = {"ok": True, "error": None}
        try:
            pinecone_info.update(await asyncio.to_thread(embed_reviews.index_stats))
            pinecone_info["index"] = embed_reviews.INDEX_NAME
        except Exception as e:
            pinecone_info = {"ok": False, "error": f"{type(e).__name__}: {e}"}
        if postgres["ok"]:
            with session_scope() as session:
                groups = session.execute(
                    select(Run.zipcode, Run.business_type, func.count(Review.pinecone_id))
                    .join(Review, Review.run_id == Run.id)
                    .group_by(Run.zipcode, Run.business_type)
                    .order_by(Run.zipcode, Run.business_type)
                ).all()
            pinecone_info["tracked"] = [
                {"zipcode": z, "business_type": t, "vectors": n} for z, t, n in groups if n
            ]
        result["pinecone"] = pinecone_info
    return result


@router.get("/pinecone/orphans")
async def find_orphans():
    """Vectors in Pinecone that no run in Postgres knows about (e.g. from the old embed_reviews.py script)."""
    all_ids, known = await asyncio.gather(asyncio.to_thread(embed_reviews.list_vector_ids),
                                          asyncio.to_thread(tracked_vector_ids))
    orphans = [vector_id for vector_id in all_ids if vector_id not in known]
    return {"total": len(all_ids), "orphans": len(orphans), "sample": orphans[:10]}


@router.post("/pinecone/delete-orphans")
async def delete_orphans():
    all_ids, known = await asyncio.gather(asyncio.to_thread(embed_reviews.list_vector_ids),
                                          asyncio.to_thread(tracked_vector_ids))
    orphans = [vector_id for vector_id in all_ids if vector_id not in known]
    if orphans:
        await asyncio.to_thread(embed_reviews.delete_vectors, orphans)
    return {"deleted_vectors": len(orphans)}
