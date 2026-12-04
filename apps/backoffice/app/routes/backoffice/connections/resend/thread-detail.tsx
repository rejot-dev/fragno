import { ScrollArea } from "@base-ui/react/scroll-area";
import { Button, ButtonLink } from "@fragno-private/design-system/controls/button";
import { Field } from "@fragno-private/design-system/controls/field";
import { Input } from "@fragno-private/design-system/controls/input";
import { TextArea } from "@fragno-private/design-system/controls/text-area";
import { useEffect, useState } from "react";
import { useFetcher, useLoaderData, useOutletContext, useParams } from "react-router";

import type { ResendThreadMessage, ResendThreadReplyInput } from "@fragno-dev/resend-fragment";

import { formatTimestamp } from "../formatting";
import type { Route } from "./+types/thread-detail";
import { resendConnection } from "./connection.server";
import { fetchResendThreadDetail, replyToResendThread } from "./data";
import type { ResendThreadsOutletContext } from "./threads";

type ResendThreadDetailLoaderData = {
  thread: Awaited<ReturnType<typeof fetchResendThreadDetail>>["thread"];
  messages: ResendThreadMessage[];
  hasNextPage: boolean;
  error: string | null;
};

type ResendThreadReplyActionData = {
  ok: boolean;
  message: string;
};

const parseAddressList = (value: string) =>
  value
    .split(/[,\n]/)
    .map((entry) => entry.trim())
    .filter(Boolean);

const parseOptionalList = (value: string) => {
  const list = parseAddressList(value);
  return list.length > 0 ? list : undefined;
};

const parseOptionalValue = (value: string) => {
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
};

const formatAddressList = (value?: string[] | null) => {
  if (!value || value.length === 0) {
    return "—";
  }
  return value.join(", ");
};

const getMessageBody = (message: ResendThreadMessage) => message.text ?? message.html ?? "—";

export async function loader({ request, params, context }: Route.LoaderArgs) {
  if (!params.threadId) {
    throw new Response("Not Found", { status: 404 });
  }
  const { scope } = resendConnection.require({ request, context });

  const result = await fetchResendThreadDetail(request, context, scope, params.threadId, {
    order: "desc",
    pageSize: 100,
  });

  return {
    thread: result.thread,
    messages: result.messages,
    hasNextPage: result.hasNextPage,
    error: result.error,
  } satisfies ResendThreadDetailLoaderData;
}

export async function action({ request, params, context }: Route.ActionArgs) {
  if (!params.threadId) {
    throw new Response("Not Found", { status: 404 });
  }
  const { scope } = resendConnection.require({ request, context });

  const formData = await request.formData();
  const getValue = (key: string) => {
    const value = formData.get(key);
    return typeof value === "string" ? value : "";
  };

  const to = parseAddressList(getValue("to"));
  const text = getValue("text").trim();
  const html = getValue("html").trim();

  if (to.length === 0) {
    return {
      ok: false,
      message: "At least one recipient is required.",
    } satisfies ResendThreadReplyActionData;
  }

  if (!text && !html) {
    return {
      ok: false,
      message: "Provide either a text or HTML reply.",
    } satisfies ResendThreadReplyActionData;
  }

  const payload: ResendThreadReplyInput = {
    to,
    cc: parseOptionalList(getValue("cc")),
    bcc: parseOptionalList(getValue("bcc")),
    subject: parseOptionalValue(getValue("subject")),
    text: text || undefined,
    html: html || undefined,
  };

  const result = await replyToResendThread(request, context, scope, params.threadId, payload);
  if (result.error) {
    return {
      ok: false,
      message: result.error,
    } satisfies ResendThreadReplyActionData;
  }

  return {
    ok: true,
    message: "Reply queued for delivery.",
  } satisfies ResendThreadReplyActionData;
}

