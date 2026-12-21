import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import {
  isPublicUser,
  normalizeAllergens,
  requireAuthUser,
  resolveCity,
  toPublicUser,
  unknownCityResponse,
} from "@/lib/auth";
import { invalidRequest, readJson } from "@/lib/http";

const patchSchema = z
  .object({
    city: z.string().trim().min(1).optional(),
    address: z.string().trim().min(1).max(500).optional(),
    lat: z.number().gte(-90).lte(90).optional(),
    lng: z.number().gte(-180).lte(180).optional(),
    diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
    allergens: z.array(z.string()).optional(),
    defaultBudget: z.int().nonnegative().optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: "No fields to update",
  });

export async function GET(req: Request) {
  const auth = await requireAuthUser(req);
  if (!isPublicUser(auth)) return auth;
  return NextResponse.json({ user: auth });
}

export async function PATCH(req: Request) {
  const auth = await requireAuthUser(req);
  if (!isPublicUser(auth)) return auth;

  const body = await readJson(req);
  if (!body.ok) return body.response;

  const parsed = patchSchema.safeParse(body.data);
  if (!parsed.success) return invalidRequest(parsed.error);

  let city: string | undefined;
  if (parsed.data.city !== undefined) {
    const resolved = resolveCity(parsed.data.city);
    if (!resolved) return unknownCityResponse();
    city = resolved;
  }

  const patch: {
    city?: string;
    address?: string;
    lat?: number;
    lng?: number;
    diet?: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens?: string[];
    defaultBudget?: number;
  } = {};
  if (city !== undefined) patch.city = city;
  if (parsed.data.address !== undefined) patch.address = parsed.data.address;
  if (parsed.data.lat !== undefined) patch.lat = parsed.data.lat;
  if (parsed.data.lng !== undefined) patch.lng = parsed.data.lng;
  if (parsed.data.diet !== undefined) patch.diet = parsed.data.diet;
  if (parsed.data.allergens !== undefined) {
    patch.allergens = normalizeAllergens(parsed.data.allergens);
  }
  if (parsed.data.defaultBudget !== undefined) patch.defaultBudget = parsed.data.defaultBudget;

  const db = getDb();
  const [updated] = await db.update(users).set(patch).where(eq(users.id, auth.id)).returning();

  if (!updated) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  return NextResponse.json({ user: toPublicUser(updated) });
}
