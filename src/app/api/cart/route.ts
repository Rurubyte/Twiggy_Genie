import { z } from "zod";
import { addToCart, clearCart, removeFromCart, viewCart } from "@/lib/services/commerce";
import { invalidRequest, readJson } from "@/lib/http";
import { withAuth } from "@/lib/with-auth";

const addSchema = z.object({
  dish_id: z.string().trim().min(1),
  quantity: z.int().positive(),
  replace_cart: z.boolean().optional(),
  set_quantity: z.boolean().optional(),
});

export async function GET(req: Request) {
  return withAuth(req, (user) => viewCart(user));
}

export async function POST(req: Request) {
  const body = await readJson(req);
  if (!body.ok) return body.response;

  const parsed = addSchema.safeParse(body.data);
  if (!parsed.success) return invalidRequest(parsed.error);

  return withAuth(req, (user) =>
    addToCart(user, parsed.data.dish_id, parsed.data.quantity, {
      replaceCart: parsed.data.replace_cart,
      setQuantity: parsed.data.set_quantity,
    }),
  );
}

export async function DELETE(req: Request) {
  const dishId = new URL(req.url).searchParams.get("dish_id")?.trim();
  return withAuth(req, (user) => (dishId ? removeFromCart(user, dishId) : clearCart(user)));
}
