import { Button } from "../controls/button";
import { ListRow, ListRowIcon, RowList } from "../data/list-row";
import { formatRelativeTime } from "../data/relative-time";
import { BackofficeStatusLight } from "../feedback/status-light";
import { Icon, type IconName } from "../icon";
import { Panel } from "../layout/panel";
import {
  SurfacePanel,
  SurfaceTable,
  SurfaceTableRow,
  type SurfaceTableColumn,
} from "../layout/surface-panel";
import { AppPreviewHighlight } from "./app-preview-highlight";

// The app's pages as previews draw them, from the same components and in the shapes the real pages
// render, but from data the caller makes up.

/** What the Overview's Needs attention lists: a run asking for input, a failing workflow, or a
 * connection that stopped working. */
export type AppPreviewAttention =
  | { kind: "awaiting-input"; workflow: string; updatedAt: Date }
  | {
      kind: "failing-workflow";
      workflow: string;
      error: string;
      erroredRuns: number;
      updatedAt: Date;
    }
  | { kind: "connection-unavailable"; displayName: string; kindLabel: string; changedAt: Date };

/**
 * A pointer on the Investigate button of the failing workflow named `workflow`, as a preview shows
 * someone handing it to the assistant; `pressed` once they press it.
 */
export type AppPreviewInvestigating = { workflow: string; pressed: boolean };

/** One row of Recent activity: what an event set in motion, what set it off, and how it went. */
export type AppPreviewActivity = {
  id: string;
  title: string;
  trigger: string;
  icon: IconName;
  outcome: { kind: "waiting" } | { kind: "settled"; duration: string } | { kind: "quiet" };
  occurredAt: Date;
};

/** One row of Coming up: a schedule about to fire, or runs waiting on an event. */
export type AppPreviewComingUp =
  | { kind: "schedule"; name: string; cadence: string; at: Date }
  | { kind: "waiting"; workflow: string; detail: string; updatedAt: Date };

export type AppPreviewConnection = {
  id: string;
  displayName: string;
  authLabel: string;
  changed: string;
};

// `now` below is the moment a preview shows, so relative times read the same for every visitor.

/**
 * The Overview's first panel: what someone has to look at. `investigating` points at one failing
 * workflow's Investigate button, or at nothing.
 */
export function AppPreviewAttentionPanel({
  attention,
  now,
  investigating,
}: {
  attention: readonly AppPreviewAttention[];
  now: number;
  investigating: AppPreviewInvestigating | null;
}) {
  return (
    <Panel title="Needs attention" leading={null} footer={null}>
      <RowList
        empty={
          <span className="flex items-center gap-space-100">
            <Icon name="check" className="size-4 text-[var(--bo-live)]" />
            Nothing needs attention. Runs are healthy and every connection is ready.
          </span>
        }
      >
        {attention.map((item) => (
          <AttentionRow
            key={attentionKey(item)}
            item={item}
            now={now}
            investigating={investigating}
          />
        ))}
      </RowList>
    </Panel>
  );
}

function attentionKey(item: AppPreviewAttention) {
  switch (item.kind) {
    case "awaiting-input":
    case "failing-workflow":
      return `${item.kind}:${item.workflow}`;
    case "connection-unavailable":
      return `${item.kind}:${item.displayName}`;
    default:
      throw new Error("Unsupported attention item.", { cause: item satisfies never });
  }
}

function AttentionRow({
  item,
  now,
  investigating,
}: {
  item: AppPreviewAttention;
  now: number;
  investigating: AppPreviewInvestigating | null;
}) {
  switch (item.kind) {
    case "awaiting-input":
      return (
        <ListRow
          to={null}
          leading={<ListRowIcon name="edit-3" tone="muted" />}
          title={item.workflow}
          detail="Waiting for your input"
          trailing={<RowTime time={formatRelativeTime(item.updatedAt, now)} />}
          actions={null}
          expansion={null}
        />
      );
    case "failing-workflow":
      return (
        <ListRow
          to={null}
          leading={<ListRowIcon name="alert-triangle" tone="failed" />}
          title={item.workflow}
          detail={item.error}
          trailing={
            <>
              <BackofficeStatusLight tone="failed" dot={false}>
                {item.erroredRuns} errored {item.erroredRuns === 1 ? "run" : "runs"}
              </BackofficeStatusLight>
              <RowTime time={formatRelativeTime(item.updatedAt, now)} />
            </>
          }
          actions={
            investigating?.workflow === item.workflow ? (
              <PointedInvestigateButton pressed={investigating.pressed} />
            ) : (
              <InvestigateButton pressed={false} />
            )
          }
          expansion={null}
        />
      );
    case "connection-unavailable":
      return (
        <ListRow
          to={null}
          leading={<ListRowIcon name="link" tone="waiting" />}
          title={item.displayName}
          detail={`${item.kindLabel} connection is unavailable`}
          trailing={<RowTime time={formatRelativeTime(item.changedAt, now)} />}
          actions={<InvestigateButton pressed={false} />}
          expansion={null}
        />
      );
    default:
      throw new Error("Unsupported attention item.", { cause: item satisfies never });
  }
}

