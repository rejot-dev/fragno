import { useEffect, useState } from "react";

import { BackofficeBreadcrumbBar } from "./breadcrumb-bar";

export default { title: "Navigation/Breadcrumb bar" };

const AGENTS = ["Bookkeeper", "Lead Scorer", "Receipt Filer", "Researcher", "Triage"];

export function TopLevelPage() {
  return (
    <BackofficeBreadcrumbBar
      trail={[]}
      current={{ label: "Agents", siblings: null }}
      trailing={null}
    />
  );
}

export function PageBelowAnother() {
  return (
    <BackofficeBreadcrumbBar
      trail={[{ label: "Agents", to: "#agents" }]}
      current={{ label: "Bookkeeper", siblings: null }}
      trailing={null}
    />
  );
}

export function WithSiblings() {
  return (
    <BackofficeBreadcrumbBar
      trail={[{ label: "Agents", to: "#agents" }]}
      current={{
        label: "Bookkeeper",
        siblings: AGENTS.map((name) => ({
          id: name,
          label: name,
          to: `#${name}`,
          tile: {
            mark: { kind: "letter", letter: name[0] },
            color: { kind: "seeded", seed: name },
          },
          description: null,
          current: name === "Bookkeeper",
        })),
      }}
      trailing={null}
    />
  );
}

export function DeepTrail() {
  return (
    <BackofficeBreadcrumbBar
      trail={[
        { label: "Computers", to: "#computers" },
        { label: "Sandboxes", to: "#sandboxes" },
      ]}
      current={{ label: "sandbox-7f3a2c", siblings: null }}
      trailing={null}
    />
  );
}

/** Opens a subpage and goes back up, again and again, as navigating does: each bar mounts anew. */
export function OpeningAndReturning() {
  const [onSubpage, setOnSubpage] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => {
      setOnSubpage((current) => !current);
    }, 2500);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return onSubpage ? (
    <BackofficeBreadcrumbBar
      key="subpage"
      trail={[{ label: "Agents", to: "#agents" }]}
      current={{ label: "Bookkeeper", siblings: null }}
      trailing={null}
    />
  ) : (
    <BackofficeBreadcrumbBar
      key="overview"
      trail={[]}
      current={{ label: "Agents", siblings: null }}
      trailing={null}
    />
  );
}
