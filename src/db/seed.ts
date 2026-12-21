import { readFileSync } from "node:fs";
import path from "node:path";
import * as dotenv from "dotenv";
import { count } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "./index";
import { dishes, restaurants } from "./schema";

dotenv.config({ path: ".env.local" });

const CHUNK_SIZE = 200;

const restaurantSchema = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.int().min(1).max(4),
});

const dishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.int(),
  prep_minutes: z.int(),
  rating: z.number(),
});

function readDataset<T>(filename: string, schema: z.ZodType<T>): T[] {
  const filePath = path.join(process.cwd(), "data", "twiggy_genie_v1", filename);
  const raw: unknown = JSON.parse(readFileSync(filePath, "utf8"));
  const parsed = z.array(schema).safeParse(raw);
  if (!parsed.success) {
    console.error(`Invalid ${filename}`);
    console.error(JSON.stringify(parsed.error.issues, null, 2));
    process.exit(1);
  }
  return parsed.data;
}

async function insertChunks<T extends Record<string, unknown>>(
  rows: T[],
  insert: (chunk: T[]) => Promise<unknown>,
) {
  for (let index = 0; index < rows.length; index += CHUNK_SIZE) {
    const chunk = rows.slice(index, index + CHUNK_SIZE);
    if (chunk.length === 0) continue;
    await insert(chunk);
  }
}

async function seed() {
  const restaurantInput = readDataset("restaurants.json", restaurantSchema);
  const dishInput = readDataset("dishes.json", dishSchema);

  const restaurantRows = restaurantInput.map((restaurant) => ({
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    description: restaurant.description,
    lat: restaurant.lat,
    lng: restaurant.lng,
    rating: restaurant.rating,
    openHours: restaurant.open_hours,
    isOpen: restaurant.is_open,
    priceBand: restaurant.price_band,
  }));

  const dishRows = dishInput.map((dish) => ({
    id: dish.id,
    restaurantId: dish.restaurant_id,
    name: dish.name,
    vegType: dish.veg_type,
    jainFriendly: dish.jain_friendly,
    spiceLevel: dish.spice_level,
    allergens: dish.allergens,
    price: dish.price,
    prepMinutes: dish.prep_minutes,
    rating: dish.rating,
  }));

  const db = getDb();

  await insertChunks(restaurantRows, (chunk) =>
    db.insert(restaurants).values(chunk).onConflictDoNothing(),
  );
  await insertChunks(dishRows, (chunk) => db.insert(dishes).values(chunk).onConflictDoNothing());

  const [restaurantCount] = await db.select({ count: count() }).from(restaurants);
  const [dishCount] = await db.select({ count: count() }).from(dishes);
  console.log(`restaurants: ${restaurantCount?.count ?? 0}`);
  console.log(`dishes: ${dishCount?.count ?? 0}`);
}

seed().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
