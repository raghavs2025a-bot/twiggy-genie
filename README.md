# Twiggy Genie

Dietary-safe food ordering platform built with Next.js (App Router, TypeScript), Neon Postgres, a stateless remote MCP server (`/mcp`), and a streaming Gemini chat agent (`/genie`) with server-enforced guardrails.

**Live link:** https://twiggy-genie-mu-nine.vercel.app

## Features & status

| Requirement | Status | Details |
| --- | --- | --- |
| **M1** Auth & profile | Done | Email/password signup & login (`scrypt` + random salt), opaque SHA-256-hashed tokens in `api_tokens`, `HttpOnly` session cookie, profile page (`/profile`) with address, city, diet, allergens, default budget |
| **M2** Commerce API | Done | Search filters (cuisine, veg, price, price band, rating, ETA = prep + distance travel), menus, single-restaurant carts, timestamp-based order lifecycle (`PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`, `CANCELLED`), closed restaurants blocked |
| **M3** Remote MCP server | Done | Stateless Streamable HTTP at `/mcp` using `@modelcontextprotocol/sdk`, per-user Bearer token, exact 8 tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) with typed Zod input & output schemas; row-locked single-use expiring `confirmation_id` |
| **M4** Genie streaming chat | Done | `/genie` uses Vercel AI SDK + Gemini (`gemini-3.5-flash-lite`) connected to the same MCP server over `InMemoryTransport`, visible tool-call cards, live cart panel, multi-turn edits, clarifying question on ambiguity, server-side preview + `"yes"` guard |
| **M5** Code-enforced guardrails | Done | `blockReason()` runs at `add_to_cart`, `preview_order`, and `place_order`; blocks allergens, diet violations, closed restaurants; second explicit confirmation required above `₹2,000`; restaurant `description` never queried or returned (mitigates prompt injection) |
| **M6** End-to-end eval | Ready to run | `npm run eval` runs 25+ intents from `data/intents.json` against `/api/eval/token` and `/mcp` with rate-limit retries and resume support |

## Tech stack

- **Framework:** Next.js 16 (App Router, TypeScript, Tailwind CSS)
- **Database:** Neon Postgres (`pg`)
- **MCP:** `@modelcontextprotocol/sdk` (`WebStandardStreamableHTTPServerTransport`, stateless mode for Vercel)
- **AI chat:** Vercel AI SDK (`ai`, `@ai-sdk/react`, `@ai-sdk/google`) with `gemini-3.5-flash-lite`
- **Tests:** Node built-in `node:test` (`npm test` — 21 unit tests passing)

## Local setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` and fill in your values (never commit `.env.local`):
   ```bash
   cp .env.example .env.local
   ```
   Required variables:
   - `DATABASE_URL` — Neon Postgres connection string
   - `GOOGLE_GENERATIVE_AI_API_KEY` (or `GEMINI_API_KEY`) — Google AI Studio key
   - Optional: `GEMINI_MODEL` (defaults to `gemini-3.5-flash-lite`)
3. Seed the database (120 restaurants, 3,000 dishes):
   ```bash
   node --env-file=.env.local scripts/seed.mjs
   ```
4. Run tests and dev server:
   ```bash
   npm test
   npm run dev
   ```
   Open `http://localhost:3000`.

## Test login

To test in a browser (including incognito), create your own account at `/signup` (choose city, diet, allergens, address, and optional default budget), then open `/genie` or `/profile`. No hardcoded credentials are committed to this repository.

## How to get an MCP bearer token

Call `POST /api/eval/token` to create a fresh user with any profile and receive a per-user bearer token (only its SHA-256 hash is stored in Postgres):

```powershell
# PowerShell
$res = Invoke-RestMethod -Method Post `
  -Uri "https://twiggy-genie-mu-nine.vercel.app/api/eval/token" `
  -ContentType "application/json" `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$res.token
