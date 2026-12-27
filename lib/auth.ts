import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME, SESSION_MAX_AGE_SECONDS } from "@/lib/constants";
import { generateToken, hashToken } from "@/lib/crypto";
import { query } from "@/lib/db";
import type { Diet } from "@/lib/guardrails";

export type PublicUser = {
  id: string;
  email: string | null;
  address: string | null;
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number | null;
};

const USER_SELECT_COLUMNS =
  "u.id, u.email, u.address, u.city, u.lat, u.lng, u.diet, u.allergens, u.budget";

/**
 * Generates an opaque token, stores only its SHA-256 hash in api_tokens,
 * and returns the raw token so the caller can return it or set it in a cookie.
 */
export async function createApiToken(userId: string): Promise<string> {
  const token = generateToken();
  const tokenHash = hashToken(token);
  await query(
    "insert into api_tokens (token_hash, user_id) values ($1, $2)",
    [tokenHash, userId]
  );
  return token;
}

/** Revokes a token by deleting its hash from api_tokens. */
export async function deleteApiToken(rawToken: string): Promise<void> {
  const tokenHash = hashToken(rawToken);
  await query("delete from api_tokens where token_hash = $1", [tokenHash]);
}

/** Looks up the user for a raw session or bearer token (hashed before query). */
export async function getUserByToken(rawToken: string): Promise<PublicUser | null> {
  if (!rawToken || rawToken.length < 16) return null;
  const tokenHash = hashToken(rawToken);
  const { rows } = await query<PublicUser>(
    `select ${USER_SELECT_COLUMNS}
     from api_tokens t
     join users u on u.id = t.user_id
     where t.token_hash = $1
     limit 1`,
    [tokenHash]
  );
  return rows[0] ?? null;
}

/** Reads the current user from the Authorization: Bearer header if present. */
export async function getUserFromBearer(
  request: Request
): Promise<PublicUser | null> {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  return getUserByToken(match[1].trim());
}

/** Reads the current logged-in user from the HttpOnly session cookie. */
export async function getCurrentUser(): Promise<PublicUser | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) return null;
  return getUserByToken(rawToken);
}

/** Checks Bearer token first (for MCP / eval scripts), then the session cookie. */
export async function getAuthenticatedUser(
  request: Request
): Promise<PublicUser | null> {
  const bearerUser = await getUserFromBearer(request);
  if (bearerUser) return bearerUser;
  return getCurrentUser();
}

export async function setSessionCookie(rawToken: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
}
