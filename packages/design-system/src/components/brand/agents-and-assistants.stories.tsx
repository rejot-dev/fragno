import type { ReactNode } from "react";

import { Icon, type IconName } from "../icon";
import { AgentFace } from "./agent-face";
import { AgentsIcon } from "./agents-icon";
import { AssistantFace } from "./assistant-face";
import {
  ASSISTANT_TINTS,
  assistantTintColors,
  assistantTintFromId,
  assistantTintInOrder,
  type AssistantTint,
} from "./assistant-tint";

// A proposal: no stable mark until the app follows it.
export default { title: "Brand/Agents and assistants" };

const PEOPLE = [
  { id: "maya", name: "Maya" },
  { id: "joris", name: "Joris" },
  { id: "sanne", name: "Sanne" },
  { id: "omar", name: "Omar" },
] as const;

const AGENTS = [
  { name: "Bookkeeper", task: "Books invoices from the inbox" },
  { name: "Sales", task: "Follows up on quotes" },
  { name: "Writer", task: "Drafts the weekly update" },
] as const;

const FACE_SIZES = ["message", "bar", "peel", "docs"] as const;

/** The proposal on one page: what tells an assistant from an agent, and why. */
export function Proposal() {
  return (
    <div className="flex max-w-3xl flex-col gap-space-600 px-page py-section">
      <header>
        <h2 className="font-heading text-3xl font-medium tracking-[-0.02em]">
          Agents and assistants
        </h2>
        <p className="mt-stack text-base leading-7 text-pretty text-[var(--bo-muted)]">
          Every person has exactly one assistant, which works for them in every workspace. A
          workspace can have many agents, each doing a job. Both wear the agent face, so anything AI
          looks like itself. Its shape, its colors, and where it lives tell the two apart.
        </p>
      </header>

      <Principle
        title="Shape says whose it is"
        body="An assistant is round, like the avatar of the person it works for. An agent is square, like the apps and tools a workspace holds. Shape holds at 16px, in monochrome, and without telling colors apart."
      >
        <SizesGrid />
      </Principle>

      <Principle
        title="Color says who it belongs to"
        body="An assistant swirls in its person's colors, the same ones everywhere, so an administrator looking into Maya's workspace sees Maya's assistant, not their own. Agents all wear one violet, the one the website's assistant wears: they belong to the workspace, and their names tell them apart."
      >
        <div className="flex flex-col gap-space-400">
          <AssistantsByPerson />
          <TwentyAssistants />
        </div>
      </Principle>

      <Principle
        title="Where it lives says how many there are"
        body="The assistant is not a section to browse: it is the one button that opens its drawer, in every workspace, named for its person. Agents are a section in the sidebar, and its icon shows more than one. A person's assistant leads the list of agents, set apart from them."
      >
        <div className="flex flex-col gap-space-300">
          <TopBarButton />
          <SidebarIcons />
          <Roster />
        </div>
      </Principle>
    </div>
  );
}

/** Each size the face comes in, the assistant beside an agent. */
export function Sizes() {
  return (
    <div className="p-card">
      <SizesGrid />
    </div>
  );
}

/** One assistant per person, each in its person's colors; agents keep the mark's. */
export function ByPerson() {
  return (
    <div className="p-card">
      <AssistantsByPerson />
    </div>
  );
}

/** Twenty people's assistants, as a larger team would see them: with six tints, some repeat. */
export function TwentyPeople() {
  return (
    <div className="p-card">
      <TwentyAssistants />
    </div>
  );
}

const TONE_NAMES = ["Vivid", "Rich"] as const;

/**
 * Every combination an assistant can wear, in the order people get them: thirty hues vivid, then
 * richer. Each is one color, its primary, swirling to a lighter variant of it.
 */
