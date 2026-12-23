import { Button, IconButtonLink } from "@leyway/design-system/controls/button";
import { Input } from "@leyway/design-system/controls/input";
import { ProgressMeter } from "@leyway/design-system/data/progress-meter";
import { EmptyState } from "@leyway/design-system/feedback/empty-state";
import { Icon } from "@leyway/design-system/icon";
import {
  SurfaceFacts,
  SurfacePanel,
  SurfaceTable,
  SurfaceTableRow,
  type SurfaceTableColumn,
} from "@leyway/design-system/layout/surface-panel";
import { Form, useParams } from "react-router";

import { backofficeOrganizationContextScope } from "@/backoffice-runtime/resolved-scope";
import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import { billingPeriodSchema, type BillingStatementTracker } from "@/fragno/billing";
import { formatNanoUsd } from "@/fragno/billing/nano-usd";
import {
  formatUsageLimit,
  formatUsageQuantity,
  usageLimitResetAt,
  type UsageLimitStatus,
  type UsageLimits,
} from "@/fragno/billing/usage-limits";
import { getBackofficeShellRequest } from "@/layouts/backoffice-shell-request.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/organization-billing";
import { throwBackofficeOrganizationNotFound } from "./route-errors";
import { SettingsTabs } from "./settings-tabs";
import { UsageExplorer } from "./usage-explorer";
import { readUsageExplorer } from "./usage-explorer.server";

const TOTAL_COST_METER = "ai.cost.total";

const BILLING_PERIOD_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const BILLING_INTEGER_FORMATTER = new Intl.NumberFormat("en-US");
const BILLING_TIMESTAMP_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

const currentUtcPeriod = () => new Date().toISOString().slice(0, 7);

const shiftPeriod = (period: string, months: number) => {
  const [year, month] = period.split("-").map(Number);
  const absoluteMonth = year * 12 + month - 1 + months;
  const shiftedYear = Math.floor(absoluteMonth / 12);
  const shiftedMonth = absoluteMonth - shiftedYear * 12 + 1;
  return `${String(shiftedYear).padStart(4, "0")}-${String(shiftedMonth).padStart(2, "0")}`;
};

const formatPeriod = (period: string) =>
  BILLING_PERIOD_FORMATTER.format(new Date(`${period}-01T00:00:00.000Z`));

const formatInteger = (quantity: string | undefined) =>
  BILLING_INTEGER_FORMATTER.format(BigInt(quantity ?? "0"));

const formatTrackerQuantity = (tracker: BillingStatementTracker) =>
  tracker.unit === "nano-usd" ? formatNanoUsd(tracker.quantity) : formatInteger(tracker.quantity);

const formatTimestamp = (value: string) => BILLING_TIMESTAMP_FORMATTER.format(new Date(value));

const billingPagePath = (period: string) => `?${new URLSearchParams({ period }).toString()}`;

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const { me, personalScope } = getBackofficeShellRequest(context);

  const organization = me.organizations.find(
    (entry) => entry.organization.slug === params.orgSlug,
  )?.organization;
  if (params.orgSlug && !organization) {
    throwBackofficeOrganizationNotFound(params.orgSlug);
  }

  const search = new URL(request.url).searchParams;
  const requestedPeriod = search.get("period");
  const periodResult =
    requestedPeriod === null
      ? { success: true as const, data: currentUtcPeriod() }
      : billingPeriodSchema.safeParse(requestedPeriod.trim());
  if (!periodResult.success) {
    throw new Response("Invalid billing period.", { status: 400 });
  }
  const period = periodResult.data;
  const billing = context
    .get(BackofficeWorkerContext)
    .runtime.objects.billing.for(
      organization ? backofficeOrganizationContextScope(organization) : personalScope,
    ).commands;
  const [statement, limits, explorer] = await Promise.all([
    billing.getStatement({ period }),
    billing.getUsageLimits(),
    readUsageExplorer(billing, period, search),
  ]);

  return {
    period,
    trackers: statement.trackers,
    limits,
    explorer,
    ownerName: organization?.name ?? "Personal",
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `${loaderData?.ownerName ?? "Personal"} usage` }];
}

// Framed like SurfacePagination's page buttons, so stepping months reads as stepping pages.
const MONTH_BUTTON =
  "border border-[color:var(--bo-border)] bg-[var(--bo-panel)] text-[var(--bo-fg)]";

export default function BackofficeOrganizationBilling({ loaderData }: Route.ComponentProps) {
  const { orgSlug } = useParams();
  const usage = <BillingUsage {...loaderData} />;
  // Organization billing sits under the organization's tabs, personal usage under the user's
  // settings, so each is where the other is in its own scope.
  if (orgSlug !== undefined) {
    return usage;
  }
  return (
    <div className="flex flex-1 flex-col">
      <h1 className="sr-only">Personal usage</h1>
      <SettingsTabs active="usage" />
      <div className={`${backofficePageBodyClassName} flex flex-col gap-space-150`}>{usage}</div>
    </div>
  );
}

const LEDGER_COLUMNS: readonly SurfaceTableColumn[] = [
  { label: "Meter", align: "start" },
  { label: "Quantity", align: "end" },
  { label: "Events", align: "end" },
  { label: "First seen", align: "start" },
  { label: "Last seen", align: "start" },
];

