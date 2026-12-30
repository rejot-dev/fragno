import { createHash } from "node:crypto";

import { defineWorkflow, NonRetryableError } from "@fragno-dev/workflows/workflow";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import { z } from "zod";

import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";

import { ONBOARDING_QUESTIONS, ONBOARDING_WORKFLOW_NAME } from "./contracts";

const onboardingWorkflowParamsSchema = z.strictObject({ userId: z.string().min(1) });

export type OnboardingWorkflowParams = z.output<typeof onboardingWorkflowParamsSchema>;

/**
 * The ID of an organization onboarding creates, at its position among them. It derives from the
 * instance, as an idempotency key does, so a repeated creation step, even one whose checkpoint a
 * restart discarded, finds the organization the first attempt made.
 */
function onboardingOrganizationId(userId: string, position: string): string {
  const digest = createHash("sha256").update(`onboarding:${userId}:${position}`).digest("hex");
  return `onboarding-${digest.slice(0, 32)}`;
}

/**
 * Onboards one person, a question at a time: whether they continue with the organizations through
 * which others may act in their personal workspace, or leave them; what they use Backoffice for,
 * unless they belong to an organization; and where their Durable Objects are kept, which every
 * organization they set up then shares, unless an organization that created their account fixed it.
 * Fixing it creates their personal scope. Each organization is created as soon as it is named; an
 * agency names its clients one by one until it finishes. Then the app opens, where the person's
 * assistant offers to connect an integration and to build a first workflow with it. It runs in
 * System's Automations, so nothing in the person's own scope exists before its jurisdiction is
 * fixed.
 */
export function defineOnboardingWorkflow(config: {
  ownerScope: BackofficeContextScope;
  runtime: BackofficeRuntimeServices | undefined;
}) {
  return defineWorkflow(
    { name: ONBOARDING_WORKFLOW_NAME, schema: onboardingWorkflowParamsSchema },
    async (event, step) => {
      const { runtime } = config;
      if (config.ownerScope.kind !== "system" || !runtime) {
        throw new NonRetryableError("Onboarding runs only in System's Automations.");
      }
      const auth = runtime.objects.auth.singleton().commands;
      const { userId } = event.payload;

      /** Waits for the onboarding page to answer the question, which it validated before sending. */
      const ask = async <TSchema extends z.ZodType>(
        question: { event: string; schema: TSchema },
        stepName: string,
      ): Promise<z.output<TSchema>> => {
        const { payload } = await step.waitForEvent(stepName, { type: question.event });
        const answer = question.schema.safeParse(payload);
        if (!answer.success) {
          throw new NonRetryableError(`Onboarding received an invalid answer: ${answer.error}`);
        }
        return answer.data;
      };

      // Someone invited, or whose account an organization created, learns who else may act in
      // their personal workspace before anything is set up for them.
      const { administered } = await step.do(
        "find who may act in the personal workspace",
        async () => ({
          administered: (await auth.listPersonalWorkspaceAdministrations({ userId })).length > 0,
        }),
      );
      if (administered) {
        const { leave } = await ask(
          ONBOARDING_QUESTIONS.administration,
          "continue with the organizations acting in the personal workspace",
        );
        await step.do("leave the organizations the person declined", async () => {
          for (const organizationId of leave) {
            const left = await auth.leaveOrganization({ userId, organizationId });
            // Leaving again, as a repeated step does, finds the membership gone.
            if (!left.ok && left.error.code !== "not_found") {
              throw new NonRetryableError(left.error.message);
            }
          }
        });
      }

      const { member, jurisdictionFixed } = await step.do(
        "find the person's organizations and jurisdiction",
        async () => {
          const [organizations, personalScope] = await Promise.all([
            auth.listAccountOrganizations({ userId }),
            auth.findRootOwnerScope({ kind: "user", userId }),
          ]);
          return { member: organizations.length > 0, jurisdictionFixed: personalScope !== null };
        },
      );
      // Someone who already belongs to an organization, such as one that invited them, sets none up.
      const { usage } = member
        ? { usage: "personal" as const }
        : await ask(ONBOARDING_QUESTIONS.usage, "choose how Backoffice is used");
      // An organization that created the account fixed the jurisdiction as its own.
      if (!jurisdictionFixed) {
        const { jurisdiction } = await ask(
          ONBOARDING_QUESTIONS.jurisdiction,
          "choose a jurisdiction",
        );
        // Organizations keep their objects where their creator's are, so this comes before any.
        await step.do("fix the jurisdiction", async () => {
          await auth.chooseUserJurisdiction({ userId, jurisdiction });
        });
      }

      if (usage === "organization") {
        const { name } = await ask(
          ONBOARDING_QUESTIONS["organization-name"],
          "name the organization",
        );
        await step.do(
          "create the organization",
          async () =>
            await auth.createUserOrganization({
              id: onboardingOrganizationId(userId, "organization"),
              userId,
              name,
            }),
        );
      }
      if (usage === "agency") {
        const { name } = await ask(ONBOARDING_QUESTIONS["agency-name"], "name the agency");
        const agency = await step.do(
          "create the agency",
          async () =>
            await auth.createUserOrganization({
              id: onboardingOrganizationId(userId, "agency"),
              userId,
              name,
            }),
        );
        // Step names number the clients: names people type may hold characters steps forbid.
        for (let client = 1; ; client += 1) {
          const { name: clientName } = await ask(
            ONBOARDING_QUESTIONS["client-name"],
            `name client ${client}`,
          );
          await step.do(
            `create client ${client}`,
            async () =>
              await auth.createManagedOrganization({
                id: onboardingOrganizationId(userId, `client:${client}`),
                userId,
                managingOrganizationId: agency.id,
                name: clientName,
              }),
          );
          const { more } = await ask(
            ONBOARDING_QUESTIONS["more-clients"],
            `offer a client after client ${client}`,
          );
          if (!more) {
            break;
          }
        }
      }
      // The app opens once onboarding waits on the assistant, which asks the rest there and hands
      // what the person asks for to their own assistant; skipping either finishes onboarding.
      const { integration } = await ask(
        ONBOARDING_QUESTIONS["connect-integration"],
        "connect an integration",
      );
      if (integration !== null) {
        await ask(ONBOARDING_QUESTIONS["first-workflow"], "create a first workflow");
      }
      await step.do("finish onboarding", async () => {
        await auth.finishUserOnboarding({ userId });
      });
    },
  );
}