export function AllVariants() {
  const perTone = ASSISTANT_TINTS.length / TONE_NAMES.length;
  return (
    <div className="flex flex-col gap-space-400 p-card">
      <p className="text-sm text-[var(--bo-muted)]">
        {ASSISTANT_TINTS.length} combinations: each a primary color swirling to a lighter variant of
        it. Numbered in the order people get them.
      </p>
      {TONE_NAMES.map((tone, toneIndex) => (
        <section key={tone} className="flex flex-col gap-space-150">
          <h3 className="text-sm font-semibold text-[var(--bo-fg)]">{tone}</h3>
          <ol className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-space-150">
            {ASSISTANT_TINTS.slice(toneIndex * perTone, (toneIndex + 1) * perTone).map(
              (tint, index) => {
                const position = toneIndex * perTone + index;
                const { primary, variant } = assistantTintColors(tint);
                return (
                  <li
                    // Positions are the tints' identity: the list never changes order.
                    key={position}
                    className="flex items-center gap-space-150 rounded-[6px] border border-[color:var(--bo-border)] p-space-100"
                  >
                    <AssistantFace tint={tint} size="bar" motion="lively" />
                    <span className="flex flex-col gap-space-050">
                      <span className="text-xs font-semibold text-[var(--bo-fg)]">
                        #{position + 1} · hue {Math.round(tint.hue)}°
                      </span>
                      <span className="flex items-center gap-space-050">
                        <Swatch color={primary} label="Primary" />
                        <Swatch color={variant} label="Variant" />
                      </span>
                    </span>
                  </li>
                );
              },
            )}
          </ol>
        </section>
      ))}
    </div>
  );
}

function Swatch({ color, label }: { color: string; label: string }) {
  return (
    <span
      title={`${label}: ${color}`}
      className="size-4 rounded-[3px] border border-[color:var(--bo-border)]"
      style={{ background: color }}
    />
  );
}

/** The top bar's button opens the person's assistant, in every workspace. */
export function InTheTopBar() {
  return (
    <div className="p-card">
      <TopBarButton />
    </div>
  );
}

/** The Agents section's icon among the sidebar's, against the one it replaced. */
export function SidebarIcon() {
  return (
    <div className="p-card">
      <SidebarIcons />
    </div>
  );
}

/** The person's assistant leads the workspace's agents, set apart from them. */
export function AgentsList() {
  return (
    <div className="max-w-md p-card">
      <Roster />
    </div>
  );
}

function Principle({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children: ReactNode;
}) {
  return (
    <section>
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="mt-space-100 text-base leading-7 text-pretty text-[var(--bo-muted)]">{body}</p>
      <div className="mt-heading border border-[color:var(--bo-border)] p-card">{children}</div>
    </section>
  );
}

function SizesGrid() {
  return (
    <div className="grid grid-cols-[auto_repeat(4,auto)] items-center justify-start gap-x-space-400 gap-y-space-200">
      <span />
      {FACE_SIZES.map((size) => (
        <span key={size} className="text-xs text-[var(--bo-muted)]">
          {size}
        </span>
      ))}
      <span className="text-sm font-medium">Maya&apos;s assistant</span>
      {FACE_SIZES.map((size) => (
        <AssistantFace key={size} tint={assistantTintInOrder(0)} size={size} motion="lively" />
      ))}
      <span className="text-sm font-medium">An agent</span>
      {FACE_SIZES.map((size) => (
        <AgentFace key={size} size={size} motion="lively" />
      ))}
    </div>
  );
}

function AssistantsByPerson() {
  return (
    <div className="flex flex-col gap-space-300">
      <div className="flex flex-wrap gap-space-400">
        {PEOPLE.map((person, position) => (
          <span key={person.id} className="flex items-center gap-space-100 text-sm">
            <AssistantFace tint={assistantTintInOrder(position)} size="bar" motion="lively" />
            {person.name}&apos;s assistant
          </span>
        ))}
      </div>
      <div className="flex flex-wrap gap-space-400">
        {AGENTS.map((agent) => (
          <span key={agent.name} className="flex items-center gap-space-100 text-sm">
            <AgentFace size="bar" motion="lively" />
            {agent.name}
          </span>
        ))}
      </div>
    </div>
  );
}

// Each name stands in for the person's ID, which picks their assistant's tint.
const TEAM = [
  "Ada",
  "Bram",
  "Chloé",
  "Daan",
  "Eva",
  "Fatima",
  "Gijs",
  "Hana",
  "Ivo",
  "Julia",
  "Kofi",
  "Lotte",
  "Mehmet",
  "Noor",
  "Olaf",
  "Priya",
  "Quinten",
  "Rosa",
  "Sem",
  "Tess",
] as const;

