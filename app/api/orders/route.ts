import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { placeOrder } from "@/lib/commerce";
import { handleCommerceError, readJsonObject } from "@/lib/http";

export async function POST(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  try {
    const order = await placeOrder(user, {
      confirmation_id:
        typeof body.confirmation_id === "string" ? body.confirmation_id : "",
      confirm_high_value: body.confirm_high_value === true,
    });
    return NextResponse.json({ order }, { status: 201 });
  } catch (err) {
    return handleCommerceError(err);
  }
}
