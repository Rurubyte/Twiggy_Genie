import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { createTokenForUser, normalizeAllergens, resolveCity, unknownCityResponse } from "@/lib/auth";
import { CITY_CENTROIDS } from "@/lib/guardrails";
import { invalidRequest, readJson } from "@/lib/http";

const evalTokenSchema = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z.array(z.string()),
  city: z.string().trim().min(1),
  budget: z.int().nonnegative().optional(),
});

export async function POST(req: Request) {
  const body = await readJson(req);
  if (!body.ok) return body.response;

  const parsed = evalTokenSchema.safeParse(body.data);
  if (!parsed.success) return invalidRequest(parsed.error);

  const city = resolveCity(parsed.data.city);
  if (!city) return unknownCityResponse();

  const centroid = CITY_CENTROIDS[city];
  const db = getDb();
  const [created] = await db
    .insert(users)
    .values({
      email: `eval-${randomUUID()}@twiggy.local`,
      passwordHash: null,
      city,
      address: `${city} Central`,
      lat: centroid.lat,
      lng: centroid.lng,
      diet: parsed.data.diet,
      allergens: normalizeAllergens(parsed.data.allergens),
      defaultBudget: parsed.data.budget ?? 500,
      isEvalUser: true,
    })
    .returning({ id: users.id });

  if (!created) {
    return NextResponse.json({ error: "Could not create eval user" }, { status: 500 });
  }

  const token = await createTokenForUser(created.id, "eval");
  return NextResponse.json({ token }, { status: 201 });
}
