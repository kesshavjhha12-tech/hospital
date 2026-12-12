import os
import sys
import tempfile

# Point test DB to an isolated temp SQLite file before importing app modules
_tmp_db = os.path.join(tempfile.gettempdir(), "saathi_test.db")
if os.path.exists(_tmp_db):
    os.remove(_tmp_db)
os.environ["SAATHI_DB_PATH"] = _tmp_db

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import pytest
from fastapi.testclient import TestClient
from main import app


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def test_seed_and_snapshot(client: TestClient):
    res = client.get("/api/state/snapshot")
    assert res.status_code == 200
    data = res.json()
    assert len(data["doctors"]) == 4
    assert len(data["opd_slots"]) == 12
    assert len(data["waitlist"]) == 3
    assert len(data["lab_orders"]) == 2
    bed102 = next(p for p in data["patients"] if p["bed_id"] == "102")
    assert bed102["fasting_restriction"] is True
    device_ids = {d["device_id"] for d in data["device_bindings"]}
    assert "Patient_Controller_01" in device_ids
    assert "Ward_Gateway_01" in device_ids


def test_atomic_booking_and_version_conflict(client: TestClient):
    snap = client.get("/api/state/snapshot").json()
    open_slot = next(s for s in snap["opd_slots"] if s["status"] == "OPEN")
    patient = snap["patients"][0]

    # First booking succeeds
    res1 = client.post(
        "/api/onevisit/book-atomic",
        json={
            "slot_id": open_slot["id"],
            "patient_id": patient["id"],
            "visit_type": "NEW",
            "patient_travel_mins": 20,
            "expected_version": open_slot["version"],
        },
    )
    assert res1.status_code == 200
    assert res1.json()["status"] == "BOOKED"
    assert res1.json()["version"] == open_slot["version"] + 1

    # Stale version second booking fails with 409
    res2 = client.post(
        "/api/onevisit/book-atomic",
        json={
            "slot_id": open_slot["id"],
            "patient_id": patient["id"],
            "expected_version": open_slot["version"],
        },
    )
    assert res2.status_code == 409


def test_cancel_and_snipe_waitlist(client: TestClient):
    snap = client.get("/api/state/snapshot").json()
    cardio_booked = next(
        s
        for s in snap["opd_slots"]
        if s["status"] == "BOOKED" and s["department"] == "Cardiology"
    )
    res = client.post(
        "/api/onevisit/cancel-and-snipe",
        json={"slot_id": cardio_booked["id"], "max_travel_window_mins": 30},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "SNIPED"
    assert body["assigned_patient"] == "Deepa Hegde"


def test_lab_boomerang_injection(client: TestClient):
    snap = client.get("/api/state/snapshot").json()
    lab = snap["lab_orders"][0]
    res = client.post(
        "/api/onevisit/lab-update",
        json={"lab_order_id": lab["id"], "status": "REPORT_READY"},
    )
    assert res.status_code == 200
    assert res.json()["status"] == "REPORT_READY"
    assert res.json()["boomerang_slot_id"] is not None


def test_carebridge_fasting_safety_dedup_and_lifecycle(client: TestClient):
    # Bed 102 has fasting_restriction=True; WATER must route to NURSE with warning
    req_id = "cb-test-fasting-102"
    r1 = client.post(
        "/api/carebridge/request",
        json={
            "request_id": req_id,
            "bed_id": "102",
            "request_type": "WATER",
            "source": "PHYSICAL_BUTTON",
        },
    )
    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["deduplicated"] is False
    assert b1["assigned_role"] == "NURSE"
    assert b1["clinical_warning"] == "FASTING_RESTRICTION_ACTIVE"

    # Duplicate press increments retry_count instead of duplicating row
    r2 = client.post(
        "/api/carebridge/request",
        json={
            "request_id": req_id,
            "bed_id": "102",
            "request_type": "WATER",
            "source": "PHYSICAL_BUTTON",
        },
    )
    assert r2.status_code == 200
    assert r2.json()["deduplicated"] is True
    assert r2.json()["retry_count"] == 1

    # Strict 3-step lifecycle: cannot resolve directly from DELIVERED
    r_bad_resolve = client.post(f"/api/carebridge/{req_id}/resolve", json={})
    assert r_bad_resolve.status_code == 409

    # Acknowledge first -> sends serial ACK:<id>
    r_ack = client.post(f"/api/carebridge/{req_id}/acknowledge", json={})
    assert r_ack.status_code == 200
    assert r_ack.json()["status"] == "ACKNOWLEDGED"
    assert r_ack.json()["serial_tx"] == f"ACK:{req_id}"

    # Then resolve succeeds
    r_res = client.post(f"/api/carebridge/{req_id}/resolve", json={})
    assert r_res.status_code == 200
    assert r_res.json()["status"] == "RESOLVED"


def test_device_rebind_and_safety_gate(client: TestClient):
    snap = client.get("/api/state/snapshot").json()
    patient = next(p for p in snap["patients"] if p["bed_id"] is None)

    rebind_res = client.post(
        "/api/devices/rebind-bed",
        json={
            "device_id": "Patient_Controller_01",
            "bed_id": "104",
            "new_patient_id": patient["id"],
        },
    )
    assert rebind_res.status_code == 200
    assert rebind_res.json()["bed_id"] == "104"

    safety_res = client.post(
        "/api/safety/intent-check",
        json={
            "utterance": "I am having severe chest pain and breathlessness",
            "bed_id": "104",
            "lang": "en",
        },
    )
    assert safety_res.status_code == 200
    sbody = safety_res.json()
    assert sbody["classification"] == "URGENT_HUMAN_BYPASS"
    assert sbody["bypass_to_human"] is True
    assert sbody["medical_advice_given"] is False
