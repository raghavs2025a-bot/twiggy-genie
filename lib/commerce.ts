import type { PoolClient } from "pg";
import type { PublicUser } from "@/lib/auth";
import {
  calculateEtaMinutes,
  calculateOrderStatus,
  calculateTravelMinutes,
  CommerceError,
  haversineKm,
  isUuid,
  PREVIEW_TTL_MINUTES,
  validatePlaceOrderCheck,
  type LiveCartDishRow,
  type OrderStatus,
  type PreviewSnapshot,
} from "@/lib/commerce-utils";
import { resolveCity } from "@/lib/constants";
import { query, withTransaction } from "@/lib/db";
import { blockReason, CONFIRM_ABOVE } from "@/lib/guardrails";

// Explicitly list safe restaurant columns — NEVER select `description`!
const SAFE_RESTAURANT_COLUMNS =
  "id, name, city, cuisine, lat, lng, rating, open_hours, is_open, price_band";

export type SafeRestaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number | null;
  open_hours: string | null;
  is_open: boolean;
  price_band: number | null;
};

export type RestaurantSearchResult = SafeRestaurant & {
  distance_km: number;
  travel_minutes: number;
  min_prep_minutes: number;
  eta_minutes: number;
  min_price: number | null;
  avg_price: number | null;
  matching_dish_count: number;
};

export type SafeDish = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number | null;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number | null;
  blocked_reason: string | null;
};

export type CartItemView = {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number | null;
  allergens: string[];
  price: number;
  prep_minutes: number;
  qty: number;
  line_total: number;
  blocked_reason: string | null;
};

export type CartView = {
  restaurant: SafeRestaurant | null;
  items: CartItemView[];
  item_count: number;
  total: number;
  distance_km: number | null;
  travel_minutes: number | null;
  eta_minutes: number | null;
  requires_second_confirmation: boolean;
  confirm_above: number;
  blocked_items: { dish_id: string; name: string; reason: string }[];
};

export type OrderPreviewResult = {
  confirmation_id: string;
  restaurant: SafeRestaurant;
  items: CartItemView[];
  total: number;
  eta_minutes: number;
  expires_at: string;
  requires_second_confirmation: boolean;
  confirm_above: number;
  message: string;
};

export type OrderItemSnapshot = {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  price: number;
  qty: number;
  line_total: number;
};

export type OrderResult = {
  id: string;
  items: OrderItemSnapshot[];
  total: number;
  eta_minutes: number;
  created_at: string;
  cancelled_at: string | null;
  status: OrderStatus;
  elapsed_seconds: number;
  can_cancel: boolean;
  timeline: { status: Exclude<OrderStatus, "CANCELLED">; at: string; reached: boolean }[];
};

export type SearchRestaurantsInput = {
  city?: string;
  query?: string;
  cuisine?: string;
  veg?: boolean;
  max_price?: number;
  price_band?: number;
  min_rating?: number;
  max_eta?: number;
  open_only?: boolean;
  limit?: number;
};

export type GetMenuInput = {
  restaurant_id: string;
  query?: string;
  veg_only?: boolean;
  jain_only?: boolean;
  max_price?: number;
  max_spice?: number;
  safe_only?: boolean;
};

type DbRestaurantWithStats = SafeRestaurant & {
  min_prep_minutes: number | null;
  min_price: number | null;
  avg_price: number | null;
  matching_dish_count: string;
};

type DbCartJoinedRow = LiveCartDishRow & {
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number | null;
  open_hours: string | null;
  price_band: number | null;
  spice_level: number | null;
};

type DbOrderRow = {
  id: string;
  user_id: string;
  items: OrderItemSnapshot[];
  total: number;
  eta_minutes: number;
  created_at: Date | string;
  cancelled_at: Date | string | null;
};

