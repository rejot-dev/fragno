import { STATIC_PATHS } from "@leyway/api/v0/shared/file-system";

import { renderStaticGuidance, type StaticGuidanceAudience } from "@/files/content/static";
import {
  createCodemodeTypeFiles as createCodemodeTypeFilesFromTemplates,
  renderCodemodeStateExcerpt,
} from "@/fragno/codemode/codemode-type-files";
import type { BackofficeRuntimeToolFamily } from "@/fragno/runtime-tools/runtime-tools";

import pageTypes from "../../../content/static/codemode/page.d.ts?raw";
import uiTypes from "../../../content/static/codemode/ui.d.ts?raw";
import workflowAuthoringTypes from "../../../content/static/codemode/workflow-authoring.d.ts?raw";

export const renderCodemodeSystemPrompt = async ({
  audience,
  state,
}: {
  audience: StaticGuidanceAudience;
  state: { readFile(path: string): Promise<string> };
}) =>
  renderStaticGuidance({
    audience,
    codemodeDts: await state.readFile(STATIC_PATHS.codemode.system),
    stateExcerpt: renderCodemodeStateExcerpt(),
  });

/** Generates codemode declarations from the application templates for tests and transient use. */
export function createCodemodeTypeFiles({
  families,
}: {
  families: readonly BackofficeRuntimeToolFamily[];
}) {
  return createCodemodeTypeFilesFromTemplates({
    families,
    authoredTypes: { workflowAuthoring: workflowAuthoringTypes, ui: uiTypes, page: pageTypes },
  });
}
