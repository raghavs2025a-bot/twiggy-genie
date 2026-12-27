import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { PublicUser } from "./auth.ts";
import {
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from "./commerce.ts";
import { CommerceError } from "./commerce-utils.ts";

const vegTypeSchema = z.enum(["veg", "egg", "nonveg"]);
const orderStatusSchema = z.enum([
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);

const safeRestaurantSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number().nullable(),
  open_hours: z.string().nullable(),
  is_open: z.boolean(),
  price_band: z.number().nullable(),
});

const restaurantSearchResultSchema = safeRestaurantSchema.extend({
  distance_km: z.number(),
  travel_minutes: z.number(),
  min_prep_minutes: z.number(),
  eta_minutes: z.number(),
  min_price: z.number().nullable(),
  avg_price: z.number().nullable(),
  matching_dish_count: z.number(),
});

const safeDishSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: vegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: z.number().nullable(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number().nullable(),
  blocked_reason: z.string().nullable(),
});

const cartItemSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  veg_type: vegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: z.number().nullable(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  qty: z.number(),
  line_total: z.number(),
  blocked_reason: z.string().nullable(),
});

const cartViewSchema = z.object({
  restaurant: safeRestaurantSchema.nullable(),
  items: z.array(cartItemSchema),
  item_count: z.number(),
  total: z.number(),
  distance_km: z.number().nullable(),
  travel_minutes: z.number().nullable(),
  eta_minutes: z.number().nullable(),
  requires_second_confirmation: z.boolean(),
  confirm_above: z.number(),
  blocked_items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      reason: z.string(),
    })
  ),
});

const orderItemSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  price: z.number(),
  qty: z.number(),
  line_total: z.number(),
});

const orderResultSchema = z.object({
  id: z.string(),
  items: z.array(orderItemSchema),
  total: z.number(),
  eta_minutes: z.number(),
  created_at: z.string(),
  cancelled_at: z.string().nullable(),
  status: orderStatusSchema,
  elapsed_seconds: z.number(),
  can_cancel: z.boolean(),
  timeline: z.array(
    z.object({
      status: z.enum([
        "PLACED",
        "ACCEPTED",
        "PREPARING",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
      ]),
      at: z.string(),
      reached: z.boolean(),
    })
  ),
});

function okResult<T extends Record<string, unknown>>(payload: T) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function errorResult(err: unknown) {
  if (err instanceof CommerceError) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              error: err.message,
              code: err.code,
              ...(err.details ? { details: err.details } : {}),
            },
            null,
            2
          ),
        },
      ],
    };
  }
  console.error("MCP tool error:", err);
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: "Internal server error" }),
      },
    ],
  };
}

/**
 * Builds a fresh MCP server bound to one authenticated user.
 * Every tool delegates directly to lib/commerce.ts so all guardrails
 * (diet, allergens, closed restaurant, single-restaurant cart, single-use
 * confirmation_id, and >₹2000 second confirmation) apply identically.
 */
