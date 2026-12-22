"""Postgres tables. Every table below `runs` points back to its run with ON DELETE CASCADE,
so deleting a run row removes everything that run produced."""

from datetime import datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, REAL
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


def run_fk() -> Mapped[int]:
    return mapped_column(ForeignKey("runs.id", ondelete="CASCADE"), index=True)


class Run(Base):
    __tablename__ = "runs"

    id: Mapped[int] = mapped_column(primary_key=True)
    zipcode: Mapped[str] = mapped_column(String(10))
    business_type: Mapped[str] = mapped_column(String(64))
    # every input from the New Run form
    settings: Mapped[dict] = mapped_column(JSONB, default=dict)
    # queued | running | done | failed | cancelled
    status: Mapped[str] = mapped_column(String(16), default="queued")
    error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    stages: Mapped[list["Stage"]] = relationship(
        back_populates="run", order_by="Stage.position", passive_deletes=True
    )


class Stage(Base):
    __tablename__ = "stages"
    __table_args__ = (UniqueConstraint("run_id", "name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[int] = run_fk()
    name: Mapped[str] = mapped_column(String(32))
    position: Mapped[int] = mapped_column(Integer)
    # waiting | running | done | failed | skipped | cancelled | stale
    status: Mapped[str] = mapped_column(String(16), default="waiting")
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    count_in: Mapped[int | None] = mapped_column(Integer)
    count_out: Mapped[int | None] = mapped_column(Integer)
    # stage-specific details: tokens used, silhouette scores, notes...
    meta: Mapped[dict] = mapped_column(JSONB, default=dict)
    error: Mapped[str | None] = mapped_column(Text)

    run: Mapped[Run] = relationship(back_populates="stages")


class Event(Base):
    """One line in the Live Run log console (and every live update the page receives)."""

    __tablename__ = "events"
    __table_args__ = (Index("ix_events_run_id_id", "run_id", "id"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("runs.id", ondelete="CASCADE"))
    stage: Mapped[str | None] = mapped_column(String(32))
    place_id: Mapped[str | None] = mapped_column(String(128))
    # log | stage | run | business
    kind: Mapped[str] = mapped_column(String(16), default="log")
    # info | warn | error
    level: Mapped[str] = mapped_column(String(8), default="info")
    message: Mapped[str] = mapped_column(Text, default="")
    data: Mapped[dict] = mapped_column(JSONB, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Business(Base):
    __tablename__ = "businesses"
    __table_args__ = (UniqueConstraint("run_id", "place_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[int] = run_fk()
    place_id: Mapped[str] = mapped_column(String(128))
    name: Mapped[str] = mapped_column(Text)
    rating: Mapped[float] = mapped_column(Float, default=0)
    review_count: Mapped[int] = mapped_column(Integer, default=0)
    types: Mapped[list[str]] = mapped_column(ARRAY(String), default=list)
    # filled in by the Rank stage
    score: Mapped[float | None] = mapped_column(Float)
    rank: Mapped[int | None] = mapped_column(Integer)
    kept: Mapped[bool] = mapped_column(Boolean, default=False)
    # filled in by the Scrape stage: waiting | scraping | done | failed
    scrape_status: Mapped[str | None] = mapped_column(String(16))
    scrape_processed: Mapped[int | None] = mapped_column(Integer)
    scrape_kept: Mapped[int | None] = mapped_column(Integer)
    scrape_skipped: Mapped[int | None] = mapped_column(Integer)
    scrape_stop_reason: Mapped[str | None] = mapped_column(Text)
    scrape_error: Mapped[str | None] = mapped_column(Text)

    reviews: Mapped[list["Review"]] = relationship(back_populates="business", passive_deletes=True)


class Review(Base):
    __tablename__ = "reviews"

    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[int] = run_fk()
    business_id: Mapped[int] = mapped_column(ForeignKey("businesses.id", ondelete="CASCADE"), index=True)
    place_id: Mapped[str] = mapped_column(String(128))
    # star rating the reviewer gave (1-3)
    rating: Mapped[int | None] = mapped_column(Integer)
    raw_text: Mapped[str] = mapped_column(Text)
    cleaned_text: Mapped[str | None] = mapped_column(Text)
    embedding: Mapped[list[float] | None] = mapped_column(ARRAY(REAL))
    pinecone_id: Mapped[str | None] = mapped_column(String(128))
    # filled in by the Cluster stage
    cluster: Mapped[int | None] = mapped_column(Integer)
    pca_x: Mapped[float | None] = mapped_column(Float)
    pca_y: Mapped[float | None] = mapped_column(Float)

    business: Mapped[Business] = relationship(back_populates="reviews")


class Complaint(Base):
    """Filled in by the Extract-complaints stage (not built yet)."""

    __tablename__ = "complaints"

    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[int] = run_fk()
    review_id: Mapped[int] = mapped_column(ForeignKey("reviews.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    category: Mapped[str | None] = mapped_column(String(128))


class Cluster(Base):
    __tablename__ = "clusters"
    __table_args__ = (UniqueConstraint("run_id", "cluster_index"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[int] = run_fk()
    cluster_index: Mapped[int] = mapped_column(Integer)
    k: Mapped[int] = mapped_column(Integer)
    size: Mapped[int] = mapped_column(Integer)
    # a human-readable name; empty until cluster naming is built
    label: Mapped[str | None] = mapped_column(Text)
    silhouette: Mapped[float | None] = mapped_column(Float)
