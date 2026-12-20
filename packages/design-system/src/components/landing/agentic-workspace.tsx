import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { cn } from "../../cn";
import slackUrl from "../../connection-icons/slack.svg?url";
import { AgentFace } from "../brand/agent-face";
import { LeywayMark } from "../brand/leyway-mark";
import { prefersReducedMotion } from "../controls/appearance-preferences";
import { Icon, type IconName } from "../icon";
import { Surface } from "../layout/surface";
import { LandingHeroDawn, LandingHeroRange } from "./hero-range";
import {
  LANDING_SECTION_INTRO_CLASS_NAME,
  LANDING_SECTION_TITLE_CLASS_NAME,
  LandingColumn,
} from "./landing-section";
import { LandingReveal, type LandingRevealFrom } from "./reveal";

// The page explains a concept that is not built yet, so every person, message, and decision on it
// is invented: an illustrative company, not a customer's. Its blocks are drawn the way the
// homepage's feature cards are (LandingHowItWorks): a quiet, gray screen on a dotted stage, with
// color only where a real logo or the agent's face brings it.

type PersonId = "maya" | "joris" | "sanne" | "omar" | "lena" | "ravi" | "jonas";

const PEOPLE = {
  maya: { name: "Maya", role: "Operations" },
  joris: { name: "Joris", role: "Finance" },
  sanne: { name: "Sanne", role: "Sales" },
  omar: { name: "Omar", role: "Engineering" },
  lena: { name: "Lena", role: "People" },
  ravi: { name: "Ravi", role: "Support" },
  jonas: { name: "Jonas", role: "Design" },
} satisfies Record<PersonId, { name: string; role: string }>;

type Channel = "slack" | "sms" | "email" | "digest";

const CHANNELS = {
  slack: { icon: null, label: "Slack" },
  sms: { icon: "smartphone", label: "SMS" },
  email: { icon: "mail", label: "Email" },
  digest: { icon: "inbox", label: "Digest" },
} satisfies Record<Channel, { icon: IconName | null; label: string }>;

// A card of the app, a disc on a drawing, and the gray of something under way, as the homepage's
// feature cards draw them.
const APP_CARD_CLASS_NAME =
  "overflow-hidden rounded-lg border border-[color:var(--bo-border)] bg-[var(--bo-panel)] shadow-[0_1px_2px_rgb(0_0_0/0.04)]";
const DISC_CLASS_NAME =
  "grid size-11 place-items-center rounded-full border border-[color:var(--bo-border)] bg-[var(--bo-panel)] shadow-[0_2px_8px_rgb(0_0_0/0.06)]";
const ACTIVE_INK = "color-mix(in srgb, var(--bo-ink) 50%, var(--bo-panel))";
const PANEL_LABEL_CLASS_NAME =
  "text-[9px] font-semibold tracking-[0.18em] text-[var(--bo-muted-2)] uppercase";
// A name under or over a disc, on the card's white so a line under it does not run through it.
const NODE_LABEL_CLASS_NAME =
  "rounded-md border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-100 py-space-025 text-xs leading-4 font-semibold whitespace-nowrap text-[var(--bo-fg)]";

/**
 * Calls `onChange` whenever reduced motion may have changed: the system's preference, or the choice
 * in the appearance menu, which is kept on the root element.
 */
function subscribeToReducedMotion(onChange: () => void): () => void {
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", onChange);
  const choice = new MutationObserver(onChange);
  choice.observe(document.documentElement, { attributeFilter: ["data-reduced-motion"] });
  return () => {
    query.removeEventListener("change", onChange);
    choice.disconnect();
  };
}

/**
 * Whether motion is reduced, following the preference as it changes while the page is open. The
 * server cannot know it, so the page renders still and only starts moving once the browser says it
 * may.
 */
function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion, () => true);
}

/**
 * Whether the element is on screen, more than a third of it, so a scene plays only while it can be
 * seen.
 */
function useInView(ref: RefObject<HTMLElement | null>): boolean {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (element === null) {
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        setInView(entries.some((entry) => entry.isIntersecting));
      },
      { threshold: 0.35 },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [ref]);
  return inView;
}

/**
 * Steps through a scene while it is on screen, dwelling `durations[step]` on each step, and starts
 * over after the last. The page renders the last step, the finished scene, so without scripts and
 * with reduced motion the scene simply stands there complete; reducing motion mid-scene finishes
 * it.
 */
