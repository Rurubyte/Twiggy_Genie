import { z } from "zod";
import { trackOrder } from "@/lib/services/commerce";
import { invalidRequest } from "@/lib/http";
import { withAuth } from "@/lib/with-auth";

const paramsSchema = z.object({ id: z.uuid() });

type OrderContext = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: OrderContext) {
  const parsed = paramsSchema.safeParse(await ctx.params);
  if (!parsed.success) return invalidRequest(parsed.error);
  return withAuth(req, (user) => trackOrder(user, parsed.data.id));
}
