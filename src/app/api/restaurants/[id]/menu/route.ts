import { z } from "zod";
import { getMenu } from "@/lib/services/commerce";
import { invalidRequest } from "@/lib/http";
import { withAuth } from "@/lib/with-auth";

const menuSchema = z.object({
  max_price: z.coerce.number().int().positive().optional(),
  q: z.string().trim().min(1).optional(),
});

type MenuContext = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: MenuContext) {
  const params = new URL(req.url).searchParams;
  const parsed = menuSchema.safeParse({
    max_price: params.get("max_price") ?? undefined,
    q: params.get("q") ?? undefined,
  });
  if (!parsed.success) return invalidRequest(parsed.error);

  const { id } = await ctx.params;
  return withAuth(req, (user) =>
    getMenu(user, id, { maxPrice: parsed.data.max_price, query: parsed.data.q }),
  );
}
