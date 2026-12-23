import { type ReactNode, useEffect, useRef, useState } from "react";

import anthropicUrl from "../../connection-icons/anthropic.svg?url";
import openaiUrl from "../../connection-icons/openai.svg?url";
import { AssistantFace } from "../brand/assistant-face";
import { DEFAULT_ASSISTANT_TINT } from "../brand/assistant-tint";
import { prefersReducedMotion } from "../controls/appearance-preferences";
import { type Locale, useLocale } from "../i18n/locale";
import { Icon, type IconName } from "../icon";
import { Surface } from "../layout/surface";
import { LandingColumn } from "./landing-section";
import { LandingReveal, type LandingRevealFrom } from "./reveal";

// What the panels show is the app's own screens, so it stays English like the app: its models,
// agents, and skills. What the person types is their own words, so it follows the page's language. Each screen moves on its own and holds
// still with reduced motion.

// The models the agent's model menu offers, as the app names them; the tour starts on the last.
const MODELS: readonly { name: string; logo: string }[] = [
  { name: "GPT-6 Luna", logo: openaiUrl },
  { name: "GPT-6.2 Sol", logo: openaiUrl },
  { name: "Claude Opus 5.5", logo: anthropicUrl },
  { name: "Claude Sonnet 5.5", logo: anthropicUrl },
];

// What the hub's 400 by 400 drawing sets around the assistant: below it, the one place a person
// talks to it from, which is each of the channels in turn, and in a row above, the agents it hands
// work to, so what a person asks travels up. Only the assistant wears the agent face; the others
// show an icon.
const HUB = { x: 200, y: 200 };
const HUB_SOURCE = { x: 200, y: 340 };
const HUB_CHANNELS: readonly { name: string; icon: IconName; detail: string }[] = [
  { name: "Web app", icon: "monitor", detail: "In the browser" },
  { name: "Telegram", icon: "send", detail: "On your phone" },
  { name: "MCP", icon: "terminal", detail: "From Claude Code" },
];
// One for each channel, in the channels' order: a channel's request goes to the agent at its place.
const HUB_AGENTS: readonly { name: string; icon: IconName; x: number; y: number }[] = [
  { name: "Sales agent", icon: "trending-up", x: 330, y: 60 },
  { name: "Support agent", icon: "life-buoy", x: 200, y: 60 },
  { name: "Finance agent", icon: "dollar-sign", x: 70, y: 60 },
];
type Point = { x: number; y: number };

/**
 * The line between the assistant and a channel or an agent, drawn from `from` to `to`: it leaves
 * one end straight up or down and arrives at the other the same way, so each row's lines fan out
 * like a tree's. Without the leading move, it continues a path that already stands at `from`.
 */
function spokeCurve(from: Point, to: Point): string {
  const middleY = (from.y + to.y) / 2;
  return `C${from.x} ${middleY} ${to.x} ${middleY} ${to.x} ${to.y}`;
}

/** The length of the line between two points, measured along its curve in small straight pieces. */
function spokeLength(from: Point, to: Point): number {
  const middleY = (from.y + to.y) / 2;
  const pieces = 32;
  let length = 0;
  let previous = from;
  for (let piece = 1; piece <= pieces; piece += 1) {
    const t = piece / pieces;
    const u = 1 - t;
    // A cubic curve through the same control points as spokeCurve.
    const point = {
      x: u ** 3 * from.x + 3 * u ** 2 * t * from.x + 3 * u * t ** 2 * to.x + t ** 3 * to.x,
      y: u ** 3 * from.y + 3 * u ** 2 * t * middleY + 3 * u * t ** 2 * middleY + t ** 3 * to.y,
    };
    length += Math.hypot(point.x - previous.x, point.y - previous.y);
    previous = point;
  }
  return length;
}

