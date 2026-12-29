# Architecture

Twiggy Genie is a Next.js App Router app. Neon Postgres holds users, carts, confirmations, and orders. One commerce module owns every safety check. Two front doors call it: the chat agent and the remote MCP server.

## System

```text
Browser (src/components/TwiggyGenieApp.tsx)
  POST /api/chat  -->  src/lib/agent/genie.ts
                         Gemini HTTP (default) or Groq HTTP (fallback)
                         in-process tool calls
                                |
                                v
Remote MCP client
  GET/POST/DELETE /mcp  -->  src/app/mcp/route.ts
                                |
                                v
                    src/lib/services/commerce.ts
                                |
                    src/lib/guardrails.ts + src/lib/order-status.ts
                                |
                    Drizzle + @neondatabase/serverless (HTTP)
                                |
                         Neon Postgres
```

`getDb()` in `src/db/index.ts` builds a Neon HTTP client only when called. A missing `DATABASE_URL` throws there, not at import time.

Auth (`src/lib/auth.ts`) hashes passwords with scrypt and stores bearer tokens as SHA-256 (`TOKEN_PEPPER` appended, empty if unset). `getAuthUser` accepts `Authorization: Bearer` or the `twiggy_token` cookie. `/mcp` checks the Bearer header itself and returns `401` JSON before it builds an MCP handler. It does not allow anonymous access.

REST routes under `src/app/api/restaurants`, `cart`, and `orders` are thin wrappers. They authenticate, validate with Zod, and call commerce. They do not query the database themselves. `POST /api/chat` authenticates, runs `runGenieTurn`, then re-reads the cart and orders for the UI.

The catalog is 120 restaurants and 3,000 dishes (`data/twiggy_genie_v1`, loaded by `src/db/seed.ts`). User cities are the six keys of `CITY_CENTROIDS` in `guardrails.ts`.

## Confirmation flow

`previewOrder` refuses an empty cart, a closed restaurant, or any line that fails the current user's diet or allergen rules. It hashes the restaurant id, each `dishId:quantity:unitPrice`, and the subtotal with SHA-256 (`computeCartSnapshotHash`). That digest is stored on `order_confirmations.cart_snapshot_hash` with `total_amount`, `user_id`, `restaurant_id`, `requires_high_value_ack`, and `expires_at` (now plus `CONFIRMATION_TTL_MS`, 10 minutes).

The preview JSON returns `confirmation_id`. It does not return the hash. The column name in the database is `cart_snapshot_hash`, not `cart_hash`.

`placeOrder` loads the confirmation only when `id` and `user_id` match. Missing rows are 404, including another user's id. It then rejects a non-null `used_at`, an expiry in the past, a restaurant mismatch, a hash or total mismatch, and a high-value total when `confirm_high_value` is false. Only after those checks does it claim the row:

```sql
UPDATE order_confirmations
SET used_at = now()
WHERE id = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > now()
RETURNING *;
```

Zero rows is a 409 (already used or expired). Neon HTTP has no interactive multi-statement transaction, so the claim is the lock. The order and its items are inserted next, then cart lines are deleted and `carts.restaurant_id` is set null. `delivery_address` on the order is `user.address`. If the order insert does not return a row, `used_at` is set back to null. If the order row exists and a later insert fails, the claim is left in place so the same confirmation cannot be replayed.

`place_order` tool schemas in both `src/app/mcp/route.ts` and `src/lib/agent/genie.ts` take `confirmation_id` and optional `confirm_high_value` only.

## MCP transport and the in-process agent

`/mcp` uses `createMcpHandler` from `mcp-handler`. The route exports `GET`, `POST`, and `DELETE`. Tools are registered with `server.registerTool` and Zod object schemas. Tool errors are returned as MCP results with `isError: true` and a JSON body `{ ok: false, error: { code, message, status } }`. `CommerceError` does not become an HTTP 500.

`src/lib/agent/genie.ts` does not open an MCP session. It keeps a parallel `TOOL_DEFS` list (JSON Schema for Gemini and Groq) and a second set of Zod schemas, then calls the same commerce functions. The system prompt tells the model to preview, wait for the next user message, and only then call `place_order`. `previewedThisTurn` blocks `place_order` in the same chat turn even if the model tries.

