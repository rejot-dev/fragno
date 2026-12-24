import { Dialog } from "@base-ui/react/dialog";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { cn } from "../../cn";
import niklasKorsUrl from "../../team-portraits/niklas-kors.webp?url";
import wilcoKruijerUrl from "../../team-portraits/wilco-kruijer.webp?url";
import { IconButton } from "../controls/button";
import { pillClassName, PillLabel } from "../controls/pill-button";
import { type Locale, useLocale } from "../i18n/locale";
import { Icon } from "../icon";

type Person = "wilco-kruijer" | "niklas-kors";

// The people a visitor may book a call with, in the order the panel lists them, the About page's
// team order: each one's booking page is the Google Meet appointments package in their own personal Leyway workspace, built
// public. A page's site.json names the origins that may frame it, https://leyway.com among them;
// elsewhere the browser refuses the frame.
const PEOPLE: Record<Person, { name: string; portrait: string; bookingUrl: string }> = {
  "wilco-kruijer": {
    name: "Wilco Kruijer",
    portrait: wilcoKruijerUrl,
    bookingUrl: "https://cobalt-breezy-swan-public.ley.run/google-meet-appointments/booking.site/",
  },
  "niklas-kors": {
    name: "Niklas Kors",
    portrait: niklasKorsUrl,
    bookingUrl: "https://upright-magic-tuna-public.ley.run/google-meet-appointments/booking.site/",
  },
};

const COPY: Record<
  Locale,
  {
    open: string;
    choose: string;
    roles: Record<Person, string>;
    callWith: (name: string) => string;
    back: string;
    close: string;
  }
> = {
  en: {
    open: "Book a call",
    choose: "Who would you like to talk to?",
    roles: { "wilco-kruijer": "Founder", "niklas-kors": "Founding engineer" },
    callWith: (name) => `Book a call with ${name}`,
    back: "Choose someone else",
    close: "Close",
  },
  nl: {
    open: "Plan een gesprek",
    choose: "Met wie wil je praten?",
    roles: { "wilco-kruijer": "Oprichter", "niklas-kors": "Founding engineer" },
    callWith: (name) => `Plan een gesprek met ${name}`,
    back: "Kies iemand anders",
    close: "Sluiten",
  },
};

/**
 * A "Book a call" pill in the bottom right corner of Leyway's public pages, opening a panel above
 * it the way a chat widget opens: the visitor first picks who to talk to, then books on that
 * person's page. The panel leaves the page usable, and clicking the page doesn't close it, so a
 * visitor reading on keeps a half-filled form. On a phone it fills the screen.
 */
