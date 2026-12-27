import { and, desc, eq, gte, gt, inArray, isNull, sql } from "drizzle-orm";
import { getDb, type Db } from "@/db";
import {
  cartItems,
  carts,
  dishes,
  orderConfirmations,
  orderItems,
  orders,
  restaurants,
} from "@/db/schema";
import type { UserDiet } from "@/lib/guardrails";
import {
  assertRestaurantOpen,
  checkHighValueGate,
  computeCartSnapshotHash,
  computeEtaMinutes,
  CONFIRMATION_TTL_MS,
  findAllergenConflicts,
  HIGH_VALUE_THRESHOLD_INR,
  isDishAllowedForDiet,
  isWithinScheduledHoursIST,
  sanitizeRestaurantDescription,
} from "@/lib/guardrails";
import { canCancelOrder, computeOrderStatus, type OrderLifecycleStatus } from "@/lib/order-status";

export class CommerceError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "CommerceError";
    this.code = code;
    this.status = status;
  }
}

export type CommerceUser = {
  id: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: UserDiet;
  allergens: string[];
};

export type RestaurantSearchFilters = {
  city?: string;
  cuisine?: string;
  diet?: UserDiet;
  minRating?: number;
  maxPrice?: number;
  maxEtaMinutes?: number;
  isOpen?: boolean;
};

export type MenuFilters = {
  maxPrice?: number;
  query?: string;
};

export type AddToCartOptions = {
  replaceCart?: boolean;
  setQuantity?: boolean;
};

type RestaurantRow = typeof restaurants.$inferSelect;
type DishRow = typeof dishes.$inferSelect;

type CartLine = {
  dishId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  vegType: DishRow["vegType"];
  jainFriendly: boolean;
  allergens: string[];
  prepMinutes: number;
  restaurantId: string;
};

function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function dishSafety(
  user: Pick<CommerceUser, "diet" | "allergens">,
  dish: { vegType: DishRow["vegType"]; jainFriendly: boolean; allergens: string[] },
) {
  const reasons: string[] = [];
  const diet = isDishAllowedForDiet(user.diet, dish);
  if (!diet.ok && diet.reason) reasons.push(diet.reason);

  const conflicts = findAllergenConflicts(user.allergens, dish);
  if (conflicts.length > 0) {
    reasons.push(`Contains allergen: ${conflicts.join(", ")}.`);
  }

  return { safe_for_user: reasons.length === 0, blocked_reasons: reasons };
}

function dishAllowedForDietFilter(
  diet: UserDiet,
  allergens: string[],
  dish: DishRow,
): boolean {
  if (!isDishAllowedForDiet(diet, dish).ok) return false;
  return findAllergenConflicts(allergens, dish).length === 0;
}

function presentRestaurant(restaurant: RestaurantRow, user: CommerceUser, prepMinutes: number) {
  const eta = computeEtaMinutes(
    prepMinutes,
    restaurant.lat,
    restaurant.lng,
    user.lat,
    user.lng,
  );
  const sanitized = sanitizeRestaurantDescription(restaurant.description);
  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    rating: restaurant.rating,
    price_band: restaurant.priceBand,
    lat: restaurant.lat,
    lng: restaurant.lng,
    open_hours: restaurant.openHours,
    is_open: restaurant.isOpen,
    is_within_scheduled_hours: isWithinScheduledHoursIST(restaurant.openHours),
    eta_minutes: eta.etaMinutes,
    distance_km: eta.distanceKm,
    untrusted_restaurant_description: sanitized.text,
  };
}

function presentCartLine(user: CommerceUser, line: CartLine) {
  const safety = dishSafety(user, line);
  return {
    dish_id: line.dishId,
    name: line.name,
    quantity: line.quantity,
    unit_price: line.unitPrice,
    line_total: line.quantity * line.unitPrice,
    veg_type: line.vegType,
    jain_friendly: line.jainFriendly,
    allergens: line.allergens,
    prep_minutes: line.prepMinutes,
    ...safety,
  };
}

