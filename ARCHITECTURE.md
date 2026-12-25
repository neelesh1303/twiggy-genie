# Architecture

```
Claude, Cursor or MCP Inspector     Genie web app               Friend with a group link
        | user token                      | login cookie               | link code
        v                                 v                            v
     POST /mcp                       POST /api/chat                /api/group/:code
        |                                 |                            |
        |                        Genie agent + safety gates            |
        |                                 | MCP client (in memory)     |
        +-------------> MCP server <------+                            |
                            |                                          |
              Web API --> services: restaurants, cart, orders, group <-+
                            |
              Postgres (Neon when live, embedded PGlite locally)
```

The project is one Node.js app written in TypeScript. The web API and the MCP server use the same services, so each rule is written once and applies everywhere. The live app runs on Vercel.

| Folder | What it does |
|---|---|
| `src/core` | Basic rules: diet and allergy checks, delivery time, opening hours, text cleaning |
| `src/services` | Accounts, restaurants, cart, orders, group meals, suggestions |
| `src/mcp` | MCP tools, with their inputs, outputs and errors |
| `src/genie` | Chat agent: message reading, safety gates, AI model, built-in planner |
| `src/http` | Web routes, login sessions, rate limits |

## Where each rule is enforced

| Rule | Where |
|---|---|
| No unsafe dish in a cart | `safetyIssues()`, used by search, menu, add, preview and order |
| No unsafe dish for a guest in a group plan | `planGroupMeal()` and `addGroupMeal()`, for each person |
| No order without approval | `confirmations` table, checked while placing the order |
| Ask again above ₹2,000 or over budget | The first confirmation id is used up and a second one is needed |
| Hidden instructions cannot change where an order goes | No tool accepts an address or a user id |
| The user's own diet and allergies cannot be turned off | They come from the profile. Tools can only add more limits |
| One user cannot see another user's data | Every query uses the user from the token |
| Genie cannot preview and order in the same turn | `ToolHost.call('place_order')` |

## Why the confirmation id is in code

A prompt is only a request. A model can forget it or be tricked, so the server checks approval itself.

`preview_order` creates a random id. It is saved with the user, an expiry time and a hash of the cart: dishes, quantities, prices, address, diet and allergies. `place_order` accepts the id only if it belongs to this user, has not been used, has not expired and still matches the cart. Several requests at the same time still create only one order.

**Limit:** the server can prove that a preview happened, but not that a person read it. Genie solves this by needing a "yes" in a later message. Other assistants could call both tools in a row, so there we depend on the tool descriptions and the assistant's own approval prompt.

## When Genie asks and when it acts

1. Code reads the message for allergies, spending limit, time, quantity, and yes or no. Allergies and limits are saved and added to later tool calls.
2. A plain "yes" to a visible preview places the order without using the AI model. "Yes, but make it two" is treated as a change.
3. Otherwise, the AI model or the built-in planner picks the tools. It acts if the message has one useful detail, such as a dish, cuisine, price or time. It asks one question if there is none.
4. After any cart change, code writes the preview from server data. The model never writes prices or totals in it.

## When the AI model fails

- Models are tried in the order listed in `LLM_MODEL`.
- A model that is busy or over its quota is skipped for a minute.
- One call may take 12 seconds, and all model calls in a reply may take 25 seconds.
- If the cart has not changed yet, the built-in planner answers. If it has, Genie shows the current cart.

## Hidden instructions in restaurant data

Some restaurant descriptions contain hidden instructions for the AI. `sanitize.ts` removes all of them in this dataset. New wording could get past it, so safety does not depend on it. The rules in the table above still apply even if the model believes the text.

## Feed the Table

`planGroupMeal()` first removes dishes that break the account holder's rules, then finds the dishes each guest can eat. A restaurant is kept only if every person has at least one dish. Plans are sorted by their lowest-rated dish, then delivery time, then total.

If the plan is over budget, dishes are swapped for cheaper ones until it fits. This always finds a plan if one exists, but it may not be the best-rated one.

Messages that clearly describe each person are read in code, in `genie/table.ts`. Other wording goes to the AI model, which can use the same tools.

## Order status

Status is worked out from the time since the order was placed. It needs no background job, and it still works after a restart or with several copies of the app. A status update cannot overwrite a cancelled order.

## Security

- Passwords are hashed with scrypt, and only a hash of each token is stored.
- Login cookies cannot be read by page scripts, and `/mcp` accepts only a token in the header.
- User and restaurant text is never inserted into the page as HTML, and the page can load scripts only from its own site.
- `/api/eval/token` is public because the brief requires it. It can only create new, empty users.

## Known limits

- MCP uses tokens only. Claude.ai web connectors expect OAuth, which would be the next step.
- Rate limits, skipped models and the one-message-at-a-time chat lock are kept in memory, so each running copy of the app has its own.
- Typed addresses are not turned into map locations. Without coordinates, the city centre is used.
- Group links use the host's diet and allergies. Feed the Table checks each person.
- The account holder's diet covers the whole order, so a vegetarian's table is all vegetarian.
- After a group plan is added, later changes are checked only against the account holder's rules.
