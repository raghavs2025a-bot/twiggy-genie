import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth";
import { ProfileForm } from "./profile-form";

async function ProfileLoader() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }
  return <ProfileForm initialUser={user} />;
}

export default function ProfilePage() {
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-stone-900">
          Your profile
        </h1>
        <p className="mt-1 text-sm text-stone-600">
          These settings apply to your carts, orders, and Genie guardrails.
        </p>
      </div>
      <Suspense
        fallback={
          <div className="rounded-2xl border border-stone-200 bg-white p-6 text-sm text-stone-500">
            Loading profile…
          </div>
        }
      >
        <ProfileLoader />
      </Suspense>
    </div>
  );
}
