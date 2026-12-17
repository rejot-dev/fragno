import { useState } from "react";

import {
  BottomNavigation,
  MobileNavigation,
  SidebarNavigation,
  type NavigationSection,
} from "./navigation";
import {
  BottomNavigationButton,
  BottomNavigationItem,
  type NavigationAction,
  type NavigationItem,
} from "./navigation-item";

export default { title: "Navigation/Main navigation" };

const secondaryItems: NavigationItem[] = [
  { label: "Settings", to: "/settings", icon: "settings", active: false },
];

const footerActions: NavigationAction[] = [
  { label: "Feedback", icon: "message-circle", onClick: () => undefined },
];

const items: NavigationItem[] = [
  { label: "Automations", to: "/automations", icon: "share-2", active: true },
  { label: "Sessions", to: "/sessions", icon: "message-square", active: false },
  { label: "Files", to: "/files", icon: "folder", active: false },
  { label: "Marketplace", to: "/marketplace", icon: "shopping-bag", active: false },
];

const sections = [
  { label: null, items },
  {
    label: "Acme Holding",
    items: [
      { label: "Journal", to: "/books", icon: "book-open", active: false },
      { label: "Accounts", to: "/books/accounts", icon: "list", active: false },
    ],
  },
] satisfies NavigationSection[];

export function Sidebar() {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div className="flex h-[32rem] border border-[color:var(--bo-border)]">
      <SidebarNavigation
        currentSubItems={[]}
        sections={sections}
        footerActions={footerActions}
        secondaryItems={secondaryItems}
        ariaLabel="Backoffice"
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
      />
      <div className="flex-1 p-space-200 text-sm text-[var(--bo-muted)]">Page content</div>
    </div>
  );
}

/** The current section lists its places, its pages' tabs, under its item. */
export function SidebarWithSubItems() {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div className="flex h-[32rem] border border-[color:var(--bo-border)]">
      <SidebarNavigation
        currentSubItems={[
          { id: "public", label: "Public", to: "/marketplace/public", active: true },
          { id: "organization", label: "Organization", to: "/marketplace/org", active: false },
        ]}
        sections={[
          {
            label: null,
            items: items.map((item) => ({ ...item, active: item.label === "Marketplace" })),
          },
        ]}
        footerActions={footerActions}
        secondaryItems={secondaryItems}
        ariaLabel="Backoffice"
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
      />
      <div className="flex-1 p-space-200 text-sm text-[var(--bo-muted)]">Page content</div>
    </div>
  );
}

export function SidebarCollapsed() {
  const [collapsed, setCollapsed] = useState(true);
  return (
    <div className="flex h-[32rem] border border-[color:var(--bo-border)]">
      <SidebarNavigation
        currentSubItems={[]}
        sections={sections}
        footerActions={footerActions}
        secondaryItems={secondaryItems}
        ariaLabel="Backoffice"
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
      />
      <div className="flex-1 p-space-200 text-sm text-[var(--bo-muted)]">Page content</div>
    </div>
  );
}

export function Mobile() {
  return (
    <div className="max-w-md border border-[color:var(--bo-border)] bg-[var(--bo-header-bg)]">
      <MobileNavigation items={items} ariaLabel="Backoffice" />
    </div>
  );
}

// Last in a screen-high column, as on a phone; the last slot opens the destinations that do not fit.
export function Bottom() {
  return (
    <div className="flex min-h-dvh flex-col">
      <div className="flex-1 p-space-200 text-sm text-[var(--bo-muted)]">Page content</div>
      <BottomNavigation ariaLabel="Backoffice" end={null}>
        {items.slice(0, 3).map((item) => (
          <BottomNavigationItem key={item.to} item={item} />
        ))}
        <BottomNavigationButton
          label="More"
          icon="more-horizontal"
          active={false}
          expanded={false}
          onClick={() => undefined}
        />
      </BottomNavigation>
    </div>
  );
}
