import { Menu } from "@base-ui/react/menu";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "../../cn";
import {
  SelectorMenu,
  SelectorMenuChoice,
  SelectorMenuGroup,
  SelectorMenuPopup,
  SelectorMenuRadioChoice,
  SelectorMenuRadioGroup,
} from "../controls/selector-menu";
import { WorkingIndicator } from "../feedback/working-indicator";
import { Icon } from "../icon";

// The composer's form and buttons spread their props so a chat runtime can render them as its own
// primitives (for example through `asChild`), which supply submission and disabled state.

/**
 * The composer's frame: waiting messages, the input, then a toolbar. A disabled one holds a
 * notice instead of the input, saying why, and a toolbar only for stopping work. While the reader
 * types in a side drawer above an on-screen keyboard, the input and the toolbar's actions share
 * one row, and the toolbar's context (attaching, the model, usage) waits for the keyboard to go.
 */
export function ChatComposer({
  disabled,
  ...props
}: Omit<ComponentProps<"form">, "className"> & { disabled: boolean }) {
  return (
    <form
      aria-disabled={disabled}
      {...props}
      // Shares the selected navigation item's surface, like the other prompt fields. A container,
      // because the composer is narrow both on phones and in a drawer beside a wide page.
      className="bo-input @container/composer p-space-100 group-data-typing/drawer:grid group-data-typing/drawer:grid-cols-[minmax(0,1fr)_auto] group-data-typing/drawer:items-end group-data-typing/drawer:gap-x-space-050 group-data-typing/drawer:p-space-050"
    />
  );
}

/** Why nobody writes here, in place of the input. */
export function ChatComposerNotice({ children }: { children: string }) {
  return (
    <p className="px-space-100 py-space-100 text-sm text-pretty text-[var(--bo-muted)] group-data-typing/drawer:col-span-2">
      {children}
    </p>
  );
}

/**
 * For the composer's textarea. A class name rather than a component, because chat runtimes
 * render their own auto-growing textarea.
 */
export const chatComposerInputClassName =
  "max-h-48 min-h-14 w-full resize-none bg-transparent px-space-100 py-space-100 text-[15px] leading-6 text-[var(--bo-fg)] outline-none placeholder:text-[var(--bo-muted-2)] disabled:cursor-not-allowed group-data-typing/drawer:max-h-24 group-data-typing/drawer:min-h-10 group-data-typing/drawer:py-space-100";

/** A message waiting to reach the agent, labelled with how it will arrive. */
export function ChatComposerQueueItem({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-space-050 mb-space-050 flex items-baseline gap-space-100 border-l-2 border-[color:var(--bo-accent)] bg-[var(--bo-panel)] px-space-100 py-space-100 text-xs group-data-typing/drawer:col-span-2">
      <span className="shrink-0 text-[9px] font-semibold tracking-[0.12em] text-[var(--bo-accent-fg)] uppercase">
        {label}
      </span>
      <span className="line-clamp-2 min-w-0 text-pretty whitespace-pre-wrap text-[var(--bo-fg)]">
        {children}
      </span>
    </div>
  );
}

/**
 * Context about the conversation on the left; what the reader can do on the right, as far from the
 * frame's right edge as from its bottom.
 */
export function ChatComposerToolbar({ start, end }: { start: ReactNode; end: ReactNode }) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-space-100 pl-space-050">
      <div className="flex min-w-0 items-center gap-space-100 group-data-typing/drawer:hidden">
        {start}
      </div>
      <div className="flex items-center gap-space-050">{end}</div>
    </div>
  );
}

/** The model answering, hidden on narrow screens. */
export function ChatComposerModel({ children }: { children: string }) {
  return (
    <span className="hidden max-w-44 truncate px-space-100 text-[10px] text-[var(--bo-muted-2)] sm:block">
      {children}
    </span>
  );
}

export type ChatComposerModelOption<TValue extends string> = { value: TValue; label: string };

const MODEL_MENU_ITEM_CLASS_NAME =
  "flex min-h-9 cursor-default items-center gap-space-100 px-space-100 text-left text-xs text-[var(--bo-muted)] transition-[background-color,color,scale] duration-150 ease-out outline-none active:scale-[0.98] data-[highlighted]:bg-[var(--bo-panel-2)] data-[highlighted]:text-[var(--bo-fg)] data-[checked]:text-[var(--bo-fg)]";

