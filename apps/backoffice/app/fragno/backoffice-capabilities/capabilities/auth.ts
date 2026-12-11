import {
  backofficeProvisioningOperations,
  type BackofficeProvisioningOperationId,
} from "@leyway/api/v0/provisioning";
import {
  backofficePublishingOperations,
  type BackofficePublishingOperationId,
} from "@leyway/api/v0/publishing";
import { backofficeOrganizationScopeSchema } from "@leyway/api/v0/shared/scope";
import { z } from "zod";

import { githubActionsJobSchema } from "@/fragno/apps/github-actions-oidc";
import type { BackofficeCapability } from "@/fragno/backoffice-capabilities/backoffice-capabilities";
import { createDurableHookRepositoryFromCommands } from "@/fragno/durable-hook-command-repository";

export const AUTH_AUTOMATION_SOURCE = "auth" as const;
export const AUTH_AUTOMATION_EVENT_ORGANIZATION_CREATED = "organization.created" as const;
export const AUTH_AUTOMATION_EVENT_ORGANIZATION_UPDATED = "organization.updated" as const;

/** First-party apps' provisioning, recorded in the System scope as its audit trail. */
export const PROVISIONING_AUTOMATION_SOURCE = "provisioning" as const;
export const PROVISIONING_AUTOMATION_EVENTS = {
  "organizations.provision": {
    eventType: "organization.provisioned",
    label: "Organization provisioned",
  },
  "organizations.provisionForInvitee": {
    eventType: "organization.provisionedForInvitee",
    label: "Organization provisioned for an invited owner",
  },
  "organizations.provisionManaged": {
    eventType: "organization.provisionedManaged",
    label: "Managed organization provisioned",
  },
  "organizations.listManaged": null,
  "projects.provision": { eventType: "project.provisioned", label: "Project provisioned" },
  "invitations.create": { eventType: "invitation.created", label: "Invitation created" },
  "invitations.send": { eventType: "invitation.sent", label: "Invitation sent" },
  "invitations.accept": { eventType: "invitation.accepted", label: "Invitation accepted" },
} as const satisfies Record<
  BackofficeProvisioningOperationId,
  { eventType: string; label: string } | null
>;

/** Apps' trusted publishers releasing them, recorded in the System scope as its audit trail. */
export const PUBLISHING_AUTOMATION_SOURCE = "publishing" as const;
export const PUBLISHING_AUTOMATION_EVENTS = {
  "app.get": null,
  "app.updateActions": { eventType: "app.actionsPublished", label: "App actions published" },
  "packages.publish": {
    eventType: "app.packagePublishRequested",
    label: "App package publication requested",
  },
  "packages.status": null,
} as const satisfies Record<
  BackofficePublishingOperationId,
  { eventType: string; label: string } | null
>;

const appInitiatorActorSchema = z.object({
  scope: z.literal("internal"),
  type: z.literal("app"),
  id: z.string().trim().min(1),
  role: z.literal("initiator"),
});

const authOrganizationPayloadSchema = z.object({
  organization: z.object({
    id: z.string().trim().min(1),
    name: z.string(),
    slug: z.string(),
    logoUrl: z.string().nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    createdBy: z.string().trim().min(1),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    deletedAt: z.iso.datetime().nullable(),
  }),
});

const authOrganizationActorSchema = z.union([
  z.object({
    scope: z.literal("internal"),
    type: z.literal("user"),
    id: z.string().trim().min(1),
    role: z.literal("initiator"),
  }),
  z.object({
    scope: z.literal("internal"),
    type: z.literal("system"),
    id: z.string().trim().min(1),
    role: z.literal("initiator"),
  }),
]);

const authOrganizationSubjectSchema = z.object({ scope: backofficeOrganizationScopeSchema });

export const authCapability: BackofficeCapability = {
  id: "auth",
  label: "Auth",
  objectBinding: null,
  contributions: {
    connection: null,
    eventSources: [
      {
        source: AUTH_AUTOMATION_SOURCE,
        label: "Organizations",
        description: "Backoffice organization lifecycle events.",
      },
      {
        source: PROVISIONING_AUTOMATION_SOURCE,
        label: "Provisioning",
        description:
          "First-party apps provisioning organizations and projects, and accepting invitations.",
      },
      {
        source: PUBLISHING_AUTOMATION_SOURCE,
        label: "Publishing",
        description:
          "Apps' trusted publishers, such as their CI, updating the apps' actions and publishing their packages.",
      },
    ],
    actionProviders: [],
    hookScopes: [
      {
        id: "auth",
        label: "Auth",
        getRepository: ({ objects }) =>
          createDurableHookRepositoryFromCommands(objects.auth.singleton().commands),
      },
    ],
    skillPaths: [],
    externalEntities: [],
    automationEvents: [
      ...Object.entries(PROVISIONING_AUTOMATION_EVENTS).flatMap(([operationId, event]) => {
        if (event === null) {
          return [];
        }
        const operation =
          backofficeProvisioningOperations[operationId as BackofficeProvisioningOperationId];
        return {
          source: PROVISIONING_AUTOMATION_SOURCE,
          eventType: event.eventType,
          label: event.label,
          description: `Records a first-party app's ${operationId} call: ${operation.description}`,
          payloadSchema: z.object({
            appId: z.string().trim().min(1),
            input: operation.input,
            result: operation.output,
          }),
          actorSchema: appInitiatorActorSchema,
        };
      }),
      ...Object.entries(PUBLISHING_AUTOMATION_EVENTS).flatMap(([operationId, event]) => {
        if (event === null) {
          return [];
        }
        const operation =
          backofficePublishingOperations[operationId as BackofficePublishingOperationId];
        return {
          source: PUBLISHING_AUTOMATION_SOURCE,
          eventType: event.eventType,
          label: event.label,
          description: `Records a trusted publisher's ${operationId} call: ${operation.description}`,
          payloadSchema: z.object({
            appId: z.string().trim().min(1),
            publisher: githubActionsJobSchema,
            result: operation.output,
          }),
          actorSchema: appInitiatorActorSchema,
        };
      }),
      {
        source: AUTH_AUTOMATION_SOURCE,
        eventType: AUTH_AUTOMATION_EVENT_ORGANIZATION_CREATED,
        label: "Organization created",
        description: "Fires after a Backoffice organization is created.",
        payloadSchema: authOrganizationPayloadSchema,
        actorSchema: authOrganizationActorSchema,
        subjectSchema: authOrganizationSubjectSchema,
        example: {
          organization: {
            id: "org_123",
            name: "Acme",
            slug: "acme",
            logoUrl: null,
            metadata: null,
            createdBy: "user_123",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            deletedAt: null,
          },
        },
      },
      {
        source: AUTH_AUTOMATION_SOURCE,
        eventType: AUTH_AUTOMATION_EVENT_ORGANIZATION_UPDATED,
        label: "Organization updated",
        description: "Fires after a Backoffice organization is updated.",
        payloadSchema: authOrganizationPayloadSchema,
        actorSchema: authOrganizationActorSchema,
        subjectSchema: authOrganizationSubjectSchema,
        example: {
          organization: {
            id: "org_123",
            name: "Acme Inc.",
            slug: "acme",
            logoUrl: null,
            metadata: { plan: "pro" },
            createdBy: "user_123",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-02T00:00:00.000Z",
            deletedAt: null,
          },
        },
      },
    ],
  },
};
