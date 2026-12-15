import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";

import { cn } from "../../cn";
import { type Locale, useLocale } from "../i18n/locale";
import { Icon, type IconName } from "../icon";
import { ScreenFrame } from "./screen-frame";

/** One part of a preview's story, as its segment of the timeline names it. */
export type AppPreviewChapter = { title: string; icon: IconName; durationMs: number };

const COPY: Record<Locale, { play: string; pause: string }> = {
  en: { play: "Play", pause: "Pause" },
  nl: { play: "Afspelen", pause: "Pauzeren" },
};

const PLAY_BUTTON_WIDTHS = {
  // As wide as it is tall.
  square: "w-12",
  // As wide as the collapsed sidebar above it, w-16 on the scaled screen.
  sidebar: "w-[calc(var(--spacing)*16*var(--screen-scale))]",
} as const;

// Longer than any frame of a playing page, shorter than any chapter.
const MAX_FRAME_GAP_MS = 100;

/**
 * A preview that plays a story: its chapters one after another on a loop while it is on screen,
 * pausing where it is when it scrolls away. `sceneAt` says what chapter `index` shows `elapsed`
 * milliseconds in, and `render` draws a scene; the screen redraws only when `sameScene` says the
 * scene changed, so a scene should hold just what the screen shows. Along the screen's bottom runs
 * the timeline, a segment per chapter; choosing one plays it from its start. A button before the
 * timeline pauses and resumes it: square, or with `playButtonWidth` "sidebar" as wide as the
 * screen's collapsed sidebar above it, as on the homepage. For viewers who prefer reduced motion it
 * waits, paused, until they play it or choose a chapter.
 */
export function AppPreviewPlayer<Scene>({
  label,
  gloss,
  playButtonWidth,
  chapters,
  sceneAt,
  sameScene,
  render,
}: {
  label: string;
  gloss: boolean;
  playButtonWidth: keyof typeof PLAY_BUTTON_WIDTHS;
  chapters: readonly AppPreviewChapter[];
  sceneAt: (index: number, elapsed: number) => Scene;
  sameScene: (a: Scene, b: Scene) => boolean;
  render: (scene: Scene) => ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef({ index: 0, elapsed: 0 });
  const [scene, setScene] = useState(() => sceneAt(0, 0));
  const [chapter, setChapter] = useState(0);
  const copy = COPY[useLocale()];
  const [playing, setPlaying] = useState(true);

  // Before the first frame plays: the effect below only starts frames once the preview is in view.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setPlaying(false);
    }
  }, []);
  const show = (index: number, elapsed: number) => {
    const next = sceneAt(index, elapsed);
    setScene((current) => (sameScene(current, next) ? current : next));
    setChapter(index);
  };
  // Plays `delta` ms on from the playhead. An effect event, so the animation loop, which starts
  // once, sees this render's story and callers can pass inline functions.
  const advance = useEffectEvent((delta: number) => {
    const playhead = playheadRef.current;
    playhead.elapsed += delta;
    const duration = chapters[playhead.index]?.durationMs ?? 0;
    if (playhead.elapsed >= duration) {
      playhead.elapsed -= duration;
      playhead.index = (playhead.index + 1) % chapters.length;
    }
    show(playhead.index, playhead.elapsed);
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !playing) {
      return undefined;
    }
    let lastFrameAt: number | null = null;
    let frame: number | null = null;
    const tick = (time: number) => {
      // Browsers stop drawing frames in background tabs, so the first frame back can come minutes
      // later. Playing all that time at once would flick through a chapter per frame; a gap that
      // long is a pause, as when the preview scrolls away.
      advance(lastFrameAt === null ? 0 : Math.min(time - lastFrameAt, MAX_FRAME_GAP_MS));
      lastFrameAt = time;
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
  }, [playing]);

  return (
    <div ref={containerRef} data-ignores-reduced-motion className="group/preview">
      <ScreenFrame
        label={label}
        gloss={gloss}
        bar={
          <div className="flex divide-x divide-(--bo-border)">
            <button
              type="button"
              aria-label={playing ? copy.pause : copy.play}
              title={playing ? copy.pause : copy.play}
              onClick={() => {
                setPlaying(!playing);
              }}
              // As tall as the chapters, with their inset focus outline.
              className={`flex min-h-12 ${PLAY_BUTTON_WIDTHS[playButtonWidth]} shrink-0 items-center justify-center text-(--bo-muted) transition-colors duration-150 ease-out hover:text-(--bo-fg) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--bo-fg)`}
            >
              <Icon name={playing ? "pause" : "play"} className="size-4" />
            </button>
            <ol className="flex min-w-0 flex-1 divide-x divide-(--bo-border)">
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
                        setPlaying(true);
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
          </div>
        }
      >
        {render(scene)}
      </ScreenFrame>
    </div>
  );
}
