import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { onScreenKeyboardCoversPage } from "./on-screen-keyboard";
import { SIDE_DRAWER_MIN_PAGE_WIDTH } from "./side-drawer-page-width";

export const SIDE_DRAWER_MIN_WIDTH = 360;
const RESIZE_STEP = 24;
// How far past the page's least width the reader drags the edge before the drawer takes its full
// width; short of it, the edge holds there, so reaching the least width does not tip it over.
const FULL_WIDTH_PUSH = 96;
// The drawer's width transition, which the page waits out before it returns.
const WIDTH_TRANSITION_MS = 200;

/**
 * A width in pixels, half the screen, or the full width (the screen less `fullWidthInset`), which
 * hold as the screen changes size. Short of the full width, the drawer leaves a strip of the page
 * beside it.
 */
export type SideDrawerWidth = number | "half" | "full";

/** Whether the drawer is at its full width, and how to toggle that, for its header. */
const FullWidthContext = createContext<{ full: boolean; toggle: () => void } | null>(null);

type VisibleArea = { top: number; height: number };

/**
 * The part of the screen the page shows, while an on-screen keyboard covers the rest: Safari does not
 * shrink the page for it, and scrolls the page to keep the focused field in view instead. Null while
 * no keyboard covers the page.
 */
function useKeyboardFreeArea(): VisibleArea | null {
  const [area, setArea] = useState<VisibleArea | null>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (viewport === null) {
      return undefined;
    }
    const update = () => {
      const covered = onScreenKeyboardCoversPage(viewport);
      setArea((current) => {
        if (!covered) {
          return null;
        }
        return current?.top === viewport.offsetTop && current.height === viewport.height
          ? current
          : { top: viewport.offsetTop, height: viewport.height };
      });
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  return area;
}

/**
 * A full-height panel on the right edge of the shell that pushes the page aside. The reader
 * resizes it from its left edge, with a grip on touch screens, up to its full width, the screen
 * less `fullWidthInset` on its left (where a sidebar stays in view), which covers the page instead;
 * `useSideDrawerFullWidth` toggles that from its header. The width starts at
 * `defaultWidth` and is remembered under `storageKey`, so a consumer can size it apart per kind of
 * screen; each new `halfScreenRequest` sets it to half the screen, until the reader resizes it.
 * At its full width, a new `page` narrows it to the widest it gets beside the page, so the page the
 * reader went to shows.
 * It marks itself with `data-covering` while it covers the page at its full width, while it widens
 * to or returns from it, and while the reader resizes it, for the consumer to fade the page it
 * covers or squeezes. Its
 * children mount when it first opens, stay mounted while it is closed so what they hold (a live
 * connection, for example) survives reopening, and start with a `SideDrawerHeader`. While an
 * on-screen keyboard is up, it fits the screen above it, so the field being typed in stays in view;
 * while the reader types in it, it also covers the page, drops its header, and marks itself with
 * `data-typing` for what it holds to keep to what typing needs.
 */
export function SideDrawer({
  id,
  label,
  open,
  defaultWidth,
  storageKey,
  halfScreenRequest,
  page,
  fullWidthInset,
  onCoverPageChange,
  children,
}: {
  id: string;
  label: string;
  open: boolean;
  defaultWidth: SideDrawerWidth;
  storageKey: string;
  /** Changes with each request for half the screen; null until the first. */
  halfScreenRequest: number | null;
  /** The page beside the drawer, such as its path; a new one narrows the drawer from its full width. */
  page: string;
  /** What the full width leaves uncovered on the screen's left, as a CSS length. */
  fullWidthInset: string;
  /**
   * Called as the open drawer starts and stops covering the page at its full width, for the
   * consumer to make what it covers inert; the drawer takes the focus meanwhile.
   */
  onCoverPageChange: (covers: boolean) => void;
  children: ReactNode;
}) {
  const [everOpened, setEverOpened] = useState(open);
  if (open && !everOpened) {
    setEverOpened(true);
  }
  const asideRef = useRef<HTMLElement>(null);
  // Measures `fullWidthInset` in pixels, for resizing, since it may be any CSS length.
  const insetRef = useRef<HTMLSpanElement>(null);
  const {
    width,
    widthBeforeFull,
    covering,
    dragging,
    resetWidth,
    toggleFullWidth,
    startDragging,
    resizeFromKeyboard,
  } = useDrawerWidth(defaultWidth, storageKey, halfScreenRequest, page, insetRef, fullWidthInset);
  const { keyboardFreeArea, typing, noteFocus, noteTouch } = useTypingInDrawer(open, asideRef);
  const full = width === "full";
  const fullWidth = useMemo(() => ({ full, toggle: toggleFullWidth }), [full, toggleFullWidth]);
  useFocusWhileCovering(open && full, asideRef, onCoverPageChange);

  return (
    <>
      {/* Widening to the full width, the drawer leaves the page's row at once to cover it; this
        holds its former place until it has widened, so the page keeps its layout while it fades
        and re-lays out only once it is covered. */}
      {open && full && covering && widthBeforeFull !== "full" ? (
        <div
          aria-hidden="true"
          className="shrink-0"
          style={{ width: drawerWidthCss(widthBeforeFull, fullWidthInset) }}
        />
      ) : null}
      {/* The panel is the page background for what the drawer holds, so content painting the page
        background (a chat thread and its scroll fades, for example) matches the drawer.
        Closed, it hides once it has slid shut: iOS colors the strip beside a home-screen web app,
        on an iPhone Duo on its side, after a panel at the screen's edge, and keeps a 0px-wide
        one's. */}
      <aside
        ref={asideRef}
        // Focusable itself, so it can take the focus as it covers the page.
        tabIndex={-1}
        onFocus={(event) => {
          noteFocus(event.target);
        }}
        onTouchStart={noteTouch}
        id={id}
        aria-label={label}
        aria-hidden={!open}
        inert={!open}
        style={
          {
            // Half and full as viewport units, so they stay exact while the screen resizes, as Safari
            // does in steps when a phone unfolds.
            "--side-drawer-width": full
              ? `calc(100vw - ${fullWidthInset})`
              : drawerWidthCss(width, fullWidthInset),
            ...(keyboardFreeArea === null
              ? {}
              : { top: keyboardFreeArea.top, height: keyboardFreeArea.height }),
          } as CSSProperties
        }
        // At its full width, it covers the page rather than squeeze it to nothing, which would
        // reflow the page into a column as tall as all its words. It drops its edge's border there,
        // which would double the border of the sidebar it meets, or sit at the screen's edge.
        className={`group/drawer top-0 z-40 flex h-dvh shrink-0 flex-col bg-[var(--bo-panel)] outline-none ${dragging ? "" : "transition-[width,visibility] duration-200 ease-out"} [--bo-bg:var(--bo-panel)] ${open && full ? "fixed right-0" : "sticky"} ${typing ? "overflow-visible" : "overflow-hidden"} ${open ? `w-(--side-drawer-width) ${full ? "" : "border-l border-[color:var(--bo-border)]"}` : "pointer-events-none invisible w-0"}`}
        // Marks what it holds as in a drawer, such as a chat, which widens its column there.
        data-side-drawer
        data-typing={typing || undefined}
        data-covering={(open && (covering || full || dragging)) || undefined}
      >
        <span
          ref={insetRef}
          aria-hidden
          style={{ width: fullWidthInset }}
          className="pointer-events-none invisible absolute h-0"
        />
        <div
          role="separator"
          aria-label={`Resize ${label.toLowerCase()}`}
          aria-orientation="vertical"
          aria-valuemin={SIDE_DRAWER_MIN_WIDTH}
          aria-valuenow={typeof width === "number" ? Math.round(width) : undefined}
          aria-valuetext={
            width === "half" ? "Half the screen" : width === "full" ? "Full screen" : undefined
          }
          tabIndex={open ? 0 : -1}
          onDoubleClick={resetWidth}
          onKeyDown={resizeFromKeyboard}
          onPointerDown={(event) => {
            event.preventDefault();
            startDragging();
          }}
          className="absolute inset-y-0 left-0 z-10 hidden w-px -translate-x-px cursor-col-resize touch-none bg-[var(--bo-border-strong)] transition-colors duration-150 outline-none group-data-typing/drawer:hidden! hover:bg-[color-mix(in_srgb,var(--bo-border-strong),var(--bo-fg)_20%)] focus-visible:bg-[color-mix(in_srgb,var(--bo-border-strong),var(--bo-fg)_20%)] active:bg-[color-mix(in_srgb,var(--bo-border-strong),var(--bo-fg)_20%)] sm:block"
        >
          {/* A wider, invisible grab area; only the line itself darkens. The drawer clips what lies
            outside it, so the area reaches mostly inward. */}
          <span className="absolute inset-y-0 -left-2 w-6" />
          {/* A finger needs more than the line, and to see where to hold: a grip inside the edge,
            since the drawer clips what lies outside it. */}
          <span className="absolute top-1/2 left-0 hidden h-16 w-6 -translate-y-1/2 pointer-coarse:block">
            <span className="absolute top-1/2 left-1 h-10 w-1.5 -translate-y-1/2 rounded-full bg-[var(--bo-border-strong)]" />
          </span>
        </div>

        {everOpened ? (
          <FullWidthContext value={fullWidth}>
            {/* Hidden rather than unmounted. Laid out at the drawer's full width and pinned to its
              right edge, so widening the drawer reveals the content instead of reflowing it every
              frame, which would flood resize observers in it (a chat thread's). While typing, it
              covers the page too, revealed leftwards from the drawer's edge; it reflows once. */}
            <div
              hidden={!open}
              className={
                typing
                  ? "bo-drawer-typing-reveal absolute inset-y-0 right-0 flex w-[calc(100vw-env(safe-area-inset-left)-env(safe-area-inset-right))] flex-col bg-[var(--bo-panel)]"
                  : "flex min-h-0 w-(--side-drawer-width) flex-1 shrink-0 flex-col self-end"
              }
            >
              {children}
            </div>
          </FullWidthContext>
        ) : null}
      </aside>
    </>
  );
}

/** The width short of the full width, which always leaves the page its least width beside it. */
function drawerWidthCss(width: number | "half", fullWidthInset: string): string {
  return `min(${width === "half" ? "50vw" : `${width}px`}, calc(100vw - ${fullWidthInset} - ${SIDE_DRAWER_MIN_PAGE_WIDTH}px))`;
}

/**
 * While the drawer covers the page, the focus stays in it: it moves in from the page, and returns
 * to where it was once the drawer no longer covers the page, if it is still in the drawer then.
 */
function useFocusWhileCovering(
  covers: boolean,
  asideRef: RefObject<HTMLElement | null>,
  onCoverPageChange: (covers: boolean) => void,
) {
  useEffect(() => {
    onCoverPageChange(covers);
    const aside = asideRef.current;
    if (!covers || aside === null) {
      return undefined;
    }
    const before = document.activeElement;
    if (!(before instanceof Node) || !aside.contains(before)) {
      aside.focus({ preventScroll: true });
    }
    return () => {
      onCoverPageChange(false);
      const focused = document.activeElement;
      const inDrawer = focused === null || focused === document.body || aside.contains(focused);
      if (
        inDrawer &&
        before instanceof HTMLElement &&
        before.isConnected &&
        !aside.contains(before)
      ) {
        before.focus({ preventScroll: true });
      }
    };
  }, [asideRef, covers, onCoverPageChange]);
}

/**
 * The drawer's width: `defaultWidth` on the server, then what was remembered under `storageKey`,
 * kept again as the reader resizes it by dragging its edge or with the keyboard, or toggles the
 * full screen; half the screen from each new `halfScreenRequest`; the widest short of the full width
 * from each new `page`, when the reader chose the full width. What is kept is the width the
 * reader chose; the drawer shows its full width instead while the screen leaves too little page
 * beside that, and returns to it once the screen has room again.
 */
function useDrawerWidth(
  defaultWidth: SideDrawerWidth,
  storageKey: string,
  halfScreenRequest: number | null,
  page: string,
  insetRef: RefObject<HTMLElement | null>,
  fullWidthInset: string,
) {
  const [width, setWidth] = useState<SideDrawerWidth>(defaultWidth);
  // The width the full screen returns to when toggled back.
  const [widthBeforeFull, setWidthBeforeFull] = useState<SideDrawerWidth>(defaultWidth);
  const [seenHalfScreenRequest, setSeenHalfScreenRequest] = useState(halfScreenRequest);
  if (halfScreenRequest !== seenHalfScreenRequest) {
    setSeenHalfScreenRequest(halfScreenRequest);
    setWidth("half");
  }
  // Restored once mounted, so the server and the first client render agree, and again when the
  // key changes; saved on every change after that.
  const restoredKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (restoredKeyRef.current !== storageKey) {
      restoredKeyRef.current = storageKey;
      const stored = readStoredWidth(storageKey);
      setWidth(
        stored === null
          ? defaultWidth
          : typeof stored === "number"
            ? Math.max(SIDE_DRAWER_MIN_WIDTH, stored)
            : stored,
      );
      return;
    }
    try {
      window.localStorage.setItem(
        storageKey,
        typeof width === "number" ? String(Math.round(width)) : width,
      );
    } catch {
      // Drawer sizing persistence is optional when storage is unavailable.
    }
  }, [defaultWidth, insetRef, storageKey, width]);

  // The widest the chosen width may be before the drawer shows its full width instead, measured
  // as the screen and the inset change; null until measured, as on the server.
  const [maxWidth, setMaxWidth] = useState<number | null>(null);
  useEffect(() => {
    const measure = () => {
      setMaxWidth(maxWidthInPixels(insetRef));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
    };
  }, [insetRef, fullWidthInset]);
  const shownWidth: SideDrawerWidth =
    typeof width === "number" && maxWidth !== null && width > maxWidth ? "full" : width;

  const draggingRef = useRef(false);
  // Shown apart from the ref, so the drawer follows the pointer without its width's transition.
  const [dragging, setDragging] = useState(false);
  const stopDragging = useCallback(() => {
    if (!draggingRef.current) {
      return;
    }
    draggingRef.current = false;
    setDragging(false);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  }, []);
  useEffect(() => {
    // Pointers can move several times a frame; the drawer takes the latest once per frame.
    let frame: number | null = null;
    let pointerX = 0;
    const resizeFromPointer = (event: PointerEvent) => {
      if (!draggingRef.current) {
        return;
      }
      pointerX = event.clientX;
      frame ??= requestAnimationFrame(() => {
        frame = null;
        if (draggingRef.current) {
          setWidth((current) => dragWidth(current, window.innerWidth - pointerX, insetRef));
        }
      });
    };
    window.addEventListener("pointermove", resizeFromPointer);
    window.addEventListener("pointerup", stopDragging);
    window.addEventListener("pointercancel", stopDragging);
    window.addEventListener("blur", stopDragging);
    return () => {
      window.removeEventListener("pointermove", resizeFromPointer);
      window.removeEventListener("pointerup", stopDragging);
      window.removeEventListener("pointercancel", stopDragging);
      window.removeEventListener("blur", stopDragging);
      if (frame !== null) {
        cancelAnimationFrame(frame);
      }
      stopDragging();
    };
  }, [insetRef, stopDragging]);
  const startDragging = () => {
    draggingRef.current = true;
    setDragging(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };

  const resizeFromKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    const direction = event.key === "ArrowLeft" ? 1 : event.key === "ArrowRight" ? -1 : 0;
    if (direction === 0 && event.key !== "Home" && event.key !== "End") {
      return;
    }
    event.preventDefault();
    if (event.key === "Home") {
      setWidth(SIDE_DRAWER_MIN_WIDTH);
    } else if (event.key === "End") {
      setWidth("full");
    } else {
      setWidth((current) => {
        if (current === "full") {
          return direction === 1
            ? current
            : clampWidth(maxWidthInPixels(insetRef) - RESIZE_STEP, insetRef);
        }
        const next = widthInPixels(current) + direction * RESIZE_STEP;
        return fitWidth(next, insetRef);
      });
    }
  };

  const resetWidth = () => {
    setWidth(defaultWidth);
  };

  // Toggled, the page fades while the drawer widens over it, and returns once it has narrowed
  // again, so the page never shows reflowing beside or under it.
  const [covering, setCovering] = useState(false);
  const coveringTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (coveringTimerRef.current !== null) {
        clearTimeout(coveringTimerRef.current);
      }
    },
    [],
  );
  const afterward = useCallback((ms: number, step: () => void) => {
    if (coveringTimerRef.current !== null) {
      clearTimeout(coveringTimerRef.current);
    }
    coveringTimerRef.current = setTimeout(() => {
      coveringTimerRef.current = null;
      step();
    }, ms);
  }, []);
  const toggleFullWidth = useCallback(() => {
    setCovering(true);
    if (shownWidth === "full") {
      // Full because the screen is narrow, it returns to the widest the screen leaves room for.
      setWidth(
        typeof width === "number"
          ? clampWidth(width, insetRef)
          : widthBeforeFull === "full"
            ? SIDE_DRAWER_MIN_WIDTH
            : widthBeforeFull,
      );
      afterward(WIDTH_TRANSITION_MS, () => {
        setCovering(false);
      });
    } else {
      // At its full width the drawer covers the page by itself, so it fades the page as it widens.
      setWidthBeforeFull(width);
      setWidth("full");
      afterward(WIDTH_TRANSITION_MS, () => {
        setCovering(false);
      });
    }
  }, [afterward, insetRef, shownWidth, width, widthBeforeFull]);

  // Going to another page, the reader wants to see it: the drawer narrows to the widest it gets
  // beside the page, fading the page in as toggling back does. Full because the screen is
  // narrow, it stays: there is no width beside the page to narrow to.
  const leaveFullWidthForPage = useEffectEvent(() => {
    const max = maxWidthInPixels(insetRef);
    if (width !== "full" || max < SIDE_DRAWER_MIN_WIDTH) {
      return;
    }
    setCovering(true);
    setWidth(max);
    afterward(WIDTH_TRANSITION_MS, () => {
      setCovering(false);
    });
  });
  const seenPageRef = useRef(page);
  useEffect(() => {
    if (seenPageRef.current === page) {
      return;
    }
    seenPageRef.current = page;
    leaveFullWidthForPage();
  }, [page]);

  return {
    width: shownWidth,
    widthBeforeFull,
    covering,
    dragging,
    resetWidth,
    toggleFullWidth,
    startDragging,
    resizeFromKeyboard,
  };
}

