import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { cancelOrder } from "@/lib/commerce";
import { handleCommerceError } from "@/lib/http";

export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/orders/[id]/cancel">
) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await ctx.params;
  try {
    const order = await cancelOrder(user, { order_id: id });
    return NextResponse.json({ order });
  } catch (err) {
    return handleCommerceError(err);
  }
}
