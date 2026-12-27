import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { clearSessionCookie, deleteApiToken } from "@/lib/auth";
import { SESSION_COOKIE_NAME } from "@/lib/constants";

export async function POST() {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (rawToken) {
    await deleteApiToken(rawToken);
  }
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
}
