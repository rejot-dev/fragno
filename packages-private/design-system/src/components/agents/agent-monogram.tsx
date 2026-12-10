import { seededLogoColor } from "../seeded-color";

const SIZES = { card: "size-9 rounded-[8px] text-sm", header: "size-10 rounded-[8px] text-base" };

/**
 * An agent's initial on a tint of its own colour, so agents tell apart at a glance. The colour
 * follows `agentName`, which never changes, rather than the name people read.
 */
export function AgentMonogram({
  agentName,
  displayName,
  size,
}: {
  agentName: string;
  displayName: string;
  size: keyof typeof SIZES;
}) {
  const color = seededLogoColor(agentName);
  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: `color-mix(in srgb, ${color} 14%, transparent)`, color }}
      className={`flex shrink-0 items-center justify-center font-semibold ${SIZES[size]}`}
    >
      {displayName.slice(0, 1)}
    </span>
  );
}
