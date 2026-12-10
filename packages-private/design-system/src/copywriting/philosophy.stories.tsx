export default { title: "Copywriting/Philosophy" };

type Kind = { name: string; traits: readonly string[] };

// The distinction everything else rests on, set side by side so the two are never blurred.
const KINDS: readonly [Kind, Kind] = [
  {
    name: "Deterministic work",
    traits: [
      "The same input gives the same result, every time.",
      "Most of a business, and for good reasons.",
      "What workflows do.",
    ],
  },
  {
    name: "Probabilistic work",
    traits: [
      "Flexible: finds patterns in chaotic environments.",
      "Can give a different result each time.",
      "What agents, in essence LLMs with memory, do.",
    ],
  },
];

const ARGUMENT: readonly { title: string; body: string }[] = [
  {
    title: "Most of a business is deterministic, and should be.",
    body: "Invoices, approvals, handoffs: the work a business depends on has to happen the same way every time. That isn't a limitation to engineer away; it's why the business can be trusted.",
  },
  {
    title: "Automation exists to remove the random.",
    body: "The original idea of automating a process is to run it reliably, eliminating the chance of doing random things. Making everything agentic brings that chance back, so it doesn't solve the problem automation was for.",
  },
  {
    title: "Agents find the deterministic workflows.",
    body: "Agents are probabilistic, and that is their strength: they are flexible and find the fixed patterns in chaotic work. In Leyway they capture those patterns and turn them into deterministic workflows.",
  },
  {
    title: "Agents evolve the workflows with the business.",
    body: "Businesses change, and the environment a workflow runs in changes with them. Agents observe the workflows as they run and make sure they evolve with it, so each one stays deterministic as the business moves.",
  },
];

/** Why Leyway is built the way it is: deterministic work, with agents as the way in. */
export function Philosophy() {
  return (
    <div className="flex max-w-4xl flex-col gap-space-600 px-page py-section">
      <header>
        <h2 className="font-heading text-3xl font-medium tracking-[-0.02em]">Philosophy</h2>
        <p className="mt-stack max-w-2xl text-base leading-7 text-pretty text-[var(--bo-muted)]">
          There is a fundamental distinction between deterministic and probabilistic work. Leyway is
          built on keeping them apart, and on using each for what it does best.
        </p>
      </header>
      <div className="grid gap-space-200 sm:grid-cols-2">
        {KINDS.map((kind) => (
          <section key={kind.name} className="border border-[color:var(--bo-border)] p-card">
            <h3 className="text-lg font-semibold">{kind.name}</h3>
            <ul className="mt-space-150 flex list-disc flex-col gap-space-050 pl-space-300 text-base leading-7">
              {kind.traits.map((trait) => (
                <li key={trait}>{trait}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <ol className="flex flex-col gap-space-400">
        {ARGUMENT.map((step, index) => (
          <li key={step.title} className="grid grid-cols-[2rem_1fr] gap-space-150">
            <span className="font-mono text-sm text-[var(--bo-muted)] tabular-nums">
              {String(index + 1).padStart(2, "0")}
            </span>
            <div>
              <h3 className="text-xl font-semibold tracking-[-0.01em] text-balance">
                {step.title}
              </h3>
              <p className="mt-space-100 max-w-2xl text-base leading-7 text-pretty text-[var(--bo-muted)]">
                {step.body}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
