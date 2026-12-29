import { ASSISTANT_TINTS, AssistantFace, assistantTintFromId } from "../brand/assistant-face";
import {
  SelectorMenu,
  SelectorMenuButton,
  SelectorMenuGroup,
  SelectorMenuLink,
  SelectorMenuNote,
  SelectorMenuOption,
  SelectorMenuPopup,
  SelectorMenuTrigger,
} from "./selector-menu";

export default { title: "Controls/Selector menu" };

export function Options() {
  return (
    <div className="flex h-16 w-72 items-stretch border border-[color:var(--bo-border)]">
      <SelectorMenu onOpenChange={null}>
        <SelectorMenuTrigger
          label="Organization"
          value="Acme Inc."
          ariaLabel="Switch scope. Current context: Acme Inc."
          layout={{ kind: "fill" }}
        />
        <SelectorMenuPopup
          anchor="scrolls"
          side="bottom"
          align="start"
          height="capped"
          width="content"
        >
          <SelectorMenuGroup label="Organizations">
            <SelectorMenuOption
              tile={{ mark: { kind: "letter", letter: "A" }, color: { kind: "primary" } }}
              to="/acme"
              label="Acme Inc."
              description={null}
              badge={null}
              current
            />
            <SelectorMenuOption
              tile={{
                mark: { kind: "letter", letter: "G" },
                color: { kind: "seeded", seed: "org:globex" },
              }}
              to="/globex"
              label="Globex"
              description={null}
              badge={null}
              current={false}
            />
          </SelectorMenuGroup>
          <SelectorMenuGroup label={null}>
            <SelectorMenuNote tone="muted">Synchronizing…</SelectorMenuNote>
            <SelectorMenuNote tone="error">Unable to load projects.</SelectorMenuNote>
          </SelectorMenuGroup>
        </SelectorMenuPopup>
      </SelectorMenu>
    </div>
  );
}

export function Workspace() {
  return (
    <div className="flex h-16 w-72 items-stretch border border-[color:var(--bo-border)]">
      <SelectorMenu onOpenChange={null}>
        <SelectorMenuTrigger
          label="Personal"
          value="niklas@rejot.dev"
          ariaLabel="Switch scope. Current context: niklas@rejot.dev"
          layout={{
            kind: "workspace",
            mark: { kind: "icon", icon: "user" },
            color: { kind: "assistant", tint: assistantTintFromId("niklas") },
            collapsed: false,
          }}
        />
        <SelectorMenuPopup
          anchor="scrolls"
          side="bottom"
          align="start"
          height="capped"
          width="trigger"
        >
          <SelectorMenuGroup label="Personal">
            <SelectorMenuOption
              tile={{
                mark: { kind: "icon", icon: "user" },
                color: { kind: "assistant", tint: assistantTintFromId("niklas") },
              }}
              to="/me"
              label="niklas@rejot.dev"
              description={null}
              badge={null}
              current
            />
          </SelectorMenuGroup>
        </SelectorMenuPopup>
      </SelectorMenu>
    </div>
  );
}

// Too narrow for the label or the value: each stays on one line and ends in an ellipsis.
export function NarrowWorkspace() {
  return (
    <div className="flex h-16 w-44 items-stretch border border-[color:var(--bo-border)]">
      <SelectorMenu onOpenChange={null}>
        <SelectorMenuTrigger
          label="Member workspace"
          value="Johanna van der Berg"
          ariaLabel="Switch scope. Current context: Johanna van der Berg"
          layout={{
            kind: "workspace",
            mark: { kind: "icon", icon: "user" },
            color: { kind: "assistant", tint: assistantTintFromId("johanna") },
            collapsed: false,
          }}
        />
        <SelectorMenuPopup
          anchor="scrolls"
          side="bottom"
          align="start"
          height="capped"
          width="content"
        >
          <SelectorMenuGroup label="Member workspaces">
            <SelectorMenuOption
              tile={{
                mark: { kind: "icon", icon: "user" },
                color: { kind: "assistant", tint: assistantTintFromId("johanna") },
              }}
              to="/johanna"
              label="Johanna van der Berg"
              description="Acme Inc. member"
              badge={null}
              current
            />
          </SelectorMenuGroup>
        </SelectorMenuPopup>
      </SelectorMenu>
    </div>
  );
}

