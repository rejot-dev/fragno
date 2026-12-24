// @vitest-environment happy-dom

import { afterEach, assert, describe, test } from "vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { resolveFilesContentRenderer, type FilesContentPreview } from "./content-renderers";

afterEach(cleanup);

describe("workflow file preview", () => {
  test("switches between graph and code tabs", () => {
    const preview: FilesContentPreview = {
      title: "daily-digest.workflow.js",
      contentType: "text/javascript",
      metadata: null,
      textContent: `defineWorkflow({ name: "daily-digest" }, async (_event, step) => {
  await step.do("Send digest", async () => undefined);
});`,
      inlineHref: null,
      workflowRouting: { status: "unavailable" },
      pageHref: null,
    };
    const renderer = resolveFilesContentRenderer(preview);
    assert(renderer);

    render(renderer.render(preview));

    assert.equal(screen.getByRole("tab", { name: "Graph" }).getAttribute("aria-selected"), "true");
    assert(screen.getByLabelText("Workflow graph"));
    assert.equal(screen.queryByLabelText("Workflow code"), null);

    fireEvent.click(screen.getByRole("tab", { name: "Code" }));

    assert.equal(screen.getByRole("tab", { name: "Code" }).getAttribute("aria-selected"), "true");
    assert(screen.getByLabelText("Workflow code").textContent?.includes("defineWorkflow"));
    assert.equal(screen.queryByLabelText("Workflow graph"), null);
  });
});
