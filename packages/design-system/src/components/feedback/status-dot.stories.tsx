import { BackofficeStatusDot } from "./status-dot";

export default { title: "Feedback/Status dot" };

export function Tones() {
  return (
    <div className="flex flex-wrap gap-space-300 text-sm">
      <BackofficeStatusDot tone="info">Queued</BackofficeStatusDot>
      <BackofficeStatusDot tone="live">Running</BackofficeStatusDot>
      <BackofficeStatusDot tone="waiting">Degraded</BackofficeStatusDot>
      <BackofficeStatusDot tone="failed">Failed</BackofficeStatusDot>
      <BackofficeStatusDot tone="muted">Stopped</BackofficeStatusDot>
    </div>
  );
}
