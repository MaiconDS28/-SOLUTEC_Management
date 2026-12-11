import json
import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

APP_HOST = os.getenv("APP_HOST", "0.0.0.0")
APP_PORT = int(os.getenv("APP_PORT", "8000"))
DB_PATH = BASE_DIR / os.getenv("DB_PATH", "data/solutec.db")
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_MB", "5")) * 1024 * 1024

CFG_PATH = BASE_DIR / "config" / "parametros.json"
FRONT_DIR = BASE_DIR / "frontend"
UPLOAD_DIR = FRONT_DIR / "assets" / "uploads"

def load_init_cfg():
    with open(CFG_PATH, "r", encoding="utf-8") as fp:
        cfg_data = json.load(fp)
    cfg_data["users"] = [
        {
            "u": os.getenv("INIT_ADM_USER", "adm"),
            "p": os.getenv("INIT_ADM_PASS", "adm123"),
            "role": "adm",
            "n": "Administrador",
        },
        {
            "u": os.getenv("INIT_DONO_USER", "dono"),
            "p": os.getenv("INIT_DONO_PASS", "dono123"),
            "role": "dono",
            "n": "Dono",
        },
        {
            "u": os.getenv("INIT_FUNC_USER", "func"),
            "p": os.getenv("INIT_FUNC_PASS", "func123"),
            "role": "func",
            "n": "Funcionario",
        },
    ]
    for list_key in ("ag", "cl", "sol", "gal", "movs", "notas"):
        cfg_data.setdefault(list_key, [])
    cfg_data.setdefault("seq", {"c": 0, "s": 0, "a": 0})
    return cfg_data
