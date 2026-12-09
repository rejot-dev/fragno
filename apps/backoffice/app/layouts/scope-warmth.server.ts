import { backofficeScopeRootOwner, type BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import {
  type BackofficeObjectBindingName,
  type BackofficeObjectHandle,
  isBackofficeObjectAvailableInContext,
  type WarmableCommands,
} from "@/backoffice-runtime/object-registry";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";

/** Starts the objects behind a scope's section pages, so the first page to use one need not. */
export async function warmScopeObjects(
  { objects, config }: BackofficeRuntimeServices,
  scope: BackofficeContextScope,
) {
  const warmable: Array<
    [
      BackofficeObjectBindingName,
      { for(scope: BackofficeContextScope): BackofficeObjectHandle<WarmableCommands> },
    ]
  > = [
    ["API", objects.api],
    ["CODEMODE", objects.codemode],
    ["PI_MANAGER", objects.piManager],
    ["SANDBOX_MANAGER", objects.sandboxManager],
    ["UPLOAD", objects.upload],
  ];
  // Prompts and model calls check usage limits on the owner's ledger before they start.
  const owner = backofficeScopeRootOwner(scope);
  await Promise.all([
    ...warmable
      .filter(([binding]) => isBackofficeObjectAvailableInContext(binding, scope))
      .map(([, scoped]) => scoped.for(scope).commands.warm()),
    ...(owner && config.bindings.billing ? [objects.billing.for(owner).commands.warm()] : []),
  ]);
}
