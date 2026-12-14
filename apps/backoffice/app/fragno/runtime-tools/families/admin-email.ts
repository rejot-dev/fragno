import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";
import { z } from "zod";

import { defineCliArgsParser } from "@/fragno/runtime-tools/bash-cli";

import { defineBackofficeRuntimeTool, type BackofficeToolContext } from "../runtime-tools";
import type { AdminRuntime } from "./admin";

type AdminEmailToolContext = BackofficeToolContext<Partial<{ admin: AdminRuntime }>>;

const replaceEmailAddressTool = defineBackofficeRuntimeTool({
  id: "admin.email.replace-address",
  namespace: "admin",
  name: "emailReplaceAddress",
  activity: { label: "Replace email address", target: (input) => input.userId },
  description:
    "Give a person a new email address, three random words, such as after their address gets spam. People keep one address for good and cannot replace it themselves. The old address stops receiving at once and is never issued again.",
  requiredPermissions: [BACKOFFICE_PERMISSION.admin.usersManage],
  inputSchema: z.strictObject({ userId: z.string().trim().min(1) }),
  outputSchema: z.strictObject({ userId: z.string(), address: z.string() }),
  execute: async (input, context: AdminEmailToolContext) => {
    const admin = context.runtimes.admin;
    if (!admin) {
      throw new Error("Admin runtime is not available in this execution context.");
    }
    return await admin.replaceEmailAddress(input);
  },
  adapters: {
    bash: {
      command: "admin.email.replace-address",
      help: {
        summary: "admin.email.replace-address gives a person a new email address.",
        options: [
          {
            name: "user",
            required: true,
            valueRequired: true,
            valueName: "id",
            description: "ID of the user whose address is replaced",
          },
        ],
        examples: ["admin.email.replace-address --user user_123"],
      },
      parse: defineCliArgsParser("admin.email.replace-address", {
        userId: { kind: "string", option: "user", required: true },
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
  replaceEmailAddressTool,
  suspendEmailSendingTool,
  resumeEmailSendingTool,
] as const;
