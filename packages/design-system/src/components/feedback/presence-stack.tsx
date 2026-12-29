import type { CSSProperties, ReactNode } from "react";

import { assistantTintLighterColors, type AssistantTint } from "../brand/assistant-face";
import { Tooltip, TooltipGroup } from "../overlays/tooltip";

export type PresencePerson = {
  /** A stable identity. */
  id: string;
  /** Their assistant's tint, which their tile wears lighter. */
  tint: AssistantTint;
  initials: string;
  name: string;
  email: string;
  /** What they are doing, such as where they are and how recently they were active. */
  activity: string;
};

const VISIBLE_PEOPLE = 3;
// A short delay lets the pointer move along the stack without waiting at every tile.
const TOOLTIP_DELAY_MS = 150;

const tileClassName =
  "flex size-7 cursor-default items-center justify-center rounded-[6px] text-[11px] font-semibold ring-2 ring-[color:var(--bo-bg)] outline-none focus-visible:ring-[color:var(--bo-accent)]";

function PersonDetails({ person }: { person: PresencePerson }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate font-semibold text-[var(--bo-fg)]">{person.name}</span>
      <span className="truncate text-[var(--bo-muted)]">{person.email}</span>
      <span className="truncate text-[var(--bo-muted-2)]">{person.activity}</span>
    </span>
  );
}

function PresenceTile({
  label,
  className,
  style,
  tooltip,
  children,
}: {
  label: string;
  className: string;
  style?: CSSProperties;
  tooltip: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="-ml-space-050 flex first:ml-0">
      <Tooltip content={tooltip} side="bottom" delay={TOOLTIP_DELAY_MS}>
        <button type="button" aria-label={label} style={style} className={className}>
          {children}
        </button>
      </Tooltip>
    </li>
  );
}

// The tiles overlap, so the see-through lighter tint is laid over the top bar's background to keep
// the tile beneath from showing through.
function presenceTileStyle(tint: AssistantTint): CSSProperties {
  const { background, foreground } = assistantTintLighterColors(tint);
  return {
    backgroundColor: "var(--bo-top-bar-bg)",
    backgroundImage: `linear-gradient(${background}, ${background})`,
    color: foreground,
  };
}

function personLabel(person: PresencePerson) {
  return `${person.name} (${person.email}), ${person.activity}`;
}

/**
 * Overlapping tiles for the people who are around; those beyond the first few collapse into a
 * count. Hovering or focusing a tile shows who it stands for.
 */
export function PresenceStack({ people }: { people: readonly PresencePerson[] }) {
  if (people.length === 0) {
    return null;
  }
  const visible = people.slice(0, VISIBLE_PEOPLE);
  const hidden = people.slice(VISIBLE_PEOPLE);

  return (
    <TooltipGroup>
      <ul
        aria-label={`${people.length} ${people.length === 1 ? "person" : "people"} active`}
        className="flex items-center"
      >
        {visible.map((person) => (
          <PresenceTile
            key={person.id}
            label={personLabel(person)}
            style={presenceTileStyle(person.tint)}
            className={tileClassName}
            tooltip={<PersonDetails person={person} />}
          >
            {person.initials}
          </PresenceTile>
        ))}
        {hidden.length > 0 ? (
          <PresenceTile
            label={hidden.map(personLabel).join("; ")}
            className={`${tileClassName} bg-[var(--bo-panel-2)] text-[var(--bo-muted)]`}
            tooltip={
              <span className="flex flex-col gap-space-100">
                {hidden.map((person) => (
                  <PersonDetails key={person.id} person={person} />
                ))}
              </span>
            }
          >
            +{hidden.length}
          </PresenceTile>
        ) : null}
      </ul>
    </TooltipGroup>
  );
}
