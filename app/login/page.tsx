import { LoginForm } from "./login-form";

export default function LoginPage() {
  return (
    <div className="mx-auto max-w-md space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-stone-900">
          Log in
        </h1>
        <p className="mt-1 text-sm text-stone-600">
          Welcome back to Twiggy Genie.
        </p>
      </div>
      <LoginForm />
    </div>
  );
}
