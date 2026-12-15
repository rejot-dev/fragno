export default { title: "Copywriting/Target audience" };

const ENTERPRISE = {
  who: "The people who own how the business runs, and the manual work that keeps it running.",
  // What the copy has to tell them for them to act, in their terms rather than ours.
  needs: [
    "Work their teams do by hand today runs on its own, the same way every time.",
    "Nothing acts without the access they approve, and every step is on the record.",
    "Processes run the same way across every team that uses them.",
  ],
} as const;

/** Who Leyway's copy is written for, and what they need to hear. */
export function TargetAudience() {
  return (
    <div className="flex max-w-4xl flex-col gap-space-600 px-page py-section">
      <header>
        <h2 className="font-heading text-3xl font-medium tracking-[-0.02em]">Target audience</h2>
        <p className="mt-stack max-w-2xl text-base leading-7 text-pretty text-[var(--bo-muted)]">
          Enterprises, and only enterprises. Write every line for them; a line written for anyone
          else doesn't belong.
        </p>
      </header>
      <section className="border-l-2 border-[color:var(--bo-accent)] pl-space-200">
        <h3 className="text-xl font-semibold tracking-[-0.01em]">Enterprises</h3>
        <p className="mt-space-100 max-w-2xl text-base leading-7 text-pretty text-[var(--bo-muted)]">
          {ENTERPRISE.who}
        </p>
        <h4 className="mt-space-200 text-xs font-semibold tracking-wide text-[var(--bo-muted)] uppercase">
          Needs to hear
        </h4>
        <ul className="mt-space-100 flex list-disc flex-col gap-space-050 pl-space-300 text-base leading-7">
          {ENTERPRISE.needs.map((need) => (
            <li key={need}>{need}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
