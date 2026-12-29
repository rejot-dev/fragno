import type { ReactNode } from "react";
import { Link } from "react-router";

import { Icon, type IconName } from "../icon";
import { backofficePageColumnClassName } from "../navigation/tab-header";

/** What a warning banner offers to do about it: act in place, or go elsewhere. */
type WarningBannerAction =
  | { kind: "button"; label: string; icon: IconName | null; onClick: () => void }
  | { kind: "link"; label: string; icon: IconName | null; to: string };

const actionClassName =
  "inline-flex shrink-0 items-center gap-space-050 font-semibold underline-offset-2 hover:underline";

/**
 * A warning about the whole page, across the top of it, above its tabs. It has no border: banners
 * stack, and each is a band of its own tint.
 */
export function WarningBanner({
  children,
  action,
}: {
  /** The warning, its gist first in `font-semibold`. */
  children: ReactNode;
  action: WarningBannerAction;
}) {
  const content = (
    <>
      {action.icon === null ? null : <Icon name={action.icon} className="size-3.5" />}
      {action.label}
    </>
  );
  return (
    <aside role="status" data-tone="waiting" className="bo-status-tone bo-status-surface">
      {/* Shares the page column, so the warning starts where the page's tabs do. */}
      <div
        className={`${backofficePageColumnClassName} flex flex-wrap items-center gap-x-space-150 gap-y-space-050 px-pane py-space-100 text-xs leading-5`}
      >
        {/* In the tone's colour, as the action is, so the banner reads as one tinted band. */}
        <p className="min-w-0 flex-1">{children}</p>
        {action.kind === "button" ? (
          <button type="button" onClick={action.onClick} className={actionClassName}>
            {content}
          </button>
        ) : (
          <Link to={action.to} className={actionClassName}>
            {content}
          </Link>
        )}
      </div>
    </aside>
  );
}