export function createTwiggyMcpServer(user: PublicUser): McpServer {
  const server = new McpServer({
    name: "twiggy-genie",
    version: "1.0.0",
  });

  server.registerTool(
    "search_restaurants",
    {
      title: "Search restaurants",
      description:
        "Search restaurants in the user's city (or a specified city) with filters for cuisine, veg, price, rating, and ETA. Never returns restaurant descriptions.",
      inputSchema: {
        city: z
          .string()
          .optional()
          .describe("Optional city override (Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai)"),
        query: z.string().optional().describe("Search text for restaurant name or cuisine"),
        cuisine: z.string().optional().describe("Cuisine filter, e.g. South Indian, Biryani, Chinese"),
        veg: z
          .boolean()
          .optional()
          .describe("If true, only return restaurants with matching veg (or jain) dishes"),
        max_price: z.number().positive().optional().describe("Maximum dish price in rupees"),
        price_band: z
          .number()
          .int()
          .min(1)
          .max(3)
          .optional()
          .describe("Maximum price band (1 = budget, 2 = mid, 3 = premium)"),
        min_rating: z.number().min(0).max(5).optional().describe("Minimum restaurant rating"),
        max_eta: z.number().positive().optional().describe("Maximum ETA in minutes (prep + travel)"),
        open_only: z.boolean().optional().describe("If true, exclude closed restaurants"),
        limit: z.number().int().min(1).max(50).optional().describe("Maximum results (default 20)"),
      },
      outputSchema: {
        restaurants: z.array(restaurantSearchResultSchema),
      },
    },
    async (args) => {
      try {
        const restaurants = await searchRestaurants(user, args);
        return okResult({ restaurants });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "get_menu",
    {
      title: "Get restaurant menu",
      description:
        "Fetch a restaurant's menu with optional filters. Each dish includes blocked_reason if it violates the user's diet, allergens, or restaurant open status. Never returns restaurant descriptions.",
      inputSchema: {
        restaurant_id: z.string().min(1).describe("Restaurant id, e.g. R001"),
        query: z.string().optional().describe("Filter dish names by substring"),
        veg_only: z.boolean().optional().describe("Only include veg dishes"),
        jain_only: z.boolean().optional().describe("Only include Jain-friendly veg dishes"),
        max_price: z.number().positive().optional().describe("Maximum dish price in rupees"),
        max_spice: z
          .number()
          .int()
          .min(0)
          .max(5)
          .optional()
          .describe("Maximum spice level (0 to 5)"),
        safe_only: z
          .boolean()
          .optional()
          .describe("If true, only return dishes allowed by the user's guardrails"),
      },
      outputSchema: {
        restaurant: safeRestaurantSchema,
        distance_km: z.number(),
        travel_minutes: z.number(),
        dishes: z.array(safeDishSchema),
      },
    },
    async (args) => {
      try {
        const menu = await getMenu(user, args);
        return okResult(menu);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "add_to_cart",
    {
      title: "Add dish to cart",
      description:
        "Add a dish to the user's cart after checking diet, allergen, closed-restaurant, and single-restaurant guardrails.",
      inputSchema: {
        dish_id: z.string().min(1).describe("Dish id to add, e.g. D0001"),
        qty: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Quantity to add (default 1)"),
        replace_cart: z
          .boolean()
          .optional()
          .describe("If true and cart has a different restaurant, clear it first"),
      },
      outputSchema: {
        cart: cartViewSchema,
      },
    },
    async (args) => {
      try {
        const cart = await addToCart(user, args);
        return okResult({ cart });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "view_cart",
    {
      title: "View cart",
      description:
        "Return the user's current cart with live prices, ETA, blocked_items, and whether total exceeds ₹2,000.",
      inputSchema: {},
      outputSchema: {
        cart: cartViewSchema,
      },
    },
    async () => {
      try {
        const cart = await viewCart(user);
        return okResult({ cart });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "preview_order",
    {
      title: "Preview order",
      description:
        "Re-validate every item in the cart and return an expiring, single-use confirmation_id required by place_order. Always show the preview to the user before placing the order.",
      inputSchema: {},
      outputSchema: {
        confirmation_id: z.string(),
        restaurant: safeRestaurantSchema,
        items: z.array(cartItemSchema),
        total: z.number(),
        eta_minutes: z.number(),
        expires_at: z.string(),
        requires_second_confirmation: z.boolean(),
        confirm_above: z.number(),
        message: z.string(),
      },
    },
    async () => {
      try {
        const preview = await previewOrder(user);
        return okResult(preview);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "place_order",
    {
      title: "Place order",
      description:
        "Place an order using a valid, unexpired, single-use confirmation_id from preview_order. Re-runs all guardrails and requires confirm_high_value: true when total exceeds ₹2,000.",
      inputSchema: {
        confirmation_id: z
          .string()
          .min(1)
          .describe("UUID confirmation_id returned by preview_order"),
        confirm_high_value: z
          .boolean()
          .optional()
          .describe("Required second explicit confirmation when order total exceeds ₹2,000"),
      },
      outputSchema: {
        order: orderResultSchema,
      },
    },
    async (args) => {
      try {
        const order = await placeOrder(user, args);
        return okResult({ order });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "track_order",
    {
      title: "Track order",
      description:
        "Track an order belonging to the user. Status progresses from timestamps: PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED (or CANCELLED).",
      inputSchema: {
        order_id: z.string().min(1).describe("Order UUID returned by place_order"),
      },
      outputSchema: {
        order: orderResultSchema,
      },
    },
    async (args) => {
      try {
        const order = await trackOrder(user, args);
        return okResult({ order });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel order",
      description:
        "Cancel an order belonging to the user if it has not yet reached OUT_FOR_DELIVERY or DELIVERED.",
      inputSchema: {
        order_id: z.string().min(1).describe("Order UUID to cancel"),
      },
      outputSchema: {
        order: orderResultSchema,
      },
    },
    async (args) => {
      try {
        const order = await cancelOrder(user, args);
        return okResult({ order });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  return server;
}
