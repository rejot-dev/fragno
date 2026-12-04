import type { AutomationRouteDefinition } from "@fragno-dev/backoffice-api/v0/automation";

import { AutomationDetailRows } from "./detail-rows";
import { formatTimestamp, formatTimestampInTimeZone } from "./formatting";
import { automationRouteActionDetailRows, automationRouteActionLabel } from "./route-action";
import { AutomationEventMatcherDetail, AutomationRouteTargetDetail } from "./route-configuration";
import { automationRouteScriptLink } from "./route-links";

export function AutomationRouteDetail({
  route,
  filesScopePath,
  eventPath,
  compact = false,
}: {
  route: AutomationRouteDefinition;
  filesScopePath: string;
  eventPath: (source: string, eventType: string) => string;
  compact?: boolean;
}) {
  const scriptLink = automationRouteScriptLink(route, filesScopePath);

  return (
    <div className="space-y-space-100">
      <div className="space-y-space-100">
        <div className="flex flex-wrap items-start justify-between gap-space-100">
          <div className="min-w-0">
            <h2
              className={`${compact ? "text-lg" : "text-2xl"} font-semibold text-balance text-[var(--bo-fg)]`}
            >
              {route.name}
            </h2>
            <p className="mt-space-050 font-mono text-[10px] break-all text-[var(--bo-muted-2)]">
              {route.id}
            </p>
          </div>
          <span
            className={
              route.enabled
                ? "border border-emerald-500/40 bg-emerald-500/10 px-space-100 py-space-050 text-[8px] font-semibold tracking-[0.18em] text-emerald-700 uppercase dark:text-emerald-200"
                : "border border-[color:var(--bo-border)] px-space-100 py-space-050 text-[8px] font-semibold tracking-[0.18em] text-[var(--bo-muted-2)] uppercase"
            }
          >
            {route.enabled ? "enabled" : "disabled"}
          </span>
        </div>
        {route.description ? (
          <p className="text-xs leading-5 text-[var(--bo-muted)]">{route.description}</p>
        ) : null}
      </div>

      <div className="overflow-hidden border border-[color:var(--bo-border)] bg-[var(--bo-panel)]">
        <div className="border-b border-[color:var(--bo-border)] px-space-100 py-space-100">
          <p className="text-[9px] tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">Route</p>
        </div>
        <AutomationDetailRows
          compact={compact}
          layout="route"
          rows={[
            ...(route.trigger.kind === "event"
              ? [
                  { label: "source", value: route.trigger.source },
                  {
                    label: "event",
                    value: route.trigger.eventType,
                    to: eventPath(route.trigger.source, route.trigger.eventType),
                  },
                ]
              : [{ label: "trigger", value: "schedule" }]),
            { label: "priority", value: String(route.priority) },
            ...(route.steward.kind === "package"
              ? [{ label: "managed by", value: route.steward.listingId }]
              : route.steward.kind === "app"
                ? [{ label: "managed by app", value: route.steward.appId }]
                : []),
          ]}
        />
      </div>

      <div className="overflow-hidden border border-[color:var(--bo-border)] bg-[var(--bo-panel)]">
        <div className="border-b border-[color:var(--bo-border)] px-space-100 py-space-100">
          <p className="text-[9px] tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">
            Action · {route.action.kind}
          </p>
          <p className="mt-space-050 text-xs font-medium text-[var(--bo-fg)]">
            {automationRouteActionLabel(route)}
          </p>
        </div>
        <AutomationDetailRows
          compact={compact}
          layout="route"
          rows={automationRouteActionDetailRows(route, { scriptLink, labelSet: "route" })}
        />
      </div>

      {route.action.kind === "send_workflow_event" ? (
        <AutomationRouteTargetDetail target={route.action.target} />
      ) : null}
      {route.action.kind === "forward_event" ? (
        <AutomationRouteTargetDetail target={route.action.targetScope} />
      ) : null}

      {route.trigger.kind === "event" ? (
        <AutomationEventMatcherDetail matcher={route.trigger.matcher} />
      ) : (
        <div className="overflow-hidden border border-[color:var(--bo-border)] bg-[var(--bo-panel)]">
          <div className="flex flex-wrap items-start justify-between gap-space-100 border-b border-[color:var(--bo-border)] px-space-100 py-space-100">
            <div>
              <p className="text-[9px] tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">
                Schedule
              </p>
              <p className="mt-space-050 text-xs font-medium text-[var(--bo-fg)]">
                {route.trigger.cadence.kind === "once"
                  ? "One-time occurrence"
                  : "Recurring cron schedule"}
              </p>
            </div>
            <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-050 text-[8px] font-semibold tracking-[0.14em] text-[var(--bo-muted)] uppercase">
              {route.trigger.cadence.kind}
            </span>
          </div>
          <dl className="divide-y divide-[color:var(--bo-border)]">
            {route.trigger.cadence.kind === "once" ? (
              <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-space-050 px-space-100 py-space-100">
                <dt className="text-[9px] tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">
                  Runs at
                </dt>
                <dd className="text-[11px] text-[var(--bo-fg)] tabular-nums">
                  <time dateTime={route.trigger.cadence.at}>
                    {formatTimestamp(route.trigger.cadence.at)}
                  </time>
                </dd>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-space-050 px-space-100 py-space-100">
                  <dt className="text-[9px] tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">
                    Expression
                  </dt>
                  <dd className="font-mono text-[11px] text-[var(--bo-fg)] tabular-nums">
                    {route.trigger.cadence.expression}
                  </dd>
                </div>
                <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-space-050 px-space-100 py-space-100">
                  <dt className="text-[9px] tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">
                    Time zone
                  </dt>
                  <dd className="font-mono text-[11px] text-[var(--bo-fg)]">
                    {route.trigger.cadence.timeZone}
                  </dd>
                </div>
              </>
            )}
            <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-space-050 bg-[var(--bo-panel-2)] px-space-100 py-space-100">
              <dt className="text-[9px] tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">
                Next
              </dt>
              <dd className="text-[11px] text-[var(--bo-fg)] tabular-nums">
                {route.nextOccurrenceAt ? (
                  <time dateTime={route.nextOccurrenceAt}>
                    {formatTimestampInTimeZone(
                      route.nextOccurrenceAt,
                      route.trigger.cadence.kind === "cron"
                        ? route.trigger.cadence.timeZone
                        : "UTC",
                    )}
                  </time>
                ) : (
                  <span className="text-[var(--bo-muted)]">None queued</span>
                )}
              </dd>
            </div>
          </dl>
        </div>
      )}
    </div>
  );
}
