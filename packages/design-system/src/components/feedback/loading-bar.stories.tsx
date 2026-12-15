import { LoadingBar, LoadingLine } from "./loading-bar";

export default { title: "Feedback/Loading bar" };

export function Default() {
  return (
    <div className="w-80">
      <LoadingBar label="Loading workflows" />
    </div>
  );
}

export function FullWidth() {
  return <LoadingBar label="Loading page" />;
}

export function InPanel() {
  return (
    <div className="w-96 border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150">
      <p className="text-sm font-semibold">Connecting Slack</p>
      <p className="mt-space-050 text-xs text-[var(--bo-muted)]">
        Waiting for the provider to respond…
      </p>
      <div className="mt-space-150">
        <LoadingBar label="Connecting Slack" />
      </div>
    </div>
  );
}

export function LineAlongAHeader() {
  return (
    <header className="relative flex h-16 w-[40rem] items-center border-b border-[color:var(--bo-border)] bg-[var(--bo-bg)] px-space-200 text-sm font-semibold">
      Dashboard
      <div className="absolute inset-x-0 bottom-0">
        <LoadingLine label="Loading page" />
      </div>
    </header>
  );
}
