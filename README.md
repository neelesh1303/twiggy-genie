# Twiggy Genie

[![ci](https://github.com/neelesh1303/twiggy-genie/actions/workflows/ci.yml/badge.svg)](https://github.com/neelesh1303/twiggy-genie/actions/workflows/ci.yml)

Order food by chatting, from the Genie web app or any AI assistant that supports MCP. Diet, allergy and confirmation rules are enforced in server code, so a mistaken or manipulated model cannot order the wrong thing.

![Genie suggesting a biryani, with an order preview and live cart](docs/genie-chat.png)

## Contents

[What is included](#what-is-included) · [Feed the Table](#feed-the-table) · [Quick start](#quick-start) · [Connect an LLM](#connect-an-llm) · [Test token](#get-a-test-token) · [Connect a client](#connect-a-client) · [MCP tools](#mcp-tools) · [Eval results](#eval-results) · [Project structure](#project-structure) · [Deploy](#deploy) · [Architecture](ARCHITECTURE.md)

## What is included

- **Commerce API**: accounts, restaurants, menus, carts, orders and an order simulator.
- **MCP server** at `/mcp`: 13 tools over Streamable HTTP, with one bearer token per user.
- **Genie web agent**: uses the same MCP tools and shows its tool calls, a live cart and live order tracking.
- **Safety in code**: one diet and allergy check used everywhere, single-use order confirmations, and a second confirmation above ₹2,000 or over budget.
- **Feed the Table**: one order for people with different diets, allergies and spice limits. [See below](#feed-the-table).
- **Extras**: voice input and output (Chrome or Edge), group orders by link, suggestions from time of day and weather, and "my usual" from past orders.

**Stack:** TypeScript on Node.js, Express 5, Postgres (embedded PGlite for local use), the official MCP SDK, and plain HTML, CSS and JavaScript.

## Feed the Table

Group ordering usually means a shared cart: someone picks a restaurant, and each person searches the menu for something they can eat. Feed the Table starts from the people instead.

> Dinner under 900: Riya is jain and can't eat dairy, Kabir has a nut allergy and wants spicy, I want mild

![Three restaurants that suit everyone, with a dish chosen for each person](docs/feed-the-table.png)

- It checks every open restaurant in the city and keeps those with a safe dish for **every** person.
- It picks a dish per person and ranks plans by the lowest-rated dish, so nobody is left with a poor choice.
- Over budget, it moves to cheaper dishes where the least rating is lost per rupee saved.
- If nothing works, it says whose needs are hardest to match, or the cheapest total that would work.
- Adding a plan checks each dish against its own eater again. If one fails, nothing is added. The usual preview and "yes" still apply.

It works from the **Feed the table** button, in chat, and in any MCP client through `plan_group_meal` and `add_group_meal`.

## Quick start

Needs Node.js 22.18 or newer. No database or API key is required.

```bash
git clone https://github.com/neelesh1303/twiggy-genie.git
cd twiggy-genie
npm install
npm start          # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm run dev` | Starts the app and restarts it on changes |
| `npm test` | Runs the unit, API, MCP and agent tests |
| `npm run eval` | Runs the 58 end-to-end eval conversations |
| `npm run typecheck` | Checks types |
| `npm run format` | Formats the code with Prettier |
| `npm run llm:check` | Tests the LLM key and lists available models |

## Connect an LLM

Without a key, Genie uses a deterministic rules planner. To use a model, copy `.env.example` to `.env` and fill in any OpenAI-compatible provider, such as Gemini, Groq or OpenRouter:

```bash
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
LLM_API_KEY=your-key
LLM_MODEL=gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.6-flash
```

`LLM_MODEL` takes one model or several. Later ones are tried when an earlier one fails. If all of them fail before the cart changes, the rules planner answers.

## Get a test token

```bash
curl -X POST http://localhost:3000/api/eval/token -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_eval_..."}
```

Every call creates a new user with that profile. The token lasts 2 days and works on `/mcp` and `/api/*`. Real users create a 90-day token in the web app under **Connect an assistant**.

## Connect a client

**Cursor**, or any client that accepts a URL and headers:

```json
{ "mcpServers": { "twiggy": { "url": "http://localhost:3000/mcp", "headers": { "Authorization": "Bearer TOKEN" } } } }
```

**Claude Desktop**, through `mcp-remote`:

```json
{ "mcpServers": { "twiggy": { "command": "npx",
  "args": ["-y", "mcp-remote", "http://localhost:3000/mcp", "--header", "Authorization:${AUTH}"],
  "env": { "AUTH": "Bearer TOKEN" } } } }
```

**MCP Inspector**:

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp --transport http \
  --header "Authorization: Bearer TOKEN" --method tools/list
```

## MCP tools

| Tool | Main arguments | Notes |
|---|---|---|
| `search_restaurants` | `query, cuisine, veg_only, max_price, min_rating, max_eta_minutes, min_spice, max_spice` | User's city only. Unsafe dishes are counted, never listed. |
| `get_menu` | `restaurant_id` and dish filters | |
| `add_to_cart` | `dish_id, quantity, avoid_allergens, replace_cart` | Refuses unsafe dishes and closed restaurants. |
| `view_cart` | | |
| `preview_order` | `max_total` | Returns a `confirmation_id`, valid for 10 minutes. |
| `place_order` | `confirmation_id` | Above ₹2,000 or over budget it returns `SECOND_CONFIRMATION_REQUIRED` with a new id. |
| `track_order`, `cancel_order` | `order_id` | Cancel works until the order is `PREPARING`. |

Extra: `plan_group_meal`, `add_group_meal`, `update_cart_item`, `clear_cart`, `get_past_orders`. Failures return `isError: true` and `{"error":{"code","message"}}` as text.

## Eval results

`npm run eval` runs all 40 sample intents and 18 extra conversations (edits, budgets, closed shops, every injected restaurant) over HTTP. It simulates the user's replies, then checks the real cart and order against the raw dataset, using its own safety rules rather than the app's.

Agent: rules planner (no LLM). Concurrency 4. Local server, in-memory Postgres. Run 2026-12-25.

| Suite | Task success | Constraint violations | Tool calls per task (per turn) | Latency per turn p50 / p95 | Cost per task |
|---|---|---|---|---|---|
| 40 sample intents | 40/40 (100%) | 0 | 6.1 (2.7) | 42 / 86 ms | $0.00000 |
| Extra: multi-turn, budget, injection | 18/18 (100%) | 0 | 8.4 (3.3) | 42 / 89 ms | $0.00000 |

17 of the 40 sample intents have no valid dish in the user's city. They pass only if Genie adds nothing on its own and says why.

Failures: none in this run.

**Read these numbers with care.**

- They measure the rules planner, not a model. Cost is zero because no model was called.
- Genie has also been run live on Gemini, in two conversations: a vague request, edits, a swap, an order and an allergy refusal. All were handled correctly, with replies taking 2 to 43 seconds on the free tier. The full suite has not been run on a model yet. With the `LLM_*` variables set, `npm run eval` does that.
- The planner was improved against this suite, so 100% is not a prediction for new phrasings. In free-form trials it asked an unneeded question more often than a person would. No unsafe dish was added in those trials.

**What failed on the way**

| Run | Sample | Extra | What we learned |
|---|---|---|---|
| 1 | 38/40 | 17/17 | "Chicken biryani" in Delhi added a chicken roll, because the shop was called "Biryani Express". One other failure was the judge's: "Spice House 7" is not in the dataset. |
| 2, stricter judge | 36/40 | 11/17 | Reading transcripts showed that some passes were wrong. "Order from Dosa Junction 7" ordered 7 portions, and "dinner" returned peanut chikki. The judge now checks quantity and relevance. |
| 3, agent fixed | 40/40 | 17/17 | Search never mixes dish words with shop names, shop numbers are not quantities, and sweets rank last unless asked for. |
| 4, new case added | 40/40 | 18/18 | Found by hand in the UI, not by evals: after a failed search, "yes" placed an older previewed order. A yes now counts only for the preview in the last message. |

## Decisions worth knowing

- **ETA** = the slowest dish's prep time + distance × 1.3 ÷ 25 km/h. Addresses without coordinates use the city centre.
- **`is_open` decides** whether a restaurant takes orders, as the dataset README says. Set `ENFORCE_OPEN_HOURS=true` to also apply `open_hours`.
- **No fees**: the dataset has none, so the total is the sum of dish prices.
- **Allergens** come from dataset labels. For anything unlabelled, such as garlic, Genie says it cannot check.
- **Simulator** runs 10× faster than real time (`SIM_SPEED`).

## Project structure

```
src/core       Pure rules: safety, ETA, opening hours, text sanitising
src/services   Accounts, catalogue, cart, orders, groups, suggestions
src/mcp        MCP tool schemas and error mapping
src/genie      Message parsing, tool gates, LLM loop, rules planner
src/http       Routes, sessions, rate limits
public         Web app
data           Restaurants, dishes and sample intents
evals, tests   End-to-end evals and automated tests
```

[ARCHITECTURE.md](ARCHITECTURE.md) explains how the parts fit together, where each guarantee is enforced and the known limits.

## Deploy

`Dockerfile` and `render.yaml` are included. Create a Neon or Supabase database, create a Render Blueprint from this repo, and set `DATABASE_URL` and optionally `LLM_*`. Without `DATABASE_URL`, data is lost on every restart.
