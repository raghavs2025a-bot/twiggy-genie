import Link from "next/link";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth";
import { DIET_LABELS } from "@/lib/constants";

async function AccountStatus() {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-6">
        <h2 className="text-base font-semibold text-stone-900">Get started</h2>
        <p className="mt-1 text-sm text-stone-600">
          Create an account to save your delivery address, diet, allergens, and
          default budget.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link
            href="/signup"
            className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600"
          >
            Create account
          </Link>
          <Link
            href="/login"
            className="rounded-lg border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
          >
            Log in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-6">
      <h2 className="text-base font-semibold text-stone-900">
        Signed in as {user.email ?? "eval user"}
      </h2>
      <p className="mt-1 text-sm text-stone-700">
        City: <strong>{user.city}</strong> · Diet:{" "}
        <strong>{DIET_LABELS[user.diet]}</strong> · Allergens:{" "}
        <strong>
          {user.allergens.length > 0 ? user.allergens.join(", ") : "none"}
        </strong>
        {user.budget !== null ? (
          <>
            {" "}
            · Budget: <strong>₹{user.budget}</strong>
          </>
        ) : null}
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Link
          href="/genie"
          className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600"
        >
          Open Genie chat
        </Link>
        <Link
          href="/profile"
          className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800"
        >
          Manage profile
        </Link>
      </div>
    </div>
  );
}

export default function Home() {
  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <p className="text-sm font-semibold uppercase tracking-wide text-orange-600">
          Twiggy Genie
        </p>
        <h1 className="text-3xl font-bold tracking-tight text-stone-900 sm:text-4xl">
          Dietary-safe food ordering, built with guardrails
        </h1>
        <p className="max-w-2xl text-base text-stone-600">
          Every cart and order belongs to your profile so diet rules, allergens,
          and budgets are enforced in code before anything is ordered.
        </p>
      </section>

      <Suspense
        fallback={
          <div className="rounded-2xl border border-stone-200 bg-white p-6 text-sm text-stone-500">
            Checking session…
          </div>
        }
      >
        <AccountStatus />
      </Suspense>
    </div>
  );
}
