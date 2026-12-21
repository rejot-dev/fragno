import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";

import { cn } from "../../cn";
import { type FlagRegion, RegionFlag } from "../i18n/region-flag";
import { Icon, type IconName } from "../icon";

export type RadioCardOption<TValue extends string> = {
  value: TValue;
  label: string;
  description: string;
  /** Drawn beside the label, so the options read apart at a glance; null for none. */
  mark: RadioCardMark | null;
};

/** An icon, or a region's flag where the options are places. */
export type RadioCardMark = { kind: "icon"; icon: IconName } | { kind: "flag"; region: FlagRegion };

/**
 * Picks one of a few options, each a selectable card with a sentence explaining it. With a name it
 * submits the chosen value with its form.
 */
export function RadioCards<TValue extends string>({
  label,
  name,
  value,
  options,
  onValueChange,
}: {
  /** Names the group for screen readers. */
  label: string;
  name: string;
  value: TValue;
  options: readonly RadioCardOption<TValue>[];
  onValueChange: (value: TValue) => void;
}) {
  return (
    <RadioGroup
      aria-label={label}
      name={name}
      value={value}
      onValueChange={(next) => {
        onValueChange(next);
      }}
      className="grid gap-space-100"
    >
      {options.map((option) => (
        <label
          key={option.value}
          className={cn(
            "flex min-h-14 cursor-pointer items-start rounded-[4px] border px-space-150 py-space-150 text-sm transition-[border-color,background-color] duration-150 ease-out",
            // A mark is wider than a radio, so it keeps more room from the label.
            option.mark ? "gap-space-150" : "gap-space-100",
            option.value === value
              ? "border-[color:var(--bo-accent)] bg-[var(--bo-selected-bg)] shadow-[var(--bo-selected-shadow)]"
              : "border-[color:var(--bo-border)] bg-[var(--bo-panel)] hover:border-[color:var(--bo-border-strong)]",
            // A marked card hides its radio, so the card shows the keyboard focus instead.
            option.mark &&
              "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[color:var(--bo-accent)]/30",
          )}
        >
          {/* A mark and the card's selected border already say which option is chosen, so the
              radio is drawn only without one; hidden, it still takes the keyboard and names the
              choice to assistive technology. */}
          <Radio.Root
            value={option.value}
            className={
              option.mark
                ? "sr-only"
                : "mt-space-025 inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-[color:var(--bo-border-strong)] bg-[var(--bo-panel)] transition-[border-color] duration-150 ease-out outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 data-[checked]:border-[color:var(--bo-accent)]"
            }
          >
            <Radio.Indicator className="size-2 rounded-full bg-[var(--bo-accent)]" />
          </Radio.Root>
          {option.mark ? <OptionMark mark={option.mark} /> : null}
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-[var(--bo-fg)]">{option.label}</span>
            <span className="mt-space-050 block text-xs leading-5 text-pretty text-[var(--bo-muted)]">
              {option.description}
            </span>
          </span>
        </label>
      ))}
    </RadioGroup>
  );
}

/** An icon on a round disc, or a flag, the two drawn alike. */
function OptionMark({ mark }: { mark: RadioCardMark }) {
  switch (mark.kind) {
    case "icon":
      // Round and as large as the flags beside it, on a faint tint of the text, so it reads in
      // either theme without outweighing the flags' colors.
      return (
        <span
          aria-hidden="true"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--bo-fg)_6%,transparent)] text-[var(--bo-fg)]"
        >
          <Icon name={mark.icon} className="size-5" />
        </span>
      );
    case "flag":
      return (
        <span className="inline-flex size-10 shrink-0">
          <RegionFlag region={mark.region} />
        </span>
      );
    default:
      throw new Error("Unsupported radio card mark.", { cause: mark satisfies never });
  }
}
