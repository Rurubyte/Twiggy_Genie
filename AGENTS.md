# AGENTS.md — Twiggy Genie Rules
- Stack: Next.js App Router, TypeScript, Tailwind CSS, Neon Postgres (`@neondatabase/serverless`), Drizzle ORM, `zod@^4`.
- MCP Server: MUST use `@modelcontextprotocol/server` (v2) + `mcp-handler` (2.x) at `/mcp` (Streamable HTTP, stateless).
- Agent: Vercel AI SDK 7 (`ai`, `@ai-sdk/mcp`) connecting to `/mcp`.
- NEVER use deprecated `@modelcontextprotocol/sdk` v1, `/sse`, `server.tool(...)`, Redis, or in-memory Maps/setInterval for carts, confirmations, or orders.
- All diet, allergen, closed-restaurant, >Rs 2000 high-value, and confirmation-ID checks MUST live in deterministic TypeScript (`src/lib/guardrails.ts` + DB transactions), never prompt-only.
- Every cart, confirmation, and order DB query MUST filter by authenticated `userId`.
- NEVER add a `delivery_address` parameter to `add_to_cart`, `preview_order`, or `place_order` MCP tools; always use `user.address` from DB.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
