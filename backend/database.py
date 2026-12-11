import json
import sqlite3
from datetime import datetime
from backend.settings import DB_PATH, load_init_cfg

def get_conn():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    conn = get_conn()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS app_state (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                payload TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        cur.execute("SELECT id FROM app_state WHERE id = 1")
        row = cur.fetchone()
        if not row:
            init_data = load_init_cfg()
            now_iso = datetime.utcnow().isoformat()
            cur.execute(
                "INSERT INTO app_state (id, payload, updated_at) VALUES (1, ?, ?)",
                (json.dumps(init_data, ensure_ascii=False), now_iso),
            )
        conn.commit()
    finally:
        conn.close()

def get_state():
    init_db()
    conn = get_conn()
    try:
        row = conn.execute("SELECT payload FROM app_state WHERE id = 1").fetchone()
        return json.loads(row["payload"])
    finally:
        conn.close()

def save_state(new_data):
    init_db()
    conn = get_conn()
    try:
        now_iso = datetime.utcnow().isoformat()
        conn.execute(
            "UPDATE app_state SET payload = ?, updated_at = ? WHERE id = 1",
            (json.dumps(new_data, ensure_ascii=False), now_iso),
        )
        conn.commit()
        return now_iso
    finally:
        conn.close()

def reset_state():
    init_data = load_init_cfg()
    save_state(init_data)
    return init_data