function BillingUsage({
  period,
  trackers,
  limits,
  explorer,
  ownerName,
}: Route.ComponentProps["loaderData"]) {
  const totalCost = trackers.find((tracker) => tracker.meter === TOTAL_COST_METER)?.quantity;
  const previousPeriod = shiftPeriod(period, -1);
  const nextPeriod = shiftPeriod(period, 1);
  const currentPeriod = currentUtcPeriod();

  return (
    <>
      <SurfacePanel
        caption={`${ownerName} usage · ${formatPeriod(period)}`}
        actions={
          <>
            <IconButtonLink
              label="Previous month"
              to={billingPagePath(previousPeriod)}
              className={MONTH_BUTTON}
            >
              <Icon name="chevron-left" className="size-4" />
            </IconButtonLink>
            <Form method="get" className="flex gap-space-100">
              <Input
                key={period}
                type="month"
                name="period"
                aria-label="Billing month"
                defaultValue={period}
                className="text-xs"
              />
              <Button variant="secondary" type="submit">
                View
              </Button>
            </Form>
            {nextPeriod <= currentPeriod ? (
              <IconButtonLink
                label="Next month"
                to={billingPagePath(nextPeriod)}
                className={MONTH_BUTTON}
              >
                <Icon name="chevron-right" className="size-4" />
              </IconButtonLink>
            ) : null}
          </>
        }
      >
        <SurfaceFacts
          items={[
            {
              key: "cost",
              label: "Recorded model cost",
              value: (
                <>
                  <span className="text-2xl tracking-[-0.02em] tabular-nums">
                    {formatNanoUsd(totalCost ?? "0")}
                  </span>
                  <span className="block text-xs font-normal text-[var(--bo-muted)]">
                    Recorded by UTC month. Not an invoice.
                  </span>
                </>
              ),
            },
            {
              key: "meters",
              label: "Meters",
              value: <span className="text-2xl tabular-nums">{trackers.length}</span>,
            },
          ]}
        />
      </SurfacePanel>

      {/* Limits apply to the current month only, so past months show none. */}
      {limits.period === period ? <UsageLimitsPanel limits={limits} /> : null}

      <SurfacePanel caption="Usage ledger" actions={null}>
        {trackers.length === 0 ? (
          <EmptyState
            title={`No measurements were recorded for ${formatPeriod(period)}.`}
            description="Model calls and other metered work appear here as they are recorded."
            action={null}
          />
        ) : (
          <SurfaceTable columns={LEDGER_COLUMNS}>
            {trackers.map((tracker) => (
              <SurfaceTableRow
                key={tracker.meter}
                columns={LEDGER_COLUMNS}
                cells={[
                  <span key="meter" className="block">
                    <span className="block font-mono text-xs font-semibold text-[var(--bo-fg)]">
                      {tracker.meter}
                    </span>
                    <span className="block text-xs text-[var(--bo-muted)]">{tracker.unit}</span>
                  </span>,
                  <span key="quantity" className="font-semibold text-[var(--bo-fg)]">
                    {formatTrackerQuantity(tracker)}
                  </span>,
                  formatInteger(tracker.eventCount),
                  <span key="first" className="text-xs whitespace-nowrap">
                    {formatTimestamp(tracker.firstOccurredAt)}
                  </span>,
                  <span key="last" className="text-xs whitespace-nowrap">
                    {formatTimestamp(tracker.lastOccurredAt)}
                  </span>,
                ]}
              />
            ))}
          </SurfaceTable>
        )}
      </SurfacePanel>

      <UsageExplorer period={period} view={explorer} />
    </>
  );
}

const USAGE_LIMITS = {
  "ai.cost.total": {
    label: "Model cost",
    refused: "New agent prompts and model calls are refused",
  },
  "email.sent": { label: "Emails sent", refused: "New emails are refused" },
} as const satisfies Record<UsageLimitStatus["meter"], { label: string; refused: string }>;

function UsageLimitsPanel({ limits }: { limits: UsageLimits }) {
  const resetsOn = formatTimestamp(usageLimitResetAt(limits.period).toISOString());
  return (
    <SurfacePanel caption="Monthly limits" actions={null}>
      <div className="grid gap-space-100 p-space-100 sm:grid-cols-2">
        {limits.limits.map((status) => {
          const percent = usageLimitPercent(status);
          return (
            <ProgressMeter
              key={status.meter}
              label={USAGE_LIMITS[status.meter].label}
              percent={percent}
              tone={
                status.limit.kind === "unlimited"
                  ? "muted"
                  : percent >= 100
                    ? "failed"
                    : percent >= 80
                      ? "waiting"
                      : "info"
              }
              detail={`${formatUsageQuantity(status.meter, status.used)} of ${formatUsageLimit(status.meter, status.limit)}${
                percent >= 100 ? ` · ${USAGE_LIMITS[status.meter].refused}` : ""
              } · Resets ${resetsOn}`}
            />
          );
        })}
      </div>
    </SurfacePanel>
  );
}

function usageLimitPercent({ limit, used }: UsageLimitStatus): number {
  if (limit.kind === "unlimited") {
    return 0;
  }
  const quantity = BigInt(limit.quantity);
  return quantity === 0n ? 100 : Number((BigInt(used) * 100n) / quantity);
}
