import { Menu } from "@base-ui/react/menu";
import type { ReactNode } from "react";
import { Link } from "react-router";

import { cn } from "../../cn";
import { Icon, type IconName } from "../icon";
import { seededLogoColor } from "../seeded-color";

// Top-bar dropdown for picking what the chrome is currently about (organization, project,
// account) and jumping to related destinations. The trigger shows a small label over the current
// value; the popup is composed from options, actions, notes, and groups below.

// Non-modal so the page behind stays scrollable and other chrome stays reachable while it is open.
export function SelectorMenu({ children }: { children: ReactNode }) {
  return <Menu.Root modal={false}>{children}</Menu.Root>;
}

// How the trigger occupies its slot in the top bar:
// - "fill" spans its container.
// - "hug" sizes to its content and collapses to the initials below the xl breakpoint.
// - "workspace" fills like "fill" with a coloured workspace tile on the left. When collapsed, only
//   the tile is shown, centered, so it lines up with a collapsed sidebar.
// - "icon" shows only an icon, for a setting whose state the icon itself shows; the label and
//   value stay in the accessible name.
type SelectorMenuTriggerLayout =
  | { kind: "fill" }
  | { kind: "hug"; initials: string }
  | { kind: "icon"; icon: IconName }
  | { kind: "workspace"; mark: WorkspaceMark; color: WorkspaceColor; collapsed: boolean };

// What the workspace tile shows: a single letter (e.g. an organization's initial) or an icon.
type WorkspaceMark = { kind: "letter"; letter: string } | { kind: "icon"; icon: IconName };

// The tile is either the app's primary colour or a hue derived from seed, within the logo's range.
// Pass a stable identity (not a display name) as the seed to keep the colour across renames.
type WorkspaceColor = { kind: "primary" } | { kind: "seeded"; seed: string };

function WorkspaceTile({
  mark,
  color,
  collapsed,
}: {
  mark: WorkspaceMark;
  color: WorkspaceColor;
  collapsed: boolean;
}) {
  // A faint tint of the colour with the mark drawn in it, so the tile stays quiet beside the agent
  // face at the other end of the top bar.
  const tint = color.kind === "primary" ? "var(--primary)" : seededLogoColor(color.seed);
  return (
    <span
      style={{
        backgroundColor: `color-mix(in srgb, ${tint} 14%, transparent)`,
        color: color.kind === "primary" ? "var(--bo-accent-text)" : tint,
      }}
      className={cn(
        "mr-space-050 flex size-[28px] shrink-0 items-center justify-center rounded-[6px]",
        collapsed && "mr-0",
      )}
    >
      {mark.kind === "letter" ? (
        <span className="text-sm leading-none font-semibold">{mark.letter}</span>
      ) : (
        <Icon name={mark.icon} className="size-4" strokeWidth={2} />
      )}
    </span>
  );
}

export function SelectorMenuTrigger({
  label,
  value,
  ariaLabel,
  layout,
}: {
  label: string;
  // null means nothing is selected; the trigger then shows a muted "None".
  value: string | null;
  ariaLabel: string;
  layout: SelectorMenuTriggerLayout;
}) {
  return (
    <Menu.Trigger
      type="button"
      aria-label={ariaLabel}
      className={cn(
        "group flex min-h-12 min-w-0 cursor-pointer items-center gap-space-100 py-space-150 pr-space-150 pl-space-200 text-left outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30",
        layout.kind === "hug"
          ? "shrink-0 self-stretch pr-space-200"
          : layout.kind === "icon"
            ? "shrink-0 self-stretch px-space-150"
            : "w-full",
        layout.kind === "workspace" && "pl-space-200",
        layout.kind === "workspace" && layout.collapsed && "justify-center px-0",
      )}
    >
      {layout.kind === "hug" ? (
        <span className="flex size-8 shrink-0 items-center justify-center bg-[var(--bo-panel-2)] text-xs font-semibold text-[var(--bo-fg)] xl:hidden">
          {layout.initials}
        </span>
      ) : null}
      {layout.kind === "workspace" ? (
        <WorkspaceTile mark={layout.mark} color={layout.color} collapsed={layout.collapsed} />
      ) : null}
      {layout.kind === "icon" ? (
        <span className="flex size-8 shrink-0 items-center justify-center text-[var(--bo-muted)] transition-colors duration-150 ease-out group-hover:text-[var(--bo-fg)] group-data-[popup-open]:text-[var(--bo-fg)]">
          <Icon name={layout.icon} className="size-4" strokeWidth={1.75} />
        </span>
      ) : null}
      <span
        className={cn(
          "min-w-0 flex-col gap-space-025",
          layout.kind === "hug"
            ? "hidden xl:flex"
            : layout.kind === "icon"
              ? "hidden"
              : "flex flex-1",
          layout.kind === "workspace" && layout.collapsed && "hidden",
        )}
      >
        <span className="text-[11px] font-semibold text-[var(--bo-muted-2)]">{label}</span>
        <span
          className={cn(
            "min-w-0 truncate text-sm tracking-normal normal-case",
            layout.kind === "hug" && "max-w-36",
            value === null
              ? "font-medium text-[var(--bo-muted-2)]"
              : "font-extrabold text-[var(--bo-fg)]",
          )}
        >
          {value ?? "None"}
        </span>
      </span>
      <Icon
        name="chevron-down"
        className={cn(
          "size-3.5 shrink-0 text-[var(--bo-muted-2)] transition-[transform,color] duration-150 ease-out group-data-[popup-open]:rotate-180 group-data-[popup-open]:text-[var(--bo-accent-fg)]",
          layout.kind === "hug" && "hidden sm:block",
          layout.kind === "icon" && "hidden",
          layout.kind === "workspace" && layout.collapsed && "hidden",
        )}
      />
    </Menu.Trigger>
  );
}

