import type { AppActionsDeclaration } from "@leyway/api/v0/apps";

import { compileIntegrationActionSchema } from "@/fragno/runtime-tools/families/integrations/integration-action-json-schema";

/**
 * Apps' actions are validated with the same compiler integrations.execute uses, so a contract it
 * cannot enforce is rejected when declared rather than published unchecked.
 */
export function assertAppActionContractsEnforceable(actions: AppActionsDeclaration) {
  if (actions.kind === "none") {
    return;
  }
  for (const action of actions.actions) {
    if (action.inputSchema.type !== "object") {
      throw new Error(`App action '${action.id}' must declare an object input schema.`);
    }
    for (const [label, schema] of [
      ["input", action.inputSchema],
      ["output", action.outputSchema],
    ] as const) {
      if (compileIntegrationActionSchema(schema) === null) {
        throw new Error(
          `App action '${action.id}' has an ${label} schema Backoffice cannot validate. Use JSON Schema 2020-12 or draft-07 without $dynamicRef, $vocabulary, or unresolved references.`,
        );
      }
    }
  }
}
