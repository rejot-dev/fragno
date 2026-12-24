import { beforeEach, describe, expect, test, vi } from "vitest";

import { createBackofficeRequestExecution } from "@/backoffice-runtime/context";

const { readBackofficeAutomationSourceMock } = vi.hoisted(() => ({
  readBackofficeAutomationSourceMock: vi.fn(),
}));

vi.mock("@/fragno/automation/read-backoffice-automation-source", () => ({
  readBackofficeAutomationSource: readBackofficeAutomationSourceMock,
}));

import { loadAutomationScriptSource } from "./data.server";

const mockContext = { get: () => ({ runtime: { objects: {} }, env: {} }) } as never;
const verifiedRequestAuthority = {
  userId: "user-1",
  personalScope: { kind: "user" as const, userId: "user-1", jurisdiction: null },
  scopeRestriction: null,
  role: "user" as const,
  organization: { kind: "org" as const, orgId: "acme-org", jurisdiction: null },
  administeredMember: null,
  expiresAt: new Date("2099-01-01T00:00:00.000Z"),
};
const projectExecution = createBackofficeRequestExecution({
  scope: {
    kind: "project",
    owner: { kind: "org", orgId: "acme-org", jurisdiction: null },
    projectId: "project-1",
  },
  verifiedRequestAuthority,
});

beforeEach(() => {
  readBackofficeAutomationSourceMock.mockReset();
});

describe("automation backoffice workspace data", () => {
  test("rejects org static script source from project scope", async () => {
    const fileSystem = createStubAutomationFileSystem({
      "/static/automations/example.workflow.js": "example",
    });
    readBackofficeAutomationSourceMock.mockImplementation(({ path }) =>
      fileSystem.fs.readFile(path),
    );

    const result = await loadAutomationScriptSource({
      context: mockContext,
      execution: projectExecution,
      scriptId: "automation-script:/static/automations/example.workflow.js",
    });

    expect(result).toEqual({
      script: null,
      scriptError:
        "Automation script '/static/automations/example.workflow.js' is not visible in project scope.",
    });
    expect(fileSystem.readFileCalls).toEqual([]);
  });
});

function createStubAutomationFileSystem(files: Record<string, string>) {
  const readFileCalls: string[] = [];
  const fs = {
    async readFile(path: string) {
      readFileCalls.push(path);
      const content = files[path];
      if (content === undefined) {
        throw new Error(`File not found: ${path}`);
      }
      return content;
    },
  };

  return { fs, readFileCalls };
}
