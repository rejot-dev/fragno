import { createContext, type ReactNode, useContext, useEffect, useRef } from "react";

import { cn } from "../../cn";
import { PillButton, PillLabel } from "../controls/pill-button";
import { type Locale, useLocale } from "../i18n/locale";
import { useAppOrigins } from "../layout/app-origins";

const COPY: Record<
  Locale,
  { title: string; body: string; privacy: string; allow: string; decline: string }
> = {
  en: {
    title: "Cookie settings",
    body: "We use optional analytics cookies and session recordings only with your consent. You can change or withdraw your choice at any time in Cookie settings, at the bottom of every page. Details are in our",
    privacy: "Privacy policy",
    allow: "Accept",
    decline: "Decline",
  },
  nl: {
    title: "Cookie-instellingen",
    body: "We gebruiken optionele analytische cookies en sessie-opnames alleen met je toestemming. Je kunt je keuze altijd wijzigen of intrekken via Cookie-instellingen, onderaan elke pagina. Meer details staan in ons",
    privacy: "Privacybeleid",
    allow: "Accepteren",
    decline: "Weigeren",
  },
};

// How far the consent bar lifts at most when the visitor tries to scroll. A scroll's strength, or a
// finger's drag, in pixels, lifts it about 63% of the way at the matching stiffness.
const MAX_LIFT = 24;
const PUSH_STIFFNESS = 80;
const DRAG_STIFFNESS = 160;
// The bar moves up and down at one steady speed: the whole of MAX_LIFT in this long.
const LIFT_TRAVEL_MS = 200;
// How long the lift holds after a push before falling back: longer than the gap between the scroll
// events of one gesture, so a steady push holds the bar steady.
const PUSH_HOLD_MS = 60;
// A pause in wheel events this long ends a gesture, momentum included.
const WHEEL_GESTURE_GAP_MS = 150;
// What each scroll key would have scrolled, roughly, as a pull on the bar.
const SCROLL_KEY_DISTANCES = new Map([
  ["ArrowDown", 40],
  ["ArrowUp", 40],
  [" ", 300],
  ["PageDown", 300],
  ["PageUp", 300],
  ["Home", 600],
  ["End", 600],
]);

// Null where nothing asks for consent, such as Backoffice's sign-in pages, whose footer then
// offers no cookie settings.
const CookieSettingsContext = createContext<(() => void) | null>(null);

/** Lets the footer reopen the consent banner from its "Cookie settings" link. */
export function CookieSettingsProvider({
  openSettings,
  children,
}: {
  openSettings: () => void;
  children: ReactNode;
}) {
  return <CookieSettingsContext value={openSettings}>{children}</CookieSettingsContext>;
}

export function useCookieSettings(): (() => void) | null {
  return useContext(CookieSettingsContext);
}

/**
 * Keeps swallowing a wheel gesture already under way when the bar closes, until it pauses. A
 * trackpad's momentum goes on sending wheel events for a second after the fingers lift; let
 * through, the scrolling the bar held back would carry the page off the moment the visitor
 * answered.
 */
function swallowWheelGesture(lastWheelAt: number) {
  if (performance.now() - lastWheelAt > WHEEL_GESTURE_GAP_MS) {
    return;
  }
  let last = lastWheelAt;
  let timer = 0;
  function stop() {
    window.clearTimeout(timer);
    window.removeEventListener("wheel", swallow);
  }
  function swallow(event: WheelEvent) {
    if (event.timeStamp - last > WHEEL_GESTURE_GAP_MS) {
      stop();
      return;
    }
    last = event.timeStamp;
    event.preventDefault();
    window.clearTimeout(timer);
    timer = window.setTimeout(stop, WHEEL_GESTURE_GAP_MS);
  }
  window.addEventListener("wheel", swallow, { passive: false });
  timer = window.setTimeout(stop, WHEEL_GESTURE_GAP_MS);
}

/**
 * A bar along the bottom of the page that asks whether the site may use analytics cookies, fading in
 * when `open` and out once answered. Until then the page does not scroll: each attempt nudges the
 * bar instead, which lifts with the attempt like a rubber band and falls straight back, so the visitor sees
 * what is waiting on them; links and buttons still work. Where
 * the page has a Book a call pill, the bar makes room for it at its right end from `sm` up, and the
 * pill centers itself in the bar (book-a-call.tsx); on a phone the pill sits just above it.
 */
