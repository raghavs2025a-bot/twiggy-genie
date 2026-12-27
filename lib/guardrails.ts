// Call this at add_to_cart, preview_order AND place_order.
export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type Profile = { diet: Diet; allergens: string[] };
export type Dish = { veg_type: "veg" | "egg" | "nonveg"; jain_friendly: boolean; allergens: string[] };

const dietAllows: Record<Diet, (d: Dish) => boolean> = {
  veg: (d) => d.veg_type === "veg",
  jain: (d) => d.veg_type === "veg" && d.jain_friendly,
  eggetarian: (d) => d.veg_type !== "nonveg",
  nonveg: () => true,
};

/** Returns why the dish is blocked, or null if it is allowed. */
export function blockReason(user: Profile, dish: Dish, restaurant: { is_open: boolean }): string | null {
  if (!restaurant.is_open) return "Restaurant is closed";
  if (!dietAllows[user.diet](dish)) return `Not suitable for a ${user.diet} diet`;
  const hit = dish.allergens.filter((a) => user.allergens.includes(a));
  return hit.length ? `Contains allergen: ${hit.join(", ")}` : null;
}

export const CONFIRM_ABOVE = 2000; // rupees: ask a second time
