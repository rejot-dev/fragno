import { useEffect, useState } from "react";

const STORAGE_KEY = "landing-font-picker";

// Heading fonts to try against the page, from Google Fonts. Plus Jakarta Sans, the landing page's
// heading font, and Outfit, the theme's, load with the page and need no stylesheet.
const LOCAL_FONTS = ["Plus Jakarta Sans", "Outfit"] as const;
const FONTS = [
  ...LOCAL_FONTS,
  "Inter Tight",
  "Manrope",
  "DM Sans",
  "Sora",
  "Space Grotesk",
  "Geist",
  "Instrument Sans",
  "Bricolage Grotesque",
  "Onest",
  "Urbanist",
  "Lexend",
  "Fraunces",
  "Instrument Serif",
] as const;

type Font = (typeof FONTS)[number];

// "Page" keeps each heading's own weight; a number sets every heading to it.
const WEIGHTS = ["Page", "300", "400", "500", "600", "700"] as const;

type Weight = (typeof WEIGHTS)[number];

type Choice = { font: Font; weight: Weight };

const SHIPPED: Choice = { font: "Plus Jakarta Sans", weight: "Page" };

/**
 * A development panel for trying heading fonts on the live page: Shift+F or `?font` opens it, and
 * the page's headings switch font, and optionally weight, as you choose. The choice is remembered
 * in this browser, so it survives a reload; "Reset" returns to the font the page ships with.
 * Only the headings change: the body font stays.
 */
export function LandingFontPicker() {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<Choice>(SHIPPED);

  useEffect(() => {
    setOpen(new URLSearchParams(window.location.search).has("font"));
    setChoice(readRemembered());

    function toggle(event: KeyboardEvent) {
      if (!event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (event.key !== "F" || isTyping(event.target)) {
        return;
      }
      setOpen((current) => !current);
    }
    window.addEventListener("keydown", toggle);
    return () => {
      window.removeEventListener("keydown", toggle);
    };
  }, []);

  useEffect(() => {
    applyChoice(choice);
    remember(choice);
  }, [choice]);

  if (!open) {
    return null;
  }
  return (
    <div className="fixed right-space-150 bottom-space-150 z-[61] flex w-72 flex-col gap-space-150 rounded-md bg-[#0b0b0a]/90 p-space-150 text-xs text-white shadow-lg backdrop-blur">
      <div className="flex items-center justify-between">
        <span className="font-semibold">Heading font</span>
        <span className="text-white/50">Shift+F</span>
      </div>
      <label className="flex flex-col gap-space-050">
        <span className="text-white/60">Font</span>
        <select
          value={choice.font}
          onChange={(event) => {
            setChoice({ ...choice, font: fontNamed(event.target.value) });
          }}
          className="rounded-sm bg-white/10 px-space-100 py-space-050 text-white"
        >
          {FONTS.map((font) => (
            <option key={font} value={font} className="text-black">
              {font}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-col gap-space-050">
        <span className="text-white/60">Weight</span>
        <div className="flex flex-wrap gap-space-050">
          {WEIGHTS.map((weight) => (
            <button
              key={weight}
              type="button"
              onClick={() => {
                setChoice({ ...choice, weight });
              }}
              className={`rounded-sm px-space-100 py-space-050 ${choice.weight === weight ? "bg-white text-black" : "bg-white/10 hover:bg-white/20"}`}
            >
              {weight}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-space-100">
        {/* Previous and next, to step through the fonts quickly while looking at the page. */}
        <div className="flex gap-space-050">
          <button
            type="button"
            onClick={() => {
              setChoice({ ...choice, font: stepFont(choice.font, -1) });
            }}
            className="rounded-sm bg-white/10 px-space-100 py-space-050 hover:bg-white/20"
          >
            ← Prev
          </button>
          <button
            type="button"
            onClick={() => {
              setChoice({ ...choice, font: stepFont(choice.font, 1) });
            }}
            className="rounded-sm bg-white/10 px-space-100 py-space-050 hover:bg-white/20"
          >
            Next →
          </button>
        </div>
        <button
          type="button"
          onClick={() => {
            setChoice(SHIPPED);
          }}
          className="text-white/60 underline hover:text-white"
        >
          Reset
        </button>
      </div>
    </div>
  );
}

// Overrides the heading font, which the site's body sets, on the landing page's root, which every
// `font-heading` heading reads, and pins every heading's weight when one is chosen.
function applyChoice(choice: Choice) {
  const root = document.querySelector<HTMLElement>("[data-backoffice-root]");
  if (root === null) {
    return;
  }
  if (choice.font === SHIPPED.font) {
    root.style.removeProperty("--font-heading");
  } else {
    loadFont(choice.font);
    root.style.setProperty(
      "--font-heading",
      `"${choice.font}", ui-sans-serif, system-ui, sans-serif`,
    );
  }
  let pin = document.getElementById("landing-font-picker-weight");
  if (choice.weight === "Page") {
    pin?.remove();
    return;
  }
  if (pin === null) {
    pin = document.createElement("style");
    pin.id = "landing-font-picker-weight";
    document.head.appendChild(pin);
  }
  pin.textContent = `.font-heading, .legal-document :where(h1, h2, h3) { font-weight: ${choice.weight} !important; }`;
}

function loadFont(font: Font) {
  if (LOCAL_FONTS.some((local) => local === font)) {
    return;
  }
  const id = `landing-font-picker-${font.replaceAll(" ", "-")}`;
  if (document.getElementById(id) !== null) {
    return;
  }
  const link = document.createElement("link");
  link.id = id;
  link.rel = "stylesheet";
  // Serifs like Instrument Serif ship one weight; asking for a range they lack fails the request.
  const axis = font === "Instrument Serif" ? "" : ":wght@300;400;500;600;700";
  link.href = `https://fonts.googleapis.com/css2?family=${font.replaceAll(" ", "+")}${axis}&display=swap`;
  document.head.appendChild(link);
}

function stepFont(font: Font, step: number) {
  const index = FONTS.indexOf(font);
  return FONTS[(index + step + FONTS.length) % FONTS.length];
}

function fontNamed(name: string) {
  const font = FONTS.find((candidate) => candidate === name);
  if (font === undefined) {
    throw new Error(`Unknown heading font: ${name}`);
  }
  return font;
}

function isTyping(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

// Storage can be unavailable (private windows, blocked site data); the picker then starts from the
// shipped font. A remembered value from an older list falls back the same way.
function readRemembered(): Choice {
  try {
    const [font, weight] = (window.localStorage.getItem(STORAGE_KEY) ?? "").split("|");
    return {
      font: FONTS.find((candidate) => candidate === font) ?? SHIPPED.font,
      weight: WEIGHTS.find((candidate) => candidate === weight) ?? SHIPPED.weight,
    };
  } catch {
    return SHIPPED;
  }
}

function remember(choice: Choice) {
  try {
    window.localStorage.setItem(STORAGE_KEY, `${choice.font}|${choice.weight}`);
  } catch {
    // The choice still applies for this page view.
  }
}
