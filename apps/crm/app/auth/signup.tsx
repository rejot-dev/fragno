import { Link, redirect } from "react-router";

import type { Route } from "./+types/signup";
import { CredentialsForm } from "./credentials-form";
import { getSessionUser } from "./session.server";

export function meta() {
  return [{ title: "Create an account · CRM" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  if (await getSessionUser(request)) {
    throw redirect("/");
  }
  return null;
}

export default function Signup() {
  return (
    <main className="auth">
      <h1 className="text-2xl font-semibold">Create your CRM account</h1>
      <p className="muted">The first account administers the CRM.</p>
      <CredentialsForm mode="sign-up" returnTo="/" />
      <p className="muted">
        Have an account? <Link to="/login">Sign in</Link>
      </p>
    </main>
  );
}
