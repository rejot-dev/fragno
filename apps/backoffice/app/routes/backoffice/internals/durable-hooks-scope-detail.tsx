import { Button, ButtonLink } from "@leyway/design-system/controls/button";
import { CodeBlock } from "@leyway/design-system/data/code-block";
import { LocalTimestamp } from "@leyway/design-system/data/local-timestamp";
import { InlineAlert } from "@leyway/design-system/feedback/inline-alert";
import { BackofficeStatusLight } from "@leyway/design-system/feedback/status-light";
import { BackofficeSystemState } from "@leyway/design-system/feedback/system-state";
import {
  SurfaceFacts,
  SurfacePanel,
  SurfacePanelBody,
} from "@leyway/design-system/layout/surface-panel";
import {
  Form,
  useActionData,
  useFormAction,
  useLocation,
  useNavigation,
  useOutletContext,
} from "react-router";

import type { DurableHookFailResult, DurableHookQueueEntry } from "@/fragno/durable-hooks";

import type { Route } from "./+types/durable-hooks-scope-detail";
import {
  selectedDurableHookCommands,
  resolveRequestedSelection,
} from "./durable-hooks-objects.server";
import type { DurableHooksScopeOutletContext } from "./durable-hooks-scope-layout";
import { durableHookStatusTone, formatPayload } from "./durable-hooks-shared";

// Loaded by id rather than picked from the queue's page, so any hook's link opens it.
export async function loader({ params, context }: Route.LoaderArgs) {
  const { requestedSelection } = resolveRequestedSelection(context, params.objectId);
  if (!requestedSelection) {
    throw new Response("Not Found", { status: 404 });
  }
  const hook = await selectedDurableHookCommands({
    context,
    selection: requestedSelection,
  }).getDurableHook(params.hookId);
  return { hook };
}

/** Marks the hook failed, which breaks a hook that takes its object down whenever it runs. */
export async function action({ params, context }: Route.ActionArgs) {
  const { requestedSelection } = resolveRequestedSelection(context, params.objectId);
  if (!requestedSelection) {
    throw new Response("Not Found", { status: 404 });
  }
  const failed = await selectedDurableHookCommands({
    context,
    selection: requestedSelection,
  }).failDurableHook(params.hookId);
  return { failed };
}

export default function BackofficeDurableHooksScopeDetail({ loaderData }: Route.ComponentProps) {
  const { objectBasePath } = useOutletContext<DurableHooksScopeOutletContext>();
  const location = useLocation();
  const backToListHref = `${objectBasePath}${location.search}`;

  if (!loaderData.hook) {
    return (
      <BackofficeSystemState
        tone="empty"
        label="Durable hook"
        title="This hook is not in the queue."
        description="Completed hooks leave the queue after a while."
        actions={
          // Small screens hide the queue while a hook is open.
          <ButtonLink to={backToListHref} variant="secondary" className="lg:hidden">
            Back to queue
          </ButtonLink>
        }
      />
    );
  }

  return <DurableHookDetailPanel hook={loaderData.hook} backToListHref={backToListHref} />;
}

function DurableHookDetailPanel({
  hook,
  backToListHref,
}: {
  hook: DurableHookQueueEntry;
  backToListHref: string;
}) {
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const failAction = useFormAction();
  const failing = navigation.state === "submitting" && navigation.formAction === failAction;
  const canFail = hook.status === "pending" || hook.status === "processing";

  return (
    <SurfacePanel
      caption="Durable hook"
      actions={
        <>
          <BackofficeStatusLight tone={durableHookStatusTone(hook.status)}>
            {hook.status}
          </BackofficeStatusLight>
          {canFail ? (
            <Form method="post">
              <Button type="submit" variant="danger" disabled={failing}>
                {failing ? "Marking failed…" : "Mark failed"}
              </Button>
            </Form>
          ) : null}
          <ButtonLink to={backToListHref} variant="secondary" className="lg:hidden">
            Back to queue
          </ButtonLink>
        </>
      }
    >
      <SurfaceFacts
        items={[
          { key: "name", label: "Hook", value: hook.hookName },
          {
            key: "id",
            label: "ID",
            value: <span className="font-mono text-xs font-normal">{hook.id}</span>,
          },
          { key: "attempts", label: "Attempts", value: `${hook.attempts} / ${hook.maxAttempts}` },
          {
            key: "last",
            label: "Last attempt",
            value: hook.lastAttemptAt ? (
              <LocalTimestamp value={new Date(hook.lastAttemptAt)} />
            ) : (
              "Not attempted"
            ),
          },
          {
            key: "next",
            label: "Next retry",
            value: hook.nextRetryAt ? (
              <LocalTimestamp value={new Date(hook.nextRetryAt)} />
            ) : (
              "Not scheduled"
            ),
          },
          {
            key: "created",
            label: "Created",
            value: hook.createdAt ? <LocalTimestamp value={new Date(hook.createdAt)} /> : "Unknown",
          },
        ]}
      />
      <SurfacePanelBody>
        <div className="flex flex-col gap-space-100">
          {actionData && actionData.failed !== "failed" ? (
            <InlineAlert>{failResultMessage(actionData.failed)}</InlineAlert>
          ) : null}
          {hook.error ? <InlineAlert>{hook.error}</InlineAlert> : null}
          <CodeBlock label="Payload" code={formatPayload(hook.payload) || "No payload recorded."} />
        </div>
      </SurfacePanelBody>
    </SurfacePanel>
  );
}

function failResultMessage(result: Exclude<DurableHookFailResult, "failed">): string {
  switch (result) {
    case "not_active":
      return "The hook settled before it could be marked failed.";
    case "not_found":
      return "The hook is no longer in the queue.";
  }
  throw new Error("Unsupported durable hook fail result.");
}
