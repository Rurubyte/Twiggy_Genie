import { z } from "zod";
import { cancelOrder } from "@/lib/services/commerce";
import { invalidRequest } from "@/lib/http";
import { withAuth } from "@/lib/with-auth";

const paramsSchema = z.object({ id: z.uuid() });

type CancelContext = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: CancelContext) {
  const parsed = paramsSchema.safeParse(await ctx.params);
  if (!parsed.success) return invalidRequest(parsed.error);
  return withAuth(req, (user) => cancelOrder(user, parsed.data.id));
}
