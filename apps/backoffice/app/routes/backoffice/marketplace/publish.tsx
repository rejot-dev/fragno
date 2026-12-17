import { MARKETPLACE_CATEGORIES } from "@leyway/api/v0/marketplace";
import { Button, ButtonLink } from "@leyway/design-system/controls/button";
import { Field } from "@leyway/design-system/controls/field";
import { Input } from "@leyway/design-system/controls/input";
import { Select } from "@leyway/design-system/controls/select";
import { TextArea } from "@leyway/design-system/controls/text-area";
import { Icon } from "@leyway/design-system/icon";
import { Form, redirect, useActionData, useNavigation, useOutletContext } from "react-router";

import { backofficeOrganizationContextScope } from "@/backoffice-runtime/resolved-scope";
import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import { marketplaceCreateDraftListingInputSchema } from "@/fragno/marketplace/contracts";
import { requireRouteScope } from "@/layouts/backoffice-shell-request.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/publish";
import { MARKETPLACE_CATEGORY_DISPLAY } from "./categories";
import type { MarketplaceLayoutContext } from "./layout-context";
import { marketplaceListingManagePath } from "./navigation";
import { marketplaceForPublisher, requireWorkspacePublisher } from "./publisher.server";
import {
  BELOW_MARKETPLACE_TAB,
  marketplaceCatalogVisibility,
  marketplaceForCatalog,
  marketplaceScopeTabPath,
} from "./scope";
import { MarketplaceTabHeader } from "./tab-header";

export const handle = BELOW_MARKETPLACE_TAB;

type PublishActionData = { ok: false; message: string };

export async function loader({ params, context }: Route.LoaderArgs) {
  const { organization } = requireWorkspacePublisher(context, null);
  const { catalog } = marketplaceForCatalog(
    requireRouteScope(context).execution.scope,
    params.catalog,
  );
  return { organization: { slug: organization.slug, name: organization.name }, catalog };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const { organization, owner } = requireWorkspacePublisher(context, null);
  const organizationSlug = organization.slug;
  // A draft is started from a catalog, which decides who will see it.
  const { catalog } = marketplaceForCatalog(
    requireRouteScope(context).execution.scope,
    params.catalog,
  );

  const formData = await request.formData();

  const input = marketplaceCreateDraftListingInputSchema.safeParse({
    owner,
    slug: formData.get("slug"),
    version: formData.get("version"),
    metadata: {
      name: formData.get("name"),
      summary: formData.get("summary"),
      description: formData.get("description"),
      category: formData.get("category"),
      tags: String(formData.get("tags") ?? "")
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
    },
  });
  if (!input.success) {
    return {
      ok: false,
      message: input.error.issues[0]?.message ?? "Marketplace metadata is invalid.",
    } satisfies PublishActionData;
  }

  const marketplace = marketplaceForPublisher(
    context.get(BackofficeWorkerContext).runtime.objects,
    backofficeOrganizationContextScope(organization),
    marketplaceCatalogVisibility(catalog),
  );
  const operation = await marketplace.createDraftListing(input.data);
  if (!operation.ok) {
    return { ok: false, message: operation.error.message } satisfies PublishActionData;
  }

  const result = operation.value;
  return redirect(
    marketplaceListingManagePath({
      listingId: result.listingId,
      organizationSlug,
      catalog,
      result: {
        created: result.version,
        ...(result.created ? {} : { reused: "1" }),
      },
    }),
  );
}

export function meta() {
  return [{ title: "Create Automation Draft · Marketplace" }];
}

export default function BackofficeMarketplacePublish({ loaderData }: Route.ComponentProps) {
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === "submitting";

  const { selectedScope } = useOutletContext<MarketplaceLayoutContext>();
  const { catalog } = loaderData;

  return (
    <>
      <MarketplaceTabHeader
        trailing={null}
        selectedScope={selectedScope}
        catalog={catalog}
        page={{ id: "new-draft", label: "New draft" }}
      />
      <div className={`${backofficePageBodyClassName} @container w-full`}>
        <div className="max-w-2xl">
          <h1 className="text-xl font-semibold text-[var(--bo-fg)]">New draft</h1>
          <p className="mt-space-050 text-sm text-pretty text-[var(--bo-muted)]">
            {loaderData.organization.name} will publish it{" "}
            {catalog === "organization" ? "for its members only" : "publicly"}. It stays a private
            draft until you publish a version.
          </p>

          {actionData?.message ? (
            <p
              role="alert"
              className="mt-space-200 flex items-center gap-space-100 text-sm text-pretty text-[var(--bo-failed)]"
            >
              <Icon name="alert-circle" className="size-4 shrink-0" />
              {actionData.message}
            </p>
          ) : null}

          <Form method="post" className="mt-space-300 grid gap-space-150 @xl:grid-cols-2">
            <Field label="Name">
              <Input name="name" required placeholder="Daily operations brief" className="w-full" />
            </Field>
            <Field label="Slug">
              <Input
                name="slug"
                required
                placeholder="daily-operations-brief"
                className="w-full font-mono"
              />
            </Field>
            <Field label="Summary" className="@xl:col-span-2">
              <Input
                name="summary"
                required
                placeholder="Build and deliver a concise daily operations report."
                className="w-full"
              />
            </Field>
            <Field label="Description" className="@xl:col-span-2">
              <TextArea name="description" required rows={6} />
            </Field>
            <Field label="Category">
              <Select
                name="category"
                required
                defaultValue="operations"
                options={MARKETPLACE_CATEGORIES.map((id) => ({
                  label: MARKETPLACE_CATEGORY_DISPLAY[id].label,
                  value: id,
                }))}
              />
            </Field>
            <Field label="Tags">
              <Input name="tags" placeholder="reporting, scheduled" className="w-full" />
            </Field>
            <Field label="First version">
              <Input name="version" required placeholder="1.0.0" className="w-full font-mono" />
            </Field>
            <div className="mt-space-100 flex items-center gap-space-100 @xl:col-span-2">
              <Button type="submit" disabled={isSubmitting} variant="solid">
                {isSubmitting ? "Creating draft…" : "Create draft"}
              </Button>
              <ButtonLink to={marketplaceScopeTabPath(selectedScope, catalog)} variant="ghost">
                Cancel
              </ButtonLink>
            </div>
          </Form>
        </div>
      </div>
    </>
  );
}
