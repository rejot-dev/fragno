import { Menu } from "@base-ui/react/menu";
import { Tooltip } from "@base-ui/react/tooltip";
import { createContext, type CSSProperties, type ReactNode, use } from "react";
import { Link } from "react-router";

import { cn } from "../../cn";
import { AppPreviewPointer } from "../app-preview/app-preview-pointer";
import { assistantTintLighterColors, type AssistantTint } from "../brand/assistant-face";
import { Icon, type IconName } from "../icon";
import { seededLogoColor } from "../seeded-color";

// Top-bar dropdown for picking what the chrome is currently about (organization, project,
// account) and jumping to related destinations. The trigger shows a small label over the current
// value; the popup is composed from options, actions, notes, and groups below.

// Non-modal so the page behind stays scrollable and other chrome stays reachable while it is open.
export function SelectorMenu({
  onOpenChange,
  children,
}: {
  onOpenChange: ((open: boolean) => void) | null;
  children: ReactNode;
}) {
  return (
    <Menu.Root modal={false} onOpenChange={onOpenChange ?? undefined}>
      {children}
    </Menu.Root>
  );
}

/**
 * A still's state: whether its menu lies open, and the option a pointer is on, by label, about to
 * be chosen; `pressed` once it is.
 */
type Still = { open: boolean; pointer: { label: string; pressed: boolean } | null };

// Set inside a still, whose parts render as plain elements instead of a live menu.
const StillContext = createContext<Still | null>(null);

/**
 * Whether a popup's trigger stays put while the page scrolls, as in the sticky top bar, or scrolls
 * with it.
 */
type Anchor = "pinned" | "scrolls";

// A popup laid out in the page is scrolled along with it, then moved back to its trigger a frame
// later; under a pinned trigger that shows as flicker, so there the popup is fixed to the window
// as its trigger is. A fixed popup under a scrolling trigger would trail it the same way.
function positionMethod(anchor: Anchor): "fixed" | "absolute" {
  return anchor === "pinned" ? "fixed" : "absolute";
}

// A submenu's trigger sits in its parent popup, so it moves as that popup's trigger does.
const AnchorContext = createContext<Anchor>("scrolls");

/**
 * A selector menu as a picture of the app draws it, such as a preview: open while `open`, as if
 * someone had just opened it, with the pointer on an option when `pointer` names one. It is only a
 * picture: its parts render as plain elements, with nothing that listens for the keyboard, takes
 * focus, or navigates, and its popup lies below the trigger inside the picture, so it scales and
 * clips with it.
 */
