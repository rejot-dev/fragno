import {
  ChatAttachmentDropZone,
  ChatComposerAttachButton,
  ChatComposerAttachments,
} from "@leyway/design-system/agents/chat-attachment";
import {
  ChatComposer,
  ChatComposerButton,
  ChatComposerToolbar,
  chatComposerInputClassName,
} from "@leyway/design-system/agents/chat-composer";
import { ChatStartPanel, ChatStartSuggestions } from "@leyway/design-system/agents/chat-start";
import { useEffect, useMemo, useRef, useState } from "react";
import { useFetcher } from "react-router";

import type { BackofficeResolvedScope } from "@/backoffice-runtime/resolved-scope";
import type { ComposerDraft } from "@/components/backoffice/ask-agent";
import { usePageScopeFormFields } from "@/components/backoffice/page-scope";
import type { PiAvailableModel } from "@/fragno/pi/agent/pi-agent-contract";
import { piAgentDisplayName } from "@/fragno/pi/agent/pi-agent-name";

import { agentAttachmentTarget, useAgentAttachments } from "./agent-attachments";
import {
  AgentModelMenu,
  agentModelChoiceFormFields,
  defaultAgentModelChoice,
  type AgentModelChoice,
} from "./agent-model-menu";
import { assistantStartIntro } from "./agent-start-intro";

type AgentStartComposerProps = {
  /** The agent's detail route, which owns its actions. */
  action: string;
  agentName: string;
  /** Built-in agents start on the model the first message chooses. */
  builtIn: boolean;
  availableModelOptions: readonly PiAvailableModel[];
  description: string;
  permissions: readonly string[];
  /** Where the files the first message carries are uploaded. */
  resolvedScope: BackofficeResolvedScope;
  /** Whether `resolvedScope` is the person's own, where the main agent is their assistant. */
  personalScope: boolean;
  /** A message a page asked the agent, which fills the first message unsent. */
  draft: ComposerDraft | null;
  /** Told the unsent message as it changes, for a page that hands it on; null where none does. */
  onDraftChange: ((text: string) => void) | null;
  /** Called once the first turn is accepted and the agent is provisioned. */
  onStarted: () => void;
};

/** The first turn provisions the agent's conversation. */
export function AgentStartComposer({
  action,
  agentName,
  builtIn,
  availableModelOptions,
  description,
  permissions,
  resolvedScope,
  personalScope,
  draft,
  onDraftChange,
  onStarted,
}: AgentStartComposerProps) {
  const fetcher = useFetcher<{ ok: boolean; error?: string }>();
  const pageScopeFields = usePageScopeFormFields();
  const [pickedModel, setPickedModel] = useState<AgentModelChoice | null>(null);
  const model = builtIn ? (pickedModel ?? defaultAgentModelChoice(availableModelOptions)) : null;
  const [draftPrompt, setDraftPrompt] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const attachments = useAgentAttachments(
    useMemo(
      () => agentAttachmentTarget(resolvedScope, agentName, permissions),
      [resolvedScope, agentName, permissions],
    ),
  );
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const attached = (attachments?.items.length ?? 0) > 0;
  const sending = fetcher.state !== "idle" || attachments?.sending === true;
  const submissionDisabled = sending || (!draftPrompt.trim() && !attached);
  const sendError =
    attachments?.refusal ??
    attachmentError ??
    (fetcher.data && !fetcher.data.ok ? (fetcher.data.error ?? null) : null);
  const started = fetcher.data?.ok === true;
  const displayName = piAgentDisplayName(agentName, personalScope);
  // Only the assistant starts here (see `AgentChat`).
  const intro = assistantStartIntro(agentName, description, resolvedScope, personalScope);

  useEffect(() => {
    if (draft === null) {
      return;
    }
    if (draft.text !== null) {
      setDraftPrompt(draft.text);
    }
    draft.onFilled();
  }, [draft]);

  useEffect(() => {
    if (started) {
      onStarted();
    }
  }, [started, onStarted]);

  // The message waits for the files it carries to upload, then goes with those that did.
  const start = async (form: HTMLFormElement, content: string) => {
    const formData = new FormData(form);
    // A picked suggestion is sent before the field shows it.
    formData.set("content", content);
    setAttachmentError(null);
    const files = attachments === null ? null : await attachments.take();
    if (files !== null && files.failed.length > 0) {
      setAttachmentError(`Not attached, because the upload failed: ${files.failed.join(", ")}.`);
    }
    const locations = files?.locations ?? [];
    if (!content.trim() && locations.length === 0) {
      return;
    }
    if (locations.length > 0) {
      formData.set("attachments", JSON.stringify(locations));
    }
    for (const [name, value] of Object.entries(pageScopeFields)) {
      formData.set(name, value);
    }
    await fetcher.submit(formData, { method: "post", action });
  };

  const pickSuggestion = (suggestion: string) => {
    if (formRef.current === null) {
      return;
    }
    setDraftPrompt(suggestion);
    onDraftChange?.(suggestion);
    void start(formRef.current, suggestion);
  };

  return (
    <ChatAttachmentDropZone
      disabled={attachments === null || sending}
      onFiles={(files) => {
        attachments?.add(files);
      }}
    >
      <ChatStartPanel
        mark={intro.mark}
        title={intro.title}
        description={intro.description}
        suggestions={
          <ChatStartSuggestions
            suggestions={intro.suggestions}
            disabled={sending}
            onPick={pickSuggestion}
          />
        }
        note={null}
        alert={sendError}
        composer={
          <ChatComposer
            disabled={false}
            ref={formRef}
            onSubmit={(event) => {
              event.preventDefault();
              void start(event.currentTarget, draftPrompt);
            }}
          >
            <input type="hidden" name="intent" value="start" />
            {model
              ? Object.entries(agentModelChoiceFormFields(model)).map(([name, value]) => (
                  <input key={name} type="hidden" name={name} value={value} />
                ))
              : null}
            {attachments === null ? null : (
              <ChatComposerAttachments attachments={attachments.items} />
            )}
            <textarea
              aria-label={`Message ${displayName}`}
              name="content"
              required={!attached}
              autoFocus
              rows={1}
              value={draftPrompt}
              onChange={(event) => {
                setDraftPrompt(event.target.value);
                onDraftChange?.(event.target.value);
              }}
              onKeyDown={(event) => {
                if (
                  event.key !== "Enter" ||
                  event.shiftKey ||
                  event.nativeEvent.isComposing ||
                  submissionDisabled
                ) {
                  return;
                }
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }}
              placeholder={`Message ${displayName}`}
              // The field grows with what is written, up to the composer's own limit.
              className={`${chatComposerInputClassName} field-sizing-content`}
            />
            <ChatComposerToolbar
              start={
                <>
                  {attachments === null ? null : (
                    <ChatComposerAttachButton disabled={sending} onFiles={attachments.add} />
                  )}
                  {model ? (
                    <AgentModelMenu
                      choice={model}
                      availableModels={availableModelOptions}
                      onChoose={setPickedModel}
                    />
                  ) : null}
                </>
              }
              end={
                <ChatComposerButton
                  tone="accent"
                  joined={false}
                  type="submit"
                  disabled={submissionDisabled}
                >
                  {attachments?.sending ? "Uploading…" : sending ? "Sending…" : "Send"}
                </ChatComposerButton>
              }
            />
          </ChatComposer>
        }
      />
    </ChatAttachmentDropZone>
  );
}
