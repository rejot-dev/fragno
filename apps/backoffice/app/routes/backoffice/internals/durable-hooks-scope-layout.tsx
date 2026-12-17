import type { DurableHookStatus } from "@fragno-dev/db/durable-hooks";
import { backofficeScopeOrganization } from "@leyway/api/v0/shared/scope";
import { Button, ButtonLink } from "@leyway/design-system/controls/button";
import { LocalTimestamp } from "@leyway/design-system/data/local-timestamp";
import { EmptyState } from "@leyway/design-system/feedback/empty-state";
import { InlineAlert } from "@leyway/design-system/feedback/inline-alert";
import { BackofficeStatusLight } from "@leyway/design-system/feedback/status-light";
import { BackofficeSystemState } from "@leyway/design-system/feedback/system-state";
import {
  SurfacePanel,
  SurfacePanelBody,
  SurfacePanelFooter,
  SurfaceTable,
  SurfaceTableRow,
  type SurfaceTableColumn,
} from "@leyway/design-system/layout/surface-panel";
import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";
import {
  Form,
  Link,
  Outlet,
  useFormAction,
  useLocation,
  useNavigation,
  useParams,
} from "react-router";

import {
  backofficeRouteScopeFromResolvedScope,
  backofficeRuntimeScopeFromResolvedScope,
} from "@/backoffice-runtime/resolved-scope";
import type { DurableHookQueueResponse } from "@/fragno/durable-hooks";

import type { Route } from "./+types/durable-hooks-scope-layout";
import {
  selectedDurableHookCommands,
  resolveRequestedSelection,
} from "./durable-hooks-objects.server";
import {
  createDurableHooksObjectOptions,
  defaultDurableHooksObjectForScope,
  durableHooksSelectionPath,
  DURABLE_HOOKS_OBJECT_CONFIGURE_META,
  getDurableHooksLoaderErrorMessage,
  getDurableHooksObjectDefinition,
  resolveDurableHooksScopeSelection,
  type DurableHooksObjectOption,
  type DurableHooksScopeSelection,
} from "./durable-hooks-scope";
import {
  DURABLE_HOOK_STATUSES,
  durableHookStatusLabel,
  durableHookStatusTone,
} from "./durable-hooks-shared";

export type DurableHooksScopeOutletContext = {
  objectBasePath: string;
};

type DurableHooksScopeLoaderData = DurableHookQueueResponse & {
  /** The status the queue lists; null lists every hook. */
  status: DurableHookStatus | null;
  error: string | null;
  selection: DurableHooksScopeSelection;
  objectOptions: DurableHooksObjectOption[];
  objectNotFound: boolean;
};

const HOOK_COLUMNS: SurfaceTableColumn[] = [
  { label: "Hook", align: "start" },
  { label: "Status", align: "start" },
  { label: "Attempts", align: "end" },
  { label: "Last attempt", align: "start" },
  { label: "Next retry", align: "start" },
  { label: "Created", align: "start" },
];