/**
 * While the reader types in the drawer above an on-screen keyboard: the area the keyboard leaves,
 * which the drawer fits, and whether the reader is typing in the drawer, which covers the page and
 * drops its header (`data-typing`). Typing lasts until the keyboard has gone, not until the field
 * loses the focus: a tap on Send takes the focus before its click lands, and a layout changing in
 * between would move the button. `noteFocus` and `noteTouch` take the drawer's focus and touch
 * events.
 */
function useTypingInDrawer(open: boolean, asideRef: RefObject<HTMLElement | null>) {
  const keyboardFreeArea = useKeyboardFreeArea();
  // Whether the reader last focused something in the drawer, so a keyboard up now is theirs.
  const [focusedHere, setFocusedHere] = useState(false);
  useEffect(() => {
    const noteFocusAnywhere = (event: FocusEvent) => {
      const aside = asideRef.current;
      setFocusedHere(
        aside !== null && event.target instanceof Node && aside.contains(event.target),
      );
    };
    document.addEventListener("focusin", noteFocusAnywhere);
    return () => {
      document.removeEventListener("focusin", noteFocusAnywhere);
    };
  }, [asideRef]);
  // Where the page was scrolled when a field in the drawer was focused, before the keyboard rose.
  const pageScrollBeforeKeyboardRef = useRef<number | null>(null);
  // The drawer's scroll areas around that field that were at their end then, such as a
  // conversation at its latest message, which keep to it through the typing layout until the
  // reader touches the drawer.
  const scrollAreasAtEndRef = useRef<readonly HTMLElement[]>([]);
  // Safari brings a field into view when it is focused, before the keyboard rises and the drawer
  // shrinks above it, which can leave the field below what the drawer still shows. Safari also
  // scrolls the page for it, in steps as the keyboard rises, which the drawer does not need, so
  // the page returns to where it was each time until the keyboard has gone.
  useLayoutEffect(() => {
    const aside = asideRef.current;
    if (keyboardFreeArea === null) {
      pageScrollBeforeKeyboardRef.current = null;
      scrollAreasAtEndRef.current = [];
      return;
    }
    const focused = document.activeElement;
    if (aside === null || !(focused instanceof HTMLElement) || !aside.contains(focused)) {
      return;
    }
    revealWithin(focused, aside);
    for (const scroller of scrollAreasAtEndRef.current) {
      if (!isScrolledToEnd(scroller)) {
        // Instant, as a scroll area may scroll smoothly by default (a chat thread does).
        scroller.scrollTo({ top: scroller.scrollHeight, behavior: "instant" });
      }
    }
    const pageScroll = pageScrollBeforeKeyboardRef.current;
    if (pageScroll !== null && window.scrollY !== pageScroll) {
      window.scrollTo({ top: pageScroll });
    }
  }, [asideRef, keyboardFreeArea]);

  const noteFocus = (target: Element) => {
    const aside = asideRef.current;
    if (keyboardFreeArea === null && aside !== null) {
      pageScrollBeforeKeyboardRef.current = window.scrollY;
      scrollAreasAtEndRef.current = scrollAreasBetween(target, aside).filter(isScrolledToEnd);
    }
  };
  const noteTouch = () => {
    scrollAreasAtEndRef.current = [];
  };

  return {
    keyboardFreeArea,
    typing: open && keyboardFreeArea !== null && focusedHere,
    noteFocus,
    noteTouch,
  };
}

