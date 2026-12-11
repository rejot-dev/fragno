import { z } from "zod";

import { appActionsDeclarationSchema, backofficeAppSchema } from "./apps";
import {
  marketplaceListingIdSchema,
  marketplaceListingMetadataSchema,
  marketplaceSlugSchema,
  marketplaceVersionSchema,
} from "./marketplace";

/** Issues the identity tokens GitHub Actions gives jobs granted `id-token: write`. */
export const GITHUB_ACTIONS_OIDC_ISSUER = "https://token.actions.githubusercontent.com";

/**
 * A CI job trusted to publish an app: the jobs of one GitHub repository that run in one of its
 * environments. Protect the environment, for example to the default branch, since any workflow in
 * the repository may name it. Only a Leyway administrator trusts a publisher.
 */
export const appPublisherSchema = z
  .lazy(() =>
    z.strictObject({
      kind: z.literal("github-actions"),
      repository: z
        .string()
        .regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/u, "Name the repository as owner/name.")
        // GitHub compares repository names case-insensitively, so publishers do too.
        .toLowerCase()
        .describe(
          "The repository as owner/name, in any case. Renaming or transferring it stops its publishing until an administrator updates this.",
        ),
      repositoryId: z
        .string()
        .regex(/^[1-9][0-9]*$/u, "GitHub repository IDs are numbers.")
        .describe(
          "GitHub's numeric ID of the repository (`gh api repos/<owner>/<name> --jq .id`). A repository deleted and created again under the same name gets another.",
        ),
      environment: z
        .string()
        .min(1)
        .max(255)
        .describe("The GitHub environment the job runs in, exactly as the workflow names it."),
    }),
  )
  .meta({ id: "AppPublisher" });
export type AppPublisher = z.output<typeof appPublisherSchema>;

/** Publishers are a set; the same one twice is malformed input. */
export const appPublishersSchema = z.lazy(() =>
  z
    .array(appPublisherSchema)
    .max(10)
    .refine(
      (publishers) =>
        new Set(publishers.map((publisher) => JSON.stringify(publisher))).size ===
        publishers.length,
      "App publishers must not contain duplicates.",
    ),
);

export const appActionsPublishInputSchema = z
  .lazy(() => z.strictObject({ actions: appActionsDeclarationSchema }))
  .meta({ id: "AppActionsPublishInput" });
export type AppActionsPublishInput = z.output<typeof appActionsPublishInputSchema>;

export const appActionsPublishResultSchema = z
  .lazy(() =>
    z.strictObject({
      actionsRevision: z.number().int().positive(),
      changed: z
        .boolean()
        .describe("False when the declaration was already this one; it keeps its revision."),
    }),
  )
  .meta({ id: "AppActionsPublishResult" });
export type AppActionsPublishResult = z.output<typeof appActionsPublishResultSchema>;

/** A release of one of the app's packages, published into the app's own Marketplace. */
export const appPackagePublishInputSchema = z
  .lazy(() =>
    z.strictObject({
      slug: marketplaceSlugSchema.describe("The package; its listing ID is app:<app slug>#<slug>."),
      version: marketplaceVersionSchema,
      metadata: marketplaceListingMetadataSchema,
      files: z
        .record(z.string(), z.string())
        .describe(
          "File contents by package-relative path, such as `.marketplace/installation.json`.",
        ),
    }),
  )
  .meta({ id: "AppPackagePublishInput" });
export type AppPackagePublishInput = z.output<typeof appPackagePublishInputSchema>;

/** Publishing is durable: `requested` completes in the background, `published` already did. */
export const appPackagePublishResultSchema = z
  .lazy(() =>
    z.strictObject({
      listingId: marketplaceListingIdSchema,
      version: marketplaceVersionSchema,
      state: z.enum(["requested", "published"]),
      workflowInstanceId: z.string(),
    }),
  )
  .meta({ id: "AppPackagePublishResult" });
export type AppPackagePublishResult = z.output<typeof appPackagePublishResultSchema>;

export const appPackagePublicationStatusInputSchema = z
  .lazy(() =>
    z.strictObject({
      workflowInstanceId: z
        .string()
        .min(1)
        .describe("The workflowInstanceId packages.publish answered with."),
    }),
  )
  .meta({ id: "AppPackagePublicationStatusInput" });

/** Where a publication packages.publish requested stands; a failed one says why. */
export const appPackagePublicationStatusSchema = z
  .lazy(() => {
    const release = { listingId: marketplaceListingIdSchema, version: marketplaceVersionSchema };
    return z.discriminatedUnion("state", [
      z.strictObject({ ...release, state: z.literal("publishing") }),
      z.strictObject({ ...release, state: z.literal("published") }),
      z.strictObject({
        ...release,
        state: z.literal("failed"),
        error: z.strictObject({ name: z.string(), message: z.string() }),
      }),
    ]);
  })
  .meta({ id: "AppPackagePublicationStatus" });
export type AppPackagePublicationStatus = z.output<typeof appPackagePublicationStatusSchema>;

/** One publishing operation. */
export type BackofficePublishingOperation<
  TInput extends z.ZodType = z.ZodType,
  TOutput extends z.ZodType = z.ZodType,
> = {
  description: string;
  input: TInput;
  output: TOutput;
};

/**
 * Lets an app's CI release the app without an administrator: its actions and the packages of its
 * own Marketplace. Each operation is `POST /api/v0/publishing/<app slug>/<operationId>` with an
 * identity token of one of the app's trusted publishers, and is idempotent. What the app requests
 * of installations and its trust stay with administrators.
 */
export const backofficePublishingOperations = {
  "app.get": {
    description:
      "Read the app's registration, to compare what an administrator keeps, such as its requested permissions and trust, with what the release expects.",
    input: z.lazy(() => z.strictObject({})),
    output: backofficeAppSchema,
  },
  "app.updateActions": {
    description:
      "Replace the app's actions at the endpoint an administrator set. A changed declaration gets a new revision, which installations approve before new or changed actions run, unless an administrator made the declaration automatic (changeApproval automatic), which then applies to every installation at once. The endpoint, and whether changes apply without approval, stay an administrator's decision: a declaration that adds or moves the endpoint, or starts automatic approval, is refused.",
    input: appActionsPublishInputSchema,
    output: appActionsPublishResultSchema,
  },
  "packages.publish": {
    description:
      "Publish a release into the app's own Marketplace, which only the app's installations install from. Publishing runs in the background: a requested release is installable once packages.status says it is published. Versions are immutable: publishing a published version again with the same files changes nothing, and with other files fails.",
    input: appPackagePublishInputSchema,
    output: appPackagePublishResultSchema,
  },
  "packages.status": {
    description:
      "Get where a publication packages.publish requested stands, by its workflowInstanceId, or null when the app's Marketplace has no such publication. Poll it until the release is published before deploying a version that installs it; a failed publication says why.",
    input: appPackagePublicationStatusInputSchema,
    output: z.lazy(() => appPackagePublicationStatusSchema.nullable()),
  },
} as const satisfies Record<string, BackofficePublishingOperation>;

export type BackofficePublishingOperationId = keyof typeof backofficePublishingOperations;
