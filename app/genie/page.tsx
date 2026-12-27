import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth";
import { viewCart } from "@/lib/commerce";
import { GenieChat } from "./genie-chat";

async function GenieLoader() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }
  const initialCart = await viewCart(user);
  return <GenieChat user={user} initialCart={initialCart} />;
}

export default function GeniePage() {
  return (
    <Suspense
      fallback={
        <div className="rounded-2xl border border-stone-200 bg-white p-6 text-sm text-stone-500">
          Loading Genie…
        </div>
      }
    >
      <GenieLoader />
    </Suspense>
  );
}
