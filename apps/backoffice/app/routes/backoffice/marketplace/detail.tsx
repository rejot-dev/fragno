import {
  marketplaceInstallationRootSchema,
  type MarketplaceIngestionTargetScope,
} from "@leyway/api/v0/marketplace";
import { workspacePath } from "@leyway/api/v0/shared/file-system";
import {
  backofficeScopeRootOwner,
  type BackofficeContextScope,
  type BackofficeOrganizationContextScope,
} from "@leyway/api/v0/shared/scope";
import { ClientOnly } from "@leyway/design-system/client-only";
import { Button, ButtonLink, buttonClassName } from "@leyway/design-system/controls/button";
import { Input } from "@leyway/design-system/controls/input";
import { BackofficeStatusLight } from "@leyway/design-system/feedback/status-light";
import { Icon } from "@leyway/design-system/icon";
import { marketplaceListingMediaSrc } from "@leyway/design-system/marketplace/listing-media-src";
import { PackageSetup } from "@leyway/design-system/marketplace/package-setup";
import { usePostHog } from "@posthog/react/slim";
import { Suspense, useState } from "react";
import {
  Link,
  Outlet,
  redirect,
  useActionData,
  useFetcher,
  useLocation,
  useNavigate,
  useOutletContext,
  type ShouldRevalidateFunctionArgs,
} from "react-router";

import { backofficeOrganizationContextScope } from "@/backoffice-runtime/resolved-scope";
import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import { requireBackofficeContext } from "@/fragno/auth/backoffice-principal.server";
import type { BackofficeMeData } from "@/fragno/auth/contracts";
import { fetchAutomationReplicaSource } from "@/fragno/automation/lofi/replica-source.server";
import { buildMarketplacePackageInstallWorkflowInstanceId } from "@/fragno/automation/marketplace-package-install-identity";
import { marketplaceListingId } from "@/fragno/marketplace/owner";
import {
  EMPTY_MARKETPLACE_PACKAGE_DECLARATION,
  MarketplacePackageDeclarationError,
  readMarketplacePackageDeclaration,
} from "@/fragno/marketplace/package-declaration";
import {
  decodeMarketplacePublishedVersionCursor,
  MarketplaceListingCursorError,
} from "@/fragno/marketplace/pagination";
import {
  getBackofficeShellRequest,
  requireRouteScope,
} from "@/layouts/backoffice-shell-request.server";
import { captureBackofficeServerEvent } from "@/posthog.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { filesExplorerPath } from "../files/scope";
import type { Route } from "./+types/detail";
import { MARKETPLACE_CATEGORY_DISPLAY } from "./categories";
import {
  buildMarketplaceInstallationPath,
  readMarketplaceInstallationReference,
  type MarketplaceInstallationReference,
} from "./installation-reference";
import { MarketplaceInstallationWorkflow } from "./installation-workflow.client";
import type { MarketplaceLayoutContext } from "./layout-context";
import { resolveMarketplaceListingRoute } from "./listing-route.server";
import {
  buildPackageVersionPath,
  marketplaceListingManagePath,
  marketplaceListingPath,
} from "./navigation";
import type { MarketplacePackageExplorerData } from "./package-files-model";
import { loadPublishedMarketplacePackageExplorer } from "./package-files.server";
import { describeMarketplacePackageSetup, type MarketplacePackageSetup } from "./package-setup";
import {
  buildMarketplacePackageTabPath,
  marketplacePackageTabFromSearch,
  MarketplacePackageTabs,
} from "./package-tabs";
import { BELOW_MARKETPLACE_TAB, marketplaceForCatalog, type MarketplaceCatalog } from "./scope";
import { MarketplaceTabHeader } from "./tab-header";

export const handle = BELOW_MARKETPLACE_TAB;

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const formatDate = (value: string) => dateFormatter.format(new Date(value));

type MarketplaceVersionOption = {
  version: string;
  publishedAt: string | null;
};

function sortMarketplaceVersionsNewestFirst(
  versions: readonly MarketplaceVersionOption[],
): MarketplaceVersionOption[] {
  return versions
    .map((version, index) => ({ version, index }))
    .sort((left, right) => {
      if (left.version.publishedAt === null) {
        return right.version.publishedAt === null ? left.index - right.index : 1;
      }
      if (right.version.publishedAt === null) {
        return -1;
      }

      const publishedAtOrder = right.version.publishedAt.localeCompare(left.version.publishedAt);
      return publishedAtOrder || left.index - right.index;
    })
    .map(({ version }) => version);
}

