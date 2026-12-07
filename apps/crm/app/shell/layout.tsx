import { Button, ButtonLink } from "@fragno-private/design-system/controls/button";
import { Link, Outlet, useNavigate } from "react-router";

import { authClient } from "../auth/auth-client";
import { requireUser } from "../auth/session.server";
import type { Route } from "./+types/layout";

export async function loader({ request }: Route.LoaderArgs) {
  const user = await requireUser(request);
  return { user };
}

export default function Shell({ loaderData }: Route.ComponentProps) {
  const navigate = useNavigate();
  const { user } = loaderData;
  return (
    <>
      <header className="header">
        <Link to="/" className="brand">
          CRM
        </Link>
        <nav aria-label="CRM">
          <ButtonLink variant="ghost" to="/">
            Contacts
          </ButtonLink>
          {user.role === "admin" && (
            <ButtonLink variant="ghost" to="/settings/leyway">
              Leyway
            </ButtonLink>
          )}
        </nav>
        <span className="muted">{user.name}</span>
        <Button
          variant="secondary"
          onClick={() => {
            void authClient.signOut().then(() => navigate("/login"));
          }}
        >
          Sign out
        </Button>
      </header>
      <Outlet />
    </>
  );
}
