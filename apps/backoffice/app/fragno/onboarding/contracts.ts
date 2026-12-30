import { backofficeJurisdictionSchema } from "@leyway/api/v0/shared/scope";
import { z } from "zod";

/** The workflow that onboards a person; each person's instance is named by their user ID. */
export const ONBOARDING_WORKFLOW_NAME = "backoffice-onboarding";

const organizationNameSchema = z.string().trim().min(1).max(100);

/**
 * Every question onboarding may ask, each answered on a page of its own by one event its workflow
 * waits for. Which ones a person is asked follows from their earlier answers; the client questions
 * repeat, once for each client.
 */
export const ONBOARDING_QUESTIONS = {
  /**
   * Who else may act in the person's personal workspace, asked when anyone may: the organizations
   * it is through, which the person continues with or leaves, by ID.
   */
  administration: {
    event: "onboarding.administration",
    schema: z.strictObject({ leave: z.array(z.string().min(1)) }),
  },
  /** On their own, for one organization, or as an agency for its client organizations. */
  usage: {
    event: "onboarding.usage",
    schema: z.strictObject({ usage: z.enum(["personal", "organization", "agency"]) }),
  },
  /** Where the person's Durable Objects, and those of every organization they set up, are kept. */
  jurisdiction: {
    event: "onboarding.jurisdiction",
    schema: z.strictObject({ jurisdiction: backofficeJurisdictionSchema.nullable() }),
  },
  "organization-name": {
    event: "onboarding.organization-name",
    schema: z.strictObject({ name: organizationNameSchema }),
  },
  "agency-name": {
    event: "onboarding.agency-name",
    schema: z.strictObject({ name: organizationNameSchema }),
  },
  /** The next client the agency manages, which onboarding creates before asking anything else. */
  "client-name": {
    event: "onboarding.client-name",
    schema: z.strictObject({ name: organizationNameSchema }),
  },
  /** Whether the agency adds another client or finishes. */
  "more-clients": {
    event: "onboarding.more-clients",
    schema: z.strictObject({ more: z.boolean() }),
  },
  /**
   * Asked by the person's assistant once the app opens: the integration it helps them connect, or
   * null when they skip the rest of onboarding.
   */
  "connect-integration": {
    event: "onboarding.connect-integration",
    schema: z.strictObject({ integration: z.string().trim().min(1).max(200).nullable() }),
  },
  /**
   * Asked by the assistant once an integration is connected: the connection it builds a first
   * workflow with, or null when they skip it.
   */
  "first-workflow": {
    event: "onboarding.first-workflow",
    schema: z.strictObject({ connection: z.string().trim().min(1).max(200).nullable() }),
  },
} as const;

export type OnboardingQuestion = keyof typeof ONBOARDING_QUESTIONS;

export type OnboardingAnswerTo<TQuestion extends OnboardingQuestion> = z.output<
  (typeof ONBOARDING_QUESTIONS)[TQuestion]["schema"]
>;

/** One answer, as the onboarding page submits it. */
export type OnboardingAnswer = {
  [TQuestion in OnboardingQuestion]: {
    question: TQuestion;
    answer: OnboardingAnswerTo<TQuestion>;
  };
}[OnboardingQuestion];

/**
 * The question onboarding asks now. The agency's client questions say which client they are about:
 * the next one's number, or the clients created so far.
 */
export type OnboardingPrompt =
  | {
      question:
        | "administration"
        | "usage"
        | "jurisdiction"
        | "organization-name"
        | "agency-name"
        | "connect-integration";
    }
  | OnboardingFirstWorkflowPrompt
  | { question: "client-name"; client: number }
  | { question: "more-clients"; clients: string[] };

/**
 * The questions the person's assistant asks in the app rather than the onboarding page: onboarding
 * opens the app before them, and finishes once they are answered.
 */
export type OnboardingGuideQuestion = "connect-integration" | "first-workflow";

/**
 * The first workflow, offered once the integration the person asked to connect is: the one they
 * named, and when they asked, which tell their connection from others.
 */
type OnboardingFirstWorkflowPrompt = {
  question: "first-workflow";
  integration: string;
  askedAt: Date;
};

/** What the assistant asks to finish onboarding. */
export type OnboardingGuideStep =
  | { question: "connect-integration" }
  | OnboardingFirstWorkflowPrompt;

/** Where onboarding leaves a person who reaches the app: still to answer the assistant, or done. */
export type AppOnboarding =
  | { status: "onboarding" }
  | { status: "open"; guide: OnboardingGuideStep | null };

/** Where a person's onboarding stands, as its workflow instance records it. */
export type UserOnboardingState =
  | { status: "asking"; prompt: OnboardingPrompt }
  | { status: "setting-up" }
  | { status: "complete" }
  | { status: "failed"; message: string };
