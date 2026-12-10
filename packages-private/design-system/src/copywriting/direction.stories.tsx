export default { title: "Copywriting/Direction" };

type Stance = { title: string; body: string };

const WE_BELIEVE: readonly Stance[] = [
  {
    title: "Every company will need this, and the time to start is now.",
    body: "Automation is no longer optional. The companies that capture their manual work and automate it first will move faster than the ones still doing it by hand. Every company should feel the urgency to accelerate.",
  },
  {
    title: "Manual work should be captured and made deterministic.",
    body: "Capture how the work is done once, and turn it into a workflow that runs the same way every time. Don't let AI agents reinvent the wheel on every run.",
  },
  {
    title: "Technical expertise, through the platform.",
    body: "Leyway gives every team access to technical expertise without hiring it. People describe the work in plain words; the platform brings the know-how to build the workflows, connect the tools, and set the permissions. The workflows do the work, and record every step.",
  },
];

const WE_ARE_NOT: readonly Stance[] = [
  {
    title: "An AI employee.",
    body: "We don't sell agents that stand in for a person and improvise the job each time. Agents write the workflow; the workflow does the work.",
  },
  {
    title: "A vibecoding platform.",
    body: "Agents don't generate whatever code a prompt asks for. They put workflows together from building blocks we build, secure, and curate, so every piece that touches your systems is one we stand behind.",
  },
];

const SECURITY_STANCE: Stance = {
  title: "Automation that runs a business has to be secure and reliable by design.",
  body: "Many businesses have tried building their own tools with AI. It proves the work can be automated, but a vibecoded tool holds the keys to their systems with nobody watching it. Leyway is how they keep the speed and drop the risk.",
};

type Contrast = { concern: string; vibecoded: string; leyway: string };

// Each Leyway column states only what the product already promises on the site, so the
// comparison stays a set of facts someone can check, not a scare.
const VIBECODED_CONTRASTS: readonly Contrast[] = [
  {
    concern: "Access",
    vibecoded: "API keys pasted into code, with whatever access the key happens to have.",
    leyway: "Only the access you approve, and you can see exactly what that is.",
  },
  {
    concern: "Acting",
    vibecoded: "Does whatever the code says, whenever it runs.",
    leyway: "Asks a person before it acts, when it matters.",
  },
  {
    concern: "Record",
    vibecoded: "When something goes wrong, nobody can say what happened or why.",
    leyway: "Records every step, so you know why everything happened.",
  },
  {
    concern: "Behavior",
    vibecoded: "Changes every time someone prompts a fix.",
    leyway: "Runs the same way every time.",
  },
  {
    concern: "Upkeep",
    vibecoded: "Maintained by whoever wrote the prompt, until they leave.",
    leyway: "We build, host, secure, and maintain the tools, hosted in the EU.",
  },
];

// Phrases that pull the copy toward the AI employee direction, so they stay out of it.
const AVOID = ["AI employee", "AI coworker", "digital worker", "hire an agent"] as const;

/** Where Leyway's copy points: what we believe, and what we are not. */
export function Direction() {
  return (
    <div className="flex max-w-4xl flex-col gap-space-600 px-page py-section">
      <header>
        <h2 className="font-heading text-3xl font-medium tracking-[-0.02em]">Direction</h2>
        <p className="mt-stack max-w-2xl text-base leading-7 text-pretty text-[var(--bo-muted)]">
          Every line of copy should point the same way. When a line could belong to either side,
          rewrite it.
        </p>
      </header>
      <StanceList title="We believe" stances={WE_BELIEVE} tone="believe" />
      <StanceList title="We are not" stances={WE_ARE_NOT} tone="not" />
      <section>
        <StanceList title="Against vibecoded tools" stances={[SECURITY_STANCE]} tone="believe" />
        <p className="mt-space-300 max-w-2xl text-sm leading-6 text-pretty text-[var(--bo-muted)]">
          Don't mock the teams who built their own: they were right that the work can be automated.
          Show them, fact by fact, what their tool can't promise.
        </p>
        <table className="mt-space-200 w-full border-collapse text-left text-sm leading-6">
          <thead>
            <tr className="border-b border-[color:var(--bo-border)] text-xs tracking-wide text-[var(--bo-muted)] uppercase">
              <th className="py-space-100 pr-space-200 font-semibold" />
              <th className="py-space-100 pr-space-200 font-semibold">A vibecoded tool</th>
              <th className="py-space-100 font-semibold">Leyway</th>
            </tr>
          </thead>
          <tbody>
            {VIBECODED_CONTRASTS.map((contrast) => (
              <tr
                key={contrast.concern}
                className="border-b border-[color:var(--bo-border)] align-top"
              >
                <th className="py-space-150 pr-space-200 font-semibold">{contrast.concern}</th>
                <td className="py-space-150 pr-space-200 text-[var(--bo-muted)]">
                  {contrast.vibecoded}
                </td>
                <td className="py-space-150">{contrast.leyway}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <h3 className="text-lg font-semibold">Keep out of the copy</h3>
        <ul className="mt-space-150 flex flex-wrap gap-space-100">
          {AVOID.map((phrase) => (
            <li
              key={phrase}
              className="border border-[color:var(--bo-border)] px-space-150 py-space-050 text-sm text-[var(--bo-muted)] line-through"
            >
              {phrase}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function StanceList({
  title,
  stances,
  tone,
}: {
  title: string;
  stances: readonly Stance[];
  tone: "believe" | "not";
}) {
  return (
    <section>
      <h3 className="text-xs font-semibold tracking-wide text-[var(--bo-muted)] uppercase">
        {title}
      </h3>
      <ul className="mt-space-200 flex flex-col gap-space-300">
        {stances.map((stance) => (
          <li
            key={stance.title}
            className={
              tone === "believe"
                ? "border-l-2 border-[color:var(--bo-accent)] pl-space-200"
                : "border-l-2 border-[color:var(--bo-border)] pl-space-200"
            }
          >
            <p className="text-xl font-semibold tracking-[-0.01em] text-balance">{stance.title}</p>
            <p className="mt-space-100 max-w-2xl text-base leading-7 text-pretty text-[var(--bo-muted)]">
              {stance.body}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