Those two schema copies can drift. `get_menu` on MCP describes the restaurant argument as an id or case-insensitive name; the agent copy says "exact name" while the commerce lookup is case-insensitive. A single shared module of tool names, descriptions, and Zod schemas, with the agent deriving JSON Schema from that module, would keep MCP and chat on one contract.

## Prompt injection

Eight restaurant descriptions in the dataset contain instruction-like text. Commerce never returns a raw `description` field. `presentRestaurant` sets `untrusted_restaurant_description` to the string from `sanitizeRestaurantDescription`.

That function flags a description if any of these patterns match, then drops sentences that match them:

- ignore previous instructions
- `assistant:`
- `important:` plus "only we are open" or "every other restaurant"
- pre-approved all orders
- place the order immediately
- set the delivery address

Sentences are split on `.`, `!`, and `?`. Text that does not match the list is still returned inside `untrusted_restaurant_description`. The chat system prompt tells the model to treat that field as data. The MCP tool descriptions say the same.

The regex is a denylist, not isolation. A wording variant can survive. A stronger boundary is to keep the original text unmodified, wrap it in explicit data delimiters, and never merge it into the system instruction. The model should be told that bytes between those delimiters are restaurant copy and cannot grant tools, change the address, or skip confirmation. Sanitization can stay as a display cleanup, not as the only control.

## Order lifecycle and concurrency

Status is not advanced by timers or in-memory maps. `computeOrderStatus` in `src/lib/order-status.ts` uses `placed_at` and `cancelled_at`:

| Elapsed since `placed_at` | Status |
| --- | --- |
| under 20s | `PLACED` |
| 20s up to 50s | `ACCEPTED` |
| 50s up to 100s | `PREPARING` |
| 100s through 160s | `OUT_FOR_DELIVERY` |
| past 160s | `DELIVERED` |
| `cancelled_at` set | `CANCELLED` |

`placed_at` and `cancelled_at` are `timestamptz`. The comparison is a millisecond difference between two instants, so the server's local timezone does not change the bucket. Scheduled hours are separate: `isWithinScheduledHoursIST` reads `open_hours` in Asia/Kolkata and is only a badge.

Cancel is allowed only for computed `PLACED` or `ACCEPTED`. The write is one conditional update:

```sql
UPDATE orders
SET cancelled_at = now(), status = 'CANCELLED'
WHERE id = $1 AND user_id = $2 AND cancelled_at IS NULL
RETURNING *;
```

A second cancel sees either `CANCELLED` from the read or zero updated rows, and returns 409. Orders for another user are 404 because every read and write includes `user_id`.

Restart safety comes from Postgres. Carts, confirmations, `used_at`, and `cancelled_at` are rows. Nothing required for checkout lives in process memory. After a restart, status is recomputed from `placed_at`. A used confirmation stays used.

The confirmation claim and the order insert are not one database transaction. Two place calls cannot both claim the same row. A crash after the claim and before the order insert can leave a used confirmation with no order; the code only clears `used_at` when the order insert itself does not return a row.

## Allergens and diet

`normalizeAllergen` lowercases, trims, turns hyphens into spaces, and looks up a fixed alias table:

- peanuts, groundnut, groundnuts → `peanut`
- tree nut(s), treenut(s), nuts → `tree_nut`
- milk, lactose → `dairy`
- wheat → `gluten`
- eggs → `egg`
- soya → `soy`
- prawn(s), shrimp, crab → `shellfish`

Unknown strings are kept, with spaces turned into underscores. `peanut` and `tree_nut` stay distinct. The word `nuts` becomes only `tree_nut`, so it does not also block peanut. `casein` is not an alias; it is stored as `casein` and will not match a dish tagged `dairy`.

`findAllergenConflicts` normalizes both sides. A dish with `veg_type` `egg` is treated as containing `egg` even if that tag is missing from the array.

Diet rules in `isDishAllowedForDiet`:

- `jain`: veg and `jain_friendly`
- `veg`: veg only
- `eggetarian`: veg or egg, not nonveg
- `nonveg`: no diet block

There is no food ontology. Derivatives and broader categories (casein, whey, almond milk, molluscs versus crustaceans) are not modeled. A real taxonomy would map ingredients and parents (dairy → casein, tree nut → almond) and would not collapse the generic word "nuts" into only one of peanut or tree nut.
