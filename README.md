# SOLUTEC · Sistema de Gestão e Site Institucional (v4.1)

Sistema completo (Front-end + Back-end) para **SOLUTEC Polimentos e Parabrisas**, com site público institucional, solicitação de orçamento com envio de fotos, agendamento de visitas, painel administrativo com gráficos, Kanban com arrastar e soltar, cadastro de clientes, controle de estoque, emissão de recibo/OS multi-itens com baixa automática no estoque, galeria com Instagram incorporado, mapa interativo e chat flutuante para WhatsApp.

## Principais Recursos (v4.1 — Pronto para Produção)

- **Pronto para Nuvem & Deploy**:
  - Suporte nativo a **SQLite (WAL)** e **PostgreSQL (`DATABASE_URL`)** — funciona tanto em VPS/Docker quanto em planos gratuitos na nuvem sem disco persistente (ex.: Render + Neon/Supabase).
  - Armazenamento de imagens flexível (`UPLOAD_STORAGE=auto|disk|db`), preservando fotos de orçamentos, logo, galeria e estoque mesmo após redeploys.
  - Arquivos prontos para deploy: `Dockerfile`, `docker-compose.yml`, `render.yaml`, `Procfile`, `requirements.txt` e `.python-version`.
  - Suporte automático à variável `PORT` injetada por provedores cloud e cabeçalhos de proxy reverso (`--proxy-headers`).
- **Segurança & Confiabilidade**:
  - Senhas armazenadas com **hash PBKDF2-HMAC-SHA256** + endpoint próprio para troca de senha (`POST /api/change-password`).
  - Autenticação via **token assinado HMAC-SHA256 (`Authorization: Bearer`)**.
  - Cabeçalhos de segurança HTTP (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `HSTS` em HTTPS) e ocultação automática de `/docs` em produção (`APP_ENV=production`).
  - Proteção contra sobrescrita de solicitações públicas recebidas enquanto a equipe edita o painel + sincronização automática a cada 45s.
  - Validação de uploads por **assinatura binária (magic bytes)** + compressão automática de fotos grandes no celular antes do envio.
  - Rate limiting com limpeza automática de memória e isolamento total entre API pública e privada.
- **PWA, SEO & Experiência**:
  - Metatags Open Graph (prévia com logo e descrição ao compartilhar no WhatsApp), `manifest.json` (instalável na tela inicial do celular) e `robots.txt`.
  - Menu lateral responsivo (drawer mobile), indicador ao vivo de loja aberta/fechada, Dashboard com gráficos, Kanban drag-and-drop e Recibo/OS multi-itens com impressão limpa.

## Estrutura do Projeto

```text
SOLUTEC_Management/
├── run.py                      # Inicializador do servidor
├── requirements.txt            # Referência raiz para provedores PaaS
├── Dockerfile                  # Container de produção (usuário não-root + healthcheck)
├── docker-compose.yml          # Execução com volumes persistentes (VPS / Docker)
├── render.yaml                 # Blueprint pronto para Render.com
├── Procfile                    # Comando de start para Railway / Koyeb / Heroku
├── .env.example                # Modelo de variáveis de ambiente
├── config/
│   └── parametros.json         # Parâmetros padrão da oficina
├── backend/
│   ├── requirements.txt        # Dependências Python (FastAPI + Uvicorn + Psycopg)
│   ├── security.py             # Hash PBKDF2, tokens HMAC, validação de imagem e rate limit
│   ├── settings.py             # Leitura de .env, PORT, DATABASE_URL e UPLOAD_STORAGE
│   ├── database.py             # SQLite WAL / PostgreSQL + uploads persistentes + merge seguro
│   └── main.py                 # API REST pública/privada, headers de segurança e estáticos
├── tests/
│   └── test_api.py             # Testes automatizados da API, segurança e concorrência
├── data/                       # Banco SQLite local (criado automaticamente)
└── frontend/
    ├── index.html              # Página principal com SEO / Open Graph / PWA
    ├── manifest.json           # Manifesto PWA (instalação no celular)
    ├── robots.txt              # Regras de indexação para buscadores
    ├── css/style.css           # Tema claro/escuro, mobile drawer, impressão
    ├── js/config.js            # Constantes e estado padrão
    ├── js/api.js               # Cliente API com Bearer Auth e controle de versão
    ├── js/app.js               # Site público, painel interno, compressão de fotos e ADM
    └── assets/                 # Logo, vídeo e uploads
```

## Como Executar Localmente

1. Crie e ative um ambiente virtual Python (3.12+):
   ```bash
   python -m venv .venv
   # Windows:
   .venv\Scripts\activate
   # Linux/Mac:
   source .venv/bin/activate
   ```
2. Instale as dependências:
   ```bash
   pip install -r requirements.txt
   ```
3. Copie `.env.example` para `.env` e defina suas senhas iniciais.
4. Inicie o servidor:
   ```bash
   python run.py
   ```
5. Acesse no navegador: `http://localhost:8000`

## Como Colocar Online (Resumo)

### Opção 1 — 100% Gratuita (Render + Neon/Supabase PostgreSQL)
1. Crie um banco PostgreSQL gratuito no **Neon.tech** ou **Supabase** e copie a `DATABASE_URL`.
2. Suba este repositório no GitHub e conecte no **Render.com** (*New → Blueprint* usando `render.yaml`, ou *Web Service*).
3. Configure as variáveis: `APP_ENV=production`, `DATABASE_URL`, `UPLOAD_STORAGE=db`, `APP_SECRET` e `INIT_*_PASS`.

### Opção 2 — Melhor Custo-Benefício sem hibernar (Railway ou Fly.io)
1. Conecte o GitHub no **Railway** (usa `Dockerfile` ou `Procfile` automaticamente).
2. Adicione um **Volume** montado em `/app/data` (ou adicione o serviço PostgreSQL do Railway).
3. Configure `APP_ENV=production`, `APP_SECRET`, `DB_PATH=/app/data/solutec.db`, `UPLOAD_DIR=/app/data/uploads` e `INIT_*_PASS`.

### Opção 3 — VPS com Docker (Hostinger, Contabo, Oracle Cloud, Hetzner)
```bash
cp .env.example .env
# Edite .env com APP_ENV=production, APP_SECRET e senhas fortes
docker compose up -d --build
```
Use **Caddy** ou **Nginx + Certbot** (ou **Coolify**) na frente para HTTPS automático com seu domínio próprio.

## Testes Automatizados

```bash
python -m unittest discover -s tests -v
```
