Agent: rules planner (no LLM). Concurrency 4. Local server, in-memory Postgres. Run 2026-12-25.

| Suite | Task success | Constraint violations | Tool calls per task (per turn) | Latency per turn p50 / p95 | Cost per task |
|---|---|---|---|---|---|
| 40 sample intents | 40/40 (100%) | 0 | 6.1 (2.7) | 45 / 121 ms | $0.00000 |
| Extra: multi-turn, budget, injection | 18/18 (100%) | 0 | 8.4 (3.3) | 50 / 77 ms | $0.00000 |

17 of the 40 sample intents have no valid dish in the user's city. They pass only if Genie adds nothing on its own and says why.

Failures: none in this run.