export function Collapsed() {
  return (
    <div className="flex h-16 w-16 items-stretch border border-[color:var(--bo-border)]">
      <SelectorMenu onOpenChange={null}>
        <SelectorMenuTrigger
          label="Organization"
          value="Acme Inc."
          ariaLabel="Switch scope. Current context: Acme Inc."
          layout={{
            kind: "workspace",
            mark: { kind: "letter", letter: "A" },
            color: { kind: "primary" },
            collapsed: true,
          }}
        />
        <SelectorMenuPopup
          anchor="scrolls"
          side="bottom"
          align="start"
          height="capped"
          width="content"
        >
          <SelectorMenuGroup label="Organizations">
            <SelectorMenuOption
              tile={{ mark: { kind: "letter", letter: "A" }, color: { kind: "primary" } }}
              to="/acme"
              label="Acme Inc."
              description={null}
              badge={null}
              current
            />
          </SelectorMenuGroup>
        </SelectorMenuPopup>
      </SelectorMenu>
    </div>
  );
}

export function Empty() {
  return (
    <div className="flex h-16 w-72 items-stretch border border-[color:var(--bo-border)]">
      <SelectorMenu onOpenChange={null}>
        <SelectorMenuTrigger
          label="Project"
          value={null}
          ariaLabel="Switch project"
          layout={{ kind: "fill" }}
        />
        <SelectorMenuPopup
          anchor="scrolls"
          side="bottom"
          align="start"
          height="capped"
          width="content"
        >
          <SelectorMenuGroup label={null}>
            <SelectorMenuOption
              tile={null}
              to="/projects/new"
              label="Create project"
              description={null}
              badge={null}
              current={false}
            />
          </SelectorMenuGroup>
        </SelectorMenuPopup>
      </SelectorMenu>
    </div>
  );
}

export function Actions() {
  return (
    <div className="flex h-16 justify-end border border-[color:var(--bo-border)]">
      <SelectorMenu onOpenChange={null}>
        <SelectorMenuTrigger
          label="Account"
          value="Ada Lovelace"
          ariaLabel="Open account menu for Ada Lovelace"
          layout={{ kind: "hug", initials: "AL" }}
        />
        <SelectorMenuPopup
          anchor="scrolls"
          side="bottom"
          align="end"
          height="content"
          width="content"
          className="w-72"
        >
          <SelectorMenuGroup label="Workspace">
            <SelectorMenuLink to="/settings" icon="settings">
              Settings
            </SelectorMenuLink>
          </SelectorMenuGroup>
          <SelectorMenuGroup label={null}>
            <SelectorMenuButton icon="log-out" disabled={false} onClick={() => undefined}>
              Sign out
            </SelectorMenuButton>
          </SelectorMenuGroup>
        </SelectorMenuPopup>
      </SelectorMenu>
    </div>
  );
}

/**
 * A personal workspace's tile beside its owner's assistant, for every tint the assistant can wear,
 * in the order people get them. The tile is a lighter take on the face; switch the theme in the
 * toolbar to check both.
 */
export function PersonalWorkspaceTiles() {
  return (
    <ol className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-space-150 p-card">
      {ASSISTANT_TINTS.map((tint, position) => (
        <li
          // Positions are the tints' identity: the list never changes order.
          key={position}
          className="flex items-center gap-space-150 rounded-[6px] border border-[color:var(--bo-border)] p-space-100"
        >
          <div className="flex h-10 w-10 items-stretch">
            <SelectorMenu onOpenChange={null}>
              <SelectorMenuTrigger
                label="Personal"
                value={`Person ${position + 1}`}
                ariaLabel={`Switch scope. Current context: Person ${position + 1}`}
                layout={{
                  kind: "workspace",
                  mark: { kind: "icon", icon: "user" },
                  color: { kind: "assistant", tint },
                  collapsed: true,
                }}
              />
            </SelectorMenu>
          </div>
          <AssistantFace tint={tint} size="bar" motion="resting" />
          <span className="text-xs text-[var(--bo-muted)]">#{position + 1}</span>
        </li>
      ))}
    </ol>
  );
}
