import type { ComponentFn } from "@json-render/react";

import type { backofficeUiCatalog } from "../catalog";

const stackGapClass = {
  sm: "gap-space-100",
  md: "gap-space-100",
  lg: "gap-space-200",
  // Between a page's panels.
  xl: "gap-space-400",
} as const;

const stackDirectionClass = {
  column: "flex-col",
  // Children shrink below their content, so long text truncates instead of pushing the row wide.
  row: "flex-row items-center [&>*]:min-w-0",
} as const;

export const Stack: ComponentFn<typeof backofficeUiCatalog, "Stack"> = ({ props, children }) => (
  <div
    className={`flex min-w-0 ${stackDirectionClass[props.direction ?? "column"]} ${props.justify === "between" ? "justify-between" : ""} ${stackGapClass[props.gap]}`}
  >
    {children}
  </div>
);
