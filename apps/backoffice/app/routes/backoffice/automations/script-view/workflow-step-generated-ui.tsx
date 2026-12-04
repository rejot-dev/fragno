import type { BackofficeRoutableScope } from "@fragno-dev/backoffice-api/v0/shared/scope";
import {
  resolveGeneratedUiUploadScope,
  type GeneratedUiUploadScope,
} from "@fragno-private/backoffice-ui/generated-ui-upload";
import {
  parseBackofficeUiResult,
  type BackofficeUiResultV1,
} from "@fragno-private/backoffice-ui/result";
import { Button } from "@fragno-private/design-system/controls/button";
import { useEffect, useState } from "react";

import { setByPath } from "@json-render/core";

import {
  type BackofficeRoutableResolvedScope,
  backofficeRuntimeScopeFromResolvedScope,
} from "@/backoffice-runtime/resolved-scope";
import { uploadGeneratedUiFile } from "@/backoffice-ui/generated-ui-upload.client";

import { WorkflowGeneratedUi, type WorkflowEventSender } from "./workflow-generated-ui";
import type { WorkflowRunEvent, WorkflowStepRunState } from "./workflow-run-presentation";
import {
  deleteWorkflowUiDraft,
  discardWorkflowUiDrafts,
  getOrCreateWorkflowUiDraftEventId,
  markWorkflowUiDraftSubmitted,
  saveWorkflowUiDraft,
  workflowUiDraftId,
  workflowUiDrafts,
  type WorkflowUiDraft,
} from "./workflow-ui-drafts.client";
import { activeWorkflowUiEventTypes, submittedWorkflowUiEvent } from "./workflow-ui-event-state";

export function WorkflowStepGeneratedUi({
  state,
  standalone = false,
  workflowEvents,
  workflowRunRecordId,
  currentScope,
  workflowEventSender,
  workflowInstanceId,
  workflowName,
  waitingEventTypes,
}: {
  state?: WorkflowStepRunState;
  standalone?: boolean;
  workflowEvents: readonly WorkflowRunEvent[];
  workflowRunRecordId?: string;
  currentScope?: BackofficeRoutableResolvedScope;
  workflowEventSender?: WorkflowEventSender;
  workflowInstanceId?: string;
  workflowName?: string;
  waitingEventTypes: readonly string[];
}) {
  const resolveUploadScope = (scope: GeneratedUiUploadScope) =>
    resolveGeneratedUiUploadScope(
      scope,
      currentScope && backofficeRuntimeScopeFromResolvedScope(currentScope),
    );
  if (state?.status !== "completed") {
    return null;
  }
  const parsedResult = parseBackofficeUiResult(state.result);
  if (parsedResult.kind === "ordinary") {
    return null;
  }

  return (
    <div
      data-workflow-step-generated-ui
      className={
        standalone
          ? undefined
          : "mt-space-100 border-t border-[color:var(--bo-border)] pt-space-100"
      }
    >
      {parsedResult.kind === "valid" ? (
        <InteractiveWorkflowStepGeneratedUi
          result={parsedResult.value}
          state={state}
          fillAvailableWidth={standalone}
          workflowEvents={workflowEvents}
          workflowRunRecordId={workflowRunRecordId}
          resolveUploadScope={resolveUploadScope}
          workflowEventSender={workflowEventSender}
          workflowInstanceId={workflowInstanceId}
          workflowName={workflowName}
          waitingEventTypes={waitingEventTypes}
        />
      ) : (
        <WorkflowGeneratedUi value={state.result} fillAvailableWidth={standalone} />
      )}
    </div>
  );
}

