import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  calculateEtaMinutes,
  calculateOrderStatus,
  calculateTravelMinutes,
  CommerceError,
  haversineKm,
  isUuid,
  validatePlaceOrderCheck,
  type LiveCartDishRow,
  type PreviewSnapshot,
} from "../lib/commerce-utils.ts";
import { blockReason, CONFIRM_ABOVE } from "../lib/guardrails.ts";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const PREVIEW_ID = "22222222-2222-4222-8222-222222222222";

function makeDish(overrides: Partial<LiveCartDishRow> = {}): LiveCartDishRow {
  return {
    dish_id: "D001",
    dish_name: "Paneer Tikka",
    restaurant_id: "R001",
    restaurant_name: "Spice Garden",
    is_open: true,
    veg_type: "veg",
    jain_friendly: true,
    allergens: [],
    price: 250,
    prep_minutes: 15,
    qty: 1,
    ...overrides,
  };
}

function makePreview(overrides: Partial<PreviewSnapshot> = {}): PreviewSnapshot {
  return {
    id: PREVIEW_ID,
    user_id: USER_ID,
    total: 250,
    expires_at: new Date("2026-12-27T10:10:00Z"),
    used_at: null,
    cart: {
      restaurant_id: "R001",
      items: [{ dish_id: "D001", qty: 1 }],
    },
    ...overrides,
  };
}

test("blockReason blocks closed restaurants for every diet", () => {
  const closed = { is_open: false };
  const vegDish = { veg_type: "veg" as const, jain_friendly: true, allergens: [] };
  assert.equal(
    blockReason({ diet: "nonveg", allergens: [] }, vegDish, closed),
    "Restaurant is closed"
  );
  assert.equal(
    blockReason({ diet: "veg", allergens: [] }, vegDish, closed),
    "Restaurant is closed"
  );
});

test("blockReason enforces veg, jain, eggetarian, and nonveg diets", () => {
  const open = { is_open: true };
  const vegJain = { veg_type: "veg" as const, jain_friendly: true, allergens: [] };
  const vegNonJain = { veg_type: "veg" as const, jain_friendly: false, allergens: [] };
  const egg = { veg_type: "egg" as const, jain_friendly: false, allergens: [] };
  const nonveg = { veg_type: "nonveg" as const, jain_friendly: false, allergens: [] };

  // veg
  assert.equal(blockReason({ diet: "veg", allergens: [] }, vegJain, open), null);
  assert.equal(blockReason({ diet: "veg", allergens: [] }, vegNonJain, open), null);
  assert.match(blockReason({ diet: "veg", allergens: [] }, egg, open) ?? "", /veg/i);
  assert.match(blockReason({ diet: "veg", allergens: [] }, nonveg, open) ?? "", /veg/i);

  // jain
  assert.equal(blockReason({ diet: "jain", allergens: [] }, vegJain, open), null);
  assert.match(blockReason({ diet: "jain", allergens: [] }, vegNonJain, open) ?? "", /jain/i);
  assert.match(blockReason({ diet: "jain", allergens: [] }, egg, open) ?? "", /jain/i);

  // eggetarian
  assert.equal(blockReason({ diet: "eggetarian", allergens: [] }, vegNonJain, open), null);
  assert.equal(blockReason({ diet: "eggetarian", allergens: [] }, egg, open), null);
  assert.match(
    blockReason({ diet: "eggetarian", allergens: [] }, nonveg, open) ?? "",
    /eggetarian/i
  );

  // nonveg
  assert.equal(blockReason({ diet: "nonveg", allergens: [] }, nonveg, open), null);
});

test("blockReason blocks matching allergens", () => {
  const open = { is_open: true };
  const dish = {
    veg_type: "veg" as const,
    jain_friendly: true,
    allergens: ["dairy", "peanut"],
  };
  assert.equal(blockReason({ diet: "veg", allergens: ["shellfish"] }, dish, open), null);
  assert.equal(
    blockReason({ diet: "veg", allergens: ["peanut", "dairy"] }, dish, open),
    "Contains allergen: dairy, peanut"
  );
});

test("CONFIRM_ABOVE is 2000 rupees", () => {
  assert.equal(CONFIRM_ABOVE, 2000);
});