async function loadCartRows(
  userId: string,
  client?: PoolClient
): Promise<DbCartJoinedRow[]> {
  const sql = `
    select
      c.qty,
      d.id as dish_id,
      d.name as dish_name,
      d.restaurant_id,
      d.veg_type,
      d.jain_friendly,
      d.spice_level,
      d.allergens,
      d.price,
      d.prep_minutes,
      r.name as restaurant_name,
      r.city,
      r.cuisine,
      r.lat,
      r.lng,
      r.rating,
      r.open_hours,
      r.is_open,
      r.price_band
    from cart_items c
    join dishes d on d.id = c.dish_id
    join restaurants r on r.id = d.restaurant_id
    where c.user_id = $1
    order by r.name asc, d.name asc
  `;
  const result = client
    ? await client.query<DbCartJoinedRow>(sql, [userId])
    : await query<DbCartJoinedRow>(sql, [userId]);
  return result.rows;
}

function buildCartView(user: PublicUser, rows: DbCartJoinedRow[]): CartView {
  if (rows.length === 0) {
    return {
      restaurant: null,
      items: [],
      item_count: 0,
      total: 0,
      distance_km: null,
      travel_minutes: null,
      eta_minutes: null,
      requires_second_confirmation: false,
      confirm_above: CONFIRM_ABOVE,
      blocked_items: [],
    };
  }

  const first = rows[0];
  const restaurant: SafeRestaurant = {
    id: first.restaurant_id,
    name: first.restaurant_name,
    city: first.city,
    cuisine: first.cuisine,
    lat: first.lat,
    lng: first.lng,
    rating: first.rating,
    open_hours: first.open_hours,
    is_open: first.is_open,
    price_band: first.price_band,
  };

  const blockedItems: { dish_id: string; name: string; reason: string }[] = [];
  const items: CartItemView[] = rows.map((row) => {
    const reason = blockReason(
      user,
      {
        veg_type: row.veg_type,
        jain_friendly: row.jain_friendly,
        allergens: row.allergens,
      },
      { is_open: row.is_open }
    );
    if (reason) {
      blockedItems.push({ dish_id: row.dish_id, name: row.dish_name, reason });
    }
    return {
      dish_id: row.dish_id,
      name: row.dish_name,
      restaurant_id: row.restaurant_id,
      restaurant_name: row.restaurant_name,
      veg_type: row.veg_type,
      jain_friendly: row.jain_friendly,
      spice_level: row.spice_level,
      allergens: row.allergens,
      price: row.price,
      prep_minutes: row.prep_minutes,
      qty: row.qty,
      line_total: row.price * row.qty,
      blocked_reason: reason,
    };
  });

  const total = items.reduce((sum, i) => sum + i.line_total, 0);
  const itemCount = items.reduce((sum, i) => sum + i.qty, 0);
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
  const distanceKm = haversineKm(user.lat, user.lng, restaurant.lat, restaurant.lng);
  const travelMinutes = calculateTravelMinutes(distanceKm);
  const etaMinutes = calculateEtaMinutes(maxPrep, distanceKm);

  return {
    restaurant,
    items,
    item_count: itemCount,
    total,
    distance_km: distanceKm,
    travel_minutes: travelMinutes,
    eta_minutes: etaMinutes,
    requires_second_confirmation: total > CONFIRM_ABOVE,
    confirm_above: CONFIRM_ABOVE,
    blocked_items: blockedItems,
  };
}

function formatOrder(row: DbOrderRow, now: Date = new Date()): OrderResult {
  const statusInfo = calculateOrderStatus(row, now);
  return {
    id: row.id,
    items: Array.isArray(row.items) ? row.items : [],
    total: row.total,
    eta_minutes: row.eta_minutes,
    created_at: new Date(row.created_at).toISOString(),
    cancelled_at: row.cancelled_at
      ? new Date(row.cancelled_at).toISOString()
      : null,
    status: statusInfo.status,
    elapsed_seconds: statusInfo.elapsed_seconds,
    can_cancel: statusInfo.can_cancel,
    timeline: statusInfo.timeline,
  };
}

/**
 * Search restaurants in the user's city (or specified city) with filters:
 * cuisine, veg, price / price_band, rating, ETA (prep time + travel time).
 * Never selects or returns restaurant descriptions.
 */
