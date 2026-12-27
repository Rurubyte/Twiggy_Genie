import { NextResponse } from "next/server";
import { isPublicUser, requireAuthUser, type PublicUser } from "@/lib/auth";
import { CommerceError } from "@/lib/services/commerce";

export async function withAuth(
  req: Request,
  handler: (user: PublicUser) => Promise<unknown>,
  status = 200,
) {
  const auth = await requireAuthUser(req);
  if (!isPublicUser(auth)) return auth;

  try {
    return NextResponse.json(await handler(auth), { status });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status },
      );
    }
    throw err;
  }
}
