#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_DIR="$ROOT_DIR/server"
WEB_DIR="$ROOT_DIR/web"
PROD_MODE=false

if [[ "${1:-}" == "--prod" ]]; then
  PROD_MODE=true
fi

PYTHON_BIN="$SERVER_DIR/.venv/bin/python"
if [[ ! -x "$PYTHON_BIN" ]]; then
  PYTHON_BIN="python3"
fi

echo "Starting SAATHI Server (FastAPI + SQLite WAL) on http://127.0.0.1:8000 ..."
(
  cd "$SERVER_DIR"
  "$PYTHON_BIN" -m uvicorn main:app --host 127.0.0.1 --port 8000
) &
SERVER_PID=$!

cleanup() {
  echo "Stopping SAATHI Server (PID $SERVER_PID) ..."
  kill "$SERVER_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

cd "$WEB_DIR"
if [[ "$PROD_MODE" == true ]]; then
  echo "Building SAATHI Web (Production Stage Mode) ..."
  npm run build
  echo "Starting SAATHI Web (Production) on http://127.0.0.1:3000 ..."
  npm run start -- -p 3000
else
  echo "Starting SAATHI Web (Dev) on http://127.0.0.1:3000 ..."
  npm run dev
fi
