import { cn } from "@leyway/design-system/cn";
import { AppearanceOptions } from "@leyway/design-system/controls/appearance-menu";
import {
  appearanceThemeIcon,
  useAppearancePreferences,
} from "@leyway/design-system/controls/appearance-preferences";
import { ButtonLink } from "@leyway/design-system/controls/button";
import {
  SelectorMenu,
  SelectorMenuPopup,
  SelectorMenuTrigger,
} from "@leyway/design-system/controls/selector-menu";

import type { BackofficeMeData } from "@/fragno/auth/contracts";

const THEME_LABELS = { system: "System", light: "Light", dark: "Dark" } as const;

/**
 * How Backoffice looks: the theme and reduced motion, behind the chosen theme's icon in the top
 * bar, or as a labelled row in the phone menu. Who is signed in and signing out are in the scope
 * menu; everything else the user opens is in the sidebar.
 */
export function BackofficeAppearanceMenu({
  me,
  isLoading,
  trigger,
}: {
  me: BackofficeMeData | null;
  isLoading?: boolean;
  trigger: "icon" | "row";
}) {
  // Called before the early returns so the stored appearance is applied even while signed out.
  const appearance = useAppearancePreferences();

  if (isLoading) {
    return (
      <div
        aria-label="Checking session"
        className="bo-control-surface flex size-10 items-center justify-center bg-[var(--bo-panel)] text-[10px] font-semibold text-[var(--bo-muted-2)]"
      >
        …
      </div>
    );
  }

  if (!me?.user) {
    return (
      <ButtonLink to="/backoffice/login" variant="secondary">
        Sign in
      </ButtonLink>
    );
  }

  return (
    <SelectorMenu onOpenChange={null}>
      <SelectorMenuTrigger
        label="Appearance"
        value={trigger === "row" ? THEME_LABELS[appearance.theme] : null}
        ariaLabel="Appearance"
        layout={
          trigger === "row"
            ? { kind: "fill" }
            : { kind: "icon", icon: appearanceThemeIcon(appearance) }
        }
      />
      {/* In the top bar, the agent button's divider sits just right of the icon trigger; the
          shift lays the menu's right border over it instead of beside it. */}
      <SelectorMenuPopup
        anchor="pinned"
        side="bottom"
        align="end"
        height="content"
        width="content"
        className={cn("w-[min(16rem,calc(100vw-1rem))]", trigger === "icon" && "-mr-px")}
      >
        <AppearanceOptions preferences={appearance} />
      </SelectorMenuPopup>
    </SelectorMenu>
  );
}