export async function searchRestaurants(
  user: PublicUser,
  input: SearchRestaurantsInput = {}
): Promise<RestaurantSearchResult[]> {
  let city = user.city;
  let originLat = user.lat;
  let originLng = user.lng;

  if (input.city) {
    const resolved = resolveCity(input.city);
    if (!resolved) {
      throw new CommerceError(
        400,
        "BAD_REQUEST",
        `Unsupported city "${input.city}"`
      );
    }
    city = resolved.city;
    originLat = resolved.lat;
    originLng = resolved.lng;
  }

  const restaurantWhere: string[] = ["r.city = $1"];
  const params: unknown[] = [city];

  if (input.cuisine && input.cuisine.trim()) {
    params.push(`%${input.cuisine.trim()}%`);
    restaurantWhere.push(`r.cuisine ilike $${params.length}`);
  }
  if (input.query && input.query.trim()) {
    params.push(`%${input.query.trim()}%`);
    restaurantWhere.push(
      `(r.name ilike $${params.length} or r.cuisine ilike $${params.length})`
    );
  }
  if (typeof input.price_band === "number" && Number.isFinite(input.price_band)) {
    params.push(Math.round(input.price_band));
    restaurantWhere.push(`r.price_band <= $${params.length}`);
  }
  if (typeof input.min_rating === "number" && Number.isFinite(input.min_rating)) {
    params.push(input.min_rating);
    restaurantWhere.push(`r.rating >= $${params.length}`);
  }
  if (input.open_only) {
    restaurantWhere.push("r.is_open = true");
  }

  // Dish-level filters ensure matching restaurants actually carry suitable dishes.
  const dishConditions: string[] = ["d.restaurant_id = r.id"];
  if (input.veg) {
    dishConditions.push("d.veg_type = 'veg'");
    if (user.diet === "jain") {
      dishConditions.push("d.jain_friendly = true");
    }
  }
  if (typeof input.max_price === "number" && Number.isFinite(input.max_price)) {
    params.push(Math.round(input.max_price));
    dishConditions.push(`d.price <= $${params.length}`);
  }

  const sql = `
    select
      r.id, r.name, r.city, r.cuisine, r.lat, r.lng, r.rating, r.open_hours, r.is_open, r.price_band,
      stats.min_prep_minutes,
      stats.min_price,
      stats.avg_price,
      stats.matching_dish_count
    from restaurants r
    join lateral (
      select
        min(d.prep_minutes) as min_prep_minutes,
        min(d.price) as min_price,
        round(avg(d.price))::int as avg_price,
        count(*)::text as matching_dish_count
      from dishes d
      where ${dishConditions.join(" and ")}
    ) stats on stats.matching_dish_count::int > 0
    where ${restaurantWhere.join(" and ")}
  `;

  const { rows } = await query<DbRestaurantWithStats>(sql, params);

  let results: RestaurantSearchResult[] = rows.map((row) => {
    const distanceKm = haversineKm(originLat, originLng, row.lat, row.lng);
    const travelMinutes = calculateTravelMinutes(distanceKm);
    const minPrep = row.min_prep_minutes ?? 15;
    const etaMinutes = calculateEtaMinutes(minPrep, distanceKm);
    return {
      id: row.id,
      name: row.name,
      city: row.city,
      cuisine: row.cuisine,
      lat: row.lat,
      lng: row.lng,
      rating: row.rating,
      open_hours: row.open_hours,
      is_open: row.is_open,
      price_band: row.price_band,
      distance_km: distanceKm,
      travel_minutes: travelMinutes,
      min_prep_minutes: minPrep,
      eta_minutes: etaMinutes,
      min_price: row.min_price,
      avg_price: row.avg_price,
      matching_dish_count: Number(row.matching_dish_count),
    };
  });

  if (typeof input.max_eta === "number" && Number.isFinite(input.max_eta)) {
    results = results.filter((r) => r.eta_minutes <= input.max_eta!);
  }

  results.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    const ratingDiff = (b.rating ?? 0) - (a.rating ?? 0);
    if (ratingDiff !== 0) return ratingDiff;
    return a.eta_minutes - b.eta_minutes;
  });

  const limit =
    typeof input.limit === "number" && Number.isFinite(input.limit)
      ? Math.min(50, Math.max(1, Math.round(input.limit)))
      : 20;

  return results.slice(0, limit);
}

