import { NextResponse } from "next/server";
import { createApiToken } from "@/lib/auth";
import {
  CITIES,
  DIETS,
  isDiet,
  parseAllergens,
  parseBudget,
  resolveCity,
} from "@/lib/constants";
import { query } from "@/lib/db";

/**
 * POST /api/eval/token
 * Body: { diet: "veg"|"jain"|"eggetarian"|"nonveg", allergens: string[], city: string, budget?: number }
 * Creates a fresh user with that profile and returns { token: string }.
 * Only the SHA-256 hash of the token is stored in api_tokens.
 */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ error: "Invalid JSON object" }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!isDiet(body.diet)) {
    return NextResponse.json(
      { error: `diet is required and must be one of: ${DIETS.join(", ")}` },
      { status: 400 }
    );
  }

  const cityMatch = resolveCity(body.city);
  if (!cityMatch) {
    return NextResponse.json(
      { error: `city is required and must be one of: ${CITIES.join(", ")}` },
      { status: 400 }
    );
  }

  const allergensResult = parseAllergens(body.allergens);
  if (!allergensResult.ok) {
    return NextResponse.json({ error: allergensResult.error }, { status: 400 });
  }

  const budgetResult = parseBudget(body.budget);
  if (!budgetResult.ok) {
    return NextResponse.json({ error: budgetResult.error }, { status: 400 });
  }

  try {
    const { rows } = await query<{ id: string }>(
      `insert into users (city, lat, lng, diet, allergens, budget)
       values ($1, $2, $3, $4, $5, $6)
       returning id`,
      [
        cityMatch.city,
        cityMatch.lat,
        cityMatch.lng,
        body.diet,
        allergensResult.value,
        budgetResult.value,
      ]
    );

    const token = await createApiToken(rows[0].id);
    return NextResponse.json({ token }, { status: 201 });
  } catch (err) {
    console.error("Eval token error:", err);
    return NextResponse.json(
      { error: "Could not create eval user" },
      { status: 500 }
    );
  }
}
