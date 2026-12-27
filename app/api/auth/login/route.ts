import { NextResponse } from "next/server";
import { createApiToken, setSessionCookie, type PublicUser } from "@/lib/auth";
import { verifyPassword } from "@/lib/crypto";
import { query } from "@/lib/db";

type UserWithHash = PublicUser & { password_hash: string | null };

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
  const password = typeof body.password === "string" ? body.password : "";

  if (!email || !password) {
    return NextResponse.json(
      { error: "Email and password are required" },
      { status: 400 }
    );
  }

  const { rows } = await query<UserWithHash>(
    `select id, email, password_hash, address, city, lat, lng, diet, allergens, budget
     from users
     where lower(email) = $1
     limit 1`,
    [email]
  );

  const row = rows[0];
  if (!row || !verifyPassword(password, row.password_hash)) {
    return NextResponse.json(
      { error: "Invalid email or password" },
      { status: 401 }
    );
  }

  const rawToken = await createApiToken(row.id);
  await setSessionCookie(rawToken);

  const user: PublicUser = {
    id: row.id,
    email: row.email,
    address: row.address,
    city: row.city,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens: row.allergens,
    budget: row.budget,
  };

  return NextResponse.json({ user });
}
