import type { BackofficeRouteScope } from "@/backoffice-runtime/route-scope";

import type { SandboxView } from "./sandbox-model";

export type ComputersLayoutContext = {
  routeScope: BackofficeRouteScope;
};

export type SandboxesLayoutContext = {
  routeScope: BackofficeRouteScope;
  sandboxes: SandboxView[];
};
