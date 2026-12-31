import type { IntegrationConnectionDetails } from "@/fragno/runtime-tools/families/integrations/integration-implementation";

import { AutomationDetailRows } from "../automations/detail-rows";
import { DetailSection, describeAuthStatus } from "./connection-display";

export function McpConnectionDetails({
  details: { server, authStatus },
}: {
  details: Extract<IntegrationConnectionDetails, { kind: "mcp" }>;
}) {
  if (server === null) {
    return (
      <DetailSection title="MCP server">
        <p className="px-space-100 py-space-100 text-xs text-[var(--bo-muted)]">
          No MCP server is registered at this address.
        </p>
      </DetailSection>
    );
  }
  const { description, websiteUrl } = server.profile;
  return (
    <>
      <DetailSection title="MCP server">
        {description || websiteUrl ? (
          <div className="space-y-space-050 border-b border-[color:var(--bo-border)] px-space-100 py-space-100 text-xs">
            {description ? (
              <p className="text-pretty text-[var(--bo-muted)]">{description}</p>
            ) : null}
            {websiteUrl ? (
              <a
                href={websiteUrl}
                target="_blank"
                rel="noreferrer"
                className="break-all text-[var(--bo-accent)] hover:underline"
              >
                {websiteUrl}
              </a>
            ) : null}
          </div>
        ) : null}
        <AutomationDetailRows
          layout="inspector"
          rows={[
            { label: "Endpoint", value: server.endpointUrl },
            { label: "Auth", value: describeAuthStatus(authStatus) },
          ]}
        />
      </DetailSection>
      <DetailSection title="Tools">
        {server.tools === null ? (
          <p className="px-space-100 py-space-100 text-xs text-[var(--bo-muted)]">
            The server&apos;s tools have not been discovered yet.
          </p>
        ) : (
          // Columns follow the section's own width, which depends on the page layout around it.
          <div className="@container">
            <ul className="grid gap-space-100 p-space-100 @xl:grid-cols-2 @4xl:grid-cols-3">
              {server.tools.map((tool) => (
                <li
                  key={tool.name}
                  className="space-y-space-050 border border-[color:var(--bo-border)] px-space-100 py-space-100"
                >
                  <ToolHeading title={tool.title} name={tool.name} />
                  {tool.description ? (
                    <p
                      className="line-clamp-3 text-xs text-pretty text-[var(--bo-muted)]"
                      title={tool.description}
                    >
                      {tool.description}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        )}
      </DetailSection>
    </>
  );
}

/** The title leads where a server gives one; the name stays, as calls and grants use it. */
function ToolHeading({ title, name }: { title: string | null; name: string }) {
  return title === null ? (
    <p className="font-mono text-[11px] text-[var(--bo-fg)]">{name}</p>
  ) : (
    <div>
      <p className="text-xs font-medium text-[var(--bo-fg)]">{title}</p>
      <p className="font-mono text-[11px] text-[var(--bo-muted)]">{name}</p>
    </div>
  );
}
