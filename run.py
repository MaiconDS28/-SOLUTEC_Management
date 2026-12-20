import uvicorn
from backend.settings import APP_HOST, APP_PORT, APP_RELOAD

if __name__ == "__main__":
    print(f"Iniciando SOLUTEC Gestao em http://{APP_HOST}:{APP_PORT} (reload={APP_RELOAD})")
    uvicorn.run(
        "backend.main:app",
        host=APP_HOST,
        port=APP_PORT,
        reload=APP_RELOAD,
        proxy_headers=True,
        forwarded_allow_ips="*",
    )
