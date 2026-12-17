import { ButtonLink } from "@leyway/design-system/controls/button";
import { EmptyState } from "@leyway/design-system/feedback/empty-state";
import {
  SurfaceTable,
  SurfaceTableRow,
  type SurfaceTableColumn,
} from "@leyway/design-system/layout/surface-panel";
import { Link, useOutletContext } from "react-router";

import type { SandboxesLayoutContext } from "./layout-context";
import { newSandboxPath, sandboxPath } from "./paths";
import { SandboxActivity, SandboxStatusLight } from "./sandbox-status";

const COLUMNS: readonly SurfaceTableColumn[] = [
  { label: "Computer", align: "start" },
  { label: "Status", align: "start" },
  { label: "Image", align: "start" },
  { label: "Size", align: "start" },
  { label: "Workspace", align: "start" },
  { label: "Activity", align: "start" },
];

export default function BackofficeSandboxesIndex() {
  const { routeScope, sandboxes } = useOutletContext<SandboxesLayoutContext>();
  const newSandbox = (
    <ButtonLink variant="accent" to={newSandboxPath(routeScope)}>
      New computer
    </ButtonLink>
  );

  if (sandboxes.length === 0) {
    return (
      <EmptyState
        title="No computers yet."
        description="Computers are isolated Cloudflare containers for running commands. Agents start them too."
        action={newSandbox}
      />
    );
  }

  // Unboxed, on the page itself: the count and the way to add one head the list.
  return (
    <section aria-label="Computers" className="flex min-w-0 flex-col gap-space-150">
      <div className="flex flex-wrap items-center justify-between gap-space-100">
        <p className="text-sm text-[var(--bo-muted)] tabular-nums">
          {sandboxes.length} {sandboxes.length === 1 ? "computer" : "computers"}
        </p>
        {newSandbox}
      </div>
      <SurfaceTable columns={COLUMNS}>
        {sandboxes.map((sandbox) => (
          <SurfaceTableRow
            key={sandbox.id}
            columns={COLUMNS}
            cells={[
              <Link
                key="id"
                to={sandboxPath(routeScope, sandbox.id)}
                title={sandbox.id}
                className="block max-w-[22rem] truncate font-mono font-semibold text-[var(--bo-fg)] hover:underline"
              >
                {sandbox.id}
              </Link>,
              <SandboxStatusLight key="status" status={sandbox.status} />,
              <span key="image" className="whitespace-nowrap">
                {sandbox.image}
              </span>,
              <span key="size" className="whitespace-nowrap">
                {sandbox.instanceType}
              </span>,
              <span key="workspace" className="whitespace-nowrap">
                {sandbox.workspaceSaved ? "Saved" : "—"}
              </span>,
              <span
                key="activity"
                className={`block max-w-[24rem] truncate text-xs whitespace-nowrap ${
                  sandbox.status === "error" ? "text-[var(--bo-failed)]" : ""
                }`}
              >
                <SandboxActivity sandbox={sandbox} />
              </span>,
            ]}
          />
        ))}
      </SurfaceTable>
    </section>
  );
}
