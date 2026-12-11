# SOLUTEC · Sistema de Gestão e Site Institucional

Sistema completo (Front-end + Back-end) para **SOLUTEC Polimentos e Parabrisas**, com site público, agendamento, cadastro de clientes, controle de estoque, emissão de recibo/nota fiscal, galeria com Instagram incorporado, mapa interativo e chat flutuante para WhatsApp.

## Estrutura do Projeto

```text
solutec_sistema/
├── run.py                      # Inicializador do servidor
├── .env.example                # Modelo de variaveis de ambiente
├── .gitignore
├── config/
│   └── parametros.json         # Parametros padrao (empresa, horarios, redes, servicos, estoque)
├── backend/
│   ├── requirements.txt        # Dependencias Python (FastAPI + Uvicorn)
│   ├── settings.py             # Leitura do .env e parametros.json
│   ├── database.py             # Persistencia em SQLite (data/solutec.db)
│   └── main.py                 # API REST, upload de imagens e servidor estatico
├── data/                       # Banco SQLite criado automaticamente na primeira execucao
└── frontend/
    ├── index.html              # Pagina principal
    ├── css/
    │   └── style.css           # Estilos completos (tema claro/escuro, responsivo, impressao)
    ├── js/
    │   ├── config.js           # Constantes e configuracoes padrao do front-end
    │   ├── api.js              # Integracao com a API FastAPI (com fallback para localStorage)
    │   └── app.js              # Logica do site publico, painel interno e ADM
    └── assets/
        ├── logo.jpg            # Logo padrao
        ├── video.mp4           # Video institucional
        └── uploads/            # Imagens enviadas pelo painel ADM
```

## Como Executar (Modo Completo com Back-end)

1. Crie e ative um ambiente virtual Python (recomendado):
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
3. Copie `.env.example` para `.env` e defina as senhas iniciais desejadas para os perfis `ADM`, `Dono` e `Funcionário`.
4. Inicie o servidor:
   ```bash
   python run.py
   ```
5. Acesse no navegador: `http://localhost:8000`

## Modo Offline (Sem Back-end)

Se preferir abrir apenas o `frontend/index.html` diretamente no navegador, o sistema detecta automaticamente que o servidor não está ativo e usa o `localStorage` do navegador como fallback.

## Endpoints da API

- `GET /api/health` — Verifica se a API está ativa
- `GET /api/state` — Retorna o estado completo salvo no SQLite
- `PUT /api/state` — Persiste alterações no SQLite
- `POST /api/login` — Autentica usuário
- `POST /api/upload` — Salva imagens enviadas pelo ADM em `frontend/assets/uploads/`
- `POST /api/reset` — Restaura o banco para os dados de `config/parametros.json`
