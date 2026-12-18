import { BackofficeStatusLight } from "./status-light";

export default { title: "Feedback/Status light" };

export function Tones() {
  return (
    <div className="flex flex-wrap gap-space-150">
      <BackofficeStatusLight tone="info">Info</BackofficeStatusLight>
      <BackofficeStatusLight tone="live">Live</BackofficeStatusLight>
      <BackofficeStatusLight tone="waiting">Waiting</BackofficeStatusLight>
      <BackofficeStatusLight tone="failed">Failed</BackofficeStatusLight>
      <BackofficeStatusLight tone="muted">Muted</BackofficeStatusLight>
    </div>
  );
}

/** Without the icon, for labels that are categories rather than states; the pill keeps its colours. */
export function WithoutIcon() {
  return (
    <div className="flex flex-wrap gap-space-150">
      <BackofficeStatusLight tone="live" icon={false}>
        Ready
      </BackofficeStatusLight>
      <BackofficeStatusLight tone="waiting" icon={false}>
        Unavailable
      </BackofficeStatusLight>
      <BackofficeStatusLight tone="failed" icon={false}>
        Failed
      </BackofficeStatusLight>
    </div>
  );
}

export function Wrapping() {
  return (
    <div className="flex w-64 flex-col gap-space-150">
      <BackofficeStatusLight tone="waiting" wrap>
        Waiting for all external provider synchronizations to finish before retrying
      </BackofficeStatusLight>
      <BackofficeStatusLight tone="waiting" icon={false} wrap>
        Waiting for all external provider synchronizations to finish before retrying
      </BackofficeStatusLight>
    </div>
  );
}