export function LandingBookACall() {
  const copy = COPY[useLocale()];
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState<Person | null>(null);
  // Every booking page starts loading as the panel first opens, so the one the visitor picks shows
  // its free times at once.
  const [opened, setOpened] = useState(false);
  const fullScreen = useFullScreenPanel();
  const pill = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = pill.current;
    if (element === null) {
      return undefined;
    }
    // The analytics consent bar (analytics-consent.tsx) makes room for the pill at its right end,
    // and is at least as tall as it.
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      root.style.setProperty("--landing-book-a-call-width", `${element.offsetWidth}px`);
      root.style.setProperty("--landing-book-a-call-height", `${element.offsetHeight}px`);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--landing-book-a-call-width");
      root.style.removeProperty("--landing-book-a-call-height");
    };
  }, []);
  return (
    <Dialog.Root
      // Where the panel fills the screen it holds focus as a modal; beside the page, the page stays
      // in reach.
      modal={fullScreen}
      disablePointerDismissal={true}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setOpened(true);
        }
      }}
    >
      {/* Pinned close in the corner of whichever page shows it, nearer than the page's column, as
          a chat widget sits; the panel opens at the same offsets. A root of the theme of its own,
          stepping away while the panel is open. The pill's ring CSS positions it relative, over
          any utility, so this wrapper pins it. */}
      <div
        ref={pill}
        data-backoffice-root
        // Faded out, it leaves the tab order too; the dialog returns focus to it on closing.
        inert={open}
        // While the analytics consent bar is open, the pill rises to just above it on a phone, and
        // from sm up centers itself in the room the bar keeps for it at its right end.
        className="fixed right-space-200 bottom-space-200 z-40 font-sans transition-[opacity,translate,bottom] duration-200 ease-out has-[[data-popup-open]]:pointer-events-none has-[[data-popup-open]]:translate-y-space-100 has-[[data-popup-open]]:opacity-0 sm:right-space-300 sm:bottom-space-300 max-sm:[:root:has([data-landing-consent-open])_&]:bottom-[calc(var(--landing-consent-bar-height)+var(--spacing-space-200))] sm:[:root:has([data-landing-consent-open])_&]:bottom-[calc((var(--landing-consent-bar-height)-var(--landing-book-a-call-height))/2)]"
      >
        {/* Its ink swapped, the filled pill draws white with the ink as its label, as the About
            closing's does, in the portraits' lavender ring; the shadow lifts it off the page, except
            while the analytics consent bar is open and the pill sits in or on it, lifting with the
            bar when it is pulled. The
            swap sits inside the root, whose own palette would otherwise win. */}
        <div className="flex rounded-full bg-[linear-gradient(135deg,#ece4ff,color-mix(in_srgb,var(--bo-brand-purple)_50%,#ffffff))] p-space-050 shadow-[0_0.75rem_2rem_rgb(17_24_39/0.18)] transition-shadow duration-200 [--bo-bg:#111827] [--bo-fg:#ffffff] [:root:has([data-landing-consent-open])_&]:translate-y-[calc(var(--landing-consent-lift,0px)*-1)] [:root:has([data-landing-consent-open])_&]:shadow-none">
          <Dialog.Trigger
            className={cn(
              pillClassName({ variant: "filled", size: "default", ring: true }),
              "focus-visible:outline-[#111827]",
            )}
          >
            <TeamFaces />
            <PillLabel>{copy.open}</PillLabel>
          </Dialog.Trigger>
        </div>
      </div>
      {/* Kept mounted from the first opening on, so the booking pages keep loading, and keep the
          visitor's place, while the panel is closed. */}
      <Dialog.Portal keepMounted={opened}>
        <Dialog.Popup
          data-backoffice-root
          className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[var(--bo-panel)] text-[var(--bo-fg)] transition-[opacity,translate] duration-200 ease-out outline-none data-[ending-style]:translate-y-space-200 data-[ending-style]:opacity-0 data-[starting-style]:translate-y-space-200 data-[starting-style]:opacity-0 sm:inset-auto sm:right-space-300 sm:bottom-space-300 sm:h-[min(44rem,calc(100dvh-var(--spacing-space-800)))] sm:w-[26rem] sm:rounded-2xl sm:border sm:border-[var(--bo-border)] sm:shadow-[0_1.5rem_4rem_rgb(17_24_39/0.24)] [&[hidden]]:hidden"
        >
          {person === null ? (
            <PersonChoice
              onChoose={(chosen) => {
                setPerson(chosen);
              }}
            />
          ) : (
            <BookingHeader
              person={person}
              onBack={() => {
                setPerson(null);
              }}
            />
          )}
          {opened
            ? (Object.keys(PEOPLE) as Person[]).map((each) => (
                <BookingFrame key={each} person={each} shown={each === person} />
              ))
            : null}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * The people behind the call, overlapping at the pill's leading edge, with a dot that says they're
 * around. The stack's negative margin pulls the faces toward the pill's edge, about as far from it
 * as from the pill's top and bottom. On hover the faces fan apart. The first, the founder, lies on top of the
 * others, which would otherwise paint over it in document order.
 */
function TeamFaces() {
  return (
    <span className="relative -ml-space-100 flex">
      {(Object.keys(PEOPLE) as Person[]).map((person, index) => (
        <img
          key={person}
          src={PEOPLE[person].portrait}
          alt=""
          width={800}
          height={800}
          decoding="async"
          className={cn(
            "size-8 rounded-full bg-[#ece4ff] ring-2 ring-white transition-[margin] duration-200 ease-out",
            index === 0 ? "relative z-10" : "-ml-space-150 group-hover/pill:-ml-space-050",
          )}
        />
      ))}
      <span className="absolute right-0 bottom-0 z-20 flex size-2.5">
        <span className="absolute inset-0 animate-ping rounded-full bg-[#22c55e] opacity-60 motion-reduce:hidden" />
        <span className="relative size-full rounded-full bg-[#22c55e] ring-2 ring-white" />
      </span>
    </span>
  );
}

// Tailwind's sm breakpoint, below which the panel's classes fill the screen.
const FULL_SCREEN_QUERY = "(width < 40rem)";

/** Whether the panel fills the screen. Rendered on the server as the wider page's. */
function useFullScreenPanel(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(FULL_SCREEN_QUERY);
      query.addEventListener("change", onChange);
      return () => {
        query.removeEventListener("change", onChange);
      };
    },
    () => window.matchMedia(FULL_SCREEN_QUERY).matches,
    () => false,
  );
}

