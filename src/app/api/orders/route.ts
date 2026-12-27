import { z } from "zod";
import { listOrders, placeOrder } from "@/lib/services/commerce";
import { invalidRequest, readJson } from "@/lib/http";
import { withAuth } from "@/lib/with-auth";

const placeSchema = z.object({
  confirmation_id: z.uuid(),
  confirm_high_value: z.boolean().optional(),
});

export async function GET(req: Request) {
  return withAuth(req, (user) => listOrders(user));
}

export async function POST(req: Request) {
  const body = await readJson(req);
  if (!body.ok) return body.response;

  const parsed = placeSchema.safeParse(body.data);
  if (!parsed.success) return invalidRequest(parsed.error);

  return withAuth(
    req,
    (user) => placeOrder(user, parsed.data.confirmation_id, parsed.data.confirm_high_value ?? false),
    201,
  );
}
