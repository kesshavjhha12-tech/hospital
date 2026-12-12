import json
import os
from fastapi import APIRouter

router = APIRouter(prefix="/api/evals", tags=["Evaluations"])

REPORT_PATH = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "evals", "latest_report.json")
)


@router.get("/latest")
def get_latest_evals():
    if not os.path.exists(REPORT_PATH):
        return {
            "status": "NOT_RUN_YET",
            "message": "Evaluation suite has not been run yet. Execute server/evals/eval_runner.py to generate measured results.",
        }
    try:
        with open(REPORT_PATH, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except Exception as exc:
        return {
            "status": "NOT_RUN_YET",
            "message": f"Unable to read evaluation artifact: {exc}",
        }
