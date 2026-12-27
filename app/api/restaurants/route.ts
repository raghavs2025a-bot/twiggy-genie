import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { searchRestaurants } from "@/lib/commerce";
import { handleCommerceError } from "@/lib/http";

function toOptionalNumber(value: string | null): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sp = request.nextUrl.searchParams;
  try {
    const restaurants = await searchRestaurants(user, {
      city: sp.get("city") ?? undefined,
      query: sp.get("q") ?? sp.get("query") ?? undefined,
      cuisine: sp.get("cuisine") ?? undefined,
      veg: sp.get("veg") === "true" || sp.get("veg") === "1",
      max_price: toOptionalNumber(sp.get("max_price")),
      price_band: toOptionalNumber(sp.get("price_band")),
      min_rating: toOptionalNumber(sp.get("min_rating")),
      max_eta: toOptionalNumber(sp.get("max_eta")),
      open_only: sp.get("open_only") === "true" || sp.get("open_only") === "1",
      limit: toOptionalNumber(sp.get("limit")),
    });
    return NextResponse.json({ restaurants });
  } catch (err) {
    return handleCommerceError(err);
  }
}
