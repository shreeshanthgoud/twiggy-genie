# Twiggy Genie

Order food from any MCP-capable AI assistant, or from Genie, the built-in web chat.

**Live:** https://twiggy-genie-9epf.vercel.app · **MCP endpoint:** https://twiggy-genie-9epf.vercel.app/mcp

## Stack
Next.js 16, React 19, TypeScript, Drizzle ORM, Postgres (Neon; PGlite locally), official MCP TypeScript SDK, Zod, OpenRouter, Vitest.

## Setup
1. `npm install`
2. Copy `.env.example` to `.env` and fill in the values. Leave `DATABASE_URL` empty to use a local PGlite database.
3. Put the contest dataset in `twiggy_genie_v1/`.
4. `npm run db:setup` (migrate and seed: 120 restaurants, 3,000 dishes)
5. `npm run dev`, then open http://localhost:3000

Checks: `npm test`, `npm run typecheck`, `npm run build`, `npm run eval`.

## Test logins
TODO: add a working email and password for the live site, or remove this line and ask reviewers to sign up.

## Get a test token and use MCP
```bash
curl -X POST https://twiggy-genie-9epf.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
```
Connect an MCP client to `/mcp` (Streamable HTTP) with the header `Authorization: Bearer <token>`.

Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

## Feature status
| Requirement | Status |
|---|---|
| M1 Auth and profile | TODO: verify on live site |
| M2 Commerce API and order simulator | Built, tested |
| M3 MCP server | Built, tested with MCP Inspector |
| M4 Genie agent and live cart | TODO: verify on live site |
| M5 Guardrails in code | Built, tested |
| M6 Evals | Built, results below |
| G1 to G3, bonus | TODO: state only what you have checked |

## Eval results
Full run of 40 intents, **before later fixes** to food-category and substitution handling.

| Metric | Value |
|---|---|
| Task success | 31/40 (77.5%) |
| Constraint violations | 0 |
| Average tool calls | 6.92 |
| Average latency | 10.27 s |
| Total cost | $0.028 |

Model and mode: TODO (check the saved report; say if any intent used the rules fallback).

Failed: 3, 10, 17, 24, 31, 38, 40 (`refuse_or_alternative`); 20 and 34 (nothing reached the cart).

**One failure and the change made.** Intent 20 ("a dessert under 150") exhausted the tool loop and nothing reached the cart. A first fix substituted a different food and passed the check, but that was not what the user asked for. Genie now offers an alternative and waits for acceptance. Intent 20 passed a later single run in LLM mode (`deepseek/deepseek-v4.1-flash-1214`, 12 tool calls, 17.6 s). Intent 34 has no dish within the limit in Hyderabad (cheapest compatible found: ₹184).

## Known limitations
- A dish with an empty allergen list is treated as having no declared allergen. This is not proof that it is allergen-free.
- If the LLM is unavailable, Genie falls back to a simpler rules-based agent.
- Totals are item price times quantity, with no fees or taxes.
- Delivery ETA is an estimate from prep time and straight-line distance.

## AI usage log
Edit this so it is accurate.

| Tool | Used for |
|---|---|
| OpenCode with OpenRouter models | Planning, code, tests and eval script |
| Claude | Setup help, task prompts, reviewing summaries, problem statement transcription, document drafts |

My own work: TODO (what you tested, decided and changed).
