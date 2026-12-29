import { useEffect, useState } from "react";

import { Button } from "../controls/button";
import { BackofficeTabHeader } from "./tab-header";
import {
  TabPinMenu,
  TabPinMenuCode,
  type TabPinMenuEmpty,
  type TabPinMenuItem,
  type TabPinMenuItems,
} from "./tab-pin-menu";

export default { title: "Navigation/Tab header", tags: ["stable"] };

export function SingleTab() {
  return (
    <BackofficeTabHeader
      trail={[]}
      items={[{ id: "sandboxes", label: "Sandboxes", icon: null, to: "/sandboxes", active: true }]}
      ariaLabel="Computer kinds"
      trailing={null}
      options={null}
    />
  );
}

export function WithOptions() {
  return (
    <BackofficeTabHeader
      trail={[]}
      items={[
        {
          id: "all",
          label: "All agents",
          icon: null,
          to: "/agents",
          groupId: "overview",
          active: true,
        },
        {
          id: "assistant",
          label: "Assistant",
          icon: null,
          to: "/agents/assistant",
          groupId: "agents",
        },
        {
          id: "reviewer",
          label: "Reviewer",
          icon: null,
          to: "/agents/reviewer",
          groupId: "agents",
        },
      ]}
      ariaLabel="Agents"
      trailing={null}
      options={<Button variant="secondary">New agent</Button>}
    />
  );
}

export function WithPinMenu() {
  const [pinned, setPinned] = useState<readonly TabPinMenuItem[]>([listedItems[0]]);
  return (
    <BackofficeTabHeader
      trail={[]}
      items={[
        {
          id: "overview",
          label: "Overview",
          icon: null,
          to: "/dashboard",
          groupId: "dashboard",
          active: true,
        },
        {
          id: "events",
          label: "Events",
          icon: null,
          to: "/dashboard/events",
          groupId: "dashboard",
        },
        ...pinned.map((item) => ({
          id: `page:${item.id}`,
          icon: null,
          label: item.label,
          to: item.to,
          groupId: "pages",
        })),
      ]}
      ariaLabel="Dashboard"
      trailing={
        <PagesMenu
          items={listedPages}
          activeId={null}
          pinnedIds={pinned.map((item) => item.id)}
          onPinnedChange={(item, pin) => {
            setPinned((current) =>
              pin ? [...current, item] : current.filter((candidate) => candidate.id !== item.id),
            );
          }}
          empty={fileEmpty}
        />
      }
      options={null}
    />
  );
}

export function WithEmptyPinMenu() {
  return <PinMenuOnly items={noPages} empty={fileEmpty} />;
}

export function WithEmptyPinMenuOfferingTheAssistant() {
  return <PinMenuOnly items={noPages} empty={assistantEmpty} />;
}

export function WithLoadingPinMenu() {
  return <PinMenuOnly items={pendingPages} empty={fileEmpty} />;
}

export function WithFailedPinMenu() {
  return <PinMenuOnly items={unlistedPages} empty={fileEmpty} />;
}

const listedItems: readonly TabPinMenuItem[] = [
  { id: "home", label: "home", detail: null, to: "/pages/home" },
  { id: "reports/operations", label: "operations", detail: "reports/", to: "/pages/ops" },
];

// Each story keeps its promise across renders, as a loader's data does.
const listedPages = Promise.resolve<TabPinMenuItems>({ kind: "listed", items: listedItems });
const noPages = Promise.resolve<TabPinMenuItems>({ kind: "listed", items: [] });
const pendingPages = new Promise<TabPinMenuItems>(() => {});
const unlistedPages = Promise.resolve<TabPinMenuItems>({
  kind: "failed",
  message: "Pages could not be listed: timeout.",
});

function PinMenuOnly({
  items,
  empty,
}: {
  items: Promise<TabPinMenuItems>;
  empty: TabPinMenuEmpty;
}) {
  return (
    <BackofficeTabHeader
      trail={[]}
      items={[{ id: "overview", label: "Overview", icon: null, to: "/dashboard", active: true }]}
      ariaLabel="Dashboard"
      trailing={
        <PagesMenu
          items={items}
          activeId={null}
          pinnedIds={[]}
          onPinnedChange={() => {}}
          empty={empty}
        />
      }
      options={null}
    />
  );
}

// Where no assistant can build a page, the menu says how to make one by hand.
const fileEmpty: TabPinMenuEmpty = {
  title: "No pages yet",
  description: (
    <>
      Save a <TabPinMenuCode>.page.js</TabPinMenuCode> file in{" "}
      <TabPinMenuCode>/workspace</TabPinMenuCode> to open it here.
    </>
  ),
  action: null,
};

const assistantEmpty: TabPinMenuEmpty = {
  title: "No pages yet",
  description:
    "Pages show your workflows, data, and files the way you want to see them. Your assistant builds them for you.",
  action: { label: "Create one with your assistant", icon: "message-circle", onSelect: () => {} },
};

