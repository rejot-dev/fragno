import { STATIC_PATHS } from "@leyway/api/v0/shared/file-system";

import { createCodemodeStaticTypeFiles } from "@/fragno/codemode/codemode-type-files";
import { runtimeToolFamilies } from "@/fragno/runtime-tools/tool-families";
import { generateBackofficeTerminalCommandSpecJson } from "@/routes/backoffice/terminal-command-spec-generation";

/** Generates checked-in static files from their canonical runtime definitions. */
export function generateBackofficeStaticFiles() {
  return [
    ...createCodemodeStaticTypeFiles({ families: runtimeToolFamilies }),
    {
      path: STATIC_PATHS.terminalSpec,
      content: generateBackofficeTerminalCommandSpecJson(),
    },
  ];
}