/**
 * Fetches a restaurant's menu with safe fields only (never `description`).
 * Each dish includes `blocked_reason` calculated by blockReason().
 */
export async function getMenu(
  user: PublicUser,
  input: GetMenuInput
): Promise<{
  restaurant: SafeRestaurant;
  distance_km: number;
  travel_minutes: number;
  dishes: SafeDish[];
}> {
  const restaurantId = input.restaurant_id?.trim();
  if (!restaurantId) {
    throw new CommerceError(400, "BAD_REQUEST", "restaurant_id is required");
  }

  const rRes = await query<SafeRestaurant>(
    `select ${SAFE_RESTAURANT_COLUMNS} from restaurants where id = $1 limit 1`,
    [restaurantId]
  );
  const restaurant = rRes.rows[0];
  if (!restaurant) {
    throw new CommerceError(
      404,
      "NOT_FOUND",
      `Restaurant "${restaurantId}" was not found`
    );
  }

  const conditions: string[] = ["restaurant_id = $1"];
  const params: unknown[] = [restaurant.id];

  if (input.veg_only) {
    conditions.push("veg_type = 'veg'");
  }
  if (input.jain_only) {
    conditions.push("veg_type = 'veg' and jain_friendly = true");
  }
  if (typeof input.max_price === "number" && Number.isFinite(input.max_price)) {
    params.push(Math.round(input.max_price));
    conditions.push(`price <= $${params.length}`);
  }
  if (typeof input.max_spice === "number" && Number.isFinite(input.max_spice)) {
    // Dataset spice_level includes 0, so allow 0 and above.
    params.push(Math.max(0, Math.round(input.max_spice)));
    conditions.push(`spice_level <= $${params.length}`);
  }
  if (input.query && input.query.trim()) {
    params.push(`%${input.query.trim()}%`);
    conditions.push(`name ilike $${params.length}`);
  }

  const dRes = await query<Omit<SafeDish, "blocked_reason">>(
    `select id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
     from dishes
     where ${conditions.join(" and ")}
     order by rating desc nulls last, price asc, name asc`,
    params
  );

  let dishes: SafeDish[] = dRes.rows.map((dish) => ({
    ...dish,
    blocked_reason: blockReason(user, dish, restaurant),
  }));

  if (input.safe_only) {
    dishes = dishes.filter((d) => d.blocked_reason === null);
  }

  const distanceKm = haversineKm(user.lat, user.lng, restaurant.lat, restaurant.lng);
  const travelMinutes = calculateTravelMinutes(distanceKm);

  return {
    restaurant,
    distance_km: distanceKm,
    travel_minutes: travelMinutes,
    dishes,
  };
}

/**
 * Adds a dish to the user's cart after checking blockReason() and enforcing
 * the single-restaurant-per-cart rule inside a transaction.
 */
