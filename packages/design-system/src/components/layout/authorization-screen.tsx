import type { ReactNode } from "react";

import { LandingHeader } from "./landing-header";
import { Surface } from "./surface";

/** Shared approval presentation; callers own grant validation and protocol-specific forms. */
export function AuthorizationScreen({
  title,
  description,
  eyebrow,
  children,
}: {
  title: string;
  description: string;
  eyebrow: string;
  children: ReactNode;
}) {
  return (
    <div
      data-backoffice-root
      className="relative isolate flex min-h-screen flex-col bg-[var(--bo-bg)] text-[var(--bo-fg)]"
    >
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(0deg,rgba(var(--bo-overlay),0.96),rgba(var(--bo-overlay),0.96)),linear-gradient(90deg,rgba(var(--bo-grid),0.45)_1px,transparent_1px),linear-gradient(0deg,rgba(var(--bo-grid),0.45)_1px,transparent_1px)] bg-[size:100%_100%,28px_28px,28px_28px]" />
      <LandingHeader startsOverDark={false} nav="back-home" />
      <div className="mx-auto flex w-full max-w-5xl flex-1 items-center justify-center px-space-150 py-space-300">
        <div className="w-full max-w-md">
          <h1 className="sr-only">{title}</h1>
          {/* Stands out like the landing page's preview screen. */}
          <Surface variant="screen" element="section" className="p-space-150">
            <div className="space-y-space-100 border-b border-[color:var(--bo-border)] pb-space-100">
              <p className="text-xs font-semibold text-[var(--bo-muted-2)]">{eyebrow}</p>
              <h2 className="text-xl font-semibold text-[var(--bo-fg)]">{title}</h2>
              <p className="text-sm text-[var(--bo-muted)]">{description}</p>
            </div>
            <div className="mt-space-100 space-y-space-100">{children}</div>
          </Surface>
        </div>
      </div>
    </div>
  );
}
