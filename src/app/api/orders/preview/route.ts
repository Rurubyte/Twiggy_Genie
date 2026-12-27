import { previewOrder } from "@/lib/services/commerce";
import { withAuth } from "@/lib/with-auth";

export async function POST(req: Request) {
  return withAuth(req, (user) => previewOrder(user));
}
