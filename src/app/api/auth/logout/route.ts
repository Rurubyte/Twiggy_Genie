import { NextResponse } from "next/server";
import { clearAuthCookie, getAuthUser, readRequestToken, revokeToken, unauthorizedResponse } from "@/lib/auth";

export async function POST(req: Request) {
  const token = await readRequestToken(req);
  const user = await getAuthUser(req);

  if (token) await revokeToken(token);
  await clearAuthCookie();

  if (!user) return unauthorizedResponse();
  return NextResponse.json({ ok: true });
}
