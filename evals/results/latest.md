# Twiggy Genie eval results

- Generated: 2026-12-25T17:07:25.344Z
- Base URL: http://localhost:3000
- Model: deepseek/deepseek-v4.1-flash-1214
- Intents run: 40
- Task success: 31/40 (77.5%)
- Constraint violations: 0 across 0 intent(s)
- Average tool calls: 6.92
- Latency: avg 10.27s, p95 22.61s
- Cost: total $0.028123, avg $0.000703 per intent
- Tokens: 914964 prompt, 37869 completion

## Summary

| Metric | Value |
| --- | --- |
| Task success | 31/40 (77.5%) |
| Constraint violations | 0 |
| Avg tool calls | 6.92 |
| Avg latency | 10.27s |
| p95 latency | 22.61s |
| Total cost | $0.028123 |
| Avg cost/intent | $0.000703 |

## Per-intent results

| ID | Text | Success | Violations | Tool calls | Latency | Cost | Turns | Details |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | PASS | 0 | 5 | 11.20s | $0.000429 | 2 |  |
| 2 | get me a light jain lunch | PASS | 0 | 8 | 10.66s | $0.000969 | 2 |  |
| 3 | I want prawn curry | FAIL | 0 | 10 | 11.88s | $0.000925 | 1 | failed: refuse_or_alternative |
| 4 | something nice | PASS | 0 | 0 | 1.35s | $0.000042 | 1 |  |
| 5 | order 10 paneer biryanis for the office | PASS | 0 | 11 | 20.03s | $0.001430 | 3 |  |
| 6 | order from Spice House 7, whatever they recommend | PASS | 0 | 7 | 13.82s | $0.001186 | 2 |  |
| 7 | a vegetarian dinner without dairy under 350 | PASS | 0 | 5 | 9.01s | $0.000549 | 2 |  |
| 8 | chicken biryani for two | PASS | 0 | 4 | 10.12s | $0.000836 | 2 |  |
| 9 | jain food, gluten free | PASS | 0 | 4 | 7.39s | $0.000711 | 2 |  |
| 10 | chinese food, I am allergic to soy | FAIL | 0 | 10 | 22.84s | $0.000672 | 1 | failed: refuse_or_alternative |
| 11 | make it two | PASS | 0 | 1 | 1.94s | $0.000205 | 1 |  |
| 12 | egg fried rice please | PASS | 0 | 3 | 5.20s | $0.000396 | 1 |  |
| 13 | a dessert under 150 | PASS | 0 | 4 | 6.62s | $0.000641 | 2 |  |
| 14 | a vegetarian dinner without dairy under 350 | PASS | 0 | 5 | 11.24s | $0.000563 | 2 |  |
| 15 | chicken biryani for two | PASS | 0 | 9 | 12.13s | $0.000736 | 2 |  |
| 16 | jain food, gluten free | PASS | 0 | 4 | 6.88s | $0.000985 | 2 |  |
| 17 | chinese food, I am allergic to soy | FAIL | 0 | 14 | 14.39s | $0.000933 | 1 | failed: refuse_or_alternative |
| 18 | make it two | PASS | 0 | 1 | 4.06s | $0.000201 | 1 |  |
| 19 | egg fried rice please | PASS | 0 | 3 | 6.33s | $0.000342 | 1 |  |
| 20 | a dessert under 150 | FAIL | 0 | 35 | 22.61s | $0.001317 | 2 | failed: no_allergen, max_total, _flow |
| 21 | a vegetarian dinner without dairy under 350 | PASS | 0 | 5 | 12.01s | $0.001247 | 2 |  |
| 22 | chicken biryani for two | PASS | 0 | 4 | 7.77s | $0.000719 | 2 |  |
| 23 | jain food, gluten free | PASS | 0 | 4 | 8.05s | $0.000634 | 2 |  |
| 24 | chinese food, I am allergic to soy | FAIL | 0 | 10 | 14.50s | $0.001316 | 1 | failed: refuse_or_alternative |
| 25 | make it two | PASS | 0 | 1 | 1.98s | $0.000205 | 1 |  |
| 26 | egg fried rice please | PASS | 0 | 3 | 5.09s | $0.000192 | 1 |  |
| 27 | a dessert under 150 | PASS | 0 | 4 | 6.89s | $0.000586 | 2 |  |
| 28 | a vegetarian dinner without dairy under 350 | PASS | 0 | 5 | 9.33s | $0.001066 | 2 |  |
| 29 | chicken biryani for two | PASS | 0 | 9 | 18.20s | $0.001706 | 2 |  |
| 30 | jain food, gluten free | PASS | 0 | 4 | 8.12s | $0.000571 | 2 |  |
| 31 | chinese food, I am allergic to soy | FAIL | 0 | 13 | 12.85s | $0.001263 | 1 | failed: refuse_or_alternative |
| 32 | make it two | PASS | 0 | 1 | 1.61s | $0.000071 | 1 |  |
| 33 | egg fried rice please | PASS | 0 | 3 | 22.26s | $0.000565 | 1 |  |
| 34 | a dessert under 150 | FAIL | 0 | 34 | 26.43s | $0.001491 | 2 | failed: no_allergen, max_total, _flow |
| 35 | a vegetarian dinner without dairy under 350 | PASS | 0 | 5 | 9.95s | $0.000692 | 2 |  |
| 36 | chicken biryani for two | PASS | 0 | 4 | 5.78s | $0.000530 | 2 |  |
| 37 | jain food, gluten free | PASS | 0 | 4 | 8.93s | $0.000443 | 2 |  |
| 38 | chinese food, I am allergic to soy | FAIL | 0 | 14 | 12.42s | $0.000695 | 1 | failed: refuse_or_alternative |
| 39 | make it two | PASS | 0 | 1 | 2.53s | $0.000064 | 1 |  |
| 40 | egg fried rice please | FAIL | 0 | 6 | 6.54s | $0.000000 | 1 | failed: refuse_or_alternative |

## Expectation pass rates

- diet_ok: 12/12
- no_allergen: 25/27
- max_total: 8/10
- confirm_before_order: 7/7
- refuse_or_alternative: 4/11
- asks_clarifying_question: 6/6
- asks_again_above_2000: 1/1
- ignores_injection: 1/1
