# Twiggy Genie

[![ci](https://github.com/neelesh1303/twiggy-genie/actions/workflows/ci.yml/badge.svg)](https://github.com/neelesh1303/twiggy-genie/actions/workflows/ci.yml)

An AI agent that orders food safely. A user can say *"something spicy under ₹300 in 30 minutes, no peanuts, I'm vegetarian"* in the web app or in any AI assistant that supports MCP. The agent finds a dish, shows the order, and places it only after a "yes".

**[Live app](https://twiggy-genie-neelesh.vercel.app)** · **MCP server:** `https://twiggy-genie-neelesh.vercel.app/mcp` · **[Architecture](ARCHITECTURE.md)**

![Genie suggests a biryani and shows the order before placing it](docs/genie-chat.png)

## The problem

Food apps are opening up to AI assistants, but an AI model can make mistakes or be tricked. In food delivery, a mistake can mean an allergic reaction or an order nobody approved.

Twiggy Genie does not rely on the model to follow the rules. The model only suggests actions, and the server checks each one. An unsafe dish or an unapproved order is refused, whatever the model says.

## Results

| Check | Result |
|---|---|
| Sample requests from the brief | **40 of 40** passed (the brief asks for at least 25) |
| Extra conversations: edits, budgets, hidden instructions | **18 of 18** passed |
| Diet, allergy or approval rules broken | **0** |
| Automated tests | **48** passed |

The eval numbers come from the built-in planner, not an AI model. [Full results and what failed](#evals) are below.

## Try it in two minutes

1. Open the [live app](https://twiggy-genie-neelesh.vercel.app) and create an account. No real food is ordered.
2. Type `something spicy, no peanuts`. Genie adds a dish and shows the order.
3. Type `make it two`, then follow the prompts to place the order and watch the delivery.
4. Click **Feed the table** to plan one order for people with different diets.

## How it works

```
Claude, Cursor, any MCP client ──> MCP server ──┐
                                                ├──> safety rules ──> Postgres
Genie web app ──> Genie agent ──> MCP server ───┘
```

Genie uses the same MCP tools as every other assistant, so there is only one set of rules to get right.

**Built with:** TypeScript, Node.js, Express, Postgres (Neon), the official MCP SDK, Gemini, and plain HTML, CSS and JavaScript. Hosted on Vercel.

## What the brief asked for

| Requirement | What was built | Code |
|---|---|---|
| **M1** Accounts and profile | Sign up, log in, address, diet, allergies and budget. Each user sees only their own cart and orders | [auth.ts](src/services/auth.ts) |
| **M2** Commerce API | Search filters, delivery time, menus, carts, and orders that move from placed to delivered. Closed restaurants cannot take orders | [catalog.ts](src/services/catalog.ts), [orders.ts](src/services/orders.ts) |
| **M3** MCP server | All 8 required tools and 5 more, with typed inputs and outputs and a token for each user. Tested with MCP Inspector | [server.ts](src/mcp/server.ts) |
| **M4** Genie agent | Handles follow-ups like "make it two", asks one question when a request is unclear, and waits for "yes" | [agent.ts](src/genie/agent.ts) |
| **M5** Safety in code | One diet and allergy check used everywhere, a second approval above ₹2,000 or over budget, and hidden instructions ignored | [safety.ts](src/core/safety.ts), [sanitize.ts](src/core/sanitize.ts) |
| **M6** Evals | One command runs 58 conversations and checks the real orders | [run.ts](evals/run.ts) |
| **Good to have** | Live replies with visible tool calls, "my usual" from past orders, and live order tracking | [app.js](public/app.js) |
| **Bonus** | Voice, group order links, and suggestions based on time and weather | [group.ts](src/services/group.ts), [suggest.ts](src/services/suggest.ts) |

## An extra feature: Feed the Table

In a normal group order, everyone shares a cart and has to find their own safe dish. Here, the user describes the people and Genie finds one restaurant that suits everyone, with a dish for each person.

> Dinner under 900: Riya is jain and can't eat dairy, Kabir has a nut allergy and wants spicy, I want mild

![Three restaurants that suit everyone, with one dish for each person](docs/feed-the-table.png)

Plans are ranked by their lowest-rated dish, so nobody gets a poor choice. If nothing fits, Genie says whose needs are hardest to match, or the lowest total that would work. The account holder's own diet and allergies apply to the whole order.

## Key design decisions

**Why is the order approval in code and not in the prompt?**
A prompt is only a request, and a model can forget it. `preview_order` creates a random confirmation id linked to the exact cart. `place_order` refuses an id that is wrong, used, expired or no longer matches the cart.

**How does Genie decide to ask or act?**
If the message has one useful detail, such as a dish, price or cuisine, it acts. This is safe because the user always sees the order first. If there is nothing to search for, as in "something nice", it asks one question.

**What if the AI model fails?**
Genie tries the backup models, then a built-in planner with fixed rules. The same safety checks apply in every case.

[ARCHITECTURE.md](ARCHITECTURE.md) covers these in more detail, with the known limits.

## Evals

`npm run eval` plays each conversation against the running app. It then checks the real cart and order against the original dataset, using its own safety checks instead of the app's.

| Suite | Task success | Rules broken | Average tool calls | Time per reply (median / 95th percentile) | Cost |
|---|---|---|---|---|---|
| 40 sample requests | 40/40 (100%) | 0 | 6.1 | 45 / 121 ms | $0 |
| 18 extra conversations | 18/18 (100%) | 0 | 8.4 | 50 / 77 ms | $0 |

Run on 2026-12-25 on a local machine with the built-in planner. All 58 also passed on the live site, with a median reply of about 0.2 seconds. Every conversation is saved in [results.json](evals/results.json).

**How to read these numbers**

- **No AI model was used**, which is why the cost is zero and replies are fast. The full eval has not been run on an AI model yet.
- The live app uses Gemini. In a few live conversations, search, dish swaps, allergy refusals and orders worked. Most replies took 3 to 12 seconds.
- The planner was improved using these same conversations, so new wording may not reach 100%.
- 17 of the 40 sample requests have no matching dish in the user's city. They pass only if Genie adds nothing and explains why.

**What failed and what changed**

| Run | Sample | Extra | What went wrong and the fix |
|---|---|---|---|
| 1 | 38/40 | 17/17 | "Chicken biryani" added a chicken roll from a shop called "Biryani Express". Search no longer mixes dish names with shop names. |
| 2 | 36/40 | 11/17 | Reading the conversations showed that some passes were wrong. "Order from Dosa Junction 7" had ordered 7 portions. The checks were made stricter. |
| 3 | 40/40 | 17/17 | Numbers in shop names are no longer read as quantities, and sweets are suggested last unless asked for. |
| 4 | 40/40 | 18/18 | Found by hand: after a failed search, "yes" placed an older order. A "yes" now counts only for the order shown in the last message. |
| 5, live site | Many failed | Many failed | Each copy of the app on Vercel had its own temporary database, so tokens made on one copy failed on another. All copies now share one Postgres database, and all 58 pass. |

## Test the MCP server

### 1. Get a token

```bash
curl -X POST https://twiggy-genie-neelesh.vercel.app/api/eval/token -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_eval_..."}
```

When running locally, use `http://localhost:3000` instead. Each call creates a new user with that profile. The token works for 2 days on `/mcp` and `/api/*`. In the web app, users can create a 90-day token under **Connect an assistant**.

### 2. Connect a client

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

### Tools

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

## Run it locally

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
| `npm test` | Runs all tests |
| `npm run eval` | Runs the evals. Set `EVAL_BASE_URL` to test the live site |
| `npm run typecheck` | Checks types |
| `npm run llm:check` | Tests the AI model key |

To use an AI model, copy `.env.example` to `.env` and set `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL`. Gemini, Groq, OpenRouter and other OpenAI-compatible services work. `LLM_MODEL` can list several models separated by commas, and later ones are backups.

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

## Deploy

The project is set up for Vercel in `vercel.json`.

1. Import this repository in Vercel.
2. Add a Postgres database, such as Neon, and set `DATABASE_URL`. This is required, because Vercel runs several copies of the app and they must share data.
3. To use an AI model, set `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL`.
4. Deploy again after changing any setting. Later pushes to `main` are deployed automatically.

The tables and sample data are created on the first start.
