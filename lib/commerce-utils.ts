import {
  blockReason,
  CONFIRM_ABOVE,
  type Dish,
  type Profile,
} from "./guardrails.ts";

export const PREVIEW_TTL_MINUTES = 10;

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

// Simulated order stage thresholds (seconds after created_at).
export const ORDER_STAGE_SECONDS = [
  { status: "PLACED", atSeconds: 0 },
  { status: "ACCEPTED", atSeconds: 30 },
  { status: "PREPARING", atSeconds: 60 },
  { status: "OUT_FOR_DELIVERY", atSeconds: 120 },
  { status: "DELIVERED", atSeconds: 180 },
] as const;

export type CommerceErrorCode =
  | "BAD_REQUEST"
  | "NOT_FOUND"
  | "EMPTY_CART"
  | "BLOCKED_ITEM"
  | "DIFFERENT_RESTAURANT"
  | "INVALID_CONFIRMATION"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CART_CHANGED"
  | "HIGH_VALUE_CONFIRMATION_REQUIRED"
  | "CANNOT_CANCEL"
  | "ALREADY_CANCELLED";

export class CommerceError extends Error {
  readonly code: CommerceErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: CommerceErrorCode,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "CommerceError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

/** Great-circle distance between two coordinates in kilometres. */
export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/** Travel time estimate (~15 km/h city speed => 4 min/km, min 5 min). */
export function calculateTravelMinutes(distanceKm: number): number {
  return Math.max(5, Math.round(distanceKm * 4));
}

export function calculateEtaMinutes(
  prepMinutes: number,
  distanceKm: number
): number {
  return Math.round(prepMinutes) + calculateTravelMinutes(distanceKm);
}

/** Deterministic order status computed purely from created_at and cancelled_at. */
export function calculateOrderStatus(
  order: { created_at: Date | string; cancelled_at: Date | string | null },
  now: Date = new Date()
): {
  status: OrderStatus;
  elapsed_seconds: number;
  can_cancel: boolean;
  timeline: { status: Exclude<OrderStatus, "CANCELLED">; at: string; reached: boolean }[];
} {
  const createdMs = new Date(order.created_at).getTime();
  const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - createdMs) / 1000));

  const timeline = ORDER_STAGE_SECONDS.map((stage) => ({
    status: stage.status,
    at: new Date(createdMs + stage.atSeconds * 1000).toISOString(),
    reached: order.cancelled_at === null && elapsedSeconds >= stage.atSeconds,
  }));

  if (order.cancelled_at) {
    return {
      status: "CANCELLED",
      elapsed_seconds: elapsedSeconds,
      can_cancel: false,
      timeline,
    };
  }

  let status: Exclude<OrderStatus, "CANCELLED"> = "PLACED";
  for (const stage of ORDER_STAGE_SECONDS) {
    if (elapsedSeconds >= stage.atSeconds) {
      status = stage.status;
    }
  }

  const canCancel =
    status === "PLACED" || status === "ACCEPTED" || status === "PREPARING";

  return {
    status,
    elapsed_seconds: elapsedSeconds,
    can_cancel: canCancel,
    timeline,
  };
}

/** Canonical sorted dish_id:qty fingerprint so preview and live cart can be compared. */
export function cartSignature(items: { dish_id: string; qty: number }[]): string {
  return [...items]
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
    .map((item) => `${item.dish_id}:${item.qty}`)
    .join("|");
}

export type LiveCartDishRow = Dish & {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  is_open: boolean;
  price: number;
  prep_minutes: number;
  qty: number;
};

export type PreviewSnapshot = {
  id: string;
  user_id: string;
  total: number;
  expires_at: Date | string;
  used_at: Date | string | null;
  cart: {
    restaurant_id?: string;
    items?: { dish_id: string; qty: number }[];
  };
};

/**
 * Pure guardrail validator shared by placeOrder() and unit tests.
 * Throws CommerceError if any safety, ownership, expiry, replay, or >₹2000 rule fails.
 */
export function validatePlaceOrderCheck(input: {
  preview: PreviewSnapshot;
  userId: string;
  userProfile: Profile;
  liveItems: LiveCartDishRow[];
  confirmHighValue: boolean;
  now?: Date;
}): { liveTotal: number; restaurantId: string } {
  const { preview, userId, userProfile, liveItems, confirmHighValue } = input;
  const now = input.now ?? new Date();

  if (preview.user_id !== userId) {
    throw new CommerceError(
      404,
      "INVALID_CONFIRMATION",
      "Confirmation id not found for this user"
    );
  }
  if (preview.used_at !== null) {
    throw new CommerceError(
      409,
      "CONFIRMATION_USED",
      "Confirmation id has already been used"
    );
  }
  if (new Date(preview.expires_at).getTime() <= now.getTime()) {
    throw new CommerceError(
      410,
      "CONFIRMATION_EXPIRED",
      "Confirmation id has expired. Please call preview_order again."
    );
  }
  if (liveItems.length === 0) {
    throw new CommerceError(
      400,
      "EMPTY_CART",
      "Your cart is empty. Add items and preview the order first."
    );
  }

  const restaurantIds = new Set(liveItems.map((i) => i.restaurant_id));
  if (restaurantIds.size > 1) {
    throw new CommerceError(
      409,
      "DIFFERENT_RESTAURANT",
      "A cart can contain items from one restaurant only."
    );
  }
  const restaurantId = liveItems[0].restaurant_id;

  // Verify the live cart still matches the exact items that were previewed.
  const previewItems = Array.isArray(preview.cart?.items)
    ? preview.cart.items
    : [];
  if (
    preview.cart?.restaurant_id !== restaurantId ||
    cartSignature(previewItems) !== cartSignature(liveItems)
  ) {
    throw new CommerceError(
      409,
      "CART_CHANGED",
      "Your cart changed after the preview. Please preview the order again."
    );
  }

  // Re-run guardrails against fresh DB restaurant & dish rows.
  for (const item of liveItems) {
    const reason = blockReason(
      userProfile,
      {
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly,
        allergens: item.allergens,
      },
      { is_open: item.is_open }
    );
    if (reason) {
      throw new CommerceError(
        400,
        "BLOCKED_ITEM",
        `Cannot place order: "${item.dish_name}" is blocked — ${reason}`,
        { dish_id: item.dish_id, dish_name: item.dish_name, reason }
      );
    }
  }

  const liveTotal = liveItems.reduce(
    (sum, item) => sum + item.price * item.qty,
    0
  );
  if (liveTotal !== preview.total) {
    throw new CommerceError(
      409,
      "CART_CHANGED",
      "Prices changed after the preview. Please preview the order again."
    );
  }

  // Require an explicit second confirmation when total > ₹2000.
  if (liveTotal > CONFIRM_ABOVE && !confirmHighValue) {
    throw new CommerceError(
      409,
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `This order is ₹${liveTotal} (above ₹${CONFIRM_ABOVE}). Please confirm a second time with confirm_high_value: true.`,
      { total: liveTotal, confirm_above: CONFIRM_ABOVE }
    );
  }

  return { liveTotal, restaurantId };
}
