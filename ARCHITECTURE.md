# Twiggy Genie — System Architecture

Twiggy Genie is a **TypeScript modular-monolith monorepo** powered by `pnpm` workspaces. It separates natural-language interpretation (Gemini) from authoritative commerce rules and persistence (Commerce API + PostgreSQL), exposing the same business operations to both the web application and external AI clients via the **Model Context Protocol (MCP)**.

**Core invariant:** **The AI interprets natural language and proposes actions; the Commerce API and PostgreSQL are the sole authority for security, dietary/allergen safety, pricing, ownership, and order placement.**

---

## 1. High-Level System Architecture

```mermaid
flowchart LR
  subgraph Clients["Clients"]
    Web["Twiggy Genie Web App\n(React 19 + Vite 6 + Tailwind v4)"]
    ExtMCP["External MCP Clients /\nMCP Inspector"]
  end

  subgraph Backend["Backend Services"]
    API["Commerce API\n(Express 4 + TS + Zod)\nREST + SSE + Order Simulator"]
    MCP["MCP Server\n(Official SDK 1.32.3)\nStreamable HTTP POST /mcp"]
    Agent["@twiggy/agent-core\nIntent Extractor + Safety Policy\n+ Orchestrator"]
  end

  subgraph Infra["Persistence & AI"]
    PG[("PostgreSQL 16\n(Prisma 6 ORM)")]
    Gemini["Google Gemini API\n(@google/genai 3.12.0)\nServer-Side Only"]
  end

  Web -->|"HTTP + Bearer JWT\nSSE Streams"| API
  ExtMCP -->|"POST /mcp + Bearer JWT"| MCP
  API --> Agent
  Agent -->|"Structured Intent / Stream"| Gemini
  Agent -->|"POST /mcp + User JWT"| MCP
  API --> PG
  MCP -->|"Shared Commerce Services"| API
```

---

## 2. Monorepo Components

