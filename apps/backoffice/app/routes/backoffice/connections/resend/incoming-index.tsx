export default function BackofficeOrganizationResendIncomingIndex() {
  return (
    <div className="flex h-full flex-col justify-center gap-space-100 text-sm text-[var(--bo-muted)]">
      <p className="text-xs text-[var(--bo-muted)]">Incoming detail</p>
      <p>Select an incoming email on the left to inspect headers, bodies, and attachments.</p>
    </div>
  );
}