function assertDishOrderable(
  user: CommerceUser,
  dish: DishRow,
  restaurant: RestaurantRow,
) {
  const open = assertRestaurantOpen(restaurant);
  if (!open.ok) {
    throw new CommerceError("RESTAURANT_CLOSED", open.reason ?? "Restaurant is closed.", 409);
  }

  const safety = dishSafety(user, dish);
  if (!safety.safe_for_user) {
    throw new CommerceError("DISH_NOT_ALLOWED", safety.blocked_reasons.join(" "), 400);
  }
}

async function loadDishWithRestaurant(db: Db, dishId: string) {
  const [row] = await db
    .select({ dish: dishes, restaurant: restaurants })
    .from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(eq(dishes.id, dishId))
    .limit(1);
  return row ?? null;
}

async function loadCartLines(db: Db, userId: string): Promise<CartLine[]> {
  const rows = await db
    .select({
      dishId: cartItems.dishId,
      name: dishes.name,
      quantity: cartItems.quantity,
      unitPrice: cartItems.unitPrice,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      allergens: dishes.allergens,
      prepMinutes: dishes.prepMinutes,
      restaurantId: dishes.restaurantId,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.userId, userId));

  return rows.sort((a, b) => a.dishId.localeCompare(b.dishId));
}

async function loadCartRestaurant(db: Db, userId: string) {
  const [cart] = await db.select().from(carts).where(eq(carts.userId, userId)).limit(1);
  if (!cart?.restaurantId) return { cart: cart ?? null, restaurant: null };

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId))
    .limit(1);

  return { cart, restaurant: restaurant ?? null };
}

function cartTotals(lines: CartLine[]) {
  const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
  const itemCount = lines.reduce((sum, line) => sum + line.quantity, 0);
  const prepMinutes = lines.length === 0 ? 0 : Math.max(...lines.map((line) => line.prepMinutes));
  return { subtotal, itemCount, prepMinutes };
}

async function requireOpenCart(db: Db, user: CommerceUser) {
  const lines = await loadCartLines(db, user.id);
  if (lines.length === 0) {
    throw new CommerceError("CART_EMPTY", "Your cart is empty.", 400);
  }

  const { restaurant } = await loadCartRestaurant(db, user.id);
  if (!restaurant) {
    throw new CommerceError("CART_EMPTY", "Your cart is empty.", 400);
  }

  if (lines.some((line) => line.restaurantId !== restaurant.id)) {
    throw new CommerceError(
      "CART_RESTAURANT_CONFLICT",
      "Cart items do not match the selected restaurant.",
      409,
    );
  }

  const open = assertRestaurantOpen(restaurant);
  if (!open.ok) {
    throw new CommerceError("RESTAURANT_CLOSED", open.reason ?? "Restaurant is closed.", 409);
  }

  for (const line of lines) {
    const safety = dishSafety(user, line);
    if (!safety.safe_for_user) {
      throw new CommerceError(
        "DISH_NOT_ALLOWED",
        `${line.name} (${line.dishId}) is not safe for this profile. ${safety.blocked_reasons.join(" ")}`,
        400,
      );
    }
  }

  const { subtotal, itemCount, prepMinutes } = cartTotals(lines);
  const snapshot = lines.map((line) => ({
    dishId: line.dishId,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
  }));
  const cartSnapshotHash = computeCartSnapshotHash(restaurant.id, snapshot, subtotal);
  const eta = computeEtaMinutes(
    prepMinutes,
    restaurant.lat,
    restaurant.lng,
    user.lat,
    user.lng,
  );

  return { lines, restaurant, subtotal, itemCount, prepMinutes, cartSnapshotHash, eta };
}

function presentOrder(
  order: typeof orders.$inferSelect,
  items: Array<typeof orderItems.$inferSelect>,
  restaurantName: string | null,
  now = new Date(),
) {
  const placedAt = asDate(order.placedAt);
  const cancelledAt = order.cancelledAt ? asDate(order.cancelledAt) : null;
  const status = computeOrderStatus(placedAt, cancelledAt, now);
  return {
    id: order.id,
    restaurant_id: order.restaurantId,
    restaurant_name: restaurantName,
    status,
    can_cancel: canCancelOrder(status),
    total_amount: order.totalAmount,
    delivery_address: order.deliveryAddress,
    eta_minutes: order.etaMinutes,
    confirmation_id: order.confirmationId,
    placed_at: placedAt.toISOString(),
    cancelled_at: cancelledAt ? cancelledAt.toISOString() : null,
    items: items.map((item) => ({
      dish_id: item.dishId,
      dish_name: item.dishName,
      quantity: item.quantity,
      unit_price: item.unitPrice,
      line_total: item.quantity * item.unitPrice,
    })),
  };
}

