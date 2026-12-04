import type {
  AutomationActorMatcher,
  AutomationEventMatcher,
  AutomationRouteScopeTemplate,
  AutomationWorkflowEventTarget,
} from "@fragno-dev/backoffice-api/v0/automation";
import { Icon } from "@fragno-private/design-system/icon";
import type { ReactNode } from "react";

type AutomationRouteTarget = AutomationRouteScopeTemplate | AutomationWorkflowEventTarget;

const targetLabel = (target: AutomationRouteTarget) => {
  switch (target.kind) {
    case "system":
      return "System scope";
    case "subject":
      return "The event's subject";
    case "org":
      return "Organization scope";
    case "project":
      return "Project scope";
    case "user":
      return "User scope";
    case "app":
      return "App scope";
    case "instance_id":
      return "Workflow instance";
    case "stored_instance_id":
      return "Stored workflow instance";
  }

  throw new Error("Unsupported automation route target kind.");
};

const targetRows = (target: AutomationRouteTarget): { label: string; value: string }[] => {
  switch (target.kind) {
    case "system":
    case "subject":
      return [];
    case "org":
      return [{ label: "Organization ID", value: target.orgIdTemplate }];
    case "user":
      return [{ label: "User ID", value: target.userIdTemplate }];
    case "app":
      return [...targetRows(target.owner), { label: "App ID", value: target.appIdTemplate }];
    case "project":
      return [
        ...targetRows(target.owner),
        { label: "Project ID", value: target.projectIdTemplate },
      ];
    case "instance_id":
      return [{ label: "Instance ID", value: target.template }];
    case "stored_instance_id":
      return [{ label: "Storage key", value: target.keyTemplate }];
  }

  throw new Error("Unsupported automation route target kind.");
};

