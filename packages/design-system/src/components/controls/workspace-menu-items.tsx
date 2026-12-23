import {
  SelectorMenuButton,
  SelectorMenuFooter,
  SelectorMenuGroup,
  SelectorMenuLink,
  SelectorMenuNote,
  SelectorMenuOption,
  type SelectorMenuTile,
} from "./selector-menu";

// The scope and project menus' contents. The app lists them from the signed-in person's workspaces,
// and the docs draw them from made-up ones, in pictures of the menus.

export type ScopeMenuItemsGroup = {
  key: string;
  label: string;
  options: {
    key: string;
    to: string;
    tile: SelectorMenuTile;
    label: string;
    description: string | null;
    current: boolean;
    /** Starts the option's workspace before it is chosen, when it is worth starting. */
    warm: (() => void) | null;
  }[];
  /** Where every option is listed, when the group shows only some of them. */
  more: { to: string; label: string } | null;
};

/**
 * The scope menu's groups, closed by signing out, which leaves every scope: always in view at the
 * menu's foot, however many scopes scroll above it.
 */
export function ScopeMenuItems({
  groups,
  signOut,
}: {
  groups: readonly ScopeMenuItemsGroup[];
  signOut: { onClick: () => void; signingOut: boolean; error: unknown };
}) {
  return (
    <>
      {groups.map((group) => (
        <SelectorMenuGroup key={group.key} label={group.label}>
          {group.options.map((option) => (
            // Pointing at or moving to an option warms it, beyond the ones opening warmed.
            <span
              key={option.key}
              className="contents"
              onPointerEnter={option.warm ?? undefined}
              onFocus={option.warm ?? undefined}
            >
              <SelectorMenuOption
                to={option.to}
                tile={option.tile}
                label={option.label}
                description={option.description}
                badge={null}
                current={option.current}
              />
            </span>
          ))}
          {group.more ? (
            <SelectorMenuLink to={group.more.to} icon="layers">
              {group.more.label}
            </SelectorMenuLink>
          ) : null}
        </SelectorMenuGroup>
      ))}
      <SelectorMenuFooter>
        <SelectorMenuButton icon="log-out" disabled={signOut.signingOut} onClick={signOut.onClick}>
          {signOut.signingOut ? "Signing out…" : "Sign out"}
        </SelectorMenuButton>
        {signOut.error ? (
          <SelectorMenuNote tone="error">
            {signOut.error instanceof Error ? signOut.error.message : "Unable to sign out."}
          </SelectorMenuNote>
        ) : null}
      </SelectorMenuFooter>
    </>
  );
}

export type ProjectMenuChoice = {
  key: string;
  to: string;
  label: string;
  description: string;
  current: boolean;
};

/** The project menu's choices: out of the project or to another one, then a new one. */
export function ProjectMenuItems({
  switches,
  create,
  loading,
  error,
}: {
  switches: readonly ProjectMenuChoice[];
  create: { to: string; label: string };
  loading: boolean;
  error: string | null;
}) {
  return (
    <>
      {/* Skipped when empty so the action group below does not open on a stray separator. */}
      {switches.length > 0 || loading || error ? (
        <SelectorMenuGroup label={null}>
          {switches.map((choice) => (
            <SelectorMenuOption
              tile={null}
              key={choice.key}
              to={choice.to}
              label={choice.label}
              description={choice.description}
              badge={null}
              current={choice.current}
            />
          ))}
          {loading ? <SelectorMenuNote tone="muted">Loading projects…</SelectorMenuNote> : null}
          {error ? <SelectorMenuNote tone="error">{error}</SelectorMenuNote> : null}
        </SelectorMenuGroup>
      ) : null}
      {/* Creating is an action rather than a destination, so it is set apart like one. */}
      <SelectorMenuGroup label={null}>
        <SelectorMenuLink to={create.to} icon="plus">
          {create.label}
        </SelectorMenuLink>
      </SelectorMenuGroup>
    </>
  );
}
