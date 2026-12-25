# Architecture

```
Claude / Cursor / Inspector          Genie web app            Friend with a group link
        | bearer token                    | cookie                     | link code
        v                                 v                            v
     POST /mcp                       POST /api/chat (SSE)          /api/group/:code
        |                                 |                            |
        |                        Genie agent + ToolHost gates          |
        |                                 | MCP client (in memory)     |
        +-------------> MCP server <------+                            |
                            |                                          |
          Commerce REST --> services: catalog, cart, orders, group <---+
                            |
                        Postgres (Neon in production, PGlite locally)
```

One process, one language (TypeScript, run directly by Node). The web API and the MCP server use the same services, so a rule written once applies everywhere.

| Folder | Responsibility |
|---|---|
| `src/core` | Pure rules: diet and allergen safety, ETA, opening hours, text sanitising |
| `src/services` | Auth, catalogue, cart, orders, groups, suggestions |
| `src/mcp` | Tool schemas and error mapping |
| `src/genie` | Message parsing, tool gates, LLM loop, rules planner |
| `src/http` | Routes, sessions, rate limits |

## Where each guarantee lives

| Guarantee | Enforced in |
|---|---|
| No unsafe dish in a cart | `safetyIssues()`, called by search, menu, add, preview and place |
| No unsafe dish for a guest in a group plan | `planGroupMeal()` and `addGroupMeal()`, per person |
| No order without approval | `confirmations` table, checked in the `place_order` transaction |
| Ask again above ₹2,000 or over budget | First id is used up; a stage 2 id is issued |
| Injected text cannot redirect an order | No tool accepts an address, user or diet |
| One user cannot reach another's data | Every query filters by the user from the token |
| Genie cannot order in the turn it previews | `ToolHost.call('place_order')` |

## Confirmation id

`preview_order` stores a random id with the user, expiry and a hash of the cart: dishes, quantities, prices, address, diet and allergens. `place_order` locks the cart, then checks that the id belongs to this user, is unused, is unexpired and still matches. The used flag and the order are written in one transaction, and `orders.confirmation_id` is unique, so parallel calls create one order.

**Limit:** the server can prove that a preview happened, not that a person read it. An external assistant could call both tools in a row. Genie closes this gap by requiring a yes in a later message. For other clients we rely on tool descriptions, `destructiveHint` and the client's own approval prompt.

## Genie: asking or acting

1. Code parses the message for allergies, spending limit, time, quantity and yes or no. Allergies and limits are saved and added to every later tool call.
2. A plain yes to a visible preview places the order in code. "Yes, but make it two" is treated as an edit.
3. Otherwise the LLM, or the rules planner, picks tools. It acts if there is one usable signal, such as a dish, cuisine, spice, price, time or shop. It asks one question if there is none, or if an edit could mean two dishes.
4. After any cart change, code writes the preview from server data.

If the LLM provider fails before changing the cart, the rules planner answers instead.

## Prompt injection

Some restaurant descriptions contain hidden instructions for the AI. `sanitize.ts` removes all of them in this dataset. New wording could get past it, so safety does not depend on it. The rules in the table above still apply even if the model believes the text.

## Feed the Table

`planGroupMeal()` filters each open kitchen's dishes once by the account holder's rules, then once per guest. A restaurant is feasible only if every guest has at least one dish. Plans are ranked by their lowest dish rating, then ETA, then total. For a budget, a greedy pass swaps to cheaper dishes until the total fits. It always finds a plan if the cheapest combination fits, but the plan is not guaranteed to be the best-rated one.

Chat messages with a clear need per person are parsed in code (`genie/table.ts`), so the result does not depend on a model. Other phrasings go to the LLM, which can call the same tools.

## Order simulator

Status is computed from time since `placed_at` and written on read. It needs no worker, survives restarts and works with several instances. The status update checks the previous status, so it cannot overwrite a cancel.

## Security

Passwords use scrypt. Tokens are random and stored as SHA-256 hashes. Cookies are HttpOnly and SameSite=Lax, and `/mcp` accepts only the header. All text is rendered with `textContent` under a strict CSP. `/api/eval/token` is public because the brief requires it; it can only create new, empty users.

## Known limits

- Bearer tokens only. Claude.ai's web connectors expect OAuth, which is the next step.
- Rate limits and the one-message-at-a-time chat lock are kept in memory, so each running copy of the app has its own.
- Addresses are not geocoded.
- Group links apply the host's diet and allergies, not each friend's. Feed the Table checks each person.
- The account holder's diet covers the whole order, so a vegetarian's table is all vegetarian.
- After a group plan is added, later edits are checked against the account holder only.
