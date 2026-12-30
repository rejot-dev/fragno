import { ACTION_HINTS } from "@leyway/api/v0/shared/action-hints";
import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";
import { z } from "zod";

import { defineCliArgsParser, readOpaqueStringOption } from "@/fragno/runtime-tools/bash-cli";

import { defineBackofficeRuntimeTool, type BackofficeToolContext } from "../runtime-tools";
import type { AdminRuntime } from "./admin";

type AdminEmailToolContext = BackofficeToolContext<Partial<{ admin: AdminRuntime }>>;

const assignEmailAddressTool = defineBackofficeRuntimeTool({
  id: "admin.email.assign-address",
  namespace: "admin",
  name: "emailAssignAddress",
  activity: { label: "Assign email address", target: (input) => input.userId },
  description:
    "Give a person an email address at the name you choose, such as wilco for wilco@ley.run, or three random words without a name. A person without an address gets one, ready to receive; a person with one moves to the new address, such as after spam, and the old one stops receiving at once. People keep one address for good and cannot choose or replace it themselves. An address is issued once: a replaced one never comes back, to anyone.",
  hints: ACTION_HINTS.replaces,
  requiredPermissions: [BACKOFFICE_PERMISSION.admin.usersManage],
  inputSchema: z.strictObject({
    userId: z.string().trim().min(1),
    name: z
      .string()
      .trim()
      .min(1, "The name is empty. Leave it out for three random words.")
      .nullable()
      .default(null)
      .describe(
        "The part before @: letters, digits, '.', '_' and '-'. Null for three random words.",
      ),
  }),
  outputSchema: z.strictObject({ userId: z.string(), address: z.string() }),
  execute: async (input, context: AdminEmailToolContext) => {
    const admin = context.runtimes.admin;
    if (!admin) {
      throw new Error("Admin runtime is not available in this execution context.");
    }
    return await admin.assignEmailAddress(input);
  },
  adapters: {
    bash: {
      command: "admin.email.assign-address",
      help: {
        summary: "admin.email.assign-address gives a person an email address, or a new one.",
        options: [
          {
            name: "user",
            required: true,
            valueRequired: true,
            valueName: "id",
            description: "ID of the user who gets the address",
          },
          {
            name: "name",
            valueRequired: true,
            valueName: "name",
            description: "The part before @, such as wilco; three random words without it",
          },
        ],
        examples: [
          "admin.email.assign-address --user user_123 --name wilco",
          "admin.email.assign-address --user user_123",
        ],
      },
      parse: defineCliArgsParser("admin.email.assign-address", {
        userId: { kind: "string", option: "user", required: true },
        name: {
          option: "name",
          defaultValue: null,
          // An empty --name, such as an unset script variable, reaches the schema, which refuses it:
          // read as no name, it would retire the person's address for random words.
          read: (parsed, option) =>
            parsed.options.has(option) ? (readOpaqueStringOption(parsed, option) ?? "") : undefined,
        },
      }),
      format: (result, options) =>
        options.format === "json" || options.print
          ? { data: result }
          : { data: result, stdout: `${result.userId} now receives email at ${result.address}.\n` },
    },
  },
});

function defineEmailSendingTool({
  id,
  name,
  label,
  suspended,
  description,
  summary,
}: {
  id: "admin.email.suspend-sending" | "admin.email.resume-sending";
  name: string;
  label: string;
  suspended: boolean;
  description: string;
  summary: string;
}) {
  return defineBackofficeRuntimeTool({
    id,
    namespace: "admin",
    name,
    activity: { label, target: (input) => input.userId },
    description,
    // Setting the same state again changes nothing, but suspending stops the person's email.
    hints: suspended ? ACTION_HINTS.replaces : ACTION_HINTS.ensures,
    requiredPermissions: [BACKOFFICE_PERMISSION.admin.usersManage],
    inputSchema: z.strictObject({ userId: z.string().trim().min(1) }),
    outputSchema: z.strictObject({ userId: z.string(), sendingSuspended: z.boolean() }),
    execute: async (input, context: AdminEmailToolContext) => {
      const admin = context.runtimes.admin;
      if (!admin) {
        throw new Error("Admin runtime is not available in this execution context.");
      }
      return await admin.setEmailSending({ ...input, suspended });
    },
    adapters: {
      bash: {
        command: id,
        help: {
          summary,
          options: [
            {
              name: "user",
              required: true,
              valueRequired: true,
              valueName: "id",
              description: "ID of the user whose address sends or stops",
            },
          ],
          examples: [`${id} --user user_123`],
        },
        parse: defineCliArgsParser(id, {
          userId: { kind: "string", option: "user", required: true },
        }),
        format: (result, options) =>
          options.format === "json" || options.print
            ? { data: result }
            : {
                data: result,
                stdout: `${result.userId}'s email address ${result.sendingSuspended ? "no longer sends" : "sends again"}; it still receives.\n`,
              },
      },
    },
  });
}

const suspendEmailSendingTool = defineEmailSendingTool({
  id: "admin.email.suspend-sending",
  name: "emailSuspendSending",
  label: "Suspend email sending",
  suspended: true,
  description:
    "Stop a person sending from their email address, such as after spam complaints. It still receives. A recipient marking their email as spam does this on its own.",
  summary: "admin.email.suspend-sending stops a person sending from their email address.",
});

const resumeEmailSendingTool = defineEmailSendingTool({
  id: "admin.email.resume-sending",
  name: "emailResumeSending",
  label: "Resume email sending",
  suspended: false,
  description:
    "Let a person send from their email address again, after support suspended it or a recipient marked their email as spam.",
  summary: "admin.email.resume-sending lets a person send from their email address again.",
});

export const adminEmailRuntimeTools = [
  assignEmailAddressTool,
  suspendEmailSendingTool,
  resumeEmailSendingTool,
] as const;
