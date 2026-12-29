import type { ComponentProps, CSSProperties } from "react";

import { AgentFace } from "./agent-face";

// How vivid each hue around the wheel can be without turning muddy, tuned by eye at these hues,
// from coral round to coral again; the hues between follow the line from one to the next.
// Assistants wear the agents' pinks and violets too: their round face sets them apart.
const VIVID = [
  { hue: 35, lightness: 0.7, chroma: 0.17 },
  { hue: 60, lightness: 0.75, chroma: 0.17 },
  { hue: 80, lightness: 0.8, chroma: 0.16 },
  { hue: 100, lightness: 0.87, chroma: 0.17 },
  { hue: 130, lightness: 0.8, chroma: 0.2 },
  { hue: 152, lightness: 0.68, chroma: 0.17 },
  { hue: 185, lightness: 0.7, chroma: 0.12 },
  { hue: 215, lightness: 0.78, chroma: 0.13 },
  { hue: 240, lightness: 0.7, chroma: 0.15 },
  { hue: 262, lightness: 0.58, chroma: 0.2 },
  { hue: 285, lightness: 0.58, chroma: 0.21 },
  { hue: 305, lightness: 0.6, chroma: 0.23 },
  { hue: 328, lightness: 0.65, chroma: 0.24 },
  { hue: 352, lightness: 0.66, chroma: 0.21 },
  { hue: 375, lightness: 0.64, chroma: 0.2 },
  { hue: 395, lightness: 0.7, chroma: 0.17 },
] as const;

// Twelve degrees apart, all the way round.
const HUES = 30;
// Step k of the golden ratio around a circle lands in the widest gap the steps before it left, so
// visiting the hues in the order of those landings spreads each run of them out. Ranking the
// landings rather than rounding them gives every hue exactly once.
const GOLDEN_LANDINGS = Array.from({ length: HUES }, (_, step) => (step * 0.618_033_988_75) % 1);
const SPREAD = GOLDEN_LANDINGS.map(
  (landing) => GOLDEN_LANDINGS.filter((other) => other < landing).length,
);
// Each hue comes vivid and richer, as changes to its vivid lightness and chroma: only ever darker,
// as a face lighter than vivid washes out and reads as see-through.
const TONES = [
  { lightness: 0, chroma: 0 },
  { lightness: -0.1, chroma: 0.01 },
] as const;
// The lightest a swirl's variant gets, past which it turns white.
const MAX_VARIANT_LIGHTNESS = 0.92;

/** The one color an assistant wears; its swirl turns to a lighter variant of it. */
export type AssistantTint = { lightness: number; chroma: number; hue: number };

// Every tint, in the order people get them: the vivid hues first, then the richer ones, and within
// each the hues in an order that keeps each far from the ones just before
// it, so a small team gets the boldest colors and never two alike.
const TINTS: readonly AssistantTint[] = TONES.flatMap((tone) =>
  Array.from({ length: HUES }, (_, step) => {
    const vivid = vividAt(spreadHue(step));
    return {
      lightness: vivid.lightness + tone.lightness,
      chroma: vivid.chroma + tone.chroma,
      hue: vivid.hue % 360,
    };
  }),
);

/**
 * The tint the person's ID always picks, on every device, with nothing to store. Two people may
 * get the same one, as any two of 60 can.
 */
export function assistantTintFromId(id: string): AssistantTint {
  return TINTS[idHash(id) % TINTS.length];
}

/**
 * The tint of the person who joined `position`th, counting from 0: the tints in turn, so no two
 * people in a team share one until it has more than 60.
 */
export function assistantTintInOrder(position: number): AssistantTint {
  return TINTS[position % TINTS.length];
}

/**
 * The tint an assistant wears: in the app, on the website, and in previews of the app. The vivid
 * violet, the tint nearest the mark's own violet.
 */
export const DEFAULT_ASSISTANT_TINT = assistantTintInOrder(6);

/** Every tint, for showing them side by side. */
export const ASSISTANT_TINTS = TINTS;

/**
 * The two colors a tint's face swirls between, as CSS: the tint itself, and a variant a little
 * lighter and a few degrees on.
 */
export function assistantTintColors({ lightness, chroma, hue }: AssistantTint): {
  primary: string;
  variant: string;
} {
  return {
    primary: `oklch(${lightness} ${chroma} ${hue})`,
    variant: `oklch(${Math.min(lightness + 0.08, MAX_VARIANT_LIGHTNESS)} ${chroma - 0.02} ${hue + 12})`,
  };
}

/**
 * A tint as a quieter stand-in for its person, where they show as a tile rather than a face: the
 * face's lighter variant, half see-through, for the background, and for the text or icon on it the
 * tint leaning toward the text colour, as some tints are too light to draw on and the text colour
 * keeps it legible in both themes.
 */
export function assistantTintLighterColors(tint: AssistantTint): {
  background: string;
  foreground: string;
} {
  const { primary, variant } = assistantTintColors(tint);
  return {
    background: `color-mix(in oklab, ${variant} 45%, transparent)`,
    foreground: `color-mix(in oklab, ${primary} 55%, var(--foreground))`,
  };
}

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

/**
 * FNV-1a, then MurmurHash3's finalizer, so short IDs and IDs that differ only near their end
 * still spread evenly.
 */
function idHash(id: string): number {
  let hash = 0x811c9dc5;
  for (const character of id) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193) >>> 0;
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

/**
 * The `step`th of the HUES hues round the wheel from coral, in the spread-out order, counting past
 * 360° so it stays within the tuned hues.
 */
function spreadHue(step: number): number {
  return VIVID[0].hue + (SPREAD[step] * 360) / HUES;
}

/** The vivid lightness and chroma at `hue`, on the line between the tuned hues around it. */
function vividAt(hue: number): AssistantTint {
  const after = VIVID.findIndex((anchor) => anchor.hue >= hue);
  const high = VIVID[after];
  if (high.hue === hue || after === 0) {
    return high;
  }
  const low = VIVID[after - 1];
  const share = (hue - low.hue) / (high.hue - low.hue);
  return {
    hue,
    lightness: low.lightness + (high.lightness - low.lightness) * share,
    chroma: low.chroma + (high.chroma - low.chroma) * share,
  };
}