// Stacked above every other layer, including full-screen overlays opened from the page.
const POPUP_Z_INDEX = 2147483647;

const POPUP_CLASS_NAME =
  "bo-popover-surface overflow-y-auto overscroll-contain rounded-[6px] border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-050 text-left text-[var(--bo-fg)] transition-[opacity,scale] duration-150 ease-out outline-none data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0";

// height "capped" keeps long option lists compact and scrollable; "content" shows everything and
// only scrolls when the viewport is too short to fit it.
export function SelectorMenuPopup({
  align,
  height,
  className,
  children,
}: {
  align: "start" | "end";
  height: "capped" | "content";
  className?: string;
  children: ReactNode;
}) {
  return (
    <Menu.Portal style={{ position: "relative", zIndex: POPUP_Z_INDEX }}>
      <Menu.Positioner
        side="bottom"
        align={align}
        sideOffset={4}
        collisionPadding={8}
        style={{ zIndex: POPUP_Z_INDEX }}
      >
        <Menu.Popup
          data-backoffice-root
          className={cn(
            POPUP_CLASS_NAME,
            "w-[min(22rem,calc(100vw-2rem))]",
            height === "capped"
              ? "max-h-[min(32rem,var(--available-height))]"
              : "max-h-[var(--available-height)]",
            align === "start" ? "origin-top-left" : "origin-top-right",
            className,
          )}
        >
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

// Captions share the shell's sentence-case sans; the popup's structure comes from spacing and
// separators rather than tracked uppercase labels.
export function SelectorMenuHeading({ children }: { children: ReactNode }) {
  return (
    <p className="px-space-100 pt-space-050 pb-space-050 text-xs font-semibold text-[var(--bo-muted)]">
      {children}
    </p>
  );
}

// Each group is set off from what precedes it by a separator; a group that opens the popup has
// nothing to be set off from, so its separator is hidden.
export function SelectorMenuGroup({
  label,
  children,
}: {
  label: string | null;
  children: ReactNode;
}) {
  return (
    <>
      <Menu.Separator className="mx-space-050 my-space-050 h-px bg-[var(--bo-border)] first:hidden" />
      <Menu.Group className="flex flex-col gap-space-025">
        {label === null ? null : (
          <Menu.GroupLabel className="truncate px-space-100 pt-space-050 pb-space-025 text-xs font-medium text-[var(--bo-muted-2)]">
            {label}
          </Menu.GroupLabel>
        )}
        {children}
      </Menu.Group>
    </>
  );
}

const OPTION_CLASS_NAME =
  "flex items-center gap-space-100 rounded-[4px] px-space-100 py-space-100 text-left outline-none transition-[background-color,box-shadow] duration-150 ease-out";

// A destination described by a label and, when the label alone is ambiguous, a description. The
// current option is shown selected and cannot be chosen again.
export function SelectorMenuOption({
  to,
  label,
  description,
  badge,
  current,
}: {
  to: string;
  label: string;
  description: string | null;
  badge: string | null;
  current: boolean;
}) {
  return (
    <SelectorMenuRow
      choose={{ kind: "link", to }}
      label={label}
      description={description}
      badge={badge}
      current={current}
    />
  );
}

// Like an option, but choosing it calls back instead of navigating, for selections that live
// outside the URL.
export function SelectorMenuChoice({
  label,
  description,
  badge,
  current,
  onSelect,
}: {
  label: string;
  description: string | null;
  badge: string | null;
  current: boolean;
  onSelect: () => void;
}) {
  return (
    <SelectorMenuRow
      choose={{ kind: "callback", onSelect }}
      label={label}
      description={description}
      badge={badge}
      current={current}
    />
  );
}

function SelectorMenuRow({
  choose,
  label,
  description,
  badge,
  current,
}: {
  choose: { kind: "link"; to: string } | { kind: "callback"; onSelect: () => void };
  label: string;
  description: string | null;
  badge: string | null;
  current: boolean;
}) {
  const rowClassName = cn(OPTION_CLASS_NAME, description === null ? "min-h-9" : "min-h-12");
  const content = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-space-025">
        <span className="truncate text-sm font-semibold text-[var(--bo-fg)]">{label}</span>
        {description === null ? null : (
          <span className="truncate text-xs text-[var(--bo-muted-2)]">{description}</span>
        )}
      </span>
      {badge === null ? null : (
        <span className="shrink-0 rounded-[4px] bg-[var(--bo-panel-2)] px-space-050 py-space-025 text-[11px] font-medium text-[var(--bo-muted)]">
          {badge}
        </span>
      )}
      {/* Reserved on every option so labels line up whether or not the check is shown. */}
      <span className="flex size-4 shrink-0 items-center justify-center">
        {current ? <Icon name="check" className="size-4 text-[var(--bo-accent-text)]" /> : null}
      </span>
    </>
  );
  const selectableClassName = cn(
    rowClassName,
    "cursor-pointer data-[highlighted]:bg-[var(--bo-panel-2)]",
  );

  if (current) {
    return (
      <Menu.Item
        disabled
        aria-current="true"
        className={cn(
          rowClassName,
          "cursor-default bg-[var(--bo-selected-bg)] shadow-[var(--bo-selected-shadow)]",
        )}
      >
        {content}
      </Menu.Item>
    );
  }
  return choose.kind === "link" ? (
    <Menu.Item render={<Link to={choose.to} preventScrollReset />} className={selectableClassName}>
      {content}
    </Menu.Item>
  ) : (
    <Menu.Item onClick={choose.onSelect} className={selectableClassName}>
      {content}
    </Menu.Item>
  );
}

const ACTION_CLASS_NAME =
  "group flex min-h-10 cursor-pointer items-center gap-space-100 rounded-[4px] px-space-100 text-sm font-medium text-[var(--bo-fg)] outline-none transition-[background-color,color] duration-150 ease-out data-[highlighted]:bg-[var(--bo-panel-2)] data-[disabled]:cursor-default data-[disabled]:opacity-60";

const ACTION_ICON_CLASS_NAME =
  "size-4 shrink-0 text-[var(--bo-muted)] transition-colors duration-150 ease-out group-data-[highlighted]:text-[var(--bo-fg)]";

export function SelectorMenuLink({
  to,
  icon,
  children,
}: {
  to: string;
  icon: IconName;
  children: ReactNode;
}) {
  return (
    <Menu.Item render={<Link to={to} />} className={ACTION_CLASS_NAME}>
      <Icon name={icon} className={ACTION_ICON_CLASS_NAME} strokeWidth={1.75} />
      {children}
    </Menu.Item>
  );
}

// Stays open after a click so pending and error states of the action remain visible.
export function SelectorMenuButton({
  icon,
  disabled,
  onClick,
  children,
}: {
  icon: IconName;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Menu.Item
      closeOnClick={false}
      disabled={disabled}
      onClick={onClick}
      className={ACTION_CLASS_NAME}
    >
      <Icon name={icon} className={ACTION_ICON_CLASS_NAME} strokeWidth={1.75} />
      {children}
    </Menu.Item>
  );
}

export function SelectorMenuNote({
  tone,
  children,
}: {
  tone: "muted" | "error";
  children: ReactNode;
}) {
  return tone === "error" ? (
    <p role="alert" className="px-space-100 py-space-050 text-xs text-[var(--bo-failed)]">
      {children}
    </p>
  ) : (
    <p className="px-space-100 py-space-050 text-xs text-[var(--bo-muted-2)]">{children}</p>
  );
}

// A row that opens a nested menu beside the popup, for settings that would otherwise crowd the
// parent list.
export function SelectorSubmenu({
  icon,
  label,
  children,
}: {
  icon: IconName;
  label: string;
  children: ReactNode;
}) {
  return (
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger
        className={cn(ACTION_CLASS_NAME, "data-[popup-open]:bg-[var(--bo-panel-2)]")}
      >
        <Icon name={icon} className={ACTION_ICON_CLASS_NAME} strokeWidth={1.75} />
        <span className="flex-1">{label}</span>
        <Icon name="chevron-right" className="size-3.5 shrink-0 text-[var(--bo-muted-2)]" />
      </Menu.SubmenuTrigger>
      <Menu.Portal style={{ position: "relative", zIndex: POPUP_Z_INDEX }}>
        <Menu.Positioner
          sideOffset={6}
          alignOffset={-6}
          collisionPadding={8}
          style={{ zIndex: POPUP_Z_INDEX }}
        >
          <Menu.Popup
            data-backoffice-root
            className={cn(
              POPUP_CLASS_NAME,
              "max-h-[var(--available-height)] w-[min(14rem,calc(100vw-2rem))] origin-[var(--transform-origin)]",
            )}
          >
            {children}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  );
}
