import { Link } from "react-router";

import { cn } from "../../cn";
import { Icon, type IconName } from "../icon";

// Buttons of a bar of full-height cells ruled off from each other, such as the Backoffice top bar
// and the agent drawer's toolbar. `side` is the end of the bar a cell sits at, which rules it off
// from the cells toward the middle.
type BarSide = "start" | "end";

// The text beside the icon, where the icon alone is not enough; "wide" shows it only from the sm
// breakpoint, leaving the icon on narrow screens.
type BarButtonText = { value: string; shown: "always" | "wide" } | null;

function cellClassName(side: BarSide, text: BarButtonText, selected: boolean) {
  return cn(
    "group flex shrink-0 cursor-pointer items-center justify-center gap-space-100 border-[color:var(--bo-border)] text-sm font-semibold text-[var(--bo-fg)] transition-[background-color] duration-150 ease-out outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:ring-inset",
    side === "start" ? "border-r" : "border-l",
    text === null ? "w-12" : "px-space-150",
    selected ? "bg-[color:var(--bo-sidebar-bg)]" : "hover:bg-[var(--bo-panel-2)]",
  );
}

function CellContent({
  icon,
  text,
  selected,
}: {
  icon: IconName;
  text: BarButtonText;
  selected: boolean;
}) {
  return (
    <>
      {/* The icon in a box of its own, so cells with and without text line up. */}
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center transition-colors duration-150 ease-out group-hover:text-[var(--bo-fg)]",
          selected ? "text-[var(--bo-fg)]" : "text-[var(--bo-muted)]",
        )}
      >
        <Icon name={icon} className="size-4" strokeWidth={1.75} />
      </span>
      {text === null ? null : (
        // Set off from the cell's end, as the icon is from its start.
        <span className={cn("pr-space-100", text.shown === "wide" && "hidden sm:inline")}>
          {text.value}
        </span>
      )}
    </>
  );
}

/** A cell that acts; `pressed` is null for one that does not toggle. */
export function BarButton({
  side,
  icon,
  label,
  text,
  pressed,
  onClick,
}: {
  side: BarSide;
  icon: IconName;
  /** Its accessible name and tooltip. */
  label: string;
  text: BarButtonText;
  pressed: boolean | null;
  onClick: () => void;
}) {
  const selected = pressed === true;
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed ?? undefined}
      title={label}
      onClick={onClick}
      className={cellClassName(side, text, selected)}
    >
      <CellContent icon={icon} text={text} selected={selected} />
    </button>
  );
}

/** A cell that opens a page, shown selected while it is the current one. */
export function BarButtonLink({
  side,
  icon,
  label,
  text,
  to,
  current,
}: {
  side: BarSide;
  icon: IconName;
  /** Its accessible name and tooltip. */
  label: string;
  text: BarButtonText;
  to: string;
  current: boolean;
}) {
  return (
    <Link
      to={to}
      aria-label={label}
      aria-current={current ? "page" : undefined}
      title={label}
      className={cellClassName(side, text, current)}
    >
      <CellContent icon={icon} text={text} selected={current} />
    </Link>
  );
}