export function LandingAnalyticsConsent({
  open,
  onAllow,
  onDecline,
}: {
  open: boolean;
  onAllow: () => void;
  onDecline: () => void;
}) {
  const copy = COPY[useLocale()];
  const origins = useAppOrigins();
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = bar.current;
    if (!open || element === null) {
      return undefined;
    }
    // While open, the bar publishes its height: the Book a call pill positions itself from it, and
    // as scroll padding the page scrolls whatever takes focus to above the bar rather than under it
    // (WCAG 2.4.11). Both follow the bar as it wraps or the window resizes.
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      const height = `${element.offsetHeight}px`;
      root.style.setProperty("--landing-consent-bar-height", height);
      root.style.scrollPaddingBottom = height;
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--landing-consent-bar-height");
      root.style.removeProperty("scroll-padding-bottom");
    };
  }, [open]);
  useEffect(() => {
    const element = bar.current;
    if (!open || element === null) {
      return undefined;
    }
    const root = document.documentElement;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // How high the scrolling asks the bar to lift, and how high it is shown, in pixels. The shown
    // height moves towards the target at a steady speed rather than jumping to it, so uneven scroll
    // events, which arrive sixty times a second, cannot shake the bar.
    let target = 0;
    let shown = 0;
    let lastPushAt = 0;
    // Where the finger was when it touched down.
    let touchStartY = 0;
    // The last wheel event's strength and time, to tell momentum from a push.
    let lastWheel = 0;
    let lastWheelAt = 0;
    // Whether a finger is on the screen: while it is, the bar follows it and does not relax.
    let holding = false;
    let frame = 0;
    let lastFrame = 0;

    // A rubber band: the harder the scroll, the higher the bar lifts, ever more stiffly, up to
    // MAX_LIFT. Its ::after fills the gap beneath it, so it reads as the bar growing.
    function lifted(distance: number, stiffness: number) {
      return MAX_LIFT * (1 - Math.exp(-Math.abs(distance) / stiffness));
    }
    // A push, a wheel event or a key press, lifts the bar at least as high as its own strength.
    // Strengths are not added up, so the bar never climbs past how hard the visitor is scrolling.
    function push(distance: number) {
      if (reducedMotion) {
        return;
      }
      target = Math.max(target, lifted(distance, PUSH_STIFFNESS));
      lastPushAt = performance.now();
      animate();
    }
    function animate() {
      if (frame !== 0) {
        return;
      }
      lastFrame = performance.now();
      frame = window.requestAnimationFrame(step);
    }
    function step(now: number) {
      // A frame's timestamp is when the frame began, which can be just before animate() ran.
      const elapsed = Math.max(0, now - lastFrame);
      lastFrame = now;
      // Held while pushes keep coming; once they stop, the bar heads straight back to rest. There
      // is no "gesture over" event to wait for.
      if (!holding && now - lastPushAt > PUSH_HOLD_MS) {
        target = 0;
      }
      // Up or down, the bar moves at the same steady speed, never jumping.
      const travel = (MAX_LIFT * elapsed) / LIFT_TRAVEL_MS;
      shown += Math.max(-travel, Math.min(travel, target - shown));
      root.style.setProperty("--landing-consent-lift", `${shown}px`);
      frame = target === 0 && shown === 0 ? 0 : window.requestAnimationFrame(step);
    }
    function letGo() {
      holding = false;
      lastPushAt = performance.now();
      animate();
    }

    // The Book a call panel scrolls as usual, and keys typed into a field are text, not scrolling.
    function exempt(event: Event) {
      return (
        event.target instanceof Element &&
        event.target.closest(
          '[role="dialog"], input, textarea, select, [contenteditable="true"]',
        ) !== null
      );
    }
    function onWheel(event: WheelEvent) {
      if (exempt(event)) {
        return;
      }
      event.preventDefault();
      // Firefox can count in lines rather than pixels.
      const strength = Math.abs(
        event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY,
      );
      // A trackpad's momentum is a run of ever weaker events after the fingers lift; only a new
      // gesture, or one at least as strong as the last, is the visitor pushing.
      const pushing = event.timeStamp - lastWheelAt > 100 || strength >= lastWheel;
      lastWheel = strength;
      lastWheelAt = event.timeStamp;
      if (pushing) {
        push(strength);
      }
    }
    function onTouchStart(event: TouchEvent) {
      touchStartY = event.touches[0].clientY;
      holding = true;
    }
    function onTouchMove(event: TouchEvent) {
      if (exempt(event)) {
        return;
      }
      event.preventDefault();
      if (reducedMotion) {
        return;
      }
      // The bar follows the finger, by how far it has dragged since touching down.
      target = lifted(touchStartY - event.touches[0].clientY, DRAG_STIFFNESS);
      animate();
    }
    function onKeyDown(event: KeyboardEvent) {
      const distance = SCROLL_KEY_DISTANCES.get(event.key);
      if (distance === undefined || exempt(event)) {
        return;
      }
      // Space presses a focused button, such as Accept, rather than scrolling.
      if (
        event.key === " " &&
        event.target instanceof Element &&
        event.target.closest('button, [role="button"], summary') !== null
      ) {
        return;
      }
      event.preventDefault();
      push(distance);
    }
    // Not passive, or the browser would scroll before the listener could stop it.
    const options = { passive: false };
    window.addEventListener("wheel", onWheel, options);
    window.addEventListener("touchstart", onTouchStart);
    window.addEventListener("touchmove", onTouchMove, options);
    window.addEventListener("touchend", letGo);
    window.addEventListener("touchcancel", letGo);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("wheel", onWheel);
      swallowWheelGesture(lastWheelAt);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", letGo);
      window.removeEventListener("touchcancel", letGo);
      window.removeEventListener("keydown", onKeyDown);
      window.cancelAnimationFrame(frame);
      root.style.removeProperty("--landing-consent-lift");
    };
  }, [open]);
  return (
    <section
      ref={bar}
      data-backoffice-root
      // The Book a call pill moves into the bar while this is present.
      data-landing-consent-open={open ? "" : undefined}
      aria-labelledby="analytics-consent-title"
      // Kept mounted so it can fade out too. Closed, it is invisible once the fade ends, which also
      // takes it out of the tab order and the accessibility tree.
      inert={!open}
      className={cn(
        // Below the pill (z-40), which sits over its right end. The bottom padding clears a phone's
        // home indicator. From sm up the right padding reserves the pill's width, its offset from
        // the screen's edge and a gap, or the page's padding where there is no pill; the bar is at
        // least as tall as the pill with room above and below. The ::after continues the bar below
        // the screen's edge, for the nudge to lift it without a gap. From sm up the left padding
        // grows to the page column's edge, but no wider than the pill's reserve, so the content
        // starts where the page's does and is centred on it once the screen is wide enough.
        // --consent-width is the content's column, padding included: the page's, and wider than it
        // from 2xl up, where the page's would leave the bar mostly empty.
        "fixed inset-x-0 bottom-0 z-30 [--consent-width:var(--container-landing)] 2xl:[--consent-width:1760px] border-t border-[var(--bo-border)] bg-[var(--bo-panel)] px-page pt-space-300 pb-[calc(var(--spacing-space-300)+env(safe-area-inset-bottom))] font-sans text-[var(--bo-fg)] shadow-[0_-0.25rem_1rem_rgb(17_24_39/0.14),0_-2rem_5rem_rgb(17_24_39/0.28),0_-6rem_12rem_rgb(17_24_39/0.26),0_-14rem_26rem_rgb(17_24_39/0.24),0_-26rem_44rem_rgb(17_24_39/0.2),0_-40rem_64rem_rgb(17_24_39/0.16)] transition-[opacity,visibility] duration-200 ease-out sm:min-h-[calc(var(--landing-book-a-call-height,0px)+var(--spacing-space-300)*2)] translate-y-[calc(var(--landing-consent-lift,0px)*-1)] after:absolute after:inset-x-0 after:top-full after:h-space-400 after:bg-[var(--bo-panel)] sm:pr-[max(var(--spacing-page),calc(var(--landing-book-a-call-width,0px)+var(--spacing-space-300)*2))] sm:pl-[max(var(--spacing-page),min(calc(var(--landing-book-a-call-width,0px)+var(--spacing-space-300)*2),calc((100%-var(--consent-width))/2+var(--spacing-page))))]",
        open ? "visible opacity-100" : "invisible opacity-0",
      )}
    >
      {/* No wider than its column inside the padding, so the text and buttons stay together on a
          wide screen. */}
      <div className="mx-auto flex w-full max-w-[calc(var(--consent-width)-var(--spacing-page)*2)] flex-wrap items-center gap-x-space-400 gap-y-space-200">
        <div className="min-w-48 flex-1 text-pretty">
          <p id="analytics-consent-title" className="text-sm leading-5 font-medium">
            {copy.title}
          </p>
          <p className="mt-space-050 max-w-[52rem] text-[13px] leading-5 text-[var(--bo-muted)]">
            {copy.body}{" "}
            {/* The legal pages are English only, so the link says what language it opens. */}
            <a
              href={`${origins.site}/legal/privacy`}
              hrefLang="en"
              className="underline underline-offset-2 hover:text-[var(--bo-fg)]"
            >
              {copy.privacy}
            </a>
            .
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-space-150">
          <PillButton variant="filled" size="default" ring={false} onClick={onAllow}>
            <PillLabel>{copy.allow}</PillLabel>
          </PillButton>
          <PillButton variant="outlined" size="default" ring={false} onClick={onDecline}>
            <PillLabel>{copy.decline}</PillLabel>
          </PillButton>
        </div>
      </div>
    </section>
  );
}
