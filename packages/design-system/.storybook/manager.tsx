// Storybook compiles the manager with the classic JSX transform, which needs React in scope.
import React from "react";
import { addons } from "storybook/manager-api";

// Marks components tagged "stable" in the sidebar. A component carries the tags all of its stories
// share, so a story that opts out with "!stable" takes the mark off its component too. The
// manager is outside the theme, so the badge is styled inline.
addons.setConfig({
  sidebar: {
    renderLabel: (item) =>
      item.type === "component" && item.tags.includes("stable") ? (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          {item.name}
          <span
            title="Stable: we vouch that it works properly, and its interface and functionality are likely to stay."
            style={{
              borderRadius: 3,
              padding: "0 4px",
              fontSize: 10,
              fontWeight: 600,
              lineHeight: "16px",
              color: "#0f5132",
              background: "#d1e7dd",
            }}
          >
            stable
          </span>
        </span>
      ) : (
        item.name
      ),
  },
});