export function AutomationRouteTargetDetail({ target }: { target: AutomationRouteTarget }) {
  const rows = targetRows(target);

  return (
    <section className="overflow-hidden border border-[color:var(--bo-border)] bg-[var(--bo-panel)]">
      <div className="flex items-start justify-between gap-space-100 border-b border-[color:var(--bo-border)] px-space-100 py-space-100">
        <div className="flex min-w-0 items-start gap-space-100">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center bg-violet-500/10 text-violet-700 dark:text-violet-300">
            <Icon name="git-branch" className="h-3.5 w-3.5" strokeWidth={1.8} />
          </span>
          <div className="min-w-0">
            <p className="text-[9px] tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">
              Target
            </p>
            <p className="mt-space-050 text-xs font-medium text-[var(--bo-fg)]">
              {targetLabel(target)}
            </p>
          </div>
        </div>
        <code className="shrink-0 bg-violet-500/8 px-space-100 py-space-050 text-[8px] font-semibold tracking-[0.12em] text-violet-700 uppercase dark:text-violet-300">
          {target.kind}
        </code>
      </div>

      {rows.length > 0 ? (
        <dl className="divide-y divide-[color:var(--bo-border)]">
          {rows.map((row) => (
            <div
              key={row.label}
              className="grid grid-cols-[7rem_minmax(0,1fr)] gap-space-100 px-space-100 py-space-100"
            >
              <dt className="text-[9px] tracking-[0.14em] text-[var(--bo-muted-2)] uppercase">
                {row.label}
              </dt>
              <dd className="font-mono text-[11px] break-all text-[var(--bo-fg)]">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="px-space-100 py-space-100 text-[11px] leading-5 text-[var(--bo-muted)]">
          The event remains in the system scope.
        </p>
      )}
    </section>
  );
}

type AutomationEventMatcherOperator = Extract<AutomationEventMatcher, { path: string }>["op"];

export const matcherOperatorLabel = (operator: AutomationEventMatcherOperator) => {
  switch (operator) {
    case "eq":
      return "equals";
    case "neq":
      return "does not equal";
    case "startsWith":
      return "starts with";
    case "includes":
      return "includes";
    case "exists":
      return "exists";
  }

  throw new Error("Unsupported automation event matcher operator.");
};

export const matcherValueLabel = (value: unknown) => {
  const serialized = JSON.stringify(value);
  return serialized ?? String(value);
};

const actorMatcherRows = (matcher: AutomationActorMatcher) => [
  { label: "Participation", value: matcher.participation },
  { label: "Scope", value: matcher.scope },
  ...(matcher.source ? [{ label: "Source", value: matcher.source }] : []),
  ...(matcher.type ? [{ label: "Type", value: matcher.type }] : []),
  ...(matcher.id ? [{ label: "ID", value: matcher.id }] : []),
  ...("role" in matcher && matcher.role ? [{ label: "Role", value: matcher.role }] : []),
];

function ActorMatcherNode({ matcher }: { matcher: AutomationActorMatcher }) {
  return (
    <div className="py-space-050">
      <div className="flex items-baseline gap-space-100">
        <span className="shrink-0 bg-sky-500/10 px-space-050 py-space-025 text-[8px] font-semibold tracking-[0.14em] text-sky-700 uppercase dark:text-sky-300">
          actor
        </span>
        <p className="text-[10px] text-[var(--bo-muted)]">
          Match trusted actor provenance structurally
        </p>
      </div>
      <dl className="mt-space-100 flex flex-wrap gap-x-space-150 gap-y-space-050 border-l border-sky-500/25 pl-space-100">
        {actorMatcherRows(matcher).map((row) => (
          <div key={row.label} className="flex items-baseline gap-space-050">
            <dt className="text-[8px] tracking-[0.12em] text-[var(--bo-muted-2)] uppercase">
              {row.label}
            </dt>
            <dd className="font-mono text-[10px] text-[var(--bo-fg)]">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function MatcherBranch({
  operator,
  description,
  tone,
  children,
}: {
  operator: "all" | "any" | "not";
  description: string;
  tone: "amber" | "red";
  children: ReactNode;
}) {
  const badgeClassName =
    tone === "red"
      ? "bg-red-500/10 text-red-700 dark:text-red-300"
      : "bg-amber-500/12 text-amber-700 dark:text-amber-300";
  const railClassName =
    tone === "red" ? "border-red-500/25" : "border-[color:var(--bo-border-strong)]";

  return (
    <div className="py-space-050">
      <div className="flex items-baseline gap-space-100">
        <span
          className={`shrink-0 px-space-050 py-space-025 text-[8px] font-semibold tracking-[0.14em] uppercase ${badgeClassName}`}
        >
          {operator}
        </span>
        <p className="text-[10px] text-[var(--bo-muted)]">{description}</p>
      </div>
      <div className={`mt-space-050 ml-space-050 border-l pl-space-100 ${railClassName}`}>
        {children}
      </div>
    </div>
  );
}

const matcherRenderEntries = (matchers: AutomationEventMatcher[]) => {
  const occurrenceByMatcher = new Map<string, number>();

  return matchers.map((matcher) => {
    const matcherIdentity = matcherValueLabel(matcher);
    const occurrence = occurrenceByMatcher.get(matcherIdentity) ?? 0;
    occurrenceByMatcher.set(matcherIdentity, occurrence + 1);

    return { key: `${matcherIdentity}:${occurrence}`, matcher };
  });
};

function MatcherGroup({
  operator,
  matchers,
}: {
  operator: "all" | "any";
  matchers: AutomationEventMatcher[];
}) {
  return (
    <MatcherBranch
      operator={operator}
      description={
        operator === "all" ? "Every condition must match" : "At least one condition must match"
      }
      tone="amber"
    >
      {matchers.length > 0 ? (
        <div className="space-y-space-025">
          {matcherRenderEntries(matchers).map(({ key, matcher }) => (
            <MatcherNode key={key} matcher={matcher} />
          ))}
        </div>
      ) : (
        <p className="py-space-050 text-[10px] text-[var(--bo-muted-2)]">No conditions</p>
      )}
    </MatcherBranch>
  );
}

function MatcherNode({ matcher }: { matcher: AutomationEventMatcher }) {
  if ("all" in matcher) {
    return <MatcherGroup operator="all" matchers={matcher.all} />;
  }
  if ("any" in matcher) {
    return <MatcherGroup operator="any" matchers={matcher.any} />;
  }

  if ("not" in matcher) {
    return (
      <MatcherBranch operator="not" description="The condition must not match" tone="red">
        <MatcherNode matcher={matcher.not} />
      </MatcherBranch>
    );
  }
  if ("actor" in matcher) {
    return <ActorMatcherNode matcher={matcher.actor} />;
  }

  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-space-100 gap-y-space-050 py-space-050">
      <code className="min-w-0 bg-[var(--bo-panel-2)] px-space-050 py-space-025 text-[10px] break-all text-[var(--bo-fg)]">
        {matcher.path}
      </code>
      <span className="shrink-0 text-[9px] font-medium text-amber-700 dark:text-amber-300">
        {matcherOperatorLabel(matcher.op)}
      </span>
      {matcher.op !== "exists" ? (
        <code className="min-w-0 font-mono text-[10px] break-all text-[var(--bo-muted)]">
          {matcherValueLabel(matcher.value)}
        </code>
      ) : null}
    </div>
  );
}

export function AutomationEventMatcherDetail({
  matcher,
}: {
  matcher: AutomationEventMatcher | null;
}) {
  return (
    <section className="overflow-hidden border border-[color:var(--bo-border)] bg-[var(--bo-panel)]">
      <div className="flex items-start gap-space-100 border-b border-[color:var(--bo-border)] px-space-100 py-space-100">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center bg-amber-500/10 text-amber-700 dark:text-amber-300">
          <Icon name="code" className="h-3.5 w-3.5" strokeWidth={1.8} />
        </span>
        <div>
          <p className="text-[9px] tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">Matcher</p>
          <p className="mt-space-050 text-xs font-medium text-[var(--bo-fg)]">
            {matcher ? "Conditional event match" : "All source events"}
          </p>
        </div>
      </div>

      <div className="px-space-100 py-space-100">
        {matcher ? (
          <MatcherNode matcher={matcher} />
        ) : (
          <div className="flex items-start gap-space-100 text-[11px] leading-5 text-[var(--bo-muted)]">
            <Icon
              name="disc"
              className="mt-space-025 h-3.5 w-3.5 shrink-0 text-[var(--bo-muted-2)]"
            />
            <p>Every event matching this source and event type activates the route.</p>
          </div>
        )}
      </div>
    </section>
  );
}
