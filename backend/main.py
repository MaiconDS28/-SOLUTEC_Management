from contextlib import asynccontextmanager
from datetime import datetime, timezone
import logging
import uuid
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, File, Header, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.database import (
    add_public_solicitacao,
    change_user_password,
    check_db_health,
    find_user_by_username,
    get_public_state,
    get_state,
    get_state_with_meta,
    get_token_secret,
    init_db,
    read_uploaded_file,
    reset_state,
    restore_backup_authorized,
    sanitize_state_for_role,
    save_uploaded_file,
    update_state_authorized,
)
from backend.security import (
    RateLimiter,
    create_token,
    detect_image_ext,
    image_content_type,
    verify_password,
    verify_token,
)
from backend.settings import (
    APP_SECRET,
    CORS_ORIGINS,
    ENABLE_DOCS,
    FRONT_DIR,
    IS_PRODUCTION,
    MAX_UPLOAD_BYTES,
    TOKEN_TTL_SECONDS,
    TRUST_PROXY,
    UPLOAD_DIR,
    UPLOAD_STORAGE,
    has_default_init_passwords,
)

logger = logging.getLogger("solutec")

login_limiter = RateLimiter(max_requests=20, window_seconds=300)
public_submit_limiter = RateLimiter(max_requests=25, window_seconds=300)
public_upload_limiter = RateLimiter(max_requests=30, window_seconds=300)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if UPLOAD_STORAGE == "disk":
        UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    init_db()
    if IS_PRODUCTION:
        if not APP_SECRET:
            logger.warning(
                "AVISO DE PRODUÇÃO: APP_SECRET não definido no ambiente; usando chave gerada no banco."
            )
        if has_default_init_passwords():
            logger.warning(
                "AVISO DE PRODUÇÃO: Senhas iniciais padrão detectadas em INIT_*_PASS. "
                "Defina senhas fortes nas variáveis de ambiente ou altere-as no painel."
            )
    yield