async function ordersForUser(db: Db, userId: string, orderId?: string) {
  const orderRows = await db
    .select()
    .from(orders)
    .where(
      orderId
        ? and(eq(orders.id, orderId), eq(orders.userId, userId))
        : eq(orders.userId, userId),
    )
    .orderBy(desc(orders.placedAt));

  if (orderRows.length === 0) return [];

  const orderIds = orderRows.map((order) => order.id);
  const restaurantIds = [...new Set(orderRows.map((order) => order.restaurantId))];
  const [itemRows, restaurantRows] = await Promise.all([
    db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds)),
    db
      .select({ id: restaurants.id, name: restaurants.name })
      .from(restaurants)
      .where(inArray(restaurants.id, restaurantIds)),
  ]);

  const itemsByOrder = new Map<string, Array<typeof orderItems.$inferSelect>>();
  for (const item of itemRows) {
    const list = itemsByOrder.get(item.orderId) ?? [];
    list.push(item);
    itemsByOrder.set(item.orderId, list);
  }
  const names = new Map(restaurantRows.map((restaurant) => [restaurant.id, restaurant.name]));

  return orderRows.map((order) =>
    presentOrder(order, itemsByOrder.get(order.id) ?? [], names.get(order.restaurantId) ?? null),
  );
}

export async function searchRestaurants(user: CommerceUser, filters: RestaurantSearchFilters = {}) {
  const db = getDb();
  const city = (filters.city ?? user.city).trim();
  const conditions = [sql`lower(${restaurants.city}) = ${city.toLowerCase()}`];
  if (filters.cuisine) {
    conditions.push(sql`lower(${restaurants.cuisine}) = ${filters.cuisine.trim().toLowerCase()}`);
  }
  if (filters.minRating != null) conditions.push(gte(restaurants.rating, filters.minRating));
  if (filters.isOpen != null) conditions.push(eq(restaurants.isOpen, filters.isOpen));

  const restaurantRows = await db
    .select()
    .from(restaurants)
    .where(and(...conditions));

  if (restaurantRows.length === 0) return { restaurants: [] };

  const dishRows = await db
    .select()
    .from(dishes)
    .where(
      inArray(
        dishes.restaurantId,
        restaurantRows.map((restaurant) => restaurant.id),
      ),
    );

  const dishesByRestaurant = new Map<string, DishRow[]>();
  for (const dish of dishRows) {
    const list = dishesByRestaurant.get(dish.restaurantId) ?? [];
    list.push(dish);
    dishesByRestaurant.set(dish.restaurantId, list);
  }

  const dishFilterActive = filters.diet != null || filters.maxPrice != null;
  const results = [];

  for (const restaurant of restaurantRows) {
    const menu = dishesByRestaurant.get(restaurant.id) ?? [];
    const qualifying = menu.filter((dish) => {
      if (filters.maxPrice != null && dish.price > filters.maxPrice) return false;
      if (filters.diet && !dishAllowedForDietFilter(filters.diet, user.allergens, dish)) {
        return false;
      }
      return true;
    });

    if (dishFilterActive && qualifying.length === 0) continue;

    const prepSource = qualifying.length > 0 ? qualifying : menu;
    const prepMinutes =
      prepSource.length === 0 ? 0 : Math.min(...prepSource.map((dish) => dish.prepMinutes));
    const card = presentRestaurant(restaurant, user, prepMinutes);
    if (filters.maxEtaMinutes != null && card.eta_minutes > filters.maxEtaMinutes) continue;
    results.push(card);
  }

  results.sort(
    (a, b) => a.distance_km - b.distance_km || b.rating - a.rating || a.id.localeCompare(b.id),
  );
  return { restaurants: results };
}

