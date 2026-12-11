import { type ReactNode, useEffect, useRef, useState } from "react";

import { cn } from "../../cn";
import { Icon, type IconName } from "../icon";
import { ScreenFrame } from "./screen-frame";

/** One part of a preview's story, as its segment of the timeline names it. */
export type AppPreviewChapter = { title: string; icon: IconName; durationMs: number };

// Longer than any frame of a playing page, shorter than any chapter.
const MAX_FRAME_GAP_MS = 100;

/**
 * A preview that plays a story: its chapters one after another on a loop while it is on screen,
 * pausing where it is when it scrolls away. `sceneAt` says what chapter `index` shows `elapsed`
 * milliseconds in, and `render` draws a scene; the screen redraws only when `sameScene` says the
 * scene changed, so a scene should hold just what the screen shows. Along the screen's bottom runs
 * the timeline, a segment per chapter; choosing one plays it from its start. It plays for viewers
 * who prefer reduced motion too: still, it would not show how Leyway works.
 */
export function AppPreviewPlayer<Scene>({
  label,
  gloss,
  chapters,
  sceneAt,
  sameScene,
  render,
}: {
  label: string;
  gloss: boolean;
  chapters: readonly AppPreviewChapter[];
  sceneAt: (index: number, elapsed: number) => Scene;
  sameScene: (a: Scene, b: Scene) => boolean;
  render: (scene: Scene) => ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef({ index: 0, elapsed: 0 });
  const [scene, setScene] = useState(() => sceneAt(0, 0));
  const [chapter, setChapter] = useState(0);
  // Read by the animation loop, which starts once, so callers can pass inline functions.
  const storyRef = useRef({ chapters, sceneAt, sameScene });
  storyRef.current = { chapters, sceneAt, sameScene };

  const show = (index: number, elapsed: number) => {
    const story = storyRef.current;
    const next = story.sceneAt(index, elapsed);
    setScene((current) => (story.sameScene(current, next) ? current : next));
    setChapter(index);
  };
  const showRef = useRef(show);
  showRef.current = show;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return undefined;
    }
    let lastFrameAt: number | null = null;
    let frame: number | null = null;
    const tick = (time: number) => {
      const playhead = playheadRef.current;
      const story = storyRef.current;
      if (lastFrameAt !== null) {
        // Browsers stop drawing frames in background tabs, so the first frame back can come
        // minutes later. Playing all that time at once would flick through a chapter per frame;
        // a gap that long is a pause, as when the preview scrolls away.
        playhead.elapsed += Math.min(time - lastFrameAt, MAX_FRAME_GAP_MS);
        const duration = story.chapters[playhead.index]?.durationMs ?? 0;
        if (playhead.elapsed >= duration) {
          playhead.elapsed -= duration;
          playhead.index = (playhead.index + 1) % story.chapters.length;
        }
      }
      lastFrameAt = time;
      showRef.current(playhead.index, playhead.elapsed);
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
        label={label}
        gloss={gloss}
        bar={
          <ol className="flex divide-x divide-(--bo-border)">
            {chapters.map((entry, index) => {
              const active = index === chapter;
              const played = index < chapter;
              return (
                // From sm, the chapters share the bar's width evenly. On phones the others shrink
                // to their icons and the one playing takes the rest, so it can name itself.
                <li
                  key={entry.title}
                  className={active ? "min-w-0 flex-1" : "shrink-0 sm:min-w-0 sm:flex-1"}
                >
                  <button
                    type="button"
                    aria-current={active ? "step" : undefined}
                    aria-label={entry.title}
                    onClick={() => {
                      playheadRef.current = { index, elapsed: 0 };
                      show(index, 0);
                    }}
                    // Each chapter is its whole segment of the bar, edge to edge, rather than a
                    // control inside one. Along its top runs the header's Open app ring, in the
                    // logo's turning colors, cut down to a top line: the one playing keeps the line
                    // on its selected surface, the others show it when pointed at. The ones played
                    // carry a check in the label's color, the ones to come are quiet. The focus
                    // outline is inset, so the screen's rounded, clipped edge does not cut it.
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
                      name={played ? "check" : entry.icon}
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
                      {entry.title}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        }
      >
        {render(scene)}
      </ScreenFrame>
    </div>
  );
}
