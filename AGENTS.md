# Repository Guidelines

## Project Structure

This repository contains two independent npm projects:

- `frontend-rag-bot/src/app/` contains providers and routing; `src/features/` holds feature modules; `src/shared/` contains shared API and role layouts. Existing chat components and logger remain in `src/components/` and `src/utils/`; static assets live in `public/` and `src/assets/`.
- `backend-rag-bot/src/app.js` composes the Express middleware and routes; `src/http/` contains shared HTTP middleware; `src/features/` is reserved for marketplace domains. Existing RAG routes, controller, service, MongoDB configuration, prompts, and retrieval filters remain in place.
- `backend-rag-bot/docs/` contains source documents for ingestion; `backend-rag-bot/tests/` contains Node.js tests.

Install dependencies and run commands from the relevant project directory.

## Development and Build Commands

Frontend, from `frontend-rag-bot/`:

- `npm run dev` starts the Vite development server.
- `npm run build` creates the production bundle in `dist/`.
- `npm run lint` runs Oxlint.
- `npm test` runs Vitest component tests.

Backend, from `backend-rag-bot/`:

- `npm run server` starts the HTTP API on port 8000 by default.
- `npm test` runs the Node built-in test runner.
- `npm run dev` runs the command-line RAG prompt, not the HTTP server.
- `npm run db:init` initializes marketplace validators and indexes in the configured marketplace database.
- `npm run db:seed` idempotently seeds configured catalog categories/products; set seed counts in the backend environment.

## Style and Naming

Use ES modules throughout. Match the existing formatting: double-quoted strings and semicolons in backend files; follow the nearby file’s style in frontend files. Use PascalCase for React component files and exports (for example, `ChatInput.jsx`), and camelCase for utilities, services, and functions. Keep API, retrieval, and UI responsibilities in their existing directories.

## Testing

Frontend tests use Vitest, Testing Library, and jsdom; place `*.test.jsx` beside the app or feature they cover and run `npm test` from `frontend-rag-bot/`. Backend tests use `node:test` and `node:assert/strict`; name test files `*.test.js` under `backend-rag-bot/tests/` and run them with `npm test` from `backend-rag-bot/`. No coverage threshold is configured. Run frontend lint and build for frontend changes.

## Configuration and Data Safety

The backend requires `MONGO_URI`, `GOOGLE_API_KEY`, `LLM_MODEL`, and `EMBEDDING_MODEL`; marketplace data uses `MARKETPLACE_DB_NAME` (default `nutricart_marketplace`) and 15-minute configurable reservations. The frontend can set `VITE_API_BASE_URL`; otherwise it targets `http://localhost:8000`. Keep credentials in local environment files and never commit secrets. `backend-rag-bot/src/storeDocuments.js` clears the `rag_collection` before importing; do not use it to seed marketplace data.

## Commits and Pull Requests

Git history is not available in this checkout, so no existing commit convention can be confirmed. Use short imperative commit subjects. In pull requests, describe the behavior change, list affected app(s), include verification commands and results, and attach screenshots for visible UI changes. Link an issue when applicable.
