import { BarButton } from "@fragno-private/design-system/controls/bar-button";
import {
  SideDrawerHeader,
  useSideDrawerFullWidth,
} from "@fragno-private/design-system/overlays/side-drawer";
import type { ReactNode } from "react";

/**
 * The agent drawer's toolbar, laid out as the top bar: full-height cells ruled off from each
 * other. `start` is the agent it shows and what to show of it; the drawer's own controls end it:
 * full width, where the screen has room for anything else, and close.
 */
export function AgentDrawerHeader({
  start,
  fullWidth,
  onClose,
}: {
  start: ReactNode | null;
  /** False where the drawer only ever covers the screen. */
  fullWidth: boolean;
  onClose: () => void;
}) {
  return (
    <SideDrawerHeader>
      {/* Flush with the drawer's edges, past the header's padding, as the top bar's cells are. */}
      <div className="-ml-space-100 flex min-w-0 flex-1 items-stretch self-stretch">{start}</div>
      <div className="-mr-space-100 flex shrink-0 items-stretch self-stretch">
        {fullWidth ? <FullWidthButton /> : null}
        <BarButton
          side="end"
          icon="x"
          label="Close agent drawer"
          text={null}
          pressed={null}
          onClick={onClose}
        />
      </div>
    </SideDrawerHeader>
  );
}

function FullWidthButton() {
  const fullWidth = useSideDrawerFullWidth();
  if (fullWidth === null) {
    return null;
  }
  return (
    <BarButton
      side="end"
      icon={fullWidth.full ? "minimize-2" : "maximize-2"}
      label={fullWidth.full ? "Exit full screen" : "Full screen"}
      text={null}
      pressed={null}
      onClick={fullWidth.toggle}
    />
  );
}
