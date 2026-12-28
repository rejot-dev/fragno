/** "Good morning" until noon, "Good afternoon" until six, then "Good evening". */
function greetingFor(now: number): string {
  const hour = new Date(now).getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

/** Greets the person by their first name. */
export function DashboardGreeting({ now, personName }: { now: number; personName: string }) {
  // An account may have no name, so the greeting goes without one.
  const firstName = personName.trim().split(/\s+/)[0] ?? "";
  return (
    <header className="pb-space-100">
      <h1 className="text-3xl font-medium tracking-tight text-balance text-[var(--bo-fg)]">
        {greetingFor(now)}
        {firstName === "" ? "" : `, ${firstName}`}
      </h1>
    </header>
  );
}
