import { Tabs } from "@base-ui/react/tabs";
import type { ComponentProps } from "react";

import { cn } from "../../cn";

// Browser tabs are the top-level sections of a workspace. The selected tab takes the page
// background with its bottom border cleared, so it reads as the page opening beneath it.
type BrowserTabState = "selected" | "idle" | "disabled";

const BASE =
  "inline-flex min-h-11 shrink-0 items-center gap-space-100 rounded-t-[6px] border px-space-150 text-sm font-semibold whitespace-nowrap outline-none transition-[background-color,border-color,box-shadow,color] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30";

const STATES: Record<BrowserTabState, string> = {
  selected:
    "border-[color:var(--bo-border)] border-b-transparent bg-[var(--bo-bg)] text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)]",
  idle: "cursor-pointer border-transparent text-[var(--bo-muted)] hover:bg-[color-mix(in_srgb,var(--bo-panel)_55%,transparent)] hover:text-[var(--bo-fg)]",
  disabled: "cursor-not-allowed border-transparent text-[var(--bo-muted-2)] opacity-50",
};

export function browserTabClassName(state: BrowserTabState) {
  return cn(BASE, STATES[state]);
}

// In-page browser tabs: the same tabs switching panels instead of routes. The divider the selected
// tab opens onto is an inset shadow rather than a border, so it sits inside the row, where the
// selected tab's background covers it, and a row that scrolls sideways does not clip the tabs.
export function BrowserTabList({
  className,
  ...props
}: Omit<ComponentProps<typeof Tabs.List>, "className"> & { className?: string }) {
  return (
    <Tabs.List
      className={cn(
        "flex min-w-0 items-end gap-space-050 shadow-[inset_0_-1px_0_var(--bo-border)]",
        className,
      )}
      {...props}
    />
  );
}

export function BrowserTab({
  className,
  ...props
}: Omit<ComponentProps<typeof Tabs.Tab>, "className"> & { className?: string }) {
  return (
    <Tabs.Tab
      className={(state) =>
        cn(
          browserTabClassName(state.active ? "selected" : state.disabled ? "disabled" : "idle"),
          className,
        )
      }
      {...props}
    />
  );
}
