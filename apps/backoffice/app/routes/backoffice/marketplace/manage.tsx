import {
  MARKETPLACE_CATEGORIES,
  marketplaceListingMetadataSchema,
} from "@leyway/api/v0/marketplace";
import { Button, ButtonLink } from "@leyway/design-system/controls/button";
import { Field } from "@leyway/design-system/controls/field";
import { Input } from "@leyway/design-system/controls/input";
import { Select } from "@leyway/design-system/controls/select";
import { TextArea } from "@leyway/design-system/controls/text-area";
import { BackofficeStatusLight } from "@leyway/design-system/feedback/status-light";
import type { BackofficeStatusTone } from "@leyway/design-system/feedback/status-tone";
import { Icon } from "@leyway/design-system/icon";
import type { ReactNode } from "react";
import {
  Form,
  redirect,
  useActionData,
  useLocation,
  useNavigation,
  useOutletContext,
} from "react-router";

import {
  backofficeOrganizationContextScope,
  backofficeOrganizationIdentity,
} from "@/backoffice-runtime/resolved-scope";
import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import {
  marketplaceAddDraftVersionInputSchema,
  marketplacePublishVersionInputSchema,
} from "@/fragno/marketplace/contracts";
import { marketplaceListingId } from "@/fragno/marketplace/owner";
import {
  decodeMarketplaceOwnedVersionCursor,
  MarketplaceListingCursorError,
} from "@/fragno/marketplace/pagination";
import { requireRouteScope } from "@/layouts/backoffice-shell-request.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/manage";
import { MARKETPLACE_CATEGORY_DISPLAY } from "./categories";
import type { MarketplaceLayoutContext } from "./layout-context";
import {
  marketplaceListingManagePath,
  marketplaceListingPath,
  marketplaceListingRouteSchema,
} from "./navigation";
import { marketplaceForPublisher, requireWorkspacePublisher } from "./publisher.server";
import {
  BELOW_MARKETPLACE_TAB,
  marketplaceCatalogVisibility,
  marketplaceForCatalog,
} from "./scope";
import { MarketplaceTabHeader } from "./tab-header";

export const handle = BELOW_MARKETPLACE_TAB;

type ManageActionData = { ok: false; message: string };

const versionDateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

