import { Collapsible } from "@base-ui/react/collapsible";
import { useState, type ComponentProps, type ReactNode } from "react";

import { Icon } from "../icon";
import {
  ActivityMarkerDot,
  DisclosureChevron,
  collapsiblePanelClassName,
  type ActivityMarker,
} from "./chat-activity";

const timeFormatter = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
});

/** Sets apart a stretch of the thread, such as history the agent no longer has in context. */
export function ChatBoundaryDivider({ children }: { children: string }) {
  return (
    <div
      role="separator"
      className="my-space-500 flex items-center gap-space-200 text-xs text-[var(--bo-muted)]"
    >
      <span className="h-px min-w-8 flex-1 bg-[var(--bo-border-strong)]" />
      <span className="min-w-0 text-center text-pretty">{children}</span>
      <span className="h-px min-w-8 flex-1 bg-[var(--bo-border-strong)]" />
    </div>
  );
}

/**
 * Marks a moment in the thread that needs no card, such as the agent being asked to handle the
 * notifications above. Spreads its props so a chat runtime can render it as a message root.
 */
export function ChatEventDivider({
  marker,
  time,
  children,
  ...props
}: Omit<ComponentProps<"div">, "className" | "children"> & {
  marker: ActivityMarker;
  time: Date | null;
  children: ReactNode;
}) {
  return (
    <div
      {...props}
      className="bo-chat-enter mb-space-300 flex min-w-0 items-center gap-space-100 text-[10px] text-[var(--bo-muted-2)]"
    >
      <span className="h-px flex-1 bg-[var(--bo-border)]" />
      <span className="flex items-center gap-space-100 font-medium">
        <ActivityMarkerDot marker={marker} />
        {children}
      </span>
      <span className="h-px flex-1 bg-[var(--bo-border)]" />
      {time === null ? null : (
        <time dateTime={time.toISOString()} className="tabular-nums">
          {timeFormatter.format(time)}
        </time>
      )}
    </div>
  );
}

/**
 * Something that happened to what the thread already shows, such as a workflow above finishing:
 * a divider that brings the reader to it rather than repeating it. Spreads its props so a chat
 * runtime can render it as a message root.
 */
export function ChatEventLink({
  marker,
  title,
  note,
  time,
  action,
  onShow,
  ...props
}: Omit<ComponentProps<"div">, "className" | "children" | "title"> & {
  marker: ActivityMarker;
  title: string;
  /** Short context beside the title, such as what it happened to. */
  note: string | null;
  time: Date | null;
  /** What showing it brings the reader to, such as "View result". */
  action: string;
  onShow: () => void;
}) {
  return (
    <div {...props} className="bo-chat-enter mb-space-300 min-w-0">
      <button
        type="button"
        onClick={onShow}
        className="group/event flex min-h-9 w-full min-w-0 items-center gap-space-100 text-left text-[10px] text-[var(--bo-muted-2)] outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30"
      >
        <span className="h-px w-4 shrink-0 bg-[var(--bo-border)]" />
        <span className="flex min-w-0 items-center gap-space-100">
          <ActivityMarkerDot marker={marker} />
          <span className="truncate font-medium text-[var(--bo-muted)]">{title}</span>
          {note === null ? null : <span className="truncate">{note}</span>}
        </span>
        <span className="h-px min-w-4 flex-1 bg-[var(--bo-border)]" />
        {time === null ? null : (
          <time dateTime={time.toISOString()} className="shrink-0 tabular-nums">
            {timeFormatter.format(time)}
          </time>
        )}
        <span className="flex shrink-0 items-center gap-space-050 font-medium text-[var(--bo-muted)] transition-colors duration-150 group-hover/event:text-[var(--bo-fg)]">
          {action}
          <Icon name="arrow-up" className="size-3" />
        </span>
      </button>
    </div>
  );
}

/**
 * Something that happened to the conversation rather than in it, such as a compaction or a
 * delivered event: a divider that opens to show what it carried. The body mounts only while
 * open. Spreads its props so a chat runtime can render it as a message root.
 */
export function ChatEventDisclosure({
  marker,
  title,
  note,
  time,
  defaultOpen,
  children,
  ...props
}: Omit<ComponentProps<"div">, "className" | "children" | "title"> & {
  marker: ActivityMarker;
  title: string;
  /** Short context beside the title, such as why or through what it happened. */
  note: string | null;
  time: Date | null;
  /** Opens it from the start, for what the reader should see without asking, such as a result. */
  defaultOpen: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div {...props} className="bo-chat-enter mb-space-300 min-w-0">
      <Collapsible.Root open={open} onOpenChange={setOpen}>
        <Collapsible.Trigger className="group/event flex min-h-9 w-full min-w-0 items-center gap-space-100 text-left text-[10px] text-[var(--bo-muted-2)] outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30">
          <span className="h-px w-4 shrink-0 bg-[var(--bo-border)]" />
          <span className="flex min-w-0 items-center gap-space-100">
            <ActivityMarkerDot marker={marker} />
            <span className="truncate font-medium text-[var(--bo-muted)] transition-colors duration-150 group-hover/event:text-[var(--bo-fg)]">
              {title}
            </span>
            {note === null ? null : <span className="truncate">{note}</span>}
          </span>
          <span className="h-px min-w-4 flex-1 bg-[var(--bo-border)]" />
          {time === null ? null : (
            <time dateTime={time.toISOString()} className="shrink-0 tabular-nums">
              {timeFormatter.format(time)}
            </time>
          )}
          <DisclosureChevron open={open} />
        </Collapsible.Trigger>
        <Collapsible.Panel className={collapsiblePanelClassName}>
          <div className="mt-space-050 ml-[1.375rem] border-l border-[color:var(--bo-border-strong)] py-space-050 pl-space-150">
            {children}
          </div>
        </Collapsible.Panel>
      </Collapsible.Root>
    </div>
  );
}
