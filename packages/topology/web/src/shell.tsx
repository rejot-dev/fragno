import { Callout } from "@leyway/design-system/feedback/callout";
import { BackofficeStatusLight } from "@leyway/design-system/feedback/status-light";
import { Icon } from "@leyway/design-system/icon";
import { SidebarNavigation } from "@leyway/design-system/navigation/navigation";
import { Suspense, useState } from "react";
import { Link, Outlet, useLocation, useRouteError } from "react-router";

import { useExplorerStatus, useOptionalReport, useReportError } from "./data.tsx";

const PAGES = [
  { label: "Overview", to: "/", icon: "home" },
  { label: "System", to: "/system", icon: "layers" },
  { label: "Endpoints", to: "/endpoints", icon: "list" },
  { label: "Map", to: "/map", icon: "share-2" },
  { label: "Findings", to: "/findings", icon: "alert-triangle" },
  { label: "Stores", to: "/stores", icon: "database" },
] as const;

/** The frame of every page: navigation, the analysis' status, and its error when it failed. */
export function Shell() {
  const [collapsed, setCollapsed] = useState(false);
  const { pathname } = useLocation();
  const status = useExplorerStatus();
  const report = useOptionalReport();
  const reportError = useReportError();
  const current = pathname === "/endpoint" ? "/endpoints" : pathname;

  return (
    <div className="min-h-screen">
      <header className="gap-space-200 px-space-200 sticky top-0 z-30 flex h-16 items-center justify-between border-b border-[var(--bo-border)] bg-[var(--bo-header-bg)]">
        <Link to="/" className="gap-space-100 flex min-w-0 items-center font-semibold">
          <Icon name="git-merge" className="size-5" />
          Topology
          {report ? (
            <span className="truncate font-mono text-xs font-normal text-[var(--bo-muted-2)]">
              {report.root}
            </span>
          ) : null}
        </Link>
        <AnalysisStatus />
      </header>
      <div className="flex min-w-0">
        <SidebarNavigation
          sections={[
            {
              label: null,
              items: PAGES.map((page) => ({ ...page, active: current === page.to })),
            },
          ]}
          footerActions={[]}
          secondaryItems={[]}
          ariaLabel="Pages"
          collapsed={collapsed}
          onCollapsedChange={setCollapsed}
        />
        <main className="p-space-300 min-w-0 flex-1">
          {status.error ? (
            <div className="mb-space-300">
              <Callout tone="failed" title="The last analysis failed; this is the one before it.">
                <pre className="mt-space-100 max-h-64 overflow-auto font-mono text-xs whitespace-pre-wrap">
                  {status.error}
                </pre>
              </Callout>
            </div>
          ) : null}
          {reportError ? (
            <div className="mb-space-300">
              <Callout tone="failed" title="The newest report could not be loaded.">
                {reportError} Reload the page to try again.
              </Callout>
            </div>
          ) : null}
          {report ? (
            <Suspense fallback={<Waiting text="Loading…" />}>
              <Outlet />
            </Suspense>
          ) : reportError ? null : (
            <Waiting text={status.analyzing ? "Analyzing…" : "Loading the report…"} />
          )}
        </main>
      </div>
    </div>
  );
}

/** Shown in place of the shell when a page fails to render. */
export function ErrorPage() {
  const error = useRouteError();
  return (
    <main className="p-space-300">
      <Callout tone="failed" title="This page failed to render.">
        <pre className="mt-space-100 max-h-64 overflow-auto font-mono text-xs whitespace-pre-wrap">
          {error instanceof Error ? (error.stack ?? error.message) : String(error)}
        </pre>
        <Link to="/" className="mt-space-100 inline-block underline">
          Back to the overview
        </Link>
      </Callout>
    </main>
  );
}

function AnalysisStatus() {
  const status = useExplorerStatus();
  const report = useOptionalReport();
  if (status.analyzing) {
    return (
      <BackofficeStatusLight tone="waiting" role="status">
        Analyzing…
      </BackofficeStatusLight>
    );
  }
  if (status.error) {
    return (
      <BackofficeStatusLight tone="failed" role="status">
        Analysis failed
      </BackofficeStatusLight>
    );
  }
  return (
    <BackofficeStatusLight tone="live" role="status">
      {report
        ? `${report.stats.modules} modules in ${report.stats.durationMs} ms · watching`
        : "Watching"}
    </BackofficeStatusLight>
  );
}

function Waiting({ text }: { text: string }) {
  return <p className="text-sm text-[var(--bo-muted)]">{text}</p>;
}
