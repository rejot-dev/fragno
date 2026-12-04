import { ButtonLink } from "@fragno-private/design-system/controls/button";
import { Icon } from "@fragno-private/design-system/icon";
import { Link, Outlet } from "react-router";

import { getSessionUser } from "../auth/session.server";
import type { Route } from "./+types/layout";

export async function loader({ request }: Route.LoaderArgs) {
  return { user: await getSessionUser(request) };
}

export function headers() {
  return { "Cache-Control": "private, no-store" };
}

export default function PublicLayout({ loaderData }: Route.ComponentProps) {
  return (
    <div className="public-layout">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="public-header">
        <Link className="brand" to="/">
          <Icon name="book-open" className="size-6" />
          Bookkeeping
        </Link>
        <nav aria-label="Main navigation" className="flex items-center gap-space-100">
          {loaderData.user ? (
            <>
              <ButtonLink variant="ghost" to="/account">
                Account
              </ButtonLink>
              <ButtonLink variant="solid" to="/start">
                Open Bookkeeping
              </ButtonLink>
            </>
          ) : (
            <ButtonLink variant="solid" to="/login">
              Get started
            </ButtonLink>
          )}
        </nav>
      </header>
      <main id="main-content" className="public-content">
        <Outlet context={{ user: loaderData.user }} />
      </main>
      <footer className="public-footer">
        <span>Bookkeeping</span>
        <span>A little more order. A little less overhead.</span>
      </footer>
    </div>
  );
}