export default function BackofficeOrganizationResendThreadDetail() {
  const { thread, messages, hasNextPage, error } = useLoaderData<typeof loader>();
  const outletContext = useOutletContext<ResendThreadsOutletContext | null>();
  const { threadId } = useParams();
  const fetcher = useFetcher<typeof action>();
  const [formResetKey, setFormResetKey] = useState(0);

  useEffect(() => {
    if (fetcher.data?.ok) {
      setFormResetKey((value) => value + 1);
    }
  }, [fetcher.data]);

  if (!outletContext) {
    return (
      <div className="rounded border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150 text-sm text-[var(--bo-muted)]">
        Unable to initialize the thread detail view. Reload this page and try again.
      </div>
    );
  }

  const { basePath } = outletContext;

  if (!threadId || !thread) {
    return (
      <div className="space-y-space-100 text-sm text-[var(--bo-muted)]">
        <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
          Thread detail
        </p>
        <p>{error ?? "We could not find that thread."}</p>
        <ButtonLink variant="secondary" to={basePath}>
          Back to threads
        </ButtonLink>
      </div>
    );
  }

  const displayMessages = [...messages].reverse();
  const latestInbound = messages.find((message) => message.direction === "inbound") ?? null;
  const latestMessage = messages[0] ?? null;
  const defaultTo =
    (latestInbound?.replyTo.length ? latestInbound.replyTo.join(", ") : latestInbound?.from) ??
    (latestMessage?.to.length ? latestMessage.to.join(", ") : "");
  const defaultCc = latestInbound?.cc.join(", ") ?? "";
  const isSending = fetcher.state !== "idle";
  const sendError = fetcher.data && !fetcher.data.ok ? fetcher.data.message : null;
  const sendSuccess = fetcher.data?.ok ? fetcher.data.message : null;

  return (
    <div className="space-y-space-150">
      <div className="flex flex-wrap items-start justify-between gap-space-100">
        <div>
          <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">Thread</p>
          <h3 className="mt-space-100 text-xl font-semibold text-[var(--bo-fg)]">
            {thread.subject || "(No subject)"}
          </h3>
          <p className="text-xs text-[var(--bo-muted-2)]">{thread.messageCount} messages</p>
          {thread.replyToAddress ? (
            <p className="text-xs text-[var(--bo-muted-2)]">Reply alias: {thread.replyToAddress}</p>
          ) : null}
        </div>
        <ButtonLink variant="secondary" to={basePath} className="lg:hidden">
          Back to threads
        </ButtonLink>
      </div>

      {error ? <div className="text-sm text-red-500">{error}</div> : null}

      <div className="grid gap-space-100 md:grid-cols-2">
        <section className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-100 text-sm text-[var(--bo-muted)]">
          <p className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
            Participants
          </p>
          <p className="mt-space-100 text-sm text-[var(--bo-fg)]">
            {formatAddressList(thread.participants)}
          </p>
        </section>

        <section className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-100 text-sm text-[var(--bo-muted)]">
          <p className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
            Activity
          </p>
          <div className="mt-space-100 space-y-space-100 text-xs text-[var(--bo-muted-2)]">
            <p>
              Started:{" "}
              <span className="text-[var(--bo-fg)]">{formatTimestamp(thread.firstMessageAt)}</span>
            </p>
            <p>
              Latest:{" "}
              <span className="text-[var(--bo-fg)]">{formatTimestamp(thread.lastMessageAt)}</span>
            </p>
            <p>
              Direction: <span className="text-[var(--bo-fg)]">{thread.lastDirection ?? "—"}</span>
            </p>
          </div>
        </section>
      </div>

      <section className="space-y-space-100">
        <div>
          <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
            Messages
          </p>
          <p className="mt-space-100 text-sm text-[var(--bo-muted)]">
            Review the thread history before sending a reply.
          </p>
        </div>

        <ScrollArea.Root className="relative overflow-hidden border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)]">
          <ScrollArea.Viewport className="max-h-[480px] p-space-100">
            <ScrollArea.Content className="space-y-space-100">
              {displayMessages.length > 0 ? (
                displayMessages.map((message) => (
                  <ThreadMessageCard key={message.id} message={message} />
                ))
              ) : (
                <div className="text-sm text-[var(--bo-muted)]">
                  No messages in this thread yet.
                </div>
              )}
            </ScrollArea.Content>
          </ScrollArea.Viewport>
          <ScrollArea.Scrollbar orientation="vertical" className="flex w-2.5 p-[2px] select-none">
            <ScrollArea.Thumb className="w-full rounded-full bg-[rgba(var(--bo-grid),0.45)] transition-colors hover:bg-[rgba(var(--bo-grid),0.65)]" />
          </ScrollArea.Scrollbar>
          <ScrollArea.Corner className="bg-transparent" />
        </ScrollArea.Root>

        {hasNextPage ? (
          <p className="text-xs text-[var(--bo-muted-2)]">
            Showing the latest 100 messages in this thread. Use pagination in the fragment API to
            load more.
          </p>
        ) : null}
      </section>

      <section className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-100 text-sm text-[var(--bo-muted)]">
        <div className="space-y-space-100 border-b border-[color:var(--bo-border)] pb-space-100">
          <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">Reply</p>
          <p>
            Send a reply through the thread route. Fragno will keep the thread headers and reply
            alias intact.
          </p>
        </div>

        <fetcher.Form key={formResetKey} method="post" className="mt-space-100 space-y-space-100">
          <div className="grid gap-space-100 md:grid-cols-2">
            <Field label="To" description="Comma or newline separated list.">
              <Input
                name="to"
                required
                defaultValue={defaultTo}
                placeholder="reply@example.com"
                className="w-full"
              />
            </Field>
            <Field label="Subject" description="Optional. Defaults to the thread subject.">
              <Input
                name="subject"
                defaultValue={thread.subject ?? ""}
                placeholder={thread.subject ?? "Reply subject"}
                className="w-full"
              />
            </Field>
          </div>

          <div className="grid gap-space-100 md:grid-cols-2">
            <Field label="CC" description="Optional additional recipients.">
              <Input
                name="cc"
                defaultValue={defaultCc}
                placeholder="team@example.com"
                className="w-full"
              />
            </Field>
            <Field label="BCC" description="Optional blind-copy recipients.">
              <Input name="bcc" placeholder="audit@example.com" className="w-full" />
            </Field>
          </div>

          <div className="grid gap-space-100 lg:grid-cols-2">
            <Field label="Text" description="Provide either text or HTML.">
              <TextArea
                name="text"
                rows={6}
                placeholder="Write the plain text version of the reply..."
              />
            </Field>
            <Field label="HTML" description="Optional rich HTML body.">
              <TextArea
                name="html"
                rows={6}
                placeholder="<p>Thanks for the update...</p>"
                className="bo-input w-full px-space-100 py-space-100 text-sm"
              />
            </Field>
          </div>

          {sendError ? <p className="text-xs text-red-500">{sendError}</p> : null}
          {sendSuccess ? <p className="text-xs text-green-500">{sendSuccess}</p> : null}

          <Button variant="accent" type="submit" disabled={isSending} className="w-full">
            {isSending ? "Sending…" : "Send reply"}
          </Button>
        </fetcher.Form>
      </section>
    </div>
  );
}