function ChatComposerModelMenuGroup<TValue extends string>({
  heading,
  value,
  options,
  onValueChange,
}: {
  heading: string;
  value: TValue;
  options: readonly ChatComposerModelOption<TValue>[];
  onValueChange: (value: TValue) => void;
}) {
  return (
    <Menu.Group>
      <Menu.GroupLabel className="px-space-100 py-space-050 text-[9px] font-semibold tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">
        {heading}
      </Menu.GroupLabel>
      <Menu.RadioGroup
        value={value}
        onValueChange={(nextValue: unknown) => {
          const option = options.find((candidate) => candidate.value === nextValue);
          if (option) {
            onValueChange(option.value);
          }
        }}
        className="space-y-space-025"
      >
        {options.map((option) => (
          <Menu.RadioItem
            key={option.value}
            value={option.value}
            className={MODEL_MENU_ITEM_CLASS_NAME}
          >
            <span className="min-w-0 flex-1 truncate">{option.label}</span>
            <span className="flex size-4 shrink-0 items-center justify-center">
              <Menu.RadioItemIndicator className="text-[var(--bo-accent-fg)]">
                <Icon name="check" className="size-4" />
              </Menu.RadioItemIndicator>
            </span>
          </Menu.RadioItem>
        ))}
      </Menu.RadioGroup>
    </Menu.Group>
  );
}

/**
 * Chooses the model answering and how hard it reasons, in place of the model label. Offer only the
 * efforts the chosen model supports. Choosing keeps the menu open, so both can be chosen at once.
 */
