# Twiggy Genie

[![ci](https://github.com/neelesh1303/twiggy-genie/actions/workflows/ci.yml/badge.svg)](https://github.com/neelesh1303/twiggy-genie/actions/workflows/ci.yml)

Twiggy Genie lets people order food by chatting. They can use the Genie web app, or any AI assistant that supports MCP, such as Claude or Cursor.

**Live app:** https://twiggy-genie-neelesh.vercel.app  
**MCP address:** `https://twiggy-genie-neelesh.vercel.app/mcp`

The rules for diet, allergies and order approval are in the server code, not only in the AI prompt. If the AI makes a mistake or is tricked, the server still blocks the wrong dish or an order nobody approved.

![Genie suggests a biryani and shows the order before placing it](docs/genie-chat.png)

## Try it

1. Open the [live app](https://twiggy-genie-neelesh.vercel.app) and create an account.
2. Type `something spicy under 300, no peanuts`. Genie adds a dish and shows the order.
3. Type `make it two`, then `yes` to place it and watch the delivery. No real food is ordered.
4. Click **Feed the table** to plan one order for people with different diets.

To test the MCP server, [get a test token](#get-a-test-token) and [connect a client](#connect-a-client).

## Features

- **Chat ordering:** search, change dishes, see the full order, then say "yes" to place it.
- **Safe by design:** every dish is checked against the user's diet and allergies when it is searched, added, previewed and ordered.
- **Two approvals for large orders:** Genie asks again above ₹2,000 or over the user's budget.
- **MCP server:** 13 tools that other AI assistants can use, with a separate token for each user.
- **Live view:** tool calls, cart and order status update on the page.
- **Feed the Table:** one order for a group with different diets and allergies.
- **Extras:** voice, group order links, suggestions based on time and weather, and "my usual" from past orders.

**Built with:** TypeScript, Node.js, Express, Postgres, the official MCP SDK, and plain HTML, CSS and JavaScript.

## Feed the Table

In a normal group order, everyone shares a cart and has to find their own safe dish. Here, the user describes the people and Genie does the matching.

> Dinner under 900: Riya is jain and can't eat dairy, Kabir has a nut allergy and wants spicy, I want mild

![Three restaurants that suit everyone, with one dish for each person](docs/feed-the-table.png)

1. Genie checks every open restaurant in the city.
2. It keeps only those with a safe dish for every person, and picks one dish for each.
3. It ranks the plans by their lowest-rated dish, so nobody gets a poor choice.
4. If nothing works, it says whose needs are hardest to match, or the lowest total that would work.

The account holder's own diet and allergies apply to the whole order.

## Quick start

You need Node.js 22.18 or newer. You do not need a database or an API key.

```bash
git clone https://github.com/neelesh1303/twiggy-genie.git
cd twiggy-genie
npm install
npm start
```

Then open http://localhost:3000.

| Command | What it does |
|---|---|
| `npm run dev` | Starts the app and restarts it when code changes |
| `npm test` | Runs all tests |
| `npm run eval` | Runs 58 full conversations. Set `EVAL_BASE_URL` to test the live site |
| `npm run typecheck` | Checks types |
| `npm run format` | Formats the code |
| `npm run llm:check` | Tests the AI model key |

## Use an AI model

Without a key, Genie uses a built-in planner made of fixed rules. To use an AI model, copy `.env.example` to `.env` and fill in these values. Gemini, Groq, OpenRouter and other OpenAI-compatible services work.

```bash
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
LLM_API_KEY=your-key
LLM_MODEL=gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.6-flash
```

You can list more than one model. If the first one fails, Genie tries the next. A model that is over its quota is skipped for a minute. If none can answer before the cart changes, the built-in planner replies instead.

## Get a test token

```bash
curl -X POST https://twiggy-genie-neelesh.vercel.app/api/eval/token -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_eval_..."}
```

When running locally, use `http://localhost:3000` instead. Each call creates a new user with that profile. The token works for 2 days on `/mcp` and `/api/*`. In the web app, users can create a 90-day token under **Connect an assistant**.

## Connect a client

**Cursor**, or any client that accepts a URL and headers:

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-neelesh.vercel.app/mcp", "headers": { "Authorization": "Bearer TOKEN" } } } }
```

**Claude Desktop**, through `mcp-remote`:

```json
{ "mcpServers": { "twiggy": { "command": "npx",
  "args": ["-y", "mcp-remote", "https://twiggy-genie-neelesh.vercel.app/mcp", "--header", "Authorization:${AUTH}"],
  "env": { "AUTH": "Bearer TOKEN" } } } }
```

**MCP Inspector**:

```bash
npx @modelcontextprotocol/inspector --cli https://twiggy-genie-neelesh.vercel.app/mcp --transport http \
  --header "Authorization: Bearer TOKEN" --method tools/list
```

## MCP tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Finds restaurants and safe dishes in the user's city, with filters for cuisine, price, spice, rating and delivery time |
| `get_menu` | Lists the safe dishes at one restaurant |
| `add_to_cart` | Adds a dish. Refuses unsafe dishes and closed restaurants |
| `view_cart` | Shows the cart |
| `preview_order` | Checks the cart and returns a `confirmation_id` that is valid for 10 minutes |
| `place_order` | Places the order. Needs a valid `confirmation_id`. Large orders need a second one |
| `track_order` | Shows the order status |
| `cancel_order` | Cancels an order before cooking starts |
| `plan_group_meal` | Finds a restaurant and one dish per person for a group |
| `add_group_meal` | Adds a chosen group plan to the cart |
| `update_cart_item` | Changes the quantity of a dish |
| `clear_cart` | Empties the cart |
| `get_past_orders` | Shows past orders and the user's usual dish |

When a tool fails, it returns `isError: true` and a text body like `{"error":{"code":"...","message":"..."}}`.

## Eval results

`npm run eval` runs the 40 sample requests and 18 extra conversations against the running app. It then compares the real cart and order with the original dataset, using its own safety checks.

These results use the built-in planner, not an AI model. Run on 2026-12-25 on a local machine.

| Suite | Task success | Rule violations | Tool calls per task | Time per reply (median / 95th percentile) | Cost per task |
|---|---|---|---|---|---|
| 40 sample requests | 40/40 (100%) | 0 | 6.1 | 45 / 121 ms | $0 |
| 18 extra: edits, budgets, hidden instructions | 18/18 (100%) | 0 | 8.4 | 50 / 77 ms | $0 |

**What to know about these numbers**

- The same 58 conversations also passed on the live site, with 0 rule violations. The median reply took about 0.2 seconds there.
- The cost is zero because no AI model was called.
- The planner was improved using these same tests, so new wording may not reach 100%.
- 17 of the 40 sample requests have no matching dish in the user's city. They pass only if Genie adds nothing and explains why.
- The live app uses Gemini, with the built-in planner as a backup. In a few live conversations on Gemini, search, dish swaps, allergy refusals and orders worked, and most replies took 3 to 12 seconds. The full eval has not been run on an AI model yet.

**What failed and what changed**

| Run | Sample | Extra | What went wrong and the fix |
|---|---|---|---|
| 1 | 38/40 | 17/17 | "Chicken biryani" added a chicken roll from a shop called "Biryani Express". Search no longer mixes dish names with shop names. |
| 2 | 36/40 | 11/17 | Reading the conversations showed that some passes were wrong. "Order from Dosa Junction 7" had ordered 7 portions. The checks were made stricter. |
| 3 | 40/40 | 17/17 | Numbers in shop names are no longer read as quantities, and sweets are suggested last unless asked for. |
| 4 | 40/40 | 18/18 | Found by hand: after a failed search, "yes" placed an older order. A "yes" now counts only for the order shown in the last message. |
| 5, live site | Many failed | Many failed | Each copy of the app on Vercel had its own temporary database, so tokens made on one copy failed on another. All copies now share one Postgres database, and all 58 pass. |

## How some things work

- **Delivery time** is the slowest dish's cooking time plus travel time. Travel is the distance × 1.3 at 25 km/h.
- **Open or closed** comes from `is_open` in the dataset. Set `ENFORCE_OPEN_HOURS=true` to check opening hours too.
- **Total** is the sum of dish prices. The dataset has no delivery fees or taxes.
- **Allergies** use the labels in the dataset. If something is not labelled, such as garlic, Genie says it cannot check.
- **Order status** moves 10 times faster than real time, so a demo does not take an hour.

## Project structure

```
src/core       Safety rules, delivery time and opening hours
src/services   Accounts, restaurants, cart, orders and group meals
src/mcp        MCP server and its tools
src/genie      Chat agent: message reading, AI model and built-in planner
src/http       Web routes and login sessions
public         Web app
data           Restaurants, dishes and sample requests
evals          Full conversation checks
tests          Automated tests
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the design and known limits.

## Deploy

The project is set up for Vercel in `vercel.json`.

1. Import this repository in Vercel.
2. Add a Postgres database, such as Neon, and set `DATABASE_URL`. This is required, because Vercel runs several copies of the app and they must share data.
3. To use an AI model, set `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL`.
4. Deploy again after changing any setting. Later pushes to `main` are deployed automatically.

The tables and sample data are created on the first start.
