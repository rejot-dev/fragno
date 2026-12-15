import { LeywayLockup } from "./leyway-lockup";
import { LeywayMark } from "./leyway-mark";

export default { title: "Brand/Leyway mark", tags: ["stable"] };

export function Sizes() {
  return (
    <div className="flex items-end gap-space-200">
      <LeywayMark className="h-4 w-auto" />
      <LeywayMark className="h-8 w-auto" />
      <LeywayMark className="h-16 w-auto" />
    </div>
  );
}

export function WithWordmark() {
  return <LeywayLockup className="text-[length:calc(var(--spacing)*8)]" />;
}
