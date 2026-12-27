export type OrderLifecycleStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

const ACCEPTED_AFTER_MS = 20_000;
const PREPARING_AFTER_MS = 50_000;
const OUT_FOR_DELIVERY_AFTER_MS = 100_000;
const DELIVERED_AFTER_MS = 160_000;

export function computeOrderStatus(
  placedAt: Date,
  cancelledAt: Date | null,
  now = new Date(),
): OrderLifecycleStatus {
  if (cancelledAt) return "CANCELLED";

  const elapsedMs = now.getTime() - placedAt.getTime();
  if (elapsedMs < ACCEPTED_AFTER_MS) return "PLACED";
  if (elapsedMs < PREPARING_AFTER_MS) return "ACCEPTED";
  if (elapsedMs < OUT_FOR_DELIVERY_AFTER_MS) return "PREPARING";
  if (elapsedMs <= DELIVERED_AFTER_MS) return "OUT_FOR_DELIVERY";
  return "DELIVERED";
}

export function canCancelOrder(status: OrderLifecycleStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED";
}
