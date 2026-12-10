export default { title: "Copywriting/Product description" };

// Answers to "what is Leyway?", set one under the other to compare. Every longer description
// starts from the one chosen.
const VARIANTS = [
  "Leyway is an automation workspace that evolves with your business. We provide the secure and reliable building blocks your agents work with.",
  "Leyway is the automation workspace that learns and evolves with your business. Agents securely build and manage automations from reliable building blocks.",
] as const;

export function ProductDescription() {
  return (
    <div className="flex max-w-4xl flex-col gap-space-600 px-page py-section">
      <header>
        <h2 className="font-heading text-3xl font-medium tracking-[-0.02em]">
          Product description
        </h2>
        <p className="mt-stack max-w-2xl text-base leading-7 text-pretty text-[var(--bo-muted)]">
          What Leyway is, in two sentences. Use it wherever someone asks, and start every longer
          description from it.
        </p>
      </header>
      <ol className="flex flex-col gap-space-500">
        {VARIANTS.map((variant) => (
          <li key={variant}>
            <blockquote className="border-l-2 border-[color:var(--bo-accent)] pl-space-300 text-2xl leading-[1.4] font-medium tracking-[-0.01em] text-pretty">
              {variant}
            </blockquote>
          </li>
        ))}
      </ol>
    </div>
  );
}
