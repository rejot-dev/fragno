export default { title: "Foundations/Stability" };

/** What the "stable" mark on a component means, and how a component gets it. */
export function Stability() {
  return (
    <div className="flex max-w-3xl flex-col gap-space-400 px-page py-section">
      <header>
        <h2 className="font-heading text-3xl font-medium tracking-[-0.02em]">Stability</h2>
        <p className="mt-stack text-base leading-7 text-pretty text-[var(--bo-muted)]">
          Components marked stable in the sidebar are ones we can vouch for: they work properly, and
          their interface and functionality are likely to stay as they are. Build on them freely.
        </p>
      </header>
      <section>
        <h3 className="text-lg font-semibold">Everything else</h3>
        <p className="mt-space-100 text-base leading-7 text-pretty text-[var(--bo-muted)]">
          A component without the mark may still change its props, its behavior, or its name, or be
          removed. Use it, but expect to follow along when it changes.
        </p>
      </section>
      <section>
        <h3 className="text-lg font-semibold">Marking a component stable</h3>
        <p className="mt-space-100 text-base leading-7 text-pretty text-[var(--bo-muted)]">
          Add the tag to the component&apos;s stories. Every story in the file inherits it, and the
          sidebar&apos;s tag filter can show only stable components.
        </p>
        <pre className="mt-space-150 overflow-x-auto border border-[color:var(--bo-border)] p-card font-mono text-sm">
          {`export default { title: "Controls/Button", tags: ["stable"] };`}
        </pre>
      </section>
    </div>
  );
}
