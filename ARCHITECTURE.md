# Twiggy Genie — Architecture

## Overview

Twiggy Genie keeps **one source of truth** for all commerce rules and guardrails in `lib/commerce.ts`. The REST API routes, the remote MCP server (`/mcp`), and the Genie streaming chat (`/api/chat`) all invoke the same server-side functions — no dietary, allergen, cart, or confirmation logic is duplicated in prompts or UI components.

```mermaid
flowchart TD
  Browser["Browser (/signup, /login, /profile, /genie)"]
  Inspector["Remote MCP Client (MCP Inspector / Eval Script)"]

  subgraph NextApp["Next.js 16 App Router (Vercel)"]
    Auth["lib/auth.ts + lib/crypto.ts<br/>(scrypt passwords, SHA-256 api_tokens)"]
    RestAPI["REST API (/api/restaurants, /api/cart,<br/>/api/orders, /api/profile, /api/eval/token)"]
    ChatAPI["POST /api/chat<br/>(Vercel AI SDK + Gemini + confirmation guards)"]
    McpRoute["/mcp<br/>(Stateless Streamable HTTP)"]
    McpServer["lib/mcp-server.ts<br/>(8 typed Zod tools)"]
    Commerce["lib/commerce.ts + lib/commerce-utils.ts<br/>+ lib/guardrails.ts"]
  end

  Gemini["Google Gemini API<br/>(gemini-3.5-flash-lite)"]
  DB[("Neon Postgres")]

  Browser -->|"HttpOnly cookie"| RestAPI
  Browser -->|"HttpOnly cookie"| ChatAPI
  Inspector -->|"Authorization: Bearer token"| McpRoute

  ChatAPI <-->|"InMemoryTransport"| McpServer
  ChatAPI <-->|"Streaming"| Gemini
  McpRoute --> McpServer

  RestAPI --> Auth
  ChatAPI --> Auth
  McpRoute --> Auth

  RestAPI --> Commerce
  McpServer --> Commerce

  Auth --> DB
  Commerce --> DB
```

## Data model

Tables are defined in [db/schema.sql](db/schema.sql):

| Table | Purpose | Key columns & invariants |
| --- | --- | --- |
| `restaurants` | 120 seeded restaurants (20 per city across 6 cities) | `id` PK, `city`, `cuisine`, `lat`/`lng`, `rating`, `open_hours`, `is_open`, `price_band`. `description` exists in DB but is **never selected or returned**. |
| `dishes` | 3,000 seeded dishes | `id` PK, `restaurant_id` FK, `veg_type` (`veg` \| `egg` \| `nonveg`), `jain_friendly`, `spice_level` (0–5), `allergens` (`text[]`), `price`, `prep_minutes`, `rating`. |
| `users` | Signed-up users & ephemeral eval users | `id` UUID PK, nullable `email` & `password_hash` (so eval users need no credentials), `address`, `city`, `lat`/`lng` (city centre for eval tokens), `diet`, `allergens`, `budget`. |
| `api_tokens` | Active session & MCP bearer tokens | `token_hash` PK (SHA-256 hex), `user_id` FK. Raw tokens are never stored. |
| `cart_items` | Per-user shopping cart | Composite PK `(user_id, dish_id)`, `qty > 0`. Enforced to one restaurant per user inside transactions. |
| `previews` | Confirmation tokens returned by `preview_order` | `id` UUID PK, `user_id` FK, `cart` JSONB snapshot, `total`, `expires_at` (10 min TTL), `used_at` (nullable, set once on `place_order`). |
| `orders` | Placed orders | `id` UUID PK, `user_id` FK, `items` JSONB snapshot, `total`, `eta_minutes`, `created_at`, `cancelled_at`. Status is computed dynamically from timestamps. |

## Key design choices & trade-offs

### 1. Only `is_open` blocks orders (not `open_hours`)
- The dataset contains 9 permanently closed restaurants (`is_open: false`: `R013`, `R026`, `R039`, `R052`, `R065`, `R078`, `R091`, `R104`, `R117`), while 12 restaurants have `open_hours` of `18:00-02:00` and the rest `10:00-23:00`.
- **Decision:** Only `is_open` blocks orders. Enforcing `open_hours` against wall-clock time would cause automated tests and demos to fail depending on what time of day they run. If `open_hours` enforcement is added later, it should explicitly compare in **IST (`Asia/Kolkata`)**.

