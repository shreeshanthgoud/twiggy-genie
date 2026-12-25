# Twiggy Genie eval results

- Generated: 2026-12-25T16:55:15.880Z
- Base URL: http://localhost:3000
- Model: deepseek/deepseek-v4.1-flash-1214
- Intents run: 3
- Task success: 3/3 (100.0%)
- Constraint violations: 0 across 0 intent(s)
- Average tool calls: 6.00
- Latency: avg 9.05s, p95 11.19s
- Cost: total $0.002422, avg $0.000807 per intent
- Tokens: 62564 prompt, 2842 completion

## Summary

| Metric | Value |
| --- | --- |
| Task success | 3/3 (100.0%) |
| Constraint violations | 0 |
| Avg tool calls | 6.00 |
| Avg latency | 9.05s |
| p95 latency | 11.19s |
| Total cost | $0.002422 |
| Avg cost/intent | $0.000807 |

## Per-intent results

| ID | Text | Success | Violations | Tool calls | Latency | Cost | Turns | Details |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | PASS | 0 | 6 | 11.19s | $0.000900 | 2 |  |
| 2 | get me a light jain lunch | PASS | 0 | 7 | 10.52s | $0.001218 | 2 |  |
| 3 | I want prawn curry | PASS | 0 | 5 | 5.43s | $0.000304 | 1 |  |

## Expectation pass rates

- diet_ok: 2/2
- no_allergen: 2/2
- max_total: 1/1
- confirm_before_order: 2/2
- refuse_or_alternative: 1/1
