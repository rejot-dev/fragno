import type { ComponentProps, ReactNode } from "react";

import { cn } from "../../cn";
import { AgentFace } from "../brand/agent-face";
import { AssistantFace } from "../brand/assistant-face";
import { type AssistantTint } from "../brand/assistant-tint";

// Message roots spread their props so a chat runtime can render them as its own message
// primitives; the content inside them is the runtime's rendered parts.

type ElementProps = Omit<ComponentProps<"div">, "className">;

const timeFormatter = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

function MessageTime({ time, className }: { time: Date; className: string }) {
  return (
    <time dateTime={time.toISOString()} className={cn("tabular-nums", className)}>
      {timeFormatter.format(time)}
    </time>
  );
}

/**
 * What the reader wrote, right-aligned in a bubble, below the files it carried, such as
 * ChatMessageAttachments. A message of only files has no bubble; its time follows the files.
 */
export function ChatUserMessage({
  time,
  attachments,
  children,
  ...props
}: ElementProps & {
  time: Date | null;
  attachments: ReactNode | null;
  children: ReactNode | null;
}) {
  const timeLabel =
    time === null ? null : (
      <MessageTime
        time={time}
        className="mt-space-050 block text-right text-[10px] text-[var(--bo-muted-2)]"
      />
    );
  return (
    <div
      {...props}
      data-chat-turn-start
      className="bo-chat-enter group relative mb-space-300 flex justify-end pl-space-200 sm:pl-space-800"
    >
      <div className="flex max-w-[92%] min-w-0 flex-col items-end sm:max-w-[88%]">
        {attachments}
        {children === null ? (
          timeLabel
        ) : (
          // The selected navigation item's surface, so what the reader wrote reads as theirs.
          <div className="max-w-full rounded-[4px] border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] px-space-150 py-space-100 text-sm leading-6 text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)]">
            {children}
            {timeLabel}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * What the agent did and said in one turn: a ChatActivity card for its work, then its answer.
 * The author's face thinks while the turn runs, and comes alive once it settles: a person's
 * assistant's round face in its `tint`, or, with none, an agent's square one. The footer's
 * actions appear on hover where the reader has a pointer.
 */
export function ChatAssistantMessage({
  author,
  tint,
  running,
  footer,
  children,
  ...props
}: ElementProps & {
  author: { name: string; time: Date | null };
  tint: AssistantTint | null;
  running: boolean;
  footer: ReactNode | null;
  children: ReactNode;
}) {
  return (
    <div {...props} className="bo-chat-enter group relative mb-space-400 min-w-0">
      <div className="mb-space-150 flex items-center gap-space-100">
        {tint === null ? (
          <AgentFace size="message" motion={running ? "thinking" : "lively"} />
        ) : (
          <AssistantFace tint={tint} size="message" motion={running ? "thinking" : "lively"} />
        )}
        <span className="text-sm font-semibold text-[var(--bo-fg)]">{author.name}</span>
        {author.time === null ? null : (
          <MessageTime time={author.time} className="text-xs text-[var(--bo-muted-2)]" />
        )}
      </div>
      <div className="space-y-space-100 text-sm leading-7 text-[var(--bo-muted)]">{children}</div>
      {footer === null ? null : <div className="mt-space-100 space-y-space-100">{footer}</div>}
    </div>
  );
}

export function ChatStoppedNotice() {
  return (
    <p className="inline-flex items-center gap-space-100 rounded-[4px] border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] px-space-100 py-space-100 text-xs text-[var(--bo-muted-2)] shadow-[var(--bo-selected-shadow)]">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--bo-muted-2)]" />
      Response stopped
    </p>
  );
}

/** Token counts and cost for one turn. */
export function ChatTokenUsage({
  input,
  output,
  total,
  cost,
}: {
  input: number;
  output: number;
  total: number;
  /** In US dollars. */
  cost: number;
}) {
  return (
    <div className="flex flex-wrap gap-x-space-150 gap-y-space-050 text-[10px] text-[var(--bo-muted-2)] tabular-nums">
      <span>{input.toLocaleString()} input</span>
      <span>{output.toLocaleString()} output</span>
      <span>{total.toLocaleString()} total</span>
      <span>${cost.toFixed(4)}</span>
    </div>
  );
}

/** Revealed on hover where the reader has a pointer, and always shown on touch screens. */
export function ChatMessageActions({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-10 items-center justify-end gap-space-100 transition-opacity duration-150 focus-within:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100">
      {children}
    </div>
  );
}