type IngestionActionData = { ok: false; message: string };

/** What a release sets up; installing approves its permissions, as `namespace.permission`. */
type InstallationSetup =
  | { state: "ready"; setup: MarketplacePackageSetup }
  | { state: "invalid"; message: string };

export type MarketplacePackageOutletContext = {
  packageFiles: MarketplacePackageExplorerData;
};

type MarketplaceInstallationTarget =
  | {
      state: "ready";
      organization: BackofficeOrganizationContextScope;
      targetScope: MarketplaceIngestionTargetScope;
    }
  | { state: "unavailable" | "forbidden"; message: string };

const resolveMarketplaceInstallationTarget = (
  me: BackofficeMeData,
  targetScope: BackofficeContextScope,
  installationOrganizationId: string | null,
): MarketplaceInstallationTarget => {
  // System administrators browse the public Marketplace in System scope, which installs nothing.
  if (targetScope.kind === "system") {
    return installationOrganizationId === null
      ? {
          state: "unavailable",
          message:
            "Packages don't install into System. Switch to an organization, project, or personal workspace.",
        }
      : { state: "forbidden", message: "Packages don't install into System." };
  }
  if (
    targetScope.kind === "app" ||
    (targetScope.kind === "project" && targetScope.owner.kind === "app")
  ) {
    return { state: "unavailable", message: "App workspaces do not install Marketplace packages." };
  }
  const owner = backofficeScopeRootOwner(targetScope);
  if (owner.kind === "user") {
    if (owner.userId !== me.user.id) {
      return {
        state: "forbidden",
        message: "You can only install into your personal workspace.",
      };
    }

    const activeOrganizationId = me.activeOrganization?.organization.id;
    const installationOrganization = installationOrganizationId
      ? me.organizations.find(({ organization }) => organization.id === installationOrganizationId)
      : (me.organizations.find(({ organization }) => organization.id === activeOrganizationId) ??
        me.organizations[0]);
    if (installationOrganizationId && !installationOrganization) {
      return { state: "forbidden", message: "The installation organization is not available." };
    }
    return installationOrganization
      ? {
          state: "ready",
          organization: backofficeOrganizationContextScope(installationOrganization.organization),
          targetScope,
        }
      : {
          state: "unavailable",
          message: "Join an organization to install this automation.",
        };
  }

  const organizationId = owner.orgId;
  if (
    (installationOrganizationId !== null && installationOrganizationId !== organizationId) ||
    !me.organizations.some(({ organization }) => organization.id === organizationId)
  ) {
    return {
      state: "forbidden",
      message: "The selected Marketplace scope is not available.",
    };
  }

  return { state: "ready", organization: owner, targetScope };
};

