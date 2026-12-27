import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { trackOrder } from "@/lib/commerce";
import { handleCommerceError } from "@/lib/http";

export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/orders/[id]">
) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await ctx.params;
  try {
    const order = await trackOrder(user, { order_id: id });
    return NextResponse.json({ order });
  } catch (err) {
    return handleCommerceError(err);
  }
}
