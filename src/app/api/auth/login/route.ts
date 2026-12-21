import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import {
  createTokenForUser,
  hashPassword,
  setAuthCookie,
  toPublicUser,
  verifyPassword,
} from "@/lib/auth";
import { invalidRequest, readJson } from "@/lib/http";

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1),
});

let dummyPasswordHash: string | null = null;

function dummyHash(): string {
  if (dummyPasswordHash) return dummyPasswordHash;
  const hashed = hashPassword("twiggy-dummy-password");
  dummyPasswordHash = hashed;
  return hashed;
}

export async function POST(req: Request) {
  const body = await readJson(req);
  if (!body.ok) return body.response;

  const parsed = loginSchema.safeParse(body.data);
  if (!parsed.success) return invalidRequest(parsed.error);

  const db = getDb();
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, parsed.data.email))
    .limit(1);

  const storedHash = user?.passwordHash ?? dummyHash();
  const passwordOk = verifyPassword(parsed.data.password, storedHash);
  if (!user?.passwordHash || !passwordOk) {
    return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
  }

  const token = await createTokenForUser(user.id, "login");
  await setAuthCookie(token);
  return NextResponse.json({ user: toPublicUser(user), token });
}
