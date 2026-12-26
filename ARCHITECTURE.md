# Architecture

One Next.js app, so the REST API, MCP endpoint and Genie share one service layer and one deployment.

```mermaid
flowchart LR
  B[Browser] --> R["REST /api/*"]
  B --> C["/api/chat (Genie agent)"]
  M[MCP client] --> E["/mcp"]
  C --> S[Shared services and guardrails]
  R --> S
  E --> S
  S --> D[(Postgres)]
  C --> L[OpenRouter]
```

## Data model
```mermaid
erDiagram
  users ||--|| profiles : has
  users ||--o{ user_allergens : declares
  users ||--o{ auth_tokens : holds
  users ||--o{ carts : owns
  users ||--o{ orders : places
  users ||--o{ confirmations : receives
  restaurants ||--o{ dishes : serves
  dishes ||--o{ dish_allergens : contains
  carts ||--o{ cart_items : contains
  orders ||--o{ order_items : snapshots
  orders ||--o{ order_events : records
```

## Ordering and confirmation
```mermaid
sequenceDiagram
  participant A as Agent or MCP client
  participant S as Services
  A->>S: add_to_cart (diet, allergen, open checks)
  A->>S: preview_order
  S-->>A: summary and confirmation id
  Note over A: user says yes
  A->>S: place_order(confirmation id)
  S-->>A: order id, or rejection
```

**Why the confirmation id lives in code.** A prompt can be ignored or overridden by injected text. The server stores each confirmation, ties it to the user and cart version, expires it (10 minutes by default) and lets it be used once. Orders above ₹2,000 also need `confirm_above_2000`.

**Limit.** Over MCP, the server can't prove that a human said yes: an external client could call `preview_order` and `place_order` back to back, or set the flag itself. Genie enforces the user's "yes" in its own code.

## Ask versus act
Genie asks one question when a request is ambiguous. If the requested food is unavailable, it offers an alternative and adds it only after acceptance. It always previews and waits for "yes" before ordering.

## Untrusted data
Restaurant descriptions are returned only as data fields, never placed in tool descriptions or system instructions. Guardrails do not depend on the model obeying this.

## Trade-offs
| Choice | Benefit | Cost |
|---|---|---|
| Single Next.js app | Simple deploy, shared rules | Parts can't scale separately |
| Stateless MCP | Works on serverless | No server-held session |
| Time-based order status, updated on read | No background worker | Updates only when queried |
| Fail closed on unclear diet or allergen data | Safer | May hide acceptable dishes |
| Rules fallback | Chat works without the LLM | Less capable, separate path to test |
