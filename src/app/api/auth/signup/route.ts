import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import {
  createTokenForUser,
  hashPassword,
  isUniqueViolation,
  normalizeAllergens,
  resolveCity,
  setAuthCookie,
  toPublicUser,
  unknownCityResponse,
} from "@/lib/auth";
import { CITY_CENTROIDS } from "@/lib/guardrails";
import { invalidRequest, readJson } from "@/lib/http";

const signupSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(8).max(200),
  name: z.string().trim().min(1).max(80).optional(),
  city: z.string().trim().min(1),
  address: z.string().trim().min(1).max(500),
  lat: z.number().gte(-90).lte(90).optional(),
  lng: z.number().gte(-180).lte(180).optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  allergens: z.array(z.string()).optional(),
  defaultBudget: z.int().nonnegative().optional(),
});

export async function POST(req: Request) {
  const body = await readJson(req);
  if (!body.ok) return body.response;

  const parsed = signupSchema.safeParse(body.data);
  if (!parsed.success) return invalidRequest(parsed.error);

  const city = resolveCity(parsed.data.city);
  if (!city) return unknownCityResponse();

  const centroid = CITY_CENTROIDS[city];
  const db = getDb();

  try {
    const [created] = await db
      .insert(users)
      .values({
        email: parsed.data.email,
        passwordHash: hashPassword(parsed.data.password),
        ...(parsed.data.name ? { name: parsed.data.name } : {}),
        city,
        address: parsed.data.address,
        lat: parsed.data.lat ?? centroid.lat,
        lng: parsed.data.lng ?? centroid.lng,
        ...(parsed.data.diet ? { diet: parsed.data.diet } : {}),
        allergens: normalizeAllergens(parsed.data.allergens ?? []),
        ...(parsed.data.defaultBudget !== undefined
          ? { defaultBudget: parsed.data.defaultBudget }
          : {}),
      })
      .returning();

    if (!created) {
      return NextResponse.json({ error: "Could not create user" }, { status: 500 });
    }

    const token = await createTokenForUser(created.id, "signup");
    await setAuthCookie(token);

    return NextResponse.json({ user: toPublicUser(created), token }, { status: 201 });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return NextResponse.json({ error: "Email already registered" }, { status: 409 });
    }
    throw err;
  }
}
