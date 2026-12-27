import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { addToCart, clearCart, updateCartItem, viewCart } from "@/lib/commerce";
import { handleCommerceError, readJsonObject } from "@/lib/http";

export async function GET(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const cart = await viewCart(user);
    return NextResponse.json({ cart });
  } catch (err) {
    return handleCommerceError(err);
  }
}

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
    const cart = await addToCart(user, {
      dish_id: typeof body.dish_id === "string" ? body.dish_id : "",
      qty: body.qty === undefined ? undefined : Number(body.qty),
      replace_cart: body.replace_cart === true,
    });
    return NextResponse.json({ cart });
  } catch (err) {
    return handleCommerceError(err);
  }
}

export async function PATCH(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  try {
    const cart = await updateCartItem(user, {
      dish_id: typeof body.dish_id === "string" ? body.dish_id : "",
      qty: Number(body.qty),
    });
    return NextResponse.json({ cart });
  } catch (err) {
    return handleCommerceError(err);
  }
}

export async function DELETE(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const cart = await clearCart(user);
    return NextResponse.json({ cart });
  } catch (err) {
    return handleCommerceError(err);
  }
}