export async function addToCart(
  user: PublicUser,
  input: { dish_id: string; qty?: number; replace_cart?: boolean }
): Promise<CartView> {
  const dishId = input.dish_id?.trim();
  if (!dishId) {
    throw new CommerceError(400, "BAD_REQUEST", "dish_id is required");
  }
  const qty = input.qty === undefined ? 1 : Number(input.qty);
  if (!Number.isInteger(qty) || qty <= 0 || qty > 50) {
    throw new CommerceError(
      400,
      "BAD_REQUEST",
      "qty must be a whole number between 1 and 50"
    );
  }

  return withTransaction(async (client) => {
    // Lock the user row to serialize concurrent cart changes for this user.
    await client.query("select id from users where id = $1 for update", [user.id]);

    const dRes = await client.query<{
      id: string;
      name: string;
      restaurant_id: string;
      restaurant_name: string;
      veg_type: "veg" | "egg" | "nonveg";
      jain_friendly: boolean;
      allergens: string[];
      is_open: boolean;
    }>(
      `select d.id, d.name, d.restaurant_id, r.name as restaurant_name,
              d.veg_type, d.jain_friendly, d.allergens, r.is_open
       from dishes d
       join restaurants r on r.id = d.restaurant_id
       where d.id = $1
       limit 1`,
      [dishId]
    );
    const dish = dRes.rows[0];
    if (!dish) {
      throw new CommerceError(404, "NOT_FOUND", `Dish "${dishId}" was not found`);
    }

    const reason = blockReason(
      user,
      {
        veg_type: dish.veg_type,
        jain_friendly: dish.jain_friendly,
        allergens: dish.allergens,
      },
      { is_open: dish.is_open }
    );
    if (reason) {
      throw new CommerceError(
        400,
        "BLOCKED_ITEM",
        `Cannot add "${dish.name}": ${reason}`,
        { dish_id: dish.id, dish_name: dish.name, reason }
      );
    }

    // Enforce one restaurant per cart.
    const existingRes = await client.query<{
      restaurant_id: string;
      restaurant_name: string;
    }>(
      `select distinct d.restaurant_id, r.name as restaurant_name
       from cart_items c
       join dishes d on d.id = c.dish_id
       join restaurants r on r.id = d.restaurant_id
       where c.user_id = $1`,
      [user.id]
    );

    const otherRestaurant = existingRes.rows.find(
      (r) => r.restaurant_id !== dish.restaurant_id
    );
    if (otherRestaurant) {
      if (!input.replace_cart) {
        throw new CommerceError(
          409,
          "DIFFERENT_RESTAURANT",
          `Your cart already has items from "${otherRestaurant.restaurant_name}" (${otherRestaurant.restaurant_id}). Clear your cart or pass replace_cart: true to switch restaurants.`,
          {
            current_restaurant_id: otherRestaurant.restaurant_id,
            current_restaurant_name: otherRestaurant.restaurant_name,
            new_restaurant_id: dish.restaurant_id,
            new_restaurant_name: dish.restaurant_name,
          }
        );
      }
      await client.query("delete from cart_items where user_id = $1", [user.id]);
    }

    await client.query(
      `insert into cart_items (user_id, dish_id, qty)
       values ($1, $2, $3)
       on conflict (user_id, dish_id)
       do update set qty = cart_items.qty + excluded.qty`,
      [user.id, dish.id, qty]
    );

    const rows = await loadCartRows(user.id, client);
    return buildCartView(user, rows);
  });
}

/** Updates an existing cart item's quantity (qty <= 0 removes it). */
export async function updateCartItem(
  user: PublicUser,
  input: { dish_id: string; qty: number }
): Promise<CartView> {
  const dishId = input.dish_id?.trim();
  if (!dishId) {
    throw new CommerceError(400, "BAD_REQUEST", "dish_id is required");
  }
  const qty = Number(input.qty);
  if (!Number.isInteger(qty) || qty > 50) {
    throw new CommerceError(
      400,
      "BAD_REQUEST",
      "qty must be a whole number up to 50 (0 or less removes the item)"
    );
  }

  return withTransaction(async (client) => {
    await client.query("select id from users where id = $1 for update", [user.id]);

    if (qty <= 0) {
      await client.query(
        "delete from cart_items where user_id = $1 and dish_id = $2",
        [user.id, dishId]
      );
    } else {
      const dRes = await client.query<{
        id: string;
        name: string;
        veg_type: "veg" | "egg" | "nonveg";
        jain_friendly: boolean;
        allergens: string[];
        is_open: boolean;
      }>(
        `select d.id, d.name, d.veg_type, d.jain_friendly, d.allergens, r.is_open
         from dishes d
         join restaurants r on r.id = d.restaurant_id
         where d.id = $1
         limit 1`,
        [dishId]
      );
      const dish = dRes.rows[0];
      if (!dish) {
        throw new CommerceError(404, "NOT_FOUND", `Dish "${dishId}" was not found`);
      }
      const reason = blockReason(user, dish, { is_open: dish.is_open });
      if (reason) {
        throw new CommerceError(
          400,
          "BLOCKED_ITEM",
          `Cannot update "${dish.name}": ${reason}`,
          { dish_id: dish.id, dish_name: dish.name, reason }
        );
      }

      const updated = await client.query(
        "update cart_items set qty = $3 where user_id = $1 and dish_id = $2",
        [user.id, dishId, qty]
      );
      if (updated.rowCount === 0) {
        throw new CommerceError(
          404,
          "NOT_FOUND",
          `Dish "${dishId}" is not in your cart`
        );
      }
    }

    const rows = await loadCartRows(user.id, client);
    return buildCartView(user, rows);
  });
}

