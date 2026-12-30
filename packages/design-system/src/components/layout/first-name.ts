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
