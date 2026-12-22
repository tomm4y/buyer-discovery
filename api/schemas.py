"""Shapes of the JSON the API accepts. (Responses are plain dicts built in the route files.)"""

from typing import Any

from pydantic import BaseModel, Field, field_validator

from discover import ALLOWED_BUSINESS_TYPES

from .runner import BUILT_STAGES, STAGES


class SearchSettings(BaseModel):
    zipcode: str = Field(pattern=r"^\d{5}$", description="5-digit US zip code")
    business_type: str
    radius: int = Field(10000, ge=500, le=50000, description="Search radius in meters")
    top_percent: float = Field(25, gt=0, le=100)
    max_businesses: int = Field(0, ge=0, description="0 = no limit")

    @field_validator("business_type")
    @classmethod
    def known_type(cls, value: str) -> str:
        if value not in ALLOWED_BUSINESS_TYPES:
            raise ValueError(f"must be one of {ALLOWED_BUSINESS_TYPES}")
        return value


class PreviewRequest(SearchSettings):
    pass


class RunCreate(SearchSettings):
    max_concurrent: int = Field(5, ge=1, le=10)
    min_text_len: int = Field(20, ge=0, le=1000)
    show_browser: bool = False
    stages: list[str] = Field(default_factory=lambda: list(BUILT_STAGES))
    reuse_run_id: int | None = None
    # from "Preview businesses": the full ranked list, and the ones left ticked
    preview_businesses: list[dict[str, Any]] | None = None
    selected_place_ids: list[str] | None = None

    @field_validator("stages")
    @classmethod
    def known_stages(cls, value: list[str]) -> list[str]:
        unknown = [s for s in value if s not in STAGES]
        if unknown:
            raise ValueError(f"unknown stages {unknown}; choose from {STAGES}")
        return value


class BulkDelete(BaseModel):
    ids: list[int] = Field(min_length=1)


class SimilarRequest(BaseModel):
    review_id: int
    top_k: int = Field(8, ge=1, le=50)
    # "run": only this run's reviews; "all": every review in the index
    scope: str = Field("run", pattern="^(run|all)$")
