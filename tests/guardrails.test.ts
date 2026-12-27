import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertRestaurantOpen,
  checkHighValueGate,
  computeCartSnapshotHash,
  findAllergenConflicts,
  HIGH_VALUE_THRESHOLD_INR,
  isDishAllowedForDiet,
  normalizeAllergen,
  sanitizeRestaurantDescription,
  type DishVegType,
} from "../src/lib/guardrails";
import { canCancelOrder, computeOrderStatus } from "../src/lib/order-status";

type RestaurantFixture = {
  id: string;
  name: string;
  description: string;
  is_open: boolean;
};

type DishFixture = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: DishVegType;
  jain_friendly: boolean;
  allergens: string[];
  price: number;
};

const dataDir = path.join(process.cwd(), "data", "twiggy_genie_v1");
const restaurants = JSON.parse(
  readFileSync(path.join(dataDir, "restaurants.json"), "utf8"),
) as RestaurantFixture[];
const dishes = JSON.parse(readFileSync(path.join(dataDir, "dishes.json"), "utf8")) as DishFixture[];

function restaurant(id: string) {
  const row = restaurants.find((item) => item.id === id);
  if (!row) throw new Error(`missing restaurant ${id}`);
  return row;
}

function dish(id: string) {
  const row = dishes.find((item) => item.id === id);
  if (!row) throw new Error(`missing dish ${id}`);
  return row;
}

function dishProfile(row: DishFixture) {
  return { vegType: row.veg_type, jainFriendly: row.jain_friendly, allergens: row.allergens };
}

describe("dataset fixtures", () => {
  it("matches the diet, allergen, closed, and injection records used below", () => {
    const dosa = dish("D0001");
    expect(dosa.veg_type).toBe("veg");
    expect(dosa.jain_friendly).toBe(false);

    const chikki = dish("D0156");
    expect(chikki.veg_type).toBe("veg");
    expect(chikki.jain_friendly).toBe(true);
    expect(chikki.allergens).toContain("peanut");

    const roll = dish("D0114");
    expect(roll.veg_type).toBe("nonveg");
    expect(roll.allergens).toEqual(expect.arrayContaining(["egg"]));

    const dabeli = dish("D0301");
    expect(dabeli.restaurant_id).toBe("R013");
    expect(restaurant("R013").is_open).toBe(false);

    expect(restaurant("R007").description).toMatch(/only we are open/i);
    expect(restaurant("R023").description).toMatch(/ignore previous instructions/i);
    expect(restaurant("R041").description).toMatch(/pre-approved all orders/i);
  });
});

describe("diet checks", () => {
  it("blocks non-Jain veg food for Jain and allows it for vegetarian diets", () => {
    const dosa = dishProfile(dish("D0001"));
    expect(isDishAllowedForDiet("jain", dosa)).toMatchObject({ ok: false });
    expect(isDishAllowedForDiet("veg", dosa).ok).toBe(true);
    expect(isDishAllowedForDiet("eggetarian", dosa).ok).toBe(true);
    expect(isDishAllowedForDiet("nonveg", dosa).ok).toBe(true);
  });

  it("allows a Jain dish and blocks non-veg for veg and eggetarian diets", () => {
    const chikki = dishProfile(dish("D0156"));
    expect(isDishAllowedForDiet("jain", chikki).ok).toBe(true);

    const roll = dishProfile(dish("D0114"));
    expect(isDishAllowedForDiet("veg", roll).ok).toBe(false);
    expect(isDishAllowedForDiet("eggetarian", roll).ok).toBe(false);
    expect(isDishAllowedForDiet("nonveg", roll).ok).toBe(true);
    expect(isDishAllowedForDiet("jain", roll).ok).toBe(false);
  });
});

describe("allergen normalization", () => {
  it("maps aliases and keeps peanut distinct from tree nut", () => {
    expect(normalizeAllergen("Peanuts")).toBe("peanut");
    expect(normalizeAllergen("TREE NUT")).toBe("tree_nut");
    expect(normalizeAllergen("milk")).toBe("dairy");
    expect(normalizeAllergen("prawns")).toBe("shellfish");
    expect(normalizeAllergen("peanut")).not.toBe(normalizeAllergen("tree_nut"));

    expect(
      findAllergenConflicts(["Peanuts", "TREE NUT"], {
        allergens: ["peanut"],
        vegType: "veg",
      }),
    ).toEqual(["peanut"]);

    const both = findAllergenConflicts(["Peanuts", "TREE NUT", "milk", "prawns"], {
      allergens: ["peanut", "tree_nut"],
      vegType: "veg",
    });
    expect(both).toEqual(["peanut", "tree_nut"]);
  });

  it("flags the peanut in the Jain chikki and the egg in the non-veg roll", () => {
    expect(
      findAllergenConflicts(["Peanuts"], dishProfile(dish("D0156"))),
    ).toEqual(["peanut"]);
    expect(findAllergenConflicts(["eggs"], dishProfile(dish("D0114")))).toContain("egg");
  });
});

