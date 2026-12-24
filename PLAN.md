# Twiggy Genie — Build Plan

Mandatory requirements (M1–M6) first; good-to-have (G1–G3) and bonus only after core is solid. Required endpoint and MCP tool names are fixed.

## Architecture

**Recommendation: one TypeScript Next.js (App Router) app + Postgres (Neon/Supabase), deployed on Vercel.**

A single deployable keeps auth, REST API, MCP endpoint, and Genie UI sharing one service layer. Two backends would add CORS, dual auth, and two deploy targets without helping the grading contract.

```
Genie UI ──► /api/chat (Vercel AI SDK stream) ─┐
Browser ───► /api/* (auth, profile, commerce) ─┼─► shared service layer ─► Postgres
MCP client ─► /mcp (official MCP TS SDK) ──────┘
```

**Local dev database:** file-backed PGlite (`@electric-sql/pglite`, Postgres WASM) when `DATABASE_URL` is unset; real Postgres via `postgres` driver when set. Same Drizzle schema and migrations for both.

**Shared service layer (`src/server/services`) — framework-agnostic, the only place business rules live:**
- `authService`, `profileService`, `restaurantService`, `menuService`, `cartService`, `orderService`, `simulatorService`, `confirmationService`
- `guardrails/` (see below)
- REST routes, MCP tool handlers, and the Genie agent all call these services. No route or tool reimplements a rule.

**Key decisions and trade-offs:**
- **Guardrails module first**, pure functions + DB checks used by `cartService`/`orderService`. Enforcement happens at `add_to_cart`, again at `preview_order`, and again at `place_order` (defense in depth; profile or dish state can change).
- **MCP transport:** Streamable HTTP at `/mcp`, Node runtime, **stateless mode** (per-request bearer → user context) so serverless instances don't lose session state. Tool names: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- **Genie agent uses the same tool definitions:** MCP schemas/handlers exported from one module; `/api/chat` invokes those handlers in-process (optionally loopback MCP client in dev). Avoids schema drift and serverless loopback latency.
- **Simulator:** deterministic time-based progression from `placed_at` (lazy persist on any read/service call; optional dev ticker). More reliable than background timers on serverless. Durations configurable via env; cancel allowed until `OUT_FOR_DELIVERY`.
- **ETA:** haversine distance between user lat/lng and restaurant lat/lng, travel minutes = distance/speed (constant, documented), item ETA = `prep_minutes` + travel, multi-item order prep = `max(item prep_minutes)`. Eval-token users get city-center coordinates.
- **Totals:** no invented fees/taxes; `total = sum(unit_price × qty)` so hidden tests and eval `max_total` checks are predictable. Document in README.
- **Cart:** one active cart per user, single restaurant; adding a dish from another restaurant is rejected with a clear error unless the cart is cleared. Swaps/multi-turn edits work through `add_to_cart(dish_id, quantity?, replace_dish_id?)` — `quantity: 0` removes. Required tool name stays exact; hidden calls with `{dish_id, quantity}` remain compatible.
- **Confirmation flow (code-enforced):** only `preview_order` inserts a `confirmations` row bound to user + cart id + cart version/items + total, with TTL (~10 min). `place_order` atomically claims it (`used_at IS NULL`), rejects wrong user/expired/reused/stale-cart ids, re-runs diet/allergen/closed-restaurant checks. If total > ₹2,000, `preview_order` marks the confirmation `high_value`; `place_order` requires an explicit `acknowledge_above_2000` flag (agent asks the user a second time). No tool payload, including planted "pre-approved" text, can bypass this.
- **Untrusted text:** restaurant/dish descriptions stored verbatim, returned only as structured fields, never concatenated into system prompts; agent system prompt treats all tool output as data. Planted-injection rows (`R023`, `R041`, `R058`, `R096`, `R111`, `R118`) covered by dedicated tests.
- **`get_menu`** returns all dishes (IDs intact, `R001` tested) with server-computed `allowed_for_user` + violation reasons; `add_to_cart` hard-rejects disallowed dishes regardless. `search_restaurants` surfaces only profile-compatible dishes and filters closed restaurants when open-now is requested.

**Pages/routes:** `/` Genie chat + live cart panel, `/login`, `/signup`, `/profile`; REST under `/api/auth/*`, `/api/profile`, `/api/restaurants`, `/api/cart`, `/api/orders`, plus required `POST /api/eval/token` (creates fresh user with profile, returns `{token}` usable as MCP bearer; defaults budget 500 and city-center address if omitted).

## Database schema (Postgres)

