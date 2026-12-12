# SAATHI — India-First Voice Hospital Coordination System (CODERED 2026)

Unified Phase 1 monorepo combining **OneVisit** (OPD atomic booking, Smart Leave-Home windows, Waitlist Sniper, Lab Boomerang), **CareBridge** (bedside hardware/voice routing, fasting clinical safety overrides, idempotent request deduplication, 3-step lifecycle, USB Serial ESP32 Ward Gateway bridge), and a **3D WebGL Hospital Spatial Twin** Command Center.

## Structure

- `/backend` — Python 3.11+, FastAPI, SQLite (WAL mode), SQLAlchemy 2.0, Pydantic v2, PySerial (automatic `SIMULATED_HARDWARE_MODE` fallback), WebSockets (`/ws/events`).
- `/frontend` — Next.js 14 (App Router), TypeScript, Tailwind CSS, Framer Motion, Lucide Icons, Three.js, `@react-three/fiber`, `@react-three/drei`.

## Quickstart

### 1. Backend
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn main:app --reload --port 8000
```

Run backend tests:
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v tests/test_api.py
```

### 2. Frontend
```powershell
cd frontend
npm run dev
```

Open http://localhost:3000 to access the SAATHI Command Center.