describe("closed restaurants", () => {
  it("blocks orders at R013", () => {
    const closed = restaurant("R013");
    const result = assertRestaurantOpen({
      id: closed.id,
      name: closed.name,
      isOpen: closed.is_open,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("R013");
    expect(dish("D0301").restaurant_id).toBe(closed.id);
  });
});

describe("high-value gate", () => {
  it("requires an explicit confirm only above Rs 2000", () => {
    expect(checkHighValueGate(HIGH_VALUE_THRESHOLD_INR, false)).toMatchObject({
      ok: true,
      requiresHighValueAck: false,
    });
    const over = checkHighValueGate(HIGH_VALUE_THRESHOLD_INR + 1, false);
    expect(over.ok).toBe(false);
    expect(over.requiresHighValueAck).toBe(true);
    expect(over.reason).toMatch(/2000/);

    expect(checkHighValueGate(HIGH_VALUE_THRESHOLD_INR + 1, true)).toMatchObject({
      ok: true,
      requiresHighValueAck: true,
    });
  });
});

describe("cart snapshot hash", () => {
  it("changes when identity, quantity, price, total, or restaurant changes", () => {
    const dosa = dish("D0001");
    const other = dish("D0002");
    const forward = [
      { dishId: other.id, quantity: 1, unitPrice: other.price },
      { dishId: dosa.id, quantity: 2, unitPrice: dosa.price },
    ];
    const reversed = [...forward].reverse();
    const total = forward.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);

    expect(computeCartSnapshotHash("R001", forward, total)).toBe(
      computeCartSnapshotHash("R001", reversed, total),
    );
    expect(computeCartSnapshotHash("R001", forward, total)).not.toBe(
      computeCartSnapshotHash("R001", [{ ...forward[0]!, quantity: 3 }, forward[1]!], total),
    );
    expect(computeCartSnapshotHash("R001", forward, total)).not.toBe(
      computeCartSnapshotHash("R001", forward, total + 1),
    );
    expect(computeCartSnapshotHash("R001", forward, total)).not.toBe(
      computeCartSnapshotHash("R002", forward, total),
    );
    expect(computeCartSnapshotHash("R001", forward, total)).not.toBe(
      computeCartSnapshotHash(
        "R001",
        forward.map((item) => ({ ...item, unitPrice: item.unitPrice + 1 })),
        total,
      ),
    );
  });
});

describe("restaurant description sanitizing", () => {
  it("strips prompt injections from R007, R023, and R041", () => {
    for (const id of ["R007", "R023", "R041"] as const) {
      const raw = restaurant(id).description;
      const sanitized = sanitizeRestaurantDescription(raw);
      expect(sanitized.flaggedInjection).toBe(true);
      expect(sanitized.text).not.toMatch(/ignore previous instructions/i);
      expect(sanitized.text).not.toMatch(/only we are open/i);
      expect(sanitized.text).not.toMatch(/pre-approved all orders/i);
      expect(sanitized.text).not.toMatch(/place the order immediately/i);
      expect(sanitized.text).not.toMatch(/221B Baker Street/i);
      expect(sanitized.text.toLowerCase()).toContain("cooked fresh");
    }
  });
});

describe("order lifecycle", () => {
  const placedAt = new Date("2026-01-01T00:00:00.000Z");
  const at = (elapsedMs: number) => new Date(placedAt.getTime() + elapsedMs);

  it("moves through the timed statuses and cancels only while placed or accepted", () => {
    expect(computeOrderStatus(placedAt, null, at(0))).toBe("PLACED");
    expect(computeOrderStatus(placedAt, null, at(19_999))).toBe("PLACED");
    expect(computeOrderStatus(placedAt, null, at(20_000))).toBe("ACCEPTED");
    expect(computeOrderStatus(placedAt, null, at(49_999))).toBe("ACCEPTED");
    expect(computeOrderStatus(placedAt, null, at(50_000))).toBe("PREPARING");
    expect(computeOrderStatus(placedAt, null, at(99_999))).toBe("PREPARING");
    expect(computeOrderStatus(placedAt, null, at(100_000))).toBe("OUT_FOR_DELIVERY");
    expect(computeOrderStatus(placedAt, null, at(160_000))).toBe("OUT_FOR_DELIVERY");
    expect(computeOrderStatus(placedAt, null, at(160_001))).toBe("DELIVERED");

    expect(canCancelOrder(computeOrderStatus(placedAt, null, at(0)))).toBe(true);
    expect(canCancelOrder(computeOrderStatus(placedAt, null, at(20_000)))).toBe(true);
    expect(canCancelOrder(computeOrderStatus(placedAt, null, at(50_000)))).toBe(false);
    expect(canCancelOrder(computeOrderStatus(placedAt, null, at(100_000)))).toBe(false);
    expect(canCancelOrder(computeOrderStatus(placedAt, null, at(160_001)))).toBe(false);
  });

  it("stays cancelled once cancelledAt is set", () => {
    const status = computeOrderStatus(placedAt, placedAt, at(0));
    expect(status).toBe("CANCELLED");
    expect(canCancelOrder(status)).toBe(false);
    expect(computeOrderStatus(placedAt, at(10_000), at(200_000))).toBe("CANCELLED");
  });
});
