import { SignupForm } from "./signup-form";

export default function SignupPage() {
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-stone-900">
          Create your account
        </h1>
        <p className="mt-1 text-sm text-stone-600">
          Set your dietary preferences and allergens once — Twiggy Genie checks
          every item against them.
        </p>
      </div>
      <SignupForm />
    </div>
  );
}