/**
 * The drawer's toolbar, level with the Backoffice top bar, or its phone header on wide phones.
 * Hidden while the reader types in the drawer, for the conversation's room above the keyboard.
 */
export function SideDrawerHeader({ children }: { children: ReactNode }) {
  return (
    // Matches the Backoffice shell's header: its background, and its height, which the shell keeps
    // in --bo-shell-top; outside the shell, the top bar's 64px of content plus its 1px bottom border.
    <header className="flex h-[var(--bo-shell-top,calc(--spacing(16)+1px))] shrink-0 items-center gap-space-050 border-b border-[color:var(--bo-border)] bg-[color:var(--bo-top-bar-bg)] px-space-100 pt-[env(safe-area-inset-top)] group-data-typing/drawer:hidden">
      {children}
    </header>
  );
}

/**
 * Whether the drawer this is called in is at its full width, and how to toggle that, for a control
 * in its header; null outside a drawer.
 */
export function useSideDrawerFullWidth(): { full: boolean; toggle: () => void } | null {
  return useContext(FullWidthContext);
}

/**
 * Scrolls the scroll areas between `element` and `boundary` until `element` shows in them, without
 * scrolling the page, which Safari already scrolled for the keyboard. Prefers the top of an element
 * taller than the area.
 */
function revealWithin(element: HTMLElement, boundary: HTMLElement) {
  for (const scroller of scrollAreasBetween(element, boundary)) {
    const area = scroller.getBoundingClientRect();
    const target = element.getBoundingClientRect();
    if (target.bottom > area.bottom) {
      scroller.scrollTop += target.bottom - area.bottom;
    }
    const shifted = element.getBoundingClientRect();
    if (shifted.top < area.top) {
      scroller.scrollTop -= area.top - shifted.top;
    }
  }
}

