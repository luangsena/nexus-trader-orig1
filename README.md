# NEXUS TRADER

Frontend (Vite + React + TypeScript) para análise de gráficos com IA.

## Publicar em público (sem localhost)

Veja o guia completo: **[docs/DEPLOY.md](./docs/DEPLOY.md)**.

Resumo rápido:
- **Frontend**: pode ser publicado na **Vercel**, **Netlify** ou **GitHub Pages** (já inclui `vercel.json`, `netlify.toml` e workflow de Pages).
- **Gateway de IA** (`ai-gateway/`): precisa ser publicado separadamente (Render/Railway/Fly/VPS) para a análise funcionar.
- Configure a URL do gateway no frontend com a variável `VITE_AI_GATEWAY_URL`.

## Variáveis de ambiente

- `VITE_AI_GATEWAY_URL` — URL pública do gateway (ex.: `https://seu-gateway.onrender.com`)
- `VITE_BASE_PATH` — base path do build (use `/` na Vercel/Netlify; o workflow de Pages define automaticamente)

Modelos:
- `.env.example` (local)
- `.env.production.example` (produção)

## Desenvolvimento local

```bash
npm install
npm run dev
```

Gateway local (em outro terminal):
```bash
cd ai-gateway
npm install
npm start
```

## Build

```bash
npm run build
npm run preview
```

## Estrutura

- `src/` — frontend
- `ai-gateway/` — backend/gateway de IA (Node/Express)
- `docs/DEPLOY.md` — passo a passo de publicação pública
- `.github/workflows/deploy.yml` — deploy automático no GitHub Pages
