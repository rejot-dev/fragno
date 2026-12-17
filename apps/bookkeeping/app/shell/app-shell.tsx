import { ButtonLink } from "@leyway/design-system/controls/button";
import { Select } from "@leyway/design-system/controls/select";
import { Icon } from "@leyway/design-system/icon";
import {
  MobileNavigation,
  SidebarNavigation,
  type NavigationSection,
} from "@leyway/design-system/navigation/navigation";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";

import { MODE_LABELS } from "./modes";
import type { ShellData } from "./shell.server";

/**
 * The frame every signed-in area shares: the place, a switcher between places, who is signed in,
 * and the area's own navigation. Narrow screens show only the last section's destinations, the
 * ones of where the reader is.
 */
export function AppShell({
  shell,
  sections,
  ariaLabel,
  children,
}: {
  shell: ShellData;
  sections: NavigationSection[];
  ariaLabel: string;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const navigate = useNavigate();
  const { place, places, user } = shell;
  return (
    <div className="workspace-layout">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="workspace-header sticky top-0 z-30 flex h-16 items-center justify-between gap-space-100 border-b border-[var(--bo-border)] bg-[var(--bo-header-bg)] px-space-150 sm:px-space-200">
        <div className="flex min-w-0 items-center gap-space-150">
          <Link to={place.path} className="brand">
            <Icon name="book-open" className="size-5" />
            Bookkeeping
          </Link>
          <Select
            aria-label="Switch place"
            className="hidden w-64 sm:flex"
            density="compact"
            options={places.map(({ mode, name, path }) => ({
              label: `${MODE_LABELS[mode]}: ${name}`,
              value: path,
            }))}
            value={place.path}
            onValueChange={(path) => {
              if (path !== null && path !== place.path) {
                void navigate(path);
              }
            }}
          />
        </div>
        <ButtonLink variant="secondary" to="/account" className="max-w-48">
          <span className="truncate">{user.name}</span>
        </ButtonLink>
      </header>
      <div className="border-b border-[var(--bo-border)] min-[960px]:hidden">
        <MobileNavigation items={sections.at(-1)?.items ?? []} ariaLabel={ariaLabel} />
      </div>
      <div className="flex min-w-0">
        <div className="hidden min-[960px]:contents">
          <SidebarNavigation
            currentSubItems={[]}
            sections={sections}
            footerActions={[]}
            secondaryItems={[]}
            ariaLabel={ariaLabel}
            collapsed={collapsed}
            onCollapsedChange={setCollapsed}
          />
        </div>
        <main
          id="main-content"
          className="min-w-0 flex-1 p-space-150 sm:p-space-200 lg:p-space-300"
        >
          <div className="mx-auto max-w-6xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
