import { Link, redirect } from "react-router";

import type { Route } from "./+types/login";
import { CredentialsForm } from "./credentials-form";
import { getSessionUser, safeReturnTo } from "./session.server";

export function meta() {
  return [{ title: "Sign in · CRM" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const returnTo = safeReturnTo(new URL(request.url).searchParams.get("returnTo"));
  if (await getSessionUser(request)) {
    throw redirect(returnTo);
  }
  return { returnTo };
}

export default function Login({ loaderData }: Route.ComponentProps) {
  return (
    <main className="auth">
      <h1 className="text-2xl font-semibold">Sign in to the CRM</h1>
      <CredentialsForm mode="sign-in" returnTo={loaderData.returnTo} />
      <p className="muted">
        New here? <Link to="/signup">Create an account</Link>
      </p>
    </main>
  );
}