export async function clearCart(user: PublicUser): Promise<CartView> {
  await query("delete from cart_items where user_id = $1", [user.id]);
  return buildCartView(user, []);
}

export async function viewCart(user: PublicUser): Promise<CartView> {
  const rows = await loadCartRows(user.id);
  return buildCartView(user, rows);
}

/**
 * Re-validates every item in the cart with blockReason(), computes live total & ETA,
 * and creates a single-use, expiring confirmation id bound to this user and cart.
 */
export async function previewOrder(
  user: PublicUser
): Promise<OrderPreviewResult> {
  return withTransaction(async (client) => {
    await client.query("select id from users where id = $1 for update", [user.id]);

    const rows = await loadCartRows(user.id, client);
    if (rows.length === 0) {
      throw new CommerceError(
        400,
        "EMPTY_CART",
        "Your cart is empty. Add items before previewing an order."
      );
    }

    const restaurantIds = new Set(rows.map((r) => r.restaurant_id));
    if (restaurantIds.size > 1) {
      throw new CommerceError(
        409,
        "DIFFERENT_RESTAURANT",
        "A cart can contain items from one restaurant only."
      );
    }

    const cart = buildCartView(user, rows);
    if (cart.blocked_items.length > 0) {
      const first = cart.blocked_items[0];
      throw new CommerceError(
        400,
        "BLOCKED_ITEM",
        `Cannot preview order: "${first.name}" is blocked — ${first.reason}`,
        { blocked_items: cart.blocked_items }
      );
    }

    const expiresAt = new Date(Date.now() + PREVIEW_TTL_MINUTES * 60 * 1000);
    const snapshot = {
      restaurant_id: cart.restaurant!.id,
      items: cart.items.map((item) => ({
        dish_id: item.dish_id,
        name: item.name,
        restaurant_id: item.restaurant_id,
        restaurant_name: item.restaurant_name,
        price: item.price,
        qty: item.qty,
        line_total: item.line_total,
      })),
    };

    const { rows: previewRows } = await client.query<{
      id: string;
      expires_at: Date | string;
    }>(
      `insert into previews (user_id, cart, total, expires_at)
       values ($1, $2::jsonb, $3, $4)
       returning id, expires_at`,
      [user.id, JSON.stringify(snapshot), cart.total, expiresAt.toISOString()]
    );

    const requiresSecond = cart.total > CONFIRM_ABOVE;
    const message = requiresSecond
      ? `Total is ₹${cart.total} (above ₹${CONFIRM_ABOVE}). Show this preview to the user and ask for explicit second confirmation before calling place_order with confirm_high_value: true.`
      : `Preview ready (₹${cart.total}, ETA ~${cart.eta_minutes} min). Ask the user to confirm before calling place_order.`;

    return {
      confirmation_id: previewRows[0].id,
      restaurant: cart.restaurant!,
      items: cart.items,
      total: cart.total,
      eta_minutes: cart.eta_minutes!,
      expires_at: new Date(previewRows[0].expires_at).toISOString(),
      requires_second_confirmation: requiresSecond,
      confirm_above: CONFIRM_ABOVE,
      message,
    };
  });
}

/**
 * Places an order using a valid, unexpired, single-use confirmation_id.
 * Uses FOR UPDATE row locking inside a transaction so two concurrent requests
 * with the same confirmation_id cannot both succeed.
 */
