import { useState } from "react";

import { RadioMenu, type RadioMenuOption } from "./radio-menu";

export default { title: "Controls/Radio menu" };

type Display = "ui" | "simple" | "code";

const DISPLAY_OPTIONS: RadioMenuOption<Display>[] = [
  { value: "ui", label: "UI", description: null, icon: "layout", disabled: false },
  { value: "simple", label: "Flow", description: null, icon: "list", disabled: false },
  { value: "code", label: "Code", description: null, icon: "code", disabled: false },
];

export function ToolbarControl() {
  const [display, setDisplay] = useState<Display>("simple");
  return (
    <div className="flex items-center gap-space-100 text-xs text-[var(--bo-muted)]">
      <RadioMenu
        label="Workflow display options"
        heading={null}
        trigger={{ kind: "control", icon: "more-horizontal" }}
        side="bottom"
        value={display}
        options={DISPLAY_OPTIONS}
        onValueChange={setDisplay}
      />
      Showing {display}
    </div>
  );
}
