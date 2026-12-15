import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { cn } from "../../cn";

const CYCLING_WORD_MS = 2800;

/**
 * A word in a heading, cross-fading to the next every few seconds in the ring's colors: the old one
 * blurs out in place as the new one sharpens in, and the room they take eases to the new one's
 * width, so the rest of the line glides rather than jumps. The shown word sits in the text flow and
 * the others lie over it, so the line is set right before any script runs; once measured, the width
 * is fixed and transitions. Screen readers get `spoken`, every word at once, instead, since a
 * heading that keeps changing would be read again and again, and a copy of the heading gets that
 * sentence, since the drawn words cannot be selected.
 */
export function LandingCyclingWord({
  words,
  spoken,
}: {
  words: readonly string[];
  spoken: string;
}) {
  const [index, setIndex] = useState(0);
  const [width, setWidth] = useState<number | null>(null);
  const wordRefs = useRef<(HTMLSpanElement | null)[]>([]);
  useEffect(() => {
    const timer = setInterval(() => {
      setIndex((current) => (current + 1) % words.length);
    }, CYCLING_WORD_MS);
    return () => {
      clearInterval(timer);
    };
  }, [words.length]);
  // Measured before paint, so the width starts easing in the frame the words swap.
  useLayoutEffect(() => {
    setWidth(wordRefs.current[index]?.offsetWidth ?? null);
  }, [index]);
  return (
    <>
      <span className="sr-only">{spoken}</span>
      <span
        aria-hidden="true"
        className="relative inline-block transition-[width] duration-700 ease-[cubic-bezier(0.65,0,0.35,1)] select-none motion-reduce:transition-none"
        style={width === null ? undefined : { width }}
      >
        {words.map((word, wordIndex) => (
          <span
            key={word}
            ref={(element) => {
              wordRefs.current[wordIndex] = element;
            }}
            // The ink is a background clipped to the text, painted only inside the word's box,
            // which a heading's tight leading ends above a descender's tail (the g of
            // "beveiligen"). Padding reaches the box down to it; the margin takes the room back, so
            // the line stays put.
            className={cn(
              "bo-ring-ink -mb-space-200 inline-block pb-space-200 whitespace-nowrap transition-[opacity,filter] duration-700 ease-[cubic-bezier(0.65,0,0.35,1)] motion-reduce:transition-none",
              wordIndex === index
                ? "relative opacity-100 blur-0"
                : "absolute top-0 left-0 opacity-0 blur-[6px]",
            )}
          >
            {word}
          </span>
        ))}
      </span>
    </>
  );
}
