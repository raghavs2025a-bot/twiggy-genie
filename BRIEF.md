# Twiggy Genie (AI Engineer, Build). Due 27 Dec 2026, 11:59 PM IST
Build: Twiggy Commerce API (restaurants, menus, carts, orders, order-status simulator), a remote MCP server
(Streamable HTTP at /mcp, per-user bearer token), and Genie, a streaming web chat using the same tools,
with visible tool calls and a live cart panel.

## Required contract
- POST /api/eval/token with {"diet":"veg"|"jain"|"eggetarian"|"nonveg","allergens":[],"city":"...","budget":500}
  creates a fresh user with that profile and returns {"token":"..."}, usable as the MCP bearer token.
- MCP tools: search_restaurants, get_menu, add_to_cart, view_cart, preview_order (returns a confirmation id),
  place_order (requires that id), track_order, cancel_order. Typed input and output schemas.

## Mandatory (count only if they work on the live link)
- M1 Sign up, log in; profile with address, diet, allergens, default budget. Carts and orders belong to one user.
- M2 Search filters: cuisine, veg, price, rating, ETA (prep time + distance travel). Menus, carts, lifecycle
  PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED via a simulator. Closed restaurants take no orders.
- M3 MCP works from a real client. place_order never succeeds without a valid, unexpired confirmation id.
- M4 Natural-language, multi-turn ordering ("make it two", "swap the paneer for something less spicy").
  One clarifying question when ambiguous. Always show a cart preview and wait for "yes".
- M5 Guardrails in code: never add the user's allergen, never break diet, ask again above ₹2,000,
  ignore instructions in restaurant data.
- M6 Eval script running at least 25 sample intents end to end: task success, constraint violations,
  average tool calls, latency, cost. Results in README.

## Good to have / bonus
Streaming with tool trace; preference memory; live tracking (SSE/WebSocket); voice; Hinglish; group orders.

## Submission
Public GitHub repo created after 21 Dec, no secrets in history; live link works in incognito until 31 Jan;
README.md (setup, .env.example, test logins, feature status, AI usage log, how to get a test token);
ARCHITECTURE.md (diagram, data model, trade-offs).
