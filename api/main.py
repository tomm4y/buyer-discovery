"""FastAPI app for the pipeline dashboard.

Start it with ./dev.sh (or: venv/bin/uvicorn api.main:app --port 8000).
Every endpoint can be tried in the browser at http://localhost:8000/docs
"""

import asyncio
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path

# the pipeline files (discover.py, scraper.py...) live in the repo root
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi import FastAPI  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402

from .events import bus  # noqa: E402
from .routes_runs import router as runs_router  # noqa: E402
from .routes_system import router as system_router  # noqa: E402
from .runner import manager, mark_interrupted_runs  # noqa: E402


@asynccontextmanager
async def lifespan(app: FastAPI):
    bus.loop = asyncio.get_running_loop()
    interrupted = mark_interrupted_runs()
    if interrupted:
        print(f"Marked {interrupted} interrupted run(s) as failed")
    yield
    for run_id in list(manager.tasks):
        await manager.cancel(run_id, timeout=5)


app = FastAPI(title="Buyer discovery pipeline", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("DASHBOARD_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(runs_router)
app.include_router(system_router)