function useStepLoop(ref: RefObject<HTMLElement | null>, durations: readonly number[]): number {
  const last = durations.length - 1;
  const [step, setStep] = useState(last);
  const reduced = useReducedMotion();
  const playing = useInView(ref) && !reduced;
  const started = useRef(false);
  useEffect(() => {
    if (!playing) {
      return undefined;
    }
    // The first time it comes into view, the scene starts from its beginning.
    if (!started.current) {
      started.current = true;
      setStep(0);
      return undefined;
    }
    const timeout = window.setTimeout(() => {
      setStep((current) => (current + 1) % durations.length);
    }, durations[step]);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [playing, step, durations]);
  return reduced ? last : step;
}

/**
 * Steps through `count` choices, one every `ms`, while the element is on screen; holds still on the
 * first with reduced motion, also when it is reduced while the page is open.
 */
function useTour(ref: RefObject<HTMLElement | null>, count: number, ms: number): number {
  const [index, setIndex] = useState(0);
  const reduced = useReducedMotion();
  const playing = useInView(ref) && !reduced;
  useEffect(() => {
    if (!playing) {
      return undefined;
    }
    const interval = window.setInterval(() => {
      setIndex((current) => (current + 1) % count);
    }, ms);
    return () => {
      window.clearInterval(interval);
    };
  }, [playing, count, ms]);
  return reduced ? 0 : index;
}

/** Fades a part of a scene in once the scene reaches it, keeping its space so nothing jumps. */
function shown(visible: boolean): string {
  return cn(
    "transition-[opacity,translate] duration-500 ease-out motion-reduce:transition-none",
    visible ? "opacity-100" : "translate-y-space-100 opacity-0",
  );
}

/**
 * An internal concept page: Leyway as a company's agentic workspace, where everyone's seat comes
 * with a personal agent and people reach each other through those agents. Shared directly, not
 * linked from the site.
 */
export function LandingAgenticWorkspace() {
  return (
    <>
      <Hero />
      <div className="space-y-section py-section">
        <section aria-labelledby="concept-seats">
          <LandingColumn>
            <CenteredHeading id="concept-seats" title="Everyone at work, one mention away.">
              Every seat on Leyway comes with a personal assistant. Mention a colleague and your
              request goes to their assistant, which knows how and when to reach them.
            </CenteredHeading>
            {/* A bento like the homepage's: the company tall on the left, mentioning and being
                reached stacked beside it. Stacked on narrow screens. */}
            <ol className="mt-heading grid grid-cols-[minmax(0,1fr)] gap-cards md:grid-cols-[repeat(2,minmax(0,1fr))]">
              <ConceptCard
                title="Every seat comes with an assistant."
                body="Each person’s assistant works in their own workspace, with their own tools. The assistants talk to each other through Leyway, so colleagues stop writing to each other’s inboxes."
                stage="narrow"
                from="left"
                delay={0}
                className="md:row-span-2"
              >
                <OrgVisual />
              </ConceptCard>
              <ConceptCard
                title="Mention anyone with @."
                body="Type @joris and the request goes to Joris’s assistant, not to Joris. You never need to know whether he prefers Slack or a text."
                stage="narrow"
                from="right"
                delay={80}
                className=""
              >
                <MentionVisual />
              </ConceptCard>
              <ConceptCard
                title="Everyone sets how they are reached."
                body="Channels, quiet hours, who may interrupt, and what the assistant may answer by itself. Each assistant reads its person’s rules before it reaches out."
                stage="narrow"
                from="right"
                delay={160}
                className=""
              >
                <PreferencesVisual />
              </ConceptCard>
            </ol>
          </LandingColumn>
        </section>

        <section aria-labelledby="concept-decide">
          <LandingColumn>
            <CenteredHeading
              id="concept-decide"
              title="Their assistant decides whether, when, and how."
            >
              The receiving assistant weighs each request against its person’s day and rules. It
              breaks through when something is urgent, holds what can wait, and answers what it
              already knows.
            </CenteredHeading>
            {/* One column that may shrink below the diagrams' width, so on narrow screens the
                diagrams scroll inside their cards rather than widening the page. */}
            <ol className="mt-heading grid grid-cols-[minmax(0,1fr)] gap-cards">
              <ConceptCard
                title="From @joris to Joris."
                body="Maya’s assistant delivers the message to Joris’s assistant, which checks his calendar, his rules, and how urgent it is, then picks one channel and one moment to reach him."
                stage="wide"
                from="below"
                delay={0}
                className=""
              >
                <FlowVisual />
              </ConceptCard>
              <ConceptCard
                title="A day of requests, each weighed."
                body="An outage texts him through his focus time. A payment question never reaches him: his assistant answers it. A deadline waits for his meeting to end, and a nice-to-have waits for tomorrow’s digest."
                stage="wide"
                from="below"
                delay={0}
                className=""
              >
                <DayVisual />
              </ConceptCard>
            </ol>
          </LandingColumn>
        </section>

        <section aria-labelledby="concept-trust">
          <LandingColumn>
            <CenteredHeading id="concept-trust" title="Answers come back. Authority stays home.">
              Replies find their way to whoever asked, and a colleague’s message never lets anyone
              act in someone else’s workspace.
            </CenteredHeading>
            <ol className="mt-heading grid grid-cols-[minmax(0,1fr)] gap-cards md:grid-cols-[repeat(2,minmax(0,1fr))]">
              <ConceptCard
                title="Answers come back the same way."
                body="Joris answers on whichever channel reached him, and his assistant carries the answer back. Maya sees one thread in Leyway, and every step is recorded on both sides."
                stage="narrow"
                from="left"
                delay={0}
                className=""
              >
                <ReplyVisual />
              </ConceptCard>
              <ConceptCard
                title="A message, never a command."
                body="A delivered message runs in the recipient’s workspace with their permissions. The sender gains no access, and the assistant weighs what a colleague wrote; it never obeys it."
                stage="narrow"
                from="right"
                delay={80}
                className=""
              >
                <BoundaryVisual />
              </ConceptCard>
            </ol>
            <div className="mt-section border-t border-[color:var(--bo-border)] pt-heading">
              <p className="text-sm text-[var(--bo-muted)]">Every message between assistants</p>
              <ul className="mt-space-300 grid gap-x-cards gap-y-space-400 sm:grid-cols-2 lg:grid-cols-3">
                {TRUST_RULES.map((rule) => (
                  <li key={rule.title} className="flex gap-space-150">
                    <span className="grid size-6 shrink-0 place-items-center rounded-full border border-[color:var(--bo-border)] bg-[var(--bo-panel)]">
                      <Icon name={rule.icon} className="size-3" />
                    </span>
                    <div>
                      <p className="text-base">{rule.title}</p>
                      <p className="mt-space-025 text-base leading-relaxed text-pretty text-[var(--bo-muted)]">
                        {rule.body}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </LandingColumn>
        </section>

        <section aria-labelledby="concept-foundation">
          <LandingColumn>
            <h2 id="concept-foundation" className={LANDING_SECTION_TITLE_CLASS_NAME}>
              Most of the foundation is already there
            </h2>
            <p className={LANDING_SECTION_INTRO_CLASS_NAME}>
              Personal assistants, assistants asking each other across workspaces, and the replies
              between them run today. What is new is one primitive for messages between people, and
              the channels to deliver them.
            </p>
            <div className="mt-heading grid gap-cards lg:grid-cols-2">
              <FoundationList icon="check" title="Runs today" items={EXISTS} />
              <FoundationList icon="plus" title="To build" items={NEW_WORK} />
            </div>
          </LandingColumn>
        </section>

        <section aria-labelledby="concept-plan">
          <LandingColumn>
            <h2 id="concept-plan" className={LANDING_SECTION_TITLE_CLASS_NAME}>
              How we would build it
            </h2>
            <p className={LANDING_SECTION_INTRO_CLASS_NAME}>
              Each phase ships something people can use, starting with an experiment on what exists.
            </p>
            <div className="mt-heading">
              <PhaseTrack />
            </div>
          </LandingColumn>
        </section>

        <section aria-labelledby="concept-questions">
          <LandingColumn>
            <h2 id="concept-questions" className={LANDING_SECTION_TITLE_CLASS_NAME}>
              Open questions
            </h2>
            <ul className="mt-heading grid gap-cards sm:grid-cols-2">
              {OPEN_QUESTIONS.map((question) => (
                <li
                  key={question}
                  className="flex gap-space-150 border-t border-[color:var(--bo-border)] pt-space-200 text-base leading-relaxed text-pretty"
                >
                  <Icon
                    name="help-circle"
                    className="mt-space-050 size-4 shrink-0 text-[var(--bo-muted)]"
                  />
                  {question}
                </li>
              ))}
            </ul>
          </LandingColumn>
        </section>
      </div>

      {/* Closes on the homepage's light gray band, in the light theme's ink in both themes. */}
      <div className="overflow-hidden bg-[var(--bo-stone)] py-section text-[#111827] [--bo-bg:var(--bo-stone)] [--bo-fg:#111827] [--bo-muted:#56647a]">
        <LandingColumn>
          <section aria-labelledby="concept-closing">
            <h2
              id="concept-closing"
              className="max-w-4xl font-heading text-[clamp(2.25rem,4.6vw,4.25rem)] leading-[1] font-[560] tracking-[-0.03em] text-balance"
            >
              Talk to the company, not to its inboxes.
            </h2>
            <p className="mt-stack max-w-2xl text-base leading-relaxed text-pretty text-[var(--bo-muted)]">
              Every person reachable by name, every interruption weighed, and every request and
              answer on record.
            </p>
          </section>
        </LandingColumn>
      </div>
    </>
  );
}

/** A group's heading, centered over its blocks like the homepage's workflows section. */
function CenteredHeading({ id, title, children }: { id: string; title: string; children: string }) {
  return (
    <div className="mx-auto max-w-3xl text-center">
      <h2
        id={id}
        className="font-heading text-[clamp(2rem,3.6vw,3.25rem)] leading-[1.05] font-semibold tracking-[-0.03em] text-balance text-[var(--bo-ink)]"
      >
        {title}
      </h2>
      <p className="mt-stack text-base leading-relaxed text-pretty text-[var(--bo-muted)] sm:text-lg">
        {children}
      </p>
    </div>
  );
}

/**
 * A block as the homepage's feature cards draw one: its screen on a dotted stage inset in the
 * card, and its title and text under it. A narrow screen is centered on the stage at the width of
 * the homepage's; a wide one fills it.
 */
function ConceptCard({
  title,
  body,
  stage,
  from,
  delay,
  className,
  children,
}: {
  title: string;
  body: string;
  stage: "narrow" | "wide";
  from: LandingRevealFrom;
  delay: number;
  /** Where the card sits in its grid. */
  className: string;
  children: ReactNode;
}) {
  return (
    <li className={className}>
      <LandingReveal from={from} delay={delay} className="h-full">
        <Surface variant="screen" element="div" className="flex h-full flex-col p-space-100">
          {/* The screens illustrate the card's text, so they stay out of the reading order. */}
          <div
            aria-hidden="true"
            className="flex flex-1 items-center justify-center rounded-[6px] border border-[color:var(--bo-border)] bg-[color-mix(in_srgb,var(--bo-panel-2)_50%,var(--bo-panel))] [background-image:radial-gradient(color-mix(in_srgb,var(--bo-fg)_7%,transparent)_1px,transparent_1px)] [background-size:12px_12px] px-space-300 py-space-500"
          >
            <div className={stage === "narrow" ? "w-full max-w-md" : "w-full"}>{children}</div>
          </div>
          <div className="px-space-200 pt-space-300 pb-space-200">
            <h3 className="font-heading text-[clamp(1.375rem,2vw,1.75rem)] leading-[1.15] font-medium tracking-[-0.02em] text-balance text-[var(--bo-ink)]">
              {title}
            </h3>
            <p className="mt-space-100 max-w-2xl text-base leading-relaxed text-pretty text-[var(--bo-muted)]">
              {body}
            </p>
          </div>
        </Surface>
      </LandingReveal>
    </li>
  );
}

// Each person's agent wears the agent face in its own colors, so the drawings tell the agents
// apart: Maya's keeps the mark's own, the others turn its three colors a little each. Maya's sets
// nothing, as a variable set from itself would be invalid and leave the face blank.
const AGENT_COLORS = {
  maya: null,
  joris: ["#3b82f6", "#5eead4", "#6d5dfc"],
  sanne: ["#fb7185", "#fdba74", "#f43f5e"],
  omar: ["#34d399", "#bef264", "#0ea5e9"],
  lena: ["#c084fc", "#f9a8d4", "#7c3aed"],
  ravi: ["#f97316", "#fde047", "#ec4899"],
  jonas: ["#14b8a6", "#a7f3d0", "#6366f1"],
} satisfies Record<PersonId, readonly [string, string, string] | null>;

// How long the face's blink cycle runs (components.css), so each face can start anywhere in it.
const FACE_BLINK_MS = 4500;

/**
 * A person's assistant: the agent face, its gradient set from the person's colors through the
 * brand variables the face reads, so the face itself stays as it is everywhere else. The faces'
 * animations all start when the page does, so every face would blink and swirl in step; each one
 * here starts at its own point in them and runs a little faster or slower, so they drift apart.
 */
function PersonalAgentFace({
  person,
  size,
}: {
  person: PersonId;
  size: "message" | "bar" | "peel";
}) {
  const wrapper = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = wrapper.current;
    if (element === null || prefersReducedMotion()) {
      return;
    }
    // One offset and pace per face, so its two eyes still blink together.
    const offset = Math.random() * FACE_BLINK_MS;
    const pace = 0.8 + Math.random() * 0.4;
    for (const animation of element.getAnimations({ subtree: true })) {
      animation.currentTime = offset;
      animation.playbackRate = pace;
    }
  }, []);
  const colors = AGENT_COLORS[person];
  const style =
    colors === null
      ? undefined
      : ({
          "--bo-brand-pink": colors[0],
          "--bo-brand-yellow": colors[1],
          "--bo-brand-purple": colors[2],
        } as CSSProperties);
  return (
    <span ref={wrapper} className="contents" style={style}>
      <AgentFace size={size} motion="lively" />
    </span>
  );
}

/** A person as the drawings show them: their initial in a white disc. */
function PersonDisc({ person, size }: { person: PersonId; size: "sm" | "md" }) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center rounded-full border border-[color:var(--bo-border)] bg-[var(--bo-panel)] font-semibold text-[var(--bo-fg)]",
        size === "sm" ? "size-6 text-[10px]" : "size-11 text-sm shadow-[0_2px_8px_rgb(0_0_0/0.06)]",
      )}
    >
      {PEOPLE[person].name[0]}
    </span>
  );
}

