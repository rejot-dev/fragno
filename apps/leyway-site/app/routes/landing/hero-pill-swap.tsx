import { type ReactNode, useEffect, useState } from "react";

// Long enough to read a post's title before it leaves.
const SWAP_MS = 4000;

/**
 * Two pills taking turns in one place: every few seconds the shown one slides out sideways as the
 * other slides in after it, like a swipe. Both are laid in the same cell, so the place is as wide as the wider one
 * and nothing around it moves. The hidden one is inert, so only the pill on screen can be clicked
 * or tabbed to, and the turn waits while the pointer or the keyboard's focus is on the shown one.
 * Dots under them show whose turn it is, and a click on one shows its pill; the labels name each
 * pill for the dots.
 */
export function HeroPillSwap({
  first,
  firstLabel,
  second,
  secondLabel,
}: {
  first: ReactNode;
  firstLabel: string;
  second: ReactNode;
  secondLabel: string;
}) {
  const [shown, setShown] = useState<"first" | "second">("first");
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held) {
      // Nothing to clean up: no timer runs while the turn is held.
      return undefined;
    }
    const timer = setInterval(() => {
      setShown((current) => (current === "first" ? "second" : "first"));
    }, SWAP_MS);
    return () => {
      clearInterval(timer);
    };
  }, [held]);
  return (
    <div
      className="relative grid max-w-full justify-items-center px-page"
      onPointerEnter={() => {
        setHeld(true);
      }}
      onPointerLeave={() => {
        setHeld(false);
      }}
      onFocus={() => {
        setHeld(true);
      }}
      onBlur={() => {
        setHeld(false);
      }}
    >
      {/* The pills lie side by side like their dots: the first waits on the left and the second on
          the right, so going to the second swipes right to left and going back swipes the other
          way. */}
      <Turn shown={shown === "first"} away="-translate-x-space-600">
        {first}
      </Turn>
      <Turn shown={shown === "second"} away="translate-x-space-600">
        {second}
      </Turn>
      {/* One dot per pill, the shown one's drawn out into a dash. They hang under the pills, in
          the room between them and what follows, so they take no room of their own. A click
          lands while the pointer is over this place, where the turns already wait, so the chosen
          pill stays until the pointer leaves. */}
      <div className="absolute top-full left-1/2 flex -translate-x-1/2">
        <Dot
          label={firstLabel}
          shown={shown === "first"}
          onShow={() => {
            setShown("first");
          }}
        />
        <Dot
          label={secondLabel}
          shown={shown === "second"}
          onShow={() => {
            setShown("second");
          }}
        />
      </div>
    </div>
  );
}

function Turn({ shown, away, children }: { shown: boolean; away: string; children: ReactNode }) {
  return (
    <div
      inert={!shown}
      // Eased out, so a pill settles rather than snaps. Both move at once, as one swipe.
      className={`col-start-1 row-start-1 flex max-w-full min-w-0 transition-[opacity,translate,filter] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${shown ? "blur-0 opacity-100" : `opacity-0 blur-[2px] ${away}`}`}
    >
      {children}
    </div>
  );
}

function Dot({ label, shown, onShow }: { label: string; shown: boolean; onShow: () => void }) {
  return (
    // The padding is the button's reach: the dot itself is too small to aim at.
    <button
      type="button"
      aria-label={label}
      aria-pressed={shown}
      onClick={onShow}
      className="group/dot cursor-pointer px-space-025 py-space-100 outline-none"
    >
      <span
        className={`block h-1 rounded-full transition-[width,background-color] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] group-focus-visible/dot:outline-2 group-focus-visible/dot:outline-offset-2 group-focus-visible/dot:outline-white motion-reduce:transition-none ${shown ? "w-3 bg-white" : "w-1 bg-white/40 group-hover/dot:bg-white/70"}`}
      />
    </button>
  );
}
