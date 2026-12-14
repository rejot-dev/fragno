import type { RouterContextProvider } from "react-router";

import type { DurableHookCommands } from "@/backoffice-runtime/object-registry";
import { backofficeRuntimeScopeFromResolvedScope } from "@/backoffice-runtime/resolved-scope";
import { durableHookObjectCommands } from "@/fragno/durable-hook-objects";
import { requireScopeSelection } from "@/layouts/backoffice-shell-request.server";
import { getBackofficeObjects } from "@/worker-runtime/durable-objects";

import {
  resolveDurableHooksScopeSelection,
  type DurableHooksScopeSelection,
} from "./durable-hooks-scope";

/** The hook commands of the object a page's selection names. */
export function selectedDurableHookCommands({
  context,
  selection,
}: {
  context: Readonly<RouterContextProvider>;
  selection: DurableHooksScopeSelection;
}): DurableHookCommands {
  return durableHookObjectCommands(
    getBackofficeObjects(context),
    selection.objectId,
    backofficeRuntimeScopeFromResolvedScope(selection.resolvedScope),
  );
}

export function resolveRequestedSelection(
  context: Readonly<RouterContextProvider>,
  objectId: string | undefined,
) {
  const scope = requireScopeSelection(context);
  return {
    scope,
    requestedSelection: resolveDurableHooksScopeSelection({ scope, objectId }),
  };
}