export function shouldRevalidate({
  currentUrl,
  nextUrl,
  formMethod,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs): boolean {
  if (formMethod || currentUrl.pathname !== nextUrl.pathname) {
    return defaultShouldRevalidate;
  }

  const currentSearch = new URLSearchParams(currentUrl.search);
  const nextSearch = new URLSearchParams(nextUrl.search);
  for (const parameter of ["packageTab", "packagePath", "packageContent"]) {
    currentSearch.delete(parameter);
    nextSearch.delete(parameter);
  }
  return currentSearch.toString() === nextSearch.toString() ? false : defaultShouldRevalidate;
}

export async function loader({ request, params, context, url }: Route.LoaderArgs) {
  const { me } = getBackofficeShellRequest(context);

  const selectedScope = requireRouteScope(context).execution.scope;
  const { catalog, marketplace: marketplaceScope } = marketplaceForCatalog(
    selectedScope,
    params.catalog,
  );
  let persistedInstallation: MarketplaceInstallationReference | null;
  try {
    persistedInstallation = readMarketplaceInstallationReference(url.search);
  } catch (error) {
    throw new Response(error instanceof Error ? error.message : "Invalid installation reference.", {
      status: 400,
    });
  }
  const installationTarget = resolveMarketplaceInstallationTarget(
    me,
    selectedScope,
    persistedInstallation?.organizationId ?? null,
  );
  if (installationTarget.state === "forbidden") {
    throw new Response("Not Found", { status: 404 });
  }

  const { listingId, listingRef } = await resolveMarketplaceListingRoute(
    context.get(BackofficeWorkerContext).runtime.objects,
    params,
  );

  const versionCursor = url.searchParams.get("versionCursor")?.trim() || undefined;
  try {
    decodeMarketplacePublishedVersionCursor({
      encodedCursor: versionCursor,
      listingId,
    });
  } catch (error) {
    if (error instanceof MarketplaceListingCursorError) {
      throw new Response(error.message, { status: 400 });
    }
    throw error;
  }

  const runtime = context.get(BackofficeWorkerContext).runtime;
  const marketplace = runtime.objects.marketplace.for(marketplaceScope).commands;
  const [detail, listingStorage, installation] = await Promise.all([
    marketplace.getPublishedListing({ listingId, versionCursor }),
    marketplace.getListingStorage({ listingId }),
    // System installs nothing.
    selectedScope.kind === "system"
      ? Promise.resolve(null)
      : runtime.objects.automations
          .for(selectedScope)
          .commands.getPackageInstallation({ listingId }),
  ]);
  if (!detail) {
    throw new Response("Not Found", { status: 404 });
  }

  const manageableOrganization = me.organizations.find(
    ({ organization }) =>
      marketplaceListingId({
        ownerScope: { kind: "org", orgId: organization.id },
        slug: detail.listing.slug,
      }) === detail.listing.listingId,
  );
  const installationOrganization =
    installationTarget.state === "ready"
      ? me.organizations.find(
          ({ organization }) => organization.id === installationTarget.organization.orgId,
        )?.organization
      : null;
  const [packageFiles, installationCollectionSource] = await Promise.all([
    loadPublishedMarketplacePackageExplorer({
      manifest: listingStorage,
      objects: runtime.objects,
      request,
      requestedVersion: url.searchParams.get("packageVersion")?.trim() || undefined,
    }),
    installationOrganization
      ? fetchAutomationReplicaSource(request, context, {
          kind: "org",
          organization: installationOrganization,
        })
      : Promise.resolve(null),
  ]);

  const installationVersion =
    packageFiles.state === "ready" ? packageFiles.selectedVersion : detail.listing.latestVersion;
  let installationSetup: InstallationSetup = {
    state: "ready",
    setup: describeMarketplacePackageSetup(EMPTY_MARKETPLACE_PACKAGE_DECLARATION),
  };
  if (listingStorage) {
    try {
      const declaration = await readMarketplacePackageDeclaration({
        http: runtime.objects.upload.forName(listingStorage.uploadName).http,
        version: installationVersion,
      });
      installationSetup = { state: "ready", setup: describeMarketplacePackageSetup(declaration) };
    } catch (error) {
      if (!(error instanceof MarketplacePackageDeclarationError)) {
        throw error;
      }
      installationSetup = { state: "invalid", message: error.message };
    }
  }

  return {
    ...detail,
    listingRef,
    catalog,
    installationSetup,
    installed: installation
      ? { version: installation.version, installationRoot: installation.installationRoot }
      : null,
    manageOrganizationSlug: manageableOrganization?.organization.slug ?? null,
    installationCollectionSource,
    installationUnavailableMessage:
      installationTarget.state === "unavailable" ? installationTarget.message : null,
    installationReference:
      persistedInstallation && installationTarget.state === "ready"
        ? {
            ...persistedInstallation,
            workflowInstanceId: await buildMarketplacePackageInstallWorkflowInstanceId({
              marketplace: marketplaceScope,
              targetScope: installationTarget.targetScope,
              listingId,
              installationRoot: persistedInstallation.installationRoot,
              version: persistedInstallation.version,
            }),
          }
        : null,
    packageFiles,
  };
}

export async function action({ request, params, context, url }: Route.ActionArgs) {
  const { me } = getBackofficeShellRequest(context);

  const { listingId } = await resolveMarketplaceListingRoute(
    context.get(BackofficeWorkerContext).runtime.objects,
    params,
  );

  const targetScope = requireRouteScope(context).execution.scope;
  const { marketplace: marketplaceScope } = marketplaceForCatalog(targetScope, params.catalog);
  const installationTarget = resolveMarketplaceInstallationTarget(me, targetScope, null);
  if (installationTarget.state !== "ready") {
    return {
      ok: false,
      message: installationTarget.message,
    } satisfies IngestionActionData;
  }

  const formData = await request.formData();
  const automations = context
    .get(BackofficeWorkerContext)
    .runtime.objects.automations.for(installationTarget.organization).commands;

  try {
    const execution = await requireBackofficeContext(
      request,
      context,
      installationTarget.organization,
    );
    const version = String(formData.get("version") ?? "").trim();
    if (!version) {
      return { ok: false, message: "A Marketplace version is required." };
    }

    const installationRootResult = marketplaceInstallationRootSchema.safeParse(
      formData.get("installationRoot"),
    );
    if (!installationRootResult.success) {
      return {
        ok: false,
        message: installationRootResult.error.issues[0].message,
      } satisfies IngestionActionData;
    }
    const permissions = formData.getAll("permission").map((key) => {
      const [namespace = "", ...permission] = String(key).split(".");
      return { namespace, permission: permission.join(".") };
    });
    const result = await automations.restartMarketplaceIngestion(
      {
        marketplace: marketplaceScope,
        listingId,
        targetScope: installationTarget.targetScope,
        installationRoot: installationRootResult.data,
        version,
        // The schema refuses unknown permissions; the declaration must match exactly.
        permissions: permissions,
      },
      { execution, propagationContext: null },
    );
    captureBackofficeServerEvent(context, {
      event: "marketplace_ingestion_admitted",
      userId: execution.userAuthority.userId,
      properties: {
        listing_id: listingId,
        version: result.version,
        scope_kind: installationTarget.targetScope.kind,
        marketplace_kind: marketplaceScope.kind,
        organization_id: installationTarget.organization.orgId,
      },
    });
    return redirect(
      buildMarketplaceInstallationPath(url.pathname, url.search, {
        organizationId: installationTarget.organization.orgId,
        installationRoot: installationRootResult.data,
        version: result.version,
      }),
    );
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Marketplace ingestion failed.",
    } satisfies IngestionActionData;
  }
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: loaderData ? `${loaderData.listing.name} · Marketplace` : "Marketplace" }];
}

