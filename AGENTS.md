# AGENTS.md — Twiggy Genie Rules
- Stack: Next.js App Router, TypeScript, Tailwind CSS, Neon Postgres (`@neondatabase/serverless`), Drizzle ORM, `zod@^4`.
- MCP Server: MUST use `@modelcontextprotocol/server` (v2) + `mcp-handler` (2.x) at `/mcp` (Streamable HTTP, stateless).
- Agent: Vercel AI SDK 7 (`ai`, `@ai-sdk/mcp`) connecting to `/mcp`.
- NEVER use deprecated `@modelcontextprotocol/sdk` v1, `/sse`, `server.tool(...)`, Redis, or in-memory Maps/setInterval for carts, confirmations, or orders.
- All diet, allergen, closed-restaurant, >Rs 2000 high-value, and confirmation-ID checks MUST live in deterministic TypeScript (`src/lib/guardrails.ts` + DB transactions), never prompt-only.
- Every cart, confirmation, and order DB query MUST filter by authenticated `userId`.
- NEVER add a `delivery_address` parameter to `add_to_cart`, `preview_order`, or `place_order` MCP tools; always use `user.address` from DB.