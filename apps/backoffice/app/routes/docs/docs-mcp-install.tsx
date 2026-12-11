import { PillLabel, pillClassName } from "@fragno-private/design-system/controls/pill-button";
import { type Locale, useLocale } from "@fragno-private/design-system/i18n/locale";

// Microsoft's VS Code icon, from code.visualstudio.com/brand, whose guidelines ask for it in its
// own blue everywhere.
import vsCodeIconUrl from "./vscode.svg?url";

const MCP_URL = "https://leyway.com/api/v0/mcp";

// VS Code's install link: it opens VS Code with Leyway filled in, for the reader to confirm. The
// server's config travels as URL-encoded JSON.
const VS_CODE_INSTALL = `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: "leyway", type: "http", url: MCP_URL }))}`;

const COPY: Record<Locale, string> = {
  en: "Add to VS Code",
  nl: "Toevoegen aan VS Code",
};

/** A button that adds Leyway's MCP server to VS Code. */
export function VsCodeInstallButton() {
  return (
    <div className="docs-mcp-install">
      <a
        href={VS_CODE_INSTALL}
        className={pillClassName({ variant: "outlined", size: "default", ring: false })}
      >
        <img src={vsCodeIconUrl} alt="" className="size-4" />
        <PillLabel>{COPY[useLocale()]}</PillLabel>
      </a>
    </div>
  );
}
