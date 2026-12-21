import { useState } from "react";

import { RadioCards } from "./radio-cards";

export default { title: "Controls/Radio cards" };

export function WorkspaceChoice() {
  const [usage, setUsage] = useState<"personal" | "organization" | "agency">("personal");

  return (
    <div className="max-w-md">
      <RadioCards
        label="How you use Backoffice"
        name="usage"
        value={usage}
        onValueChange={setUsage}
        options={[
          {
            value: "personal",
            label: "Just me",
            description: "Work in your own workspace.",
            mark: { kind: "icon", icon: "user" },
          },
          {
            value: "organization",
            label: "My organization",
            description: "Share projects and automations with a team.",
            mark: { kind: "icon", icon: "users" },
          },
          {
            value: "agency",
            label: "An agency",
            description: "Run organizations for your clients.",
            mark: { kind: "icon", icon: "briefcase" },
          },
        ]}
      />
    </div>
  );
}

export function FlagMarks() {
  const [jurisdiction, setJurisdiction] = useState<"anywhere" | "eu" | "us">("anywhere");

  return (
    <div className="max-w-md">
      <RadioCards
        label="Where your data is kept"
        name="jurisdiction"
        value={jurisdiction}
        onValueChange={setJurisdiction}
        options={[
          {
            value: "anywhere",
            label: "No preference",
            description: "Data is kept close to wherever it is used.",
            mark: { kind: "icon", icon: "globe" },
          },
          {
            value: "eu",
            label: "European Union",
            description: "Data stays in the EU, such as for the GDPR.",
            mark: { kind: "flag", region: "eu" },
          },
          {
            value: "us",
            label: "United States",
            description: "Data stays in the United States.",
            mark: { kind: "flag", region: "us" },
          },
        ]}
      />
    </div>
  );
}