function ChannelIcon({ channel, className }: { channel: Channel; className: string }) {
  const icon = CHANNELS[channel].icon;
  return icon === null ? (
    <img src={slackUrl} alt="" className={className} />
  ) : (
    <Icon name={icon} className={className} />
  );
}

function Mention({ children }: { children: string }) {
  return (
    <span className="rounded-[4px] bg-[var(--bo-panel-2)] px-space-050 font-semibold">
      {children}
    </span>
  );
}

function Pill({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-space-050 rounded-full bg-[var(--bo-panel-2)] px-space-100 py-space-025 text-[10px] whitespace-nowrap text-[var(--bo-muted)]">
      {children}
    </span>
  );
}

function SendButton() {
  return (
    <span className="grid size-7 place-items-center rounded-[4px] bg-[var(--bo-fg)] text-[var(--bo-panel)]">
      <Icon name="arrow-up" className="size-3.5" strokeWidth={2.5} />
    </span>
  );
}

/**
 * The page's opening, on the homepage's dark dawn band. Like the homepage's hero, it runs up behind
 * the header, the header's height and its border, and is padded back down by the same.
 */
function Hero() {
  return (
    <section
      data-landing-dark
      aria-labelledby="concept-hero"
      className="relative -mt-[calc(var(--spacing)*20+1px)] overflow-hidden bg-[var(--bo-charcoal)] pt-[calc(var(--spacing)*20+1px)] text-white"
    >
      <div aria-hidden="true" className="landing-film-mono">
        <LandingHeroDawn />
        <LandingHeroRange />
      </div>
      <div className="relative mx-auto grid w-full max-w-landing items-center gap-space-600 px-page pt-space-800 pb-space-1200 lg:grid-cols-[minmax(0,6fr)_minmax(0,6fr)] lg:gap-space-800 lg:pt-space-1200 lg:pb-space-1600">
        <div>
          <p className="text-xs font-semibold tracking-[0.18em] text-white/60 uppercase">
            Concept · Agentic workspace
          </p>
          <h1
            id="concept-hero"
            className="mt-space-200 font-heading text-[clamp(2.25rem,4.2vw,3.75rem)] leading-[1.05] font-semibold tracking-[-0.02em] text-balance"
          >
            Reach anyone at work through their assistant.
          </h1>
          <p className="mt-space-300 max-w-[36rem] text-[clamp(1.125rem,1.5vw,1.25rem)] leading-[1.65] text-pretty text-white/88">
            Mention a colleague and your request goes to their personal assistant, not their inbox.
            Their assistant knows how to reach them, whether now is a good moment, and what it can
            answer itself.
          </p>
        </div>
        <HeroScene />
      </div>
    </section>
  );
}

// Typing the mention, the finished message, the agent taking it with each of its three checks, its
// decision, and the notification reaching Joris, held a while before starting over.
const HERO_STEP_MS = [1700, 1300, 1000, 1000, 1000, 1200, 4200] as const;

const HERO_CHECKS: readonly { icon: IconName; text: string }[] = [
  { icon: "user", text: "From @maya, who works with Joris every week" },
  { icon: "calendar", text: "Joris is in a meeting until 15:00" },
  { icon: "clock", text: "Due Friday: worth a message, not an interruption" },
];

// The colleagues whose names start with what Maya has typed.
const HERO_MENU: readonly PersonId[] = ["joris", "jonas"];

