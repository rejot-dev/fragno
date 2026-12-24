// oxlint-disable-next-line typescript/triple-slash-reference -- Published codemode declarations define globals, not an importable module.
/// <reference path="../../../content/static/codemode/providers/packages.d.ts" />
// oxlint-disable-next-line typescript/triple-slash-reference -- Published codemode declarations define globals, not an importable module.
/// <reference path="../../../content/static/codemode/providers/marketplace.d.ts" />
// oxlint-disable-next-line typescript/triple-slash-reference -- Published codemode declarations define globals, not an importable module.
/// <reference path="../../../content/static/codemode/providers/router.d.ts" />

import { describe, expect, expectTypeOf, test, assert } from "vitest";

import { createRuntimeToolFamilyReference } from "./reference";
import type { BackofficeRuntimeToolFamily } from "./runtime-tools";
import { runtimeToolFamilies } from "./tool-families";

const findBashFamily = (namespace: string): BackofficeRuntimeToolFamily => {
  const families = runtimeToolFamilies.filter((candidate) => candidate.namespace === namespace);
  if (!families.length) {
    throw new Error(`Missing bash family '${namespace}'`);
  }
  return {
    namespace,
    tools: families.flatMap((family) => family.tools),
  };
};

describe("runtime tool reference generation", () => {
  test("publishing declarations expose concrete paths, System overrides, and asynchronous workflow references", () => {
    expectTypeOf<MarketplacePublishInput["packageRoot"]>().toEqualTypeOf<string>();
    expectTypeOf<
      Extract<MarketplacePublishOutput, { state: "requested" | "published" }>["workflowScope"]
    >().toEqualTypeOf<{ kind: "system" }>();
    const reference = createRuntimeToolFamilyReference({ family: findBashFamily("marketplace") });
    const publish = reference.tools.find((tool) => tool.id === "marketplace.publish");
    assert(publish);
    expect(publish.bash?.options.map((option) => option.name)).toEqual([
      "package-root",
      "visibility",
      "dry-run",
      "skip-author-check",
      "skip-version-check",
    ]);
    assert(publish.codemode.inputType.includes("packageRoot: string;"));
    assert(!publish.codemode.inputType.includes("packageRoot: unknown;"));
  });
  test("forward accepts take senders as their input, without a jurisdiction", () => {
    // The sender's scope defaults its jurisdiction, so the input form is a type of its own.
    expectTypeOf<{
      id: "alice";
      name: "Alice";
      from: { kind: "scope"; scope: { kind: "user"; userId: "alice" } };
    }>().toExtend<RouterAcceptsCreateInput>();
    expectTypeOf<{
      kind: "scope";
      scope: { kind: "user"; userId: "alice" };
    }>().not.toExtend<AutomationForwardSenders>();
  });

  test("generated package installation paths can be passed to filesystem tools", () => {
    expectTypeOf<PackagesInstallOutput["installationRoot"]>().toEqualTypeOf<string>();
    expectTypeOf<
      PackagesLsOutput["installations"][number]["installationRoot"]
    >().toEqualTypeOf<string>();
    const reference = createRuntimeToolFamilyReference({ family: findBashFamily("packages") });
    for (const tool of reference.tools) {
      assert(tool.codemode.outputType.includes("installationRoot: string;"));
      assert(!tool.codemode.outputType.includes("installationRoot: unknown;"));
    }
  });
});
