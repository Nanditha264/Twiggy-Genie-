# Twiggy Genie

**AI-powered food ordering platform** built as a strict TypeScript monorepo combining a responsive web app, a deterministic Express + PostgreSQL Commerce API, a remote Streamable HTTP MCP Server, Gemini-powered natural-language orchestration, real-time SSE streaming, and a 58-case automated evaluation framework.

## Overview

Twiggy Genie separates natural-language understanding (Gemini) from authoritative business rules (Commerce API + PostgreSQL). Users can browse or chat naturally to discover restaurants, inspect menus, manage carts, preview orders, explicitly confirm with a server-issued single-use confirmation ID, place orders, and track or cancel them in real time.

Exposing the exact 8 commerce tools over **remote Streamable HTTP MCP (`POST /mcp`)** lets both Twiggy's internal Genie agent and any compatible external AI assistant reuse identical Bearer-authenticated, backend-enforced operations with zero duplicated logic.

> See [ARCHITECTURE.md](ARCHITECTURE.md) for system diagrams, database ER schema, AI/MCP flows, and security boundaries.

## Key Features

- **Authentication & Profiles:** Registration, login, stateless logout, `bcryptjs` hashing, `HS256` JWTs, city/budget management, 4 diets (`veg`, `eggetarian`, `nonveg`, `jain`), 7 normalized allergens, and mandatory `POST /api/eval/token` creating fresh isolated evaluation users.
- **Discovery & Menus:** City/cuisine/keyword/price-band/open-status filters, inclusive & exclusive upper-bound ratings (`maxRating`, `maxRatingExclusive` for strict `< 4.0`), spice-range filtering (`0..5`, preserving `spice_level = 0`), dietary/allergen/budget safety, pagination, sorting, and deterministic Haversine ETA estimation.
- **Cart Management:** Persistent single-restaurant carts, `Serializable` concurrency safety against mixed-restaurant additions, Decimal INR totals, diet/allergen/open checks, budget warnings, `> ₹2,000` high-value flag, quantity edits, removal, clear, and atomic dish replacement (`POST /api/cart/replace-item`).
- **Secure Ordering & Simulator:** SHA-256 hashed single-use expiring confirmation IDs bound to user + canonical cart/profile snapshot, explicit `> ₹2,000` acknowledgement, atomic placement, cancellation (`PLACED`/`ACCEPTED`), history/tracking, and restart-safe DB-persisted lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
- **Genie AI & MCP Server:** `@google/genai` (`gemini-3.8-flash` primary, `gemini-3.5-flash-lite` transient fallback), strict Zod intent extraction, multi-turn context retention, prompt-injection framing, and stateless Streamable HTTP MCP server exposing the exact 8 required tools.
- **Real-Time Streaming (SSE):** Versioned SSE protocol (`1.0`), real incremental Gemini text streaming, live expandable MCP tool-call trace accordions, stream cancellation, live order status updates, and bounded reconnect with REST reconciliation.
- **Automated Evaluation:** 58-case dataset (all 40 supplied `intents.json` scenarios + 18 adversarial cases) with offline deterministic (`Mode A`), live MCP + PostgreSQL (`Mode B`), and opt-in live Gemini (`Mode C`) modes.

## Technology Stack

| Layer                             | Technologies                                                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Monorepo & Runtime**            | Node.js `>= 20.0.0`, `pnpm` `10.34.10` workspaces, TypeScript `^5.8.2` (strict)                              |
| **Frontend (`apps/web`)**         | React `^19.0.0`, Vite `^6.2.0`, Tailwind CSS `^4.1.0`, React Router `^7.5.0`, Axios `^1.8.4`, `lucide-react` |
| **Backend (`apps/commerce-api`)** | Express `^4.21.2`, Helmet `^8.1.0`, CORS `^2.8.5`, `express-rate-limit` `^8.7.6`, `dotenv`, `tsx`            |
| **Database**                      | PostgreSQL `16+`, Prisma `^6.6.0` (5 ordered migrations)                                                     |
| **AI (`packages/agent-core`)**    | `@google/genai` `^3.12.0` (`gemini-3.8-flash` primary, `gemini-3.5-flash-lite` fallback)                     |
| **MCP (`apps/mcp-server`)**       | `@modelcontextprotocol/sdk` `^1.32.3`, Streamable HTTP (`POST /mcp`)                                         |
| **Validation & Auth**             | Zod `^3.24.2` (`^3.25.76` in `agent-core`), `bcryptjs` `^3.0.3`, `jsonwebtoken` `^9.0.3`                     |
| **Testing & Quality**             | Vitest `^3.0.9`, Supertest `^7.0.0`, Testing Library, ESLint `^9.22.0`, Prettier `^3.5.3`                    |
| **CI**                            | GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml))                                        |

## Repository Structure

