import { Button } from "@fragno-private/design-system/controls/button";
import { Callout } from "@fragno-private/design-system/feedback/callout";
import { env } from "cloudflare:workers";
import { useState } from "react";
import { Form, redirect } from "react-router";

import {
  AGENT_PACKAGE,
  agentPackageStatus,
  installsAgent,
} from "../../workers/backoffice/agent-package";
import { installUrl } from "../../workers/backoffice/client";
import { firesEvents } from "../../workers/backoffice/connection";
import { authClient } from "../auth/auth-client";
import { assertSameOrigin, requireAdmin } from "../auth/session.server";
import type { Route } from "./+types/leyway";
import { connectOutcomeSchema, type ConnectOutcome } from "./connect-outcome";

export function meta() {
  return [{ title: "Leyway · CRM" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const admin = await requireAdmin(request);
  const params = new URL(request.url).searchParams;
  const crm = env.CRM.getByName("crm");
  const connection = await crm.connection();
  return {
    connection,
    agent:
      connection.status !== "connected"
        ? null
        : installsAgent(connection.installation)
          ? await agentPackageStatus(env, connection.installation)
          : ({ status: "not-granted" } as const),
    account: await env.AUTH.getByName("auth").backofficeAccount(admin.id),
    connectOutcome: connectOutcomeSchema.nullable().catch(null).parse(params.get("connect")),
    // Better Auth returns a failed link with `error`; a denial is `access_denied`.
    linkOutcome:
      params.get("link") === "failed"
        ? params.get("error") === "access_denied"
          ? ("cancelled" as const)
          : ("failed" as const)
        : null,
  };
}

export async function action({ request }: Route.ActionArgs) {
  assertSameOrigin(request);
  const admin = await requireAdmin(request);
  const intent = (await request.formData()).get("intent");
  if (intent === "connect") {
    const state = await env.CRM.getByName("crm").startConnect(admin.id);
    throw redirect(installUrl(env, state));
  }
  if (intent === "unlink") {
    await env.AUTH.getByName("auth").unlinkBackofficeAccount(admin.id);
    return { status: "unlinked" as const };
  }
  throw new Response("Unknown intent.", { status: 400 });
}

const CONNECT_OUTCOMES: Record<ConnectOutcome, { tone: "live" | "failed"; text: string }> = {
  connected: { tone: "live", text: "The CRM is connected to Leyway." },
  cancelled: { tone: "failed", text: "Connecting was cancelled in Leyway." },
  expired: {
    tone: "failed",
    text: "That connection attempt expired or was started by someone else. Start again.",
  },
  unavailable: { tone: "failed", text: "Leyway could not be reached. Try again shortly." },
  retry: { tone: "failed", text: "Leyway did not confirm the installation. Connect again." },
};

function LinkButton({ label }: { label: string }) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      variant="solid"
      disabled={pending}
      onClick={() => {
        setPending(true);
        void authClient
          .linkSocial({
            provider: "backoffice",
            callbackURL: "/settings/leyway",
            errorCallbackURL: "/settings/leyway?link=failed",
          })
          .finally(() => {
            setPending(false);
          });
      }}
    >
      {label}
    </Button>
  );
}

function AgentStatus({
  agent,
}: {
  agent: NonNullable<Route.ComponentProps["loaderData"]["agent"]>;
}) {
  if (agent.status === "not-granted") {
    return (
      <p className="muted">
        The CRM agent is not installed: the installation needs{" "}
        {["packages.install", "packages.read"]
          .concat(AGENT_PACKAGE.permissions.map((p) => `${p.namespace}.${p.permission}`))
          .join(", ")}{" "}
        for the whole organization. Connect again to grant them.
      </p>
    );
  }
  if (agent.status === "installed") {
    return (
      <p>
        The CRM agent (version {agent.version}) is installed in your Leyway organization. Ask it
        about your contacts there; it drafts the follow-ups admins ask for here.
      </p>
    );
  }
  if (agent.status === "not-installed") {
    return (
      <p className="muted">
        The CRM agent is not installed yet. If it does not appear shortly, Leyway could not install
        it, as when the organization already has an agent named crm; connect again to try again.
      </p>
    );
  }
  return <p className="muted">Leyway could not be reached to check the CRM agent.</p>;
}

export default function LeywaySettings({ loaderData }: Route.ComponentProps) {
  const { connection, account, connectOutcome, linkOutcome, agent } = loaderData;
  const outcome = connectOutcome && CONNECT_OUTCOMES[connectOutcome];
  return (
    <main className="page">
      <h1>Leyway</h1>
      {outcome && (
        <Callout tone={outcome.tone} title="Connecting to Leyway">
          {outcome.text}
        </Callout>
      )}

      <section className="panel">
        <h2>Connection</h2>
        {connection.status === "not-connected" && (
          <p className="muted">
            Connect the CRM to your Leyway organization, so its automations hear about new contacts
            and its agents can read and add them.
          </p>
        )}
        {connection.status === "connected" && (
          <>
            <p>
              Connected by {connection.installation.connectedBy}. Leyway granted:{" "}
              {connection.installation.grantedPermissions
                .map(({ namespace, permission }) => `${namespace}.${permission}`)
                .join(", ") || "nothing"}
              .
            </p>
            {!firesEvents(connection.installation) && (
              <p className="muted">
                Leyway's automations do not hear about new contacts: the installation needs
                events.emit for the whole organization. Connect again to grant it.
              </p>
            )}
          </>
        )}
        {connection.status === "disconnected" && (
          <p className="muted">
            Leyway no longer accepts this CRM, for example because it was uninstalled there. The CRM
            keeps its contacts; connect again to resume.
          </p>
        )}
        {agent && <AgentStatus agent={agent} />}
        <Form method="post">
          <input type="hidden" name="intent" value="connect" />
          <Button variant={connection.status === "connected" ? "secondary" : "solid"} type="submit">
            {connection.status === "not-connected" ? "Connect to Leyway" : "Connect again"}
          </Button>
        </Form>
      </section>

      <section className="panel">
        <h2>Your Leyway account</h2>
        <p className="muted">
          Link your Leyway account so what you ask Leyway to do from the CRM, such as following up
          on a contact, happens as you. Contacts your Leyway agents add are credited to you.
        </p>
        {linkOutcome && (
          <Callout tone="failed" title="Linking your Leyway account">
            {linkOutcome === "cancelled"
              ? "Linking was cancelled in Leyway."
              : "Linking did not finish. A Leyway account links to one CRM user."}
          </Callout>
        )}
        {account.status === "linked" && (
          <>
            <p>
              Linked to {account.name || account.email} ({account.email}).
            </p>
            <Form method="post">
              <input type="hidden" name="intent" value="unlink" />
              <Button variant="secondary" type="submit">
                Unlink
              </Button>
            </Form>
          </>
        )}
        {account.status === "not-linked" && <LinkButton label="Link your Leyway account" />}
        {account.status === "reauthorization-required" && (
          <>
            <p className="muted">
              Leyway no longer accepts your link, for example because you revoked it there.
            </p>
            <LinkButton label="Link again" />
          </>
        )}
        {account.status === "backoffice-unavailable" && (
          <p className="muted">Leyway could not be reached to check your link.</p>
        )}
      </section>
    </main>
  );
}