// The drawing plays one request at a time: it comes in from the channel of the moment, the
// assistant hands it to an agent, the agent's work comes back, and the answer returns to the
// channel. Then the next channel takes the place, with a request for another agent. Each request
// has HUB_TURN_S seconds of the whole round.
const HUB_TURN_S = 5;
const HUB_ROUND_S = HUB_TURN_S * HUB_CHANNELS.length;
// When, within a request's turn, the dot is where, in seconds: it appears at the channel, travels
// to the assistant, on to the agent, waits there while the agent works, and comes back the same
// way, pausing briefly at the assistant each time it passes.
const HUB_STOPS = {
  appear: 0.2,
  atHub: 1.1,
  leaveHub: 1.3,
  atAgent: 2.2,
  leaveAgent: 2.8,
  backAtHub: 3.7,
  leaveHubAgain: 3.9,
  home: 4.8,
};

/** A moment of a request's turn as the fraction of the whole round the animations run on. */
function roundTime(seconds: number): number {
  return Number((seconds / HUB_ROUND_S).toFixed(4));
}

// Skills as the skill browser lists them, by where they were found. The built-in ones are Leyway's
// own (content/static/skills in Backoffice), their descriptions shortened; the rest are examples.
const SKILLS: readonly { name: string; source: string; description: string }[] = [
  {
    name: "building-automations",
    source: "Built in",
    description: "Automate behavior that runs later, from events or schedules.",
  },
  {
    name: "configuring-integrations",
    source: "Built in",
    description: "Connect any service, change its credentials, and call it.",
  },
  {
    name: "welcome-email-tone",
    source: "This workspace",
    description: "How our welcome emails sound: warm, short, and signed by the team.",
  },
  {
    name: "invoice-rules",
    source: "Shared from Finance",
    description: "Which invoices need a second approval, and who gives it.",
  },
];

// How long each model and each skill stays chosen before the next.
const MODEL_MS = 2200;
const SKILL_MS = 2800;

type Panel = { title: string; body: string };

const COPY: Record<
  Locale,
  {
    label: string;
    models: Panel;
    hub: Panel;
    skills: Panel;
    /** What the person asks the agent in the models panel's composer, in their own words. */
    prompt: string;
  }
> = {
  en: {
    label: "What Leyway offers",
    models: {
      title: "Use any model you like.",
      body: "Choose the model for each agent, such as Claude or GPT, and switch when a better one ships. Your workflows stay as they are.",
    },
    hub: {
      title: "One hub for all your agents.",
      body: "Talk to your assistant in the web app, on Telegram, or from your own AI, such as Claude Code, over MCP. It hands the work to the agents you set up, and they all share the same tools, files, and approvals.",
    },
    skills: {
      title: "Skills belong to your organization.",
      body: "Your people write skills that teach agents how the business works. Leyway keeps them in one place for the whole organization, so every team can use them and nothing is lost when someone moves on.",
    },
    prompt: "Summarize this week's invoices",
  },
  nl: {
    label: "Wat Leyway biedt",
    models: {
      title: "Gebruik elk model dat je wilt.",
      body: "Kies per agent het model, zoals Claude of GPT, en stap over zodra er een beter verschijnt. Je workflows blijven zoals ze zijn.",
    },
    hub: {
      title: "Eén hub voor al je agents.",
      body: "Praat met je assistent in de webapp, via Telegram, of vanuit je eigen AI, zoals Claude Code, via MCP. Die geeft het werk door aan de agents die je instelt, en ze delen allemaal dezelfde tools, bestanden en goedkeuringen.",
    },
    skills: {
      title: "Skills zijn van je hele organisatie.",
      body: "Je mensen schrijven skills die agents leren hoe het bedrijf werkt. Leyway bewaart ze op één plek voor de hele organisatie, zodat elk team ze kan gebruiken en er niets verloren gaat als iemand vertrekt.",
    },
    prompt: "Vat de facturen van deze week samen",
  },
};

// A card of the app, as the panels draw its screens.
const CARD_CLASS_NAME =
  "overflow-hidden rounded-lg border border-[color:var(--bo-border)] bg-[var(--bo-panel)] shadow-[0_1px_2px_rgb(0_0_0/0.04)]";

