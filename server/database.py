import os
import tempfile
import threading
from contextlib import contextmanager
from sqlalchemy import create_engine, event
from sqlalchemy.orm import declarative_base, sessionmaker

_DEFAULT_DB_PATH = (
    os.path.join(tempfile.gettempdir(), "saathi.db")
    if (os.environ.get("VERCEL") or os.environ.get("VERCEL_ENV"))
    else os.path.join(os.path.dirname(__file__), "saathi.db")
)
DB_PATH = (
    os.environ.get("SAATHI_SERVER_DB_PATH")
    or os.environ.get("SAATHI_DB_PATH")
    or _DEFAULT_DB_PATH
)
SQLALCHEMY_DATABASE_URL = f"sqlite:///{DB_PATH}"

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False, "timeout": 15},
    pool_pre_ping=True,
)

# Serialize write transactions so seq assignment and SHA-256 prev_hash chaining are strictly gap-free
WRITE_LOCK = threading.RLock()


@event.listens_for(engine, "connect")
def _set_sqlite_pragmas(dbapi_connection, connection_record):
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL;")
    cursor.execute("PRAGMA synchronous=NORMAL;")
    cursor.execute("PRAGMA foreign_keys=ON;")
    cursor.execute("PRAGMA busy_timeout=5000;")
    cursor.close()


SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


SCHEMA_VERSION = "2026.12.2"


def ensure_schema_columns():
    """Safely add new columns to existing SQLite WAL tables on startup."""
    patient_cols = {
        "care_setting": "TEXT NOT NULL DEFAULT 'OUTPATIENT'",
        "location_label": "TEXT NOT NULL DEFAULT 'Yelahanka New Town'",
        "travel_time_mins": "INTEGER NOT NULL DEFAULT 24",
        "travel_distance_km": "REAL NOT NULL DEFAULT 6.2",
        "traffic_level": "TEXT NOT NULL DEFAULT 'MODERATE'",
        "allergies": "TEXT",
        "blood_group": "TEXT",
        "clinical_summary": "TEXT",
    }
    doctor_cols = {
        "ewma_consult_mins": "REAL NOT NULL DEFAULT 11.4",
        "status": "TEXT NOT NULL DEFAULT 'AVAILABLE'",
        "delay_mins": "INTEGER NOT NULL DEFAULT 0",
    }
    slot_cols = {
        "leave_home_window": "TEXT",
        "calc_breakdown": "TEXT",
        "owner": "TEXT NOT NULL DEFAULT 'OneVisit Auto'",
        "notes": "TEXT",
        "called_at": "DATETIME",
        "queue_position": "INTEGER",
        "estimated_wait_mins": "INTEGER",
        "leave_by_ts": "DATETIME",
        "journey_status": "TEXT NOT NULL DEFAULT 'AT_HOME'",
        "prep_checklist_json": "TEXT NOT NULL DEFAULT '{\"fasting_done\":false,\"reports_ready\":false,\"wheelchair_needed\":false}'",
        "eta_updated_at": "DATETIME",
    }
    cb_cols = {
        "device_id": "TEXT",
        "device_seq": "INTEGER",
        "retry_count": "INTEGER NOT NULL DEFAULT 0",
        "received_late": "INTEGER NOT NULL DEFAULT 0",
        "ack_origin": "TEXT",
        "clinical_warning": "TEXT",
        "dismiss_reason": "TEXT",
    }
    dev_cols = {
        "buzzer_active": "INTEGER NOT NULL DEFAULT 0",
        "oled_line1": "TEXT NOT NULL DEFAULT 'WARD 2 GATEWAY'",
        "oled_line2": "TEXT NOT NULL DEFAULT 'LINK: UP'",
        "oled_line3": "TEXT NOT NULL DEFAULT 'IDLE'",
        "packets_rx": "INTEGER NOT NULL DEFAULT 0",
        "packets_tx": "INTEGER NOT NULL DEFAULT 0",
        "crc_errors": "INTEGER NOT NULL DEFAULT 0",
    }
    notif_cols = {
        "alt_doctor_id": "INTEGER",
        "alt_doctor_name": "TEXT",
        "alt_wait_mins": "INTEGER",
    }
    with engine.begin() as conn:
        for table, cols in (
            ("patients", patient_cols),
            ("doctors", doctor_cols),
            ("opd_slots", slot_cols),
            ("assistance_requests", cb_cols),
            ("devices", dev_cols),
            ("patient_notifications", notif_cols),
        ):
            existing = {
                row[1]
                for row in conn.exec_driver_sql(f"PRAGMA table_info({table})").fetchall()
            }
            if not existing:
                continue
            for col_name, col_def in cols.items():
                if col_name not in existing:
                    conn.exec_driver_sql(
                        f"ALTER TABLE {table} ADD COLUMN {col_name} {col_def}"
                    )
        conn.exec_driver_sql(
            "UPDATE patients SET care_setting = CASE WHEN bed_id IS NOT NULL AND TRIM(bed_id) != '' THEN 'INPATIENT' ELSE 'OUTPATIENT' END"
        )


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


@contextmanager
def write_transaction():
    """Acquires process-wide write lock for strictly sequential gap-free seq + hash chaining."""
    with WRITE_LOCK:
        db = SessionLocal()
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()