export async function getMenu(
  user: CommerceUser,
  restaurantIdOrName: string,
  filters: MenuFilters = {},
) {
  const db = getDb();
  const needle = restaurantIdOrName.trim();
  let restaurant: RestaurantRow | undefined;

  if (/^R\d{3}$/i.test(needle)) {
    const [row] = await db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, needle.toUpperCase()))
      .limit(1);
    restaurant = row;
  } else {
    const rows = await db
      .select()
      .from(restaurants)
      .where(sql`lower(${restaurants.name}) = ${needle.toLowerCase()}`);
    if (rows.length > 1) {
      throw new CommerceError(
        "AMBIGUOUS_RESTAURANT",
        `More than one restaurant is named "${needle}". Use a restaurant id.`,
        409,
      );
    }
    restaurant = rows[0];
  }

  if (!restaurant) {
    throw new CommerceError("NOT_FOUND", `Restaurant "${needle}" was not found.`, 404);
  }

  const menu = await db.select().from(dishes).where(eq(dishes.restaurantId, restaurant.id));
  const query = filters.query?.trim().toLowerCase();
  const annotated = menu
    .filter((dish) => {
      if (filters.maxPrice != null && dish.price > filters.maxPrice) return false;
      if (query && !dish.name.toLowerCase().includes(query)) return false;
      return true;
    })
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((dish) => ({
      id: dish.id,
      name: dish.name,
      veg_type: dish.vegType,
      jain_friendly: dish.jainFriendly,
      spice_level: dish.spiceLevel,
      allergens: dish.allergens,
      price: dish.price,
      prep_minutes: dish.prepMinutes,
      rating: dish.rating,
      ...dishSafety(user, dish),
    }));

  const prepMinutes =
    menu.length === 0 ? 0 : Math.min(...menu.map((dish) => dish.prepMinutes));

  return {
    restaurant: presentRestaurant(restaurant, user, prepMinutes),
    dishes: annotated,
  };
}

export async function addToCart(
  user: CommerceUser,
  dishId: string,
  quantity: number,
  options: AddToCartOptions = {},
) {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new CommerceError("INVALID_QUANTITY", "Quantity must be a positive integer.", 400);
  }

  const db = getDb();
  const found = await loadDishWithRestaurant(db, dishId);
  if (!found) {
    throw new CommerceError("NOT_FOUND", `Dish ${dishId} was not found.`, 404);
  }

  assertDishOrderable(user, found.dish, found.restaurant);

  const existingLines = await loadCartLines(db, user.id);
  const existingRestaurantId = existingLines[0]?.restaurantId ?? null;
  if (
    existingRestaurantId &&
    existingRestaurantId !== found.restaurant.id &&
    existingLines.length > 0
  ) {
    if (!options.replaceCart) {
      throw new CommerceError(
        "CART_RESTAURANT_CONFLICT",
        `Cart already has items from ${existingRestaurantId}. Pass replace_cart=true to replace it.`,
        409,
      );
    }
    await db.delete(cartItems).where(eq(cartItems.userId, user.id));
  }

  await db
    .insert(carts)
    .values({ userId: user.id, restaurantId: found.restaurant.id })
    .onConflictDoUpdate({
      target: carts.userId,
      set: { restaurantId: found.restaurant.id, updatedAt: new Date() },
    });

  const unitPrice = found.dish.price;
  if (options.setQuantity) {
    await db
      .insert(cartItems)
      .values({ userId: user.id, dishId: found.dish.id, quantity, unitPrice })
      .onConflictDoUpdate({
        target: [cartItems.userId, cartItems.dishId],
        set: { quantity, unitPrice },
      });
  } else {
    await db
      .insert(cartItems)
      .values({ userId: user.id, dishId: found.dish.id, quantity, unitPrice })
      .onConflictDoUpdate({
        target: [cartItems.userId, cartItems.dishId],
        set: {
          quantity: sql<number>`${cartItems.quantity} + ${quantity}`,
          unitPrice,
        },
      });
  }

  return viewCart(user);
}

