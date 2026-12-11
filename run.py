import uvicorn
from backend.settings import APP_HOST, APP_PORT

if __name__ == "__main__":
    print(f"Iniciando SOLUTEC Gestao em http://localhost:{APP_PORT}")
    uvicorn.run("backend.main:app", host=APP_HOST, port=APP_PORT, reload=True)