export function ChatComposerModelMenu<TModel extends string, TEffort extends string>({
  disabled,
  model,
  models,
  onModelChange,
  effort,
  efforts,
  onEffortChange,
}: {
  disabled: boolean;
  model: TModel;
  models: readonly ChatComposerModelOption<TModel>[];
  onModelChange: (model: TModel) => void;
  effort: TEffort;
  efforts: readonly ChatComposerModelOption<TEffort>[];
  onEffortChange: (effort: TEffort) => void;
}) {
  const modelLabel = models.find((option) => option.value === model)?.label ?? model;
  const effortLabel = efforts.find((option) => option.value === effort)?.label ?? effort;
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        type="button"
        disabled={disabled}
        aria-label={`Model: ${modelLabel}, reasoning effort: ${effortLabel}`}
        title="Choose model and reasoning effort"
        className="group inline-flex min-h-8 max-w-52 min-w-0 items-center gap-space-050 px-space-100 text-[10px] text-[var(--bo-muted-2)] transition-[color,scale] duration-150 ease-out outline-none hover:text-[var(--bo-fg)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 active:not-disabled:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-35 data-[popup-open]:text-[var(--bo-fg)]"
      >
        <span className="min-w-0 truncate">{modelLabel}</span>
        {/* A narrow composer keeps the model's name whole; the effort stays in the accessible name
            and the menu. */}
        <span
          aria-hidden
          className="shrink-0 text-[var(--bo-muted-2)] @max-[26rem]/composer:hidden"
        >
          ·
        </span>
        <span className="shrink-0 @max-[26rem]/composer:hidden">{effortLabel}</span>
        <Icon
          name="chevron-down"
          className="size-3 shrink-0 transition-transform duration-150 ease-out group-data-[popup-open]:rotate-180"
        />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="top" align="start" sideOffset={8} className="z-50">
          <Menu.Popup
            data-backoffice-root
            className="bo-popover-surface w-56 origin-bottom-left space-y-space-100 bg-[var(--bo-panel)] p-space-100 text-[var(--bo-fg)] outline-none"
          >
            <ChatComposerModelMenuGroup
              heading="Model"
              value={model}
              options={models}
              onValueChange={onModelChange}
            />
            <Menu.Separator className="mx-space-050 h-px bg-[var(--bo-border)]" />
            <ChatComposerModelMenuGroup
              heading="Reasoning effort"
              value={effort}
              options={efforts}
              onValueChange={onEffortChange}
            />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** Why the composer is unavailable, or what the agent is busy with; hidden on narrow screens. */
export function ChatComposerStatus({ working, children }: { working: boolean; children: string }) {
  return working ? (
    <span className="hidden sm:inline-flex">
      <WorkingIndicator>{children}</WorkingIndicator>
    </span>
  ) : (
    <span className="hidden text-xs text-[var(--bo-muted-2)] sm:inline">{children}</span>
  );
}

/** Holds a button and the menu that switches what it does, as one split button. */
export function ChatComposerSplit({ children }: { children: ReactNode }) {
  // The split carries the shadow so it falls once behind both halves, not into the seam.
  return (
    <div className="flex items-stretch rounded-[4px] shadow-[var(--bo-selected-shadow)]">
      {children}
    </div>
  );
}

/** A mode the composer's button can be in, such as sending a message or compacting context. */
export type ChatComposerMode<TMode extends string> = {
  value: TMode;
  label: string;
  description: string;
  disabled: boolean;
};

/** Something the menu does at once rather than a mode it sets, such as clearing the context. */
export type ChatComposerCommand = {
  id: string;
  label: string;
  description: string;
  disabled: boolean;
  onSelect: () => void;
};

/**
 * The second half of a ChatComposerSplit: switches what its button does. Its menu is the top bar's
 * selector menu, unfolding upward from the trigger. Modes are radio choices, so screen readers hear
 * which one is checked; commands follow them and act when chosen. Descriptions wrap rather than
 * truncate, since a command such as clearing the context acts at once.
 */
export function ChatComposerActionMenu<TMode extends string>({
  label,
  heading,
  mode,
  modes,
  onModeChange,
  commands,
}: {
  /** Names the trigger for screen readers and its tooltip. */
  label: string;
  heading: string;
  mode: TMode;
  modes: readonly ChatComposerMode<TMode>[];
  onModeChange: (mode: TMode) => void;
  commands: readonly ChatComposerCommand[];
}) {
  return (
    <SelectorMenu onOpenChange={null}>
      {/* Never looks disabled, like the button it belongs to; the button's edge is their seam. */}
      <Menu.Trigger
        type="button"
        aria-label={label}
        title={label}
        className="inline-flex min-h-10 w-9 shrink-0 items-center justify-center rounded-r-[4px] border-y border-r border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] text-[var(--bo-fg)] transition-[background-color,scale] duration-150 ease-out outline-none hover:bg-[var(--bo-panel-2)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 active:scale-[0.96] data-[popup-open]:bg-[var(--bo-panel-2)]"
      >
        <Icon name="chevron-down" className="size-3.5" />
      </Menu.Trigger>
      {/* Trigger width holds the popup to a readable minimum and wraps its text. */}
      <SelectorMenuPopup side="top" align="end" height="content" width="trigger">
        <SelectorMenuGroup label={heading}>
          <SelectorMenuRadioGroup value={mode} onValueChange={onModeChange}>
            {modes.map((option) => (
              <SelectorMenuRadioChoice
                key={option.value}
                value={option.value}
                label={option.label}
                description={option.description}
                disabled={option.disabled}
              />
            ))}
          </SelectorMenuRadioGroup>
          {commands.map((command) => (
            <SelectorMenuChoice
              key={command.id}
              tile={null}
              label={command.label}
              description={command.description}
              badge={null}
              current={false}
              disabled={command.disabled}
              onSelect={command.onSelect}
            />
          ))}
        </SelectorMenuGroup>
      </SelectorMenuPopup>
    </SelectorMenu>
  );
}

/**
 * Turns speech into composer text. The microphone stays until the speech service is listening,
 * then turns into a stop control.
 */
export function ChatComposerDictationButton({
  state,
  type = "button",
  ...props
}: Omit<ComponentProps<"button">, "className" | "children"> & {
  state: "idle" | "starting" | "listening";
}) {
  return (
    <button
      type={type}
      {...props}
      className={cn(
        "inline-flex min-h-10 w-10 items-center justify-center rounded-[4px] border shadow-[var(--bo-selected-shadow)] transition-[background-color,border-color,color,scale] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none active:not-disabled:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-35",
        state === "idle"
          ? "border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] text-[var(--bo-muted)] hover:bg-[var(--bo-panel-2)] hover:text-[var(--bo-fg)]"
          : "border-transparent bg-[var(--bo-accent-bg)] text-[var(--bo-accent-fg)]",
      )}
    >
      {state === "listening" ? (
        <span className="size-2.5 animate-pulse bg-[var(--bo-accent)]" />
      ) : (
        <Icon name="mic" className="size-4" />
      )}
    </button>
  );
}

/**
 * Raised like Button and the sidebar's current item. Accent sends to the agent and never looks
 * disabled, so the primary action stays legible while there is nothing to send yet; neutral
 * interrupts it. A joined button is the first half of a ChatComposerSplit, which carries the shadow
 * and rounds only its outer corners.
 */
export function ChatComposerButton({
  tone,
  joined,
  type = "button",
  ...props
}: Omit<ComponentProps<"button">, "className"> & {
  tone: "accent" | "neutral";
  joined: boolean;
}) {
  return (
    <button
      type={type}
      {...props}
      className={cn(
        "inline-flex min-h-10 items-center border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] text-sm font-semibold text-[var(--bo-fg)] transition-[background-color,color,scale] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none active:not-disabled:scale-[0.96]",
        tone === "accent"
          ? "px-space-150 hover:not-disabled:bg-[var(--bo-panel-2)]"
          : "px-space-100 hover:text-[var(--bo-failed)] disabled:cursor-not-allowed",
        // Joined, the split casts the shadow for both halves.
        joined ? "rounded-l-[4px]" : "rounded-[4px] shadow-[var(--bo-selected-shadow)]",
      )}
    />
  );
}
