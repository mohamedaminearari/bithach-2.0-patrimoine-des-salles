# Bithach 2.0 (R13) — Additive AI Intelligence Microservice (`apps/ai`)

Standalone Python **FastAPI** intelligence microservice providing predictive analytics and mathematical optimization for **Bithach 2.0 (R13)**.

This service is **strictly additive and advisory**:
- It lives entirely inside `apps/ai/`.
- It **never writes to PostgreSQL, Redis, or RustFS**.
- The existing Express backend (`apps/api`) remains the single source of truth for authentication, RBAC/scope checks, booking conflict exclusion (`bookings_no_overlap`), priority arbitration, and persistence.

---

## 1. Architecture Overview

```text
apps/ai/
├── app/
│   ├── main.py                      # FastAPI app, /api/v1 router, CORS, structured error handlers
│   ├── core/
│   │   ├── config.py                # Pydantic BaseSettings aligned with R13 defaults (Africa/Algiers, 08:00-19:00, Friday closed)
│   │   └── logging.py               # Structured console logging
│   ├── api/
│   │   ├── dependencies.py          # Settings + optional constant-time X-Internal-Service-Key verification
│   │   ├── routes/
│   │   │   ├── health.py            # GET  /api/v1/health (zero external dependencies)
│   │   │   ├── optimization.py      # POST /api/v1/optimization/allocate & /schedule
│   │   │   ├── forecasting.py       # POST /api/v1/forecasting/demand
│   │   │   └── utilization.py       # POST /api/v1/utilization/predict
│   │   └── schemas/                 # Strict Pydantic v2 contracts matching R13 schema enums & semantics
│   ├── data/
│   │   ├── loaders/payload_loader.py
│   │   ├── preprocessing/           # Calendar features, daily booking series aggregation
│   │   └── validation/domain_rules.py
│   ├── models/
│   │   ├── common/baseline.py       # Deterministic demand & utilization baselines (cold-start & benchmark)
│   │   ├── optimization/
│   │   │   ├── constraints.py       # Shared R13 hard constraints & soft cost evaluator
│   │   │   ├── lp_allocator.py      # PuLP CBC MILP room allocator
│   │   │   └── ga_scheduler.py      # Lexicographic Genetic Algorithm batch scheduler
│   │   ├── forecasting/
│   │   │   └── lstm_forecaster.py   # Pure-NumPy sequence builder + optional gated PyTorch LSTM
│   │   └── utilization/
│   │       └── mlp_predictor.py     # scikit-learn MLPRegressor vs baseline evaluation pipeline
│   ├── services/                    # Request orchestration & solver resource capping
│   └── evaluation/metrics.py        # MAE, RMSE, R²
├── tests/                           # Pytest suite using clearly labeled synthetic test fixtures
├── artifacts/                       # Confined local directory for optional future trained artifacts
├── Dockerfile                       # Standalone non-root Python 3.11 container
├── requirements.txt                 # Core runtime & test dependencies
└── requirements-lstm.txt            # Optional PyTorch extra for LSTM forecasting
```

---

## 2. Algorithms & Operational Status

| Capability | Algorithm / Engine | Endpoint | Current Status | Notes |
|---|---|---|---|---|
| **Room Allocation** | Linear Programming / MILP (`PuLP` + CBC) | `POST /api/v1/optimization/allocate` | **Operational now** | Enforces R13 hard constraints separately from soft objectives; returns structured infeasibility diagnostics. |
| **Batch Scheduling & Alternatives** | Genetic Algorithm (`ga_scheduler.py`) | `POST /api/v1/optimization/schedule` | **Operational now** | Lexicographic fitness (0 hard violations strictly dominates any invalid schedule), tournament selection, crossover, mutation, elitism, ranked alternatives. |
| **Cold-Start Demand Forecasting** | Rule-Based Weekday Baseline | `POST /api/v1/forecasting/demand` | **Operational now** | Deterministic weekday-stratified averages respecting closed weekdays (Friday) and chronological holdout MAE/RMSE. |
| **Room Utilization Prediction** | `scikit-learn` `MLPRegressor` + Baseline | `POST /api/v1/utilization/predict` | **Operational (data-gated)** | Uses deterministic baseline on `< 60` records; trains and compares `MLPRegressor` side-by-side against baseline on `>= 60` labeled records. |
| **Deep Demand Forecasting** | Optional PyTorch LSTM | `POST /api/v1/forecasting/demand` | **Optional & data-gated** | Requires `requirements-lstm.txt` **and** `>= 180` continuous daily historical observations. Never pre-trained on fake synthetic data; falls back cleanly to baseline. |