/**
 * What Leyway offers, in three cards, each with a moving screen of the app: one hub for all your agents,
 * the model of your choice for each, and the skills they are offered. Workflows have a section
 * of their own (LandingWorkflows).
 */
export function LandingHowItWorks() {
  const copy = COPY[useLocale()];
  return (
    // No heading of its own: the three cards' titles carry it, so they are the section's headings
    // and the section is named for assistive technology instead.
    <section aria-label={copy.label} className="text-[var(--bo-fg)]">
      <LandingColumn>
        {/* A bento: the hub card tall on the left, the models and the skills stacked beside it.
            Stacked on narrow screens. */}
        <ol className="grid grid-cols-[minmax(0,1fr)] gap-cards md:grid-cols-[repeat(2,minmax(0,1fr))]">
          <FeatureCard
            title={copy.hub.title}
            body={copy.hub.body}
            from="left"
            delay={0}
            className="md:row-span-2"
          >
            <HubVisual />
          </FeatureCard>
          <FeatureCard
            title={copy.models.title}
            body={copy.models.body}
            from="right"
            delay={80}
            className=""
          >
            <ModelsVisual prompt={copy.prompt} />
          </FeatureCard>
          <FeatureCard
            title={copy.skills.title}
            body={copy.skills.body}
            from="right"
            delay={160}
            className=""
          >
            <SkillsVisual />
          </FeatureCard>
        </ol>
      </LandingColumn>
    </section>
  );
}

/**
 * A feature as a card: its screen on a dotted stage inset in the card, and its title and text
 * under it. The stage grows to fill a tall card, and centers the screen in it.
 */
function FeatureCard({
  title,
  body,
  from,
  delay,
  className,
  children,
}: {
  title: string;
  body: string;
  /** The side the card comes in from, so the bento closes in on its middle. */
  from: LandingRevealFrom;
  /** How long after the section comes into view the card follows, in milliseconds. */
  delay: number;
  /** Where the card sits in the bento. */
  className: string;
  children: ReactNode;
}) {
  return (
    <li className={className}>
      {/* The cards come in one after another as the section is first scrolled to. */}
      <LandingReveal from={from} delay={delay} className="h-full">
        {/* The card is the design system's screen surface, like the hero's preview: a block resting
          on the page. It fills its cell, so the cards of a row end level. */}
        <Surface variant="screen" element="div" className="flex h-full flex-col p-space-100">
          {/* The screens are illustrations of the app, so they stay out of the reading order. The stage
          is halfway between the page's off-white and the card's white, so it reads light. */}
          <div
            aria-hidden="true"
            className="flex flex-1 items-center justify-center rounded-[6px] border border-[color:var(--bo-border)] bg-[color-mix(in_srgb,var(--bo-panel-2)_50%,var(--bo-panel))] [background-image:radial-gradient(color-mix(in_srgb,var(--bo-fg)_7%,transparent)_1px,transparent_1px)] [background-size:12px_12px] px-space-300 py-space-500"
          >
            <div className="w-full max-w-md">{children}</div>
          </div>
          <div className="px-space-200 pt-space-300 pb-space-200">
            <h2 className="font-heading text-[clamp(1.375rem,2vw,1.75rem)] leading-[1.15] font-medium tracking-[-0.02em] text-balance text-[var(--bo-ink)]">
              {title}
            </h2>
            <p className="mt-space-100 max-w-md text-base leading-relaxed text-pretty text-[var(--bo-muted)]">
              {body}
            </p>
          </div>
        </Surface>
      </LandingReveal>
    </li>
  );
}

/**
 * Steps through `count` choices, one every `ms`, starting at `first`; holds still with reduced
 * motion. The page renders `first`, so the server and a still screen agree.
 */
function useTour(count: number, first: number, ms: number): number {
  const [index, setIndex] = useState(first);
  useEffect(() => {
    if (prefersReducedMotion()) {
      return undefined;
    }
    const interval = window.setInterval(() => {
      setIndex((current) => (current + 1) % count);
    }, ms);
    return () => {
      window.clearInterval(interval);
    };
  }, [count, ms]);
  return index;
}