/** The panel's first step: who the visitor wants to talk to. */
function PersonChoice({ onChoose }: { onChoose: (person: Person) => void }) {
  const copy = COPY[useLocale()];
  return (
    <>
      <PanelHeader
        leading={
          // Where the next step shows the person, the call itself stands in, in the same ring.
          <Ring className="size-10">
            <span className="flex size-full items-center justify-center rounded-full bg-white text-[#111827]">
              <Icon name="video" className="size-4" />
            </span>
          </Ring>
        }
        title={copy.open}
        subtitle={`${copy.choose} · Google Meet`}
        actions={<CloseButton />}
      />
      <ul className="flex flex-col gap-space-100 overflow-y-auto p-space-200">
        {(Object.keys(PEOPLE) as Person[]).map((person) => (
          <li key={person}>
            <button
              type="button"
              onClick={() => {
                onChoose(person);
              }}
              className="group flex w-full cursor-pointer items-center gap-space-200 rounded-xl border border-[var(--bo-border)] bg-[var(--bo-bg)] p-space-200 text-left transition-[border-color,background-color] duration-150 ease-out hover:border-[var(--bo-border-strong)] hover:bg-[var(--bo-panel-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bo-fg)]"
            >
              <Portrait person={person} className="size-14" />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{PEOPLE[person].name}</span>
                <span className="block text-sm text-[var(--bo-muted)]">{copy.roles[person]}</span>
              </span>
              <Icon
                name="chevron-right"
                className="size-4 text-[var(--bo-muted)] transition-transform duration-150 ease-out group-hover:translate-x-0.5"
              />
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The bar above the chosen person's booking page, leading back to the choice. */
function BookingHeader({ person, onBack }: { person: Person; onBack: () => void }) {
  const copy = COPY[useLocale()];
  return (
    <PanelHeader
      leading={
        <>
          <IconButton label={copy.back} onClick={onBack}>
            <Icon name="chevron-left" className="size-4" />
          </IconButton>
          <Portrait person={person} className="size-10" />
        </>
      }
      title={PEOPLE[person].name}
      subtitle={`${copy.roles[person]} · Google Meet`}
      actions={<CloseButton />}
    />
  );
}

/** A person's booking page, loading out of sight until the visitor picks them. */
function BookingFrame({ person, shown }: { person: Person; shown: boolean }) {
  const copy = COPY[useLocale()];
  const { name, bookingUrl } = PEOPLE[person];
  return (
    // What the booking page needs and no more: its scripts, requests to its own origin, its form,
    // and the Meet link in a tab of its own; never navigating this page.
    <iframe
      src={bookingUrl}
      title={copy.callWith(name)}
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
      className={shown ? "w-full flex-1 border-0" : "hidden"}
    />
  );
}

/** The bar atop each of the panel's steps, so moving between them changes only what it names. */
function PanelHeader({
  leading,
  title,
  subtitle,
  actions,
}: {
  leading: ReactNode;
  title: string;
  subtitle: string;
  actions: ReactNode;
}) {
  return (
    <div className="flex flex-none items-center gap-space-100 border-b border-[var(--bo-border)] p-space-150">
      {leading}
      <div className="min-w-0 flex-1">
        <Dialog.Title className="truncate text-sm font-semibold">{title}</Dialog.Title>
        <Dialog.Description className="truncate text-xs text-[var(--bo-muted)]">
          {subtitle}
        </Dialog.Description>
      </div>
      {actions}
    </div>
  );
}

function CloseButton() {
  const copy = COPY[useLocale()];
  return (
    <Dialog.Close
      render={
        <IconButton label={copy.close}>
          <Icon name="x" className="size-4" />
        </IconButton>
      }
    />
  );
}

/** A person's portrait from the team section, on white in its lavender ring. */
function Portrait({ person, className }: { person: Person; className: string }) {
  return (
    <Ring className={className}>
      <img
        src={PEOPLE[person].portrait}
        alt=""
        width={800}
        height={800}
        decoding="async"
        className="size-full rounded-full bg-white"
      />
    </Ring>
  );
}

/** The team section's lavender ring round a circle, a hair wide at this size. */
function Ring({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span
      className={cn(
        "flex-none rounded-full bg-[linear-gradient(135deg,#ece4ff,color-mix(in_srgb,var(--bo-brand-purple)_50%,#ffffff))] p-space-025",
        className,
      )}
    >
      {children}
    </span>
  );
}
