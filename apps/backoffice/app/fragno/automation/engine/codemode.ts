import type { RemoteWorkflowStepHost } from "@fragno-dev/workflows/remote-workflow";
import type { WorkflowEvent } from "@fragno-dev/workflows/workflow";

import type { NpmDependencyMap } from "@/backoffice-runtime/dynamic-workers/npm-dependencies";
import type { CodemodeRunOrigin } from "@/fragno/codemode/codemode-fragment";
import type { CodemodeRunner } from "@/fragno/codemode/codemode-object-execute";
import { runBackofficeCodemodeWorkflow } from "@/fragno/codemode/workflow-execute";
import type { CodemodeWorkflowProgram } from "@/fragno/codemode/workflow-program";
import type { AutomationScriptHostContext } from "@/fragno/runtime-tools/automation-host";
import { createBackofficeToolContext } from "@/fragno/runtime-tools/tool-context";
import { runtimeToolFamilies } from "@/fragno/runtime-tools/tool-families";

export const executeWorkflowCodemodeAutomation = async ({
  program,
  dependencies,
  context,
  stepContext,
  codemode,
  origin,
  workflowEvent,
  remote,
}: {
  program: Pick<CodemodeWorkflowProgram, "filename" | "modules">;
  dependencies?: NpmDependencyMap;
  context: AutomationScriptHostContext;
  /** What the step `stepKey`'s callback acts with, in place of `context`. */
  stepContext: (stepKey: string) => AutomationScriptHostContext;
  codemode: CodemodeRunner;
  origin: CodemodeRunOrigin;
  workflowEvent: WorkflowEvent<unknown>;
  remote: RemoteWorkflowStepHost;
}): Promise<unknown> => {
  const toolContext = createBackofficeToolContext(context);
  return await runBackofficeCodemodeWorkflow({
    program,
    dependencies,
    event: { ...workflowEvent, id: context.automation.event.id },
    remote,
    codemode,
    origin,
    allowedHooks: [],
    families: runtimeToolFamilies,
    toolContext,
    stepToolContext: (stepKey) => createBackofficeToolContext(stepContext(stepKey)),
  });
};