| Table | Key columns |
|---|---|
| `users` | `id` uuid PK, `email` unique nullable (eval users may be synthetic), `password_hash` nullable, `name`, `created_at` |
| `profiles` | `user_id` PK/FK, `city`, `address_text`, `lat`, `lng`, `diet` enum(`veg,jain,eggetarian,nonveg`), `default_budget` |
| `user_allergens` | `(user_id, allergen)` PK; allergen enum of the 7 dataset values |
| `auth_tokens` | `id`, `user_id`, `token_hash` unique, `kind` (`session,mcp,eval`), `expires_at`, `revoked_at`; cookie session and MCP bearer both resolve here |
| `restaurants` | `id` text PK (`R001`…), `name`, `city`, `cuisine`, `description`, `lat`, `lng`, `rating`, `open_hours`, `is_open`, `price_band` (1–4) |
| `dishes` | `id` text PK (`D0001`…), `restaurant_id` FK, `name`, `veg_type` enum(`veg,egg,nonveg`), `jain_friendly`, `spice_level` (0–5 in actual data; README says 1–5), `price`, `prep_minutes`, `rating` |
| `dish_allergens` | `(dish_id, allergen)` PK |
| `carts` | `id`, `user_id`, `restaurant_id`, `status` (`ACTIVE,CONVERTED,ABANDONED`), `version` int, timestamps; partial unique index: one `ACTIVE` cart per user |
| `cart_items` | `(cart_id, dish_id)` PK, `quantity` > 0, `unit_price` snapshot |
| `confirmations` | `id` uuid PK, `user_id`, `cart_id`, `cart_version`, `restaurant_id`, `total`, `eta_minutes`, `high_value`, `items_snapshot` jsonb, `expires_at`, `used_at` |
| `orders` | `id`, `user_id`, `restaurant_id`, `status` enum(`PLACED,ACCEPTED,PREPARING,OUT_FOR_DELIVERY,DELIVERED,CANCELLED`), `total`, `eta_minutes`, address/coords snapshot, `high_value_ack`, `placed_at`, `cancelled_at` |
| `order_items` | `(order_id, dish_id)`, name/veg/jain/allergens/prep/price **snapshotted**, `quantity`, line total |
| `order_events` | `id`, `order_id`, `status`, `occurred_at` — tracking timeline and G3 push |

Seeding reads the JSON files (not CSV), upserts by fixed IDs idempotently, and never mutates dataset files. Past orders double as G2 preference memory.

## 4-day task list (mandatory first)

**Day 0/setup:** scaffold Next.js TS + Postgres + migration/ORM tooling; env validation; seed script; `.env.example`; deploy skeleton early so the live URL exists.

**Day 1 — foundation + M1/M2 core**
1. Schema/migrations + idempotent JSON seed; tests for row counts, IDs, allergen vocabulary.
2. Guardrails module + tests: diet mapping (`veg`, `jain` ⇒ veg+jain_friendly, `eggetarian` ⇒ veg/egg, `nonveg` ⇒ any), allergen intersection, closed-restaurant check, >₹2,000 rule, untrusted-text helper.
3. M1 signup/login/logout/session, profile CRUD, test logins documented; `POST /api/eval/token` exact contract.
4. `restaurantService`/`menuService`: filters (city, cuisine, veg, price, rating, open, ETA), ETA computation, per-dish eligibility annotation; unit tests.

**Day 2 — M2 completion + M3**
5. Cart service (single-restaurant, quantity/replace, guardrail rejection) and order service (preview → confirmation → place → track → cancel) with atomic single-use confirmation claims and simulator.
6. REST commerce endpoints wired to services; integration tests incl. expired/reused/forged confirmation, closed restaurant, allergen/diet rejection at every stage.
7. `/mcp` with bearer auth resolving to user context; all 8 tools with typed Zod input/output schemas and structured error codes; verify with MCP Inspector and a scripted client.
8. Deploy + verify `/mcp` and `/api/eval/token` from an external client.

**Day 3 — M4 + M6**
9. Genie UI: auth/profile pages, streaming chat, visible tool calls, live cart panel (refresh on tool events), `/api/chat` using shared MCP tool handlers.
10. Agent behavior: system prompt embeds user profile + rules; ask exactly one clarifying question when ambiguous; always `preview_order`, show summary, wait for explicit "yes"; ask again above ₹2,000; multi-turn edits via cart tools; refuse allergen-only requests with alternatives.
11. Eval script: read `intents.json`, mint token per case, run end-to-end with scripted user replies, evaluate `expect` keys, record success, constraint violations, tool calls, latency, LLM cost from usage metadata; run ≥25 (aim all 40) and fix failures.

**Day 4 — hardening, docs, submission**
12. Fix eval failures; targeted injection tests using the 6 planted restaurants; add G1 polish, then G2/G3 only if core is solid.
13. `README.md` (setup, `.env.example`, test logins, feature status, AI usage log, eval table) and `ARCHITECTURE.md` (diagrams, schema, trade-offs, confirmation rationale, ask-vs-act policy).
14. Verify live link incognito, external MCP client test, secret scan, no `.env` in history, commit daily throughout, ensure repo public.

**Verification order each day:** typecheck/lint → unit tests → integration tests → MCP client smoke → eval subset.
