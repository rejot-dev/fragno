import { UNALLOCATED } from "@fragno-dev/backoffice-api/v0/shared/allocation";

import { unrestrictedBackofficeAuthorityResolver } from "@/backoffice-runtime/authority-resolver";
import { BackofficeKernel, noopBackofficeKernelObserver } from "@/backoffice-runtime/kernel";

import type { BashHostContext } from "./bash-host";

const EMPTY_BASH_HOST_KERNEL = new BackofficeKernel({
  authorityResolver: unrestrictedBackofficeAuthorityResolver,
  kernelObserver: noopBackofficeKernelObserver,
});

export const EMPTY_BASH_HOST_CONTEXT: BashHostContext = {
  execution: {
    kind: "deferred" as const,
    scopeRestriction: null,
    allocation: UNALLOCATED,
    scope: { kind: "system" },
    actors: {
      initiator: { scope: "internal", type: "system", id: "backoffice", role: "initiator" },
      principal: null,
      delegation: [],
    },
  },
  backofficeKernel: EMPTY_BASH_HOST_KERNEL,
  createBackofficeScopedContext: (scope) => ({
    ...EMPTY_BASH_HOST_CONTEXT,
    execution: { ...EMPTY_BASH_HOST_CONTEXT.execution, scope },
  }),
  resolveRootOwner: async () => null,
  apps: null,
  backoffice: null,
  automation: null,
  automations: null,
  workflow: null,
  durableHooks: null,
  integrations: null,
  marketplace: null,
  packages: null,
  otp: null,
  pi: null,
  projects: null,
  sandbox: null,
};