function TwentyAssistants() {
  return (
    <div className="flex flex-col gap-space-400">
      <TeamTints
        title="Picked from each person's ID"
        description="Nothing to store, the same everywhere, but people often look alike."
        tintOf={(name) => assistantTintFromId(name.toLowerCase())}
      />
      <TeamTints
        title="Given in the order people joined the team"
        description="Stored per person; each new member gets the tint least like those before."
        tintOf={(_name, position) => assistantTintInOrder(position)}
      />
    </div>
  );
}

function TeamTints({
  title,
  description,
  tintOf,
}: {
  title: string;
  description: string;
  tintOf: (name: string, position: number) => AssistantTint;
}) {
  return (
    <figure className="flex flex-col gap-space-150">
      <figcaption>
        <span className="text-sm font-semibold">{title}</span>
        <span className="block text-xs text-[var(--bo-muted)]">{description}</span>
      </figcaption>
      <ul className="grid grid-cols-2 gap-x-space-300 gap-y-space-150 sm:grid-cols-4">
        {TEAM.map((name, position) => (
          <li key={name} className="flex items-center gap-space-100 text-sm">
            <AssistantFace tint={tintOf(name, position)} size="bar" motion="lively" />
            {name}
          </li>
        ))}
      </ul>
    </figure>
  );
}

function TopBarButton() {
  return (
    <div className="flex items-center gap-space-200">
      <button
        type="button"
        aria-label="Open Maya's assistant"
        className="flex h-16 w-16 cursor-pointer items-center justify-center border border-[color:var(--bo-border)] hover:bg-[var(--bo-panel-2)]"
      >
        <AssistantFace tint={assistantTintInOrder(0)} size="bar" motion="lively" />
      </button>
      <p className="text-sm text-[var(--bo-muted)]">
        The same button, face, and name in every workspace: &ldquo;Maya&apos;s assistant&rdquo;,
        never &ldquo;Agent&rdquo;.
      </p>
    </div>
  );
}

function SidebarIcons() {
  return (
    <div className="grid grid-cols-2 gap-cards">
      <SidebarRow caption="Before" icon={<FeatherGlyph name="message-square" />} />
      <SidebarRow
        caption="Now"
        icon={<AgentsIcon className="size-4 text-[var(--bo-muted)]" strokeWidth={1.75} />}
      />
    </div>
  );
}

function SidebarRow({ caption, icon }: { caption: string; icon: ReactNode }) {
  return (
    <figure className="flex flex-col gap-space-100">
      <figcaption className="text-xs text-[var(--bo-muted)]">{caption}</figcaption>
      <div className="flex flex-col border border-[color:var(--bo-border)] bg-[color:var(--bo-sidebar-bg)] p-space-100 text-sm">
        <SidebarLine icon={<FeatherGlyph name="grid" />} label="Dashboard" />
        <SidebarLine icon={<FeatherGlyph name="git-branch" />} label="Workflows" />
        <SidebarLine icon={icon} label="Agents" />
        <SidebarLine icon={<FeatherGlyph name="message-circle" />} label="Feedback" />
      </div>
    </figure>
  );
}

function SidebarLine({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <span className="flex items-center gap-space-050">
      <span className="flex size-8 shrink-0 items-center justify-center">{icon}</span>
      {label}
    </span>
  );
}

function FeatherGlyph({ name }: { name: IconName }) {
  return <Icon name={name} className="size-4 text-[var(--bo-muted)]" strokeWidth={1.75} />;
}

function Roster() {
  return (
    <ul className="flex flex-col divide-y divide-[color:var(--bo-border)] border border-[color:var(--bo-border)]">
      <li className="flex items-center gap-space-150 bg-[var(--bo-panel-2)] p-space-150">
        <AssistantFace tint={assistantTintInOrder(0)} size="bar" motion="lively" />
        <span className="flex flex-col">
          <span className="text-sm font-semibold">Your assistant</span>
          <span className="text-xs text-[var(--bo-muted)]">Works for you in every workspace</span>
        </span>
      </li>
      {AGENTS.map((agent) => (
        <li key={agent.name} className="flex items-center gap-space-150 p-space-150">
          <AgentFace size="bar" motion="lively" />
          <span className="flex flex-col">
            <span className="text-sm font-semibold">{agent.name}</span>
            <span className="text-xs text-[var(--bo-muted)]">{agent.task}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
