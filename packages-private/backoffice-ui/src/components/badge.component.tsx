import { BackofficeStatusLight } from "@leyway/design-system/feedback/status-light";

import type { ComponentFn } from "@json-render/react";

import type { backofficeUiCatalog } from "../catalog";

export const Badge: ComponentFn<typeof backofficeUiCatalog, "Badge"> = ({ props }) => (
  <BackofficeStatusLight tone={props.tone} icon={false} wrap role="status">
    {props.label}
  </BackofficeStatusLight>
);
