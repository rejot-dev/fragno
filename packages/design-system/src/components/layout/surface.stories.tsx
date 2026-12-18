import { Surface } from "./surface";

export default { title: "Layout/Surface" };

export function Variants() {
  return (
    <div className="grid max-w-3xl gap-space-300 sm:grid-cols-2">
      <Surface variant="panel" element="section" className="p-space-200">
        <code className="font-mono text-xs font-semibold">variant="panel"</code>
        <p className="mt-space-050 text-sm text-[var(--bo-muted)]">
          Records and details, such as the agent roster or an organization's overview.
        </p>
      </Surface>
      <Surface variant="screen" element="section" className="p-space-200">
        <code className="font-mono text-xs font-semibold">variant="screen"</code>
        <p className="mt-space-050 text-sm text-[var(--bo-muted)]">
          A page's one task, such as the OAuth consent and device sign-in screens.
        </p>
      </Surface>
    </div>
  );
}