app = FastAPI(
    title="SOLUTEC Gestao API",
    version="4.1.0",
    lifespan=lifespan,
    docs_url="/docs" if ENABLE_DOCS else None,
    redoc_url="/redoc" if ENABLE_DOCS else None,
    openapi_url="/openapi.json" if ENABLE_DOCS else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS or ["http://localhost:8000", "http://127.0.0.1:8000"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-State-Loaded-At"],
)


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault(
        "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
    )
    proto = request.headers.get("x-forwarded-proto", request.url.scheme)
    if proto == "https":
        response.headers.setdefault(
            "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
        )
    return response


class LoginReq(BaseModel):
    u: str = Field(..., min_length=1, max_length=80)
    p: str = Field(..., min_length=1, max_length=200)


class ChangePasswordReq(BaseModel):
    currentPassword: str = Field(..., min_length=1, max_length=200)
    newPassword: str = Field(..., min_length=4, max_length=200)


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
    if TRUST_PROXY:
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
    fname = f"{uuid.uuid4().hex[:14]}{ext}"
    return save_uploaded_file(fname, image_content_type(ext), raw)


# ==================== ROTAS PÚBLICAS ====================
@app.get("/api/health")
def health_chk():
    try:
        db_info = check_db_health()
    except Exception as err:
        return JSONResponse(
            status_code=503,
            content={"status": "error", "service": "solutec-gestao", "detail": str(err)},
        )
    return {
        "status": "ok",
        "service": "solutec-gestao",
        "version": "4.1.0",
        "db": db_info["engine"],
        "upload_storage": db_info["upload_storage"],
    }


@app.get("/api/public/state")
def api_get_public_state():
    return get_public_state()


@app.post("/api/public/upload")
async def api_public_upload(request: Request, file: UploadFile = File(...)):
    if not public_upload_limiter.allow(_client_ip(request)):
        raise HTTPException(
            status_code=429,
            detail="Muitos envios seguidos. Aguarde alguns minutos.",
        )
    url = await _save_validated_image(file)
    return {"ok": True, "url": url}


@app.post("/api/public/solicitacoes")
def api_public_solicitacao(request: Request, req: PublicSolReq):
    if not public_submit_limiter.allow(_client_ip(request)):
        raise HTTPException(
            status_code=429,
            detail="Muitas solicitações seguidas. Tente novamente em breve.",
        )

    clean_imgs = [
        img
        for img in req.imgs[:6]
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
        raise HTTPException(
            status_code=429, detail="Muitas tentativas de login. Aguarde 5 minutos."
        )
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


@app.post("/api/change-password")
def api_change_password(
    req: ChangePasswordReq,
    user: Dict[str, Any] = Depends(get_current_user),
):
    try:
        change_user_password(user["u"], req.currentPassword, req.newPassword)
    except PermissionError as err:
        raise HTTPException(status_code=401, detail=str(err)) from err
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err
    return {"ok": True}


# ==================== ROTAS INTERNAS (AUTENTICADAS) ====================
@app.get("/api/state")
def api_get_state(
    response: Response,
    user: Dict[str, Any] = Depends(get_current_user),
):
    state, updated_at = get_state_with_meta()
    safe = sanitize_state_for_role(state, user["role"])
    safe["_updatedAt"] = updated_at
    response.headers["X-State-Updated-At"] = updated_at
    return safe


@app.put("/api/state")
def api_put_state(
    payload: Dict[str, Any],
    x_state_loaded_at: Optional[str] = Header(None),
    user: Dict[str, Any] = Depends(get_current_user),
):
    if "site" not in payload:
        raise HTTPException(status_code=400, detail="Estrutura de dados inválida")
    loaded_at = x_state_loaded_at or payload.get("_loadedAt")
    try:
        result = update_state_authorized(
            payload, user["role"], client_loaded_at=loaded_at
        )
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err
    return {
        "ok": True,
        "updated_at": result["updated_at"],
        "preserved_sols": result["preserved_sols"],
    }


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
    _, updated_at = get_state_with_meta()
    safe = sanitize_state_for_role(data, "adm")
    safe["_updatedAt"] = updated_at
    return {"ok": True, "state": safe}


@app.post("/api/restore")
def api_restore_backup(
    payload: Dict[str, Any],
    _user: Dict[str, Any] = Depends(require_adm),
):
    try:
        restored, updated_at = restore_backup_authorized(payload)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err
    safe = sanitize_state_for_role(restored, "adm")
    safe["_updatedAt"] = updated_at
    return {"ok": True, "state": safe}


@app.get("/api/backup")
def api_backup(_user: Dict[str, Any] = Depends(require_adm)):
    data = get_state()
    return JSONResponse(
        content=data,
        headers={
            "Content-Disposition": f'attachment; filename="solutec_backup_{datetime.now().strftime("%Y-%m-%d")}.json"'
        },
    )


# ==================== UPLOADS & ARQUIVOS ESTÁTICOS ====================
@app.get("/assets/uploads/{filename}")
def serve_uploaded_image(filename: str):
    found = read_uploaded_file(filename)
    if not found:
        raise HTTPException(status_code=404, detail="Imagem não encontrada")
    raw, content_type = found
    return Response(
        content=raw,
        media_type=content_type,
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )


@app.get("/manifest.json")
def serve_manifest():
    return FileResponse(str(FRONT_DIR / "manifest.json"), media_type="application/manifest+json")


@app.get("/robots.txt")
def serve_robots():
    return FileResponse(str(FRONT_DIR / "robots.txt"), media_type="text/plain")


app.mount("/css", StaticFiles(directory=str(FRONT_DIR / "css")), name="css")
app.mount("/js", StaticFiles(directory=str(FRONT_DIR / "js")), name="js")
app.mount("/assets", StaticFiles(directory=str(FRONT_DIR / "assets")), name="assets")


@app.get("/")
def serve_idx():
    return FileResponse(
        str(FRONT_DIR / "index.html"),
        headers={"Cache-Control": "no-cache"},
    )