export default function BackofficeMarketplaceDetail(props: Route.ComponentProps) {
  const location = useLocation();
  // Changing sections or releases keeps the installation draft; changing listings starts fresh.
  return <MarketplaceListingDetail key={location.pathname} {...props} />;
}

function MarketplaceListingDetail({ loaderData }: Route.ComponentProps) {
  const posthog = usePostHog();
  const { selectedScope } = useOutletContext<MarketplaceLayoutContext>();
  const {
    listing,
    versions,
    catalog,
    manageOrganizationSlug,
    nextVersionCursor,
    hasNextVersionPage,
    installationCollectionSource,
    installationUnavailableMessage,
    installationReference,
    installationSetup,
    installed,
    packageFiles,
  } = loaderData;
  const category = MARKETPLACE_CATEGORY_DISPLAY[listing.category];
  const listingPath = marketplaceListingPath(loaderData.listingRef, selectedScope, catalog);
  const installation = useFetcher<IngestionActionData>();
  const navigationActionData = useActionData<IngestionActionData>();
  const actionData = installation.data ?? navigationActionData;
  const [installationRoot, setInstallationRoot] = useState(
    // A workspace holds one installation of a package, so installing again starts in its folder.
    installationReference?.installationRoot ??
      installed?.installationRoot ??
      workspacePath(listing.slug),
  );
  const [installationPathError, setInstallationPathError] = useState<string | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const search = new URLSearchParams(location.search);
  const hasScreenshots = listing.media.screenshots.length > 0;
  const activeTab = marketplacePackageTabFromSearch(location.search, {
    screenshots: hasScreenshots,
  });
  const installationTabPath = buildMarketplacePackageTabPath(
    location.pathname,
    location.search,
    "install",
  );
  const selectedPackageVersion =
    packageFiles.state === "ready" ? packageFiles.selectedVersion : listing.latestVersion;
  const installationVersion = selectedPackageVersion;
  const installationVersions = sortMarketplaceVersionsNewestFirst(
    versions.some(({ version }) => version === installationVersion)
      ? versions
      : [...versions, { version: installationVersion, publishedAt: null }],
  );
  const publishedVersionParam = search.get("published");
  const publishedVersion = versions.some(({ version }) => version === publishedVersionParam)
    ? publishedVersionParam
    : null;
  const reusedPublication = publishedVersion !== null && search.get("reused") === "1";
  const packageContent = (
    <Outlet context={{ packageFiles } satisfies MarketplacePackageOutletContext} />
  );

  function closeInstallationResult() {
    if (installationReference) {
      setInstallationRoot(installationReference.installationRoot);
    }
    setInstallationPathError(null);
    void navigate(buildMarketplaceInstallationPath(location.pathname, location.search, null), {
      preventScrollReset: true,
      replace: true,
    });
  }

  return (
    <>
      <MarketplaceTabHeader
        trailing={null}
        selectedScope={selectedScope}
        catalog={catalog}
        page={{ id: loaderData.listingRef, label: listing.name }}
      />
      {/* A container, so the install form's columns follow the page's width, which the
          assistant beside it narrows, rather than the window's. */}
      <div className={`${backofficePageBodyClassName} @container w-full`}>
        <header className="flex items-start gap-space-150">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-[4px] border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)]">
            {listing.media.icon ? (
              <img
                src={marketplaceListingMediaSrc(listingPath, listing, listing.media.icon)}
                alt=""
                className="size-8 object-contain"
              />
            ) : (
              <Icon name={category.icon} className="size-6 text-[var(--bo-muted)]" />
            )}
          </span>
          {/* Narrow, the actions wrap under the text, in its column rather than under the icon. */}
          <div className="flex min-w-0 flex-1 flex-col gap-space-200 @2xl:flex-row @2xl:items-start @2xl:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-space-150 gap-y-space-050">
                <h1 className="text-xl font-semibold text-balance text-[var(--bo-fg)]">
                  {listing.name}
                </h1>
                {/* Neutral, as the check beside it is the only green: the Install tab says
                    where the package is installed. */}
                {installed ? (
                  <BackofficeStatusLight tone="muted" icon={false}>
                    <Icon name="check" className="size-4 shrink-0 text-emerald-500" />
                    Installed v{installed.version}
                  </BackofficeStatusLight>
                ) : null}
              </div>
              <p className="mt-space-050 max-w-2xl text-sm text-pretty text-[var(--bo-muted)]">
                {listing.summary}
              </p>
              <p className="mt-space-100 flex flex-wrap items-center gap-x-space-100 gap-y-space-050 text-xs text-[var(--bo-muted-2)]">
                <span>
                  By <span className="text-[var(--bo-muted)]">{listing.publisherName}</span>
                </span>
                <span aria-hidden="true">·</span>
                <span>{category.label}</span>
                <span aria-hidden="true">·</span>
                <span>Updated {formatDate(listing.updatedAt)}</span>
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-space-100">
              <VersionHistoryDropdown
                versions={installationVersions}
                selectedVersion={selectedPackageVersion}
                latestVersion={listing.latestVersion}
                selectedScope={selectedScope}
                catalog={catalog}
                listingRef={loaderData.listingRef}
                pathname={location.pathname}
                search={location.search}
                nextVersionCursor={nextVersionCursor}
                hasNextVersionPage={hasNextVersionPage}
              />
              {manageOrganizationSlug ? (
                <ButtonLink
                  to={marketplaceListingManagePath({
                    listingId: listing.listingId,
                    organizationSlug: manageOrganizationSlug,
                    catalog,
                    result: null,
                  })}
                  variant="secondary"
                >
                  Manage
                </ButtonLink>
              ) : null}
              {/* Installed, installing again upgrades it or changes its settings, which is less
                  often wanted, so it no longer leads. */}
              <ButtonLink
                to={installationTabPath}
                variant={installed ? "secondary" : "solid"}
                preventScrollReset
              >
                {installed ? "Reinstall" : "Install"}
              </ButtonLink>
            </div>
          </div>
        </header>

        {publishedVersion ? (
          <p
            role="status"
            className="mt-space-200 flex items-center gap-space-100 text-sm text-pretty text-[var(--bo-live)]"
          >
            <Icon name="check" className="size-4 shrink-0" />
            {reusedPublication
              ? `Version ${publishedVersion} was already published.`
              : `Version ${publishedVersion} was published successfully.`}
          </p>
        ) : null}

        {/* The tab row insets its tabs as the page's own does; pulled out by that inset, the
            tabs and their content start where the header's icon does. */}
        <section
          aria-label="Package"
          className="-mx-space-100 mt-space-300 min-w-0 sm:-mx-space-150"
        >
          <MarketplacePackageTabs screenshots={hasScreenshots} />
          <div className="px-space-100 pt-space-300 pb-space-200 sm:px-space-150">
            {activeTab === "screenshots" ? (
              <ul aria-label="Screenshots" className="flex flex-col gap-space-300">
                {listing.media.screenshots.map((screenshot) => (
                  <li key={screenshot.path}>
                    <figure>
                      <img
                        src={marketplaceListingMediaSrc(listingPath, listing, screenshot.path)}
                        alt={screenshot.alt}
                        loading="lazy"
                        className="w-full max-w-4xl rounded-[4px] border border-[color:var(--bo-border)]"
                      />
                      <figcaption className="mt-space-100 text-sm text-[var(--bo-muted)]">
                        {screenshot.alt}
                      </figcaption>
                    </figure>
                  </li>
                ))}
              </ul>
            ) : activeTab !== "install" ? (
              packageContent
            ) : (
              <div>
                {installation.state !== "idle" ? (
                  <InstallationStartingSurface scopeLabel={selectedScope.label} />
                ) : installationCollectionSource &&
                  installationReference &&
                  selectedScope.kind !== "system" ? (
                  <ClientOnly
                    fallback={<InstallationStartingSurface scopeLabel={selectedScope.label} />}
                  >
                    {() => (
                      <Suspense
                        fallback={<InstallationStartingSurface scopeLabel={selectedScope.label} />}
                      >
                        <MarketplaceInstallationWorkflow
                          collectionSource={installationCollectionSource}
                          fallback={null}
                          ingestionWorkflowInstanceId={installationReference.workflowInstanceId}
                          onClose={closeInstallationResult}
                          requested={true}
                          installedFolderHref={filesExplorerPath(
                            selectedScope,
                            installationReference.installationRoot,
                          )}
                          targetScope={selectedScope}
                        />
                      </Suspense>
                    )}
                  </ClientOnly>
                ) : (
                  <div className="grid gap-x-space-400 gap-y-space-300 @4xl:grid-cols-[minmax(0,28rem)_minmax(0,1fr)]">
                    {/* The setup list can run long; the form stays in view beside it. */}
                    <div className="min-w-0 @4xl:sticky @4xl:top-6 @4xl:self-start">
                      <h2 className="text-lg font-semibold tracking-tight text-[var(--bo-fg)]">
                        Install package
                      </h2>
                      <p className="mt-space-050 text-sm leading-6 text-pretty text-[var(--bo-muted)]">
                        Choose where to install this release in your workspace.
                      </p>
                      <dl className="mt-space-200 grid grid-cols-2 gap-space-150 border-y border-[color:var(--bo-border)] py-space-150 text-sm">
                        <div className="min-w-0">
                          <dt className="text-xs text-[var(--bo-muted)]">Workspace</dt>
                          <dd className="mt-space-050 font-medium break-words text-[var(--bo-fg)]">
                            {selectedScope.label}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-[var(--bo-muted)]">Version</dt>
                          <dd className="mt-space-050 font-mono text-[var(--bo-fg)]">
                            v{installationVersion}
                          </dd>
                        </div>
                        {installed ? (
                          <div className="col-span-2 min-w-0">
                            <dt className="text-xs text-[var(--bo-muted)]">Installed</dt>
                            <dd className="mt-space-050 break-words text-[var(--bo-fg)]">
                              <span className="font-mono">v{installed.version}</span> in{" "}
                              <Link
                                to={filesExplorerPath(selectedScope, installed.installationRoot)}
                                className="font-mono underline underline-offset-2 hover:text-[var(--bo-muted)]"
                              >
                                {installed.installationRoot}
                              </Link>
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                      {installationCollectionSource ? (
                        <installation.Form
                          method="post"
                          action={installationTabPath}
                          className="mt-space-200"
                          onSubmit={(event) => {
                            const path =
                              marketplaceInstallationRootSchema.safeParse(installationRoot);
                            if (!path.success) {
                              event.preventDefault();
                              setInstallationPathError(path.error.issues[0].message);
                              return;
                            }
                            setInstallationPathError(null);
                            if (posthog) {
                              posthog.capture("marketplace_installation_started", {
                                listing_id: listing.listingId,
                                version: installationVersion,
                                scope_kind: selectedScope.kind,
                              });
                            }
                          }}
                        >
                          <input type="hidden" name="version" value={installationVersion} />
                          {installationSetup.state === "ready"
                            ? installationSetup.setup.permissions.map((permission) => (
                                <input
                                  key={permission}
                                  type="hidden"
                                  name="permission"
                                  value={permission}
                                />
                              ))
                            : null}
                          <label
                            htmlFor="marketplace-installation-root"
                            className="block text-sm font-medium text-[var(--bo-fg)]"
                          >
                            Install folder
                          </label>
                          <Input
                            id="marketplace-installation-root"
                            name="installationRoot"
                            value={installationRoot}
                            onChange={(event) => {
                              setInstallationRoot(event.currentTarget.value);
                              setInstallationPathError(null);
                            }}
                            autoComplete="off"
                            spellCheck={false}
                            required
                            aria-invalid={installationPathError !== null}
                            aria-describedby="marketplace-installation-path-help marketplace-installation-path-error"
                            className="mt-space-100 w-full font-mono text-sm"
                          />
                          <p
                            id="marketplace-installation-path-help"
                            className="mt-space-100 text-xs leading-5 text-pretty text-[var(--bo-muted)]"
                          >
                            Use a folder under <code>/workspace</code>. A workspace holds one
                            installation of a package: installing another release upgrades it in its
                            folder, and files edited since stop the upgrade. Installing the same
                            release again lets you change its settings.
                          </p>
                          <p
                            id="marketplace-installation-path-error"
                            role={installationPathError ? "alert" : undefined}
                            className="mt-space-100 text-xs text-[var(--bo-failed)]"
                          >
                            {installationPathError}
                          </p>
                          <div className="mt-space-200 flex items-center gap-space-100">
                            <Button
                              type="submit"
                              variant="solid"
                              disabled={installationSetup.state === "invalid"}
                            >
                              {installationSetup.state === "ready" &&
                              installationSetup.setup.permissions.length
                                ? "Approve and install"
                                : "Install"}
                            </Button>
                            <ButtonLink
                              to={buildMarketplacePackageTabPath(
                                location.pathname,
                                location.search,
                                "overview",
                              )}
                              variant="ghost"
                              preventScrollReset
                            >
                              Cancel
                            </ButtonLink>
                          </div>
                          {actionData?.ok === false ? (
                            <InstallationFailureSurface message={actionData.message} />
                          ) : null}
                        </installation.Form>
                      ) : (
                        <p className="mt-space-200 text-sm text-[var(--bo-muted)]">
                          {installationUnavailableMessage ??
                            `Join an organization to install into ${selectedScope.label}.`}
                        </p>
                      )}
                    </div>
                    <section
                      aria-labelledby="marketplace-package-setup-heading"
                      className="min-w-0"
                    >
                      <h2
                        id="marketplace-package-setup-heading"
                        className="text-lg font-semibold tracking-tight text-[var(--bo-fg)]"
                      >
                        What installing sets up
                      </h2>
                      <p className="mt-space-050 mb-space-200 text-sm leading-6 text-pretty text-[var(--bo-muted)]">
                        Declared by this release in <code>.marketplace/installation.json</code>.
                      </p>
                      {installationSetup.state === "invalid" ? (
                        <p role="alert" className="text-sm leading-6 text-[var(--bo-failed)]">
                          {installationSetup.message}
                        </p>
                      ) : (
                        <PackageSetup {...installationSetup.setup} />
                      )}
                    </section>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    </>
  );
}

function VersionHistoryDropdown({
  versions,
  selectedVersion,
  latestVersion,
  selectedScope,
  catalog,
  listingRef,
  pathname,
  search,
  nextVersionCursor,
  hasNextVersionPage,
}: {
  versions: readonly MarketplaceVersionOption[];
  selectedVersion: string;
  latestVersion: string;
  selectedScope: MarketplaceLayoutContext["selectedScope"];
  catalog: MarketplaceCatalog;
  listingRef: string;
  pathname: string;
  search: string;
  nextVersionCursor?: string;
  hasNextVersionPage: boolean;
}) {
  return (
    <details className="group relative">
      <summary
        aria-label={`Version history. Selected version v${selectedVersion}`}
        // Looks like the buttons beside it, so the row reads as one set of controls.
        className={buttonClassName(
          "secondary",
          "w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden",
        )}
      >
        <span>v{selectedVersion}</span>
        <Icon
          name="chevron-down"
          className="size-3.5 text-[var(--bo-muted-2)] transition-transform duration-150 ease-out group-open:rotate-180"
        />
      </summary>
      <div className="absolute top-full left-0 z-30 mt-space-100 w-[min(20rem,calc(100vw-4rem))] rounded-[4px] bg-[var(--bo-panel)] p-space-100 shadow-[0_18px_48px_rgba(0,0,0,0.18),0_0_0_1px_var(--bo-border-strong)] @2xl:right-0 @2xl:left-auto">
        <div className="max-h-80 space-y-space-050 overflow-y-auto">
          {versions.map((version) => {
            const isLatest = version.version === latestVersion;
            const isSelected = version.version === selectedVersion;
            return (
              <Link
                key={version.version}
                to={buildPackageVersionPath(pathname, search, selectedVersion, version.version)}
                preventScrollReset
                aria-current={isSelected ? "page" : undefined}
                onClick={(event) => {
                  event.currentTarget.closest("details")?.removeAttribute("open");
                }}
                className={
                  isSelected
                    ? "flex min-h-12 items-center justify-between gap-space-150 bg-[var(--bo-selected-bg)] px-space-100 py-space-100 text-[var(--bo-fg)] shadow-[inset_0_0_0_1px_var(--bo-selected-border),var(--bo-selected-shadow)] outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30"
                    : "flex min-h-12 items-center justify-between gap-space-150 px-space-100 py-space-100 text-[var(--bo-fg)] transition-colors duration-150 ease-out outline-none hover:bg-[var(--bo-panel-2)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30"
                }
              >
                <span className="min-w-0">
                  <span className="block text-xs font-semibold">v{version.version}</span>
                  <span className="mt-space-050 block text-[10px] text-[var(--bo-muted-2)]">
                    {version.publishedAt ? formatDate(version.publishedAt) : "Published release"}
                  </span>
                </span>
                {isLatest ? (
                  <BackofficeStatusLight tone="info">Latest</BackofficeStatusLight>
                ) : null}
              </Link>
            );
          })}
        </div>
        {hasNextVersionPage && nextVersionCursor ? (
          <Link
            to={`${marketplaceListingPath(listingRef, selectedScope, catalog)}?versionCursor=${encodeURIComponent(nextVersionCursor)}`}
            className="mt-space-100 flex min-h-10 items-center justify-center border-t border-[color:var(--bo-border)] px-space-100 pt-space-100 text-center text-[9px] font-semibold tracking-[0.16em] text-[var(--bo-muted)] uppercase transition-colors duration-150 ease-out hover:text-[var(--bo-fg)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none"
          >
            Browse older versions →
          </Link>
        ) : null}
      </div>
    </details>
  );
}

function InstallationStartingSurface({ scopeLabel }: { scopeLabel: string }) {
  return (
    <section aria-live="polite">
      <h2 className="text-lg font-semibold tracking-tight text-[var(--bo-fg)]">
        Starting installation
      </h2>
      <p className="mt-space-050 text-sm leading-6 text-pretty text-[var(--bo-muted)]">
        Preparing the selected release for {scopeLabel}.
      </p>
    </section>
  );
}

function InstallationFailureSurface({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="mt-space-150 rounded-[4px] bg-[var(--bo-failed-bg)] p-space-150 text-sm text-[var(--bo-failed)]"
    >
      <p className="font-medium">Installation could not start</p>
      <p className="mt-space-050 leading-6 text-pretty">{message}</p>
    </div>
  );
}
