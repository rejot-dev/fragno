import { type ReactNode, useEffect, useRef, useState } from "react";

import { cn } from "../../cn";
import { prefersReducedMotion } from "../controls/appearance-preferences";

/**
 * Brings a part of the landing page in as it is first scrolled to: it fades in while moving a
 * short way into place from `from`, growing to size, or unrolling downwards, `delay` milliseconds
 * after it comes into view, so neighbours can follow one another. Kept slight on purpose: it should be noticed, not watched.
 *
 * The page renders it in place. Only once the browser finds it below the screen is it set back to
 * wait, so without scripts, with reduced motion, and where it is already in view on load, it simply
 * stands there.
 */
export type LandingRevealFrom = "below" | "left" | "right" | "pop" | "wipe";

// Where each entrance waits: a short way off to one side, a little small, or, for the wipe, cut
// away from the bottom up so it unrolls downwards. The wipe's cut reaches 2rem past the box on its
// other sides, and all round once it is in, so a shadow under the box is never trimmed.
const WAITING: Record<LandingRevealFrom, string> = {
  below: "translate-y-space-200 opacity-0",
  left: "-translate-x-space-300 opacity-0",
  right: "translate-x-space-300 opacity-0",
  pop: "scale-90 opacity-0",
  wipe: "opacity-0 [clip-path:inset(-2rem_-2rem_100%_-2rem)]",
};

export function LandingReveal({
  from,
  delay,
  className,
  children,
}: {
  from: LandingRevealFrom;
  delay: number;
  /** The wrapper's layout, such as filling its grid cell. */
  className: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"still" | "waiting" | "revealed">("still");
  useEffect(() => {
    const element = ref.current;
    if (
      element === null ||
      prefersReducedMotion() ||
      element.getBoundingClientRect().top < window.innerHeight
    ) {
      return undefined;
    }
    setState("waiting");
    // A little way into the screen rather than at its very edge, so the entrance is seen.
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setState("revealed");
          observer.disconnect();
        }
      },
      { rootMargin: "0px 0px -12% 0px" },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <div
      ref={ref}
      style={state === "revealed" ? { transitionDelay: `${delay}ms` } : undefined}
      className={cn(
        className,
        // Set back without a transition, which nobody would see below the screen, and brought in
        // with one.
        state === "waiting" && WAITING[from],
        state === "revealed" &&
          "transition-[opacity,translate,scale,clip-path] duration-500 ease-out",
        state === "revealed" && from === "wipe" && "duration-700 [clip-path:inset(-2rem)]",
      )}
    >
      {children}
    </div>
  );
}
