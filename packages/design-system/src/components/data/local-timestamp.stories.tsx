import { LocalTimestamp } from "./local-timestamp";

export default { title: "Data/Local Timestamp" };

export function InTheReadersTimeZone() {
  return <LocalTimestamp value={new Date("2026-12-16T15:46:03Z")} />;
}
