import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { getMenu } from "@/lib/commerce";
import { handleCommerceError } from "@/lib/http";

function toOptionalNumber(value: string | null): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/restaurants/[id]/menu">
) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx.params;
  const sp = request.nextUrl.searchParams;
  try {
    const menu = await getMenu(user, {
      restaurant_id: id,
      query: sp.get("q") ?? sp.get("query") ?? undefined,
      veg_only: sp.get("veg") === "true" || sp.get("veg_only") === "true",
      jain_only: sp.get("jain") === "true" || sp.get("jain_only") === "true",
      max_price: toOptionalNumber(sp.get("max_price")),
      max_spice: toOptionalNumber(sp.get("max_spice")),
      safe_only: sp.get("safe_only") === "true",
    });
    return NextResponse.json(menu);
  } catch (err) {
    return handleCommerceError(err);
  }
}
