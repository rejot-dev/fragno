import type { ComponentProps } from "react";

import { cn } from "../../cn";
import { Icon } from "../icon";
import type { FieldDensity } from "./field-density";
import { Input } from "./input";

// A search field with a magnifying glass inside its start. The width goes on the wrapper, because
// the icon is placed against it, so the caller's className sizes the whole field.
export function SearchInput({
  className,
  density = "default",
  ...props
}: Omit<ComponentProps<"input">, "type" | "className"> & {
  className?: string;
  density?: FieldDensity;
}) {
  return (
    <div className={cn("relative", className)}>
      <Icon
        name="search"
        className="pointer-events-none absolute top-1/2 left-space-150 size-4 -translate-y-1/2 text-[var(--bo-muted)]"
      />
      <Input type="search" density={density} className="w-full pl-space-400" {...props} />
    </div>
  );
}
