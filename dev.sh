#!/usr/bin/env bash
# Starts everything the dashboard needs:
#   Postgres (Docker) -> database migrations -> FastAPI backend (:8000) -> Next.js frontend (:3000)
# Usage: ./dev.sh            (Ctrl+C stops the backend and frontend; Postgres keeps running)
#        ./dev.sh --reload   (backend restarts when you save a Python file; this also kills any run in progress)
set -euo pipefail
cd "$(dirname "$0")"

UVICORN_ARGS=(api.main:app --port 8000)
if [[ "${1:-}" == "--reload" ]]; then
  UVICORN_ARGS+=(--reload --reload-dir . --reload-exclude "venv/*" --reload-exclude "web/*")
fi

if [[ ! -x venv/bin/python ]]; then
  echo "No venv found. Create it first: python3 -m venv venv && venv/bin/pip install -r requirements.txt" >&2
  exit 1
fi

# 1. Docker + Postgres
if ! docker info >/dev/null 2>&1; then
  echo "Starting Docker Desktop…"
  open -a Docker
  for _ in $(seq 1 60); do
    docker info >/dev/null 2>&1 && break
    sleep 2
  done
  docker info >/dev/null 2>&1 || { echo "Docker didn't start. Open Docker Desktop and try again." >&2; exit 1; }
fi
echo "Starting Postgres…"
docker compose up -d --wait db

# 2. Database tables
echo "Applying database migrations…"
venv/bin/alembic upgrade head

# 3. Frontend packages (first run only)
if [[ ! -d web/node_modules ]]; then
  echo "Installing frontend packages…"
  (cd web && npm install)
fi

# 4. Backend + frontend, stopped together with Ctrl+C
trap 'kill 0' EXIT
venv/bin/uvicorn "${UVICORN_ARGS[@]}" &
(cd web && npm run dev -- --port 3000) &

echo
echo "  Dashboard:  http://localhost:3000"
echo "  API docs:   http://localhost:8000/docs"
echo
wait