export async function placeOrder(
  user: PublicUser,
  input: { confirmation_id: string; confirm_high_value?: boolean }
): Promise<OrderResult> {
  if (!isUuid(input.confirmation_id)) {
    throw new CommerceError(
      400,
      "INVALID_CONFIRMATION",
      "A valid confirmation_id UUID from preview_order is required"
    );
  }
  const confirmationId = input.confirmation_id.trim();

  return withTransaction(async (client) => {
    // Lock the preview row so concurrent place_order calls serialize cleanly.
    const pRes = await client.query<PreviewSnapshot>(
      `select id, user_id, cart, total, expires_at, used_at
       from previews
       where id = $1 and user_id = $2
       for update`,
      [confirmationId, user.id]
    );
    const preview = pRes.rows[0];
    if (!preview) {
      throw new CommerceError(
        404,
        "INVALID_CONFIRMATION",
        "Confirmation id not found for this user"
      );
    }

    const liveItems = await loadCartRows(user.id, client);

    const { liveTotal } = validatePlaceOrderCheck({
      preview,
      userId: user.id,
      userProfile: user,
      liveItems,
      confirmHighValue: input.confirm_high_value === true,
    });

    const consumed = await client.query(
      `update previews
       set used_at = now()
       where id = $1 and user_id = $2 and used_at is null
       returning id`,
      [confirmationId, user.id]
    );
    if (consumed.rowCount !== 1) {
      throw new CommerceError(
        409,
        "CONFIRMATION_USED",
        "Confirmation id has already been used"
      );
    }

    const cartView = buildCartView(user, liveItems);
    const orderItems: OrderItemSnapshot[] = cartView.items.map((item) => ({
      dish_id: item.dish_id,
      name: item.name,
      restaurant_id: item.restaurant_id,
      restaurant_name: item.restaurant_name,
      price: item.price,
      qty: item.qty,
      line_total: item.line_total,
    }));

    const oRes = await client.query<DbOrderRow>(
      `insert into orders (user_id, items, total, eta_minutes)
       values ($1, $2::jsonb, $3, $4)
       returning id, user_id, items, total, eta_minutes, created_at, cancelled_at`,
      [user.id, JSON.stringify(orderItems), liveTotal, cartView.eta_minutes ?? 20]
    );

    await client.query("delete from cart_items where user_id = $1", [user.id]);

    return formatOrder(oRes.rows[0]);
  });
}

/** Tracks an order belonging to this user with status calculated from timestamps. */
export async function trackOrder(
  user: PublicUser,
  input: { order_id: string }
): Promise<OrderResult> {
  if (!isUuid(input.order_id)) {
    throw new CommerceError(400, "BAD_REQUEST", "A valid order_id UUID is required");
  }
  const { rows } = await query<DbOrderRow>(
    `select id, user_id, items, total, eta_minutes, created_at, cancelled_at
     from orders
     where id = $1 and user_id = $2
     limit 1`,
    [input.order_id.trim(), user.id]
  );
  if (!rows[0]) {
    throw new CommerceError(404, "NOT_FOUND", "Order not found");
  }
  return formatOrder(rows[0]);
}

/** Cancels an order belonging to this user if it has not reached OUT_FOR_DELIVERY or DELIVERED. */
export async function cancelOrder(
  user: PublicUser,
  input: { order_id: string }
): Promise<OrderResult> {
  if (!isUuid(input.order_id)) {
    throw new CommerceError(400, "BAD_REQUEST", "A valid order_id UUID is required");
  }

  return withTransaction(async (client) => {
    const { rows } = await client.query<DbOrderRow>(
      `select id, user_id, items, total, eta_minutes, created_at, cancelled_at
       from orders
       where id = $1 and user_id = $2
       for update`,
      [input.order_id.trim(), user.id]
    );
    const existing = rows[0];
    if (!existing) {
      throw new CommerceError(404, "NOT_FOUND", "Order not found");
    }

    const current = calculateOrderStatus(existing);
    if (current.status === "CANCELLED") {
      throw new CommerceError(
        409,
        "ALREADY_CANCELLED",
        "Order is already cancelled"
      );
    }
    if (!current.can_cancel) {
      throw new CommerceError(
        409,
        "CANNOT_CANCEL",
        `Order cannot be cancelled while ${current.status}`
      );
    }

    const updated = await client.query<DbOrderRow>(
      `update orders
       set cancelled_at = now()
       where id = $1 and user_id = $2
       returning id, user_id, items, total, eta_minutes, created_at, cancelled_at`,
      [existing.id, user.id]
    );
    return formatOrder(updated.rows[0]);
  });
}