export async function loader({ params, context, url }: Route.LoaderArgs) {
  const route = marketplaceListingRouteSchema.safeParse(params);
  if (!route.success) {
    throw new Response("Not Found", { status: 404 });
  }
  const { organization, owner } = requireWorkspacePublisher(context, route.data.publisher);
  const listingId = marketplaceListingId({ ownerScope: owner.scope, slug: route.data.packageSlug });
  const { catalog } = marketplaceForCatalog(
    requireRouteScope(context).execution.scope,
    params.catalog,
  );
  const visibility = marketplaceCatalogVisibility(catalog);
  const versionCursor = url.searchParams.get("versionCursor")?.trim() || undefined;
  try {
    decodeMarketplaceOwnedVersionCursor({
      encodedCursor: versionCursor,
      listingId,
    });
  } catch (error) {
    if (error instanceof MarketplaceListingCursorError) {
      throw new Response(error.message, { status: 400 });
    }
    throw error;
  }

  const marketplace = marketplaceForPublisher(
    context.get(BackofficeWorkerContext).runtime.objects,
    backofficeOrganizationContextScope(organization),
    visibility,
  );
  const detail = await marketplace.getOwnedListing({
    listingId,
    ownerScope: { kind: "org", orgId: organization.id },
    versionCursor,
  });
  if (!detail) {
    throw new Response("Not Found", { status: 404 });
  }

  return {
    organization: backofficeOrganizationIdentity(organization),
    visibility,
    catalog,
    ...detail,
  };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const route = marketplaceListingRouteSchema.safeParse(params);
  if (!route.success) {
    throw new Response("Not Found", { status: 404 });
  }
  const { organization, owner } = requireWorkspacePublisher(context, route.data.publisher);
  const organizationSlug = organization.slug;

  const formData = await request.formData();
  const listingId = marketplaceListingId({ ownerScope: owner.scope, slug: route.data.packageSlug });
  // The catalog the listing is managed below decides which Marketplace it is in.
  const { catalog } = marketplaceForCatalog(
    requireRouteScope(context).execution.scope,
    params.catalog,
  );
  const visibility = marketplaceCatalogVisibility(catalog);

  const marketplace = marketplaceForPublisher(
    context.get(BackofficeWorkerContext).runtime.objects,
    backofficeOrganizationContextScope(organization),
    visibility,
  );
  const intent = String(formData.get("intent") ?? "");

  if (intent === "update") {
    const metadataResult = marketplaceListingMetadataSchema.safeParse({
      name: formData.get("name"),
      summary: formData.get("summary"),
      description: formData.get("description"),
      category: formData.get("category"),
      tags: String(formData.get("tags") ?? "")
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
    });
    if (!metadataResult.success) {
      return {
        ok: false,
        message: metadataResult.error.issues[0]?.message ?? "Listing metadata is invalid.",
      } satisfies ManageActionData;
    }

    const operation = await marketplace.updateListing({
      listingId,
      owner,
      metadata: metadataResult.data,
    });
    if (!operation.ok) {
      return { ok: false, message: operation.error.message } satisfies ManageActionData;
    }
    return redirect(
      marketplaceListingManagePath({
        listingId,
        organizationSlug,
        catalog,
        result: { updated: "1" },
      }),
    );
  }

  if (intent === "add-version") {
    const input = marketplaceAddDraftVersionInputSchema.safeParse({
      listingId,
      version: formData.get("version"),
      owner,
    });
    if (!input.success) {
      return {
        ok: false,
        message: input.error.issues[0]?.message ?? "Version is invalid.",
      } satisfies ManageActionData;
    }
    const operation = await marketplace.addDraftVersion(input.data);
    if (!operation.ok) {
      return { ok: false, message: operation.error.message } satisfies ManageActionData;
    }
    const result = operation.value;
    return redirect(
      marketplaceListingManagePath({
        listingId,
        organizationSlug,
        catalog,
        result: {
          created: result.version,
          ...(result.created ? {} : { reused: "1" }),
        },
      }),
    );
  }

  if (intent === "publish") {
    const input = marketplacePublishVersionInputSchema.safeParse({
      listingId,
      version: formData.get("version"),
      owner,
    });
    if (!input.success) {
      return {
        ok: false,
        message: input.error.issues[0]?.message ?? "Select a valid version to publish.",
      } satisfies ManageActionData;
    }
    const operation = await marketplace.publishVersion(input.data);
    if (!operation.ok) {
      return { ok: false, message: operation.error.message } satisfies ManageActionData;
    }
    const result = operation.value;
    return redirect(
      marketplaceListingManagePath({
        listingId,
        organizationSlug,
        catalog,
        result: {
          published: result.version,
          ...(result.published ? {} : { reused: "1" }),
        },
      }),
    );
  }

  if (intent === "archive") {
    const operation = await marketplace.archiveListing({
      listingId,
      ownerScope: owner.scope,
    });
    if (!operation.ok) {
      return { ok: false, message: operation.error.message } satisfies ManageActionData;
    }
    const result = operation.value;
    return redirect(
      marketplaceListingManagePath({
        listingId,
        organizationSlug,
        catalog,
        result: {
          archived: "1",
          ...(result.archived ? {} : { reused: "1" }),
        },
      }),
    );
  }

  return { ok: false, message: "Unknown marketplace operation." } satisfies ManageActionData;
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    {
      title: loaderData
        ? `Manage ${loaderData.listing.name} · Marketplace`
        : "Manage Marketplace Listing",
    },
  ];
}

