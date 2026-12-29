/** "Good morning" until noon, "Good afternoon" until six, then "Good evening". */
function greetingFor(now: number): string {
  const hour = new Date(now).getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

/**
 * The first word of a name, capitalized: accounts take names as people type them, such as
 * "ada lovelace". Only the first letter changes, so "McKenzie" keeps its inner capital.
 */
function firstNameOf(personName: string): string {
  // By code point, so a first letter outside the Basic Multilingual Plane stays whole.
  const [first = "", ...rest] = personName.trim().split(/\s+/)[0] ?? "";
  return first.toLocaleUpperCase() + rest.join("");
}

/** Greets the person by their first name. */
export function DashboardGreeting({ now, personName }: { now: number; personName: string }) {
  // An account may have no name, so the greeting goes without one.
  const firstName = firstNameOf(personName);
  return (
    <header className="pb-space-100">
      <h1 className="text-3xl font-medium tracking-tight text-balance text-[var(--bo-fg)]">
        {greetingFor(now)}
        {firstName === "" ? "" : `, ${firstName}`}
      </h1>
    </header>
  );
}
