import type { ReactNode } from "react";

import { Icon, type IconName } from "../icon";
import { AgentsIcon } from "./agents-icon";
import { IntegrationsIcon } from "./integrations-icon";

// Why Integrations wears a plug (IntegrationsIcon), beside the icons it was chosen over.
export default { title: "Brand/Integrations icon" };

type Candidate = {
  name: string;
  verdict: "before" | "now" | "alternative";
  why: string;
  glyph: (props: GlyphProps) => ReactNode;
};

type GlyphProps = { className: string; strokeWidth: number };

const CANDIDATES: readonly Candidate[] = [
  {
    name: "Link",
    verdict: "before",
    why: "Feather's chain. It reads as a URL or as copying a link, and the app already uses it for links, so it says little about tools you connected.",
    glyph: (props) => <FeatherIcon name="link" {...props} />,
  },
  {
    name: "Plug",
    verdict: "now",
    why: "A tool you plug in, as connecting one is. It cannot be taken for a link, sharing, or a workflow. A few strokes, so it holds at 16px.",
    glyph: (props) => <IntegrationsIcon {...props} />,
  },
  {
    name: "Puzzle piece",
    verdict: "alternative",
    why: "Apps that fit into Leyway. Busier at 16px, and elsewhere it often means extensions or add-ons.",
    glyph: (props) => <PuzzleIcon {...props} />,
  },
  {
    name: "Blocks",
    verdict: "alternative",
    why: "Apps as tiles, one clicking into place. Reads as adding apps, but sits close to the Dashboard's grid.",
    glyph: (props) => <BlocksIcon {...props} />,
  },
  {
    name: "Share",
    verdict: "alternative",
    why: "Feather's connected nodes: no drawing needed, but most people read it as sharing.",
    glyph: (props) => <FeatherIcon name="share-2" {...props} />,
  },
];

/** The candidates side by side: large, then in the sidebar beside the icons around it. */
export function Proposal() {
  return (
    <div className="flex max-w-5xl flex-col gap-space-600 px-page py-section">
      <header>
        <h2 className="font-heading text-3xl font-medium tracking-[-0.02em]">Integrations icon</h2>
        <p className="mt-stack max-w-3xl text-base leading-7 text-pretty text-[var(--bo-muted)]">
          Integrations are the tools a workspace connects to Leyway. The sidebar showed them with
          Feather&apos;s chain, which reads as a link; a plug says what the page holds. Like the
          Agents icon, it is drawn on Feather&apos;s 24px grid with its round stroke, so it sits
          among the Feather icons around it.
        </p>
      </header>
      <ul className="grid gap-cards sm:grid-cols-2 lg:grid-cols-3">
        {CANDIDATES.map((candidate) => (
          <CandidateCard key={candidate.name} candidate={candidate} />
        ))}
      </ul>
    </div>
  );
}

/** The plug at the sizes the app draws icons at. */
export function PlugSizes() {
  return (
    <div className="flex items-end gap-space-400 p-card text-[var(--bo-fg)]">
      {(["size-3.5", "size-4", "size-5", "size-8", "size-12"] as const).map((size) => (
        <IntegrationsIcon key={size} className={size} strokeWidth={1.75} />
      ))}
    </div>
  );
}

function CandidateCard({ candidate }: { candidate: Candidate }) {
  const Glyph = candidate.glyph;
  return (
    <li
      className={`flex flex-col gap-space-200 rounded-lg border p-card ${
        candidate.verdict === "now"
          ? "border-[color:var(--bo-accent)]"
          : "border-[color:var(--bo-border)]"
      }`}
    >
      <div className="flex items-center justify-between gap-gutter">
        <h3 className="text-sm font-semibold">{candidate.name}</h3>
        <span className="text-xs text-[var(--bo-muted)]">{VERDICT_LABELS[candidate.verdict]}</span>
      </div>
      <div className="flex h-24 items-center justify-center rounded-md bg-[var(--bo-panel-2)] text-[var(--bo-fg)]">
        <Glyph className="size-12" strokeWidth={1.5} />
      </div>
      <Sidebar integrations={<Glyph className="size-4" strokeWidth={1.75} />} />
      <p className="text-sm leading-6 text-pretty text-[var(--bo-muted)]">{candidate.why}</p>
    </li>
  );
}

const VERDICT_LABELS = { before: "Before", now: "Now", alternative: "Alternative" } as const;

/** The sidebar's entries in the app's order, Integrations selected. */
function Sidebar({ integrations }: { integrations: ReactNode }) {
  return (
    <div className="flex flex-col border border-[color:var(--bo-border)] bg-[color:var(--bo-sidebar-bg)] p-space-100 text-sm">
      <SidebarLine
        icon={<FeatherIcon name="grid" {...SIDEBAR_GLYPH} />}
        label="Dashboard"
        selected={false}
      />
      <SidebarLine icon={integrations} label="Integrations" selected={true} />
      <SidebarLine icon={<AgentsIcon {...SIDEBAR_GLYPH} />} label="Agents" selected={false} />
      <SidebarLine
        icon={<FeatherIcon name="layers" {...SIDEBAR_GLYPH} />}
        label="Artifacts"
        selected={false}
      />
      <SidebarLine
        icon={<FeatherIcon name="git-branch" {...SIDEBAR_GLYPH} />}
        label="Workflows"
        selected={false}
      />
      <SidebarLine
        icon={<FeatherIcon name="shopping-bag" {...SIDEBAR_GLYPH} />}
        label="Marketplace"
        selected={false}
      />
    </div>
  );
}

const SIDEBAR_GLYPH = { className: "size-4", strokeWidth: 1.75 } as const;

function SidebarLine({
  icon,
  label,
  selected,
}: {
  icon: ReactNode;
  label: string;
  selected: boolean;
}) {
  return (
    <span
      className={`flex items-center gap-space-050 rounded-[4px] ${
        selected
          ? "bg-[var(--bo-selected-bg)] font-medium text-[var(--bo-fg)]"
          : "text-[var(--bo-muted)]"
      }`}
    >
      <span className="flex size-8 shrink-0 items-center justify-center">{icon}</span>
      {label}
    </span>
  );
}

function FeatherIcon({ name, className, strokeWidth }: GlyphProps & { name: IconName }) {
  return <Icon name={name} className={className} strokeWidth={strokeWidth} />;
}

/** Feather's frame: 24px grid, current color, round caps and joins. */
function Glyph({ className, strokeWidth, children }: GlyphProps & { children: ReactNode }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/** A puzzle piece with a knob on its top and right sides. */
function PuzzleIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M4 6h4.5a2.5 2.5 0 0 1 5 0H18v4.5a2.5 2.5 0 0 1 0 5V20H4z" />
    </Glyph>
  );
}

/** Three tiles in place and a fourth, top right, clicking in. */
function BlocksIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <rect x="3" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14.5" y="1.5" width="7" height="7" rx="1.5" transform="rotate(12 18 5)" />
    </Glyph>
  );
}