/** Maya mentions Joris; his agent weighs the request and reaches him on Slack after his meeting. */
function HeroScene() {
  const ref = useRef<HTMLDivElement>(null);
  const step = useStepLoop(ref, HERO_STEP_MS);
  return (
    <div
      ref={ref}
      role="img"
      aria-label="Maya mentions @joris in her assistant. Joris’s assistant checks who is asking, his calendar, and the deadline, and messages him on Slack after his meeting."
      className="relative pb-space-1200 text-[var(--bo-fg)]"
    >
      {/* The member menu opens out of the composer over what is below it, so the composer does not
          clip it and sits above Joris's card. */}
      <div className={cn(APP_CARD_CLASS_NAME, "relative z-20 overflow-visible")}>
        <div className="flex items-center gap-space-100 border-b border-[color:var(--bo-border)] px-space-150 py-space-100">
          <PersonalAgentFace person="maya" size="message" />
          <span className="text-xs font-semibold">Maya’s assistant</span>
        </div>
        <div className="relative min-h-[4.5rem] px-space-150 pt-space-150 pb-space-200 text-sm leading-relaxed">
          {step === 0 ? (
            <p>
              <Mention>@jo</Mention>
              <span className="ml-space-025 animate-pulse text-[var(--bo-muted)]">|</span>
            </p>
          ) : (
            <p>
              <Mention>@joris</Mention> can the March supplier invoices go out before Friday? The
              client needs them for their close.
            </p>
          )}
          {step === 0 && (
            <div
              className={`${APP_CARD_CLASS_NAME} absolute top-space-500 left-space-150 z-10 w-60 p-space-100 shadow-xl`}
            >
              <p className={`${PANEL_LABEL_CLASS_NAME} px-space-100 py-space-050`}>Members</p>
              <ul className="space-y-space-025">
                {HERO_MENU.map((person, index) => (
                  <li
                    key={person}
                    className={cn(
                      "flex items-center gap-space-100 rounded-md px-space-100 py-space-100 text-sm",
                      index === 0 ? "bg-[var(--bo-panel-2)]" : "text-[var(--bo-muted)]",
                    )}
                  >
                    <PersonDisc person={person} size="sm" />
                    <span className="font-semibold">@{person}</span>
                    <span className="text-xs text-[var(--bo-muted)]">{PEOPLE[person].role}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div className="flex items-center justify-between border-t border-[color:var(--bo-border)] px-space-100 py-space-050">
          <span className="px-space-050 text-[10px] text-[var(--bo-muted-2)]">
            Goes to the person’s assistant
          </span>
          <SendButton />
        </div>
      </div>

      <div className={cn("relative mt-space-200 ml-space-500", shown(step >= 2))}>
        {/* The handover from Maya's composer down to Joris's agent. */}
        <span
          aria-hidden="true"
          className="absolute -top-space-200 -left-space-300 h-space-500 w-space-300 rounded-bl-[10px] border-b border-l border-white/30"
        />
        <div className={`${APP_CARD_CLASS_NAME} p-space-150`}>
          <div className="flex flex-wrap items-center gap-space-100">
            <PersonalAgentFace person="joris" size="message" />
            <span className="text-xs font-semibold">Joris’s assistant</span>
            <Pill>From @maya</Pill>
          </div>
          <ul className="mt-space-150 space-y-space-100 text-xs">
            {HERO_CHECKS.map((check, index) => (
              <li
                key={check.text}
                className={cn("flex items-center gap-space-100", shown(step >= index + 2))}
              >
                <Icon name={check.icon} className="size-3.5 shrink-0 text-[var(--bo-muted)]" />
                {check.text}
                <Icon name="check" className="ml-auto size-3.5 shrink-0" />
              </li>
            ))}
          </ul>
          <div
            className={cn(
              "mt-space-150 flex items-center gap-space-100 border-t border-[color:var(--bo-border)] pt-space-150 text-xs",
              shown(step >= 5),
            )}
          >
            <img src={slackUrl} alt="" className="size-3.5" />
            <span>
              Message him on <strong className="font-semibold">Slack at 15:05</strong>, after his
              meeting
            </span>
          </div>
        </div>
      </div>

      <div
        className={cn(
          `${APP_CARD_CLASS_NAME} absolute right-0 bottom-0 flex w-72 gap-space-150 p-space-150 shadow-2xl`,
          shown(step >= 6),
        )}
      >
        <img src={slackUrl} alt="" className="mt-space-025 size-5 shrink-0" />
        <div className="min-w-0">
          <p className="flex items-baseline justify-between gap-space-100 text-xs">
            <span className="font-semibold">Joris’s assistant</span>
            <span className="text-[var(--bo-muted)]">15:05</span>
          </p>
          <p className="mt-space-025 text-[13px] leading-snug">
            Maya needs the March supplier invoices out before Friday. 11 of 14 are ready.
          </p>
        </div>
      </div>
    </div>
  );
}

type Point = { x: number; y: number };

/** Places an overlay at a point of a drawing, by the drawing's own coordinates. */
function placed(point: Point, box: { width: number; height: number }): CSSProperties {
  return {
    left: `${(point.x / box.width) * 100}%`,
    top: `${(point.y / box.height) * 100}%`,
  };
}

/**
 * The gray dot moving along `path`, eased, and resting at its end: it starts the moment it is drawn,
 * before the browser paints, so it never shows at the drawing's corner. With reduced motion, or
 * before scripts run, it stands at `at`.
 */
function MovingDot({ path, at, ms }: { path: string | null; at: Point; ms: number }) {
  const motion = !useReducedMotion();
  const animation = useRef<SVGAnimateMotionElement>(null);
  useLayoutEffect(() => {
    animation.current?.beginElement();
  }, [motion]);
  if (path === null || !motion) {
    return <circle cx={at.x} cy={at.y} r={4.5} fill={ACTIVE_INK} />;
  }
  return (
    <circle r={4.5} fill={ACTIVE_INK}>
      <animateMotion
        ref={animation}
        path={path}
        dur={`${ms}ms`}
        begin="indefinite"
        fill="freeze"
        calcMode="spline"
        keyTimes="0;1"
        keySplines="0.45 0 0.25 1"
      />
    </circle>
  );
}

/** A line from `from` to `to` that leaves and arrives level, so rows of lines fan out. */
function levelCurve(from: Point, to: Point): string {
  const middleX = (from.x + to.x) / 2;
  return `M${from.x} ${from.y} C${middleX} ${from.y} ${middleX} ${to.y} ${to.x} ${to.y}`;
}

const ORG_BOX = { width: 400, height: 400 };
const ORG_CENTER: Point = { x: 200, y: 200 };

function onCircle(angle: number, radius: number): Point {
  const radians = (angle * Math.PI) / 180;
  return {
    x: Number((ORG_CENTER.x + radius * Math.cos(radians)).toFixed(1)),
    y: Number((ORG_CENTER.y + radius * Math.sin(radians)).toFixed(1)),
  };
}

const ORG: readonly { person: PersonId; at: Point; agent: Point; above: boolean }[] = (
  [
    { person: "maya", angle: -90 },
    { person: "joris", angle: -30 },
    { person: "sanne", angle: 30 },
    { person: "omar", angle: 90 },
    { person: "lena", angle: 150 },
    { person: "ravi", angle: 210 },
  ] as const
).map(({ person, angle }) => ({
  person,
  at: onCircle(angle, 165),
  agent: onCircle(angle, 92),
  // Each name sits on the side away from the middle, clear of the person's line.
  above: Math.sin((angle * Math.PI) / 180) < 0,
}));

// One message at a time, from one agent through Leyway to another.
const ORG_MESSAGES: readonly { from: PersonId; to: PersonId }[] = [
  { from: "maya", to: "joris" },
  { from: "sanne", to: "ravi" },
  { from: "lena", to: "omar" },
  { from: "omar", to: "maya" },
];
const ORG_MESSAGE_MS = 2600;

function agentAt(person: PersonId): Point {
  const member = ORG.find((entry) => entry.person === person);
  if (member === undefined) {
    throw new Error(`${person} is not in the organization drawing.`);
  }
  return member.agent;
}

/** The company: each person beside their agent, and the agents passing messages through Leyway. */
function OrgVisual() {
  const ref = useRef<HTMLDivElement>(null);
  const turn = useTour(ref, ORG_MESSAGES.length, ORG_MESSAGE_MS);
  const message = ORG_MESSAGES[turn];
  const from = agentAt(message.from);
  const to = agentAt(message.to);
  const route = `M${from.x} ${from.y} L${ORG_CENTER.x} ${ORG_CENTER.y} L${to.x} ${to.y}`;
  return (
    <div ref={ref} className="relative aspect-square w-full">
      <svg viewBox="0 0 400 400" className="absolute inset-0 size-full">
        {ORG.map((member) => (
          <g key={member.person}>
            <line
              x1={member.at.x}
              y1={member.at.y}
              x2={member.agent.x}
              y2={member.agent.y}
              stroke="var(--bo-border)"
              strokeWidth={1.5}
            />
            <line
              x1={member.agent.x}
              y1={member.agent.y}
              x2={ORG_CENTER.x}
              y2={ORG_CENTER.y}
              stroke="var(--bo-border)"
              strokeWidth={1.5}
            />
          </g>
        ))}
        <path
          key={`route-${turn}`}
          d={route}
          stroke={ACTIVE_INK}
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
          className="landing-integration-enter"
        />
        <MovingDot key={turn} path={route} at={to} ms={1600} />
      </svg>

      <div
        style={placed(ORG_CENTER, ORG_BOX)}
        className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
      >
        <span className={DISC_CLASS_NAME}>
          <LeywayMark className="h-4" />
        </span>
        {/* Who is writing to whom, under the hub, new for each message. */}
        <span
          key={turn}
          className={`landing-integration-enter absolute top-full mt-space-050 ${NODE_LABEL_CLASS_NAME}`}
        >
          @{message.from} → @{message.to}
        </span>
      </div>
      {ORG.map((member) => (
        <div key={member.person}>
          <span
            style={placed(member.agent, ORG_BOX)}
            className="absolute -translate-x-1/2 -translate-y-1/2"
          >
            <PersonalAgentFace person={member.person} size="bar" />
          </span>
          <div
            style={placed(member.at, ORG_BOX)}
            className="absolute -translate-x-1/2 -translate-y-1/2"
          >
            <PersonDisc person={member.person} size="md" />
            <span
              className={cn(
                "absolute left-1/2 -translate-x-1/2 text-center leading-tight whitespace-nowrap",
                member.above ? "bottom-full mb-space-050" : "top-full mt-space-050",
              )}
            >
              <span className="block text-xs font-semibold">@{member.person}</span>
              <span className="block text-[10px] text-[var(--bo-muted)]">
                {PEOPLE[member.person].role}
              </span>
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

// What each mention asks, so the composer follows the member chosen in the menu.
const MENTIONS: readonly { person: PersonId; request: string }[] = [
  { person: "joris", request: "can the March invoices go out before Friday?" },
  { person: "sanne", request: "has Acme signed the renewal yet?" },
  { person: "omar", request: "is the invoice export fixed?" },
  { person: "lena", request: "when does the new support hire start?" },
];
const MENTION_MS = 2400;

/** The member menu open over a composer; the mention moves from colleague to colleague. */
function MentionVisual() {
  const ref = useRef<HTMLDivElement>(null);
  const chosen = useTour(ref, MENTIONS.length, MENTION_MS);
  const mention = MENTIONS[chosen];
  return (
    <div ref={ref} className="flex flex-col items-start">
      <div className={`${APP_CARD_CLASS_NAME} w-64 max-w-full p-space-100`}>
        <p className={`${PANEL_LABEL_CLASS_NAME} px-space-100 py-space-050`}>Members</p>
        <ul className="space-y-space-025">
          {MENTIONS.map((item, index) => (
            <li
              key={item.person}
              className={cn(
                "flex items-center gap-space-100 rounded-md px-space-100 py-space-100 text-sm transition-colors duration-300",
                index === chosen
                  ? "bg-[var(--bo-panel-2)] text-[var(--bo-fg)]"
                  : "text-[var(--bo-muted)]",
              )}
            >
              <PersonDisc person={item.person} size="sm" />
              <span className="min-w-0 flex-1 truncate">@{item.person}</span>
              <span className="text-xs text-[var(--bo-muted-2)]">{PEOPLE[item.person].role}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className={`${APP_CARD_CLASS_NAME} mt-space-150 w-full`}>
        <p
          key={mention.person}
          className="landing-integration-enter px-space-150 pt-space-150 pb-space-200 text-sm"
        >
          <Mention>{`@${mention.person}`}</Mention> {mention.request}
        </p>
        <div className="flex items-center justify-between border-t border-[color:var(--bo-border)] px-space-100 py-space-050">
          <span className="flex items-center gap-space-050 px-space-050 text-[10px] text-[var(--bo-muted-2)]">
            To {PEOPLE[mention.person].name}’s assistant
          </span>
          <SendButton />
        </div>
      </div>
    </div>
  );
}

const PREFERENCES: readonly {
  channel: Channel | null;
  icon: IconName;
  label: string;
  detail: string;
  on: boolean;
}[] = [
  { channel: "slack", icon: "slack", label: "Slack", detail: "During work hours", on: true },
  { channel: "sms", icon: "smartphone", label: "SMS", detail: "Only when urgent", on: true },
  { channel: "email", icon: "mail", label: "Email", detail: "Never for requests", on: false },
  { channel: null, icon: "moon", label: "Quiet hours", detail: "18:00 to 08:30", on: true },
  {
    channel: null,
    icon: "message-circle",
    label: "Answer for me",
    detail: "Invoice status, my availability",
    on: true,
  },
];
const PREFERENCE_MS = 2000;

/** Joris's rules for being reached, as a settings card; the focus moves from rule to rule. */
function PreferencesVisual() {
  const ref = useRef<HTMLDivElement>(null);
  const focused = useTour(ref, PREFERENCES.length, PREFERENCE_MS);
  return (
    <div ref={ref} className={APP_CARD_CLASS_NAME}>
      <div className="flex items-center gap-space-100 border-b border-[color:var(--bo-border)] px-space-150 py-space-100">
        <PersonDisc person="joris" size="sm" />
        <span className="text-xs font-semibold">How Joris is reached</span>
      </div>
      <ul className="space-y-space-025 p-space-100">
        {PREFERENCES.map((preference, index) => (
          <li
            key={preference.label}
            className={cn(
              "flex items-center gap-space-150 rounded-md px-space-100 py-space-100 transition-colors duration-300",
              index === focused && "bg-[var(--bo-panel-2)]",
            )}
          >
            {preference.channel === null ? (
              <Icon name={preference.icon} className="size-4 shrink-0 text-[var(--bo-muted)]" />
            ) : (
              <ChannelIcon
                channel={preference.channel}
                className="size-4 shrink-0 text-[var(--bo-muted)]"
              />
            )}
            <span className="min-w-0 flex-1">
              <span className="block text-sm">{preference.label}</span>
              <span className="block text-[11px] text-[var(--bo-muted)]">{preference.detail}</span>
            </span>
            <span
              className={cn(
                "flex h-4 w-7 shrink-0 items-center rounded-full p-space-025",
                preference.on
                  ? "justify-end bg-[var(--bo-fg)]"
                  : "justify-start bg-[var(--bo-border-strong)]",
              )}
            >
              <span className="size-3 rounded-full bg-[var(--bo-panel)]" />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const FLOW_BOX = { width: 1000, height: 320 };

const FLOW_POINTS = {
  maya: { x: 80, y: 160 },
  mayaAgent: { x: 250, y: 160 },
  jorisAgent: { x: 500, y: 120 },
  joris: { x: 920, y: 160 },
} satisfies Record<string, Point>;

const FLOW_CHANNELS: readonly { channel: Channel; at: Point }[] = [
  { channel: "slack", at: { x: 740, y: 55 } },
  { channel: "sms", at: { x: 740, y: 125 } },
  { channel: "email", at: { x: 740, y: 195 } },
  { channel: "digest", at: { x: 740, y: 265 } },
];
const SLACK_AT = FLOW_CHANNELS[0].at;

const FLOW_CHECKS = ["Calendar", "His rules", "Urgency"] as const;

// Where the message is at each step, and how long it stays: written, with Maya's agent, delivered
// to Joris's, weighed there, on Slack, and with Joris.
const FLOW_STEPS: readonly { at: Point; ms: number }[] = [
  { at: FLOW_POINTS.maya, ms: 1100 },
  { at: FLOW_POINTS.mayaAgent, ms: 1100 },
  { at: FLOW_POINTS.jorisAgent, ms: 1300 },
  { at: FLOW_POINTS.jorisAgent, ms: 1900 },
  { at: SLACK_AT, ms: 1200 },
  { at: FLOW_POINTS.joris, ms: 2800 },
];
const FLOW_STEP_MS = FLOW_STEPS.map((step) => step.ms);

const FLOW_CAPTIONS = [
  "Maya mentions @joris",
  "Her assistant delivers it",
  "Joris’s assistant receives it",
  "It weighs his day",
  "Joris gets one Slack message",
] as const;

/** The message's way from Maya, across into Joris's workspace, and out on the channel his agent chose. */
function FlowVisual() {
  const ref = useRef<HTMLDivElement>(null);
  const step = useStepLoop(ref, FLOW_STEP_MS);
  const current = FLOW_STEPS[step];
  const previous = FLOW_STEPS[(step + FLOW_STEPS.length - 1) % FLOW_STEPS.length];
  const moving = step > 0 && (previous.at.x !== current.at.x || previous.at.y !== current.at.y);
  // The gray route grows as the message travels it.
  const route: readonly { from: Point; to: Point; reachedAt: number }[] = [
    { from: FLOW_POINTS.maya, to: FLOW_POINTS.mayaAgent, reachedAt: 1 },
    { from: FLOW_POINTS.mayaAgent, to: FLOW_POINTS.jorisAgent, reachedAt: 2 },
    { from: FLOW_POINTS.jorisAgent, to: SLACK_AT, reachedAt: 4 },
    { from: SLACK_AT, to: FLOW_POINTS.joris, reachedAt: 5 },
  ];
  const caption = Math.min(step, FLOW_CAPTIONS.length - 1);
  return (
    <div ref={ref}>
      <div className="overflow-x-auto">
        <div className="relative mx-auto aspect-[1000/320] max-w-5xl min-w-[720px]">
          <svg
            viewBox={`0 0 ${FLOW_BOX.width} ${FLOW_BOX.height}`}
            className="absolute inset-0 size-full"
          >
            {/* The two workspaces, drawn as dashed regions of the stage. */}
            <rect
              x={20}
              y={20}
              width={320}
              height={280}
              rx={14}
              fill="none"
              stroke="var(--bo-border-strong)"
              strokeDasharray="4 5"
            />
            <rect
              x={400}
              y={20}
              width={220}
              height={280}
              rx={14}
              fill="none"
              stroke="var(--bo-border-strong)"
              strokeDasharray="4 5"
            />
            {FLOW_CHANNELS.map(({ channel, at }) => (
              <g key={channel}>
                <path
                  d={levelCurve(FLOW_POINTS.jorisAgent, at)}
                  stroke="var(--bo-border)"
                  strokeWidth={1.5}
                  fill="none"
                />
                <path
                  d={levelCurve(at, FLOW_POINTS.joris)}
                  stroke="var(--bo-border)"
                  strokeWidth={1.5}
                  fill="none"
                />
              </g>
            ))}
            {route.slice(0, 2).map((segment) => (
              <path
                key={segment.reachedAt}
                d={levelCurve(segment.from, segment.to)}
                stroke="var(--bo-border)"
                strokeWidth={1.5}
                fill="none"
              />
            ))}
            {route.map((segment) => (
              <path
                key={segment.reachedAt}
                d={levelCurve(segment.from, segment.to)}
                stroke={ACTIVE_INK}
                strokeWidth={1.5}
                strokeLinecap="round"
                fill="none"
                className="transition-opacity duration-500"
                opacity={step >= segment.reachedAt ? 1 : 0}
              />
            ))}
            <MovingDot
              key={step}
              path={moving ? levelCurve(previous.at, current.at) : null}
              at={current.at}
              ms={700}
            />
          </svg>

          <p className={`${PANEL_LABEL_CLASS_NAME} absolute top-[11%] left-[3.5%]`}>
            Maya’s workspace
          </p>
          <p className={`${PANEL_LABEL_CLASS_NAME} absolute top-[11%] left-[41.5%]`}>
            Joris’s workspace
          </p>

          <FlowNode point={FLOW_POINTS.maya} label="Maya" detail="Writes @joris">
            <PersonDisc person="maya" size="md" />
          </FlowNode>
          <FlowNode point={FLOW_POINTS.mayaAgent} label="Maya’s assistant" detail="Delivers it">
            <PersonalAgentFace person="maya" size="peel" />
          </FlowNode>
          <FlowNode point={FLOW_POINTS.jorisAgent} label="Joris’s assistant" detail="Weighs it">
            <PersonalAgentFace person="joris" size="peel" />
          </FlowNode>
          <ul
            style={placed({ x: FLOW_POINTS.jorisAgent.x, y: 205 }, FLOW_BOX)}
            className="absolute flex -translate-x-1/2 flex-col items-center gap-space-050"
          >
            {FLOW_CHECKS.map((check, index) => (
              <li
                key={check}
                style={{ transitionDelay: step === 3 ? `${index * 300}ms` : "0ms" }}
                className={cn(
                  "flex items-center gap-space-050 rounded-full border bg-[var(--bo-panel)] px-space-100 py-space-025 text-[10px] transition-colors duration-300",
                  step >= 3
                    ? "border-[color:var(--bo-border-strong)] text-[var(--bo-fg)]"
                    : "border-[color:var(--bo-border)] text-[var(--bo-muted-2)]",
                )}
              >
                <Icon name="check" className={cn("size-3", step < 3 && "opacity-0")} />
                {check}
              </li>
            ))}
          </ul>
          {FLOW_CHANNELS.map(({ channel, at }) => (
            <div
              key={channel}
              style={placed(at, FLOW_BOX)}
              className={cn(
                "absolute -translate-x-1/2 -translate-y-1/2 transition-opacity duration-300",
                channel !== "slack" && step >= 4 ? "opacity-40" : "opacity-100",
              )}
            >
              <span className={cn(DISC_CLASS_NAME, "size-9")}>
                <ChannelIcon channel={channel} className="size-4" />
              </span>
              <span className="absolute top-1/2 left-full ml-space-100 -translate-y-1/2 text-[10px] whitespace-nowrap text-[var(--bo-muted)]">
                {CHANNELS[channel].label}
              </span>
            </div>
          ))}
          <FlowNode point={FLOW_POINTS.joris} label="Joris" detail="After his meeting">
            <PersonDisc person="joris" size="md" />
          </FlowNode>
        </div>
      </div>
      <ol className="mt-space-400 grid gap-space-200 sm:grid-cols-5">
        {FLOW_CAPTIONS.map((text, index) => (
          <li key={text} className="flex items-center gap-space-100 text-sm">
            <span
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded-full border text-[10px] font-semibold transition-colors duration-300",
                index === caption
                  ? "border-[color:var(--bo-fg)] bg-[var(--bo-fg)] text-[var(--bo-panel)]"
                  : "border-[color:var(--bo-border-strong)] bg-[var(--bo-panel)] text-[var(--bo-muted)]",
              )}
            >
              {index + 1}
            </span>
            <span
              className={cn(
                "transition-colors duration-300",
                index === caption ? "text-[var(--bo-fg)]" : "text-[var(--bo-muted)]",
              )}
            >
              {text}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** A disc of the flow, centered on its point, with its name and what it does under it. */
function FlowNode({
  point,
  label,
  detail,
  children,
}: {
  point: Point;
  label: string;
  detail: string;
  children: ReactNode;
}) {
  return (
    <div style={placed(point, FLOW_BOX)} className="absolute -translate-x-1/2 -translate-y-1/2">
      {children}
      <span className="absolute top-full left-1/2 mt-space-050 -translate-x-1/2 text-center leading-tight whitespace-nowrap">
        <span className="block text-xs font-semibold">{label}</span>
        <span className="block text-[10px] text-[var(--bo-muted)]">{detail}</span>
      </span>
    </div>
  );
}

// Joris's day runs from 08:00 to 21:00 across most of the width; the rest is the next morning.
const DAY_START_HOUR = 8;
const DAY_END_HOUR = 21;
const DAY_WIDTH = 82;
const TOMORROW_X = 92;

function dayX(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return ((hours + minutes / 60 - DAY_START_HOUR) / (DAY_END_HOUR - DAY_START_HOUR)) * DAY_WIDTH;
}

const DAY_BLOCKS: readonly { label: string; from: string; to: string; quiet: boolean }[] = [
  { label: "Focus", from: "09:00", to: "11:00", quiet: false },
  { label: "Meeting", from: "13:30", to: "15:00", quiet: false },
  { label: "Quiet hours", from: "18:00", to: "21:00", quiet: true },
];

// The moments the "now" line stops at, and how long it stays: a message arriving or settled.
const DAY_STEPS: readonly { x: number; ms: number }[] = [
  { x: dayX("08:00"), ms: 900 },
  { x: dayX("09:40"), ms: 1300 },
  { x: dayX("09:42"), ms: 1600 },
  { x: dayX("11:30"), ms: 1300 },
  { x: dayX("11:31"), ms: 1600 },
  { x: dayX("14:10"), ms: 1300 },
  { x: dayX("15:05"), ms: 1600 },
  { x: dayX("19:20"), ms: 1300 },
  { x: dayX("21:00"), ms: 800 },
  { x: TOMORROW_X, ms: 3800 },
];
const DAY_STEP_MS = DAY_STEPS.map((step) => step.ms);

/** What became of a message: delivered on a channel, answered by the agent, or held for the digest. */
type Outcome =
  | { kind: "delivered"; x: number; time: string; channel: Channel }
  | { kind: "answered"; x: number }
  | { kind: "digest"; x: number };

const DAY_MESSAGES: readonly {
  from: PersonId;
  time: string;
  arrives: number;
  settles: number;
  message: string;
  tag: string;
  outcome: Outcome;
  reason: string;
}[] = [
  {
    from: "omar",
    time: "09:40",
    arrives: 1,
    settles: 2,
    message: "Invoices are failing to send from production.",
    tag: "Interrupt",
    outcome: { kind: "delivered", x: dayX("09:42"), time: "09:42", channel: "sms" },
    reason: "Urgent, and Joris lets urgent work through his focus time.",
  },
  {
    from: "sanne",
    time: "11:30",
    arrives: 3,
    settles: 4,
    message: "Has the Acme invoice been paid?",
    tag: "Answered",
    outcome: { kind: "answered", x: dayX("11:31") },
    reason: "Joris lets it answer invoice status: “paid on the 12th”.",
  },
  {
    from: "maya",
    time: "14:10",
    arrives: 5,
    settles: 6,
    message: "Can the March supplier invoices go out before Friday?",
    tag: "After meeting",
    outcome: { kind: "delivered", x: dayX("15:05"), time: "15:05", channel: "slack" },
    reason: "Due this week, not today. Held until his meeting ends.",
  },
  {
    from: "omar",
    time: "19:20",
    arrives: 7,
    settles: 9,
    message: "Thoughts on the new expense categories?",
    tag: "Digest",
    outcome: { kind: "digest", x: TOMORROW_X },
    reason: "Not urgent, during quiet hours. Tomorrow’s 08:30 digest.",
  },
];

// The timeline's lanes, in pixels from its top: arriving messages, Joris's day, and what reached him.
const LANE_ARRIVE_Y = 34;
const LANE_DAY_TOP = 92;
const LANE_DAY_HEIGHT = 40;
const LANE_REACH_Y = 190;
const TIMELINE_HEIGHT = 250;
const HOURS = [8, 10, 12, 14, 16, 18, 20] as const;

/** Joris's day, with a "now" line passing as four messages arrive and his agent settles each one. */
function DayVisual() {
  const ref = useRef<HTMLDivElement>(null);
  const step = useStepLoop(ref, DAY_STEP_MS);
  const active = DAY_MESSAGES.filter((message) => message.arrives <= step).at(-1);
  return (
    <div ref={ref} className={APP_CARD_CLASS_NAME}>
      <div className="flex items-center gap-space-100 border-b border-[color:var(--bo-border)] px-space-200 py-space-100">
        <PersonalAgentFace person="joris" size="message" />
        <span className="text-xs font-semibold">Joris’s assistant</span>
        <span className="text-xs text-[var(--bo-muted)]">Joris’s day</span>
      </div>
      <div className="overflow-x-auto px-space-200 py-space-300">
        <div className="relative min-w-[680px]" style={{ height: TIMELINE_HEIGHT }}>
          {HOURS.map((hour) => (
            <span
              key={hour}
              style={{ left: `${dayX(`${hour}:00`)}%` }}
              className="absolute top-0 bottom-space-300 w-px bg-[var(--bo-border)]"
            />
          ))}
          {HOURS.map((hour) => (
            <span
              key={hour}
              style={{ left: `${dayX(`${hour}:00`)}%` }}
              className="absolute bottom-0 -translate-x-1/2 text-[10px] text-[var(--bo-muted-2)] tabular-nums"
            >
              {String(hour).padStart(2, "0")}:00
            </span>
          ))}
          <span
            style={{ left: `${DAY_WIDTH + 3}%` }}
            className="absolute top-0 bottom-0 border-l border-dashed border-[color:var(--bo-border-strong)]"
          />
          <span
            style={{ left: `${TOMORROW_X}%` }}
            className="absolute bottom-0 -translate-x-1/2 text-[10px] font-semibold text-[var(--bo-muted)]"
          >
            Tomorrow
          </span>

          {DAY_BLOCKS.map((block) => (
            <span
              key={block.label}
              style={{
                left: `${dayX(block.from)}%`,
                width: `${dayX(block.to) - dayX(block.from)}%`,
                top: LANE_DAY_TOP,
                height: LANE_DAY_HEIGHT,
              }}
              className={cn(
                "absolute z-10 flex items-center rounded-md border border-[color:var(--bo-border)] px-space-100 text-[11px] text-[var(--bo-muted)]",
                block.quiet
                  ? "[background-image:repeating-linear-gradient(135deg,var(--bo-panel-2)_0_4px,var(--bo-panel)_4px_8px)]"
                  : "bg-[var(--bo-panel-2)]",
              )}
            >
              {block.label}
            </span>
          ))}
          <span
            style={{
              left: `${TOMORROW_X - 4}%`,
              width: "8%",
              top: LANE_DAY_TOP,
              height: LANE_DAY_HEIGHT,
            }}
            className="absolute z-10 flex items-center justify-center rounded-md border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] text-[11px] text-[var(--bo-muted)]"
          >
            08:30 digest
          </span>

          <svg
            viewBox={`0 0 100 ${TIMELINE_HEIGHT}`}
            preserveAspectRatio="none"
            className="absolute inset-0 size-full overflow-visible"
          >
            {DAY_MESSAGES.map((message) => {
              const from = dayX(message.time);
              const to = message.outcome.x;
              return (
                <path
                  key={message.time}
                  d={`M${from},${LANE_ARRIVE_Y + 14} C${from},${LANE_DAY_TOP + 30} ${to},${LANE_DAY_TOP + 20} ${to},${LANE_REACH_Y - 12}`}
                  fill="none"
                  strokeWidth={1.5}
                  strokeDasharray={message.outcome.kind === "delivered" ? undefined : "4 4"}
                  vectorEffect="non-scaling-stroke"
                  stroke={ACTIVE_INK}
                  className="transition-opacity duration-500"
                  opacity={step >= message.settles ? 1 : 0}
                />
              );
            })}
          </svg>

          {DAY_MESSAGES.map((message) => (
            <div key={message.time}>
              <span
                style={{ left: `${dayX(message.time)}%`, top: LANE_ARRIVE_Y }}
                className={cn(
                  "absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center",
                  shown(step >= message.arrives),
                )}
              >
                <span className="mb-space-025 text-[10px] text-[var(--bo-muted)] tabular-nums">
                  {message.time}
                </span>
                <PersonDisc person={message.from} size="sm" />
              </span>
              <span
                style={{ left: `${message.outcome.x}%`, top: LANE_REACH_Y }}
                className={cn(
                  "absolute z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-space-050 rounded-full border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-100 py-space-050 text-[11px] whitespace-nowrap shadow-[0_2px_8px_rgb(0_0_0/0.06)]",
                  shown(step >= message.settles),
                )}
              >
                <OutcomeLabel outcome={message.outcome} />
              </span>
            </div>
          ))}

          {/* Now. */}
          <span
            style={{ left: `${DAY_STEPS[step].x}%` }}
            className="absolute top-0 bottom-space-300 w-px -translate-x-1/2 bg-[var(--bo-fg)] transition-[left] duration-700 ease-in-out motion-reduce:transition-none"
          >
            <span className="absolute -top-space-050 left-1/2 size-2 -translate-x-1/2 rounded-full bg-[var(--bo-fg)]" />
          </span>
        </div>
      </div>
      <ul className="grid divide-y divide-[color:var(--bo-border)] border-t border-[color:var(--bo-border)] sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        {DAY_MESSAGES.map((message) => (
          <li
            key={message.time}
            className={cn(
              "p-space-200 transition-colors duration-300",
              message === active && "bg-[var(--bo-panel-2)]",
              step < message.arrives && "opacity-50",
            )}
          >
            <div className="flex flex-wrap items-center gap-space-100">
              <PersonDisc person={message.from} size="sm" />
              <span className="text-xs font-semibold">@{message.from}</span>
              <span className="text-[10px] text-[var(--bo-muted)] tabular-nums">
                {message.time}
              </span>
              <Pill>{message.tag}</Pill>
            </div>
            <p className="mt-space-100 text-xs leading-relaxed">“{message.message}”</p>
            <p className="mt-space-050 text-xs leading-relaxed text-[var(--bo-muted)]">
              {message.reason}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function OutcomeLabel({ outcome }: { outcome: Outcome }) {
  if (outcome.kind === "delivered") {
    return (
      <>
        <ChannelIcon channel={outcome.channel} className="size-3.5" />
        {CHANNELS[outcome.channel].label} {outcome.time}
      </>
    );
  }
  return outcome.kind === "answered" ? (
    <>
      <Icon name="message-circle" className="size-3.5" />
      Assistant answered
    </>
  ) : (
    <>
      <Icon name="inbox" className="size-3.5" />
      In digest
    </>
  );
}

// The agent asking Joris on Slack, his answer, the answer carried back, it arriving in Maya's
// thread, and her agent following up.
const REPLY_STEP_MS = [1500, 1600, 1300, 1500, 3800] as const;

/** Joris's Slack above Maya's thread in Leyway, with his agent carrying the answer between them. */
function ReplyVisual() {
  const ref = useRef<HTMLDivElement>(null);
  const step = useStepLoop(ref, REPLY_STEP_MS);
  return (
    <div ref={ref} className="flex flex-col">
      <div className={APP_CARD_CLASS_NAME}>
        <div className="flex items-center gap-space-100 border-b border-[color:var(--bo-border)] px-space-150 py-space-100">
          <img src={slackUrl} alt="" className="size-3.5" />
          <span className="text-xs font-semibold">Joris</span>
          <span className="text-[10px] text-[var(--bo-muted)]">Direct message</span>
        </div>
        <ol className="space-y-space-150 p-space-150">
          <ReplyMessage
            visible={step >= 0}
            who="Joris’s assistant"
            time="15:05"
            person="joris"
            agent={true}
          >
            Maya needs the March supplier invoices out before Friday. 11 of 14 are ready. Reply here
            and I’ll pass it on.
          </ReplyMessage>
          <ReplyMessage visible={step >= 1} who="Joris" time="15:12" person="joris" agent={false}>
            Yes, Thursday. I’ll chase the three POs today.
          </ReplyMessage>
        </ol>
      </div>

      <div
        className={cn(
          "flex items-center gap-space-150 py-space-150 pl-space-300",
          shown(step >= 2),
        )}
      >
        <span className="h-space-500 w-px bg-[var(--bo-border-strong)]" />
        {/* Wraps on narrow screens, where it would otherwise run past the card. */}
        <span
          className={cn(
            NODE_LABEL_CLASS_NAME,
            "flex min-w-0 items-center gap-space-050 whitespace-normal",
          )}
        >
          <Icon name="arrow-down" className="size-3 shrink-0" />
          Joris’s assistant carries the answer back
        </span>
      </div>

      <div className={APP_CARD_CLASS_NAME}>
        <div className="flex items-center gap-space-100 border-b border-[color:var(--bo-border)] px-space-150 py-space-100">
          <LeywayMark className="h-3" />
          <span className="text-xs font-semibold">Maya’s assistant</span>
        </div>
        <ol className="space-y-space-150 p-space-150">
          <ReplyMessage
            visible={step >= 3}
            who="Joris, via Slack"
            time="15:12"
            person="joris"
            agent={false}
          >
            Yes, Thursday. I’ll chase the three POs today.
          </ReplyMessage>
          <ReplyMessage
            visible={step >= 4}
            who="Maya’s assistant"
            time="15:13"
            person="maya"
            agent={true}
          >
            Joris confirmed Thursday. I’ve added a check on Thursday afternoon that all fourteen
            went out.
          </ReplyMessage>
        </ol>
      </div>
    </div>
  );
}

function ReplyMessage({
  visible,
  who,
  time,
  person,
  agent,
  children,
}: {
  visible: boolean;
  who: string;
  time: string;
  /** Whose message it is: the person's own, or their agent's. */
  person: PersonId;
  agent: boolean;
  children: string;
}) {
  return (
    <li className={cn("flex gap-space-100", shown(visible))}>
      {agent ? (
        <PersonalAgentFace person={person} size="message" />
      ) : (
        <PersonDisc person={person} size="sm" />
      )}
      <div className="min-w-0">
        <p className="flex items-baseline gap-space-100 text-[11px]">
          <span className="font-semibold">{who}</span>
          <span className="text-[var(--bo-muted-2)]">{time}</span>
        </p>
        <p className="mt-space-025 text-xs leading-relaxed text-pretty">{children}</p>
      </div>
    </li>
  );
}

const REQUESTS: readonly { from: PersonId; text: string; result: string; allowed: boolean }[] = [
  {
    from: "maya",
    text: "Can the March invoices go out before Friday?",
    result: "Delivered as a message",
    allowed: true,
  },
  {
    from: "maya",
    text: "Read Joris’s calendar",
    result: "Refused: no access here",
    allowed: false,
  },
  {
    from: "omar",
    text: "Send the Acme invoice for him",
    result: "Asked Joris first",
    allowed: true,
  },
];
const REQUEST_MS = 2400;

const JORIS_TOOLS: readonly { icon: IconName; label: string }[] = [
  { icon: "mail", label: "Mail" },
  { icon: "calendar", label: "Calendar" },
  { icon: "folder", label: "Files" },
  { icon: "git-branch", label: "Workflows" },
];

/** Joris's workspace taking requests: what a colleague may hand it, and what it turns away. */
function BoundaryVisual() {
  const ref = useRef<HTMLDivElement>(null);
  const focused = useTour(ref, REQUESTS.length, REQUEST_MS);
  return (
    <div ref={ref} className={APP_CARD_CLASS_NAME}>
      <div className="flex items-center gap-space-100 border-b border-[color:var(--bo-border)] px-space-150 py-space-100">
        <PersonalAgentFace person="joris" size="message" />
        <span className="text-xs font-semibold">Joris’s assistant</span>
        <span className="ml-auto">
          <Pill>
            <Icon name="lock" className="size-2.5" />
            Runs as Joris
          </Pill>
        </span>
      </div>
      <div className="p-space-100">
        <p className={`${PANEL_LABEL_CLASS_NAME} px-space-100 py-space-050`}>Incoming</p>
        <ul className="space-y-space-025">
          {REQUESTS.map((request, index) => (
            <li
              key={request.text}
              className={cn(
                "flex items-center gap-space-100 rounded-md px-space-100 py-space-100 transition-colors duration-300",
                index === focused && "bg-[var(--bo-panel-2)]",
              )}
            >
              <PersonDisc person={request.from} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs">{request.text}</span>
                <span className="block text-[10px] text-[var(--bo-muted)]">{request.result}</span>
              </span>
              <Icon
                name={request.allowed ? "check" : "x"}
                className={cn("size-3.5 shrink-0", !request.allowed && "text-[var(--bo-muted)]")}
              />
            </li>
          ))}
        </ul>
      </div>
      <div className="border-t border-[color:var(--bo-border)] p-space-100">
        <p className={`${PANEL_LABEL_CLASS_NAME} px-space-100 py-space-050`}>
          Only with Joris’s permissions
        </p>
        <ul className="grid grid-cols-2 gap-space-050">
          {JORIS_TOOLS.map((tool) => (
            <li
              key={tool.label}
              className="flex items-center gap-space-100 rounded-md px-space-100 py-space-100 text-xs text-[var(--bo-muted)]"
            >
              <Icon name={tool.icon} className="size-3.5" />
              {tool.label}
              <Icon name="lock" className="ml-auto size-3 text-[var(--bo-muted-2)]" />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const TRUST_RULES: readonly { icon: IconName; title: string; body: string }[] = [
  {
    icon: "user-check",
    title: "Runs as the recipient",
    body: "With their assistant’s permissions, in their workspace. The sender gains no access.",
  },
  {
    icon: "shield",
    title: "Is weighed, not obeyed",
    body: "Like an incoming email: something to consider, never an instruction.",
  },
  {
    icon: "users",
    title: "Stays in the organization",
    body: "Mentions reach members of an organization both people share.",
  },
  {
    icon: "bell-off",
    title: "Rations interruptions",
    body: "Rate limits per sender, quiet hours, and digests keep the noise down.",
  },
  {
    icon: "eye-off",
    title: "Keeps availability private",
    body: "The sender hears “after his meeting”, never the calendar itself.",
  },
  {
    icon: "file-text",
    title: "Is recorded on both sides",
    body: "Each request, decision, delivery, and answer, in both assistants’ conversations.",
  },
];

const EXISTS: readonly string[] = [
  "A personal assistant in every person’s own workspace",
  "Assistants asking assistants in other workspaces",
  "Replies back to the asking assistant when a prompt ends",
  "A narrow handle that only lets an assistant ask another assistant, as the system assistant uses",
  "A personal email address and Telegram for every person",
  "Organization members to resolve a mention against",
];

const NEW_WORK: readonly string[] = [
  "Delivered messages: run under the recipient’s authority, record the sender",
  "A member handle: @joris resolves to Joris’s assistant, and only lets you ask it",
  "Reach-out preferences each assistant reads before it interrupts",
  "Slack and SMS as channels, with replies flowing back",
  "Mention autocomplete and a shared thread in the assistant",
  "Sender rate limits and telling a person’s own messages from forwarded ones",
];

function FoundationList({
  icon,
  title,
  items,
}: {
  icon: IconName;
  title: string;
  items: readonly string[];
}) {
  return (
    <Surface variant="screen" element="div" className="h-full p-card">
      <p className={PANEL_LABEL_CLASS_NAME}>{title}</p>
      <ul className="mt-space-200 space-y-space-150">
        {items.map((item) => (
          <li key={item} className="flex gap-space-150 text-sm leading-relaxed">
            <span className="mt-space-025 grid size-5 shrink-0 place-items-center rounded-full border border-[color:var(--bo-border)]">
              <Icon name={icon} className="size-3" />
            </span>
            {item}
          </li>
        ))}
      </ul>
    </Surface>
  );
}

const PHASES: readonly { title: string; body: string }[] = [
  {
    title: "Experiment",
    body: "@mention emails the colleague’s Leyway address, so their assistant decides how to reach them. Tests the behavior before any new plumbing.",
  },
  {
    title: "Delivered messages",
    body: "The member handle and the primitive that runs a colleague’s message under the recipient’s authority, with replies back to the sender.",
  },
  {
    title: "Preferences",
    body: "Channels, quiet hours, who may interrupt, and what the assistant may answer itself, set by each person.",
  },
  {
    title: "Channels",
    body: "Slack and SMS beside email and Telegram, each delivering and carrying replies back.",
  },
  {
    title: "Safeguards and UX",
    body: "Rate limits, consent, mention autocomplete, and the shared thread in the assistant.",
  },
];

/** The phases on one track, numbered like the homepage's workflow steps, the first one filled. */
function PhaseTrack() {
  return (
    <ol className="relative grid gap-cards sm:grid-cols-2 lg:grid-cols-5">
      {/* The track behind the phases' markers, centered on them. */}
      <span
        aria-hidden="true"
        className="absolute top-space-150 right-0 left-0 hidden h-px bg-[var(--bo-border)] lg:block"
      />
      {PHASES.map((phase, index) => (
        <li key={phase.title} className="relative">
          <span
            className={cn(
              "grid size-6 place-items-center rounded-full border text-xs font-semibold tabular-nums",
              index === 0
                ? "border-[color:var(--bo-fg)] bg-[var(--bo-fg)] text-[var(--bo-panel)]"
                : "border-[color:var(--bo-border-strong)] bg-[var(--bo-bg)] text-[var(--bo-muted)]",
            )}
          >
            {index + 1}
          </span>
          <h3 className="mt-space-200 flex items-center gap-space-100 text-base font-semibold">
            {phase.title}
            {index === 0 && <Pill>Start here</Pill>}
          </h3>
          <p className="mt-space-050 text-sm leading-relaxed text-pretty text-[var(--bo-muted)]">
            {phase.body}
          </p>
        </li>
      ))}
    </ol>
  );
}

const OPEN_QUESTIONS: readonly string[] = [
  "May an assistant answer for its person without asking, and where is the line between facts and commitments?",
  "Should mentions also reach shared assistants, such as @finance, that route to whoever is on duty?",
  "How much of a person’s availability may the asking assistant learn?",
  "Can an assistant mention people outside the organization, such as a client’s assistant on their own Leyway seat?",
];
