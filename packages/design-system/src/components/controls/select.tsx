import { Select as BaseSelect } from "@base-ui/react/select";

import { cn } from "../../cn";
import { Icon, type IconName } from "../icon";
import { fieldDensityClassNames, type FieldDensity } from "./field-density";
import { SELECTOR_MENU_UNFOLDING_SURFACE_CLASS_NAME } from "./selector-menu";

/** An option, plain or with an icon drawn before its label, in the list and on the closed select. */
type SelectOption<TValue> =
  | { label: string; value: TValue }
  | { label: string; value: TValue; icon: IconName };

function optionIcon(option: SelectOption<unknown>): IconName | null {
  return "icon" in option ? option.icon : null;
}

const OPTION_ICON_CLASS_NAME = "size-4 shrink-0 text-[var(--bo-muted)]";

// Single-value picker on the shared .bo-input surface. Inside a Field it takes the field's label;
// outside one, name it with aria-label. With a name it submits the chosen value with its form.
// A value matching no option shows the placeholder.
export function Select<TValue>({
  "aria-label": ariaLabel,
  className,
  defaultValue,
  density = "default",
  disabled = false,
  name,
  options,
  placeholder = "Choose an option",
  required = false,
  value,
  onValueChange,
}: {
  "aria-label"?: string;
  className?: string;
  defaultValue?: TValue | null;
  density?: FieldDensity;
  disabled?: boolean;
  name?: string;
  options: readonly SelectOption<TValue>[];
  placeholder?: string;
  required?: boolean;
  value?: TValue | null;
  onValueChange?: (value: TValue | null) => void;
}) {
  const matchOption = (candidate: TValue | null | undefined) =>
    options.some((option) => Object.is(option.value, candidate)) ? candidate : null;
  const hasIcons = options.some((option) => optionIcon(option) !== null);

  return (
    <BaseSelect.Root
      items={options}
      name={name}
      value={value === undefined ? undefined : matchOption(value)}
      defaultValue={defaultValue === undefined ? undefined : matchOption(defaultValue)}
      disabled={disabled}
      required={required}
      itemToStringLabel={(itemValue) =>
        options.find((option) => Object.is(option.value, itemValue))?.label ?? String(itemValue)
      }
      itemToStringValue={(itemValue) => String(itemValue)}
      onValueChange={(nextValue) => onValueChange?.(nextValue)}
    >
      <BaseSelect.Trigger
        aria-label={ariaLabel}
        className={cn(
          "bo-input group flex w-full cursor-pointer items-center gap-space-100 text-left data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
          fieldDensityClassNames(density).control,
          className,
        )}
      >
        {hasIcons ? (
          // Formatting the value replaces Base UI's placeholder, so a missing choice shows it here.
          <BaseSelect.Value className="flex min-w-0 flex-1 items-center gap-space-100">
            {(selected: TValue | null) => {
              const option = options.find((candidate) => Object.is(candidate.value, selected));
              const icon = option ? optionIcon(option) : null;
              return option ? (
                <>
                  {icon ? (
                    <Icon name={icon} className={OPTION_ICON_CLASS_NAME} strokeWidth={1.75} />
                  ) : null}
                  <span className="min-w-0 truncate">{option.label}</span>
                </>
              ) : (
                <span className="min-w-0 truncate">{placeholder}</span>
              );
            }}
          </BaseSelect.Value>
        ) : (
          <BaseSelect.Value placeholder={placeholder} className="min-w-0 flex-1 truncate" />
        )}
        <Icon
          name="chevron-down"
          className="size-4 shrink-0 text-[var(--bo-muted-2)] transition-[color,rotate] duration-150 ease-out group-hover:text-[var(--bo-fg)] group-data-[popup-open]:rotate-180"
          strokeWidth={1.75}
        />
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        {/* No gap to the trigger, so the list reads as the select unfolding, as the selector
            menus do. */}
        <BaseSelect.Positioner
          sideOffset={0}
          align="start"
          alignItemWithTrigger={false}
          className="z-50 w-[var(--anchor-width)] max-w-[var(--available-width)] min-w-52"
        >
          <BaseSelect.Popup
            data-backoffice-root
            className={cn(SELECTOR_MENU_UNFOLDING_SURFACE_CLASS_NAME, "flex max-h-72 flex-col")}
          >
            {options.map((option) => (
              <BaseSelect.Item
                key={`${option.label}-${String(option.value)}`}
                value={option.value}
                className={cn(
                  "flex cursor-pointer items-center gap-space-100 py-space-150 font-medium text-[var(--bo-fg)] transition-colors duration-150 ease-out outline-none data-[highlighted]:bg-[var(--bo-panel-2)]",
                  density === "compact" ? "text-xs" : "text-sm",
                  // The same padding as the trigger's, so icons, labels and the check line up
                  // under the trigger's icon, value and chevron.
                  density === "comfortable" ? "px-space-150" : "px-space-100",
                )}
              >
                <OptionIcon icon={optionIcon(option)} />
                <BaseSelect.ItemText className="min-w-0 flex-1">{option.label}</BaseSelect.ItemText>
                <BaseSelect.ItemIndicator>
                  <Icon name="check" className="size-4 text-[var(--bo-accent-text)]" />
                </BaseSelect.ItemIndicator>
              </BaseSelect.Item>
            ))}
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}

function OptionIcon({ icon }: { icon: IconName | null }) {
  return icon ? <Icon name={icon} className={OPTION_ICON_CLASS_NAME} strokeWidth={1.75} /> : null;
}