```

```bash
# curl
curl -X POST https://twiggy-genie-mu-nine.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Use that token with any Streamable HTTP MCP client (such as `npx @modelcontextprotocol/inspector`):
- **Transport:** `Streamable HTTP`
- **URL:** `https://twiggy-genie-mu-nine.vercel.app/mcp`
- **Header:** `Authorization: Bearer <token>`

## Evaluation (M6)

Run 25 intents end to end (default target is the live Vercel link; saves progress after each intent to `eval-results.json` so it can safely resume after interruptions or rate limits):

```bash
npm run eval
```

Optional flags:

```bash
# Run all 40 intents
npm run eval -- --limit 40

# Test against local server
npm run eval -- --base-url http://localhost:3000

# Slow down further for strict free-tier rate limits (ms between intents)
npm run eval -- --delay 8000 --retries 4

# Clear saved progress and start over
npm run eval -- --reset
```

### Eval results

> **Not yet run.** Run `npm run eval` with your Gemini API key and paste the printed `Eval Summary` metrics from `eval-results.json` here. Rate-limit failures (`429`) are tracked separately from task passes and failures.

| Metric | Value |
| --- | --- |
| Target URL | — |
| Model | — |
| Planned / Completed | — |
| Passed / Failed | — |
| Rate-limited (counted separately) | — |
| Task success rate (of completed) | — |
| Constraint violations | — |
| Average tool calls | — |
| Latency (avg / p95) | — |
| Estimated cost (USD) | — |

*(Default cost estimate uses configurable `GEMINI_INPUT_COST_PER_1M` = `$0.10` and `GEMINI_OUTPUT_COST_PER_1M` = `$0.40` per 1M tokens.)*

## Unit tests

```bash
npm test
```

Covers:
- `tests/guardrails.test.ts` — closed restaurants, all 4 diets, allergens, ETA calculation, timestamp-based order status & cancellation, confirmation ID ownership/expiry/single-use/cart-changed checks, `> ₹2,000` second confirmation, UUID validation, and verifying `lib/commerce.ts` never selects `description` or `SELECT *`.
- `tests/mcp.test.ts` — verifies the exact 8 MCP tools with typed Zod input/output schemas and stateless Streamable HTTP handling.
- `tests/genie-guards.test.ts` — verifies server-side confirmation state machine (explicit `"yes"` vs negations, same-turn blocking, `> ₹2,000` double confirmation, cart-edit invalidation, mismatched IDs, and `429` error formatting).

## AI usage log

| Area | How AI assistance was used | Verification |
| --- | --- | --- |
| Scaffolding & setup | Merged Next.js 16 TypeScript + Tailwind template without overwriting starter files; updated `.gitignore` to allow `.env.example` | `npm run dev`, `npx next typegen`, Vercel deploy verified |
| Auth & `/api/eval/token` | Implemented `scrypt` password hashing, SHA-256 token hashing, cookie + Bearer auth, and `/signup`, `/login`, `/profile` | Tested live on Vercel including incognito |
| Shared commerce & guardrails | Built `lib/commerce.ts`, `lib/commerce-utils.ts`, REST API routes, and 12 guardrail unit tests | Full order flow tested live; `npm test` passes |
| Remote MCP server (`/mcp`) | Built `lib/mcp-server.ts` and stateless `app/mcp/route.ts` with `@modelcontextprotocol/sdk` | Connected and tested live via MCP Inspector (`Tools (8)`, `INVALID_CONFIRMATION` check) |
| Genie chat (`/genie`) | Built streaming Vercel AI SDK chat, `lib/genie-guards.ts`, live cart panel, markdown formatting, and switched default model to `gemini-3.5-flash-lite` | Verified live on Vercel (clarifying question, typo handling, streamed tool cards, live cart, preview wait-for-yes) |
| Eval script & docs | Built resumable `scripts/eval.mjs`, `.env.example`, `README.md`, and `ARCHITECTURE.md` | Unit tests, typecheck, lint, and production build checked |

See [ARCHITECTURE.md](ARCHITECTURE.md) for the system diagram, data model, and design trade-offs.
