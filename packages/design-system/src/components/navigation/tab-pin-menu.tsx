import { Menu } from "@base-ui/react/menu";
import { Suspense, use, type ReactNode } from "react";

import { cn } from "../../cn";
import { buttonClassName } from "../controls/button";
import {
  SelectorMenu,
  SelectorMenuGroup,
  SelectorMenuNote,
  SelectorMenuPopup,
  SelectorMenuToggleOption,
} from "../controls/selector-menu";
import { Spinner } from "../feedback/spinner";
import { Icon, type IconName } from "../icon";
import {
  browserTabClassName,
  browserTabMenuClassName,
  browserTabOpenClassName,
} from "./browser-tabs";

export type TabPinMenuItem = {
  id: string;
  label: string;
  /** Muted context before the label, such as the folder a file sits in. */
  detail: string | null;
  to: string;
};

/** What the menu lists once its items arrive, or why they could not be read. */
export type TabPinMenuItems =
  | { kind: "listed"; items: readonly TabPinMenuItem[] }
  | { kind: "failed"; message: string };

type TabPinMenuListProps = {
  /** Marks the empty state, as the sidebar marks what the menu lists, such as "layers" for artifacts. */
  icon: IconName;
  items: Promise<TabPinMenuItems>;
  /** The item already open, which the menu marks instead of linking. */
  activeId: string | null;
  pinnedIds: readonly string[];
  onPinnedChange: (item: TabPinMenuItem, pinned: boolean) => void;
  empty: TabPinMenuEmpty;
};

/**
 * What the menu says when there is nothing to list, and what it offers to make the first item, or
 * null when nothing can.
 */
export type TabPinMenuEmpty = {
  title: string;
  /** Null when the title and action say enough. */
  description: ReactNode | null;
  action: { label: string; icon: IconName; onSelect: () => void } | null;
};

/**
 * A tab, such as "Add page", that lists views a browser tab row does not hold by default, such as
 * files a person can open. Each opens from its option, and pinning one keeps it in the row as a
 * tab; the row owns which are pinned. Pass it as the tab header's `trailing`: at the row's end, the
 * menu stays where it opened while pinning adds tabs. The items arrive while the row is already in
 * use; the menu waits for them only once it opens. It is the tab header's selector menu, as the
 * current tab's switcher and the overflow menu are.
 */
export function TabPinMenu({
  label,
  loading,
  ...list
}: TabPinMenuListProps & {
  label: string;
  /** What is loading, for screen readers; the menu shows only a spinner. */
  loading: string;
}) {
  return (
    <SelectorMenu onOpenChange={null}>
      <Menu.Trigger className={cn(browserTabClassName("idle"), browserTabOpenClassName)}>
        <Icon name="plus" className="size-4 shrink-0" />
        {label}
      </Menu.Trigger>
      <SelectorMenuPopup
        anchor="scrolls"
        side="bottom"
        align="end"
        height="capped"
        width="content"
        className={browserTabMenuClassName}
      >
        <SelectorMenuGroup label={null}>
          <Suspense
            fallback={
              // Only the spinner shows; screen readers hear what is loading.
              <div role="status" aria-label={loading} className="flex justify-center py-space-150">
                <Spinner />
              </div>
            }
          >
            <TabPinMenuList {...list} />
          </Suspense>
        </SelectorMenuGroup>
      </SelectorMenuPopup>
    </SelectorMenu>
  );
}

function TabPinMenuList({
  icon,
  items,
  activeId,
  pinnedIds,
  onPinnedChange,
  empty,
}: TabPinMenuListProps) {
  const listed = use(items);
  if (listed.kind === "failed") {
    return <SelectorMenuNote tone="error">{listed.message}</SelectorMenuNote>;
  }
  if (listed.items.length === 0) {
    return (
      <div className="flex max-w-[20rem] gap-space-150 py-space-150 pr-space-150 pl-(--selector-menu-inset)">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[6px] bg-[var(--bo-panel-2)] text-[var(--bo-chrome-muted)]">
          <Icon name={icon} className="size-4" strokeWidth={1.75} />
        </span>
        <div className="flex min-w-0 flex-col gap-space-025">
          {/* As tall as the icon's tile, so the title centres on it and what follows lines up
              under the title. */}
          <p className="flex min-h-8 items-center text-sm font-semibold text-[var(--bo-fg)]">
            {empty.title}
          </p>
          {empty.description === null ? null : (
            <p className="text-xs leading-5 text-balance text-[var(--bo-muted)]">
              {empty.description}
            </p>
          )}
          {empty.action === null ? null : (
            // A menu item, so the arrow keys reach it and choosing it closes the menu.
            <Menu.Item
              onClick={empty.action.onSelect}
              className={buttonClassName(
                "secondary",
                "mt-space-050 min-h-9 cursor-pointer self-start text-xs data-[highlighted]:bg-[var(--bo-panel-2)]",
              )}
            >
              <Icon name={empty.action.icon} className="size-3.5" />
              {empty.action.label}
            </Menu.Item>
          )}
        </div>
      </div>
    );
  }
  const pinnedIdSet = new Set(pinnedIds);
  return listed.items.map((item) => {
    const pinned = pinnedIdSet.has(item.id);
    return (
      <SelectorMenuToggleOption
        key={item.id}
        to={item.to}
        label={item.label}
        detail={item.detail}
        current={item.id === activeId}
        toggle={{
          label: pinned ? `Unpin ${item.label}` : `Pin ${item.label}`,
          icon: "bookmark",
          checked: pinned,
          onCheckedChange: () => {
            onPinnedChange(item, !pinned);
          },
        }}
      />
    );
  });
}

/** A path or file name inside menu prose, kept on one line. */
export function TabPinMenuCode({ children }: { children: string }) {
  return (
    <code className="rounded-[3px] bg-[var(--bo-panel-2)] px-space-050 py-px font-mono text-[11px] whitespace-nowrap text-[var(--bo-fg)]">
      {children}
    </code>
  );
}
