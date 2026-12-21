import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { apiTokens, users } from "@/db/schema";
import { getDb } from "@/db";
import { CITY_CENTROIDS, normalizeAllergen, type UserDiet } from "@/lib/guardrails";

const SCRYPT_KEYLEN = 64;
const AUTH_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

export const AUTH_COOKIE_NAME = "twiggy_token";
export const VALID_CITIES = Object.keys(CITY_CENTROIDS);

export type PublicUser = {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: UserDiet;
  allergens: string[];
  defaultBudget: number;
  isEvalUser: boolean;
  createdAt: string;
};

type UserColumns = {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: UserDiet;
  allergens: string[];
  defaultBudget: number;
  isEvalUser: boolean;
  createdAt: Date;
};

export function toPublicUser(user: UserColumns): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    city: user.city,
    address: user.address,
    lat: user.lat,
    lng: user.lng,
    diet: user.diet,
    allergens: user.allergens,
    defaultBudget: user.defaultBudget,
    isEvalUser: user.isEvalUser,
    createdAt:
      user.createdAt instanceof Date
        ? user.createdAt.toISOString()
        : new Date(user.createdAt).toISOString(),
  };
}

export function resolveCity(input: string): string | null {
  const needle = input.trim().toLowerCase();
  return VALID_CITIES.find((city) => city.toLowerCase() === needle) ?? null;
}

export function unknownCityResponse() {
  return NextResponse.json(
    {
      error: `Unknown city. Valid cities: ${VALID_CITIES.join(", ")}`,
      validCities: VALID_CITIES,
    },
    { status: 400 },
  );
}

export function normalizeAllergens(values: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const value of values) {
    const allergen = normalizeAllergen(value);
    if (!allergen || seen.has(allergen)) continue;
    seen.add(allergen);
    normalized.push(allergen);
  }
  return normalized;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, SCRYPT_KEYLEN).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return false;
  const [scheme, salt, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hashHex) return false;

  try {
    const expected = Buffer.from(hashHex, "hex");
    const derived = scryptSync(password, salt, expected.length);
    if (expected.length === 0 || derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function hashToken(token: string): string {
  return createHash("sha256")
    .update(token)
    .update(process.env.TOKEN_PEPPER ?? "")
    .digest("hex");
}

export async function createTokenForUser(userId: string, label: string): Promise<string> {
  const token = randomBytes(32).toString("hex");
  const db = getDb();
  await db.insert(apiTokens).values({
    userId,
    tokenHash: hashToken(token),
    label,
  });
  return token;
}

export async function revokeToken(token: string): Promise<void> {
  const db = getDb();
  await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.tokenHash, hashToken(token)), isNull(apiTokens.revokedAt)));
}

function tokenFromCookieHeader(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex === -1) continue;
    const name = part.slice(0, eqIndex).trim();
    if (name !== AUTH_COOKIE_NAME) continue;
    const raw = part.slice(eqIndex + 1).trim();
    if (!raw) return null;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

export async function readRequestToken(req: Request): Promise<string | null> {
  const authorization = req.headers.get("authorization");
  if (authorization) {
    const match = /^Bearer\s+(\S+)/i.exec(authorization.trim());
    return match?.[1] ?? null;
  }

  const fromHeader = tokenFromCookieHeader(req.headers.get("cookie"));
  if (fromHeader) return fromHeader;

  try {
    const jar = await cookies();
    return jar.get(AUTH_COOKIE_NAME)?.value || null;
  } catch {
    return null;
  }
}

const publicUserColumns = {
  id: users.id,
  email: users.email,
  name: users.name,
  city: users.city,
  address: users.address,
  lat: users.lat,
  lng: users.lng,
  diet: users.diet,
  allergens: users.allergens,
  defaultBudget: users.defaultBudget,
  isEvalUser: users.isEvalUser,
  createdAt: users.createdAt,
};

export async function getAuthUser(req: Request): Promise<PublicUser | null> {
  const token = await readRequestToken(req);
  if (!token) return null;

  const db = getDb();
  const rows = await db
    .select(publicUserColumns)
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(and(eq(apiTokens.tokenHash, hashToken(token)), isNull(apiTokens.revokedAt)))
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  return toPublicUser(row);
}

export function unauthorizedResponse() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

export async function requireAuthUser(req: Request): Promise<PublicUser | NextResponse> {
  const user = await getAuthUser(req);
  if (!user) return unauthorizedResponse();
  return user;
}

export function isPublicUser(value: PublicUser | NextResponse): value is PublicUser {
  return !(value instanceof NextResponse);
}

export async function setAuthCookie(token: string): Promise<void> {
  const jar = await cookies();
  jar.set(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: AUTH_COOKIE_MAX_AGE,
  });
}

export async function clearAuthCookie(): Promise<void> {
  const jar = await cookies();
  jar.set(AUTH_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export function isUniqueViolation(err: unknown): boolean {
  const parts: string[] = [];
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth += 1) {
    const record = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof record.code === "string") parts.push(record.code);
    if (typeof record.message === "string") parts.push(record.message);
    current = record.cause;
  }
  const blob = parts.join(" ");
  return parts.includes("23505") || /duplicate key|unique constraint/i.test(blob);
}
