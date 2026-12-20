import copy
import json
import secrets
import sqlite3
from datetime import datetime, timezone
from threading import Lock
from typing import Any, Dict, Optional

from backend.security import hash_password, is_password_hashed
from backend.settings import APP_SECRET, DB_PATH, load_init_cfg

_DB_LOCK = Lock()


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_conn() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=5000")
    return conn


def _hash_plaintext_users(state: Dict[str, Any]) -> bool:
    changed = False
    for usr in state.get("users", []):
        raw_p = usr.get("p", "")
        if raw_p and not is_password_hashed(raw_p):
            usr["p"] = hash_password(raw_p)
            changed = True
    return changed


def init_db() -> None:
    with _DB_LOCK:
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
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS app_meta (
                    k TEXT PRIMARY KEY,
                    v TEXT NOT NULL
                )
                """
            )
            row = cur.execute("SELECT payload FROM app_state WHERE id = 1").fetchone()
            if not row:
                init_data = load_init_cfg()
                cur.execute(
                    "INSERT INTO app_state (id, payload, updated_at) VALUES (1, ?, ?)",
                    (json.dumps(init_data, ensure_ascii=False), _utc_now_iso()),
                )
            else:
                existing = json.loads(row["payload"])
                if _hash_plaintext_users(existing):
                    cur.execute(
                        "UPDATE app_state SET payload = ?, updated_at = ? WHERE id = 1",
                        (json.dumps(existing, ensure_ascii=False), _utc_now_iso()),
                    )

            sec_row = cur.execute(
                "SELECT v FROM app_meta WHERE k = 'token_secret'"
            ).fetchone()
            if not sec_row:
                cur.execute(
                    "INSERT INTO app_meta (k, v) VALUES ('token_secret', ?)",
                    (secrets.token_hex(32),),
                )
            conn.commit()
        finally:
            conn.close()


def get_token_secret() -> str:
    if APP_SECRET:
        return APP_SECRET
    init_db()
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT v FROM app_meta WHERE k = 'token_secret'"
        ).fetchone()
        return row["v"]
    finally:
        conn.close()


def get_state() -> Dict[str, Any]:
    init_db()
    conn = get_conn()
    try:
        row = conn.execute("SELECT payload FROM app_state WHERE id = 1").fetchone()
        return json.loads(row["payload"])
    finally:
        conn.close()


def get_public_state() -> Dict[str, Any]:
    st = get_state()
    site = copy.deepcopy(st.get("site", {}))
    site.pop("igToken", None)
    busy_slots = [
        {"d": a.get("d", ""), "t": a.get("t", "")}
        for a in st.get("ag", [])
        if a.get("d") and a.get("t")
    ]
    return {
        "site": site,
        "media": copy.deepcopy(st.get("media", {})),
        "pages": copy.deepcopy(st.get("pages", {})),
        "serv": copy.deepcopy(st.get("serv", [])),
        "gal": copy.deepcopy(st.get("gal", [])),
        "busySlots": busy_slots,
    }


def sanitize_state_for_role(state: Dict[str, Any], role: str) -> Dict[str, Any]:
    safe = copy.deepcopy(state)
    safe_users = []
    for usr in safe.get("users", []):
        clean = {
            "u": usr.get("u", ""),
            "role": usr.get("role", "func"),
            "n": usr.get("n", ""),
            "hasPass": bool(usr.get("p")),
        }
        safe_users.append(clean)
    safe["users"] = safe_users
    if role != "adm" and isinstance(safe.get("site"), dict):
        safe["site"].pop("igToken", None)
    return safe


def save_state(new_data: Dict[str, Any]) -> str:
    init_db()
    with _DB_LOCK:
        conn = get_conn()
        try:
            now_iso = _utc_now_iso()
            conn.execute(
                "UPDATE app_state SET payload = ?, updated_at = ? WHERE id = 1",
                (json.dumps(new_data, ensure_ascii=False), now_iso),
            )
            conn.commit()
            return now_iso
        finally:
            conn.close()


def update_state_authorized(incoming: Dict[str, Any], actor_role: str) -> str:
    """Safely persist state updates while enforcing role boundaries and password hashing."""
    init_db()
    with _DB_LOCK:
        conn = get_conn()
        try:
            row = conn.execute("SELECT payload FROM app_state WHERE id = 1").fetchone()
            current = json.loads(row["payload"])
            merged = copy.deepcopy(incoming)

            if actor_role != "adm":
                # Non-admin users can never overwrite users, permissions, or private API tokens
                merged["users"] = current.get("users", [])
                merged["perms"] = current.get("perms", {})
                if isinstance(merged.get("site"), dict) and isinstance(current.get("site"), dict):
                    merged["site"]["igToken"] = current["site"].get("igToken", "")
            else:
                existing_by_u = {
                    u.get("u"): u for u in current.get("users", []) if u.get("u")
                }
                next_users = []
                for usr in merged.get("users", []):
                    username = str(usr.get("u", "")).strip()
                    if not username:
                        continue
                    role = usr.get("role", "func")
                    if role not in ("adm", "dono", "func"):
                        role = "func"
                    name = str(usr.get("n", "")).strip() or username

                    new_pw = str(usr.get("newPassword", "") or "")
                    raw_pw = str(usr.get("p", "") or "")
                    old_key = str(usr.get("oldU", "") or username).strip()
                    prev = existing_by_u.get(old_key) or existing_by_u.get(username)

                    if new_pw:
                        pwd_hash = hash_password(new_pw)
                    elif raw_pw:
                        pwd_hash = raw_pw if is_password_hashed(raw_pw) else hash_password(raw_pw)
                    elif prev and prev.get("p"):
                        pwd_hash = prev["p"]
                    else:
                        continue

                    next_users.append(
                        {"u": username, "p": pwd_hash, "role": role, "n": name}
                    )

                if not any(u["role"] == "adm" for u in next_users):
                    raise ValueError("Deve existir pelo menos um usuário administrador (ADM).")
                merged["users"] = next_users

            now_iso = _utc_now_iso()
            conn.execute(
                "UPDATE app_state SET payload = ?, updated_at = ? WHERE id = 1",
                (json.dumps(merged, ensure_ascii=False), now_iso),
            )
            conn.commit()
            return now_iso
        finally:
            conn.close()


def add_public_solicitacao(item: Dict[str, Any]) -> Dict[str, Any]:
    """Atomically append a public quote/visit request without touching other records."""
    init_db()
    with _DB_LOCK:
        conn = get_conn()
        try:
            row = conn.execute("SELECT payload FROM app_state WHERE id = 1").fetchone()
            state = json.loads(row["payload"])
            sol_list = state.setdefault("sol", [])
            sol_list.append(item)
            now_iso = _utc_now_iso()
            conn.execute(
                "UPDATE app_state SET payload = ?, updated_at = ? WHERE id = 1",
                (json.dumps(state, ensure_ascii=False), now_iso),
            )
            conn.commit()
            return item
        finally:
            conn.close()


def find_user_by_username(username: str) -> Optional[Dict[str, Any]]:
    st = get_state()
    for usr in st.get("users", []):
        if usr.get("u") == username:
            return usr
    return None


def reset_state() -> Dict[str, Any]:
    init_data = load_init_cfg()
    save_state(init_data)
    return init_data
