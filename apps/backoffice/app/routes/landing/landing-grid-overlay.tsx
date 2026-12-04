import { LANDING_GRID_CLASS_NAME } from "@fragno-private/design-system/landing/landing-section";
import { useEffect, useRef, useState } from "react";

const STORAGE_KEY = "landing-grid-overlay";

/**
 * A development overlay for laying the landing page out on the design system's spacing: the content
 * column inside its `page` padding, 4, 8, or 12 columns across it by breakpoint with the `cards` gap
 * between them, the scale's 8px base down the page with a stronger line every 32px, and the page's
 * sections: each one's box, padding, and the gaps between them, measured from the live page. Hidden
 * until Shift+G or `?grid` turns it on; the choice is remembered in this browser. It draws over everything and never takes a pointer, so the page stays usable under it.
 */
export function LandingGridOverlay() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).has("grid");
    setVisible(fromUrl || readRemembered());

    function toggle(event: KeyboardEvent) {
      if (!event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (event.key !== "G" || isTyping(event.target)) {
        return;
      }
      setVisible((current) => {
        remember(!current);
        return !current;
      });
    }
    window.addEventListener("keydown", toggle);
    return () => {
      window.removeEventListener("keydown", toggle);
    };
  }, []);

  if (!visible) {
    return null;
  }
  return (
    <>
      {/* Covers the whole document rather than the viewport, so the rhythm scrolls with the page
          and lines up with what is on it. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[60] bg-[repeating-linear-gradient(to_bottom,rgb(0_160_255/0.10)_0,rgb(0_160_255/0.10)_1px,transparent_1px,transparent_8px),repeating-linear-gradient(to_bottom,rgb(0_160_255/0.28)_0,rgb(0_160_255/0.28)_1px,transparent_1px,transparent_32px)]"
      >
        {/* Inside the landing column's padding, like LandingColumn, so the outer columns' edges are
            where section content starts and ends. */}
        <div className="mx-auto h-full w-full max-w-landing px-page">
          <div className={`${LANDING_GRID_CLASS_NAME} h-full`}>
            {Array.from({ length: 12 }, (_, index) => (
              <span
                key={index}
                className={`h-full border-x border-[rgb(255_0_120/0.35)] bg-[rgb(255_0_120/0.07)] ${index >= 8 ? "hidden lg:block" : index >= 4 ? "hidden sm:block" : ""}`}
              />
            ))}
          </div>
        </div>
        <SectionGuides />
      </div>
      <GridBadge />
    </>
  );
}

type SectionBox = {
  name: string;
  top: number;
  left: number;
  width: number;
  height: number;
  paddingTop: number;
  paddingBottom: number;
};

/**
 * The page's top-level sections, outlined with their name and height, their vertical padding
 * tinted, and the gap to the next one marked with its size. Padding and gaps off the 8px base are
 * flagged, so spacing that drifted off the scale stands out; heights follow the content and are
 * not.
 */
function SectionGuides() {
  const layerRef = useRef<HTMLDivElement>(null);
  const [boxes, setBoxes] = useState<readonly SectionBox[]>([]);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) {
      return undefined;
    }
    function measure() {
      if (!layer) {
        return;
      }
      const origin = layer.getBoundingClientRect();
      // Sections nested in another section belong to it, and the preview's screen is a picture
      // of the app with sections of its own; the sticky header moves with the scroll, so it has no
      // place in the page's flow. `data-grid-guide` adds a block that is not a section.
      const sections = [
        ...document.querySelectorAll<HTMLElement>("main section, footer, [data-grid-guide]"),
      ].filter(
        (element) =>
          element.parentElement?.closest("section, [data-grid-guide]") === null &&
          element.closest("[inert]") === null,
      );
      setBoxes(
        sections
          .map((element) => {
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return {
              name: sectionName(element),
              top: rect.top - origin.top,
              left: rect.left - origin.left,
              width: rect.width,
              height: rect.height,
              paddingTop: Number.parseFloat(style.paddingTop),
              paddingBottom: Number.parseFloat(style.paddingBottom),
            };
          })
          .sort((a, b) => a.top - b.top),
      );
    }
    measure();
    // The page's height changes as fonts, images, and the demo load, which moves the sections.
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  return (
    <div ref={layerRef} className="absolute inset-0">
      {boxes.map((box, index) => {
        const next = boxes[index + 1];
        const gap = next === undefined ? 0 : next.top - (box.top + box.height);
        return (
          <div key={`${box.name}-${index}`}>
            <div
              className="absolute border border-dashed border-[rgb(255_120_0/0.8)]"
              style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
            >
              <span
                className="absolute inset-x-0 top-0 bg-[rgb(255_120_0/0.12)]"
                style={{ height: box.paddingTop }}
              />
              <span
                className="absolute inset-x-0 bottom-0 bg-[rgb(255_120_0/0.12)]"
                style={{ height: box.paddingBottom }}
              />
              <span className="absolute top-0 left-0 bg-[rgb(255_120_0)] px-space-050 font-mono text-[10px] leading-4 text-white">
                {box.name} · {Math.round(box.height)}px
                {box.paddingTop > 0 || box.paddingBottom > 0
                  ? ` · pt ${measurement(box.paddingTop)} pb ${measurement(box.paddingBottom)}`
                  : ""}
              </span>
            </div>
            {gap > 0.5 ? (
              <div
                className="absolute inset-x-0 flex items-center justify-center bg-[rgb(0_190_120/0.12)]"
                style={{ top: box.top + box.height, height: gap }}
              >
                <span className="bg-[rgb(0_150_95)] px-space-050 font-mono text-[10px] leading-4 text-white">
                  gap {measurement(gap)}
                </span>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** A section's guide name, heading, or id, so the outline says which section it is. */
function sectionName(element: HTMLElement) {
  const guide = element.dataset.gridGuide;
  if (guide !== undefined) {
    return guide;
  }
  const headingId = element.getAttribute("aria-labelledby");
  const heading =
    headingId === null ? element.querySelector("h1, h2") : document.getElementById(headingId);
  const text = heading?.textContent?.trim() ?? "";
  if (text !== "") {
    return text.length > 32 ? `${text.slice(0, 32)}…` : text;
  }
  return element.id === "" ? element.tagName.toLowerCase() : `#${element.id}`;
}

/** A length in whole px, flagged when it is not a multiple of the 8px base. */
function measurement(length: number) {
  const px = Math.round(length * 10) / 10;
  return px % 8 === 0 ? `${px}px` : `${px}px ⚠ off 8px`;
}

/** The breakpoint, viewport width, and grid in use, in the corner, with how to hide it. */
function GridBadge() {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    function measure() {
      setWidth(window.innerWidth);
    }
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed bottom-3 left-3 z-[61] rounded-md bg-[#0b0b0a]/85 px-space-100 py-space-050 font-mono text-[11px] leading-4 text-white tabular-nums"
    >
      <span className="sm:hidden">base · 4 cols · page 24 · grid 16</span>
      <span className="hidden sm:inline lg:hidden">sm · 8 cols · page 32 · grid 24</span>
      <span className="hidden lg:inline">lg · 12 cols · page 48 · grid 24</span>
      <span className="text-white/60"> · {width}px · 8px base · Shift+G</span>
    </div>
  );
}

function isTyping(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

// Storage can be unavailable (private windows, blocked site data); the overlay then just starts
// hidden.
function readRemembered() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

function remember(visible: boolean) {
  try {
    window.localStorage.setItem(STORAGE_KEY, visible ? "on" : "off");
  } catch {
    // The toggle still works for this page view.
  }
}
