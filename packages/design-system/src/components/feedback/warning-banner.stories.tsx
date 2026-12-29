import { WarningBanner } from "./warning-banner";

export default { title: "Feedback/Warning banner" };

// The banners built on it, Newer build banner and Member workspace banner, have stories of their
// own; Pages/Dashboard shows them above a page, stacked.

export function WithButton() {
  return (
    <WarningBanner
      action={{ kind: "button", label: "Retry", icon: "refresh-cw", onClick: () => undefined }}
    >
      <span className="font-semibold">Something on this page needs a look.</span> The rest of the
      warning explains what and why.
    </WarningBanner>
  );
}

export function WithLink() {
  return (
    <WarningBanner action={{ kind: "link", label: "Open settings", icon: null, to: "/settings" }}>
      <span className="font-semibold">Something on this page needs a look.</span> The rest of the
      warning explains what and why.
    </WarningBanner>
  );
}
