# Twiggy Genie

Twiggy Genie is a diet- and allergen-safe food delivery app for six Indian cities. A chat concierge and a remote MCP server both call the same commerce service. Diet, allergen, closed-restaurant, high-value, and confirmation checks run in TypeScript against Neon Postgres. They are not left to the model.

## Live links

These URLs are the ones hardcoded in `scripts/eval.ts` and `src/components/TwiggyGenieApp.tsx`. There is no `vercel.json` in the repo.

- App: https://twiggy-genie-beta-six.vercel.app
- MCP endpoint: https://twiggy-genie-beta-six.vercel.app/mcp
- Health: https://twiggy-genie-beta-six.vercel.app/api/health

## Tech stack

From `package.json`:

- Next.js 16.5.3 (App Router) and React 19.3.1
- TypeScript 5
- Tailwind CSS 4
- Neon Postgres via `@neondatabase/serverless` and Drizzle ORM
- Zod 4
- MCP: `mcp-handler` 2.x and `@modelcontextprotocol/server` 2.x at `/mcp` (Streamable HTTP)
- Vitest for guardrail tests

Gemini and Groq are not npm dependencies. `src/lib/agent/genie.ts` calls them over HTTP. Gemini is the default (`LLM_PROVIDER` unset, model `gemini-2.5-flash` unless `GEMINI_MODEL` is set). Groq is the fallback (`GROQ_MODEL` defaults to `allam-2-7b` in code). `AGENTS.md` mentions the Vercel AI SDK; the installed app does not depend on `ai` or `@ai-sdk/mcp`. The chat route calls `runGenieTurn` in-process.

## What the code does

- Allergen and diet checks in `src/lib/guardrails.ts`: diets `veg`, `jain`, `eggetarian`, `nonveg`; allergen aliases such as peanuts, milk, and prawns; Jain requires `jain_friendly` veg dishes.
- Closed restaurants (`is_open: false`) cannot be added to a cart or ordered. `18:00-02:00` hours are a badge (`is_within_scheduled_hours`) and do not block the order.
- Checkout is two steps. `preview_order` writes an `order_confirmations` row (`confirmation_id`, `cart_snapshot_hash`, 10-minute `expires_at`). `place_order` accepts that id, rechecks the hash and total, and claims the row with a conditional `UPDATE ... WHERE used_at IS NULL`. Totals above Rs 2000 need `confirm_high_value: true`.
- Delivery address always comes from `users.address`. No tool schema has a `delivery_address` argument.
- Eight MCP tools, bearer token required: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- Restaurant copy is returned only as `untrusted_restaurant_description`, after `sanitizeRestaurantDescription` strips sentences that match the injection patterns in `guardrails.ts`.
- Catalog ids stay as seeded: `R001`–`R120` (120 restaurants) and `D0001`–`D3000` (3,000 dishes) in `data/twiggy_genie_v1`.

## Setup

There is no `.env.example`. The process reads these variables from the environment (Drizzle and the seed script also load `.env.local`):

| Variable | Required | Role |
| --- | --- | --- |
| `DATABASE_URL` | Yes, for any DB call | Neon Postgres connection string |
| `TOKEN_PEPPER` | No | Extra input to the SHA-256 stored for bearer tokens. Empty string if unset |
| `GEMINI_API_KEY` | One of the two LLM keys | Gemini generateContent |
| `GEMINI_MODEL` | No | Defaults to `gemini-2.5-flash` |
| `GROQ_API_KEY` | One of the two LLM keys | Groq chat completions fallback |
| `GROQ_MODEL` | No | Defaults to `allam-2-7b` |
| `LLM_PROVIDER` | No | `gemini` (default) or `groq` |
| `EVAL_BASE_URL` | No | Used only by `scripts/eval.ts`. Defaults to the live app URL |

```bash
npm install
npm run db:push
npm run db:seed
npm run dev
```

Other scripts: `npm run build`, `npm start`, `npm test` (`vitest run` on `tests/guardrails.test.ts`), `npm run lint`.

Seed reads only `data/twiggy_genie_v1/restaurants.json` and `dishes.json`. Cities that can be stored on a user are Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, and Pune.

## Test bearer token

`POST /api/eval/token` creates an isolated eval user (`is_eval_user: true`, no password) and returns `201` with `{ "token": "<plaintext>" }`. The token is stored only as a SHA-256 hash. Unknown cities return `400` and the six valid city names.

```bash
curl -X POST https://twiggy-genie-beta-six.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d "{\"diet\":\"veg\",\"allergens\":[\"peanut\"],\"city\":\"Bengaluru\",\"budget\":500}"
```

`diet` is `veg`, `jain`, `eggetarian`, or `nonveg`. `allergens` is a string array. `budget` is optional (defaults to 500). Send the token as `Authorization: Bearer <token>` to `/mcp` or `POST /api/chat`.

Signup and login (`POST /api/auth/signup`, `POST /api/auth/login`) also issue a token and set an HttpOnly `twiggy_token` cookie. The MCP route does not accept that cookie. It requires the Bearer header.

## Eval

The repo does not contain a saved eval score or log. `scripts/eval.ts` runs 25 built-in cases (`E01`–`E25`) against `EVAL_BASE_URL` (default the live app). Each case mints an eval token, posts one chat turn, and prints pass/fail plus a summary percentage. It is not wired to `npm test`.

An early live run was reported at about 40%. That number is not stored in this repository. The failures lined up with three things still visible in the code and harness:

- Eval profiles must use one of the six seeded city names. `resolveCity` only accepts Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, and Pune (case-insensitive). Any other city fails token creation before the agent runs.
- Gemini rate limits: the harness retries the chat call once after 7 seconds on HTTP 429 or a body with no `provider`, then waits 6 seconds between cases.
- The Groq fallback default was `llama-3.1-8b-instant`. Commit `4eb4bc2` changed that default to `allam-2-7b`. `GROQ_MODEL` still overrides it. Gemini stays primary (`gemini-2.5-flash` unless `GEMINI_MODEL` is set).

What the current code does about those paths: city matching is case-insensitive against the six centroids, `scripts/eval.ts` retries a 429 once and paces cases, and `runGenieTurn` tries the other configured provider after the first one throws. The Groq default in source is `allam-2-7b`, not the older Llama instant model.