export function SelectorMenuStill({
  open,
  pointer,
  children,
}: {
  open: boolean;
  pointer: Still["pointer"];
  children: ReactNode;
}) {
  return (
    <StillContext value={{ open, pointer }}>
      {/* Spans the trigger's slot as the live menu's trigger does, and anchors the popup. */}
      <div className="relative flex min-w-0 flex-1 items-stretch">{children}</div>
    </StillContext>
  );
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

// The tile is the app's primary colour, a hue derived from seed within the logo's range, or a
// person's assistant tint, so their personal workspace wears their assistant's colour.
// Pass a stable identity (not a display name) as the seed to keep the colour across renames.
type WorkspaceColor =
  | { kind: "primary" }
  | { kind: "seeded"; seed: string }
  | { kind: "assistant"; tint: AssistantTint };

// The tile an option shows beside its label, matching the one its trigger shows once chosen.
export type SelectorMenuTile = { mark: WorkspaceMark; color: WorkspaceColor };

// What an option shows before its label: a tile, or a face (AgentFace at its option size) for an
// option that is an agent.
export type SelectorMenuLead = SelectorMenuTile | { face: ReactNode };

// "trigger" is the tile in the top bar; "option" is a smaller one beside an option's label.
function WorkspaceTile({
  mark,
  color,
  size,
  className,
}: {
  mark: WorkspaceMark;
  color: WorkspaceColor;
  size: "trigger" | "option";
  className: string;
}) {
  return (
    <span
      style={workspaceTileStyle(color)}
      className={cn(
        "flex shrink-0 items-center justify-center",
        size === "trigger" ? "size-[28px] rounded-[6px]" : "size-5 rounded-[5px]",
        className,
      )}
    >
      {mark.kind === "letter" ? (
        <span
          className={cn(
            "leading-none font-semibold",
            size === "trigger" ? "text-sm" : "text-[11px]",
          )}
        >
          {mark.letter}
        </span>
      ) : (
        <Icon
          name={mark.icon}
          className={size === "trigger" ? "size-4" : "size-3.5"}
          strokeWidth={2}
        />
      )}
    </span>
  );
}

function workspaceTileStyle(color: WorkspaceColor): CSSProperties {
  switch (color.kind) {
    // A faint tint of the colour with the mark drawn in it, so the tile stays quiet beside the
    // agent face at the other end of the top bar.
    case "primary":
      return {
        backgroundColor: "color-mix(in srgb, var(--primary) 14%, transparent)",
        color: "var(--bo-accent-text)",
      };
    case "seeded": {
      const tint = seededLogoColor(color.seed);
      return { backgroundColor: `color-mix(in srgb, ${tint} 14%, transparent)`, color: tint };
    }
    // A lighter take on the assistant's face.
    case "assistant": {
      const { background, foreground } = assistantTintLighterColors(color.tint);
      return { backgroundColor: background, color: foreground };
    }
    default:
      throw new Error("Unsupported workspace colour.", { cause: color satisfies never });
  }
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
  const still = use(StillContext);
  const className = cn(
    "group flex min-h-12 min-w-0 cursor-pointer items-center gap-space-100 py-space-150 pr-space-150 pl-space-200 text-left outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30",
    layout.kind === "hug"
      ? "shrink-0 self-stretch pr-space-200"
      : layout.kind === "icon"
        ? "shrink-0 self-stretch px-space-150"
        : "w-full",
    layout.kind === "workspace" && "pl-space-200",
    layout.kind === "workspace" && layout.collapsed && "justify-center px-0",
  );
  const content = (
    <>
      {layout.kind === "hug" ? (
        <span className="flex size-8 shrink-0 items-center justify-center bg-[var(--bo-panel-2)] text-xs font-semibold text-[var(--bo-fg)] xl:hidden">
          {layout.initials}
        </span>
      ) : null}
      {layout.kind === "workspace" ? (
        <WorkspaceTile
          mark={layout.mark}
          color={layout.color}
          size="trigger"
          className={layout.collapsed ? "" : "mr-space-050"}
        />
      ) : null}
      {layout.kind === "icon" ? (
        <span className="flex size-8 shrink-0 items-center justify-center text-[var(--bo-chrome-muted)] transition-colors duration-150 ease-out group-hover:text-[var(--bo-fg)] group-data-[popup-open]:text-[var(--bo-fg)]">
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
        <span className="min-w-0 truncate text-[11px] font-semibold text-[var(--bo-muted-2)]">
          {label}
        </span>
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
          "size-3.5 shrink-0 text-[var(--bo-chrome-muted-2)] transition-[transform,color] duration-150 ease-out group-data-[popup-open]:rotate-180 group-data-[popup-open]:text-[var(--bo-accent-fg)]",
          layout.kind === "hug" && "hidden sm:block",
          layout.kind === "icon" && "hidden",
          layout.kind === "workspace" && layout.collapsed && "hidden",
        )}
      />
    </>
  );
  return still ? (
    // Marked open as the live trigger marks itself, so the chevron turns the same way.
    <div data-popup-open={still.open ? "" : undefined} className={className}>
      {content}
    </div>
  ) : (
    <Menu.Trigger type="button" aria-label={ariaLabel} className={className}>
      {content}
    </Menu.Trigger>
  );
}

// A one-click switch to a workspace, set beside the trigger: the workspace's tile with a swap
// badge, so it reads as "switch to" rather than as a second current workspace. Hovering or focusing
// it names the action and the workspace, since the tile alone does neither.
export function SelectorMenuQuickSwitch({
  to,
  tile,
  label,
  workspace,
}: {
  to: string;
  tile: SelectorMenuTile;
  /** The action; also its accessible name. */
  label: string;
  /** The workspace it switches to, shown under the label. */
  workspace: string;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        delay={300}
        render={<Link to={to} />}
        aria-label={label}
        className="group flex w-12 shrink-0 items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:ring-inset"
      >
        <span className="relative transition-[scale] duration-150 ease-out group-active:scale-95">
          <WorkspaceTile mark={tile.mark} color={tile.color} size="trigger" className="" />
          <span className="absolute -right-2 -bottom-2 flex size-5 items-center justify-center rounded-full border border-[color:var(--bo-border)] bg-[var(--bo-panel)] text-[var(--bo-muted)] shadow-sm transition-colors duration-150 ease-out group-hover:text-[var(--bo-fg)]">
            <Icon name="repeat" className="size-3" strokeWidth={2.25} />
          </span>
        </span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="bottom" sideOffset={6} style={{ zIndex: POPUP_Z_INDEX }}>
          <Tooltip.Popup
            data-backoffice-root
            className="bo-popover-surface flex max-w-72 flex-col gap-space-025 rounded-[6px] border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-100 py-space-100 text-xs transition-[opacity,scale] duration-150 ease-out data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0"
          >
            <span className="font-semibold text-[var(--bo-fg)]">{label}</span>
            <span className="truncate text-[var(--bo-muted)]">{workspace}</span>
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

// Stacked above every other layer, including full-screen overlays opened from the page.
const POPUP_Z_INDEX = 2147483647;

// Popup text truncates to one line, or wraps when the popup is held to its trigger's width. Long
// unbroken values such as email addresses may break anywhere rather than overflow.
const POPUP_TEXT_CLASS_NAME =
  "truncate group-data-[width=trigger]/selector-popup:whitespace-normal group-data-[width=trigger]/selector-popup:[overflow-wrap:anywhere]";

// Rows inset their text by --selector-menu-inset, the trigger's own left padding, so their text
// starts where the trigger's does; their right padding matches the trigger's, so a check lines up
// with its chevron. Options end their tile in a slot --selector-menu-leading wide, which a popup
// widens to end its tiles where its trigger's tile ends.
const POPUP_SURFACE_CLASS_NAME =
  "[--selector-menu-inset:var(--spacing-space-200)] [--selector-menu-leading:1rem] [--selector-menu-tile-gap:var(--spacing-space-050)] [--selector-menu-label-weight:var(--font-weight-bold)] [--selector-menu-row-padding:var(--spacing-space-150)] [--selector-menu-row-height:auto] overflow-y-auto overscroll-contain border border-[color:var(--bo-border)] bg-[var(--bo-panel)] text-left text-[var(--bo-fg)] transition-[opacity,scale] duration-150 ease-out outline-none data-[ending-style]:opacity-0 data-[starting-style]:opacity-0";

// A popup opening from its trigger: the edge touching the trigger stays square, and the menu
// unfolds from that edge without shrinking sideways, so it never looks narrower than its trigger.
// Select's popup is drawn the same, so a form's dropdown opens as the top bar's menus do.
export const SELECTOR_MENU_UNFOLDING_SURFACE_CLASS_NAME = `${POPUP_SURFACE_CLASS_NAME} rounded-[6px] data-[ending-style]:scale-y-[0.98] data-[side=bottom]:origin-top data-[side=bottom]:rounded-t-none data-[side=top]:origin-bottom data-[side=top]:rounded-b-none data-[starting-style]:scale-y-[0.98]`;

// height "capped" keeps long option lists compact and scrollable; "content" shows everything and
// only scrolls when the viewport is too short to fit it.
// width "trigger" keeps the popup as wide as its trigger, but no narrower than a readable minimum,
// and wraps text that does not fit;
// "content" starts at the trigger's width and grows when the options need more room.
// side "top" unfolds upward, for a trigger near the bottom of the screen such as a composer's.
// anchor says whether the trigger is pinned to the window or scrolls with the page.
export function SelectorMenuPopup({
  anchor,
  side,
  align,
  height,
  width,
  className,
  children,
}: {
  anchor: Anchor;
  align: "start" | "end";
  height: "capped" | "content";
  width: "trigger" | "content";
  side: "top" | "bottom";
  className?: string;
  children: ReactNode;
}) {
  const still = use(StillContext);
  const surfaceClassName = cn(
    SELECTOR_MENU_UNFOLDING_SURFACE_CLASS_NAME,
    "group/selector-popup",
    // A trigger squeezed by the toolbar still opens a menu wide enough to read.
    width === "trigger"
      ? "w-[max(var(--anchor-width),min(14rem,calc(100vw-2rem)))]"
      : "w-max max-w-[min(22rem,calc(100vw-2rem))] min-w-[var(--anchor-width)]",
    // A still's picture clips its popup, so the window's room does not cap it.
    still
      ? "max-h-none"
      : height === "capped"
        ? "max-h-[min(32rem,var(--available-height))]"
        : "max-h-[var(--available-height)]",
    className,
  );
  if (still) {
    // Below the trigger, as the positioner would place it, with the trigger's width standing in
    // for the anchor's that the width classes read.
    return still.open ? (
      <div
        data-backoffice-root
        data-width={width}
        data-side="bottom"
        style={{ "--anchor-width": "100%", zIndex: POPUP_Z_INDEX } as CSSProperties}
        className={cn(
          surfaceClassName,
          "absolute top-full",
          align === "start" ? "left-0" : "right-0",
        )}
      >
        {children}
      </div>
    ) : null;
  }
  return (
    <Menu.Portal style={{ position: "relative", zIndex: POPUP_Z_INDEX }}>
      {/* No gap to the trigger, so the menu reads as the selector unfolding. */}
      <Menu.Positioner
        side={side}
        align={align}
        sideOffset={0}
        positionMethod={positionMethod(anchor)}
        // No horizontal padding, so a trigger at the screen's edge opens a menu that reaches it.
        collisionPadding={{ top: 8, bottom: 8, left: 0, right: 0 }}
        style={{ zIndex: POPUP_Z_INDEX }}
      >
        <Menu.Popup data-backoffice-root data-width={width} className={surfaceClassName}>
          <AnchorContext value={anchor}>{children}</AnchorContext>
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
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
  const still = use(StillContext);
  const separatorClassName = "h-px bg-[var(--bo-border)] first:hidden";
  const labelClassName = cn(
    POPUP_TEXT_CLASS_NAME,
    "pt-space-100 pr-space-150 pb-space-050 pl-(--selector-menu-inset) text-xs font-medium text-[var(--bo-muted-2)]",
  );
  return still ? (
    <>
      <div className={separatorClassName} />
      <div className="flex flex-col">
        {label === null ? null : <div className={labelClassName}>{label}</div>}
        {children}
      </div>
    </>
  ) : (
    <>
      <Menu.Separator className={separatorClassName} />
      <Menu.Group className="flex flex-col">
        {label === null ? null : (
          <Menu.GroupLabel className={labelClassName}>{label}</Menu.GroupLabel>
        )}
        {children}
      </Menu.Group>
    </>
  );
}

/**
 * The popup's last group, kept in view at its foot while the groups above it scroll beneath, for
 * an action people must always reach, such as signing out. Its own rule sets it off, as a
 * separator does a group.
 */
export function SelectorMenuFooter({ children }: { children: ReactNode }) {
  const still = use(StillContext);
  const className =
    "sticky bottom-0 flex flex-col border-t border-[color:var(--bo-border)] bg-[var(--bo-panel)]";
  return still ? (
    <div className={className}>{children}</div>
  ) : (
    <Menu.Group className={className}>{children}</Menu.Group>
  );
}

const OPTION_CLASS_NAME =
  "flex min-h-(--selector-menu-row-height) items-center gap-space-100 py-(--selector-menu-row-padding) pr-space-150 pl-(--selector-menu-inset) text-left outline-none transition-colors duration-150 ease-out";

// A destination described by a label and, when the label alone is ambiguous, a description. The
// current option is shown selected and cannot be chosen again.
export function SelectorMenuOption({
  to,
  tile,
  label,
  description,
  badge,
  current,
}: {
  to: string;
  tile: SelectorMenuLead | null;
  label: string;
  description: string | null;
  badge: string | null;
  current: boolean;
}) {
  return (
    <SelectorMenuRow
      choose={{ kind: "link", to }}
      tile={tile}
      label={label}
      description={description}
      badge={badge}
      current={current}
    />
  );
}

// Like an option, but choosing it calls back instead of navigating, for selections that live
// outside the URL. A disabled choice shows faded and cannot be chosen.
export function SelectorMenuChoice({
  tile,
  label,
  description,
  badge,
  current,
  disabled,
  onSelect,
}: {
  tile: SelectorMenuLead | null;
  label: string;
  description: string | null;
  badge: string | null;
  current: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <SelectorMenuRow
      choose={{ kind: "callback", onSelect, disabled }}
      tile={tile}
      label={label}
      description={description}
      badge={badge}
      current={current}
    />
  );
}

/**
 * Choices of which exactly one is on, such as a composer's mode: screen readers hear the current
 * one as checked, where SelectorMenuOption's current row is only marked current.
 */
export function SelectorMenuRadioGroup<TValue extends string>({
  value,
  onValueChange,
  children,
}: {
  value: TValue;
  onValueChange: (value: TValue) => void;
  children: ReactNode;
}) {
  return (
    <Menu.RadioGroup
      value={value}
      // Every item's value is one of the TValues its parent passed in.
      onValueChange={(next: unknown) => {
        onValueChange(next as TValue);
      }}
      className="flex flex-col"
    >
      {children}
    </Menu.RadioGroup>
  );
}

/** One choice in a SelectorMenuRadioGroup, drawn like a choice, with a check while it is on. */
export function SelectorMenuRadioChoice({
  value,
  label,
  description,
  disabled,
}: {
  value: string;
  label: string;
  description: string | null;
  disabled: boolean;
}) {
  return (
    <Menu.RadioItem
      value={value}
      label={label}
      disabled={disabled}
      className={cn(
        OPTION_CLASS_NAME,
        "cursor-pointer data-[disabled]:cursor-default data-[disabled]:opacity-35 data-[highlighted]:bg-[var(--bo-panel-2)]",
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-space-025">
        <span
          className={cn(
            POPUP_TEXT_CLASS_NAME,
            "text-sm [font-weight:var(--selector-menu-label-weight)] text-[var(--bo-fg)]",
          )}
        >
          {label}
        </span>
        {description === null ? null : (
          <span className={cn(POPUP_TEXT_CLASS_NAME, "text-xs text-[var(--bo-muted-2)]")}>
            {description}
          </span>
        )}
      </span>
      <span className="flex size-4 shrink-0 items-center justify-center">
        <Menu.RadioItemIndicator>
          <Icon name="check" className="size-4 text-[var(--bo-accent-text)]" />
        </Menu.RadioItemIndicator>
      </span>
    </Menu.RadioItem>
  );
}

function SelectorMenuRow({
  choose,
  tile,
  label,
  description,
  badge,
  current,
}: {
  choose:
    | { kind: "link"; to: string }
    | { kind: "callback"; onSelect: () => void; disabled: boolean };
  tile: SelectorMenuLead | null;
  label: string;
  description: string | null;
  badge: string | null;
  current: boolean;
}) {
  const still = use(StillContext);
  const content = (
    <>
      {/* Decorative: the label already names the option, so the tile's initial stays out of its
          accessible name. */}
      {tile === null ? null : (
        <span aria-hidden="true" className={TILE_SLOT_CLASS_NAME}>
          {"face" in tile ? (
            tile.face
          ) : (
            <WorkspaceTile mark={tile.mark} color={tile.color} size="option" className="" />
          )}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-space-025">
        <span
          className={cn(
            POPUP_TEXT_CLASS_NAME,
            "text-sm [font-weight:var(--selector-menu-label-weight)] text-[var(--bo-fg)]",
          )}
        >
          {label}
        </span>
        {description === null ? null : (
          <span className={cn(POPUP_TEXT_CLASS_NAME, "text-xs text-[var(--bo-muted-2)]")}>
            {description}
          </span>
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
    OPTION_CLASS_NAME,
    "cursor-pointer data-[highlighted]:bg-[var(--bo-panel-2)]",
  );

  if (still) {
    // The option under a still's pointer shows highlighted, as the live menu shows it.
    const pointer = still.pointer?.label === label ? still.pointer : null;
    return (
      <div
        data-highlighted={pointer ? "" : undefined}
        className={cn(current ? OPTION_CLASS_NAME : selectableClassName, "relative")}
      >
        {content}
        {pointer ? <AppPreviewPointer pressed={pointer.pressed} /> : null}
      </div>
    );
  }
  if (current) {
    return (
      <Menu.Item
        // Typing matches the label alone, not the tile's initial or the description.
        label={label}
        disabled
        aria-current="true"
        // Only the check marks it; a raised background would read as a button inside the menu.
        className={cn(OPTION_CLASS_NAME, "cursor-default")}
      >
        {content}
      </Menu.Item>
    );
  }
  return choose.kind === "link" ? (
    <Menu.Item
      label={label}
      render={<Link to={choose.to} preventScrollReset />}
      className={selectableClassName}
    >
      {content}
    </Menu.Item>
  ) : (
    <Menu.Item
      label={label}
      disabled={choose.disabled}
      onClick={choose.onSelect}
      className={cn(
        selectableClassName,
        "data-[disabled]:cursor-default data-[disabled]:opacity-35",
      )}
    >
      {content}
    </Menu.Item>
  );
}

// An option that also carries a toggle at its end, such as pinning it as a tab. The toggle is a
// checkbox item of its own beside the option, so each is one control and the menu stays open as
// it toggles.
export function SelectorMenuToggleOption({
  to,
  label,
  detail,
  current,
  toggle,
}: {
  to: string;
  label: string;
  /** Muted context on the label's line, before it, such as the folder a file sits in. */
  detail: string | null;
  current: boolean;
  toggle: { label: string; icon: IconName; checked: boolean; onCheckedChange: () => void };
}) {
  // One line per option, so every row is as tall as the next and the toggles line up.
  const content = (
    <>
      <span
        className={cn(
          POPUP_TEXT_CLASS_NAME,
          "min-w-0 flex-1 text-sm [font-weight:var(--selector-menu-label-weight)] text-[var(--bo-fg)]",
        )}
      >
        {detail === null ? null : (
          <span className="font-normal text-[var(--bo-muted-2)]">{detail}</span>
        )}
        {label}
      </span>
      {current ? (
        <Icon name="check" className="size-4 shrink-0 text-[var(--bo-accent-text)]" />
      ) : null}
    </>
  );
  return (
    <div className="flex items-stretch">
      {current ? (
        <Menu.Item
          label={label}
          disabled
          aria-current="true"
          className={cn(OPTION_CLASS_NAME, "min-w-0 flex-1 cursor-default")}
        >
          {content}
        </Menu.Item>
      ) : (
        <Menu.Item
          label={label}
          render={<Link to={to} preventScrollReset />}
          className={cn(
            OPTION_CLASS_NAME,
            "min-w-0 flex-1 cursor-pointer data-[highlighted]:bg-[var(--bo-panel-2)]",
          )}
        >
          {content}
        </Menu.Item>
      )}
      <Menu.CheckboxItem
        aria-label={toggle.label}
        title={toggle.label}
        checked={toggle.checked}
        onCheckedChange={toggle.onCheckedChange}
        className={cn(
          "flex w-10 shrink-0 cursor-pointer items-center justify-center outline-none transition-[background-color,color] duration-150 ease-out data-[highlighted]:bg-[var(--bo-panel-2)]",
          toggle.checked
            ? "text-[var(--bo-accent-text)]"
            : // The sidebar navigation's icon colour, so the menu's icons read as the same set.
              "text-[var(--bo-chrome-muted)] data-[highlighted]:text-[var(--bo-fg)]",
        )}
      >
        <Icon
          name={toggle.icon}
          className={cn("size-4", toggle.checked && "fill-current")}
          strokeWidth={1.75}
        />
      </Menu.CheckboxItem>
    </div>
  );
}

const ACTION_CLASS_NAME =
  "group flex min-h-(--selector-menu-row-height) cursor-pointer items-center gap-space-100 py-(--selector-menu-row-padding) pr-space-150 pl-(--selector-menu-inset) text-sm font-semibold text-[var(--bo-fg)] outline-none transition-[background-color,color] duration-150 ease-out data-[highlighted]:bg-[var(--bo-panel-2)] data-[disabled]:cursor-default data-[disabled]:opacity-60";

// The slot an option's tile sits in, at its end, so a popup can widen the slot to end its tiles
// where the trigger's tile ends. Its margin and the row's gap match the space between the
// trigger's tile and its value; a popup can set the margin to line its labels up with something
// else, such as the tab it opens from.
const TILE_SLOT_CLASS_NAME =
  "mr-(--selector-menu-tile-gap) flex w-(--selector-menu-leading) shrink-0 items-center justify-end";

// An action's icon starts at the row's inset, level with the group labels, spaced from its label
// like a tile.
export const SELECTOR_MENU_ICON_SLOT_CLASS_NAME = "mr-space-050 flex shrink-0 items-center";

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
  const still = use(StillContext);
  const content = (
    <>
      <span className={SELECTOR_MENU_ICON_SLOT_CLASS_NAME}>
        <Icon name={icon} className={ACTION_ICON_CLASS_NAME} strokeWidth={1.75} />
      </span>
      {children}
    </>
  );
  return still ? (
    <div className={ACTION_CLASS_NAME}>{content}</div>
  ) : (
    <Menu.Item render={<Link to={to} />} className={ACTION_CLASS_NAME}>
      {content}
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
  const still = use(StillContext);
  const content = (
    <>
      <span className={SELECTOR_MENU_ICON_SLOT_CLASS_NAME}>
        <Icon name={icon} className={ACTION_ICON_CLASS_NAME} strokeWidth={1.75} />
      </span>
      {children}
    </>
  );
  return still ? (
    <div className={ACTION_CLASS_NAME}>{content}</div>
  ) : (
    <Menu.Item
      closeOnClick={false}
      disabled={disabled}
      onClick={onClick}
      className={ACTION_CLASS_NAME}
    >
      {content}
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
    <p
      role="alert"
      className="py-space-100 pr-space-150 pl-(--selector-menu-inset) text-xs text-[var(--bo-failed)]"
    >
      {children}
    </p>
  ) : (
    <p className="py-space-100 pr-space-150 pl-(--selector-menu-inset) text-xs text-[var(--bo-muted-2)]">
      {children}
    </p>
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
  const anchor = use(AnchorContext);
  return (
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger
        className={cn(ACTION_CLASS_NAME, "data-[popup-open]:bg-[var(--bo-panel-2)]")}
      >
        <span className={SELECTOR_MENU_ICON_SLOT_CLASS_NAME}>
          <Icon name={icon} className={ACTION_ICON_CLASS_NAME} strokeWidth={1.75} />
        </span>
        <span className="flex-1">{label}</span>
        <Icon name="chevron-right" className="size-3.5 shrink-0 text-[var(--bo-muted-2)]" />
      </Menu.SubmenuTrigger>
      <Menu.Portal style={{ position: "relative", zIndex: POPUP_Z_INDEX }}>
        <Menu.Positioner
          sideOffset={6}
          alignOffset={-1}
          positionMethod={positionMethod(anchor)}
          collisionPadding={8}
          style={{ zIndex: POPUP_Z_INDEX }}
        >
          <Menu.Popup
            data-backoffice-root
            className={cn(
              POPUP_SURFACE_CLASS_NAME,
              "max-h-[var(--available-height)] w-[min(14rem,calc(100vw-2rem))] origin-[var(--transform-origin)] rounded-[6px] data-[ending-style]:scale-[0.98] data-[starting-style]:scale-[0.98]",
            )}
          >
            {children}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  );
}
