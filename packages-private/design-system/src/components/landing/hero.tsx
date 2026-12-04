import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { cn } from "../../cn";
import { LeywayMark } from "../brand/leyway-mark";
import { PillArrow, PillButtonLink, PillLabel } from "../controls/pill-button";
import { Icon, type IconName } from "../icon";
import { LandingDemo } from "./demo";

/** The homepage's opening: what Backoffice does, the two ways in, and the product doing it. */
export function LandingHero() {
  return (
    <section className="mx-auto w-full max-w-landing px-page pt-space-600 pb-space-800 lg:pt-space-800 lg:pb-space-1200">
      <h1 className="max-w-[1040px] text-[clamp(3.5rem,8.8vw,8.4rem)] leading-[0.88] font-[560] tracking-[-0.075em] text-balance">
        AI that shows
        <br />
        <span className="text-[var(--bo-muted-2)]">its work.</span>
      </h1>
      <p className="mt-space-400 max-w-2xl text-[clamp(0.95rem,1.4vw,1.1rem)] leading-7 text-pretty text-[var(--bo-muted)]">
        Describe how your business runs, and Leyway writes it as workflows you can read. They run
        the same way every time, ask before they act, and record every step.
      </p>
      <LandingCallsToAction className="mt-space-400" />
      <div className="mt-space-600 lg:mt-space-800">
        <LandingDemo />
      </div>
    </section>
  );
}

// What the closing promises about where the tools run, each a short fact rather than a feature.
// The EU's is its flag, which reads faster than any pin; the others are icons on the same tile.
type Assurance = { mark: { kind: "eu-flag" } | { kind: "icon"; icon: IconName }; text: string };
const ASSURANCES: readonly Assurance[] = [
  { mark: { kind: "eu-flag" }, text: "Hosted in the EU" },
  { mark: { kind: "icon", icon: "shield" }, text: "Built for security" },
  { mark: { kind: "icon", icon: "lock" }, text: "Only the access you approve" },
];

/** Closes the page on its point of view: agents need tools, and Leyway provides and hosts them. */
export function LandingClosing() {
  return (
    // The mark sits behind the text, oversized, in light grays a step apart on the band's #ececea:
    // a watermark, not a second logo. It stands on the band's bottom edge (the section is inset
    // from it by the band's `section` padding) and sinks 30% of its height below it, so the band
    // hides its ground, the bottom 21%.
    <section aria-labelledby="landing-closing" className="relative isolate">
      <LeywayMark className="pointer-events-none absolute -right-[24%] -bottom-section -z-10 h-[clamp(14rem,32vw,30rem)] translate-y-[30%] [--leyway-mark-back:#e6e6e2] [--leyway-mark-front:#dcdcd8] [--leyway-mark-ground:#cdcdc9]" />
      <h2
        id="landing-closing"
        className="max-w-4xl font-heading text-[clamp(2.25rem,4.6vw,4.25rem)] leading-[1] font-[560] tracking-[-0.03em] text-balance"
      >
        Agents are only as good as their tools.{" "}
        {/* Its own line, kept whole, so a verb of another width never moves a line break. */}
        <span className="block whitespace-nowrap">
          We <TaglineVerb /> them.
        </span>
      </h2>
      <ul className="mt-heading flex flex-wrap gap-x-space-500 gap-y-space-300">
        {ASSURANCES.map((assurance) => (
          <li
            key={assurance.text}
            className="flex items-center gap-space-150 text-base font-medium"
          >
            {assurance.mark.kind === "eu-flag" ? (
              <EuFlag />
            ) : (
              <span className="flex size-15 items-center justify-center rounded-[12px] bg-white">
                <Icon name={assurance.mark.icon} className="size-7" />
              </span>
            )}
            {assurance.text}
          </li>
        ))}
      </ul>
    </section>
  );
}

// What Leyway does with the agents' tools, one at a time in the closing tagline.
const TAGLINE_VERBS = ["build", "host", "secure", "maintain"] as const;
const TAGLINE_VERB_MS = 2800;

/**
 * The tagline's verb, cross-fading to the next every few seconds in the ring's colors: the old one
 * blurs out in place as the new one sharpens in, and the room they take eases to the new one's
 * width, so the rest of the line glides rather than jumps. The shown verb sits in the text flow and the
 * others lie over it, so the line is set right before any script runs; once measured, the width is
 * fixed and transitions. Screen readers get every verb at once instead, since a heading that keeps
 * changing would be read again and again, and a copy of the heading gets that sentence, since
 * the drawn verbs cannot be selected.
 */
function TaglineVerb() {
  const [index, setIndex] = useState(0);
  const [width, setWidth] = useState<number | null>(null);
  const verbRefs = useRef<(HTMLSpanElement | null)[]>([]);
  useEffect(() => {
    const timer = setInterval(() => {
      setIndex((current) => (current + 1) % TAGLINE_VERBS.length);
    }, TAGLINE_VERB_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  // Measured before paint, so the width starts easing in the frame the verbs swap.
  useLayoutEffect(() => {
    setWidth(verbRefs.current[index]?.offsetWidth ?? null);
  }, [index]);
  return (
    <>
      <span className="sr-only">build, host, secure, and maintain</span>
      <span
        aria-hidden="true"
        className="relative inline-block transition-[width] duration-700 ease-[cubic-bezier(0.65,0,0.35,1)] select-none motion-reduce:transition-none"
        style={width === null ? undefined : { width }}
      >
        {TAGLINE_VERBS.map((verb, verbIndex) => (
          <span
            key={verb}
            ref={(element) => {
              verbRefs.current[verbIndex] = element;
            }}
            className={cn(
              "bo-ring-ink inline-block whitespace-nowrap transition-[opacity,filter] duration-700 ease-[cubic-bezier(0.65,0,0.35,1)] motion-reduce:transition-none",
              verbIndex === index
                ? "relative opacity-100 blur-0"
                : "absolute top-0 left-0 opacity-0 blur-[6px]",
            )}
          >
            {verb}
          </span>
        ))}
      </span>
    </>
  );
}

// The EU flag's twelve gold stars, evenly around a circle, the top one pointing up as on the flag.
const EU_STARS = Array.from({ length: 12 }, (_, index) => {
  const angle = (index / 12) * 2 * Math.PI;
  return starPath(20 + 11 * Math.sin(angle), 20 - 11 * Math.cos(angle), 3);
}).join("");

// A five-pointed star centered on (x, y), its points `radius` out and its notches 0.382 of that,
// the ratio of a regular star.
function starPath(x: number, y: number, radius: number) {
  const points = Array.from({ length: 10 }, (_, index) => {
    const angle = (index / 10) * 2 * Math.PI;
    const distance = index % 2 === 0 ? radius : radius * 0.382;
    return `${(x + distance * Math.sin(angle)).toFixed(2)} ${(y - distance * Math.cos(angle)).toFixed(2)}`;
  });
  return `M${points.join("L")}Z`;
}

/** The EU flag on the assurances' tile: the stars in their own gold on the flag's blue. */
function EuFlag() {
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true" className="size-15 shrink-0 rounded-[12px]">
      <rect width="40" height="40" fill="#003399" />
      <path d={EU_STARS} fill="#ffcc00" />
    </svg>
  );
}

// The hero's way in: one solid button, in the page's ink on its background.
function LandingCallsToAction({ className }: { className: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-space-100", className)}>
      <PillButtonLink to="/backoffice/sign-up" variant="filled" size="default" ring={false}>
        <PillLabel>Get started</PillLabel>
        <PillArrow />
      </PillButtonLink>
    </div>
  );
}