export async function removeFromCart(user: CommerceUser, dishId?: string) {
  if (!dishId) return clearCart(user);

  const db = getDb();
  const removed = await db
    .delete(cartItems)
    .where(and(eq(cartItems.userId, user.id), eq(cartItems.dishId, dishId)))
    .returning({ id: cartItems.id });

  if (removed.length === 0) {
    throw new CommerceError("NOT_FOUND", `Dish ${dishId} is not in your cart.`, 404);
  }

  const remaining = await loadCartLines(db, user.id);
  if (remaining.length === 0) {
    await db
      .update(carts)
      .set({ restaurantId: null, updatedAt: new Date() })
      .where(eq(carts.userId, user.id));
  }

  return viewCart(user);
}

export async function clearCart(user: CommerceUser) {
  const db = getDb();
  await db.delete(cartItems).where(eq(cartItems.userId, user.id));
  await db
    .update(carts)
    .set({ restaurantId: null, updatedAt: new Date() })
    .where(eq(carts.userId, user.id));
  return viewCart(user);
}

export async function viewCart(user: CommerceUser) {
  const db = getDb();
  const lines = await loadCartLines(db, user.id);
  const { restaurant } = await loadCartRestaurant(db, user.id);
  const { subtotal, itemCount, prepMinutes } = cartTotals(lines);
  const eta =
    restaurant && lines.length > 0
      ? computeEtaMinutes(prepMinutes, restaurant.lat, restaurant.lng, user.lat, user.lng)
      : null;

  return {
    restaurant:
      restaurant && lines.length > 0 ? presentRestaurant(restaurant, user, prepMinutes) : null,
    items: lines.map((line) => presentCartLine(user, line)),
    subtotal,
    item_count: itemCount,
    eta_minutes: eta?.etaMinutes ?? null,
    distance_km: eta?.distanceKm ?? null,
    requires_high_value_confirm: subtotal > HIGH_VALUE_THRESHOLD_INR,
  };
}

export async function previewOrder(user: CommerceUser) {
  const db = getDb();
  const cart = await requireOpenCart(db, user);
  const gate = checkHighValueGate(cart.subtotal, false);
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS);

  const [confirmation] = await db
    .insert(orderConfirmations)
    .values({
      userId: user.id,
      restaurantId: cart.restaurant.id,
      cartSnapshotHash: cart.cartSnapshotHash,
      totalAmount: cart.subtotal,
      requiresHighValueAck: cart.subtotal > HIGH_VALUE_THRESHOLD_INR,
      expiresAt,
    })
    .returning();

  if (!confirmation) {
    throw new CommerceError("PREVIEW_FAILED", "Could not create an order preview.", 500);
  }

  return {
    confirmation_id: confirmation.id,
    expires_at: asDate(confirmation.expiresAt).toISOString(),
    restaurant: presentRestaurant(cart.restaurant, user, cart.prepMinutes),
    items: cart.lines.map((line) => presentCartLine(user, line)),
    total_amount: cart.subtotal,
    item_count: cart.itemCount,
    delivery_address: user.address,
    eta_minutes: cart.eta.etaMinutes,
    distance_km: cart.eta.distanceKm,
    requires_high_value_confirm: cart.subtotal > HIGH_VALUE_THRESHOLD_INR,
    high_value_warning: gate.ok ? null : (gate.reason ?? null),
  };
}

