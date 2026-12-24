import { type CSSProperties, useEffect, useRef } from "react";

import { prefersReducedMotion } from "../controls/appearance-preferences";
import { assistantTintColors, DEFAULT_ASSISTANT_TINT } from "./assistant-face";
import { FoldedHat, isChristmas } from "./christmas";

// How near the pointer must come before the eyes follow it, in pixels, and how far they move, as a
// share of the face's width.
const LOOK_RADIUS = 200;
const LOOK_REACH = 0.09;

// The top bar's face matches the workspace tile; a message's sits beside its author's name; the
// landing hero's peeled corner shows a larger one, and the LinkedIn banner's chat input a larger one
// still. The docs introduce the assistant beside its text with the largest. A menu option's or a
// tab's is as small as the workspace tile an option shows. A catalog card's is as large as the tile
// an integration's logo sits in: size-10, in the theme's spacing unit.
// Each size's eyes, as a share of the size they are drawn at: at the smallest sizes eyes in
// proportion read as too big for the face, so they are slightly smaller there.
const SIZES = {
  option: { size: "16px", eyes: 0.85 },
  bar: { size: "28px", eyes: 0.85 },
  message: { size: "20px", eyes: 0.85 },
  catalog: { size: "calc(var(--spacing) * 10)", eyes: 1 },
  peel: { size: "40px", eyes: 1 },
  banner: { size: "44px", eyes: 1 },
  docs: { size: "64px", eyes: 1 },
} as const;

/**
 * How the face moves (components.css). A lively face swirls, blinks, smiles in a hovered control
 * and follows the pointer; a thinking one swirls fast and glances from side to side instead, as a
 * message's face does while its turn loads, or an agent's while it answers; a resting one, an
 * agent someone stopped, holds still, greyed, with its eyes closed.
 */
type AgentFaceMotion = "lively" | "thinking" | "resting";

// Every lively face shares one pointer listener and one frame, so a long chat of faces measures
// them all before moving any eyes, instead of forcing a layout per face. Only the faces within
// LOOK_RADIUS of the viewport are measured: the rest, such as messages scrolled far away or the
// phone tab bar's face on desktop, cannot have the pointer near them.
const livelyFaces = new Set<HTMLElement>();
const nearViewFaces = new Set<HTMLElement>();
const writtenLooks = new Map<HTMLElement, string>();
let nearView: IntersectionObserver | null = null;
let pointer = { x: 0, y: 0 };
let frame = 0;

/**
 * The agent's face: a rounded square swirling in the violet the website's assistant wears
 * (DEFAULT_ASSISTANT_TINT), with two white eyes, moving as `motion` says. At Christmas it carries a hat, which only a person's assistant
 * (AssistantFace) shows. Decorative: the control or name beside it says who it is.
 */
export function AgentFace({ size, motion }: { size: keyof typeof SIZES; motion: AgentFaceMotion }) {
  const faceRef = useRef<HTMLSpanElement>(null);
  // Read at render: this module and assistant-face.tsx import each other.
  const agentColors = assistantTintColors(DEFAULT_ASSISTANT_TINT);

  useEffect(() => {
    const face = faceRef.current;
    if (face === null || motion !== "lively") {
      return undefined;
    }
    if (livelyFaces.size === 0) {
      window.addEventListener("pointermove", onPointerMove, { passive: true });
    }
    livelyFaces.add(face);
    const observer = nearViewObserver();
    observer.observe(face);
    return () => {
      livelyFaces.delete(face);
      nearViewFaces.delete(face);
      observer.unobserve(face);
      // A face that stops following the pointer looks ahead again.
      writtenLooks.delete(face);
      face.style.removeProperty("--bo-agent-face-look-x");
      face.style.removeProperty("--bo-agent-face-look-y");
      if (livelyFaces.size === 0) {
        window.removeEventListener("pointermove", onPointerMove);
        cancelAnimationFrame(frame);
        observer.disconnect();
        nearView = null;
      }
    };
  }, [motion]);

  return (
    <span
      ref={faceRef}
      aria-hidden="true"
      className="bo-agent-face"
      data-motion={motion}
      style={
        {
          "--bo-agent-face-size": SIZES[size].size,
          "--bo-agent-face-eyes": SIZES[size].eyes,
          // An assistant's own colors, set around it (AssistantFace), take the place of these.
          "--bo-agent-face-primary": agentColors.primary,
          "--bo-agent-face-variant": agentColors.variant,
        } as CSSProperties
      }
    >
      <span className="bo-agent-face-skin" />
      <span className="bo-agent-face-eye bo-agent-face-eye-left" />
      <span className="bo-agent-face-eye bo-agent-face-eye-right" />
      {/* Read at render rather than from the server, since faces appear across every app. A page
        rendered in the last moments of Christmas may hydrate without the hat; React then redraws
        it bare, which is what the visitor should see anyway. */}
      {isChristmas(Date.now()) && <FoldedHat className="bo-agent-face-hat" />}
    </span>
  );
}

function nearViewObserver() {
  nearView ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const face = entry.target as HTMLElement;
        if (entry.isIntersecting) {
          nearViewFaces.add(face);
        } else {
          nearViewFaces.delete(face);
          look(face, 0, 0);
        }
      }
    },
    { rootMargin: `${LOOK_RADIUS}px` },
  );
  return nearView;
}

function onPointerMove(event: PointerEvent) {
  // Touch has no pointer hovering near a face to look at. With reduced motion the eyes stay ahead
  // (components.css), so there is nothing to measure.
  if (event.pointerType !== "mouse" || prefersReducedMotion()) {
    return;
  }
  pointer = { x: event.clientX, y: event.clientY };
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(lookAtPointer);
}

/** Turns each face's eyes toward the pointer while it is within LOOK_RADIUS; beyond, they look ahead. */
function lookAtPointer() {
  const looks = [...nearViewFaces].map((face) => {
    const rect = face.getBoundingClientRect();
    const dx = pointer.x - (rect.left + rect.width / 2);
    const dy = pointer.y - (rect.top + rect.height / 2);
    const distance = Math.hypot(dx, dy);
    // Over the face itself the eyes move less than their reach, so they don't snap across it.
    const scale =
      distance > LOOK_RADIUS || distance === 0
        ? 0
        : Math.min(distance, LOOK_REACH * rect.width) / distance;
    return { face, x: dx * scale, y: dy * scale };
  });
  for (const { face, x, y } of looks) {
    look(face, x, y);
  }
}

/** Points the face's eyes, skipping the style write when they already point there. */
function look(face: HTMLElement, x: number, y: number) {
  const written = `${x} ${y}`;
  if (writtenLooks.get(face) === written) {
    return;
  }
  writtenLooks.set(face, written);
  face.style.setProperty("--bo-agent-face-look-x", `${x}px`);
  face.style.setProperty("--bo-agent-face-look-y", `${y}px`);
}
