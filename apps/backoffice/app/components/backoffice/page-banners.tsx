import { NewerBuildBanner } from "@leyway/design-system/feedback/newer-build-banner";
import { useSyncExternalStore } from "react";

import type { BackofficeResolvedScope } from "@/backoffice-runtime/resolved-scope";
import type { AdministeredMember, BackofficeMeData, Organization } from "@/fragno/auth/contracts";
import { $supersededByNewerBuild } from "@/fragno/lofi/browser-replica";

import { AdministeredWorkspaceBanner } from "./administered-workspace-banner";

function notSuperseded() {
  return false;
}

/**
 * The warnings above every page. A page superseded by a newer build only asks for the reload: the
 * reloaded page shows the others again.
 */
export function PageBanners({
  me,
  resolvedScope,
  administeredMember,
}: {
  me: BackofficeMeData | null;
  resolvedScope: BackofficeResolvedScope<Organization> | null;
  administeredMember: AdministeredMember | null;
}) {
  const superseded = useSyncExternalStore(
    (listener) => $supersededByNewerBuild.listen(listener),
    () => $supersededByNewerBuild.get(),
    notSuperseded,
  );
  if (superseded) {
    return (
      <NewerBuildBanner
        onReload={() => {
          window.location.reload();
        }}
      />
    );
  }
  return (
    <AdministeredWorkspaceBanner
      me={me}
      resolvedScope={resolvedScope}
      administeredMember={administeredMember}
    />
  );
}