/**
 * An agent's composer with its model menu open above it, as the app draws them. The choice moves
 * from model to model, and the composer's label follows it.
 */
function ModelsVisual({ prompt }: { prompt: string }) {
  const chosen = useTour(MODELS.length, MODELS.length - 1, MODEL_MS);
  return (
    <div className="flex flex-col items-start">
      <div className={`${CARD_CLASS_NAME} w-64 max-w-full p-space-100`}>
        <p className="px-space-100 py-space-050 text-xs font-medium text-[var(--bo-muted)]">
          Model
        </p>
        <ul className="space-y-space-025">
          {MODELS.map((model, index) => (
            <li
              key={model.name}
              className={`flex items-center gap-space-100 rounded-md px-space-100 py-space-100 text-sm transition-colors duration-300 ${index === chosen ? "bg-[var(--bo-panel-2)] text-[var(--bo-fg)]" : "text-[var(--bo-muted)]"}`}
            >
              <img src={model.logo} alt="" className="size-5 shrink-0 rounded-[5px]" />
              <span className="min-w-0 flex-1 truncate">{model.name}</span>
              <Icon
                name="check"
                className={`size-4 shrink-0 text-[var(--bo-fg)] transition-opacity duration-300 ${index === chosen ? "opacity-100" : "opacity-0"}`}
              />
            </li>
          ))}
        </ul>
      </div>
      <div className={`${CARD_CLASS_NAME} mt-space-150 w-full`}>
        <p className="px-space-150 pt-space-150 pb-space-200 text-sm">{prompt}</p>
        <div className="flex items-center justify-between border-t border-[color:var(--bo-border)] px-space-100 py-space-050">
          <span className="flex items-center gap-space-050 px-space-050 text-[10px] text-[var(--bo-muted-2)]">
            {MODELS[chosen].name} · Medium
            <Icon name="chevron-down" className="size-3" />
          </span>
          <span className="grid size-7 place-items-center rounded-[4px] bg-[var(--bo-fg)] text-[var(--bo-panel)]">
            <Icon name="arrow-up" className="size-3.5" strokeWidth={2.5} />
          </span>
        </div>
      </div>
    </div>
  );
}

// The gray of a request under way: halfway between the ink and the card's white, so it reads
// darker than the resting lines without standing out as a color.
const HUB_ACTIVE_INK = "color-mix(in srgb, var(--bo-ink) 50%, var(--bo-panel))";
const HUB_DISC_CLASS_NAME =
  "grid size-11 place-items-center rounded-full border border-[color:var(--bo-border)] bg-[var(--bo-panel)] shadow-[0_2px_8px_rgb(0_0_0/0.06)]";

/**
 * The assistant between the place a person talks to it from, below, and the agents it hands work
 * to, above. One request plays at a time: a dot comes in from the channel, goes on to an agent, and
 * returns the way it came, while its route is drawn in a darker gray. Then
 * the next channel takes the place below: the web app, Telegram, and their own AI over MCP, in
 * turn. With reduced motion the drawing holds still, on the first channel.
 */
