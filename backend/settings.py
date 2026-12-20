import json
import os
from pathlib import Path
from dotenv import load_dotenv

from backend.security import hash_password, is_password_hashed

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _as_bool(value: str, default: bool = False) -> bool:
    if value is None or value == "":
        return default
    return str(value).strip().lower() in ("1", "true", "yes", "on")


def _resolve_path(raw: str, default_rel: str) -> Path:
    val = (raw or "").strip() or default_rel
    p = Path(val)
    return p if p.is_absolute() else (BASE_DIR / p)


APP_ENV = os.getenv("APP_ENV", "development").strip().lower()
IS_PRODUCTION = APP_ENV in ("prod", "production")

APP_HOST = os.getenv("APP_HOST", "0.0.0.0")
# Cloud providers (Render, Railway, Fly, Cloud Run, Koyeb) inject PORT
APP_PORT = int(os.getenv("PORT") or os.getenv("APP_PORT") or "8000")
APP_RELOAD = _as_bool(os.getenv("APP_RELOAD", ""), default=not IS_PRODUCTION)
ENABLE_DOCS = _as_bool(os.getenv("ENABLE_DOCS", ""), default=not IS_PRODUCTION)
TRUST_PROXY = _as_bool(os.getenv("TRUST_PROXY", ""), default=True)

APP_SECRET = os.getenv("APP_SECRET", "").strip()
TOKEN_TTL_SECONDS = max(300, int(os.getenv("TOKEN_TTL_HOURS", "24")) * 3600)

_RAW_DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
if _RAW_DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = "postgresql://" + _RAW_DATABASE_URL[len("postgres://"):]
else:
    DATABASE_URL = _RAW_DATABASE_URL
IS_POSTGRES = DATABASE_URL.startswith("postgresql://")

DB_PATH = _resolve_path(os.getenv("DB_PATH", ""), "data/solutec.db")
MAX_UPLOAD_BYTES = max(1, int(os.getenv("MAX_UPLOAD_MB", "5"))) * 1024 * 1024
CORS_ORIGINS = [
    o.strip()
    for o in os.getenv("CORS_ORIGINS", "http://localhost:8000,http://127.0.0.1:8000").split(",")
    if o.strip()
]

CFG_PATH = BASE_DIR / "config" / "parametros.json"
FRONT_DIR = BASE_DIR / "frontend"

_RAW_UPLOAD_DIR = os.getenv("UPLOAD_DIR", "").strip()
UPLOAD_DIR = _resolve_path(_RAW_UPLOAD_DIR, "frontend/assets/uploads")

_RAW_UPLOAD_STORAGE = os.getenv("UPLOAD_STORAGE", "auto").strip().lower()
if _RAW_UPLOAD_STORAGE in ("db", "disk"):
    UPLOAD_STORAGE = _RAW_UPLOAD_STORAGE
else:
    # Auto: when running on Postgres without an explicit persistent UPLOAD_DIR,
    # store uploads in the database so ephemeral cloud disks never lose photos.
    UPLOAD_STORAGE = "db" if (IS_POSTGRES and not _RAW_UPLOAD_DIR) else "disk"

DEFAULT_INIT_PASSWORDS = {"adm123", "dono123", "func123"}


def has_default_init_passwords() -> bool:
    return any(
        os.getenv(k, d) in DEFAULT_INIT_PASSWORDS
        for k, d in (
            ("INIT_ADM_PASS", "adm123"),
            ("INIT_DONO_PASS", "dono123"),
            ("INIT_FUNC_PASS", "func123"),
        )
    )


def _ensure_hashed(pwd: str) -> str:
    return pwd if is_password_hashed(pwd) else hash_password(pwd)


def load_init_cfg():
    with open(CFG_PATH, "r", encoding="utf-8") as fp:
        cfg_data = json.load(fp)
    cfg_data["users"] = [
        {
            "u": os.getenv("INIT_ADM_USER", "adm"),
            "p": _ensure_hashed(os.getenv("INIT_ADM_PASS", "adm123")),
            "role": "adm",
            "n": "Administrador",
        },
        {
            "u": os.getenv("INIT_DONO_USER", "dono"),
            "p": _ensure_hashed(os.getenv("INIT_DONO_PASS", "dono123")),
            "role": "dono",
            "n": "Dono",
        },
        {
            "u": os.getenv("INIT_FUNC_USER", "func"),
            "p": _ensure_hashed(os.getenv("INIT_FUNC_PASS", "func123")),
            "role": "func",
            "n": "Funcionário",
        },
    ]
    for list_key in ("ag", "cl", "sol", "gal", "movs", "notas"):
        cfg_data.setdefault(list_key, [])
    cfg_data.setdefault("seq", {"c": 0, "s": 0, "a": 0})
    return cfg_data