function InteractiveWorkflowStepGeneratedUi({
  result,
  state,
  fillAvailableWidth,
  workflowEvents,
  workflowRunRecordId,
  resolveUploadScope,
  workflowEventSender,
  workflowInstanceId,
  workflowName,
  waitingEventTypes,
}: {
  result: BackofficeUiResultV1;
  state: WorkflowStepRunState;
  fillAvailableWidth: boolean;
  workflowEvents: readonly WorkflowRunEvent[];
  workflowRunRecordId?: string;
  resolveUploadScope: (scope: GeneratedUiUploadScope) => BackofficeRoutableScope;
  workflowEventSender?: WorkflowEventSender;
  workflowInstanceId?: string;
  workflowName?: string;
  waitingEventTypes: readonly string[];
}) {
  const submitted = submittedWorkflowUiEvent({
    ui: result.$ui,
    events: workflowEvents,
    completedAt: state.completedAt,
  });
  const draftId =
    workflowRunRecordId && state.stepRecordId
      ? workflowUiDraftId({ runRecordId: workflowRunRecordId, stepRecordId: state.stepRecordId })
      : undefined;
  const activeEventTypes = activeWorkflowUiEventTypes(result.$ui, waitingEventTypes);
  const stepRecordId = state.stepRecordId;
  const usesBrowserDraft = Boolean(draftId && !submitted && activeEventTypes.size > 0);
  const [draft, setDraft] = useState<WorkflowUiDraft | null>();
  const [draftError, setDraftError] = useState<string | null>(null);

  useEffect(() => {
    setDraftError(null);
    if (!usesBrowserDraft || !draftId) {
      setDraft(undefined);
      return undefined;
    }
    let active = true;
    void workflowUiDrafts.preload().then(() => {
      if (!active) {
        return;
      }
      try {
        setDraft(workflowUiDrafts.get(draftId) ?? null);
      } catch (error) {
        setDraftError(error instanceof Error ? error.message : String(error));
      }
    });
    return () => {
      active = false;
    };
  }, [draftId, usesBrowserDraft]);

  const submittedEventId = submitted?.event.id;
  useEffect(() => {
    if (submittedEventId && draftId) {
      deleteWorkflowUiDraft(draftId);
    }
  }, [draftId, submittedEventId]);

  // Without its saved event IDs, the form could send an answer it already sent.
  if (usesBrowserDraft && draftError !== null) {
    return (
      <div className="flex flex-col items-start gap-space-100">
        <p role="alert" className="text-xs text-[var(--bo-failed)]">
          Saved input in this browser could not be read, so this form cannot tell what it already
          sent: {draftError}
        </p>
        <Button
          variant="secondary"
          onClick={() => {
            // Every form's saved input goes, since none of it can be read.
            if (window.confirm("Discard the input every form saved in this browser?")) {
              discardWorkflowUiDrafts();
              setDraftError(null);
              setDraft(null);
            }
          }}
        >
          Discard saved input
        </Button>
      </div>
    );
  }
  if (usesBrowserDraft && draft === undefined) {
    return (
      <p aria-live="polite" className="text-xs text-[var(--bo-muted-2)]">
        Restoring saved input…
      </p>
    );
  }

  const ui = {
    ...result.$ui,
    state: submitted?.state ?? draft?.state ?? result.$ui.state,
  };
  return (
    <WorkflowGeneratedUi
      value={{ ...result, $ui: ui }}
      fillAvailableWidth={fillAvailableWidth}
      onStateChange={
        usesBrowserDraft && draftId
          ? (changes) => {
              const nextState = structuredClone(draft?.state ?? ui.state);
              for (const change of changes) {
                setByPath(nextState, change.path, change.value);
              }
              setDraft({
                id: draftId,
                state: nextState,
                eventIds: draft?.eventIds,
                submittedEventType: draft?.submittedEventType ?? null,
                updatedAt: Date.now(),
              });
              saveWorkflowUiDraft({ id: draftId, initialState: ui.state, changes });
            }
          : undefined
      }
      workflowInteractionHost={
        workflowEventSender && workflowName && workflowInstanceId && stepRecordId
          ? {
              canEditInput: () => activeEventTypes.size > 0 && !draft?.submittedEventType,
              canSendEvent: (eventType) =>
                activeEventTypes.has(eventType) && draft?.submittedEventType !== eventType,
              uploadFile: ({ scope, file, replaces, onProgress }) =>
                uploadGeneratedUiFile({
                  scope: resolveUploadScope(scope),
                  file,
                  replaces,
                  instanceId: workflowInstanceId,
                  onProgress,
                }),
              sendEvent: async ({ eventId: fallbackEventId, eventType, payload }) => {
                const eventId = draftId
                  ? await getOrCreateWorkflowUiDraftEventId({
                      id: draftId,
                      eventType,
                      initialState: ui.state,
                      fallbackEventId,
                    })
                  : fallbackEventId;
                if (draftId) {
                  setDraft({
                    id: draftId,
                    state: draft?.state ?? ui.state,
                    eventIds: { ...draft?.eventIds, [eventType]: eventId },
                    submittedEventType: draft?.submittedEventType ?? null,
                    updatedAt: Date.now(),
                  });
                }
                await workflowEventSender({
                  eventId,
                  workflowName,
                  instanceId: workflowInstanceId,
                  eventType,
                  payload,
                });
                if (draftId) {
                  setDraft({
                    id: draftId,
                    state: draft?.state ?? ui.state,
                    eventIds: { ...draft?.eventIds, [eventType]: eventId },
                    submittedEventType: eventType,
                    updatedAt: Date.now(),
                  });
                  markWorkflowUiDraftSubmitted({
                    id: draftId,
                    eventType,
                    initialState: ui.state,
                  });
                }
              },
            }
          : undefined
      }
    />
  );
}
