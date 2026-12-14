import { describe, expect, test } from "vitest";

import { WORKSPACE_PATHS } from "@leyway/api/v0/shared/file-system";

import { createBackofficeSystemExecution } from "@/backoffice-runtime/context";

import { readAutomationScript } from "./automation-source";
import { createTestAutomationSourceReader } from "./test-automation-source-reader.test-utils";

const execution = createBackofficeSystemExecution({ kind: "system" });

describe("automation source", () => {
  test("reads a workspace automation by relative path", async () => {
    const sourceReader = createTestAutomationSourceReader({
      [`${WORKSPACE_PATHS.automations}/lazy.workflow.js`]: "export default async () => undefined;",
    });

    await expect(
      readAutomationScript(sourceReader, { execution, scriptPath: "lazy.workflow.js" }),
    ).resolves.toEqual({
      absolutePath: `${WORKSPACE_PATHS.automations}/lazy.workflow.js`,
      body: "export default async () => undefined;",
    });
  });

  test("reads an automation by absolute path", async () => {
    const absolutePath = "/static/automations/project.workflow.js";
    const sourceReader = createTestAutomationSourceReader({
      [absolutePath]: "export default async () => undefined;",
    });

    await expect(
      readAutomationScript(sourceReader, { execution, scriptPath: absolutePath }),
    ).resolves.toEqual({
      absolutePath,
      body: "export default async () => undefined;",
    });
  });
});
