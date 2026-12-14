import { defineCliArgsParser } from "@/fragno/runtime-tools/bash-cli";

import {
  backofficeApiOperationToolFields,
  defineBackofficeRuntimeTool,
  defineBackofficeRuntimeToolFamily,
  type BackofficeToolContext,
} from "../runtime-tools";

/** Who reported it: a person, or an agent on its own. */
type FeedbackKind = "person" | "agent";

export type FeedbackRuntime = {
  report(kind: FeedbackKind, report: { message: string; tags: string[] }): Promise<void>;
};

type FeedbackToolContext = BackofficeToolContext<{ feedback?: FeedbackRuntime }>;

function getFeedbackRuntime(context: FeedbackToolContext): FeedbackRuntime {
  const runtime = context.runtimes.feedback;
  if (!runtime) {
    throw new Error("Feedback is not available in this execution context.");
  }
  return runtime;
}

const parseReportArgs = defineCliArgsParser<{ message: string; tag?: string[] }>(
  "feedback.report",
  {
    message: { required: true },
    tag: { kind: "stringArray" },
  },
);

/** Also how the sidebar sends what a person writes there. */
export const reportFeedbackTool = defineBackofficeRuntimeTool({
  ...backofficeApiOperationToolFields("feedback.report"),
  namespace: "feedback",
  name: "report",
  activity: { label: "Send feedback to Leyway", target: ({ tags }) => tags.join(", ") || null },
  execute: async (input, context: FeedbackToolContext) => {
    await getFeedbackRuntime(context).report("person", input);
  },
  adapters: {
    bash: {
      command: "feedback.report",
      help: {
        summary: "feedback.report sends your feedback on Leyway to the Leyway team.",
        options: [
          {
            name: "message",
            required: true,
            valueRequired: true,
            valueName: "text",
            description: "Your feedback, with what you were doing",
          },
          {
            name: "tag",
            valueRequired: true,
            valueName: "tag",
            description:
              "What it is about, such as feature-request or workflows; repeatable, up to 10",
          },
        ],
        examples: [
          'feedback.report --message "I want to rerun a failed workflow from the dashboard." --tag feature-request --tag workflows',
        ],
      },
      parse: (args) => {
        const { message, tag = [] } = parseReportArgs(args);
        return { message, tags: tag };
      },
      // The tool returns nothing, so JSON output reports only that it was sent.
      format: (_output, options) =>
        options.format === "json" || options.print
          ? { data: { sent: true } }
          : { stdout: "Sent to the Leyway team. Thank you!\n" },
    },
  },
});

export const feedbackToolFamily = defineBackofficeRuntimeToolFamily({
  namespace: "feedback",
  tools: [
    reportFeedbackTool,
    defineBackofficeRuntimeTool({
      ...backofficeApiOperationToolFields("feedback.reportIssue"),
      namespace: "feedback",
      name: "reportIssue",
      activity: {
        label: "Report an issue to Leyway",
        target: ({ tags }) => tags.join(", ") || null,
      },
      execute: async (input, context: FeedbackToolContext) => {
        await getFeedbackRuntime(context).report("agent", input);
      },
    }),
  ],
  isAvailable: (context: FeedbackToolContext) => !!context.runtimes.feedback,
});