const parsePageSize = (value: string | null) => {
  if (!value) {
    return undefined;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
};

export async function loader({ params, context, url }: Route.LoaderArgs) {
  const { scope, requestedSelection } = resolveRequestedSelection(context, params.objectId);
  const selection =
    requestedSelection ??
    resolveDurableHooksScopeSelection({
      scope,
      objectId: defaultDurableHooksObjectForScope(backofficeRuntimeScopeFromResolvedScope(scope)),
    });
  if (!selection) {
    throw new Response("Not Found", { status: 404 });
  }

  const cursor = url.searchParams.get("cursor") ?? undefined;
  const pageSize = parsePageSize(url.searchParams.get("pageSize"));
  const requestedStatus = url.searchParams.get("status");
  const status = DURABLE_HOOK_STATUSES.find((value) => value === requestedStatus) ?? null;
  const inspectorData = {
    status,
    selection,
    objectOptions: createDurableHooksObjectOptions(selection),
    objectNotFound: requestedSelection === null,
  };

  if (!requestedSelection) {
    return {
      configured: false,
      hooksEnabled: false,
      namespace: null,
      items: [],
      cursor: undefined,
      hasNextPage: false,
      error: null,
      ...inspectorData,
    } satisfies DurableHooksScopeLoaderData;
  }

  try {
    const queue = await selectedDurableHookCommands({ context, selection }).getDurableHookQueue({
      cursor,
      pageSize,
      ...(status ? { status } : {}),
    });
    return {
      ...queue,
      error: null,
      ...inspectorData,
    } satisfies DurableHooksScopeLoaderData;
  } catch (error) {
    return {
      configured: false,
      hooksEnabled: false,
      namespace: null,
      items: [],
      cursor: undefined,
      hasNextPage: false,
      error: getDurableHooksLoaderErrorMessage({ selection, error }),
      ...inspectorData,
    } satisfies DurableHooksScopeLoaderData;
  }
}

/**
 * Wakes the selected object's hooks: its alarm fires now, so the hooks it left pending run even when
 * the alarm that should have run them was lost.
 */
export async function action({ params, context }: Route.ActionArgs) {
  const { requestedSelection } = resolveRequestedSelection(context, params.objectId);
  if (!requestedSelection) {
    throw new Response("Not Found", { status: 404 });
  }
  await selectedDurableHookCommands({ context, selection: requestedSelection }).wakeDurableHooks();
  return { woke: true };
}

export function meta({ loaderData }: Route.MetaArgs) {
  const scopeLabel = loaderData?.selection.label ?? "scope";
  const objectLabel = loaderData
    ? (getDurableHooksObjectDefinition(loaderData.selection.objectId)?.label ?? "object")
    : "object";
  return [{ title: `Durable Hooks · ${scopeLabel} · ${objectLabel}` }];
}

function DurableHooksObjectPicker({
  selectedObjectId,
  options,
}: {
  selectedObjectId: DurableHooksScopeSelection["objectId"] | null;
  options: DurableHooksObjectOption[];
}) {
  return (
    // The scope policy in the Backoffice object registry decides which objects are listed.
    <BackofficeTabHeader
      trail={[]}
      items={options.map((option) => ({
        id: option.id,
        icon: null,
        label: option.label,
        to: option.to,
        active: option.id === selectedObjectId,
      }))}
      ariaLabel="Durable hook objects"
      trailing={null}
      options={null}
    />
  );
}

export default function BackofficeDurableHooksScopeLayout({ loaderData }: Route.ComponentProps) {
  const {
    items,
    configured,
    hooksEnabled,
    namespace,
    error,
    cursor,
    hasNextPage,
    status,
    selection,
    objectOptions,
    objectNotFound,
  } = loaderData;
  const location = useLocation();
  const navigation = useNavigation();
  const wakeAction = useFormAction();
  // The detail panel submits its own form; only this one's submission is waking.
  const waking = navigation.state === "submitting" && navigation.formAction === wakeAction;
  const params = useParams();
  const selectedHookId = params.hookId ?? null;
  const objectBasePath = durableHooksSelectionPath(selection);
  const searchParams = new URLSearchParams(location.search);
  const currentCursor = searchParams.get("cursor");
  const isDetailRoute = Boolean(selectedHookId);
  const listVisibility = isDetailRoute ? "hidden lg:block" : "block";
  const detailVisibility = isDetailRoute ? "block" : "hidden lg:block";
  const objectLabel =
    getDurableHooksObjectDefinition(selection.objectId)?.label ?? selection.objectId;
  const configureMeta = DURABLE_HOOKS_OBJECT_CONFIGURE_META[selection.objectId] ?? null;
  const selectionRouteScope = backofficeRouteScopeFromResolvedScope(selection.resolvedScope);
  const configureOrgSlug = backofficeScopeOrganization(selectionRouteScope)?.orgSlug;
  const configurePath =
    configureOrgSlug && configureMeta ? configureMeta.path(configureOrgSlug) : null;
  const queueCount = items.length;

  const nextSearchParams = new URLSearchParams(searchParams);
  if (cursor) {
    nextSearchParams.set("cursor", cursor);
  }
  const nextSearch = nextSearchParams.toString();
  const nextPageHref = cursor ? `${objectBasePath}?${nextSearch}` : null;
  const newestSearchParams = new URLSearchParams(searchParams);
  newestSearchParams.delete("cursor");
  const newestSearch = newestSearchParams.toString();
  const newestPageHref = newestSearch ? `${objectBasePath}?${newestSearch}` : objectBasePath;
  const statusFilterHref = (filter: DurableHookStatus | null) => {
    const filterSearchParams = new URLSearchParams(searchParams);
    // A cursor continues only the listing it came from.
    filterSearchParams.delete("cursor");
    if (filter) {
      filterSearchParams.set("status", filter);
    } else {
      filterSearchParams.delete("status");
    }
    const filterSearch = filterSearchParams.toString();
    return filterSearch ? `${objectBasePath}?${filterSearch}` : objectBasePath;
  };

  return (
    <>
      <DurableHooksObjectPicker
        selectedObjectId={objectNotFound ? null : selection.objectId}
        options={objectOptions}
      />

      {objectNotFound ? (
        <BackofficeSystemState
          tone="error"
          label="404 · Not found"
          title="Durable object not found."
          description={`This fragment or Durable Object is not available in the ${selection.kind} scope ${selection.label}.`}
        />
      ) : (
        <section className="grid min-w-0 items-start gap-space-150 lg:grid-cols-[1.5fr_1fr]">
          <div className={`${listVisibility} flex min-w-0 flex-col gap-space-100`}>
            <BackofficeTabHeader
              trail={[]}
              items={[null, ...DURABLE_HOOK_STATUSES].map((filter) => ({
                id: filter ?? "all",
                icon: null,
                label: filter ? durableHookStatusLabel(filter) : "All",
                to: statusFilterHref(filter),
                active: filter === status,
              }))}
              ariaLabel="Durable hook status"
              trailing={null}
              options={null}
            />
            <SurfacePanel
              caption={`${objectLabel} queue · ${queueCount} shown`}
              actions={
                <div className="flex items-center gap-space-100">
                  {namespace ? (
                    <span className="font-mono text-xs text-[var(--bo-muted-2)]">{namespace}</span>
                  ) : null}
                  {configured && hooksEnabled ? (
                    // Recovers hooks left pending by a lost alarm; firing it early is harmless.
                    <Form method="post">
                      <Button type="submit" variant="secondary" disabled={waking}>
                        {waking ? "Waking…" : "Wake hooks"}
                      </Button>
                    </Form>
                  ) : null}
                </div>
              }
            >
              {error ? (
                <SurfacePanelBody>
                  <InlineAlert>{error}</InlineAlert>
                </SurfacePanelBody>
              ) : !configured ? (
                <BackofficeSystemState
                  tone="empty"
                  label="Not configured"
                  title={`${objectLabel} is not configured for this ${selection.kind} scope.`}
                  description="Its durable hooks queue once the fragment is configured."
                  actions={
                    configureMeta && configurePath ? (
                      <ButtonLink to={configurePath} variant="accent">
                        {configureMeta.label}
                      </ButtonLink>
                    ) : null
                  }
                  flush
                />
              ) : !hooksEnabled ? (
                <BackofficeSystemState
                  tone="empty"
                  label="Disabled"
                  title="Durable hooks are disabled for this object."
                  description="Enable durable hooks to begin queueing work."
                  flush
                />
              ) : queueCount === 0 ? (
                <EmptyState
                  title={
                    status
                      ? `No ${durableHookStatusLabel(status).toLowerCase()} durable hooks.`
                      : "No durable hooks are queued right now."
                  }
                  description="Hooks appear here while they wait, retry, or after they settle."
                  action={null}
                />
              ) : (
                <SurfaceTable columns={HOOK_COLUMNS}>
                  {items.map((hook) => {
                    const isSelected = hook.id === selectedHookId;
                    return (
                      <SurfaceTableRow
                        key={hook.id}
                        columns={HOOK_COLUMNS}
                        cells={[
                          <div key="hook" className="min-w-0">
                            <Link
                              to={`${objectBasePath}/${encodeURIComponent(hook.id)}${location.search}`}
                              aria-current={isSelected ? "page" : undefined}
                              aria-label={`View durable hook ${hook.hookName}`}
                              className={`font-semibold hover:underline ${
                                isSelected ? "text-[var(--bo-accent-fg)]" : "text-[var(--bo-fg)]"
                              }`}
                            >
                              {hook.hookName}
                            </Link>
                            <p className="font-mono text-[11px] text-[var(--bo-muted-2)]">
                              {hook.id}
                            </p>
                          </div>,
                          <BackofficeStatusLight
                            key="status"
                            tone={durableHookStatusTone(hook.status)}
                          >
                            {hook.status}
                          </BackofficeStatusLight>,
                          `${hook.attempts} / ${hook.maxAttempts}`,
                          <span key="last" className="whitespace-nowrap">
                            {hook.lastAttemptAt ? (
                              <LocalTimestamp value={new Date(hook.lastAttemptAt)} />
                            ) : (
                              "—"
                            )}
                          </span>,
                          <span key="next" className="whitespace-nowrap">
                            {hook.nextRetryAt ? (
                              <LocalTimestamp value={new Date(hook.nextRetryAt)} />
                            ) : (
                              "—"
                            )}
                          </span>,
                          <span key="created" className="whitespace-nowrap">
                            {hook.createdAt ? (
                              <LocalTimestamp value={new Date(hook.createdAt)} />
                            ) : (
                              "—"
                            )}
                          </span>,
                        ]}
                      />
                    );
                  })}
                </SurfaceTable>
              )}
              {currentCursor || (hasNextPage && nextPageHref) ? (
                <SurfacePanelFooter>
                  {currentCursor ? (
                    <ButtonLink to={newestPageHref} variant="secondary">
                      Newest
                    </ButtonLink>
                  ) : null}
                  {hasNextPage && nextPageHref ? (
                    <ButtonLink to={nextPageHref} variant="secondary">
                      Next page
                    </ButtonLink>
                  ) : null}
                </SurfacePanelFooter>
              ) : null}
            </SurfacePanel>
          </div>

          <div className={`${detailVisibility} min-w-0`}>
            <Outlet context={{ objectBasePath } satisfies DurableHooksScopeOutletContext} />
          </div>
        </section>
      )}
    </>
  );
}