```text
.
├── apps/
│   ├── web/               # React 19 + Vite + Tailwind v4 web application
│   ├── commerce-api/      # Express API, Prisma schema/migrations, seed, simulator, eval runner
│   └── mcp-server/        # Official MCP SDK Streamable HTTP server (8 tools)
├── packages/
│   ├── shared-types/      # Domain, API, MCP, agent & streaming TypeScript contracts
│   ├── validation/        # Shared Zod schemas, normalizers & SSE serialization/redaction
│   └── agent-core/        # Gemini provider, intent extractor, safety policy, orchestrator
├── dataset/
│   ├── raw/               # Canonical JSON datasets (120 restaurants, 3,000 dishes, 40 intents) + CSVs
│   └── README.md          # Dataset provenance, counts & documented anomalies
├── evaluation/
│   ├── datasets/          # 58-case evaluation-cases.json
│   └── README.md          # Evaluation modes, metrics & usage
├── .github/workflows/
│   └── ci.yml             # Quality, Prisma, build, unit, PG integration & eval pipeline
├── .env.example           # Safe environment variable template (placeholders only)
├── ARCHITECTURE.md        # System architecture, ER diagram, AI/MCP & security design
└── package.json           # Workspace scripts
```

## Quick Start (Local Development)

**Prerequisites:** Node.js `>= 20.0.0`, `pnpm` `>= 9.0.0`, PostgreSQL `16+`.

```powershell
# 1. Install dependencies
pnpm install

# 2. Create local .env from template (never commit .env)
Copy-Item .env.example .env
# Edit .env with your DATABASE_URL, a >=32-char JWT_SECRET, and optional GEMINI_API_KEY

# 3. Generate Prisma Client and apply migrations
pnpm prisma:generate
pnpm prisma:migrate:deploy

# 4. Seed & verify canonical dataset (idempotent: 120 restaurants, 3,000 dishes, 7 allergens)
pnpm db:seed
pnpm db:verify

# 5. Build all workspace packages and apps
pnpm build

# 6. Run all 3 services (separate terminals)
pnpm dev:mcp    # http://127.0.0.1:4100/mcp  (health: /health)
pnpm dev:api    # http://localhost:4000       (health: /api/health)
pnpm dev:web    # http://localhost:5173
```

## Environment Variables

Copy [.env.example](.env.example) to `.env`. Backend secrets are **never** exposed to `apps/web` (Vite loads only `VITE_*` and `WEB_PORT`).

| Variable                                   | Scope        | Purpose                                                  | Default / Example                                                           |
| ------------------------------------------ | ------------ | -------------------------------------------------------- | --------------------------------------------------------------------------- |
| `NODE_ENV`                                 | API, MCP     | Runtime mode (`production` enables fail-fast env guards) | `development`                                                               |
| `PORT` / `CORS_ORIGIN`                     | API          | HTTP port & explicit allowed frontend origin(s)          | `4000` / `http://localhost:5173`                                            |
| `DATABASE_URL`                             | API, MCP     | PostgreSQL connection URL                                | `postgresql://postgres:CHANGE_ME@localhost:5432/twiggy_genie?schema=public` |
| `TEST_DATABASE_URL`                        | Tests / Eval | Disposable PostgreSQL DB for integration & eval suites   | optional                                                                    |
| `JWT_SECRET` / `JWT_EXPIRES_IN`            | API, MCP     | Shared `>= 32`-char `HS256` signing secret & TTL         | required in production / `24h`                                              |
| `CONFIRMATION_EXPIRY_MINUTES`              | API          | Order confirmation token lifetime (`1..60`)              | `5`                                                                         |
| `ORDER_SIMULATOR_INTERVAL_MS`              | API          | Order simulator poll interval (ms)                       | `15000`                                                                     |
| `ORDER_HIGH_VALUE_THRESHOLD_INR`           | API          | Threshold requiring explicit extra confirmation          | `2000`                                                                      |
| `MCP_HOST` / `MCP_PORT` / `MCP_PATH`       | MCP          | Bind host (`0.0.0.0` in containers), port & path         | `127.0.0.1` / `4100` / `/mcp`                                               |
| `MCP_ALLOWED_ORIGINS`                      | MCP          | Explicit allowed origin(s) for MCP CORS                  | `http://localhost:5173`                                                     |
| `MCP_SERVER_URL`                           | API          | URL used by `@twiggy/agent-core` MCP client              | `http://127.0.0.1:4100/mcp`                                                 |
| `GEMINI_API_KEY`                           | API          | Server-side Google Gemini API key                        | required for live AI                                                        |
| `GEMINI_MODEL` / `GEMINI_FALLBACK_MODELS`  | API          | Primary model & comma-separated transient fallbacks      | `gemini-3.8-flash` / `gemini-3.5-flash-lite`                                |
| `GEMINI_TIMEOUT_MS` / `GEMINI_MAX_RETRIES` | API          | Per-attempt timeout & bounded retry count                | `20000` / `2`                                                               |
| `AGENT_MAX_TOOL_CALLS`                     | API          | Max MCP tool calls per conversation turn                 | `6`                                                                         |
| `WEB_PORT` / `VITE_API_BASE_URL`           | Web          | Dev port & browser-safe API base URL                     | `5173` / `http://localhost:4000/api`                                        |