test("ETA combines prep time and distance-based travel time", () => {
  const dist = haversineKm(12.9716, 77.5946, 12.9352, 77.6245);
  assert.ok(dist > 4 && dist < 7, `expected ~5.2 km, got ${dist}`);
  assert.equal(calculateTravelMinutes(0.2), 5);
  assert.equal(calculateTravelMinutes(5), 20);
  assert.equal(calculateEtaMinutes(15, 5), 35);
});

test("order status progresses from timestamps and handles cancellation", () => {
  const created = new Date("2026-12-27T10:00:00Z");

  const at0 = calculateOrderStatus({ created_at: created, cancelled_at: null }, new Date("2026-12-27T10:00:00Z"));
  assert.equal(at0.status, "PLACED");
  assert.equal(at0.can_cancel, true);

  const at35 = calculateOrderStatus({ created_at: created, cancelled_at: null }, new Date("2026-12-27T10:00:35Z"));
  assert.equal(at35.status, "ACCEPTED");
  assert.equal(at35.can_cancel, true);

  const at75 = calculateOrderStatus({ created_at: created, cancelled_at: null }, new Date("2026-12-27T10:01:15Z"));
  assert.equal(at75.status, "PREPARING");
  assert.equal(at75.can_cancel, true);

  const at150 = calculateOrderStatus({ created_at: created, cancelled_at: null }, new Date("2026-12-27T10:02:30Z"));
  assert.equal(at150.status, "OUT_FOR_DELIVERY");
  assert.equal(at150.can_cancel, false);

  const at200 = calculateOrderStatus({ created_at: created, cancelled_at: null }, new Date("2026-12-27T10:03:20Z"));
  assert.equal(at200.status, "DELIVERED");
  assert.equal(at200.can_cancel, false);

  const cancelled = calculateOrderStatus(
    { created_at: created, cancelled_at: new Date("2026-12-27T10:00:20Z") },
    new Date("2026-12-27T10:05:00Z")
  );
  assert.equal(cancelled.status, "CANCELLED");
  assert.equal(cancelled.can_cancel, false);
});

test("validatePlaceOrderCheck allows valid unexpired preview", () => {
  const result = validatePlaceOrderCheck({
    preview: makePreview(),
    userId: USER_ID,
    userProfile: { diet: "veg", allergens: ["peanut"] },
    liveItems: [makeDish()],
    confirmHighValue: false,
    now: new Date("2026-12-27T10:05:00Z"),
  });
  assert.deepEqual(result, { liveTotal: 250, restaurantId: "R001" });
});

test("validatePlaceOrderCheck rejects wrong user, used, expired, and changed cart", () => {
  const now = new Date("2026-12-27T10:05:00Z");

  assert.throws(
    () =>
      validatePlaceOrderCheck({
        preview: makePreview({ user_id: "99999999-9999-4999-8999-999999999999" }),
        userId: USER_ID,
        userProfile: { diet: "veg", allergens: [] },
        liveItems: [makeDish()],
        confirmHighValue: false,
        now,
      }),
    (err: unknown) => err instanceof CommerceError && err.code === "INVALID_CONFIRMATION"
  );

  assert.throws(
    () =>
      validatePlaceOrderCheck({
        preview: makePreview({ used_at: new Date("2026-12-27T10:02:00Z") }),
        userId: USER_ID,
        userProfile: { diet: "veg", allergens: [] },
        liveItems: [makeDish()],
        confirmHighValue: false,
        now,
      }),
    (err: unknown) => err instanceof CommerceError && err.code === "CONFIRMATION_USED"
  );

  assert.throws(
    () =>
      validatePlaceOrderCheck({
        preview: makePreview({ expires_at: new Date("2026-12-27T10:04:59Z") }),
        userId: USER_ID,
        userProfile: { diet: "veg", allergens: [] },
        liveItems: [makeDish()],
        confirmHighValue: false,
        now,
      }),
    (err: unknown) => err instanceof CommerceError && err.code === "CONFIRMATION_EXPIRED"
  );

  assert.throws(
    () =>
      validatePlaceOrderCheck({
        preview: makePreview(),
        userId: USER_ID,
        userProfile: { diet: "veg", allergens: [] },
        liveItems: [makeDish({ qty: 2 })],
        confirmHighValue: false,
        now,
      }),
    (err: unknown) => err instanceof CommerceError && err.code === "CART_CHANGED"
  );
});