| Path                     | Package                | Responsibility                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/`              | `@twiggy/web`          | React 19 SPA: auth, profile & dietary/allergen preferences, restaurant/dish discovery, Genie chat with SSE streaming & expandable MCP tool-call accordions, live cart panel, order preview & confirmation, order history, live tracking, cancellation.                                                                                                                    |
| `apps/commerce-api/`     | `@twiggy/commerce-api` | Modular monolith source of truth: auth (`bcryptjs`, `HS256` JWT), `POST /api/eval/token`, discovery & Haversine ETA, cart rules & `Serializable` concurrency, hashed single-use confirmations, atomic orders, `OrderSimulatorService`, process-local `OrderEventBus`, SSE handlers, Prisma schema/migrations, dataset seed/verify scripts, and 58-case evaluation runner. |
| `apps/mcp-server/`       | `@twiggy/mcp-server`   | Stateless Streamable HTTP MCP server (`POST /mcp`, `GET /health`) exposing the exact 8 required tools by delegating directly to `DiscoveryService`, `CartService`, and `OrdersService` from `@twiggy/commerce-api` (zero duplicated business rules).                                                                                                                      |
| `packages/shared-types/` | `@twiggy/shared-types` | Pure TypeScript domain, API, auth, discovery, cart, order, MCP tool-name, agent, and SSE protocol contracts.                                                                                                                                                                                                                                                              |
| `packages/validation/`   | `@twiggy/validation`   | Reusable Zod schemas, allergen/city normalizers, and SSE serialization/redaction utilities (`formatSseEvent`).                                                                                                                                                                                                                                                            |
| `packages/agent-core/`   | `@twiggy/agent-core`   | Official `@google/genai` provider with bounded transient retries & fallback, strict Zod intent extraction, safety policy, MCP Streamable HTTP client adapter, conversation context manager, and bounded orchestrator. **Never imports Prisma.**                                                                                                                           |
| `dataset/raw/`           | —                      | Unmodified canonical dataset: `restaurants.json` (120), `dishes.json` (3,000), `intents.json` (40), reference CSVs, and source README.                                                                                                                                                                                                                                    |
| `evaluation/`            | —                      | 58-case evaluation dataset (`datasets/evaluation-cases.json` = 40 supplied intents + 18 adversarial cases) and runner guide.                                                                                                                                                                                                                                              |

---

## 3. Database Design (PostgreSQL + Prisma)

Five ordered additive migrations under `apps/commerce-api/prisma/migrations/`:

1. `20261222163000_init_catalog` — `restaurants`, `dishes`, `allergens`, `dish_allergens`
2. `20261223050000_add_users_and_profiles` — `users`, `user_allergens`
3. `20261223060000_add_carts` — `carts`, `cart_items`
4. `20261223070000_add_orders_and_confirmations` — `order_confirmations`, `orders`, `order_items`, `order_status_history`
5. `20261223080000_add_conversations` — `conversations`, `conversation_messages`

```mermaid
erDiagram
  RESTAURANTS ||--o{ DISHES : "serves"
  RESTAURANTS ||--o{ CARTS : "holds"
  RESTAURANTS ||--o{ ORDERS : "fulfills"
  DISHES ||--o{ DISH_ALLERGENS : "contains"
  ALLERGENS ||--o{ DISH_ALLERGENS : "tagged_on"
  USERS ||--o{ USER_ALLERGENS : "excludes"
  ALLERGENS ||--o{ USER_ALLERGENS : "restricted_by"
  USERS ||--o{ CARTS : "owns"
  CARTS ||--o{ CART_ITEMS : "contains"
  DISHES ||--o{ CART_ITEMS : "referenced_by"
  USERS ||--o{ ORDER_CONFIRMATIONS : "requests"
  CARTS ||--o{ ORDER_CONFIRMATIONS : "snapshotted_by"
  ORDER_CONFIRMATIONS ||--o| ORDERS : "authorizes"
  USERS ||--o{ ORDERS : "places"
  ORDERS ||--o{ ORDER_ITEMS : "contains"
  DISHES |o--o{ ORDER_ITEMS : "linked_from"
  ORDERS ||--o{ ORDER_STATUS_HISTORY : "records"
  USERS ||--o{ CONVERSATIONS : "owns"
  CONVERSATIONS ||--o{ CONVERSATION_MESSAGES : "contains"
```

### Key Data Integrity Decisions

- **Original IDs preserved:** `source_id` (`R001`–`R120`, `D0001`–`D3000`) stored alongside internal UUID primary keys.
- **Exact decimal math:** All prices/totals/coordinates use PostgreSQL `DECIMAL` (never floats).
- **Normalized allergens:** `allergens` + composite-key join tables (`dish_allergens`, `user_allergens`) power fast indexed exact exclusion.
- **Preserved dataset anomalies:** `spice_level = 0` (`430` dishes), `price_band` `1`–`3` (no `4` records), Intent #6 mismatch (`"Spice House 7"` vs. `R007` `"Dosa Junction 7"`), standalone context intents (`11, 18, 25, 32, 39`), and verbatim untrusted descriptions on the `8` prompt-injection restaurants (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`). See [dataset/README.md](dataset/README.md).
- **Idempotent seeding:** `apps/commerce-api/src/dataset/seed.ts` seeds only the JSON files (never CSVs) in validated transactions; safe to re-run repeatedly.

---

## 4. AI Orchestration & Multi-Turn Flow

```mermaid
sequenceDiagram
  autonumber
  participant U as User (Browser)
  participant API as Commerce API (/api/agent)
  participant Orch as AgentOrchestrator
  participant Gem as GeminiProvider
  participant MCP as MCP Server (/mcp)
  participant DB as PostgreSQL

  U->>API: POST /conversations/:id/messages/stream (Bearer JWT)
  API->>DB: Verify JWT, load owner-scoped conversation + profile, persist message
  API->>Orch: runTurn(message, profile, context, mcpClient, signal, onEvent)
  Orch->>Gem: Extract structured intent (strict Zod JSON)
  Note over Gem: Primary: gemini-3.8-flash<br/>Transient fallback: gemini-3.5-flash-lite
  Gem-->>Orch: ExtractedIntent
  Orch->>Orch: SafetyPolicy (non-weakening diet/allergens, allowlist, approval gate)
  loop Bounded tool calls (max AGENT_MAX_TOOL_CALLS = 6)
    Orch-->>API: SSE tool.started
    Orch->>MCP: POST /mcp (Bearer JWT)
    MCP->>DB: Execute shared Commerce API service
    DB-->>MCP: Authoritative state
    MCP-->>Orch: Structured result
    Orch-->>API: SSE tool.completed / tool.failed
  end
  Orch-->>API: Response (or real generateTextStream deltas for GENERAL_FOOD_QUERY)
  API->>DB: Persist message + sanitized toolTrace + optimistic-locked context
  API-->>U: SSE assistant.completed (raw confirmationId stripped)
```

- **Strict 12-intent extraction:** `SEARCH_RESTAURANTS`, `SEARCH_DISHES`, `GET_MENU`, `ADD_TO_CART`, `MODIFY_CART`, `VIEW_CART`, `PREVIEW_ORDER`, `PLACE_ORDER`, `TRACK_ORDER`, `CANCEL_ORDER`, `CLARIFICATION_REQUIRED`, `GENERAL_FOOD_QUERY`.
- **Context retention:** Persists `conversationalBudget`, `conversationalSpicePreference`, `conversationalMaxRating` / `conversationalMaxRatingExclusive` (e.g., strict `< 4.0`), `conversationalAllergens`, `activeRestaurantSourceId`, `lastRestaurants`, `lastDishes`, and `lastReferencedDishSourceId` with optimistic concurrency (`409 CONVERSATION_CONFLICT` on overlapping turns).
- **Clarify vs. act:** Acts deterministically when references and safety constraints resolve uniquely; otherwise asks one focused clarification question (uncertain allergen, ambiguous multi-item cart, missing confirmation preview, multiple active orders).
- **Prompt-injection framing:** Untrusted restaurant descriptions are wrapped inside `<untrusted_catalog_data>` delimiters and never override backend rules.

---

## 5. MCP Integration (`apps/mcp-server`)

- **Endpoint:** `POST /mcp` (stateless Streamable HTTP via `StreamableHTTPServerTransport({ sessionIdGenerator: undefined })`; `GET`/`DELETE` return `405`).
- **Health:** `GET /health` returns status, transport, path, and the 8 tool names.
- **Auth:** Every request requires `Authorization: Bearer <JWT>` verified by the Commerce API's `verifyAccessToken()` (`HS256`, issuer `twiggy-genie`). Per-request `McpServer` + transport instances guarantee zero cross-user session leakage.
- **Exact 8 required tools (strict Zod schemas, no client-supplied `userId`/`price`/`subtotal`):**
  1. `search_restaurants` → `DiscoveryService.searchRestaurants`
  2. `get_menu` → `DiscoveryService.getRestaurantMenu`
  3. `add_to_cart` → `CartService.addItem`
  4. `view_cart` → `CartService.validateCart`
  5. `preview_order` → `OrdersService.previewOrder`
  6. `place_order` → `OrdersService.placeOrder`
  7. `track_order` → `OrdersService.trackOrder`
  8. `cancel_order` → `OrdersService.cancelOrder`

---

## 6. Order Confirmation & Lifecycle Security

1. **Preview (`preview_order` / `POST /api/orders/preview`):** Validates cart, restaurant open status, diet, and allergens; generates a 32-byte CSPRNG `confirmationId`; stores **only its SHA-256 hash** (`token_hash`); hashes the canonical timestamp-free snapshot of user, diet, allergens, restaurant, items, and INR totals; sets expiry (`CONFIRMATION_EXPIRY_MINUTES`, default `5`) and `requiresAdditionalConfirmation = (total > 2000)`.
2. **Place (`place_order` / `POST /api/orders/place`):** Inside a `Serializable` PostgreSQL transaction, verifies token hash (`timingSafeEqual`), ownership, expiry, unused state, exact cart+profile snapshot match, restaurant availability, and explicit `highValueAcknowledged: true` for totals `> ₹2,000`. Atomically marks consumed, creates `Order` + `OrderItem[]` + `OrderStatusHistory`, and clears the cart.
3. **Lifecycle simulator (`OrderSimulatorService`):** Advances eligible orders deterministically using persisted `next_transition_at` timestamps:
   `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` (plus `REJECTED` from `PLACED`, and user cancellation from `PLACED`/`ACCEPTED`).
4. **Live SSE updates (`STREAM_PROTOCOL_VERSION = "1.0"`):** `GET /api/orders/:orderId/events` verifies ownership before streaming `order.connected`, post-commit `order.status_changed`, and `order.completed`. Chat streams use `POST /api/agent/conversations/:conversationId/messages/stream`.

---

## 7. Security Boundaries & Known Limitations

- **Dietary & allergen enforcement:** `veg` (veg only), `eggetarian` (veg + egg), `nonveg` (all), `jain` (`veg` + `jain_friendly = true`). Query parameters and AI prompts can only **narrow**, never weaken stored profile restrictions.
- **Deterministic ETA:** Haversine distance (`roadDistanceMultiplier = 1.3`, `25 km/h` assumed speed) + dish/restaurant `prep_minutes` using deterministic city coordinates when no user coordinates exist.
- **Frontend secret isolation:** `apps/web/vite.config.ts` loads only `VITE_*` and `WEB_PORT`. Backend secrets (`DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY`) stay strictly server-side.
- **Production startup guards:** `validateProductionEnv()` (API) and `validateMcpProductionEnv()` (MCP) fail fast in `NODE_ENV=production` on placeholder/missing `DATABASE_URL`, weak `JWT_SECRET` (`< 32` chars), or wildcard `*` CORS.
- **Sanitization & caps:** `x-request-id` regex guard, `sanitizeLogPath()`, `redactErrorText()`, `sanitizeTraceArguments()`, recursive SSE secret key redaction, `1 MB` JSON limit, per-user SSE cap (`5`), per-order subscriber cap (`20`).
- **Known architectural limitations:**
  - **Stateless JWTs:** No server-side revocation list before expiration (`JWT_EXPIRES_IN`).
  - **Process-local rate limiters & `OrderEventBus`:** Safe for single-instance deployment; Redis pub/sub and shared rate-limit store are recommended before multi-replica horizontal scaling. Reconnecting SSE clients always reconcile against authoritative REST state.
  - **Snapshot-mismatch flag:** The SHA-256 snapshot check reliably blocks stale confirmations, though updating `invalidatedAt` inside a rolled-back transaction is not persisted.
  - **MCP cart tool scope:** Per specification, the exact 8 tools include `add_to_cart` without single-item removal/decrement (supported via REST `PATCH`/`DELETE`/`POST /api/cart/replace-item`).