function ThreadMessageCard({ message }: { message: ResendThreadMessage }) {
  const isOutbound = message.direction === "outbound";
  const body = getMessageBody(message);
  const timestamp = formatTimestamp(message.occurredAt);
  const eventLabel = message.lastEventType
    ? message.lastEventAt
      ? `${message.lastEventType} · ${formatTimestamp(message.lastEventAt)}`
      : message.lastEventType
    : null;
  const errorLabel = message.errorCode
    ? `${message.errorCode}: ${message.errorMessage ?? ""}`.trim()
    : null;

  return (
    <div className={`flex ${isOutbound ? "justify-end" : "justify-start"}`}>
      <article
        className={
          isOutbound
            ? "w-full max-w-[92%] border border-[color:var(--bo-accent)] bg-[var(--bo-accent-bg)] p-space-100 text-[var(--bo-accent-fg)]"
            : "w-full max-w-[92%] border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-100 text-[var(--bo-muted)]"
        }
      >
        <div className="flex flex-wrap items-start justify-between gap-space-100">
          <div>
            <p className="text-xs font-semibold text-[var(--bo-fg)]">
              {message.from ?? (isOutbound ? "Configured sender" : "Unknown sender")}
            </p>
            <p className="mt-space-050 text-[11px] text-[var(--bo-muted-2)]">{timestamp}</p>
          </div>
          <div className="flex flex-wrap items-center gap-space-100">
            <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-050 text-[9px] tracking-[0.22em] text-[var(--bo-muted)] uppercase">
              {message.direction}
            </span>
            <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-050 text-[9px] tracking-[0.22em] text-[var(--bo-muted)] uppercase">
              {message.status}
            </span>
          </div>
        </div>

        <div className="mt-space-100 space-y-space-050 text-xs text-[var(--bo-muted-2)]">
          <p>
            To: <span className="text-[var(--bo-fg)]">{formatAddressList(message.to)}</span>
          </p>
          {message.replyTo.length > 0 ? (
            <p>
              Reply-to:{" "}
              <span className="text-[var(--bo-fg)]">{formatAddressList(message.replyTo)}</span>
            </p>
          ) : null}
          {message.cc.length > 0 ? (
            <p>
              CC: <span className="text-[var(--bo-fg)]">{formatAddressList(message.cc)}</span>
            </p>
          ) : null}
          {message.bcc.length > 0 ? (
            <p>
              BCC: <span className="text-[var(--bo-fg)]">{formatAddressList(message.bcc)}</span>
            </p>
          ) : null}
        </div>

        <pre className="mt-space-100 text-xs break-words whitespace-pre-wrap text-[var(--bo-fg)]">
          {body}
        </pre>

        {message.attachments.length > 0 ? (
          <div className="mt-space-100 space-y-space-100">
            <p className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
              Attachments
            </p>
            {message.attachments.map((attachment) => (
              <div
                key={attachment.id}
                className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-100 text-xs text-[var(--bo-muted-2)]"
              >
                <p className="font-semibold text-[var(--bo-fg)]">
                  {attachment.filename ?? attachment.id}
                </p>
                <p className="mt-space-050">
                  {attachment.contentType} · {attachment.size} bytes
                </p>
              </div>
            ))}
          </div>
        ) : null}

        {eventLabel ? (
          <p className="mt-space-100 text-xs text-[var(--bo-muted-2)]">Event: {eventLabel}</p>
        ) : null}
        {errorLabel ? <p className="mt-space-100 text-xs text-red-500">{errorLabel}</p> : null}
      </article>
    </div>
  );
}
