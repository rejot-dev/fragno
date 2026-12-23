import { BarButton } from "@leyway/design-system/controls/bar-button";
import {
  SideDrawerHeader,
  useSideDrawerFullWidth,
} from "@leyway/design-system/overlays/side-drawer";

import type { AgentDrawerAssistant } from "./agent-drawer";
import { DrawerAssistantFace } from "./drawer-assistant-face";

/**
 * The agent drawer's toolbar, laid out as the top bar: full-height cells ruled off from each
 * other. At its full width the drawer covers the top bar's face, so the face comes in at the
 * toolbar's start instead. The drawer's own controls end it: full width, where the screen has room
 * for anything else, and close.
 */
export function AgentDrawerHeader({
  assistant,
  fullWidth,
  onClose,
}: {
  /** Whose assistant the drawer holds, for the face; null where the page has none. */
  assistant: AgentDrawerAssistant | null;
  /** False where the drawer only ever covers the screen. */
  fullWidth: boolean;
  onClose: () => void;
}) {
  return (
    <SideDrawerHeader>
      {/* Flush with the drawer's edges, past the header's padding, as the top bar's cells are. */}
      <div className="-ml-space-100 flex min-w-0 flex-1 items-stretch self-stretch">
        {fullWidth ? <FullWidthFace assistant={assistant} onClose={onClose} /> : null}
      </div>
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

/** The top bar's face, which closes the agent as it does there, while the drawer covers it. */
function FullWidthFace({
  assistant,
  onClose,
}: {
  assistant: AgentDrawerAssistant | null;
  onClose: () => void;
}) {
  const fullWidth = useSideDrawerFullWidth();
  if (fullWidth === null || !fullWidth.full) {
    return null;
  }
  return (
    <button
      type="button"
      aria-label="Close agent"
      title="Close agent (⌘I)"
      onClick={onClose}
      // Sized and ruled as the top bar's face cell (top-bar.tsx); app.css slides it in.
      className="bo-agent-drawer-face flex w-16 shrink-0 cursor-pointer items-center justify-center overflow-hidden border-r border-[color:var(--bo-border)] bg-[color:var(--bo-sidebar-bg)] outline-none"
    >
      <DrawerAssistantFace assistant={assistant} />
    </button>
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