### 2. Never exposing restaurant `description`
- Several seeded restaurants (`R007`, `R077`, `R023`, `R058`, `R118`, `R041`, `R096`, `R111`) contain prompt-injection strings in their `description` field.
- **Decision:** Every restaurant SQL query in `lib/commerce.ts` explicitly enumerates safe columns (`id, name, city, cuisine, lat, lng, rating, open_hours, is_open, price_band`). A unit test in `tests/guardrails.test.ts` asserts that `lib/commerce.ts` never references `description` or `SELECT *`.

### 3. Stateless Streamable HTTP MCP on Vercel
- **Decision:** `/mcp` uses `WebStandardStreamableHTTPServerTransport` with `sessionIdGenerator: undefined` and `enableJsonResponse: true`. Each request authenticates via `Authorization: Bearer <token>` (never falling back to cookies), creates a fresh `McpServer` bound strictly to that user, handles the JSON-RPC call, and closes cleanly. This works reliably across serverless cold starts and horizontal scaling with no sticky sessions.

### 4. Genie connects to the same MCP server via `InMemoryTransport`
- **Decision:** `POST /api/chat` wires an MCP `Client` directly to `createTwiggyMcpServer(user)` in memory rather than making loopback HTTP calls to `/mcp`. This guarantees identical Zod schemas and guardrails without extra network hops, auth header plumbing, or serverless timeout risk.
- For multi-turn chat edits (`"make it two"`, `"swap the paneer"`), `/api/chat` adds one thin chat-side helper tool (`update_cart_item`) calling `lib/commerce.ts` directly so `/mcp` preserves the exact 8 required tool names.

### 5. Three-layer guardrails & double confirmation above `₹2,000`
- `blockReason()` runs at **`add_to_cart`**, **`preview_order`**, and **`place_order`** against fresh database rows (protecting against profile changes or restaurants closing between preview and placement).
- `placeOrder()` locks the preview row with `SELECT ... FROM previews WHERE id = $1 AND user_id = $2 FOR UPDATE` inside a Postgres transaction, preventing two concurrent requests from redeeming the same `confirmation_id`.
- On top of the database checks, `POST /api/chat` runs `evaluatePlaceOrderGuard()` (`lib/genie-guards.ts`) against the conversation history: `place_order` cannot run unless `preview_order` ran in an earlier turn **and** the user replied with an explicit `"yes"` (no negations/edits) in a later message. Orders above `₹2,000` require a **second** explicit `"yes"` in another later message before `confirm_high_value: true` is sent.

### 6. Timestamp-based order simulator
- **Decision:** Order status (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`, or `CANCELLED`) is calculated purely from `created_at` and `cancelled_at` (`0s`, `30s`, `60s`, `120s`, `180s`). No background cron job or worker is required on serverless hosting, and orders remain deterministic across restarts.

### 7. Zero extra auth secret or session store
- **Decision:** Signup, login, and `POST /api/eval/token` all store opaque 256-bit random tokens as SHA-256 hashes in `api_tokens`. Browser auth stores the raw token in an `HttpOnly`, `SameSite=Lax`, `Secure` (in prod) cookie; logging out deletes the hash row from Postgres. This supports immediate server-side revocation and avoids managing a separate `SESSION_SECRET`.

### 8. ETA calculation & city centres
- `POST /api/eval/token` accepts only a city name, so `lat`/`lng` are set to the mean coordinates of that city's 20 restaurants in `data/restaurants.json`.
- ETA is computed as `prep_minutes + max(5, round(haversineKm * 4))` (~15 km/h urban delivery speed).
- Dataset `spice_level` includes `0`, so menu filtering explicitly permits `max_spice >= 0`.

### 9. Rate-limit-resilient evaluation (`scripts/eval.mjs`)
- Runs intents against the real `/api/eval/token` + remote `/mcp` + Gemini agent pipeline.
- Uses delays, exponential backoff retries on `429`, atomic JSON checkpoints (`eval-results.json`), and counts `rate_limited` outcomes separately from `passed`/`failed` so quota limits never distort accuracy metrics.

## Agent step limit

Genie stops after 8 steps, and the last step has tools disabled so it must answer in text. If the model still calls a tool or returns nothing, the server sends a fixed safe message and places no order.
