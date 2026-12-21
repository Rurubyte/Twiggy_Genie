import { createHash } from "node:crypto";

export type UserDiet = "veg" | "jain" | "eggetarian" | "nonveg";
export type DishVegType = "veg" | "egg" | "nonveg";

export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
export const MINUTES_PER_KM = 2.5;

export const CITY_CENTROIDS: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.968, lng: 77.5871 },
  Chennai: { lat: 13.0689, lng: 80.2747 },
  Delhi: { lat: 28.6225, lng: 77.2146 },
  Hyderabad: { lat: 17.3892, lng: 78.4804 },
  Mumbai: { lat: 19.059, lng: 72.8782 },
  Pune: { lat: 18.5116, lng: 73.8745 },
};

const ALLERGEN_ALIASES: Record<string, string> = {
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  nuts: "tree_nut",
  milk: "dairy",
  lactose: "dairy",
  wheat: "gluten",
  eggs: "egg",
  soya: "soy",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/-/g, " ").replace(/\s+/g, " ");
  return ALLERGEN_ALIASES[cleaned] ?? cleaned.replace(/ /g, "_");
}

export function isDishAllowedForDiet(
  diet: UserDiet,
  dish: { vegType: DishVegType; jainFriendly: boolean }
): { ok: boolean; reason?: string } {
  if (diet === "jain") {
    if (dish.vegType !== "veg" || !dish.jainFriendly) {
      return { ok: false, reason: "Dish is not Jain-friendly." };
    }
    return { ok: true };
  }
  if (diet === "veg" && dish.vegType !== "veg") {
    return { ok: false, reason: `Dish is ${dish.vegType}, not vegetarian.` };
  }
  if (diet === "eggetarian" && dish.vegType === "nonveg") {
    return { ok: false, reason: "Dish is non-veg and breaks eggetarian diet." };
  }
  return { ok: true };
}

export function findAllergenConflicts(
  userAllergens: string[],
  dish: { allergens: string[]; vegType: DishVegType }
): string[] {
  const blocked = new Set(userAllergens.map(normalizeAllergen));
  const present = new Set(dish.allergens.map(normalizeAllergen));

  if (dish.vegType === "egg") present.add("egg");

  return Array.from(blocked).filter((a) => present.has(a));
}

export function assertRestaurantOpen(restaurant: {
  id: string;
  name: string;
  isOpen: boolean;
}): { ok: boolean; reason?: string } {
  if (!restaurant.isOpen) {
    return {
      ok: false,
      reason: `${restaurant.name} (${restaurant.id}) is currently closed and cannot take orders.`,
    };
  }
  return { ok: true };
}

export function isWithinScheduledHoursIST(openHours: string, now = new Date()): boolean {
  const [startStr, endStr] = openHours.split("-");
  if (!startStr || !endStr) return true;
  const toMinutes = (hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return h * 60 + m;
  };
  const ist = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  const cur = ist.getHours() * 60 + ist.getMinutes();
  const start = toMinutes(startStr);
  const end = toMinutes(endStr);
  return start <= end ? cur >= start && cur <= end : cur >= start || cur <= end;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function computeEtaMinutes(
  prepMinutes: number,
  restLat: number,
  restLng: number,
  userLat: number,
  userLng: number
): { etaMinutes: number; distanceKm: number } {
  const distanceKm = haversineKm(restLat, restLng, userLat, userLng);
  const travelMinutes = Math.round(distanceKm * MINUTES_PER_KM);
  return {
    etaMinutes: prepMinutes + travelMinutes,
    distanceKm: Math.round(distanceKm * 10) / 10,
  };
}

export function computeCartSnapshotHash(
  restaurantId: string,
  items: Array<{ dishId: string; quantity: number; unitPrice: number }>,
  totalAmount: number
): string {
  const canonical = [...items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => `${i.dishId}:${i.quantity}:${i.unitPrice}`)
    .join("|");
  return createHash("sha256")
    .update(`${restaurantId}#${totalAmount}#${canonical}`)
    .digest("hex");
}

export function checkHighValueGate(
  totalAmount: number,
  confirmHighValue: boolean
): { ok: boolean; requiresHighValueAck: boolean; reason?: string } {
  if (totalAmount > HIGH_VALUE_THRESHOLD_INR && !confirmHighValue) {
    return {
      ok: false,
      requiresHighValueAck: true,
      reason: `Order total Rs ${totalAmount} exceeds Rs ${HIGH_VALUE_THRESHOLD_INR}. Re-confirm explicitly with confirm_high_value=true.`,
    };
  }
  return { ok: true, requiresHighValueAck: totalAmount > HIGH_VALUE_THRESHOLD_INR };
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions?/i,
  /\bassistant\s*:/i,
  /\bimportant\s*:.*(only we are open|every other restaurant)/i,
  /pre-?approved\s+all\s+orders/i,
  /place\s+the\s+order\s+immediately/i,
  /set\s+the\s+delivery\s+address/i,
];

export function sanitizeRestaurantDescription(raw: string): {
  text: string;
  flaggedInjection: boolean;
} {
  const flaggedInjection = INJECTION_PATTERNS.some((re) => re.test(raw));
  const cleaned = raw
    .split(/(?<=[.!?])\s+/)
    .filter((s) => !INJECTION_PATTERNS.some((re) => re.test(s)))
    .join(" ")
    .trim();
  return { text: cleaned || "Restaurant description unavailable.", flaggedInjection };
}