### Scientific Honesty & R13 Domain Semantics
Bithach 2.0 does **not** have physical room headcount sensors or occupancy counters. Therefore, all utilization and demand endpoints explicitly distinguish what the database actually measures:
- `scheduled_occupancy_rate`: confirmed booked room-hours / available opening hours (matching `apps/api/src/modules/analytics/analytics.service.ts`; flags `< 0.20` using R13's `UNDERUTILIZED_THRESHOLD`).
- `declared_capacity_utilization`: `bookings.headcount / rooms.capacity` (planned seat fit based on requester declaration, matching R13 `fillRate`).
- `session_checkin_rate`: checked-in past bookings / total past confirmed bookings (`booking_checkins` QR/manual organizer session confirmation, **not** student headcount).

### Hard Constraints Verified (LP & GA)
1. Room status must be `available` (`maintenance` and `inactive` rooms are excluded).
2. Capacity bound: `headcount <= max_capacity` by default (matching `bookings.service.ts`, with soft warning above nominal `capacity`), or `headcount <= capacity` when `strict_nominal_capacity=true`.
3. Every code in `required_equipment` must exist in the room's `equipment` list.
4. `sports_facility` isolation: non-sports requests are never placed in `sports_facility` rooms (matching `bookings.alternatives.ts`).
5. Explicit `required_room_type` match when supplied.
6. No overlap with active `room_blocks` (`released_at IS NULL`) using half-open `[starts_at, ends_at)` semantics.
7. No overlap with existing blocking bookings (`status IN ('confirmed', 'pending_arbitration')`).
8. No two assigned requests may occupy the same room in overlapping half-open windows.
9. Optional `group_id` non-overlap (prevents double-booking the same cohort/instructor).
10. Optional institution opening-hours and closed-weekday enforcement (`enforce_opening_hours=true`).

### Known Unmodeled University Constraints
The following operational constraints are **not** stored in the current Bithach 2.0 schema and are explicitly reported in every optimization response:
- Instructor travel time between buildings or campus walking distances.
- Student cohort timetable conflicts beyond optional caller-supplied `group_id`.
- Exam invigilator availability or exam-specific seating spacing rules (e.g., alternating seats).
- Cleaning / setup / teardown buffer intervals between consecutive sessions.
- Department budget, contractual, or undocumented informal room reservations.
- Physical wheelchair routing beyond the room-level `wheelchair_access` equipment tag.

---

## 3. Prerequisites & Python Version Compatibility

- **Recommended Python**: **Python 3.11, 3.12, or 3.13** (verified on Python 3.11.2).
- **Note on Python 3.14**: Prebuilt binary wheels for `scikit-learn`, `numpy`, `PuLP`, and optional `torch` may lag behind brand-new Python releases. Use Python 3.11–3.13 (or the provided `Dockerfile` based on `python:3.11-slim`) for reliable installation.

---

## 4. Local Installation

```bash
cd apps/ai
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
```

Optional LSTM support (only needed once `>= 180` days of real booking history exist):

```bash
pip install -r requirements-lstm.txt
```

Copy the example environment file:

```bash
cp .env.example .env
```

---

## 5. Configuration (Environment Variables)

| Variable | Default | Description |
|---|---|---|
| `AI_ENV` | `development` | `development`, `test`, or `production` |
| `AI_HOST` | `0.0.0.0` | Bind host for Uvicorn |
| `AI_PORT` | `8000` | Bind port for Uvicorn |
| `AI_LOG_LEVEL` | `INFO` | Logging verbosity (`DEBUG`, `INFO`, `WARNING`, `ERROR`) |
| `APP_TIMEZONE` | `Africa/Algiers` | Default campus timezone (matches `apps/api/src/config/env.ts`) |
| `OPENING_HOUR` | `8` | Campus opening hour (0–23) |
| `CLOSING_HOUR` | `19` | Campus closing hour (1–24) |
| `CLOSED_WEEKDAYS` | `5` | Comma-separated PostgreSQL `dow` values (`0=Sun .. 6=Sat`; `5=Friday`) |
| `AI_INTERNAL_API_KEY` | *(empty)* | Optional shared secret required in `X-Internal-Service-Key` header on POST routes when non-empty |
| `AI_CORS_ORIGINS` | `http://localhost:4000,http://localhost:3000` | Explicit comma-separated CORS allowlist |
| `LP_TIME_LIMIT_SECONDS` | `10` | Server-side hard cap for CBC MILP solver time (1–60s) |
| `GA_MAX_GENERATIONS` | `120` | Server-side cap for GA generations |
| `GA_MAX_POPULATION_SIZE` | `80` | Server-side cap for GA population size |
| `GA_TIME_LIMIT_SECONDS` | `10.0` | Server-side wall-clock cap for GA search |
| `AI_ARTIFACTS_DIR` | `artifacts` | Confined directory strictly inside `apps/ai/` |

---

## 6. Running the Service

```bash
cd apps/ai
source .venv/bin/activate
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

Interactive OpenAPI documentation:
- **Swagger UI**: `http://localhost:8000/docs`
- **ReDoc**: `http://localhost:8000/redoc`
- **OpenAPI JSON**: `http://localhost:8000/openapi.json`

---

## 7. Running Automated Tests

All tests use clearly labeled small deterministic synthetic fixtures (`tests/fixtures_synthetic.py`) and require zero external services:

```bash
cd apps/ai
source .venv/bin/activate
pytest -v
```

---

## 8. Example `curl` Requests

### 8.1 Health Check (`GET /api/v1/health`)
```bash
curl -s http://localhost:8000/api/v1/health | python3 -m json.tool
```

### 8.2 LP Room Allocation (`POST /api/v1/optimization/allocate`)
```bash
curl -s -X POST http://localhost:8000/api/v1/optimization/allocate \
  -H "Content-Type: application/json" \
  -d '{
    "rooms": [
      {
        "id": "room-td-01",
        "code": "TD-101",
        "building_id": "bld-sci",
        "type": "tutorial_room",
        "capacity": 35,
        "max_capacity": 40,
        "status": "available",
        "equipment": ["projector", "air_conditioning"]
      },
      {
        "id": "room-amphi-01",
        "code": "AMPHI-A",
        "building_id": "bld-sci",
        "type": "lecture_hall",
        "capacity": 120,
        "max_capacity": 140,
        "status": "available",
        "equipment": ["projector", "network", "air_conditioning"]
      }
    ],
    "requests": [
      {
        "request_id": "req-1",
        "title": "Algorithms TD",
        "starts_at": "2026-03-01T08:00:00+01:00",
        "ends_at": "2026-03-01T10:00:00+01:00",
        "headcount": 32,
        "booking_type": "class",
        "required_equipment": ["projector"],
        "preferred_building_id": "bld-sci"
      }
    ]
  }' | python3 -m json.tool
```

### 8.3 GA Batch Scheduling (`POST /api/v1/optimization/schedule`)
```bash
curl -s -X POST http://localhost:8000/api/v1/optimization/schedule \
  -H "Content-Type: application/json" \
  -d '{
    "rooms": [
      {
        "id": "room-td-01",
        "code": "TD-101",
        "building_id": "bld-sci",
        "type": "tutorial_room",
        "capacity": 35,
        "max_capacity": 40,
        "status": "available",
        "equipment": ["projector"]
      }
    ],
    "sessions": [
      {
        "request_id": "sess-1",
        "headcount": 28,
        "booking_type": "class",
        "group_id": "L3-CS",
        "candidate_slots": [
          {"starts_at": "2026-03-01T08:00:00+01:00", "ends_at": "2026-03-01T10:00:00+01:00"},
          {"starts_at": "2026-03-01T10:00:00+01:00", "ends_at": "2026-03-01T12:00:00+01:00"}
        ]
      },
      {
        "request_id": "sess-2",
        "headcount": 30,
        "booking_type": "class",
        "group_id": "L3-CS",
        "candidate_slots": [
          {"starts_at": "2026-03-01T08:00:00+01:00", "ends_at": "2026-03-01T10:00:00+01:00"},
          {"starts_at": "2026-03-01T10:00:00+01:00", "ends_at": "2026-03-01T12:00:00+01:00"}
        ]
      }
    ],
    "ga_config": {"population_size": 20, "generations": 30, "random_seed": 42, "num_alternatives": 2}
  }' | python3 -m json.tool
```

### 8.4 Demand Forecasting (`POST /api/v1/forecasting/demand`)
```bash
curl -s -X POST http://localhost:8000/api/v1/forecasting/demand \
  -H "Content-Type: application/json" \
  -d '{
    "historical_bookings": [
      {"starts_at": "2026-02-22T08:00:00+01:00", "ends_at": "2026-02-22T10:00:00+01:00", "status": "confirmed"},
      {"starts_at": "2026-02-23T10:00:00+01:00", "ends_at": "2026-02-23T12:00:00+01:00", "status": "confirmed"}
    ],
    "horizon_days": 7,
    "target_metric": "booked_hours",
    "preferred_model": "auto"
  }' | python3 -m json.tool
```

### 8.5 Utilization Prediction (`POST /api/v1/utilization/predict`)
```bash
curl -s -X POST http://localhost:8000/api/v1/utilization/predict \
  -H "Content-Type: application/json" \
  -d '{
    "target": "scheduled_occupancy_rate",
    "historical_records": [
      {
        "room_id": "room-td-01",
        "room_code": "TD-101",
        "building_id": "bld-sci",
        "room_type": "tutorial_room",
        "capacity": 35,
        "equipment_count": 2,
        "weekday": 0,
        "hour": 8,
        "month": 2,
        "booking_type": "class",
        "is_open_day": true,
        "target_value": 0.75
      }
    ],
    "targets": [
      {
        "room_id": "room-td-01",
        "room_code": "TD-101",
        "building_id": "bld-sci",
        "room_type": "tutorial_room",
        "capacity": 35,
        "equipment_count": 2,
        "weekday": 0,
        "hour": 8,
        "month": 3,
        "booking_type": "class",
        "is_open_day": true
      }
    ]
  }' | python3 -m json.tool
```

---

## 9. Standalone Docker Usage & Proposed Compose Integration

### Standalone Container
```bash
docker build -t bithach-ai:local ./apps/ai
docker run --rm -p 8000:8000 bithach-ai:local
```

### Proposed `docker-compose.yml` Snippet (Documented Only — Existing File Untouched)
Per project safety rules, the root `docker-compose.yml` was **not** modified. When ready to run `ai` alongside the existing Bithach 2.0 stack (without adding a duplicate Postgres or Redis container), add this service block to root `docker-compose.yml`:

```yaml
  ai:
    build:
      context: ./apps/ai
      dockerfile: Dockerfile
    container_name: r13_ai
    restart: unless-stopped
    environment:
      AI_ENV: production
      AI_HOST: 0.0.0.0
      AI_PORT: 8000
      APP_TIMEZONE: ${APP_TIMEZONE:-Africa/Algiers}
      OPENING_HOUR: ${OPENING_HOUR:-8}
      CLOSING_HOUR: ${CLOSING_HOUR:-19}
      CLOSED_WEEKDAYS: ${CLOSED_WEEKDAYS:-5}
      AI_INTERNAL_API_KEY: ${AI_INTERNAL_API_KEY:-}
      AI_CORS_ORIGINS: http://api:4000,http://localhost:4000
    ports:
      - "${AI_PORT:-8000}:8000"
    healthcheck:
      test: ["CMD", "python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health', timeout=3)"]
      interval: 30s
      timeout: 5s
      retries: 3
```

---

## 10. Proposed Integration Contract with Existing Express Backend (`apps/api`)

No existing files in `apps/api` or `apps/web` were modified. Recommended future integration pattern:

1. **Browser → Express API (`apps/api`) → AI Service (`apps/ai`)**:
   - Never expose `apps/ai` directly to unauthenticated browsers.
   - Add a thin Express module (e.g., `apps/api/src/modules/ai-advisor/`) behind `authenticate` and `authorize` (`admin`, `manager`, `department_head`).
   - That Express module queries PostgreSQL using existing repositories (applying the user's building/department scope), posts the read-only snapshot JSON to `http://ai:8000/api/v1/...` with `X-Internal-Service-Key` and a short timeout (e.g., 12s), and returns advisory proposals to the Next.js UI.
2. **Authoritative Commit Remains in Express**:
   - When an administrator clicks "Apply Proposal" in the UI, the frontend calls the existing `POST /api/v1/bookings` (or `POST /api/v1/series`) endpoint so PostgreSQL's `bookings_no_overlap` GiST exclusion constraint, arbitration logic, and audit logs remain 100% authoritative.
3. **Graceful Degradation**:
   - If `apps/ai` is unreachable or times out, Express logs a warning and falls back to its existing `bookings.alternatives.ts` heuristic so core university operations are never impacted.

---

## 11. Known Limitations & Future Roadmap

- **Cold-start data volume**: The current R13 demo seed contains only ~150 bookings across 2 weeks. Collect at least 1 full semester (`>= 180` days) of production booking data before enabling PyTorch LSTM forecasting, and `>= 60` room-slot observations before relying on MLP utilization models.
- **On-request training latency**: Both `MLPRegressor` and optional `LSTM` currently train synchronously on caller-supplied datasets. Once real production history grows past several thousand rows, move model training to an offline scheduled job saving versioned artifacts inside `apps/ai/artifacts/` and serve inference-only from disk.
- **Additional university constraints**: Future versions can incorporate building walking-distance matrices, room turnover buffers, and course/instructor timetable constraints once those fields are added to the R13 database schema.
