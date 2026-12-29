/** "Good morning" until noon, "Good afternoon" until six, then "Good evening". */
function greetingFor(now: number): string {
  const hour = new Date(now).getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

/**
 * The first word of a name, capitalized: accounts take names as people type them, such as
 * "ada lovelace". Only the first letter changes, so "McKenzie" keeps its inner capital. Whatever
 * greets the person, such as the dashboard or their assistant, calls them this.
 */
export function firstNameOf(personName: string): string {
  // By code point, so a first letter outside the Basic Multilingual Plane stays whole.
  const [first = "", ...rest] = personName.trim().split(/\s+/)[0] ?? "";
  return first.toLocaleUpperCase() + rest.join("");
}

/**
 * The workspace a dashboard shows: what kind it is, such as "Organization", and its name, or null
 * when the kind says it all, as "Personal workspace" does.
 */
export type DashboardGreetingScope = { kind: string; name: string | null };

/**
 * Greets the person by their first name, under the workspace whose figures follow, so a shared
 * workspace's dashboard is not mistaken for their own.
 */
export function DashboardGreeting({
  now,
  personName,
  scope,
}: {
  now: number;
  personName: string;
  scope: DashboardGreetingScope;
}) {
  // An account may have no name, so the greeting goes without one.
  const firstName = firstNameOf(personName);
  return (
    <header className="pb-space-100">
      <p className="text-sm text-[var(--bo-muted)]">
        {scope.kind}
        {scope.name === null ? null : (
          <>
            {" · "}
            <span className="font-medium text-[var(--bo-fg)]">{scope.name}</span>
          </>
        )}
      </p>
      <h1 className="mt-space-050 text-3xl font-medium tracking-tight text-balance text-[var(--bo-fg)]">
        {greetingFor(now)}
        {firstName === "" ? "" : `, ${firstName}`}
      </h1>
    </header>
  );
}