function HubVisual() {
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    setMoving(!prefersReducedMotion());
  }, []);
  // The drawing's animations run on its own clock, so the channel shown is read from that clock
  // rather than timed separately: the two cannot drift apart.
  const drawing = useRef<SVGSVGElement>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const svg = drawing.current;
    if (!moving || svg === null) {
      return undefined;
    }
    const interval = window.setInterval(() => {
      setTurn(Math.floor((svg.getCurrentTime() % HUB_ROUND_S) / HUB_TURN_S));
    }, 100);
    return () => {
      window.clearInterval(interval);
    };
  }, [moving]);
  const channel = HUB_CHANNELS[turn];
  return (
    // The lines and the work on them are drawn on a 400 by 400 canvas the channel and the agents
    // sit over, placed by the same coordinates as percentages, so both scale with the panel.
    <div className="relative aspect-square w-full">
      <svg
        ref={drawing}
        viewBox="0 0 400 400"
        className="absolute inset-0 size-full"
        aria-hidden="true"
      >
        {[HUB_SOURCE, ...HUB_AGENTS].map((end) => (
          <path
            key={`${end.x} ${end.y}`}
            d={`M${HUB.x} ${HUB.y} ${spokeCurve(HUB, end)}`}
            stroke="var(--bo-border)"
            strokeWidth={1.5}
            strokeLinecap="round"
            fill="none"
          />
        ))}
        {moving &&
          HUB_AGENTS.map((agent, index) => {
            const source = HUB_SOURCE;
            // Every animation of a request runs on the whole round and starts a round back, less
            // the turns before its own: all of them are under way from the start, and each is idle
            // outside its turn.
            const timing = {
              dur: `${HUB_ROUND_S}s`,
              begin: `${index * HUB_TURN_S - HUB_ROUND_S}s`,
              repeatCount: "indefinite",
            };
            // The dot's whole way as one path, and how far along it each stop is.
            const way = `M${source.x} ${source.y} ${spokeCurve(source, HUB)} ${spokeCurve(HUB, agent)} ${spokeCurve(agent, HUB)} ${spokeCurve(HUB, source)}`;
            const inbound = spokeLength(source, HUB);
            const outbound = spokeLength(HUB, agent);
            const whole = 2 * (inbound + outbound);
            const atHub = Number((inbound / whole).toFixed(4));
            const atAgent = 0.5;
            const backAtHub = Number(((inbound + 2 * outbound) / whole).toFixed(4));
            // Shown for the length of the turn, fading at its ends.
            const duringTurn = {
              values: "0;1;1;0;0",
              keyTimes: `0;${roundTime(HUB_STOPS.appear)};${roundTime(HUB_STOPS.home)};${roundTime(HUB_TURN_S)};1`,
            };
            return (
              <g key={agent.name}>
                {/* The request's route, in a mid gray over the two lines it takes, for its
                    turn; the dot shares the color. */}
                <path
                  d={`M${source.x} ${source.y} ${spokeCurve(source, HUB)} ${spokeCurve(HUB, agent)}`}
                  stroke={HUB_ACTIVE_INK}
                  strokeWidth={1.5}
                  strokeLinecap="round"
                  fill="none"
                  opacity={0}
                >
                  <animate attributeName="opacity" {...duringTurn} {...timing} />
                </path>
                {/* The dot: eased between its stops, still at each, and at rest at the source
                    for the rest of the round, unseen. */}
                <circle r={4.5} fill={HUB_ACTIVE_INK} opacity={0}>
                  <animate attributeName="opacity" {...duringTurn} {...timing} />
                  <animateMotion
                    path={way}
                    keyPoints={`0;0;${atHub};${atHub};${atAgent};${atAgent};${backAtHub};${backAtHub};1;1`}
                    keyTimes={`0;${roundTime(HUB_STOPS.appear)};${roundTime(HUB_STOPS.atHub)};${roundTime(HUB_STOPS.leaveHub)};${roundTime(HUB_STOPS.atAgent)};${roundTime(HUB_STOPS.leaveAgent)};${roundTime(HUB_STOPS.backAtHub)};${roundTime(HUB_STOPS.leaveHubAgain)};${roundTime(HUB_STOPS.home)};1`}
                    calcMode="spline"
                    keySplines="0 0 1 1;0.45 0 0.25 1;0 0 1 1;0.45 0 0.25 1;0 0 1 1;0.45 0 0.25 1;0 0 1 1;0.45 0 0.25 1;0 0 1 1"
                    {...timing}
                  />
                </circle>
              </g>
            );
          })}
      </svg>
      <div
        className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
        style={{ left: `${(HUB.x / 400) * 100}%`, top: `${(HUB.y / 400) * 100}%` }}
      >
        <AssistantFace tint={DEFAULT_ASSISTANT_TINT} size="peel" motion="lively" />
        {/* Under the face without moving it off the center the lines meet at. A soft-cornered
            label in the other names' type, on the card's white so the line under it does not
            run through the word. */}
        <span className="absolute top-full mt-space-050 rounded-md border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-100 py-space-025 text-xs leading-4 font-semibold text-[var(--bo-fg)]">
          Assistant
        </span>
      </div>
      {HUB_AGENTS.map((agent) => (
        <div
          key={agent.name}
          className="absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${(agent.x / 400) * 100}%`, top: `${(agent.y / 400) * 100}%` }}
        >
          {/* The disc, centered where its line ends, and over it the agent's name, clear of the
              line. */}
          <span className={HUB_DISC_CLASS_NAME}>
            <Icon name={agent.icon} className="size-4" />
          </span>
          <span className="absolute bottom-full left-1/2 mb-space-050 -translate-x-1/2 text-xs leading-tight font-semibold whitespace-nowrap">
            {agent.name}
          </span>
        </div>
      ))}
      <div
        className="absolute -translate-x-1/2 -translate-y-1/2"
        style={{
          left: `${(HUB_SOURCE.x / 400) * 100}%`,
          top: `${(HUB_SOURCE.y / 400) * 100}%`,
        }}
      >
        {/* The disc stays; the channel in it and its name under it are new for each channel, so
            they play their entrance as one gives way to the next. */}
        <span className={HUB_DISC_CLASS_NAME}>
          <span key={channel.name} className="landing-integration-enter block">
            <Icon name={channel.icon} className="size-4" />
          </span>
        </span>
        <span
          key={channel.name}
          className="landing-integration-enter absolute top-full left-1/2 mt-space-050 -translate-x-1/2 text-center leading-tight whitespace-nowrap"
        >
          <span className="block text-xs font-semibold">{channel.name}</span>
          <span className="block text-[10px] text-[var(--bo-muted)]">{channel.detail}</span>
        </span>
      </div>
    </div>
  );
}

