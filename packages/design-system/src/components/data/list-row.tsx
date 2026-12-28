import type { ReactNode } from "react";
import { Link, NavLink } from "react-router";

import { buttonClassName } from "../controls/button";
import type { BackofficeStatusTone } from "../feedback/status-tone";
import { Icon, type IconName } from "../icon";
import { NavigationGlyph, type NavigationIconName } from "../navigation/navigation-item";

/**
 * Rows divided by rules, as a panel lists connections, agents, or what needs attention. Rows can
 * arrive after render, such as a live query's, so a list without rows hides itself by CSS and
 * shows `empty` in its place. Lists that follow one another read as one, divided by a rule too.
 */
export function RowList({ empty, children }: { empty: ReactNode; children: ReactNode }) {
  return (
    <>
      <ul className="divide-y divide-[color:var(--bo-border)] empty:hidden [ul:not(:empty)~&]:border-t [ul:not(:empty)~&]:border-[color:var(--bo-border)]">
        {children}
      </ul>
      {empty === null ? null : (
        <p className="hidden py-space-200 text-sm text-pretty text-[var(--bo-muted)] [ul:empty+&]:block">
          {empty}
        </p>
      )}
    </>
  );
}

const rowClassName =
  "group flex flex-wrap items-center gap-x-space-100 gap-y-space-050 py-space-100";

/**
 * What an expandable row shows below itself once opened, the toggle that opens it, and whether
 * it starts open, as a form that asks for an answer does.
 */
export type ListRowExpansion = {
  label: string;
  /** Shown before the toggle's label, such as a form's for a row that opens to a form. */
  icon: IconName | null;
  content: ReactNode;
  initiallyOpen: boolean;
};

/**
 * One row of a RowList: what it is, a line about it, and what it trails with, such as a time or a
 * status. With `to`, the whole row leads there, so its trailing content holds no links; while that
 * page is open, as when the row's record shows beside its list, the row reads as selected. With
 * actions, such as a button that asks an agent about the row, only the title leads to `to`, so the
 * actions act on their own. With an expansion, the row opens to show its content below, such as a
 * form to answer; then only the title leads to `to` too, so the rest of the row toggles, and its
 * trailing content can hold controls, such as links or buttons, which act without toggling.
 */
export function ListRow({
  leading,
  title,
  tag,
  detail,
  trailing,
  actions,
  to,
  expansion,
}: {
  leading: ReactNode;
  title: string;
  /** A short status beside the title, such as "Needs your input"; null for none. */
  tag: ReactNode;
  detail: ReactNode;
  trailing: ReactNode;
  /** Controls at the row's end; null for none. */
  actions: ReactNode;
  to: string | null;
  expansion: ListRowExpansion | null;
}) {
  const titleClassName = "block truncate text-sm font-semibold text-[var(--bo-fg)]";
  const titleLink =
    to === null ? (
      <span className={titleClassName} title={title}>
        {title}
      </span>
    ) : (
      <Link to={to} className={`${titleClassName} hover:underline`} title={title}>
        {title}
      </Link>
    );
  const content = (titleElement: ReactNode, end: ReactNode) => (
    <>
      {leading}
      {/* In a narrow column the trailing content wraps under the title rather than truncating
          it to a few letters. A row with a tag gives its text one width, so a list's tags stand
          in one column after it, centred on the row. */}
      <span
        className={
          tag === null
            ? "min-w-[min(100%,12rem)] flex-1"
            : "min-w-[min(100%,12rem)] flex-1 sm:w-64 sm:flex-none"
        }
      >
        {titleElement}
        {detail === null ? null : (
          <span className="block truncate text-xs text-[var(--bo-muted-2)]">{detail}</span>
        )}
      </span>
      {tag === null ? null : <span className="shrink-0 text-xs">{tag}</span>}
      <span className="ml-auto flex shrink-0 items-center gap-space-100 text-xs">
        {trailing}
        {/* The controls take one width in every row, so a list's statuses and times line up
            however long each row's button reads. */}
        {actions === null && end === null ? null : (
          <span className="flex w-36 justify-end *:w-full">
            {actions}
            {end}
          </span>
        )}
      </span>
    </>
  );

  if (expansion !== null) {
    return (
      <li>
        <details className="group/expansion" open={expansion.initiallyOpen || undefined}>
          <summary
            className={`${rowClassName} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}
          >
            {content(
              titleLink,
              // Looks like the row's own actions, such as Investigate, beside which it sits.
              <span
                className={buttonClassName(
                  "ghost",
                  "min-h-8 gap-space-050 px-space-100 text-xs text-[var(--bo-muted)]",
                )}
              >
                {expansion.icon === null ? null : (
                  <Icon name={expansion.icon} className="size-3.5" />
                )}
                {expansion.label}
                <Icon
                  name="chevron-down"
                  className="size-3.5 transition-transform group-open/expansion:rotate-180"
                />
              </span>,
            )}
          </summary>
          {/* Lines up with the title past a leading tile. */}
          <div className={`pb-space-200 ${leading === null ? "" : "pl-space-400"}`}>
            {expansion.content}
          </div>
        </details>
      </li>
    );
  }

  if (actions !== null) {
    return (
      <li>
        <div className={rowClassName}>{content(titleLink, null)}</div>
      </li>
    );
  }

  const row = content(
    <span
      className={`${titleClassName} ${to === null ? "" : "group-hover:underline group-aria-[current=page]:text-[var(--bo-accent-fg)]"}`}
      title={title}
    >
      {title}
    </span>,
    null,
  );
  return (
    <li>
      {to === null ? (
        <div className={rowClassName}>{row}</div>
      ) : (
        <NavLink to={to} end className={rowClassName}>
          {row}
        </NavLink>
      )}
    </li>
  );
}

/**
 * What kind of row a ListRow is. A tone sets the icon on a tile in that tone, for rows that ask
 * for something, such as a failure; without one, the icon stays muted.
 */
// Takes a section's icon too, so a row about a connection wears the Integrations section's.
export function ListRowIcon({
  name,
  tone,
}: {
  name: NavigationIconName;
  tone: BackofficeStatusTone | null;
}) {
  if (tone === null) {
    return (
      <NavigationGlyph
        icon={name}
        className="size-4 shrink-0 text-[var(--bo-muted-2)]"
        strokeWidth={2}
      />
    );
  }
  return (
    <span
      data-tone={tone}
      className="bo-status-tone flex size-8 shrink-0 items-center justify-center rounded-[4px] bg-[var(--bo-status-bg)] text-[var(--bo-status-color)]"
    >
      <NavigationGlyph icon={name} className="size-4" strokeWidth={2} />
    </span>
  );
}
