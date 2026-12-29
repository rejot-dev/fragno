import { ActionItem } from "@leyway/design-system/controls/action-item";
import { Form } from "react-router";

import { DetailSection } from "./connection-display";

type ConnectorTriggerSubscription = {
  eventType: string;
  subscriptionId: string;
  status: string | null;
  pauseReason: string | null;
  initialized: boolean | null;
  intervalSeconds: number | null;
  lastError: string | null;
  sharedWith: string[];
};

/** What the Triggers section shows: only offered while `connector-triggers` is on for the person. */
export type ConnectorTriggersView = {
  eventTypes: { source: string; eventType: string; description: string }[];
  subscriptions: ConnectorTriggerSubscription[];
  organizations: { id: string; name: string }[];
  error: string | null;
};

/** The intents the connection page's action runs as the connection's `triggers.*` actions. */
export const CONNECTOR_TRIGGER_INTENTS = [
  "subscribe",
  "unsubscribe",
  "pause",
  "resume",
  "share",
  "unshare",
] as const;

/**
 * A Connector connection's provider events: subscribe to one, pause or resume it, and share it with
 * the person's organizations. Each control posts to the page's action, which runs the same
 * `triggers.*` action an agent would.
 */
export function ConnectorTriggersSection({
  triggers,
  busy,
}: {
  triggers: ConnectorTriggersView;
  busy: boolean;
}) {
  const subscribed = new Map(
    triggers.subscriptions.map((subscription) => [subscription.eventType, subscription]),
  );
  return (
    <DetailSection title="Triggers">
      {triggers.error ? (
        <p className="px-space-100 py-space-100 text-xs text-[var(--bo-failed)]">
          {triggers.error}
        </p>
      ) : null}
      <ul className="divide-y divide-[color:var(--bo-border)]">
        {triggers.eventTypes.map((type) => {
          const subscription = subscribed.get(type.eventType);
          return (
            <li
              key={type.eventType}
              className="flex flex-col gap-space-100 px-space-100 py-space-100"
            >
              <div className="flex items-start justify-between gap-space-100">
                <div className="min-w-0 space-y-space-050">
                  <p className="font-mono text-xs text-[var(--bo-fg)]">
                    {type.source} / {type.eventType}
                  </p>
                  <p className="text-xs text-[var(--bo-muted)]">
                    {subscription ? describeSubscription(subscription) : "Not subscribed"}
                  </p>
                </div>
                <div className="flex shrink-0 gap-space-050">
                  {subscription ? (
                    <>
                      {subscription.status === "paused" ? (
                        <TriggerButton
                          intent="resume"
                          eventType={type.eventType}
                          organizationId={null}
                          icon="play"
                          busy={busy}
                        >
                          Resume
                        </TriggerButton>
                      ) : (
                        <TriggerButton
                          intent="pause"
                          eventType={type.eventType}
                          organizationId={null}
                          icon="pause"
                          busy={busy}
                        >
                          Pause
                        </TriggerButton>
                      )}
                      <TriggerButton
                        intent="unsubscribe"
                        eventType={type.eventType}
                        organizationId={null}
                        icon="trash-2"
                        busy={busy}
                      >
                        Unsubscribe
                      </TriggerButton>
                    </>
                  ) : (
                    <TriggerButton
                      intent="subscribe"
                      eventType={type.eventType}
                      organizationId={null}
                      icon="plus"
                      busy={busy}
                    >
                      Subscribe
                    </TriggerButton>
                  )}
                </div>
              </div>
              {subscription && triggers.organizations.length > 0 ? (
                <ul className="flex flex-col gap-space-050">
                  {triggers.organizations.map((organization) => {
                    const shared = subscription.sharedWith.includes(organization.id);
                    return (
                      <li
                        key={organization.id}
                        className="flex items-center justify-between gap-space-100 text-xs"
                      >
                        <span className="text-[var(--bo-muted)]">
                          {shared ? "Shared with" : "Not shared with"} {organization.name}
                        </span>
                        <TriggerButton
                          intent={shared ? "unshare" : "share"}
                          eventType={type.eventType}
                          organizationId={organization.id}
                          icon={shared ? "x-circle" : "share-2"}
                          busy={busy}
                        >
                          {shared ? "Stop sharing" : "Share"}
                        </TriggerButton>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </DetailSection>
  );
}

function describeSubscription(subscription: ConnectorTriggerSubscription): string {
  if (subscription.status === null) {
    return "The gateway no longer has this subscription";
  }
  if (subscription.status === "paused") {
    return subscription.pauseReason === "manual"
      ? "Paused"
      : `Paused by the gateway: ${subscription.pauseReason ?? "no reason given"}`;
  }
  if (subscription.lastError) {
    return `${subscription.status}, last error: ${subscription.lastError}`;
  }
  const checks =
    subscription.intervalSeconds === null
      ? ""
      : `, checks every ${subscription.intervalSeconds} seconds`;
  return subscription.initialized === false
    ? `${subscription.status}${checks}, waiting for its first poll`
    : `${subscription.status}${checks}`;
}

function TriggerButton({
  intent,
  eventType,
  organizationId,
  icon,
  busy,
  children,
}: {
  intent: (typeof CONNECTOR_TRIGGER_INTENTS)[number];
  eventType: string;
  organizationId: string | null;
  icon: "play" | "pause" | "trash-2" | "plus" | "share-2" | "x-circle";
  busy: boolean;
  children: string;
}) {
  return (
    <Form method="post">
      <input type="hidden" name="eventType" value={eventType} />
      {organizationId ? <input type="hidden" name="organizationId" value={organizationId} /> : null}
      <ActionItem
        type="submit"
        name="intent"
        value={intent}
        icon={icon}
        emphasis="quiet"
        disabled={busy}
      >
        {children}
      </ActionItem>
    </Form>
  );
}
