import { execFileSync } from "node:child_process";
import { basename } from "node:path";

import { backofficeDevServerPort } from "@rejot-dev/backoffice-local/dev-server-port";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const BACKOFFICE_DEV_SERVER_SECTION = "backoffice-dev-server";
const TMUX_SECTION = "tmux";
const LEYWAY_MCP_SERVER = "leyway";
// A separate name keeps prod connectable next to the dev server and its tools visibly prod's.
const LEYWAY_PROD_MCP_SERVER = "leyway-prod";
const LEYWAY_PROD_MCP_URL = "https://leyway.com/api/v0/mcp";
// Dev server sign-in callbacks take 25173 and 25200–25999 (port + 20000), so this one is free.
const LEYWAY_PROD_OAUTH_CALLBACK_PORT = 25_172;

function run(cwd: string, command: string, args: string[]): string {
  return execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
}

/**
 * Whether tmux has a session named after the worktree, as `<worktree>` or `<worktree>-<n>`: then
 * the user works on this worktree through tmux and may run its servers there.
 */
function hasWorktreeTmuxSession(cwd: string, worktreeName: string): boolean {
  let sessions: string;
  try {
    sessions = run(cwd, "tmux", ["list-sessions", "-F", "#{session_name}"]);
  } catch {
    // tmux is not installed or no tmux server is running.
    return false;
  }
  return sessions
    .split("\n")
    .some((session) => session === worktreeName || session.startsWith(`${worktreeName}-`));
}

/**
 * Tells the agent which local origin this worktree's Backoffice dev server and preview use, and
 * how to find and start servers in the user's tmux sessions. `/leyway` connects the dev server's
 * MCP endpoint on request, and `/leyway prod` Leyway Cloud's, so sessions that do not use them
 * neither connect nor ask to sign in.
 */
export default function registerBackofficeDevServerExtension(pi: ExtensionAPI) {
  pi.on("before_agent_start", (event, ctx) => {
    let port: number;
    let worktreeName: string;
    try {
      port = backofficeDevServerPort(ctx.cwd);
      worktreeName = basename(run(ctx.cwd, "git", ["rev-parse", "--show-toplevel"]).trim());
    } catch {
      // Outside a git checkout there is no worktree, so no port to report.
      return;
    }

    event.systemPromptOptions.sections[BACKOFFICE_DEV_SERVER_SECTION] =
      `Backoffice's \`pnpm dev\` and \`pnpm preview\` serve http://127.0.0.1:${port} in this ` +
      `worktree. If the port is taken, the server is likely already running; use it. Stop servers ` +
      `you start. Sign in as \`${process.env["USER"] ?? "$USER"}@rejot.dev\` / \`wachtwoord\`, ` +
      `created by \`pnpm --filter @fragno-apps/backoffice-rr dev-account:create\`.`;

    // Only the session naming goes into the prompt, not the live sessions or ports: those change
    // during a run, and every change to a section adds a prompt delta.
    if (!hasWorktreeTmuxSession(ctx.cwd, worktreeName)) {
      return;
    }
    event.systemPromptOptions.sections[TMUX_SECTION] =
      `The user runs servers in tmux sessions named \`${worktreeName}-<n>\`; ` +
      `\`scripts/tmux-ports.sh\` maps panes to ports. Stop, rebuild, and restart those servers in ` +
      `their panes as needed. ` +
      `Start new long-running processes in a detached \`${worktreeName}-<n>\` session, via ` +
      `\`send-keys\` so output survives exit, and kill it when done.`;
  });

  pi.registerCommand(LEYWAY_MCP_SERVER, {
    description:
      "Connect the MCP server of this worktree's Backoffice dev server, or of Leyway Cloud with `prod`",
    getArgumentCompletions: (prefix) =>
      "prod".startsWith(prefix) ? [{ value: "prod", label: "prod" }] : null,
    handler: async (args, ctx) => {
      const target = args.trim();
      if (target === "prod") {
        // Fixed for the same reason as the dev server's: a forwarded port stays forwarded.
        pi.registerMcpServer(LEYWAY_PROD_MCP_SERVER, {
          url: LEYWAY_PROD_MCP_URL,
          oauth: { callbackPort: LEYWAY_PROD_OAUTH_CALLBACK_PORT },
          exposure: "codemode",
          description: "Run Codemode in Leyway Cloud (production)",
        });
        ctx.ui.notify(
          `Leyway Cloud MCP registered at ${LEYWAY_PROD_MCP_URL}. Sign in with /mcp login ${LEYWAY_PROD_MCP_SERVER}; ` +
            `a browser on another machine needs port ${LEYWAY_PROD_OAUTH_CALLBACK_PORT} forwarded for the sign-in callback.`,
          "info",
        );
        return;
      }
      if (target !== "") {
        ctx.ui.notify(`Unknown target "${target}": use /leyway or /leyway prod.`, "error");
        return;
      }

      // The issuer follows the host, and pi rejects a callback from another one. VS Code opens
      // 127.0.0.1 links as localhost, so sign-in only completes when the server is localhost too.
      const port = backofficeDevServerPort(ctx.cwd);
      const url = `http://localhost:${port}/api/v0/mcp`;
      // Pi signs in with its Client ID Metadata Document, the only client identity Leyway accepts,
      // which stores no client and so no callback port: pi would pick a new one each time. A fixed
      // port stays forwarded once VS Code or SSH forwards it to the browser's machine.
      pi.registerMcpServer(LEYWAY_MCP_SERVER, {
        url,
        oauth: { callbackPort: port + 20_000 },
        exposure: "codemode",
        description: "Run Codemode in the local Leyway dev server",
      });
      ctx.ui.notify(
        `Leyway MCP registered at ${url}. Start the dev server, then sign in with /mcp login ${LEYWAY_MCP_SERVER}; ` +
          `a browser on another machine needs port ${port + 20_000} forwarded for the sign-in callback.`,
        "info",
      );
    },
  });
}
