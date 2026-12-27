import type { Diet } from "@/lib/guardrails";

export const SESSION_COOKIE_NAME = "twiggy_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

export const DIETS: readonly Diet[] = ["veg", "jain", "eggetarian", "nonveg"];

export const DIET_LABELS: Record<Diet, string> = {
  veg: "Vegetarian",
  jain: "Jain",
  eggetarian: "Eggetarian",
  nonveg: "Non-veg",
};

export const ALLERGENS = [
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
] as const;

export type Allergen = (typeof ALLERGENS)[number];

export const ALLERGEN_LABELS: Record<Allergen, string> = {
  dairy: "Dairy",
  gluten: "Gluten",
  soy: "Soy",
  peanut: "Peanut",
  tree_nut: "Tree nut",
  egg: "Egg",
  shellfish: "Shellfish",
};

// Mean lat/lng computed from data/restaurants.json (20 restaurants per city).
export const CITY_CENTERS = {
  Bengaluru: { lat: 12.968, lng: 77.5871 },
  Mumbai: { lat: 19.059, lng: 72.8782 },
  Delhi: { lat: 28.6225, lng: 77.2146 },
  Hyderabad: { lat: 17.3892, lng: 78.4804 },
  Pune: { lat: 18.5116, lng: 73.8745 },
  Chennai: { lat: 13.0689, lng: 80.2747 },
} as const;

export type CityName = keyof typeof CITY_CENTERS;
export const CITIES = Object.keys(CITY_CENTERS) as CityName[];

const CITY_ALIASES: Record<string, CityName> = {
  bengaluru: "Bengaluru",
  bangalore: "Bengaluru",
  mumbai: "Mumbai",
  bombay: "Mumbai",
  delhi: "Delhi",
  "new delhi": "Delhi",
  hyderabad: "Hyderabad",
  pune: "Pune",
  chennai: "Chennai",
  madras: "Chennai",
};

export function resolveCity(
  input: unknown
): { city: CityName; lat: number; lng: number } | null {
  if (typeof input !== "string") return null;
  const key = input.trim().toLowerCase();
  const city = CITY_ALIASES[key];
  if (!city) return null;
  const coords = CITY_CENTERS[city];
  return { city, lat: coords.lat, lng: coords.lng };
}

export function isDiet(value: unknown): value is Diet {
  return typeof value === "string" && (DIETS as readonly string[]).includes(value);
}

const ALLERGEN_SET = new Set<string>(ALLERGENS);

export function parseAllergens(
  input: unknown
): { ok: true; value: Allergen[] } | { ok: false; error: string } {
  if (input === undefined || input === null) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(input)) {
    return { ok: false, error: "allergens must be an array of strings" };
  }
  const normalized = new Set<Allergen>();
  for (const item of input) {
    if (typeof item !== "string") {
      return { ok: false, error: "Each allergen must be a string" };
    }
    const clean = item.trim().toLowerCase();
    if (!clean) continue;
    if (!ALLERGEN_SET.has(clean)) {
      return {
        ok: false,
        error: `Unknown allergen "${item}". Allowed: ${ALLERGENS.join(", ")}`,
      };
    }
    normalized.add(clean as Allergen);
  }
  return { ok: true, value: Array.from(normalized) };
}

export function parseBudget(
  input: unknown
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (input === undefined || input === null || input === "") {
    return { ok: true, value: null };
  }
  const num = typeof input === "string" ? Number(input) : input;
  if (typeof num !== "number" || !Number.isFinite(num) || num <= 0) {
    return { ok: false, error: "budget must be a positive number" };
  }
  return { ok: true, value: Math.round(num) };
}
