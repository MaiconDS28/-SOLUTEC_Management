from contextlib import asynccontextmanager
from datetime import datetime, timezone
import uuid
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, File, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.database import (
    add_public_solicitacao,
    find_user_by_username,
    get_public_state,
    get_state,
    get_token_secret,
    init_db,
    reset_state,
    sanitize_state_for_role,
    update_state_authorized,
)
from backend.security import (
    RateLimiter,
    create_token,
    detect_image_ext,
    verify_password,
    verify_token,
)
from backend.settings import (
    CORS_ORIGINS,
    FRONT_DIR,
    MAX_UPLOAD_BYTES,
    TOKEN_TTL_SECONDS,
    UPLOAD_DIR,
)

login_limiter = RateLimiter(max_requests=20, window_seconds=300)
public_submit_limiter = RateLimiter(max_requests=25, window_seconds=300)
public_upload_limiter = RateLimiter(max_requests=30, window_seconds=300)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    init_db()
    yield


app = FastAPI(title="SOLUTEC Gestao API", version="4.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS or ["http://localhost:8000", "http://127.0.0.1:8000"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


class LoginReq(BaseModel):
    u: str = Field(..., min_length=1, max_length=80)
    p: str = Field(..., min_length=1, max_length=200)


class PublicSolReq(BaseModel):
    k: str = Field(..., pattern="^(Orçamento|Visita)$")
    n: str = Field(..., min_length=2, max_length=120)
    t: str = Field(..., min_length=8, max_length=40)
    v: str = Field("", max_length=120)
    sv: str = Field(..., min_length=1, max_length=140)
    x: str = Field("", max_length=1000)
    d: str = Field("", max_length=20)
    h: str = Field("", max_length=10)
    f: int = Field(0, ge=0, le=10)
    imgs: List[str] = Field(default_factory=list, max_length=6)


def _client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def get_current_user(authorization: Optional[str] = Header(None)) -> Dict[str, Any]:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Autenticação necessária")
    token = authorization.split(" ", 1)[1].strip()
    payload = verify_token(token, get_token_secret())
    if not payload or not payload.get("u"):
        raise HTTPException(status_code=401, detail="Sessão inválida ou expirada")
    usr = find_user_by_username(payload["u"])
    if not usr:
        raise HTTPException(status_code=401, detail="Usuário não encontrado")
    return {"u": usr["u"], "role": usr["role"], "n": usr["n"]}


def require_adm(user: Dict[str, Any] = Depends(get_current_user)) -> Dict[str, Any]:
    if user.get("role") != "adm":
        raise HTTPException(status_code=403, detail="Acesso restrito ao administrador")
    return user


async def _save_validated_image(file: UploadFile) -> str:
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Arquivo vazio")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Arquivo excede o limite permitido")
    ext = detect_image_ext(raw)
    if not ext:
        raise HTTPException(
            status_code=400,
            detail="Formato de imagem inválido (use JPG, PNG, WebP ou GIF)",
        )
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    fname = f"{uuid.uuid4().hex[:14]}{ext}"
    dst = UPLOAD_DIR / fname
    with open(dst, "wb") as out_fp:
        out_fp.write(raw)
    return f"assets/uploads/{fname}"


# ==================== ROTAS PÚBLICAS ====================
@app.get("/api/health")
def health_chk():
    return {"status": "ok", "service": "solutec-gestao", "version": "4.0.0"}


@app.get("/api/public/state")
def api_get_public_state():
    return get_public_state()


@app.post("/api/public/upload")
async def api_public_upload(request: Request, file: UploadFile = File(...)):
    if not public_upload_limiter.allow(_client_ip(request)):
        raise HTTPException(status_code=429, detail="Muitos envios seguidos. Aguarde alguns minutos.")
    url = await _save_validated_image(file)
    return {"ok": True, "url": url}


@app.post("/api/public/solicitacoes")
def api_public_solicitacao(request: Request, req: PublicSolReq):
    if not public_submit_limiter.allow(_client_ip(request)):
        raise HTTPException(status_code=429, detail="Muitas solicitações seguidas. Tente novamente em breve.")

    # Only allow safe uploaded relative paths inside assets/uploads/
    clean_imgs = [
        img for img in req.imgs[:6]
        if isinstance(img, str) and img.startswith("assets/uploads/") and ".." not in img
    ]
    item: Dict[str, Any] = {
        "id": uuid.uuid4().hex[:12],
        "k": req.k,
        "n": req.n.strip(),
        "t": req.t.strip(),
        "v": req.v.strip(),
        "sv": req.sv.strip(),
        "x": req.x.strip(),
        "d": req.d.strip(),
        "h": req.h.strip(),
        "f": max(req.f, len(clean_imgs)),
        "imgs": clean_imgs,
        "s": 0,
        "createdAt": datetime.now(timezone.utc).isoformat(),
    }
    saved = add_public_solicitacao(item)
    return {"ok": True, "solicitacao": saved}


# ==================== AUTENTICAÇÃO ====================
@app.post("/api/login")
def api_login(request: Request, req: LoginReq):
    if not login_limiter.allow(_client_ip(request)):
        raise HTTPException(status_code=429, detail="Muitas tentativas de login. Aguarde 5 minutos.")
    usr = find_user_by_username(req.u.strip())
    if not usr or not verify_password(req.p, usr.get("p", "")):
        raise HTTPException(status_code=401, detail="Usuário ou senha incorretos")
    token = create_token(
        {"u": usr["u"], "role": usr["role"]},
        get_token_secret(),
        TOKEN_TTL_SECONDS,
    )
    return {
        "ok": True,
        "token": token,
        "user": {"u": usr["u"], "role": usr["role"], "n": usr["n"]},
    }


@app.get("/api/me")
def api_me(user: Dict[str, Any] = Depends(get_current_user)):
    return {"ok": True, "user": user}


# ==================== ROTAS INTERNAS (AUTENTICADAS) ====================
@app.get("/api/state")
def api_get_state(user: Dict[str, Any] = Depends(get_current_user)):
    return sanitize_state_for_role(get_state(), user["role"])


@app.put("/api/state")
def api_put_state(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(get_current_user),
):
    if "site" not in payload:
        raise HTTPException(status_code=400, detail="Estrutura de dados inválida")
    try:
        upd_at = update_state_authorized(payload, user["role"])
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err
    return {"ok": True, "updated_at": upd_at}


@app.post("/api/upload")
async def api_upload(
    file: UploadFile = File(...),
    _user: Dict[str, Any] = Depends(get_current_user),
):
    url = await _save_validated_image(file)
    return {"ok": True, "url": url}


@app.post("/api/reset")
def api_reset_state(_user: Dict[str, Any] = Depends(require_adm)):
    data = reset_state()
    return {"ok": True, "state": sanitize_state_for_role(data, "adm")}


@app.get("/api/backup")
def api_backup(_user: Dict[str, Any] = Depends(require_adm)):
    data = get_state()
    return JSONResponse(
        content=data,
        headers={
            "Content-Disposition": f'attachment; filename="solutec_backup_{datetime.now().strftime("%Y-%m-%d")}.json"'
        },
    )


# ==================== ARQUIVOS ESTÁTICOS ====================
app.mount("/css", StaticFiles(directory=str(FRONT_DIR / "css")), name="css")
app.mount("/js", StaticFiles(directory=str(FRONT_DIR / "js")), name="js")
app.mount("/assets", StaticFiles(directory=str(FRONT_DIR / "assets")), name="assets")


@app.get("/")
def serve_idx():
    return FileResponse(str(FRONT_DIR / "index.html"))
