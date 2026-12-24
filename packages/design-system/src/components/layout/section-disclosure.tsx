import { useState, type ReactNode } from "react";

import { Icon } from "../icon";

/**
 * A labelled section shown on demand, ruled off from what it follows rather than boxed, so it stays
 * quiet under the content it explains. Its body mounts only while open, so costly content waits.
 */
export function SectionDisclosure({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);

  return (
    <details
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
      className="group/section border-t border-[color:var(--bo-border)]"
    >
      <summary className="flex w-fit cursor-pointer list-none items-center gap-space-050 pt-space-100 text-xs font-medium text-[var(--bo-muted-2)] marker:hidden hover:text-[var(--bo-fg)] focus-visible:text-[var(--bo-fg)] focus-visible:outline-none">
        <Icon
          name="chevron-right"
          className="size-3.5 transition-transform duration-150 group-open/section:rotate-90"
        />
        {label}
      </summary>
      {open ? <div className="pt-space-100">{children}</div> : null}
    </details>
  );
}
