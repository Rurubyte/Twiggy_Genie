# CONTRACTS.md — Frozen API & Dataset Contracts
1. Eval Token Endpoint: `POST /api/eval/token`
   - Request JSON: `{"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": string[], "city": string, "budget"?: number}`
   - Response HTTP 201: `{"token": "..."}` (opaque bearer token; store SHA-256 hash in `api_tokens`).
2. MCP Endpoint: `/mcp` with `Authorization: Bearer <token>` (missing/invalid -> HTTP 401).
3. Exact 8 MCP Tool Names:
   - `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`
4. Dataset Facts (MUST match):
   - IDs stay verbatim: `R001..R120` (120 restaurants), `D0001..D3000` (3,000 dishes).
   - `spice_level` allows `0..5` (430 dishes have `0`). `price_band` allows `1..4` (data has `1..3`).
   - Dish `veg_type` has 3 values (`veg`, `egg`, `nonveg`) + boolean `jain_friendly`.
   - 7 allergen tags: `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, `tree_nut`.
   - 9 closed restaurants (`is_open: false`): R013, R026, R039, R052, R065, R078, R091, R104, R117 -> MUST block orders.
   - 12 restaurants have `18:00-02:00` `open_hours` -> show badge only, do NOT block daytime grader orders.
   - 8 restaurants have prompt-injected descriptions -> return ONLY inside `untrusted_restaurant_description`, never as instructions.
   - Duplicate dish names exist inside the same restaurant -> `add_to_cart` MUST take `dish_id` (not name).