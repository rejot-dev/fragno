import { useState } from "react";

import { CornerMark } from "../feedback/corner-mark";
import { Icon, type IconName } from "../icon";

/**
 * A logo the catalog holds, one the integration publishes for itself for each theme, or a symbol for
 * an integration that has none. A published logo names the symbol that stands in when it does not load.
 */
export type IntegrationCatalogIcon =
  | { kind: "image"; url: string }
  | { kind: "published"; lightUrl: string; darkUrl: string; fallback: IconName }
  | { kind: "symbol"; name: IconName };

/** An integration's icon; one that needs attention has a warning border and triangle. */
export function IntegrationIcon({
  icon,
  marked,
}: {
  icon: IntegrationCatalogIcon;
  marked: boolean;
}) {
  return (
    <span
      className={`relative flex size-10 shrink-0 items-center justify-center rounded-[4px] border bg-[var(--bo-selected-bg)] ${
        marked ? "border-amber-500" : "border-[color:var(--bo-selected-border)]"
      }`}
    >
      <IntegrationIconMark icon={icon} />
      {marked ? <CornerMark /> : null}
    </span>
  );
}

function IntegrationIconMark({ icon }: { icon: IntegrationCatalogIcon }) {
  switch (icon.kind) {
    case "image":
      return <img src={icon.url} alt="" loading="lazy" className="size-6 object-contain" />;
    case "published":
      return [
        { url: icon.lightUrl, theme: "dark:hidden" },
        { url: icon.darkUrl, theme: "hidden dark:block" },
      ].map(({ url, theme }) => (
        // Another address gets its own chance to load.
        <PublishedIcon key={`${theme} ${url}`} url={url} theme={theme} fallback={icon.fallback} />
      ));
    case "symbol":
      return <SymbolIcon name={icon.name} theme="" />;
  }
  throw new Error("Integration icon is unsupported.", { cause: icon satisfies never });
}

function SymbolIcon({ name, theme }: { name: IconName; theme: string }) {
  return <Icon name={name} className={`size-5 text-[var(--bo-muted)] ${theme}`} />;
}

/**
 * One theme's icon. The integration chose its address, so its host is not told which page shows it. It can
 * still receive cookies it set for use on other sites: loading without them shows only icons whose
 * host allows other origins to read them, and not every one does. An icon that does not load is
 * replaced by the symbol. The hidden theme's icon is lazy, so it never loads.
 */
function PublishedIcon({
  url,
  theme,
  fallback,
}: {
  url: string;
  theme: string;
  fallback: IconName;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <SymbolIcon name={fallback} theme={theme} />;
  }
  function fail() {
    setFailed(true);
  }
  return (
    <img
      // An icon in the server's markup can fail before React listens for it.
      ref={(image) => {
        if (image?.complete) {
          image.decode().catch(fail);
        }
      }}
      src={url}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={fail}
      className={`size-6 object-contain ${theme}`}
    />
  );
}
