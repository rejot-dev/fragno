import { assert, describe, it } from "vitest";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { SourceRange, StepNode } from "@fragno-dev/workflow-visualizer-tokens";

import { WorkflowStepCard } from "./workflow-step-card";

const source: SourceRange = {
  path: "automations/runtime-tools.workflow.js",
  start: { offset: 0, line: 1, column: 0 },
  end: { offset: 20, line: 1, column: 20 },
};

const step: StepNode = {
  id: "step:configure",
  kind: "step",
  label: "configure",
  stepType: "do",
  workflowName: "runtime-tools",
  order: 1,
  sourceOrder: 1,
  parentId: "workflow:runtime-tools",
  source,
  meta: {},
  analysis: { status: "complete", invocations: [], returns: [] },
  construction: { status: "complete", phase: "complete" },
};

describe("WorkflowStepCard", () => {
  it("renders a generated interface inline and filters $ui from its collapsed output", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkflowStepCard, {
        step,
        runState: {
          status: "completed",
          attempts: 1,
          emissionCount: 0,
          current: false,
          result: {
            recordId: "record-1",
            $ui: {
              version: 1,
              state: {},
              spec: {
                root: "metric",
                elements: {
                  metric: {
                    type: "Metric",
                    props: { label: "Orders", value: "24" },
                    children: [],
                  },
                },
              },
            },
          },
        },
      }),
    );

    assert.include(markup, "data-workflow-step-generated-ui");
    assert.include(markup, 'aria-label="Orders"');
    assert.include(markup, 'data-workflow-output="true"');
    assert.include(markup, "&quot;recordId&quot;: &quot;record-1&quot;");
    assert.notInclude(markup, "&quot;$ui&quot;");
  });
});
