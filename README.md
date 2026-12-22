# 1. Clone repo
```bash
git clone <repo-url>
```

# 2. Create environment
```bash
python3 -m venv venv
```
# 3. Activate
```bash
source venv/bin/activate
```
# 4. Install dependencies 
```bash
pip install -r requirements.txt
```
# 5. 
```bash
pip freeze > requirements.txt
```

# Pipeline dashboard

A local dashboard for starting pipeline runs and watching every stage live
(Discover → Rank → Scrape → Clean → Extract complaints → Embed → Upsert → Cluster → Analyze → Export).

Needs: Docker Desktop (for Postgres), Node.js 20+, the venv above, and the keys from `.env.example` in `.env`.

```bash
./dev.sh            # starts Postgres, applies migrations, starts the API and the website
./dev.sh --reload   # same, but the API restarts when you save a Python file (this kills a run in progress)
```

- Dashboard: http://localhost:3000
- API docs (try any endpoint in the browser): http://localhost:8000/docs
- Database: Postgres in Docker, `localhost:5432`, user/password `buyer`, database `buyer_discovery`

| Folder | What's in it |
|---|---|
| `api/` | FastAPI backend: `runner.py` runs the stages, `models.py` defines the tables, `routes_*.py` are the endpoints |
| `migrations/` | Alembic migrations. After changing `api/models.py`: `venv/bin/alembic revision --autogenerate -m "what changed"` |
| `web/` | Next.js (TypeScript) frontend; one folder per page under `web/app/` |

If scraping only finds a few reviews per business, your saved Google login has probably expired. Run
`venv/bin/python google_auth/login.py`, sign in, then press Resume in the Playwright inspector.

`python main.py` still runs the pipeline from the terminal and writes to `cleaned_data/` instead of the database.
