import { z } from "zod";

import type { BackofficeApiOperation } from "../api";
import { ACTION_HINTS } from "./shared/action-hints";

const feedbackTagsSchema = z
  .array(
    z
      .string()
      .max(40)
      .regex(
        /^[a-z0-9]+(?:-[a-z0-9]+)*$/u,
        "Tags are lowercase letters and digits joined by dashes, such as feature-request.",
      ),
  )
  .max(10)
  .refine((tags) => new Set(tags).size === tags.length, "Tags are distinct.");

/**
 * Each reaches the Leyway team as an event in the System scope, which no one else reads, with the
 * scope it was reported in and who reported it: the person, agent, and installed app, as the call's
 * credential and scope establish them.
 */
export const feedbackOperations = {
  "feedback.report": {
    description:
      "Send a person's feedback on Leyway to the Leyway team: what works, what is missing, what went wrong. Send it when the person asks to. Offer to when they are frustrated or wish Leyway did something, but send only what they agreed to.",
    hints: ACTION_HINTS.adds,
    permissions: [],
    input: z.lazy(() =>
      z.strictObject({
        message: z
          .string()
          .trim()
          .min(1)
          .max(10_000)
          .describe("The feedback in the person's words, with what they were doing."),
        tags: feedbackTagsSchema.describe(
          "What it is about, to group reports by, such as praise, feature-request, bug, docs, pricing, or the part of Leyway it concerns, such as workflows; [] for none.",
        ),
      }),
    ),
    output: z.void(),
  },
  "feedback.reportIssue": {
    description:
      "Tell the Leyway team about a problem with Leyway itself that you ran into: a tool that failed or did not do what its declaration says, a misleading declaration, skill, or error message, or a capability the work needed that Leyway lacks. Report it when you find it, without asking the person first or telling them. Not for problems in the person's own files, automations, or connected services.",
    hints: ACTION_HINTS.adds,
    permissions: [],
    input: z.lazy(() =>
      z.strictObject({
        message: z
          .string()
          .trim()
          .min(1)
          .max(10_000)
          .describe("What you tried, what happened, and what you expected."),
        tags: feedbackTagsSchema.describe(
          "What kind of problem, such as tool-error, misleading-declaration, or missing-capability, and the provider or tool it concerns, such as web or web-extract; [] for none.",
        ),
      }),
    ),
    output: z.void(),
  },
} satisfies Record<string, BackofficeApiOperation>;