/** The scroll areas holding `element` inside `boundary`, innermost first. */
function scrollAreasBetween(element: Element, boundary: HTMLElement): HTMLElement[] {
  const scrollers: HTMLElement[] = [];
  if (!boundary.contains(element)) {
    return scrollers;
  }
  for (
    let scroller = element.parentElement;
    scroller !== null && scroller !== boundary;
    scroller = scroller.parentElement
  ) {
    const { overflowY } = getComputedStyle(scroller);
    if (overflowY === "auto" || overflowY === "scroll") {
      scrollers.push(scroller);
    }
  }
  return scrollers;
}

function isScrolledToEnd(scroller: HTMLElement): boolean {
  return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 1;
}

/**
 * The widest the drawer gets short of its full width, given the element that measures its
 * `fullWidthInset`.
 */
function maxWidthInPixels(insetRef: RefObject<HTMLElement | null>): number {
  return window.innerWidth - (insetRef.current?.offsetWidth ?? 0) - SIDE_DRAWER_MIN_PAGE_WIDTH;
}

/**
 * The width a drag to `value` gives a drawer at `current`. It holds at the page's least width until
 * dragged `FULL_WIDTH_PUSH` past it, and at its full width until dragged back to that least width.
 */
function dragWidth(
  current: SideDrawerWidth,
  value: number,
  insetRef: RefObject<HTMLElement | null>,
): SideDrawerWidth {
  const max = maxWidthInPixels(insetRef);
  if (value > max + FULL_WIDTH_PUSH || (current === "full" && value > max)) {
    return "full";
  }
  return clampWidth(value, insetRef);
}

/** `value`, at least the drawer's least width, or the full width where it leaves too little page. */
function fitWidth(value: number, insetRef: RefObject<HTMLElement | null>): SideDrawerWidth {
  return value > maxWidthInPixels(insetRef) ? "full" : clampWidth(value, insetRef);
}

function clampWidth(value: number, insetRef: RefObject<HTMLElement | null>): number {
  return Math.min(maxWidthInPixels(insetRef), Math.max(SIDE_DRAWER_MIN_WIDTH, value));
}

function widthInPixels(width: SideDrawerWidth): number {
  return width === "half" ? window.innerWidth / 2 : width === "full" ? window.innerWidth : width;
}

function readStoredWidth(storageKey: string): SideDrawerWidth | null {
  try {
    const item = window.localStorage.getItem(storageKey);
    if (item === "half" || item === "full") {
      return item;
    }
    const stored = Number(item);
    return Number.isFinite(stored) && stored > 0 ? stored : null;
  } catch {
    return null;
  }
}
