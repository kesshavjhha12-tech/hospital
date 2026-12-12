import os
import sys
import tempfile

_tmp_db = os.path.join(tempfile.gettempdir(), "saathi_server_test.db")
if os.path.exists(_tmp_db):
    os.remove(_tmp_db)
os.environ["SAATHI_SERVER_DB_PATH"] = _tmp_db

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import pytest
from fastapi.testclient import TestClient
from main import app


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def test_seed_hash_chain_and_ping(client: TestClient):
    p = client.get("/api/ping")
    assert p.status_code == 200
    assert "server_now" in p.json()

    snap = client.get("/api/state/snapshot").json()
    assert snap["chain_intact"] is True
    assert snap["latest_seq"] >= 2
    assert len(snap["doctors"]) == 6
    assert len(snap["opd_slots"]) == 18
    bed102 = next(pt for pt in snap["patients"] if pt["bed_id"] == "102")
    assert bed102["fasting_restriction"] is True
    npo_req = next(r for r in snap["assistance_requests"] if r["bed_id"] == "102")
    assert npo_req["routed_reason"] == "NURSE NPO"


def test_carebridge_idempotency_npo_and_step_order(client: TestClient):
    # Create request with device_id + device_seq
    r1 = client.post(
        "/api/carebridge/request",
        json={
            "op_id": "op-cb-1",
            "device_id": "Patient_Controller_01",
            "device_seq": 55,
            "bed_id": "102",
            "request_type": "WATER",
            "source": "PHYSICAL_BUTTON",
        },
    )
    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["assigned_role"] == "NURSE"
    assert b1["routed_reason"] == "NURSE NPO"
    assert b1["clinical_warning"] == "FASTING_RESTRICTION_ACTIVE"
    req_id = b1["id"]

    # Same device_id + device_seq deduplicates and increments retry_count
    r2 = client.post(
        "/api/carebridge/request",
        json={
            "device_id": "Patient_Controller_01",
            "device_seq": 55,
            "bed_id": "102",
            "request_type": "WATER",
            "source": "PHYSICAL_BUTTON",
        },
    )
    assert r2.status_code == 200
    assert r2.json()["deduplicated"] is True
    assert r2.json()["retry_count"] == 1

    # Strict step-order: cannot resolve before acknowledge
    bad = client.post(f"/api/carebridge/{req_id}/resolve", json={})
    assert bad.status_code == 409

    ack = client.post(
        f"/api/carebridge/{req_id}/acknowledge",
        json={"ack_origin": "console"},
    )
    assert ack.status_code == 200
    assert ack.json()["ack_origin"] == "console"

    res = client.post(f"/api/carebridge/{req_id}/resolve", json={})
    assert res.status_code == 200
    assert res.json()["status"] == "RESOLVED"


def test_onevisit_atomic_snipe_delay_and_lab(client: TestClient):
    snap = client.get("/api/state/snapshot").json()
    open_slot = next(s for s in snap["opd_slots"] if s["status"] == "OPEN")
    pat = snap["patients"][0]

    b1 = client.post(
        "/api/onevisit/book-atomic",
        json={
            "slot_id": open_slot["id"],
            "patient_id": pat["id"],
            "expected_version": open_slot["version"],
        },
    )
    assert b1.status_code == 200

    b2 = client.post(
        "/api/onevisit/book-atomic",
        json={
            "slot_id": open_slot["id"],
            "patient_id": pat["id"],
            "expected_version": open_slot["version"],
        },
    )
    assert b2.status_code == 409

    # Cancel and snipe Cardiology booked slot
    cardio_booked = next(
        s for s in snap["opd_slots"] if s["status"] == "BOOKED" and s["department"] == "Cardiology"
    )
    snipe = client.post(
        "/api/onevisit/cancel-and-snipe",
        json={"slot_id": cardio_booked["id"], "max_travel_window_mins": 30},
    )
    assert snipe.status_code == 200
    assert snipe.json()["status"] == "SNIPED"


def test_voice_circuit_breaker_and_ws_resumed(client: TestClient):
    # 3 cloud errors in 10s trip Cloud AI circuit breaker
    for i in range(2):
        r = client.post(
            "/api/voice/intent",
            json={"utterance": "reschedule", "simulate_cloud_error": True},
        )
        assert r.status_code == 200
        assert r.json()["circuit_tripped"] is False

    r3 = client.post(
        "/api/voice/intent",
        json={"utterance": "reschedule", "simulate_cloud_error": True},
    )
    assert r3.status_code == 200
    assert r3.json()["circuit_tripped"] is True
    assert r3.json()["snapshot"]["cloud_ai_enabled"] is False

    # Restore via /api/system/mode
    rest = client.post("/api/system/mode", json={"cloud_ai_enabled": True})
    assert rest.status_code == 200
    assert rest.json()["cloud_ai_enabled"] is True

    # WebSocket ?since= replay
    snap = client.get("/api/state/snapshot").json()
    since = max(0, snap["latest_seq"] - 2)
    with client.websocket_connect(f"/ws?since={since}") as ws:
        msg = ws.receive_json()
        assert msg["type"] == "resumed"
        assert len(msg["events"]) >= 1
        assert msg["snapshot"]["chain_intact"] is True


def test_unified_actions_emergency_call_next_and_voice_execute(client: TestClient):
    # Doctor call-next & slot completion
    cn = client.post("/api/doctor/1/call-next", json={})
    assert cn.status_code == 200
    assert cn.json()["called_patient"] is not None

    # Complete an active slot by path
    snap = cn.json()["snapshot"]
    booked = next(s for s in snap["opd_slots"] if s["status"] == "BOOKED")
    comp = client.post(f"/api/onevisit/slots/{booked['id']}/complete", json={})
    assert comp.status_code == 200
    assert comp.json()["status"] == "COMPLETED"

    # Emergency dispatch trigger + accept + resolve
    trig = client.post("/api/emergency/trigger", json={"er_bay": "ER Bay 1"})
    assert trig.status_code == 200
    case_id = trig.json()["id"]
    acc = client.post(f"/api/emergencies/{case_id}/accept", json={})
    assert acc.status_code == 200
    res = client.post(f"/api/emergency/{case_id}/resolve", json={})
    assert res.status_code == 200

    # Zero-lag voice execute (Layer-2 bypass & RBAC check)
    urg = client.post(
        "/api/voice/execute",
        json={"transcript": "chest pain seene mein dard", "actor_role": "INPATIENT", "speak_reply": False},
    )
    assert urg.status_code == 200
    assert urg.json()["urgent_bypass"] is True

    denied = client.post(
        "/api/voice/execute",
        json={"transcript": "emergency er bay 1", "actor_role": "INPATIENT", "speak_reply": False},
    )
    assert denied.status_code == 200
    assert denied.json()["ok"] is False
