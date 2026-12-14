export default { title: "Copywriting/Voice and tone" };

type Principle = { rule: string; detail: string; write: string; avoid: string };

// Drawn from the copy the site already ships, so the guide describes the voice rather than
// inventing one; each "write" example is a line from the product or close to one.
const PRINCIPLES: readonly Principle[] = [
  {
    rule: "Say what it does, plainly.",
    detail:
      "Name the thing and what it does. If a sentence would fit any AI product, it says nothing about this one.",
    write: "Describe how your business runs, and Leyway writes it as workflows you can read.",
    avoid: "Unlock AI-powered automation that transforms the way your business works.",
  },
  {
    rule: "Show the trust; don't claim it.",
    detail:
      "Trust is the product, so earn it with what the product does: it asks first, it records, it repeats.",
    write: "They run the same way every time, ask before they act, and record every step.",
    avoid: "Secure, reliable, trustworthy AI you can count on.",
  },
  {
    rule: "Facts, not features.",
    detail: "A short fact someone can check beats an adjective someone has to believe.",
    write: "Hosted in the EU.",
    avoid: "Enterprise-grade, sovereign cloud infrastructure.",
  },
  {
    rule: "Talk to the person running the business.",
    detail:
      "Say you and your. They know their business; they don't know workflow tools and shouldn't need to.",
    write: "Tell Leyway how a process runs, in your own words.",
    avoid: "Users can configure process definitions through the workflow builder.",
  },
  {
    rule: "Headlines are short sentences.",
    detail:
      "Sentence case, a verb where it fits, a period at the end. A headline that reads as a sentence reads as a promise.",
    write: "Know why everything happened.",
    avoid: "Complete Audit Trail Visibility",
  },
];

type Term = { term: string; meaning: string; instead: string };

const VOCABULARY: readonly Term[] = [
  {
    term: "Leyway",
    meaning: "The product, everywhere people read it.",
    instead: "Backoffice, which is only the name in code.",
  },
  {
    term: "workflow",
    meaning: "What agents write and what runs: code you can read.",
    instead: "flow, script, recipe, or zap.",
  },
  {
    term: "agent",
    meaning: "What writes the workflows and uses tools.",
    instead: "bot, or AI as a noun for a thing that acts.",
  },
  {
    term: "run",
    meaning: "One time a workflow ran, start to finish.",
    instead: "execution or job.",
  },
  {
    term: "step",
    meaning: "One thing a run did. Every step is recorded.",
    instead: "action or task, when you mean a recorded step.",
  },
  {
    term: "tool",
    meaning: "Something an agent can use, such as an app's action.",
    instead: "integration or plugin.",
  },
];

export function Principles() {
  return (
    <div className="flex max-w-4xl flex-col gap-space-600 px-page py-section">
      <Intro title="How Leyway sounds">
        Plain, specific, and calm. Leyway asks people to trust it with real work, so its copy makes
        claims they can check.
      </Intro>
      <ul className="flex flex-col gap-space-500">
        {PRINCIPLES.map((principle) => (
          <li key={principle.rule}>
            <h3 className="text-lg font-semibold">{principle.rule}</h3>
            <p className="mt-space-100 max-w-2xl text-sm leading-6 text-pretty text-[var(--bo-muted)]">
              {principle.detail}
            </p>
            <div className="mt-space-200 grid gap-space-150 sm:grid-cols-2">
              <Example kind="write">{principle.write}</Example>
              <Example kind="avoid">{principle.avoid}</Example>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Vocabulary() {
  return (
    <div className="flex max-w-4xl flex-col gap-space-600 px-page py-section">
      <Intro title="Words we use">
        One word for one thing, every time, so people learn the product once.
      </Intro>
      <dl className="grid grid-cols-[8rem_1fr] gap-x-space-300 gap-y-space-300">
        {VOCABULARY.map((entry) => (
          <div key={entry.term} className="contents">
            <dt className="font-mono text-sm font-semibold">{entry.term}</dt>
            <dd className="text-sm leading-6">
              {entry.meaning}
              <span className="block text-[var(--bo-muted)]">Not {entry.instead}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Intro({ title, children }: { title: string; children: string }) {
  return (
    <header>
      <h2 className="font-heading text-3xl font-medium tracking-[-0.02em]">{title}</h2>
      <p className="mt-stack max-w-2xl text-base leading-7 text-pretty text-[var(--bo-muted)]">
        {children}
      </p>
    </header>
  );
}

function Example({ kind, children }: { kind: "write" | "avoid"; children: string }) {
  return (
    <figure
      className={
        kind === "write"
          ? "border-l-2 border-[color:var(--bo-accent)] pl-space-200"
          : "border-l-2 border-[color:var(--bo-border)] pl-space-200 text-[var(--bo-muted)]"
      }
    >
      <figcaption className="text-xs font-semibold tracking-wide uppercase">
        {kind === "write" ? "Write" : "Avoid"}
      </figcaption>
      <blockquote className="mt-space-050 text-base leading-7">{children}</blockquote>
    </figure>
  );
}
