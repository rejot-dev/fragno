import type { ReactNode } from "react";

import { LeywayMark } from "../brand/leyway-mark";

/** Whether the page is missing, which is no failure, or something failed loading it. */
export type ErrorPageTone = "missing" | "failed";

// The mark's planes in three steps of one color, mixed with the page so they stay opaque where they
// overlap: a missing page fades it to the muted gray, a failure turns it the failure red.
const MARK_CLASS_NAMES: Record<ErrorPageTone, string> = {
  missing:
    "[--leyway-mark-back:color-mix(in_srgb,var(--bo-muted-2)_35%,var(--bo-bg))] [--leyway-mark-front:color-mix(in_srgb,var(--bo-muted-2)_70%,var(--bo-bg))] [--leyway-mark-ground:var(--bo-muted-2)]",
  failed:
    "[--leyway-mark-back:color-mix(in_srgb,var(--bo-failed)_45%,var(--bo-bg))] [--leyway-mark-front:var(--bo-failed)] [--leyway-mark-ground:color-mix(in_srgb,var(--bo-failed)_75%,var(--bo-bg))]",
};

/**
 * A page that could not be shown, in place of its content: the mark, what happened and
 * what to do next, centred and unboxed in the page as an EmptyState is. `code` names the failure,
 * such as an HTTP status, or null; `details` is what a developer needs, such as a stack, shown
 * folded open under it, or null to show nothing.
 */
export function ErrorPage({
  tone,
  code,
  title,
  description,
  actions,
  details,
}: {
  tone: ErrorPageTone;
  code: string | null;
  title: string;
  description: string;
  actions: ReactNode;
  details: string | null;
}) {
  return (
    <section
      role={tone === "failed" ? "alert" : "status"}
      className="mx-auto flex w-full max-w-xl flex-col items-center py-section text-center"
    >
      <LeywayMark className={`h-[28px] w-auto ${MARK_CLASS_NAMES[tone]}`} />
      {code === null ? null : (
        <p className="mt-space-300 text-xs font-semibold text-[var(--bo-muted-2)] tabular-nums">
          {code}
        </p>
      )}
      <h1
        className={`${code === null ? "mt-space-300" : "mt-space-050"} text-2xl font-semibold tracking-[-0.02em] text-balance text-[var(--bo-fg)]`}
      >
        {title}
      </h1>
      <p className="mt-space-100 max-w-md text-sm leading-6 text-pretty text-[var(--bo-muted)]">
        {description}
      </p>
      <div className="mt-space-300 flex flex-wrap justify-center gap-gutter">{actions}</div>
      {details === null ? null : (
        <details className="mt-space-600 w-full text-left" open>
          <summary className="cursor-pointer text-xs font-medium text-[var(--bo-muted)]">
            Error details
          </summary>
          <pre className="backoffice-scroll mt-space-100 max-h-[50vh] overflow-auto rounded-[4px] border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-150 text-xs whitespace-pre-wrap text-[var(--bo-fg)]">
            {details}
          </pre>
        </details>
      )}
    </section>
  );
}
