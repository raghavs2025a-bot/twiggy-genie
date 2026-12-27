import { NextResponse } from "next/server";
import { CommerceError } from "@/lib/commerce-utils";

export function handleCommerceError(err: unknown) {
  if (err instanceof CommerceError) {
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        ...(err.details ? { details: err.details } : {}),
      },
      { status: err.status }
    );
  }
  console.error("Commerce API error:", err);
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}

export async function readJsonObject(
  request: Request
): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}
