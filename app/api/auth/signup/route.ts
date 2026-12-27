import { NextResponse } from "next/server";
import { createApiToken, setSessionCookie, type PublicUser } from "@/lib/auth";
import {
  DIETS,
  isDiet,
  parseAllergens,
  parseBudget,
  resolveCity,
} from "@/lib/constants";
import { hashPassword } from "@/lib/crypto";
import { query } from "@/lib/db";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!EMAIL_REGEX.test(email)) {
    return NextResponse.json(
      { error: "Please enter a valid email address" },
      { status: 400 }
    );
  }

  const password = typeof body.password === "string" ? body.password : "";
  if (password.length < 8) {
    return NextResponse.json(
      { error: "Password must be at least 8 characters long" },
      { status: 400 }
    );
  }

  const cityMatch = resolveCity(body.city);
  if (!cityMatch) {
    return NextResponse.json(
      { error: "Please choose a supported city (Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai)" },
      { status: 400 }
    );
  }

  const dietInput = body.diet ?? "veg";
  if (!isDiet(dietInput)) {
    return NextResponse.json(
      { error: `Invalid diet. Allowed: ${DIETS.join(", ")}` },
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

  const address =
    typeof body.address === "string" && body.address.trim().length > 0
      ? body.address.trim()
      : null;

  const passwordHash = hashPassword(password);

  let user: PublicUser;
  try {
    const { rows } = await query<PublicUser>(
      `insert into users (email, password_hash, address, city, lat, lng, diet, allergens, budget)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       returning id, email, address, city, lat, lng, diet, allergens, budget`,
      [
        email,
        passwordHash,
        address,
        cityMatch.city,
        cityMatch.lat,
        cityMatch.lng,
        dietInput,
        allergensResult.value,
        budgetResult.value,
      ]
    );
    user = rows[0];
  } catch (err: unknown) {
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? String((err as { code: unknown }).code)
        : "";
    if (code === "23505") {
      return NextResponse.json(
        { error: "An account with that email already exists" },
        { status: 409 }
      );
    }
    console.error("Signup error:", err);
    return NextResponse.json(
      { error: "Could not create account" },
      { status: 500 }
    );
  }

  const rawToken = await createApiToken(user.id);
  await setSessionCookie(rawToken);

  return NextResponse.json({ user }, { status: 201 });
}
