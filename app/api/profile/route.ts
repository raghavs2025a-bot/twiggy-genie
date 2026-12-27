import { NextResponse } from "next/server";
import { getAuthenticatedUser, type PublicUser } from "@/lib/auth";
import {
  DIETS,
  isDiet,
  parseAllergens,
  parseBudget,
  resolveCity,
} from "@/lib/constants";
import { query } from "@/lib/db";

export async function GET(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ user });
}

export async function PATCH(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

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

  let address = user.address;
  if ("address" in body) {
    if (body.address === null || body.address === "") {
      address = null;
    } else if (typeof body.address === "string") {
      address = body.address.trim() || null;
    } else {
      return NextResponse.json(
        { error: "address must be a string or null" },
        { status: 400 }
      );
    }
  }

  let city = user.city;
  let lat = user.lat;
  let lng = user.lng;
  if ("city" in body) {
    const cityMatch = resolveCity(body.city);
    if (!cityMatch) {
      return NextResponse.json(
        { error: "Unsupported city. Choose Bengaluru, Mumbai, Delhi, Hyderabad, Pune, or Chennai" },
        { status: 400 }
      );
    }
    city = cityMatch.city;
    lat = cityMatch.lat;
    lng = cityMatch.lng;
  }

  let diet = user.diet;
  if ("diet" in body) {
    if (!isDiet(body.diet)) {
      return NextResponse.json(
        { error: `Invalid diet. Allowed: ${DIETS.join(", ")}` },
        { status: 400 }
      );
    }
    diet = body.diet;
  }

  let allergens = user.allergens;
  if ("allergens" in body) {
    const result = parseAllergens(body.allergens);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    allergens = result.value;
  }

  let budget = user.budget;
  if ("budget" in body) {
    const result = parseBudget(body.budget);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    budget = result.value;
  }

  const { rows } = await query<PublicUser>(
    `update users
     set address = $1, city = $2, lat = $3, lng = $4, diet = $5, allergens = $6, budget = $7
     where id = $8
     returning id, email, address, city, lat, lng, diet, allergens, budget`,
    [address, city, lat, lng, diet, allergens, budget, user.id]
  );

  return NextResponse.json({ user: rows[0] });
}
