import { backofficeContextScopesEqual } from "@leyway/api/v0/shared/scope";
import { AgentDetailHeader } from "@leyway/design-system/agents/agent-detail-header";
import { AgentFace } from "@leyway/design-system/brand/agent-face";
import { AssistantFace, type AssistantTint } from "@leyway/design-system/brand/assistant-face";
import { Button } from "@leyway/design-system/controls/button";
import { PaneMessage, PaneSpinner } from "@leyway/design-system/feedback/pane-message";
import { Icon } from "@leyway/design-system/icon";
import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";
import { backofficePageColumnClassName } from "@leyway/design-system/navigation/tab-header";
import { type ComponentProps, useState } from "react";

import {
  backofficeRouteScopeFromResolvedScope,
  backofficeRuntimeScopeFromResolvedScope,
  type BackofficeScopeSelection,
} from "@/backoffice-runtime/resolved-scope";
import { AgentChat, useAgentChatData } from "@/components/backoffice/agent-chat";
import { AgentProfilePanel } from "@/components/backoffice/agent-profile-panel";
import { SECTION_ICONS } from "@/components/backoffice/section-icons";
import { isPiAssistant } from "@/fragno/pi/agent/agent-definitions";
import { piAgentDisplayName } from "@/fragno/pi/agent/pi-agent-name";
import { piAgentTint } from "@/fragno/pi/agent/pi-agent-tint";
import {
  getBackofficeShellRequest,
  requireRouteScope,
  requireScopeSelection,
} from "@/layouts/backoffice-shell-request.server";

import { shouldRevalidateWithinScope } from "../scope-revalidation";
import type { Route } from "./+types/agent";
import { describePiAgentActivity, type PiAgentListing } from "./agent-activity";
import type { PiAgentActionData } from "./agent-conversation";
import { usePiAgentDirectory } from "./agent-directory";
import { describePiAgentSteward } from "./agent-labels";
import { sendPiAgentMessage } from "./agent-message.server";
import { piAgentStatusLights } from "./agent-status";
import { resumePiManagerAgent, resetPiManagerAgent, stopPiManagerAgent } from "./data";
import { piAgentPath, piAgentsPath } from "./path";

export function loader({ context }: Route.LoaderArgs) {
  const selectedScope = requireScopeSelection(context);
  const personalScope = backofficeContextScopesEqual(
    backofficeRuntimeScopeFromResolvedScope(selectedScope),
    getBackofficeShellRequest(context).personalScope,
  );
  return { selectedScope, personalScope };
}

/** The page reads the agent itself, so navigating within the scope reads nothing. */
export const shouldRevalidate = shouldRevalidateWithinScope;

export function meta({ loaderData, params }: Route.MetaArgs) {
  const scope = loaderData?.selectedScope.label ?? "scope";
  const name = piAgentDisplayName(params.agentName, loaderData?.personalScope ?? false);
  return [{ title: `${name} · Agents · ${scope}` }];
}

/** Stops, resumes, resets, or starts the agent, from its conversation here or in the drawer. */
export async function action(args: Route.ActionArgs): Promise<PiAgentActionData> {
  const { request, params, context } = args;
  const agentName = params.agentName;
  const { scope } = requireRouteScope(context).execution;
  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "stop") {
    const error = await stopPiManagerAgent(request, context, scope, agentName);
    return error ? { ok: false, intent, error } : { ok: true, intent };
  }
  if (intent === "resume") {
    const error = await resumePiManagerAgent(request, context, scope, agentName);
    return error ? { ok: false, intent, error } : { ok: true, intent };
  }
  if (intent === "reset") {
    const error = await resetPiManagerAgent(request, context, scope, agentName);
    return error ? { ok: false, intent, error } : { ok: true, intent };
  }
  // Starting is sending the first turn; the separate intent reloads the agent, which it provisions.
  // A provisioned agent's conversation sends through `messages`.
  if (intent !== "start") {
    return { ok: false, intent: "start", error: "Unsupported agent action." };
  }
  const result = await sendPiAgentMessage({
    request,
    context,
    scope,
    agentName,
    requestId: crypto.randomUUID(),
    formData,
  });
  return result.ok
    ? { ok: true, intent, receipt: result.receipt }
    : { ok: false, intent, error: result.error };
}

/**
 * An agent's page: its conversation, with its profile beside it, or on narrow screens under its
 * header at a tap. People write only to the assistant, so every other agent's conversation here is
 * read-only.
 */
export default function BackofficePiAgent({ loaderData, params }: Route.ComponentProps) {
  const agentPath = piAgentPath(
    backofficeRouteScopeFromResolvedScope(loaderData.selectedScope),
    params.agentName,
  );
  return (
    // Another agent starts over, on its own conversation with its profile closed.
    <PiAgentPage
      key={agentPath}
      selectedScope={loaderData.selectedScope}
      personalScope={loaderData.personalScope}
      agentName={params.agentName}
      agentPath={agentPath}
    />
  );
}

