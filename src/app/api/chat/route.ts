import { NextResponse } from "next/server";
import { z } from "zod";
import { runGenieTurn } from "@/lib/agent/genie";
import { isPublicUser, requireAuthUser } from "@/lib/auth";
import { invalidRequest, readJson } from "@/lib/http";
import { listOrders, viewCart } from "@/lib/services/commerce";

const chatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(4000),
      }),
    )
    .min(1)
    .max(24)
    .refine((arr) => arr[arr.length - 1]?.role === "user", {
      message: "Last message must be from the user.",
    }),
});

export async function POST(req: Request) {
  const auth = await requireAuthUser(req);
  if (!isPublicUser(auth)) return auth;

  const body = await readJson(req);
  if (!body.ok) return body.response;

  const parsed = chatSchema.safeParse(body.data);
  if (!parsed.success) return invalidRequest(parsed.error);

  try {
    const result = await runGenieTurn(auth, parsed.data.messages);
    const [cart, ordersData] = await Promise.all([viewCart(auth), listOrders(auth)]);
    return NextResponse.json({
      ...result,
      cart,
      orders: ordersData.orders,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Chat agent failed.";
    return NextResponse.json({ error: message }, { status: 503 });
  }
}