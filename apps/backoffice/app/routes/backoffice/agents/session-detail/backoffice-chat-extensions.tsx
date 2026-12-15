import type { ChatExtensions } from "@fragno-private/backoffice-chat/extensions";
import type { CodemodeRun } from "@leyway/api/v0/pi-conversation/codemode-result";
import type { PiAgentAttachment } from "@leyway/api/v0/pi-conversation/prompt-attachments";
import { ChatMessageAttachments } from "@leyway/design-system/agents/chat-attachment";

import { useFileScope } from "@/components/backoffice/file-scope";
import { CODEMODE_WORKFLOW } from "@/fragno/automation/engine/codemode-invocation";

import { sentAttachmentItems } from "../agent-attachments";
import {
  SubagentBatchMessage,
  SubagentsAtWork,
  ToolCallSubagents,
  useSubagentReports,
} from "../agent-subagent-batches";
import { NotificationLine } from "./notification-line";
import { OtherScopeRun, SessionWorkflow, SessionWorkflowInputRequests } from "./session-workflow";

/** The files a message carried, from the scope the conversation's files are in. */
function SentAttachments({ attachments }: { attachments: readonly PiAgentAttachment[] }) {
  const scope = useFileScope();
  return scope === null ? null : (
    <ChatMessageAttachments attachments={sentAttachmentItems(scope, attachments)} />
  );
}

/** A run the agent's program started or showed, in the scope it ran in. */
function CodemodeWorkflowRun({ run }: { run: CodemodeRun }) {
  const reference = { workflowName: CODEMODE_WORKFLOW, instanceId: run.instanceId };
  return run.scope === null ? (
    <SessionWorkflow run={reference} absent={null} inThread finished={null} onFinished={null} />
  ) : (
    <OtherScopeRun scope={run.scope} run={reference} unavailable={null} inThread />
  );
}

/** The chat in Backoffice: the scope's files, the agent's workflow runs, and its subagents. */
export const backofficeChatExtensions: Partial<ChatExtensions> = {
  UserAttachments: SentAttachments,
  WorkflowRun: CodemodeWorkflowRun,
  ToolCallFollowUps: ToolCallSubagents,
  composerHeader: (
    <>
      <SubagentsAtWork />
      <SessionWorkflowInputRequests />
    </>
  ),
  systemMessages: { subagents: SubagentBatchMessage },
  useSubagentReports,
  NotificationLine,
};