export default function BackofficeMarketplaceManage({ loaderData }: Route.ComponentProps) {
  const {
    organization,
    visibility,
    catalog,
    listing,
    versions,
    nextVersionCursor,
    hasNextVersionPage,
  } = loaderData;
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const location = useLocation();
  const search = new URLSearchParams(location.search);
  const isSubmitting = navigation.state === "submitting";

  const notification = search.get("updated")
    ? "Listing metadata was updated."
    : search.get("created")
      ? search.get("reused")
        ? `Version ${search.get("created")} already existed.`
        : `Draft version ${search.get("created")} was created.`
      : search.get("published")
        ? search.get("reused")
          ? `Version ${search.get("published")} was already the latest published version.`
          : visibility === "public"
            ? `Version ${search.get("published")} is now public.`
            : `Version ${search.get("published")} is now available to organization members.`
        : search.get("archived")
          ? search.get("reused")
            ? "The listing was already archived."
            : "The listing was removed from the marketplace."
          : null;

  const { selectedScope } = useOutletContext<MarketplaceLayoutContext>();
  const category = MARKETPLACE_CATEGORY_DISPLAY[listing.category];

  return (
    <>
      <MarketplaceTabHeader
        trailing={null}
        selectedScope={selectedScope}
        catalog={catalog}
        page={{ id: listing.listingId, label: listing.name }}
      />
      {/* A container, so the columns follow the page's width, which the assistant beside it
          narrows, rather than the window's. */}
      <div className={`${backofficePageBodyClassName} @container w-full`}>
        <header className="flex items-start gap-space-150">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-[4px] border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)]">
            <Icon name={category.icon} className="size-6 text-[var(--bo-muted)]" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-space-200 @2xl:flex-row @2xl:items-start @2xl:justify-between">
            <div className="min-w-0">
              <h1 className="text-xl font-semibold text-balance text-[var(--bo-fg)]">
                {listing.name}
              </h1>
              <p className="mt-space-050 max-w-2xl text-sm text-pretty text-[var(--bo-muted)]">
                {listing.summary}
              </p>
              <p className="mt-space-100 flex flex-wrap items-center gap-x-space-100 gap-y-space-050 text-xs text-[var(--bo-muted-2)]">
                <BackofficeStatusLight tone={LISTING_STATUS_TONES[listing.status]}>
                  {STATUS_LABELS[listing.status]}
                </BackofficeStatusLight>
                <span aria-hidden="true">·</span>
                <span>{visibility === "public" ? "Public" : "Organization members"}</span>
                <span aria-hidden="true">·</span>
                <span>
                  By <span className="text-[var(--bo-muted)]">{listing.publisherName}</span>
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">
                  {listing.latestPublishedVersion
                    ? `v${listing.latestPublishedVersion}`
                    : "Not published"}
                </span>
              </p>
            </div>
            {listing.status === "published" ? (
              <div className="flex shrink-0 items-center gap-space-100">
                <ButtonLink
                  to={marketplaceListingPath(
                    `@${organization.slug}/${listing.slug}`,
                    selectedScope,
                    catalog,
                  )}
                  variant="secondary"
                >
                  View listing
                </ButtonLink>
              </div>
            ) : null}
          </div>
        </header>

        {notification ? (
          <p
            role="status"
            className="mt-space-200 flex items-center gap-space-100 text-sm text-pretty text-[var(--bo-live)]"
          >
            <Icon name="check" className="size-4 shrink-0" />
            {notification}
          </p>
        ) : null}
        {actionData?.message ? (
          <p
            role="alert"
            className="mt-space-200 flex items-center gap-space-100 text-sm text-pretty text-[var(--bo-failed)]"
          >
            <Icon name="alert-circle" className="size-4 shrink-0" />
            {actionData.message}
          </p>
        ) : null}

        <div className="mt-space-400 grid gap-x-space-600 gap-y-space-500 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
          <ManageSection
            title="Details"
            description="How the listing appears in the Marketplace. Saving changes it for every version."
          >
            <Form method="post" className="flex flex-col gap-space-150">
              <input type="hidden" name="intent" value="update" />
              <Field label="Name">
                <Input name="name" required defaultValue={listing.name} className="w-full" />
              </Field>
              <Field label="Summary">
                <Input name="summary" required defaultValue={listing.summary} className="w-full" />
              </Field>
              <Field label="Description">
                <TextArea name="description" required rows={6} defaultValue={listing.description} />
              </Field>
              <div className="grid gap-space-150 @xl:grid-cols-2">
                <Field label="Category">
                  <Select
                    name="category"
                    defaultValue={listing.category}
                    options={MARKETPLACE_CATEGORIES.map((id) => ({
                      label: MARKETPLACE_CATEGORY_DISPLAY[id].label,
                      value: id,
                    }))}
                  />
                </Field>
                <Field label="Tags">
                  <Input
                    name="tags"
                    defaultValue={listing.tags.join(", ")}
                    placeholder="reporting, scheduled"
                    className="w-full"
                  />
                </Field>
              </div>
              <div>
                <Button type="submit" disabled={isSubmitting} variant="solid">
                  Save details
                </Button>
              </div>
            </Form>
          </ManageSection>

          <div className="flex min-w-0 flex-col gap-space-500">
            <ManageSection
              title="Versions"
              description="Publishing a draft makes it the version people install."
            >
              <ol className="divide-y divide-[color:var(--bo-border)] border-y border-[color:var(--bo-border)]">
                {versions.map((version) => {
                  const canRestore =
                    listing.status === "archived" &&
                    version.status === "published" &&
                    version.version === listing.latestPublishedVersion;
                  return (
                    <li
                      key={version.version}
                      className="flex items-center justify-between gap-space-150 py-space-100"
                    >
                      <div className="min-w-0">
                        <p className="flex items-center gap-space-100">
                          <span className="font-mono text-sm font-semibold text-[var(--bo-fg)]">
                            v{version.version}
                          </span>
                          <BackofficeStatusLight
                            tone={version.status === "published" ? "live" : "waiting"}
                          >
                            {STATUS_LABELS[version.status]}
                          </BackofficeStatusLight>
                        </p>
                        <p className="mt-space-050 text-xs text-[var(--bo-muted-2)]">
                          {versionDateFormatter.format(new Date(version.createdAt))}
                        </p>
                      </div>
                      {version.status === "draft" || canRestore ? (
                        <Form method="post" className="shrink-0">
                          <input type="hidden" name="intent" value="publish" />
                          <input type="hidden" name="version" value={version.version} />
                          <Button type="submit" disabled={isSubmitting} variant="secondary">
                            {canRestore ? "Restore" : "Publish"}
                          </Button>
                        </Form>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
              {hasNextVersionPage && nextVersionCursor ? (
                <ButtonLink
                  to={marketplaceListingManagePath({
                    listingId: listing.listingId,
                    organizationSlug: organization.slug,
                    catalog,
                    result: { versionCursor: nextVersionCursor },
                  })}
                  variant="ghost"
                  className="mt-space-100"
                >
                  Older versions →
                </ButtonLink>
              ) : null}
              <Form method="post" className="mt-space-200 flex items-end gap-space-100">
                <input type="hidden" name="intent" value="add-version" />
                <Field label="New draft version" className="min-w-0 flex-1">
                  <Input name="version" required placeholder="1.1.0" className="w-full font-mono" />
                </Field>
                <Button type="submit" disabled={isSubmitting} variant="secondary">
                  Add draft
                </Button>
              </Form>
            </ManageSection>

            {listing.status !== "archived" ? (
              <ManageSection
                title="Archive"
                description="Removes the listing from the Marketplace. Installed copies keep working, and you can restore it from its latest version."
              >
                <Form method="post">
                  <input type="hidden" name="intent" value="archive" />
                  <Button
                    type="submit"
                    disabled={isSubmitting}
                    variant="secondary"
                    className="text-[var(--bo-failed)]"
                  >
                    Archive listing
                  </Button>
                </Form>
              </ManageSection>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}

const LISTING_STATUS_TONES = {
  draft: "waiting",
  published: "live",
  archived: "muted",
} satisfies Record<"draft" | "published" | "archived", BackofficeStatusTone>;

const STATUS_LABELS = {
  draft: "Draft",
  published: "Published",
  archived: "Archived",
} satisfies Record<"draft" | "published" | "archived", string>;

function ManageSection({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0">
      <h2 className="text-base font-semibold text-[var(--bo-fg)]">{title}</h2>
      <p className="mt-space-050 mb-space-200 text-sm text-pretty text-[var(--bo-muted)]">
        {description}
      </p>
      {children}
    </section>
  );
}
