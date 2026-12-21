import { useLayoutEffect, useRef, type ReactNode } from "react";

import { Icon } from "../icon";
import { ChatColumn, ChatThread, ChatViewport, ChatViewportFooter } from "./chat-thread";

/**
 * Stands in for an agent's conversation before its first turn, laid out as the conversation it
 * becomes: the agent introduces itself in the middle of the thread, and the composer waits where
 * the conversation's does, so sending the first message moves nothing. Suggestions sit right above
 * the composer, where the reader's eyes already are.
 */
export function ChatStartPanel({
  mark,
  title,
  description,
  suggestions,
  composer,
  note,
  alert,
}: {
  /** The agent's face or monogram. */
  mark: ReactNode;
  title: string;
  description: string;
  /** A ChatStartSuggestions, or null. */
  suggestions: ReactNode;
  /** A ChatComposer that sends the first message. */
  composer: ReactNode;
  /** A note about the first turn under the composer, such as what the agent may change. */
  note: string | null;
  alert: string | null;
}) {
  return (
    <ChatThread>
      <ChatViewport>
        <ChatColumn>
          <ChatStartIntro mark={mark} title={title} description={description} />
          {suggestions}
        </ChatColumn>
        <ChatViewportFooter alert={alert}>
          {composer}
          {note === null ? null : (
            <p className="mt-space-100 text-center text-[11px] text-[var(--bo-muted-2)] group-data-typing/drawer:hidden">
              {note}
            </p>
          )}
        </ChatViewportFooter>
      </ChatViewport>
    </ChatThread>
  );
}

/**
 * Holds what follows a cleared context, such as the agent introducing itself again, under the
 * earlier messages. It fills what the composer leaves of the viewport, so the thread, kept at its
 * bottom, shows only it, and the reader scrolls up to the earlier messages.
 *
 * Must be a child of the ChatColumn, which sits directly inside the ChatViewport, whose last child
 * is the ChatViewportFooter.
 */
export function ChatClearedStart({ children }: { children: ReactNode }) {
  const startRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const start = startRef.current;
    const column = start?.parentElement;
    const viewport = column?.parentElement;
    const footer = viewport?.lastElementChild;
    if (!start || !column || !viewport || !(footer instanceof HTMLElement)) {
      return undefined;
    }
    const fill = () => {
      const columnPadding = Number.parseFloat(getComputedStyle(column).paddingBottom);
      start.style.minHeight = `${viewport.clientHeight - footer.offsetHeight - columnPadding}px`;
    };
    const observer = new ResizeObserver(fill);
    observer.observe(viewport);
    observer.observe(footer);
    fill();
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <div ref={startRef} className="flex shrink-0 flex-col">
      {children}
    </div>
  );
}

/**
 * The agent introducing itself, centered in the space a ChatColumn leaves it: before the first
 * turn, and again once its context is cleared.
 */
export function ChatStartIntro({
  mark,
  title,
  description,
}: {
  /** The agent's face or monogram. */
  mark: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center py-space-300 text-center">
      {mark}
      <h2 className="mt-space-200 text-xl font-semibold tracking-[-0.02em] text-balance text-[var(--bo-fg)]">
        {title}
      </h2>
      <p className="mt-space-100 max-w-sm text-sm text-pretty text-[var(--bo-muted)]">
        {description}
      </p>
    </div>
  );
}

/**
 * Questions a reader may start with, one per row, centered and each as wide as the longest; picking
 * one sends it. `disabled` while nothing can be sent, such as while a message sends or dictation
 * writes the prompt. Hidden while the reader types in a side drawer, where the keyboard leaves no
 * room for them.
 */
export function ChatStartSuggestions({
  suggestions,
  onPick,
  disabled,
}: {
  suggestions: readonly string[];
  onPick: (suggestion: string) => void;
  disabled: boolean;
}) {
  return (
    <ul
      aria-label="Suggestions"
      className="mx-auto flex w-fit max-w-full flex-col gap-space-100 group-data-typing/drawer:hidden"
    >
      {suggestions.map((suggestion) => (
        <li key={suggestion}>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              onPick(suggestion);
            }}
            className="group/suggestion flex min-h-10 w-full cursor-pointer items-center justify-between gap-space-200 rounded-[6px] bg-[color-mix(in_srgb,var(--bo-fg)_4%,transparent)] py-space-100 pr-space-150 pl-space-200 text-left text-sm text-pretty text-[var(--bo-muted)] transition-[background-color,color,scale] duration-150 ease-out outline-none hover:not-disabled:bg-[color-mix(in_srgb,var(--bo-fg)_7%,transparent)] hover:not-disabled:text-[var(--bo-fg)] focus-visible:text-[var(--bo-fg)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 active:not-disabled:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="min-w-0">{suggestion}</span>
            {/* Picking sends at once, so the send arrow shows where the reader points. */}
            <Icon
              name="arrow-up"
              className="size-3.5 shrink-0 translate-y-space-025 text-[var(--bo-accent-fg)] opacity-0 transition-[opacity,translate] duration-150 ease-out group-hover/suggestion:translate-y-0 group-hover/suggestion:opacity-100 group-focus-visible/suggestion:translate-y-0 group-focus-visible/suggestion:opacity-100"
            />
          </button>
        </li>
      ))}
    </ul>
  );
}
