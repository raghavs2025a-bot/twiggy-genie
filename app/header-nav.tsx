import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { HeaderLogoutButton } from "./logout-button";

export async function HeaderNav() {
  const user = await getCurrentUser();

  if (user) {
    return (
      <nav className="flex items-center gap-3 text-sm font-medium text-stone-600">
        <Link
          href="/genie"
          className="rounded-lg bg-orange-500 px-3 py-1.5 text-white hover:bg-orange-600"
        >
          Genie
        </Link>
        <Link href="/profile" className="hover:text-stone-900">
          Profile
        </Link>
        <HeaderLogoutButton />
      </nav>
    );
  }

  return (
    <nav className="flex items-center gap-4 text-sm font-medium text-stone-600">
      <Link href="/login" className="hover:text-stone-900">
        Log in
      </Link>
      <Link
        href="/signup"
        className="rounded-lg bg-orange-500 px-3 py-1.5 text-white hover:bg-orange-600"
      >
        Sign up
      </Link>
    </nav>
  );
}
