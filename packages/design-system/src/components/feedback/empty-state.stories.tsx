import { Button } from "../controls/button";
import { SurfacePanel } from "../layout/surface-panel";
import { EmptyState } from "./empty-state";

export default { title: "Feedback/Empty State" };

export function Default() {
  return (
    <EmptyState
      title="No published automations yet."
      description="Published packages will appear here when they are ready to install."
      action={null}
    />
  );
}

export function InPanelWithAction() {
  return (
    <SurfacePanel caption="0 sandboxes" actions={null}>
      <EmptyState
        title="No sandboxes yet."
        description="Sandboxes are isolated Cloudflare containers for running commands. Agents start them too."
        action={<Button variant="accent">New sandbox</Button>}
      />
    </SurfacePanel>
  );
}