function PiAgentPage({
  selectedScope,
  personalScope,
  agentName,
  agentPath,
}: {
  selectedScope: BackofficeScopeSelection;
  /** Whether the scope is the person's own, where the main agent is their assistant. */
  personalScope: boolean;
  agentName: string;
  agentPath: string;
}) {
  const directory = usePiAgentDirectory();
  // The synchronized directory names and describes the agent as it changes; until it is read,
  // the page names the agent by its address.
  const listing =
    directory.status === "ready"
      ? (directory.agents.find((agent) => agent.agentName === agentName) ?? null)
      : null;
  const { state, reload } = useAgentChatData(agentPath, true, listing?.latestAt?.getTime() ?? null);
  const [profileOpen, setProfileOpen] = useState(false);
  const displayName = piAgentDisplayName(agentName, personalScope);
  // Only the person's own personal scope's main agent is their assistant, written to in the drawer;
  // every other scope's is one of its agents.
  const assistant = personalScope && isPiAssistant({ agentName });
  const assistantTint = piAgentTint(agentName, selectedScope, personalScope);
  const routeScope = backofficeRouteScopeFromResolvedScope(selectedScope);
  const agentsPath = piAgentsPath(routeScope);

  return (
    <div className="flex h-[var(--bo-page-height)] min-h-0 flex-col overflow-hidden">
      <BackofficeTabHeader
        trail={[{ label: "Agents", to: agentsPath, icon: SECTION_ICONS.agents }]}
        items={[
          {
            id: agentName,
            icon: {
              face: <PiAgentFace tint={assistantTint} size="option" motion={faceMotion(listing)} />,
            },
            label: displayName,
            // The menu switches between the agents the assistant hands work to; the assistant is
            // written to in the drawer, so its own page has none.
            siblings:
              directory.status === "ready" && !assistant
                ? directory.agents
                    .filter((agent) => !(personalScope && isPiAssistant(agent)))
                    .map((agent) => ({
                      id: agent.agentName,
                      label: piAgentDisplayName(agent.agentName, personalScope),
                      to: piAgentPath(routeScope, agent.agentName),
                      tile: {
                        face: (
                          <PiAgentFace
                            tint={piAgentTint(agent.agentName, selectedScope, personalScope)}
                            size="option"
                            motion={faceMotion(agent)}
                          />
                        ),
                      },
                      description: null,
                      current: agent.agentName === agentName,
                    }))
                : null,
          },
        ]}
        ariaLabel="Breadcrumb"
        trailing={null}
        options={null}
      />
      <AgentDetailHeader
        mark={<PiAgentFace tint={assistantTint} size="peel" motion={faceMotion(listing)} />}
        displayName={displayName}
        listing={
          listing === null
            ? null
            : {
                group: assistant ? displayName : (listing.definition.category ?? "Agent"),
                maintainer: describePiAgentSteward(listing.definition.steward),
              }
        }
        status={
          listing === null || directory.status !== "ready"
            ? null
            : (piAgentStatusLights(listing) ?? (
                <span className="text-[var(--bo-muted)]">
                  {describePiAgentActivity(listing, directory.now)}
                </span>
              ))
        }
        actions={
          <Button
            variant="ghost"
            aria-expanded={profileOpen}
            aria-controls="agent-profile"
            onClick={() => {
              setProfileOpen((open) => !open);
            }}
            className="shrink-0 px-space-100 text-[var(--bo-muted)] lg:hidden"
          >
            <Icon name="sidebar" className="size-4" />
            Profile
          </Button>
        }
      />
      {/* In the page's standard column, as every page's content is. */}
      <div className={`${backofficePageColumnClassName} flex min-h-0 flex-1 flex-col lg:flex-row`}>
        <aside
          id="agent-profile"
          aria-label={`${displayName}'s profile`}
          className={`backoffice-scroll max-h-[50%] shrink-0 overflow-y-auto border-b border-[color:var(--bo-border)] px-pane py-space-200 lg:order-last lg:block lg:max-h-none lg:w-96 lg:border-b-0 lg:border-l ${profileOpen ? "block" : "hidden"}`}
        >
          {listing !== null ? (
            <AgentProfilePanel
              agent={listing.definition}
              agentPath={agentPath}
              availableModelOptions={
                state.status === "ready" ? state.data.availableModelOptions : null
              }
            />
          ) : directory.status === "loading" ? (
            <PaneSpinner label="Synchronizing agents" />
          ) : (
            <PaneMessage tone="failed">
              {directory.status === "unavailable"
                ? directory.message
                : `${displayName} is not an agent in this scope.`}
            </PaneMessage>
          )}
        </aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <AgentChat
            state={state}
            reload={reload}
            header={null}
            agentPath={agentPath}
            resolvedScope={selectedScope}
            personalScope={personalScope}
            draft={null}
            guide={null}
          />
        </div>
      </div>
    </div>
  );
}

type FaceMotion = ComponentProps<typeof AgentFace>["motion"];

/** An agent's face: round and in its person's tint when it is someone's assistant. */
function PiAgentFace({
  tint,
  size,
  motion,
}: {
  tint: AssistantTint | null;
  size: ComponentProps<typeof AgentFace>["size"];
  motion: FaceMotion;
}) {
  return tint === null ? (
    <AgentFace size={size} motion={motion} />
  ) : (
    <AssistantFace tint={tint} size={size} motion={motion} />
  );
}

/**
 * How an agent's face moves as it is doing, as the Agents page shows it: thinking while it
 * answers, resting once someone stopped it. Lively until the directory has read it.
 */
function faceMotion(listing: PiAgentListing | null): FaceMotion {
  if (listing === null) {
    return "lively";
  }
  return listing.answering ? "thinking" : listing.paused ? "resting" : "lively";
}
