import json
import os
from pathlib import Path
from dotenv import load_dotenv

from backend.security import hash_password, is_password_hashed

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

APP_HOST = os.getenv("APP_HOST", "0.0.0.0")
APP_PORT = int(os.getenv("APP_PORT", "8000"))
APP_SECRET = os.getenv("APP_SECRET", "").strip()
TOKEN_TTL_SECONDS = max(300, int(os.getenv("TOKEN_TTL_HOURS", "24")) * 3600)
DB_PATH = BASE_DIR / os.getenv("DB_PATH", "data/solutec.db")
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_MB", "5")) * 1024 * 1024
CORS_ORIGINS = [
    o.strip()
    for o in os.getenv("CORS_ORIGINS", "http://localhost:8000,http://127.0.0.1:8000").split(",")
    if o.strip()
]

CFG_PATH = BASE_DIR / "config" / "parametros.json"
FRONT_DIR = BASE_DIR / "frontend"
UPLOAD_DIR = FRONT_DIR / "assets" / "uploads"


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
