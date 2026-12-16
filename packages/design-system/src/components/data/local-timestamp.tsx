import { ClientOnly } from "../client-only";

function formatTimestamp(value: Date, timeZone: string | undefined) {
  // Always a 24-hour clock: a browser's English locale is often US, whose AM/PM few readers use.
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "long",
    hourCycle: "h23",
    timeZone,
  }).format(value);
}

/**
 * A moment in the reader's time zone, such as `Dec 16, 2026, 16:46:03 GMT+1`. The server knows no
 * reader's zone, so it renders UTC, which the browser replaces with local time once it hydrates.
 */
export function LocalTimestamp({ value }: { value: Date }) {
  return (
    <time dateTime={value.toISOString()}>
      <ClientOnly fallback={formatTimestamp(value, "UTC")}>
        {() => formatTimestamp(value, undefined)}
      </ClientOnly>
    </time>
  );
}
