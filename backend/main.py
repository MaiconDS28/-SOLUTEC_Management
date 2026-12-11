import uuid
from pathlib import Path
from typing import Any, Dict

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from backend.database import get_state, init_db, reset_state, save_state
from backend.settings import FRONT_DIR, MAX_UPLOAD_BYTES, UPLOAD_DIR

app = FastAPI(title="SOLUTEC Gestao API", version="3.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

ALLOWED_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg"}

class LoginReq(BaseModel):
    u: str
    p: str

@app.on_event("startup")
def on_startup():
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    init_db()

@app.get("/api/health")
def health_chk():
    return {"status": "ok", "service": "solutec-gestao"}

@app.get("/api/state")
def api_get_state():
    return get_state()

@app.put("/api/state")
def api_put_state(payload: Dict[str, Any]):
    if "users" not in payload or "site" not in payload:
        raise HTTPException(status_code=400, detail="Estrutura de dados invalida")
    upd_at = save_state(payload)
    return {"ok": True, "updated_at": upd_at}

@app.post("/api/reset")
def api_reset_state():
    data = reset_state()
    return {"ok": True, "state": data}

@app.post("/api/login")
def api_login(req: LoginReq):
    st = get_state()
    for usr in st.get("users", []):
        if usr.get("u") == req.u.strip() and usr.get("p") == req.p:
            return {"ok": True, "user": usr}
    raise HTTPException(status_code=401, detail="Usuario ou senha incorretos")

@app.post("/api/upload")
async def api_upload(file: UploadFile = File(...)):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_EXTS:
        raise HTTPException(status_code=400, detail="Formato de imagem nao permitido")
    raw = await file.read()
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Arquivo excede o limite permitido")
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    fname = f"{uuid.uuid4().hex[:12]}{ext}"
    dst = UPLOAD_DIR / fname
    with open(dst, "wb") as out_fp:
        out_fp.write(raw)
    return {"ok": True, "url": f"assets/uploads/{fname}"}

# Servir arquivos estaticos do frontend
app.mount("/css", StaticFiles(directory=str(FRONT_DIR / "css")), name="css")
app.mount("/js", StaticFiles(directory=str(FRONT_DIR / "js")), name="js")
app.mount("/assets", StaticFiles(directory=str(FRONT_DIR / "assets")), name="assets")

@app.get("/")
def serve_idx():
    return FileResponse(str(FRONT_DIR / "index.html"))
