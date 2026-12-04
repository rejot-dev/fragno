import { cn } from "@fragno-private/design-system/cn";
import { Icon } from "@fragno-private/design-system/icon";
import { memo, useEffect, useRef, useState } from "react";

import { DashboardDemo } from "./dashboard-demo";
import type { DashboardDemoState } from "./dashboard-demo-state";
import {
  DASHBOARD_DEMOS,
  durationOf,
  type DashboardDemoScene,
  sceneAt,
} from "./dashboard-demo-story";
import { ScreenFrame } from "./screen-frame";

// The bar redraws when the story moves to another chapter; the dashboard only when its scene changes.
const StillDashboardDemo = memo(DashboardDemo);

// Longer than any frame of a playing page, shorter than any part.
const MAX_FRAME_GAP_MS = 100;

/**
 * The dashboard demo in a glossy screen, playing its story's parts one after another on a loop while it
 * is on screen, and pausing where it is when it scrolls away. In its bottom bar, the story's timeline, a
 * segment per part; choosing one plays that part from its start. It plays for viewers who prefer
 * reduced motion too: still, it would not show how Leyway works.
 */
export function DashboardDemoPlayer({ state }: { state: DashboardDemoState }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef({ index: 0, elapsed: 0 });
  const [scene, setScene] = useState(() => sceneAt(0, 0));
  const [chapter, setChapter] = useState(0);

  const show = (index: number, elapsed: number) => {
    const next = sceneAt(index, elapsed);
    setScene((current) => (sameScene(current, next) ? current : next));
    setChapter(index);
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return undefined;
    }
    let lastFrameAt: number | null = null;
    let frame: number | null = null;
    const tick = (time: number) => {
      const playhead = playheadRef.current;
      if (lastFrameAt !== null) {
        // Browsers stop drawing frames in background tabs, so the first frame back can come
        // minutes later. Playing all that time at once would flick through a part per frame;
        // a gap that long is a pause, as when the dashboard scrolls away.
        playhead.elapsed += Math.min(time - lastFrameAt, MAX_FRAME_GAP_MS);
        if (playhead.elapsed >= durationOf(playhead.index)) {
          playhead.elapsed -= durationOf(playhead.index);
          playhead.index = (playhead.index + 1) % DASHBOARD_DEMOS.length;
        }
      }
      lastFrameAt = time;
      show(playhead.index, playhead.elapsed);
      frame = requestAnimationFrame(tick);
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && frame === null) {
          lastFrameAt = null;
          frame = requestAnimationFrame(tick);
        } else if (!entry?.isIntersecting && frame !== null) {
          cancelAnimationFrame(frame);
          frame = null;
        }
      },
      { threshold: 0.4 },
    );
    observer.observe(container);
    return () => {
      observer.disconnect();
      if (frame !== null) {
        cancelAnimationFrame(frame);
      }
    };
  }, []);

  return (
    <div ref={containerRef} data-ignores-reduced-motion className="group/preview">
      <ScreenFrame
        label="The Leyway dashboard, in one story: someone asks the agent to connect Google Drive and Slack, then for a page of this week's signups, then to tell #sales on Slack about every Business signup."
        // One timeline for the one story, in a segment per part.
        bar={
          <ol className="flex divide-x divide-(--bo-border)">
            {DASHBOARD_DEMOS.map((demo, index) => {
              const active = index === chapter;
              const played = index < chapter;
              return (
                // From sm, the chapters share the bar's width evenly. On phones the others shrink
                // to their icons and the one playing takes the rest, so it can name itself.
                <li
                  key={demo.id}
                  className={active ? "min-w-0 flex-1" : "shrink-0 sm:min-w-0 sm:flex-1"}
                >
                  <button
                    type="button"
                    aria-current={active ? "step" : undefined}
                    aria-label={demo.title}
                    onClick={() => {
                      playheadRef.current = { index, elapsed: 0 };
                      show(index, 0);
                    }}
                    // Each chapter is its whole segment of the bar, edge to edge, rather than a
                    // control inside one. Along its top runs the header's Open app ring, in the
                    // logo's turning colors, cut down to a top line: the one playing keeps the line
                    // on its selected surface, the others show it when pointed at. The ones played carry a check in
                    // the label's color, the ones to come are quiet. The focus outline is inset, so
                    // the screen's rounded, clipped edge does not cut it.
                    className={cn(
                      "bo-pill-ring flex min-h-12 w-full items-center justify-center gap-space-100 px-space-200 text-sm font-semibold transition-[background-color,color] duration-150 ease-out [--bo-pill-ring-inset:0px] [--bo-pill-ring-widths:2px_0_0] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--bo-fg)",
                      active
                        ? "bg-(--bo-selected-bg) text-(--bo-fg)"
                        : played
                          ? "text-(--bo-fg)"
                          : "text-(--bo-muted) hover:text-(--bo-fg)",
                    )}
                  >
                    <Icon
                      name={played ? "check" : demo.icon}
                      className="size-4 shrink-0"
                      strokeWidth={played ? 2.5 : 1.75}
                    />
                    {/* Trimmed to cap height and baseline, so the letters center in the segment.
                       Truncating clips to that trimmed line box, which would cut the ascenders
                       and descenders; the padding gives them room, and the margin takes it back
                       so the line stays put. */}
                    <span
                      className={`-my-space-050 truncate py-space-050 [text-box:trim-both_cap_alphabetic] ${active ? "" : "max-sm:hidden"}`}
                    >
                      {demo.title}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        }
      >
        <StillDashboardDemo state={state} scene={scene} />
      </ScreenFrame>
    </div>
  );
}

function sameScene(a: DashboardDemoScene, b: DashboardDemoScene) {
  return (
    a.demo === b.demo &&
    a.drawerOpen === b.drawerOpen &&
    a.draft === b.draft &&
    a.sent === b.sent &&
    a.work === b.work &&
    a.step === b.step &&
    a.consent === b.consent &&
    a.replied === b.replied &&
    a.resultShown === b.resultShown
  );
}
