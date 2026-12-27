"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { PublicUser } from "@/lib/auth";
import {
  ALLERGEN_LABELS,
  ALLERGENS,
  CITIES,
  DIET_LABELS,
  DIETS,
  type Allergen,
  type CityName,
} from "@/lib/constants";
import type { Diet } from "@/lib/guardrails";

export function ProfileForm({ initialUser }: { initialUser: PublicUser }) {
  const router = useRouter();
  const [user, setUser] = useState<PublicUser>(initialUser);
  const [city, setCity] = useState<CityName>(
    CITIES.includes(initialUser.city as CityName)
      ? (initialUser.city as CityName)
      : "Bengaluru"
  );
  const [address, setAddress] = useState(initialUser.address ?? "");
  const [diet, setDiet] = useState<Diet>(initialUser.diet);
  const [allergens, setAllergens] = useState<string[]>(initialUser.allergens);
  const [budget, setBudget] = useState(
    initialUser.budget !== null ? String(initialUser.budget) : ""
  );
  const [saving, setSaving] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  function toggleAllergen(item: Allergen) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  }

  async function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSavedMessage(null);
    setSaving(true);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          city,
          address: address.trim() || null,
          diet,
          allergens,
          budget: budget.trim() === "" ? null : Number(budget),
        }),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error ?? "Could not save profile");
        return;
      }
      setUser(data.user);
      setSavedMessage("Profile saved.");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white p-5">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
            Account
          </p>
          <p className="text-sm font-semibold text-stone-900">
            {user.email ?? "Eval user"}
          </p>
          <p className="mt-0.5 text-xs text-stone-500">
            Delivery centre: {user.city} ({user.lat.toFixed(4)},{" "}
            {user.lng.toFixed(4)})
          </p>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          disabled={loggingOut}
          className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-60"
        >
          {loggingOut ? "Logging out…" : "Log out"}
        </button>
      </div>

      <form
        onSubmit={handleSave}
        className="space-y-5 rounded-2xl border border-stone-200 bg-white p-6 shadow-sm"
      >
        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          >
            {error}
          </div>
        )}
        {savedMessage && (
          <div
            role="status"
            className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700"
          >
            {savedMessage}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-sm font-medium text-stone-700">City</span>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value as CityName)}
              className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-sm font-medium text-stone-700">
              Default budget (₹)
            </span>
            <input
              type="number"
              min={1}
              step={1}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              placeholder="No default limit"
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-sm font-medium text-stone-700">
            Delivery address
          </span>
          <input
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Flat / street / landmark"
            className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
          />
        </label>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-stone-700">Diet</legend>
          <div className="flex flex-wrap gap-2">
            {DIETS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDiet(d)}
                className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition ${
                  diet === d
                    ? "border-orange-500 bg-orange-50 text-orange-700"
                    : "border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
                }`}
              >
                {DIET_LABELS[d]}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-stone-700">
            Allergens to block
          </legend>
          <div className="flex flex-wrap gap-2">
            {ALLERGENS.map((a) => {
              const checked = allergens.includes(a);
              return (
                <label
                  key={a}
                  className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition ${
                    checked
                      ? "border-red-400 bg-red-50 text-red-700"
                      : "border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleAllergen(a)}
                    className="accent-red-600"
                  />
                  {ALLERGEN_LABELS[a]}
                </label>
              );
            })}
          </div>
        </fieldset>

        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-orange-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
        >
          {saving ? "Saving…" : "Save profile"}
        </button>
      </form>
    </div>
  );
}