function PagesMenu({
  items,
  activeId,
  pinnedIds,
  onPinnedChange,
  empty,
}: {
  items: Promise<TabPinMenuItems>;
  activeId: string | null;
  pinnedIds: readonly string[];
  onPinnedChange: (item: TabPinMenuItem, pinned: boolean) => void;
  empty: TabPinMenuEmpty;
}) {
  return (
    <TabPinMenu
      label="Add page"
      loading="Loading pages…"
      icon="file-text"
      items={items}
      activeId={activeId}
      pinnedIds={pinnedIds}
      onPinnedChange={onPinnedChange}
      empty={empty}
    />
  );
}

// A narrow page, so the tabs that don't fit move into the More menu.
export function Overflowing() {
  return (
    <div className="max-w-xs">
      <BackofficeTabHeader
        trail={[]}
        items={[
          { id: "overview", label: "Overview", icon: null, to: "/overview", active: true },
          { id: "runs", label: "Runs", icon: null, to: "/runs" },
          { id: "source", label: "Source", icon: null, to: "/source" },
          { id: "settings", label: "Settings", icon: null, to: "/settings" },
          { id: "audit", label: "Audit log", icon: null, to: "/audit", disabled: true },
          { id: "secrets", label: "Secrets", icon: null, to: "/secrets" },
          { id: "webhooks", label: "Webhooks", icon: null, to: "/webhooks" },
        ]}
        ariaLabel="Automation sections"
        trailing={null}
        options={null}
      />
    </div>
  );
}

const AGENTS = ["Bookkeeper", "Lead Scorer", "Receipt Filer", "Researcher", "Triage"];

export function CurrentPage() {
  return (
    <BackofficeTabHeader
      trail={[]}
      items={[{ id: "agents", label: "Agents", icon: null, siblings: null }]}
      ariaLabel="Breadcrumb"
      trailing={null}
      options={null}
    />
  );
}

export function PageBelowAnother() {
  return (
    <BackofficeTabHeader
      trail={[{ label: "Agents", to: "#agents", icon: "agents" }]}
      items={[{ id: "bookkeeper", label: "Bookkeeper", icon: null, siblings: null }]}
      ariaLabel="Breadcrumb"
      trailing={null}
      options={null}
    />
  );
}

export function PageBelowAnotherWithSiblings() {
  return (
    <BackofficeTabHeader
      trail={[{ label: "Agents", to: "#agents", icon: "agents" }]}
      items={[
        {
          id: "bookkeeper",
          icon: null,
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
        },
      ]}
      ariaLabel="Breadcrumb"
      trailing={null}
      options={null}
    />
  );
}

export function DeepTrail() {
  return (
    <BackofficeTabHeader
      trail={[
        { label: "Computers", to: "#computers", icon: "monitor" },
        { label: "Sandboxes", to: "#sandboxes", icon: null },
      ]}
      items={[{ id: "sandbox-7f3a2c", label: "sandbox-7f3a2c", icon: null, siblings: null }]}
      ariaLabel="Breadcrumb"
      trailing={null}
      options={null}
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
    <BackofficeTabHeader
      key="subpage"
      trail={[{ label: "Agents", to: "#agents", icon: "agents" }]}
      items={[{ id: "bookkeeper", label: "Bookkeeper", icon: null, siblings: null }]}
      ariaLabel="Breadcrumb"
      trailing={null}
      options={null}
    />
  ) : (
    <BackofficeTabHeader
      key="overview"
      trail={[]}
      items={[{ id: "agents", label: "Agents", icon: null, siblings: null }]}
      ariaLabel="Breadcrumb"
      trailing={null}
      options={null}
    />
  );
}

const DEEP_STEPS = [
  { key: "computers", trail: [], label: "Computers" },
  {
    key: "sandboxes",
    trail: [{ label: "Computers", to: "#computers", icon: "monitor" }],
    label: "Sandboxes",
  },
  {
    key: "sandbox",
    trail: [
      { label: "Computers", to: "#computers", icon: "monitor" },
      { label: "Sandboxes", to: "#sandboxes", icon: null },
    ],
    label: "sandbox-7f3a2c",
  },
] as const;

/** Goes two levels down a deep trail and back up, a level at a time, as navigating does. */
export function DeepOpeningAndReturning() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      setTick((current) => current + 1);
    }, 2000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  // 0, 1, 2, 1, 0, 1, …: down to the sandbox and back up to Computers.
  const level = [0, 1, 2, 1][tick % 4];
  const step = DEEP_STEPS[level];
  return (
    <BackofficeTabHeader
      key={step.key}
      trail={step.trail}
      items={[{ id: step.key, label: step.label, icon: null, siblings: null }]}
      ariaLabel="Breadcrumb"
      trailing={null}
      options={null}
    />
  );
}
