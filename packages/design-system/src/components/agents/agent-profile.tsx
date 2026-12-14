import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * What an agent is for and what it may use, in one narrow column beside its conversation: its
 * whole description, the facts that shape its turns, its instructions, and the skills it finds.
 * The page around it names the agent.
 */
export function AgentProfile({
  description,
  model,
  reasoning,
  permissions,
  instructions,
  skills,
}: {
  description: string;
  /** The model it runs, such as "GPT-6.1 Sol", or how it picks one. */
  model: string;
  reasoning: string;
  permissions: readonly string[];
  /** Its rendered instructions; null when it has none. */
  instructions: ReactNode | null;
  skills: ReactNode;
}) {
  return (
    <article>
      <p className="text-sm leading-6 text-pretty text-[var(--bo-fg)]">{description}</p>

      <dl className="mt-space-200 divide-y divide-[color:var(--bo-border)] border-y border-[color:var(--bo-border)] text-sm">
        <Fact label="Model">{model}</Fact>
        <Fact label="Reasoning">{reasoning}</Fact>
        <Fact label="Permissions">
          {permissions.includes("*") ? (
            "Whatever its prompter may do"
          ) : (
            <span className="flex flex-wrap gap-space-050">
              {permissions.map((grant) => (
                <code
                  key={grant}
                  className="bg-[var(--bo-panel-2)] px-space-050 py-space-025 font-mono text-[11px] shadow-[inset_0_0_0_1px_var(--bo-border)]"
                >
                  {grant}
                </code>
              ))}
            </span>
          )}
        </Fact>
      </dl>

      <ProfileSection title="Instructions">
        {instructions === null ? (
          <p className="text-sm text-[var(--bo-muted)]">
            None: it follows Leyway&apos;s guidance alone.
          </p>
        ) : (
          <Clamped>{instructions}</Clamped>
        )}
      </ProfileSection>

      <ProfileSection title="Skills">
        <p className="mb-space-100 max-w-2xl text-xs leading-5 text-pretty text-[var(--bo-muted)]">
          The agent is told the name and description of each skill it is offered, and reads the rest
          when its work calls for it. It is not told about the others, though it can still read
          them.
        </p>
        {skills}
      </ProfileSection>
    </article>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 py-space-100">
      <dt className="text-xs text-[var(--bo-muted-2)]">{label}</dt>
      <dd className="mt-space-025 text-[var(--bo-fg)]">{children}</dd>
    </div>
  );
}

function ProfileSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-space-300">
      <h3 className="mb-space-100 text-sm font-semibold text-[var(--bo-fg)]">{title}</h3>
      {children}
    </section>
  );
}

/** Content cut to a few lines, with a toggle when there is more. */
function Clamped({ children }: { children: ReactNode }) {
  const content = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    // The ref is set before layout effects run.
    const element = content.current!;
    const measure = () => {
      setOverflows(element.scrollHeight > element.clientHeight + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div>
      <div
        ref={content}
        className={`relative text-sm leading-6 text-[var(--bo-fg)] ${open ? "" : "max-h-36 overflow-hidden"} ${!open && overflows ? "[mask-image:linear-gradient(to_bottom,black_60%,transparent)]" : ""}`}
      >
        {children}
      </div>
      {overflows || open ? (
        <button
          type="button"
          onClick={() => {
            setOpen((current) => !current);
          }}
          className="mt-space-050 cursor-pointer text-xs font-semibold text-[var(--bo-accent-fg)] hover:underline"
        >
          {open ? "Show less" : "Show all"}
        </button>
      ) : null}
    </div>
  );
}