## Required Evaluation Token & MCP Contracts

- **`POST /api/eval/token`** — accepts `{ "diet": "veg"|"eggetarian"|"nonveg"|"jain", "allergens": [...], "city": "...", "budget": 500 }` (all 4 fields required) and returns HTTP `201` with `{ "token": "<jwt>" }` for a freshly created isolated user.
- **MCP Endpoint (`POST /mcp`)** — stateless Streamable HTTP requiring `Authorization: Bearer <JWT>`. Exact 8 tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

## Key Commands

| Command                                                              | Purpose                                                              |
| -------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `pnpm dev` / `dev:api` / `dev:web` / `dev:mcp`                       | Start development servers                                            |
| `pnpm build` / `pnpm typecheck`                                      | Build and strict-typecheck all 6 workspaces                          |
| `pnpm lint` / `pnpm format:check`                                    | ESLint & Prettier verification                                       |
| `pnpm prisma:generate` / `prisma:validate` / `prisma:migrate:deploy` | Prisma client, schema & migrations                                   |
| `pnpm db:seed` / `pnpm db:verify`                                    | Idempotent seed & PostgreSQL integrity checks                        |
| `pnpm test`                                                          | Unit tests across workspaces                                         |
| `pnpm test:security`                                                 | Dedicated adversarial & security suite (live DB + MCP)               |
| `pnpm test:integration`                                              | Full PostgreSQL, API, SSE & MCP SDK integration suite                |
| `pnpm eval:deterministic`                                            | Mode A — offline deterministic rules evaluation (58 cases)           |
| `pnpm eval:integration`                                              | Mode B — live MCP + PostgreSQL evaluation with mocked LLM (58 cases) |
| `pnpm eval:live`                                                     | Mode C — opt-in live Gemini evaluation (requires `GEMINI_API_KEY`)   |
| `pnpm test:gemini:smoke`                                             | Opt-in live Gemini structured-output smoke test                      |

## Verified Test & Evaluation Summary

- **Quality checks:** Prettier (`0`), ESLint (`0` errors, `5` HMR warnings), Prisma validate (`0`), Typecheck (`6/6`), Production build (`6/6`).
- **Automated tests:** Unit **`94` passed** (`16` files), Security **`5` passed** (`1` file), Integration + MCP **`48` passed** (`10` files) — `0` skipped.
- **Evaluation:** Mode A **`58/58`** (`100%` TSR, `0` safety failures), Mode B **`58/58`** (`100%` TSR, `0%` CVR, `0` safety failures, avg `1.79` tool calls, P95 `77 ms`).
  _(Mode B mocks Gemini at the `LlmProvider` boundary to verify orchestration, MCP, PostgreSQL state, and safety deterministically; reported token counts are synthetic mock metadata, not real Gemini billing.)_

## Security Highlights

- `bcryptjs` password hashing, `HS256` JWTs shared across REST + MCP, and strict `userId` scoping on every resource (`404` on cross-user access).
- Dietary (`veg`/`eggetarian`/`nonveg`/`jain`) and normalized allergen enforcement in backend discovery, cart, preview, and placement — prompts and query params can only narrow restrictions.
- Prompt-injection defense across all 8 seeded adversarial descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`).
- CSPRNG single-use SHA-256 hashed confirmation IDs bound to canonical cart+profile snapshots, expiring automatically and requiring explicit `> ₹2,000` acknowledgement.
- Fail-fast production env guards, `x-request-id` sanitization, recursive SSE secret redaction, and `VITE_*`-only frontend env loading.

## Known Limitations

- Rate limiters and `OrderEventBus` are process-local (single-instance safe; Redis recommended before horizontal scaling).
- Stateless JWTs have no server-side revocation list prior to expiry (`JWT_EXPIRES_IN`).
- Upstream `gemini-3.8-flash` occasionally hits transient `429`/`503`/`TIMEOUT`, triggering fallback to `gemini-3.5-flash-lite`.
- The 8 required MCP tools include `add_to_cart` without per-item decrement/removal (supported via REST `PATCH`/`DELETE`/`POST /api/cart/replace-item`).
- Distinct seed dishes can share identical display names (e.g., `D2857`/`D2858`), preserved verbatim from the dataset.

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — System design, ER diagram, AI/MCP flows & security boundaries
- [dataset/README.md](dataset/README.md) — Canonical dataset counts, provenance & documented anomalies
- [evaluation/README.md](evaluation/README.md) — 58-case evaluation framework & modes
- [.github/workflows/ci.yml](.github/workflows/ci.yml) — Automated CI workflow

## License

No `LICENSE` file is included in this repository. Prepared as an evaluation/submission project using the Twiggy Genie v1 dataset.
