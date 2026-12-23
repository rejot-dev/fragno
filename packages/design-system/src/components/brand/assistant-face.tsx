import type { ComponentProps, CSSProperties } from "react";

import { AgentFace } from "./agent-face";
import { assistantTintColors, type AssistantTint } from "./assistant-tint";

/**
 * A person's assistant: the agent face, round like a person's avatar rather than square like the
 * workspace's agents, and swirling in the person's `tint`. Every person has exactly one assistant,
 * so the face says whose it is; the control or name beside it says so in words.
 */
export function AssistantFace({
  tint,
  size,
  motion,
}: {
  tint: AssistantTint;
  size: ComponentProps<typeof AgentFace>["size"];
  motion: ComponentProps<typeof AgentFace>["motion"];
}) {
  // Set here, the face's colors tint this face only: from the color to a variant a little lighter
  // and a few degrees on.
  const { primary, variant } = assistantTintColors(tint);
  const style = {
    "--bo-assistant-face-primary": primary,
    "--bo-assistant-face-variant": variant,
  } as CSSProperties;
  return (
    <span className="bo-assistant-face" style={style}>
      <AgentFace size={size} motion={motion} />
    </span>
  );
}
