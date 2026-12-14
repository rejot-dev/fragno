import { NotificationEventDetails } from "@fragno-private/backoffice-chat/extensions";
import { ResultContent } from "@fragno-private/backoffice-chat/tools/result-content";
import { parseBackofficeUiResult } from "@fragno-private/backoffice-ui/result";
import type { PiAgentNotification } from "@leyway/api/v0/pi-conversation/notification-entry";
import {
  backofficeContextScopesEqual,
  type BackofficeContextScope,
} from "@leyway/api/v0/shared/scope";
import type { ReactNode } from "react";
import { ChatEventDisclosure, ChatEventLink } from "@leyway/design-system/agents/chat-divider";

import { backofficeRuntimeScopeFromResolvedScope } from "@/backoffice-runtime/resolved-scope";
import { useCurrentBackofficeContext } from "@/components/backoffice/current-context";
import { FileScopeProvider } from "@/components/backoffice/file-scope";
import { CODEMODE_WORKFLOW } from "@/fragno/automation/engine/codemode-invocation";
import { useScopeAutomationReplica } from "@/fragno/automation/lofi/replica";
import { workflowCompletionFromNotification } from "@/fragno/automation/workflow-reply";
import type { WorkflowRunReference } from "@/routes/backoffice/automations/script-view/workflow-run-presentation";

import { SessionWorkflow, SessionWorkflowsProvider, useSessionRun } from "./session-workflow";

/**
 * An event delivered to the agent; expanding it shows the event's subject and payload. A
 * workflow's completion opens on its output when the output is an interface.
 */
export function NotificationLine({
  notification,
  time,
}: {
  notification: PiAgentNotification;
  time: Date | null;
}) {
  const { resolvedScope, resolveScope } = useCurrentBackofficeContext();
  const agentScope = backofficeRuntimeScopeFromResolvedScope(resolvedScope);
  const completion = workflowCompletionFromNotification(notification.event, agentScope);
  // The conversation's runs are the agent's scope's; a run elsewhere may share an instance ID.
  const local = completion !== null && backofficeContextScopesEqual(completion.scope, agentScope);
  const run = useSessionRun(local ? completion.instanceId : null);
  const completionUi = completion === null ? null : parseBackofficeUiResult(completion.output);
  const output =
    completion !== null && completionUi !== null && completionUi.kind !== "ordinary"
      ? {
          parsed: completionUi,
          value: completion.output,
          // The run's files are in the scope it ran in.
          fileScope: resolveScope(completion.scope),
        }
      : null;
  const title = `${notification.event.source} · ${notification.event.eventType}`;

  // The run's card above holds its output, so the event leads back to it rather than repeat it.
  if (completion !== null && run !== null) {
    return (
      <ChatEventLink
        marker="live"
        title={title}
        note={completion.workflowName}
        time={time}
        action={output === null ? "View run" : "View result"}
        onShow={run.show}
      />
    );
  }

  const disclosure = (
    <ChatEventDisclosure
      defaultOpen={output !== null}
      marker="notification"
      title={title}
      note={
        completion !== null
          ? completion.workflowName
          : notification.routeId === null
            ? null
            : `via ${notification.routeId}`
      }
      time={time}
    >
      {output !== null ? (
        <FileScopeProvider scope={output.fileScope}>
          <ResultContent parsedValue={output.parsed} showRawValue={false} value={output.value}>
            {null}
          </ResultContent>
        </FileScopeProvider>
      ) : (
        <NotificationEventDetails notification={notification} />
      )}
    </ChatEventDisclosure>
  );
  // A run in another scope has no card above: its card shows here, from that scope's replica.
  return completion !== null && !local ? (
    <OtherScopeRun
      scope={completion.scope}
      run={{ workflowName: CODEMODE_WORKFLOW, instanceId: completion.instanceId }}
      unavailable={disclosure}
    />
  ) : (
    disclosure
  );
}

/**
 * The card of a run the agent's work started in another scope, such as an organization's project
 * the person can reach. `unavailable` stands in while the scope is described, when the person
 * cannot read it, and when its replica lacks the run.
 */
function OtherScopeRun({
  scope,
  run,
  unavailable,
}: {
  scope: BackofficeContextScope;
  run: WorkflowRunReference;
  unavailable: ReactNode;
}) {
  const { resolvedScope, replica, syncError } = useScopeAutomationReplica(scope);
  if (resolvedScope === null) {
    return unavailable;
  }
  return (
    <SessionWorkflowsProvider resolvedScope={resolvedScope} automation={{ replica, syncError }}>
      <SessionWorkflow run={run} absent={unavailable} />
    </SessionWorkflowsProvider>
  );
}