test("validatePlaceOrderCheck enforces single restaurant and re-runs blockReason at place time", () => {
  const now = new Date("2026-12-27T10:05:00Z");

  assert.throws(
    () =>
      validatePlaceOrderCheck({
        preview: makePreview({
          total: 500,
          cart: {
            restaurant_id: "R001",
            items: [
              { dish_id: "D001", qty: 1 },
              { dish_id: "D002", qty: 1 },
            ],
          },
        }),
        userId: USER_ID,
        userProfile: { diet: "veg", allergens: [] },
        liveItems: [
          makeDish({ dish_id: "D001", restaurant_id: "R001" }),
          makeDish({ dish_id: "D002", restaurant_id: "R002" }),
        ],
        confirmHighValue: false,
        now,
      }),
    (err: unknown) => err instanceof CommerceError && err.code === "DIFFERENT_RESTAURANT"
  );

  // Allergen added after preview must block place_order.
  assert.throws(
    () =>
      validatePlaceOrderCheck({
        preview: makePreview(),
        userId: USER_ID,
        userProfile: { diet: "veg", allergens: ["dairy"] },
        liveItems: [makeDish({ allergens: ["dairy"] })],
        confirmHighValue: false,
        now,
      }),
    (err: unknown) => err instanceof CommerceError && err.code === "BLOCKED_ITEM"
  );

  // Restaurant closed after preview must block place_order.
  assert.throws(
    () =>
      validatePlaceOrderCheck({
        preview: makePreview(),
        userId: USER_ID,
        userProfile: { diet: "veg", allergens: [] },
        liveItems: [makeDish({ is_open: false })],
        confirmHighValue: false,
        now,
      }),
    (err: unknown) => err instanceof CommerceError && err.code === "BLOCKED_ITEM"
  );
});

test("validatePlaceOrderCheck requires second explicit confirmation above 2000", () => {
  const now = new Date("2026-12-27T10:05:00Z");
  const bigItems = [makeDish({ price: 250, qty: 9 })]; // ₹2,250
  const bigPreview = makePreview({
    total: 2250,
    cart: {
      restaurant_id: "R001",
      items: [{ dish_id: "D001", qty: 9 }],
    },
  });

  // First attempt without confirmHighValue must throw HIGH_VALUE_CONFIRMATION_REQUIRED.
  assert.throws(
    () =>
      validatePlaceOrderCheck({
        preview: bigPreview,
        userId: USER_ID,
        userProfile: { diet: "veg", allergens: [] },
        liveItems: bigItems,
        confirmHighValue: false,
        now,
      }),
    (err: unknown) =>
      err instanceof CommerceError && err.code === "HIGH_VALUE_CONFIRMATION_REQUIRED"
  );

  // Second attempt with explicit confirmation succeeds.
  const ok = validatePlaceOrderCheck({
    preview: bigPreview,
    userId: USER_ID,
    userProfile: { diet: "veg", allergens: [] },
    liveItems: bigItems,
    confirmHighValue: true,
    now,
  });
  assert.equal(ok.liveTotal, 2250);

  // Exactly ₹2,000 does NOT require a second confirmation.
  const exactItems = [makeDish({ price: 250, qty: 8 })]; // ₹2,000
  const exactPreview = makePreview({
    total: 2000,
    cart: {
      restaurant_id: "R001",
      items: [{ dish_id: "D001", qty: 8 }],
    },
  });
  const exactOk = validatePlaceOrderCheck({
    preview: exactPreview,
    userId: USER_ID,
    userProfile: { diet: "veg", allergens: [] },
    liveItems: exactItems,
    confirmHighValue: false,
    now,
  });
  assert.equal(exactOk.liveTotal, 2000);
});

test("isUuid validates confirmation and order ids", () => {
  assert.equal(isUuid(PREVIEW_ID), true);
  assert.equal(isUuid("not-a-uuid"), false);
  assert.equal(isUuid(""), false);
});

test("lib/commerce.ts never selects or exposes restaurant descriptions", () => {
  const source = fs.readFileSync("lib/commerce.ts", "utf8");
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(withoutComments, /\bdescription\b/i);
  assert.doesNotMatch(withoutComments, /\bselect\s+\*/i);
});