/** Hands the problem to the assistant, which in the app opens with a request to investigate it. */
function InvestigateButton({ pressed }: { pressed: boolean }) {
  return (
    <Button
      variant="ghost"
      className={`min-h-8 px-space-100 text-xs ${pressed ? "scale-[0.96] bg-[var(--bo-panel-2)] text-[var(--bo-fg)]" : "text-[var(--bo-muted)]"}`}
    >
      <Icon name="search" className="size-3.5" />
      Investigate
    </Button>
  );
}

/**
 * The Investigate button with the pointer on it, highlighted, so a preview shows it is the thing to
 * press. The pointer glides in from below and dips as it presses (components.css).
 */
function PointedInvestigateButton({ pressed }: { pressed: boolean }) {
  return (
    <AppPreviewHighlight>
      <div className="relative">
        <InvestigateButton pressed={pressed} />
        <svg
          aria-hidden="true"
          viewBox="0 0 16 20"
          className={`app-preview-pointer pointer-events-none absolute top-1/2 left-1/2 z-50 h-6 w-5 drop-shadow-sm ${pressed ? "app-preview-pointer-pressed" : ""}`}
        >
          <path
            d="M1 1v15.5l4-3.6 2.6 5.8 2.6-1.2-2.6-5.7H13z"
            fill="white"
            stroke="black"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </AppPreviewHighlight>
  );
}

/** Schedules that fire next, then runs that wait for an event without asking anyone. */
export function AppPreviewComingUpPanel({
  entries,
  now,
}: {
  entries: readonly AppPreviewComingUp[];
  now: number;
}) {
  return (
    <Panel title="Coming up" leading={null} footer={null}>
      <RowList empty="Nothing is scheduled. Ask an agent to run something on a schedule, such as a summary every morning.">
        {entries.map((entry) =>
          entry.kind === "schedule" ? (
            <ListRow
              key={`schedule:${entry.name}`}
              to={null}
              leading={<ListRowIcon name="calendar" tone={null} />}
              title={entry.name}
              detail={entry.cadence}
              trailing={<RowTime time={formatRelativeTime(entry.at, now)} />}
              actions={null}
              expansion={null}
            />
          ) : (
            <ListRow
              key={`waiting:${entry.workflow}`}
              to={null}
              leading={<ListRowIcon name="pause-circle" tone={null} />}
              title={entry.workflow}
              detail={entry.detail}
              trailing={<RowTime time={formatRelativeTime(entry.updatedAt, now)} />}
              actions={null}
              expansion={null}
            />
          ),
        )}
      </RowList>
    </Panel>
  );
}

/** What automations did lately, each led by what it did and followed by what set it off. */
export function AppPreviewRecentActivityPanel({
  activity,
  now,
}: {
  activity: readonly AppPreviewActivity[];
  now: number;
}) {
  return (
    <Panel title="Recent activity" leading={null} footer={null}>
      <RowList empty="Nothing has happened yet. When a schedule fires, or an event starts a workflow or reaches an agent, it shows here.">
        {activity.map((entry) => (
          <ListRow
            key={entry.id}
            to={null}
            leading={<ListRowIcon name={entry.icon} tone="muted" />}
            title={entry.title}
            detail={entry.trigger}
            trailing={
              <>
                <ActivityOutcome outcome={entry.outcome} />
                <RowTime time={formatRelativeTime(entry.occurredAt, now)} />
              </>
            }
            actions={null}
            expansion={null}
          />
        ))}
      </RowList>
    </Panel>
  );
}

// As on the real Overview: only what is still going gets a status, settled work shows how long it
// took, and work that neither needs a look nor took measurable time shows nothing.
function ActivityOutcome({ outcome }: { outcome: AppPreviewActivity["outcome"] }) {
  switch (outcome.kind) {
    case "waiting":
      return <BackofficeStatusLight tone="waiting">Waiting</BackofficeStatusLight>;
    case "settled":
      return (
        <span className="shrink-0 text-xs text-[var(--bo-muted-2)] tabular-nums">
          {outcome.duration}
        </span>
      );
    case "quiet":
      return null;
    default:
      throw new Error("Unsupported activity outcome.", { cause: outcome satisfies never });
  }
}

function RowTime({ time }: { time: string }) {
  return <span className="text-[var(--bo-muted-2)] tabular-nums">{time}</span>;
}

const CONNECTION_COLUMNS: readonly SurfaceTableColumn[] = [
  { label: "Connection", align: "start" },
  { label: "Auth", align: "start" },
  { label: "Last change", align: "start" },
];

/** The Integrations page's connections, as its table lists them. */
export function AppPreviewConnections({
  connections,
}: {
  connections: readonly AppPreviewConnection[];
}) {
  return (
    <SurfacePanel caption={`${connections.length} connections`} actions={null}>
      <SurfaceTable columns={CONNECTION_COLUMNS}>
        {connections.map((connection) => (
          <SurfaceTableRow
            key={connection.id}
            columns={CONNECTION_COLUMNS}
            cells={[
              <span key="connection" className="block min-w-0">
                <span className="block truncate font-semibold text-[var(--bo-fg)]">
                  {connection.displayName}
                </span>
                <span className="block truncate font-mono text-[11px] text-[var(--bo-muted)]">
                  {connection.id}
                </span>
              </span>,
              <span key="auth" className="whitespace-nowrap">
                {connection.authLabel}
              </span>,
              <span key="changed" className="text-xs whitespace-nowrap">
                {connection.changed}
              </span>,
            ]}
          />
        ))}
      </SurfaceTable>
    </SurfacePanel>
  );
}
