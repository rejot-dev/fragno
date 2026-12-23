import { useState, type ReactNode } from "react";

/** A labelled section shown on demand. Its body mounts only while open, so costly content waits. */
export function SectionDisclosure({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);

  return (
    <details
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
      className="group/section border border-[color:var(--bo-border)] bg-[var(--bo-panel)]"
    >
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-space-100 px-space-100 marker:hidden">
        <span className="text-xs font-medium text-[var(--bo-muted)]">{label}</span>
        <span className="text-xs font-medium text-[var(--bo-muted)]">
          <span className="group-open/section:hidden">Show</span>
          <span className="hidden group-open/section:inline">Hide</span>
        </span>
      </summary>
      {open ? (
        <div className="border-t border-[color:var(--bo-border)] p-space-100">{children}</div>
      ) : null}
    </details>
  );
}
