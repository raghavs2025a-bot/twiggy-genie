import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { previewOrder } from "@/lib/commerce";
import { handleCommerceError } from "@/lib/http";

export async function POST(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const preview = await previewOrder(user);
    return NextResponse.json(preview);
  } catch (err) {
    return handleCommerceError(err);
  }
}
