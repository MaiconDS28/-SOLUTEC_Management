# SOLUTEC · Sistema de Gestão e Site Institucional (v4.0)

Sistema completo (Front-end + Back-end) para **SOLUTEC Polimentos e Parabrisas**, com site público institucional, solicitação de orçamento com envio de fotos, agendamento de visitas, painel administrativo com gráficos, Kanban com arrastar e soltar, cadastro de clientes, controle de estoque, emissão de recibo/OS multi-itens com baixa automática no estoque, galeria com Instagram incorporado, mapa interativo e chat flutuante para WhatsApp.

## Principais Melhorias (v4.0)

- **Segurança no Back-end**:
  - Senhas armazenadas com **hash PBKDF2-HMAC-SHA256** (migração automática de senhas antigas).
  - Autenticação via **token assinado HMAC-SHA256 (`Authorization: Bearer`)**.
  - Separação total entre **API pública** (`/api/public/state`, `/api/public/solicitacoes`, `/api/public/upload`) e **API interna autenticada** (`/api/state`, `/api/upload`, `/api/reset`, `/api/backup`).
  - Visitantes públicos nunca recebem lista de usuários, senhas, tokens, clientes ou faturamento.
  - Validação de uploads por **assinatura binária (magic bytes)** — bloqueia arquivos falsos e SVG/XSS.
  - Rate limiting para login e envios públicos + SQLite em modo **WAL** com bloqueio thread-safe.
- **Experiência & Funcionalidades no Front-end**:
  - **Menu lateral responsivo (drawer mobile)** com barra superior fixa em celulares.
  - **Indicador ao vivo** de loja aberta/fechada e selo de sincronização com o servidor.
  - **Dashboard** com gráfico de faturamento dos últimos 6 meses e distribuição por forma de pagamento.
  - **Agenda Kanban** com drag-and-drop entre etapas, aviso de conflito de horário e campo de observações.
  - **Recibo / OS** com múltiplos itens (serviço + peças do estoque com baixa automática), logo, CNPJ/CPF, chave Pix e impressão limpa em página única.
  - **Orçamento público com fotos reais** salvas no servidor e visualizáveis em lightbox no painel interno.
  - **Administração organizada em abas** e correção dos campos de busca que perdiam foco ao digitar.

## Estrutura do Projeto

```text
solutec_sistema/
├── run.py                      # Inicializador do servidor
├── .env.example                # Modelo de variáveis de ambiente
├── config/
│   └── parametros.json         # Parâmetros padrão da oficina
├── backend/
│   ├── requirements.txt        # Dependências Python (FastAPI + Uvicorn)
│   ├── security.py             # Hash PBKDF2, tokens HMAC, validação de imagem e rate limit
│   ├── settings.py             # Leitura do .env e parametros.json
│   ├── database.py             # SQLite WAL thread-safe e isolamento de perfis
│   └── main.py                 # API REST pública/privada, upload e servidor estático
├── tests/
│   └── test_api.py             # Testes automatizados da API e segurança
├── data/                       # Banco SQLite criado automaticamente
└── frontend/
    ├── index.html              # Página principal
    ├── css/style.css           # Tema claro/escuro, mobile drawer, impressão
    ├── js/config.js            # Constantes e estado padrão
    ├── js/api.js               # Cliente API com Bearer Auth e fallback offline
    ├── js/app.js               # Site público, painel interno e ADM
    └── assets/                 # Logo, vídeo e uploads
```

## Como Executar

1. Crie e ative um ambiente virtual Python:
   ```bash
   python -m venv .venv
   # Windows:
   .venv\Scripts\activate
   # Linux/Mac:
   source .venv/bin/activate
   ```
2. Instale as dependências:
   ```bash
   pip install -r backend/requirements.txt
   ```
3. Copie `.env.example` para `.env` e defina suas senhas iniciais.
4. Inicie o servidor:
   ```bash
   python run.py
   ```
5. Acesse no navegador: `http://localhost:8000`

## Endpoints da API

### Públicos
- `GET /api/health` — Status do serviço
- `GET /api/public/state` — Dados públicos do site e horários ocupados (anonimizados)
- `POST /api/public/solicitacoes` — Registra orçamento ou pedido de visita
- `POST /api/public/upload` — Envia foto de veículo para orçamento

### Autenticados (`Authorization: Bearer <token>`)
- `POST /api/login` — Autentica usuário e retorna token
- `GET /api/me` — Valida sessão ativa
- `GET /api/state` — Retorna estado interno (sem hashes de senha)
- `PUT /api/state` — Persiste alterações respeitando permissões do perfil
- `POST /api/upload` — Upload de mídia interna
- `GET /api/backup` — Backup completo em JSON (somente ADM)
- `POST /api/reset` — Restaura dados iniciais (somente ADM)
