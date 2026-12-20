import copy
import json
import re
import secrets
import sqlite3
from datetime import datetime, timezone
from threading import Lock
from typing import Any, Dict, List, Optional, Tuple

from backend.security import (
    hash_password,
    image_content_type,
    is_password_hashed,
    verify_password,
)
from backend.settings import (
    APP_SECRET,
    DATABASE_URL,
    DB_PATH,
    IS_POSTGRES,
    UPLOAD_DIR,
    UPLOAD_STORAGE,
    load_init_cfg,
)

_DB_LOCK = Lock()
_SAFE_UPLOAD_RE = re.compile(r"^[A-Za-z0-9_-]{4,64}\.(jpg|png|webp|gif)$", re.IGNORECASE)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sql(query: str) -> str:
    """Convert SQLite '?' placeholders to PostgreSQL '%s' when using Postgres."""
    return query.replace("?", "%s") if IS_POSTGRES else query


def get_conn():
    if IS_POSTGRES:
        try:
            import psycopg
            from psycopg.rows import dict_row
        except ImportError as exc:
            raise RuntimeError(
                "DATABASE_URL PostgreSQL configurado, mas o pacote 'psycopg' não está instalado. "
                "Instale com: pip install 'psycopg[binary]'"
            ) from exc
        return psycopg.connect(DATABASE_URL, row_factory=dict_row, connect_timeout=10)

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
            blob_type = "BYTEA" if IS_POSTGRES else "BLOB"
            cur.execute(
                f"""
                CREATE TABLE IF NOT EXISTS app_uploads (
                    filename TEXT PRIMARY KEY,
                    content_type TEXT NOT NULL,
                    data {blob_type} NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )

            cur.execute("SELECT payload FROM app_state WHERE id = 1")
            row = cur.fetchone()
            if not row:
                init_data = load_init_cfg()
                cur.execute(
                    _sql("INSERT INTO app_state (id, payload, updated_at) VALUES (1, ?, ?)"),
                    (json.dumps(init_data, ensure_ascii=False), _utc_now_iso()),
                )
            else:
                existing = json.loads(row["payload"])
                if _hash_plaintext_users(existing):
                    cur.execute(
                        _sql("UPDATE app_state SET payload = ?, updated_at = ? WHERE id = 1"),
                        (json.dumps(existing, ensure_ascii=False), _utc_now_iso()),
                    )

            cur.execute("SELECT v FROM app_meta WHERE k = 'token_secret'")
            sec_row = cur.fetchone()
            if not sec_row:
                cur.execute(
                    _sql("INSERT INTO app_meta (k, v) VALUES ('token_secret', ?)"),
                    (secrets.token_hex(32),),
                )
            conn.commit()
        finally:
            conn.close()


def check_db_health() -> Dict[str, Any]:
    init_db()
    conn = get_conn()
    try:
        cur = conn.cursor()
        cur.execute("SELECT updated_at FROM app_state WHERE id = 1")
        row = cur.fetchone()
        return {
            "engine": "postgres" if IS_POSTGRES else "sqlite",
            "upload_storage": UPLOAD_STORAGE,
            "updated_at": row["updated_at"] if row else None,
        }
    finally:
        conn.close()


def get_token_secret() -> str:
    if APP_SECRET:
        return APP_SECRET
    init_db()
    conn = get_conn()
    try:
        cur = conn.cursor()
        cur.execute("SELECT v FROM app_meta WHERE k = 'token_secret'")
        row = cur.fetchone()
        return row["v"]
    finally:
        conn.close()


def get_state_with_meta() -> Tuple[Dict[str, Any], str]:
    init_db()
    conn = get_conn()
    try:
        cur = conn.cursor()
        cur.execute("SELECT payload, updated_at FROM app_state WHERE id = 1")
        row = cur.fetchone()
        return json.loads(row["payload"]), row["updated_at"]
    finally:
        conn.close()


def get_state() -> Dict[str, Any]:
    state, _ = get_state_with_meta()
    return state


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
    clean_data = copy.deepcopy(new_data)
    clean_data.pop("_loadedAt", None)
    clean_data.pop("_updatedAt", None)
    with _DB_LOCK:
        conn = get_conn()
        try:
            now_iso = _utc_now_iso()
            cur = conn.cursor()
            cur.execute(
                _sql("UPDATE app_state SET payload = ?, updated_at = ? WHERE id = 1"),
                (json.dumps(clean_data, ensure_ascii=False), now_iso),
            )
            conn.commit()
            return now_iso
        finally:
            conn.close()


def _prepare_admin_users(
    incoming_users: List[Dict[str, Any]],
    current_users: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    existing_by_u = {
        u.get("u"): u for u in current_users if u.get("u")
    }
    next_users = []
    for usr in incoming_users:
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
    return next_users


def update_state_authorized(
    incoming: Dict[str, Any],
    actor_role: str,
    client_loaded_at: Optional[str] = None,
) -> Dict[str, Any]:
    """Safely persist state updates while enforcing role boundaries, password hashing,
    and preserving public solicitations created after the client's last sync."""
    init_db()
    with _DB_LOCK:
        conn = get_conn()
        try:
            cur = conn.cursor()
            cur.execute("SELECT payload FROM app_state WHERE id = 1")
            row = cur.fetchone()
            current = json.loads(row["payload"])

            merged = copy.deepcopy(incoming)
            merged.pop("_loadedAt", None)
            merged.pop("_updatedAt", None)

            if actor_role != "adm":
                # Non-admin users can never overwrite users, permissions, or private API tokens
                merged["users"] = current.get("users", [])
                merged["perms"] = current.get("perms", {})
                if isinstance(merged.get("site"), dict) and isinstance(current.get("site"), dict):
                    merged["site"]["igToken"] = current["site"].get("igToken", "")
            else:
                merged["users"] = _prepare_admin_users(
                    merged.get("users", []),
                    current.get("users", []),
                )

            # Prevent overwriting newly arrived public requests submitted while staff was editing
            preserved_sols: List[Dict[str, Any]] = []
            if client_loaded_at:
                incoming_sols = merged.setdefault("sol", [])
                incoming_ids = {s.get("id") for s in incoming_sols if isinstance(s, dict) and s.get("id")}
                for cur_sol in current.get("sol", []):
                    if not isinstance(cur_sol, dict):
                        continue
                    sol_id = cur_sol.get("id")
                    created_at = str(cur_sol.get("createdAt") or "")
                    if sol_id and sol_id not in incoming_ids and created_at > client_loaded_at:
                        incoming_sols.append(cur_sol)
                        preserved_sols.append(cur_sol)

            now_iso = _utc_now_iso()
            cur.execute(
                _sql("UPDATE app_state SET payload = ?, updated_at = ? WHERE id = 1"),
                (json.dumps(merged, ensure_ascii=False), now_iso),
            )
            conn.commit()
            return {"updated_at": now_iso, "preserved_sols": preserved_sols}
        finally:
            conn.close()


def restore_backup_authorized(backup_data: Dict[str, Any]) -> Tuple[Dict[str, Any], str]:
    """Validate and restore a full JSON backup as ADM."""
    if not isinstance(backup_data, dict) or "site" not in backup_data or "users" not in backup_data:
        raise ValueError("Arquivo de backup inválido: faltam campos obrigatórios (site/users).")

    init_db()
    with _DB_LOCK:
        conn = get_conn()
        try:
            cur = conn.cursor()
            cur.execute("SELECT payload FROM app_state WHERE id = 1")
            row = cur.fetchone()
            current = json.loads(row["payload"])

            restored = copy.deepcopy(backup_data)
            restored.pop("_loadedAt", None)
            restored.pop("_updatedAt", None)
            restored["users"] = _prepare_admin_users(
                restored.get("users", []),
                current.get("users", []),
            )

            now_iso = _utc_now_iso()
            cur.execute(
                _sql("UPDATE app_state SET payload = ?, updated_at = ? WHERE id = 1"),
                (json.dumps(restored, ensure_ascii=False), now_iso),
            )
            conn.commit()
            return restored, now_iso
        finally:
            conn.close()


def change_user_password(username: str, current_password: str, new_password: str) -> None:
    """Allow an authenticated user to change their own password atomically."""
    if len(new_password) < 4:
        raise ValueError("A nova senha deve ter pelo menos 4 caracteres.")
    init_db()
    with _DB_LOCK:
        conn = get_conn()
        try:
            cur = conn.cursor()
            cur.execute("SELECT payload FROM app_state WHERE id = 1")
            row = cur.fetchone()
            state = json.loads(row["payload"])

            target = None
            for usr in state.get("users", []):
                if usr.get("u") == username:
                    target = usr
                    break
            if not target or not verify_password(current_password, target.get("p", "")):
                raise PermissionError("Senha atual incorreta.")

            target["p"] = hash_password(new_password)
            now_iso = _utc_now_iso()
            cur.execute(
                _sql("UPDATE app_state SET payload = ?, updated_at = ? WHERE id = 1"),
                (json.dumps(state, ensure_ascii=False), now_iso),
            )
            conn.commit()
        finally:
            conn.close()


def add_public_solicitacao(item: Dict[str, Any]) -> Dict[str, Any]:
    """Atomically append a public quote/visit request without touching other records."""
    init_db()
    with _DB_LOCK:
        conn = get_conn()
        try:
            cur = conn.cursor()
            cur.execute("SELECT payload FROM app_state WHERE id = 1")
            row = cur.fetchone()
            state = json.loads(row["payload"])
            sol_list = state.setdefault("sol", [])
            sol_list.append(item)
            now_iso = _utc_now_iso()
            cur.execute(
                _sql("UPDATE app_state SET payload = ?, updated_at = ? WHERE id = 1"),
                (json.dumps(state, ensure_ascii=False), now_iso),
            )
            conn.commit()
            return item
        finally:
            conn.close()


def save_uploaded_file(filename: str, content_type: str, raw: bytes) -> str:
    """Persist an uploaded image to either the database or the configured upload directory."""
    if not _SAFE_UPLOAD_RE.match(filename):
        raise ValueError("Nome de arquivo inválido.")

    if UPLOAD_STORAGE == "db":
        init_db()
        with _DB_LOCK:
            conn = get_conn()
            try:
                cur = conn.cursor()
                if IS_POSTGRES:
                    cur.execute(
                        """
                        INSERT INTO app_uploads (filename, content_type, data, created_at)
                        VALUES (%s, %s, %s, %s)
                        ON CONFLICT (filename) DO UPDATE
                        SET content_type = EXCLUDED.content_type,
                            data = EXCLUDED.data,
                            created_at = EXCLUDED.created_at
                        """,
                        (filename, content_type, raw, _utc_now_iso()),
                    )
                else:
                    cur.execute(
                        """
                        INSERT OR REPLACE INTO app_uploads (filename, content_type, data, created_at)
                        VALUES (?, ?, ?, ?)
                        """,
                        (filename, content_type, sqlite3.Binary(raw), _utc_now_iso()),
                    )
                conn.commit()
            finally:
                conn.close()
    else:
        UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        dst = UPLOAD_DIR / filename
        with open(dst, "wb") as out_fp:
            out_fp.write(raw)

    return f"assets/uploads/{filename}"


def read_uploaded_file(filename: str) -> Optional[Tuple[bytes, str]]:
    """Read an uploaded image by safe filename from disk first, falling back to the database."""
    if not _SAFE_UPLOAD_RE.match(filename):
        return None

    disk_path = UPLOAD_DIR / filename
    if disk_path.is_file():
        ext = disk_path.suffix.lower()
        return disk_path.read_bytes(), image_content_type(ext)

    init_db()
    conn = get_conn()
    try:
        cur = conn.cursor()
        cur.execute(
            _sql("SELECT data, content_type FROM app_uploads WHERE filename = ?"),
            (filename,),
        )
        row = cur.fetchone()
        if not row:
            return None
        return bytes(row["data"]), row["content_type"]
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
