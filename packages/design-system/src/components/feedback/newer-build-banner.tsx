import { WarningBanner } from "./warning-banner";

/**
 * Asks for a reload once another tab opened a newer build of Leyway: the page's views stopped
 * updating, and it reads its data again only once it loads the new build. It never reloads by
 * itself, so nobody loses what they were typing.
 */
export function NewerBuildBanner({ onReload }: { onReload: () => void }) {
  return (
    <WarningBanner
      action={{ kind: "button", label: "Reload", icon: "refresh-cw", onClick: onReload }}
    >
      <span className="font-semibold">Leyway was updated in another tab.</span> This page no longer
      shows new activity until you reload it. If it still does not after a reload, close
      Leyway&rsquo;s other tabs.
    </WarningBanner>
  );
}