/**
 * A skill browser: the skills down one side, by where they were found, and the chosen one's page
 * beside them. The choice moves from skill to skill.
 */
function SkillsVisual() {
  const chosen = useTour(SKILLS.length, 0, SKILL_MS);
  const skill = SKILLS[chosen];
  return (
    <div
      className={`${CARD_CLASS_NAME} grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] divide-x divide-[color:var(--bo-border)]`}
    >
      <div className="p-space-100">
        <div className="flex items-center gap-space-050 rounded-md border border-[color:var(--bo-border)] px-space-100 py-space-050 text-xs text-[var(--bo-muted)]">
          <Icon name="search" className="size-3.5 shrink-0" />
          Search skills
        </div>
        <ul className="mt-space-100 space-y-space-025">
          {SKILLS.map((item, index) => (
            <li
              key={item.name}
              className={`flex items-center gap-space-100 rounded-md px-space-100 py-space-100 transition-colors duration-300 ${index === chosen ? "bg-[var(--bo-panel-2)] text-[var(--bo-fg)]" : "text-[var(--bo-muted)]"}`}
            >
              <Icon name="book-open" className="size-3.5 shrink-0" />
              <span className="truncate font-mono text-[11px]">{item.name}</span>
            </li>
          ))}
        </ul>
      </div>
      {/* A new page for each skill, so it plays its entrance. */}
      <div key={skill.name} className="landing-integration-enter p-space-150">
        <span className="inline-block rounded-full bg-[var(--bo-panel-2)] px-space-100 py-space-025 text-[10px] text-[var(--bo-muted)]">
          {skill.source}
        </span>
        <p className="mt-space-100 font-mono text-xs font-semibold break-all">{skill.name}</p>
        <p className="mt-space-100 text-xs leading-relaxed text-[var(--bo-muted)]">
          {skill.description}
        </p>
        {/* The rest of the skill's text, as lines of a page. */}
        <div aria-hidden="true" className="mt-space-200 space-y-space-100">
          <div className="h-1.5 w-full rounded-full bg-[var(--bo-panel-2)]" />
          <div className="h-1.5 w-5/6 rounded-full bg-[var(--bo-panel-2)]" />
          <div className="h-1.5 w-2/3 rounded-full bg-[var(--bo-panel-2)]" />
        </div>
      </div>
    </div>
  );
}
