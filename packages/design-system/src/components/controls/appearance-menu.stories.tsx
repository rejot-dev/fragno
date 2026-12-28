import { AppearanceSubmenu } from "./appearance-menu";
import { useAppearancePreferences } from "./appearance-preferences";
import { SelectorMenu, SelectorMenuPopup, SelectorMenuTrigger } from "./selector-menu";

export default { title: "Controls/Appearance menu" };

// Writes to this origin's localStorage and toggles `.dark` on <html>, overriding the toolbar theme
// until the page reloads.
export function Default() {
  const preferences = useAppearancePreferences();

  return (
    <div className="flex h-16 w-72 items-stretch border border-[color:var(--bo-border)]">
      <SelectorMenu onOpenChange={null}>
        <SelectorMenuTrigger
          label="Account"
          value="Ada Lovelace"
          ariaLabel="Open account menu"
          layout={{ kind: "fill" }}
        />
        <SelectorMenuPopup
          anchor="scrolls"
          side="bottom"
          align="start"
          height="content"
          width="content"
        >
          <AppearanceSubmenu preferences={preferences} />
        </SelectorMenuPopup>
      </SelectorMenu>
    </div>
  );
}
