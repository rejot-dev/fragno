import { ButtonLink } from "@fragno-private/design-system/controls/button";
import { Icon } from "@fragno-private/design-system/icon";
import { useOutletContext } from "react-router";

import type { SessionUser } from "../../workers/auth/auth";

export function meta() {
  return [{ title: "Bookkeeping · A clearer place for your books" }];
}

export default function Home() {
  const { user } = useOutletContext<{ user: SessionUser | null }>();
  return (
    <div className="frontpage">
      <section className="frontpage-hero">
        <div>
          <h1>Make room for clearer books.</h1>
          <p className="hero-description">
            A quiet workspace where your accounting firm keeps your books, and you see them too.
            Your firm invites you; sign in to open them.
          </p>
          <div className="flex flex-wrap items-center gap-space-100">
            <ButtonLink variant="solid" to={user ? "/start" : "/login"}>
              {user ? "Open Bookkeeping" : "Get started"}
            </ButtonLink>
          </div>
          <p className="hero-note">No password needed: we email you a code to sign in.</p>
        </div>
        <div className="workspace-preview">
          <div className="flex items-center justify-between border-b border-[var(--bo-border)] pb-space-150">
            <span className="flex items-center gap-space-100 text-sm font-semibold">
              <Icon name="book-open" className="size-5 text-[var(--bo-accent)]" />
              Bookkeeping
            </span>
            <span className="text-xs text-[var(--bo-muted)]">A clean start</span>
          </div>
          <div className="preview-book" aria-hidden="true">
            <Icon name="book-open" className="size-16" strokeWidth={1.25} />
          </div>
          <h2 className="text-xl font-semibold">One workspace. Less noise.</h2>
          <p className="mt-space-100 text-sm leading-relaxed text-[var(--bo-muted)]">
            Your account is the first step. Bookkeeping tools are on the way.
          </p>
          <div className="mt-space-200 flex items-center gap-space-100 border-t border-[var(--bo-border)] pt-space-150 text-xs text-[var(--bo-muted)]">
            <Icon name="lock" className="size-4" />
            Your workspace starts with a secure sign-in.
          </div>
        </div>
      </section>
      <section className="frontpage-details" aria-label="Getting started">
        <div>
          <Icon name="user-check" className="mb-space-150 size-5 text-[var(--bo-accent)]" />
          <h2 className="text-base font-semibold">Your own workspace</h2>
          <p>Your firm sets up a place for your books and invites you to it.</p>
        </div>
        <div>
          <Icon name="log-in" className="mb-space-150 size-5 text-[var(--bo-accent)]" />
          <h2 className="text-base font-semibold">No passwords</h2>
          <p>Enter your email and we send you a code. Your account is ready in a minute.</p>
        </div>
        <div>
          <Icon name="book" className="mb-space-150 size-5 text-[var(--bo-accent)]" />
          <h2 className="text-base font-semibold">Built from a clean slate</h2>
          <p>This is an early workspace. Transactions and reports are coming later.</p>
        </div>
      </section>
    </div>
  );
}