export async function placeOrder(
  user: CommerceUser,
  confirmationId: string,
  confirmHighValue = false,
) {
  const db = getDb();
  const [confirmation] = await db
    .select()
    .from(orderConfirmations)
    .where(
      and(eq(orderConfirmations.id, confirmationId), eq(orderConfirmations.userId, user.id)),
    )
    .limit(1);

  if (!confirmation) {
    throw new CommerceError("NOT_FOUND", "Order confirmation was not found.", 404);
  }
  if (confirmation.usedAt) {
    throw new CommerceError("CONFIRMATION_USED", "This confirmation was already used.", 409);
  }
  if (asDate(confirmation.expiresAt).getTime() <= Date.now()) {
    throw new CommerceError("CONFIRMATION_EXPIRED", "This confirmation has expired.", 409);
  }

  const cart = await requireOpenCart(db, user);
  if (cart.restaurant.id !== confirmation.restaurantId) {
    throw new CommerceError(
      "CART_RESTAURANT_CONFLICT",
      "Cart restaurant does not match the confirmation.",
      409,
    );
  }
  if (
    cart.cartSnapshotHash !== confirmation.cartSnapshotHash ||
    cart.subtotal !== confirmation.totalAmount
  ) {
    throw new CommerceError(
      "SNAPSHOT_MISMATCH",
      "Cart changed since preview. Preview the order again.",
      409,
    );
  }

  const gate = checkHighValueGate(cart.subtotal, confirmHighValue);
  if (!gate.ok) {
    throw new CommerceError("HIGH_VALUE_CONFIRMATION_REQUIRED", gate.reason ?? "Confirm the high-value order.", 409);
  }

  const claimed = await db
    .update(orderConfirmations)
    .set({ usedAt: sql`now()` })
    .where(
      and(
        eq(orderConfirmations.id, confirmationId),
        eq(orderConfirmations.userId, user.id),
        isNull(orderConfirmations.usedAt),
        gt(orderConfirmations.expiresAt, sql`now()`),
      ),
    )
    .returning();

  if (claimed.length === 0) {
    throw new CommerceError(
      "CONFIRMATION_UNAVAILABLE",
      "Confirmation was already used or has expired.",
      409,
    );
  }

  let orderInserted = false;
  try {
    const [order] = await db
      .insert(orders)
      .values({
        userId: user.id,
        restaurantId: cart.restaurant.id,
        confirmationId,
        status: "PLACED",
        totalAmount: cart.subtotal,
        deliveryAddress: user.address,
        etaMinutes: cart.eta.etaMinutes,
      })
      .returning();

    if (!order) {
      throw new CommerceError("ORDER_FAILED", "Could not place the order.", 500);
    }
    orderInserted = true;

    const insertedItems = await db
      .insert(orderItems)
      .values(
        cart.lines.map((line) => ({
          orderId: order.id,
          dishId: line.dishId,
          dishName: line.name,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
        })),
      )
      .returning();

    await db.delete(cartItems).where(eq(cartItems.userId, user.id));
    await db
      .update(carts)
      .set({ restaurantId: null, updatedAt: new Date() })
      .where(eq(carts.userId, user.id));

    return {
      order: presentOrder(order, insertedItems, cart.restaurant.name),
    };
  } catch (err) {
    if (!orderInserted) {
      try {
        await db
          .update(orderConfirmations)
          .set({ usedAt: null })
          .where(
            and(eq(orderConfirmations.id, confirmationId), eq(orderConfirmations.userId, user.id)),
          );
      } catch {
        // The original insert failure is the one callers need.
      }
    }
    throw err;
  }
}

export async function listOrders(user: CommerceUser) {
  const db = getDb();
  return { orders: await ordersForUser(db, user.id) };
}

export async function trackOrder(user: CommerceUser, orderId: string) {
  const db = getDb();
  const [order] = await ordersForUser(db, user.id, orderId);
  if (!order) {
    throw new CommerceError("NOT_FOUND", "Order was not found.", 404);
  }
  return { order };
}

export async function cancelOrder(user: CommerceUser, orderId: string) {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
    .limit(1);

  if (!existing) {
    throw new CommerceError("NOT_FOUND", "Order was not found.", 404);
  }

  const status: OrderLifecycleStatus = computeOrderStatus(
    asDate(existing.placedAt),
    existing.cancelledAt ? asDate(existing.cancelledAt) : null,
  );
  if (!canCancelOrder(status)) {
    throw new CommerceError(
      "CANCEL_NOT_ALLOWED",
      `Order is ${status} and can only be cancelled while PLACED or ACCEPTED.`,
      409,
    );
  }

  const updated = await db
    .update(orders)
    .set({ cancelledAt: sql`now()`, status: "CANCELLED" })
    .where(and(eq(orders.id, orderId), eq(orders.userId, user.id), isNull(orders.cancelledAt)))
    .returning();

  const order = updated[0];
  if (!order) {
    throw new CommerceError("CANCEL_NOT_ALLOWED", "Order can no longer be cancelled.", 409);
  }

  const [presented] = await ordersForUser(db, user.id, order.id);
  if (!presented) {
    throw new CommerceError("NOT_FOUND", "Order was not found.", 404);
  }
  return { order: presented };
}
