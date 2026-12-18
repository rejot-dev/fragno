import { AgentFace } from "../brand/agent-face";
import { Button } from "../controls/button";
import { BackofficeStatusLight } from "../feedback/status-light";
import { Icon } from "../icon";
import { AgentDetailHeader } from "./agent-detail-header";
import { AgentMonogram } from "./agent-monogram";

export default { title: "Agents/Detail header" };

const profileToggle = (
  <Button variant="ghost" className="shrink-0 px-space-100 text-[var(--bo-muted)] lg:hidden">
    <Icon name="sidebar" className="size-4" />
    Profile
  </Button>
);

export function Agent() {
  return (
    <AgentDetailHeader
      mark={<AgentMonogram agentName="bookkeeper" displayName="Bookkeeper" size="header" />}
      displayName="Bookkeeper"
      listing={{ group: "Finance", maintainer: "Installed by package bookkeeping" }}
      status={
        <BackofficeStatusLight tone="info" icon={false} role="status">
          2 queued
        </BackofficeStatusLight>
      }
      actions={profileToggle}
    />
  );
}

export function Assistant() {
  return (
    <AgentDetailHeader
      mark={<AgentFace size="peel" motion="lively" />}
      displayName="Assistant"
      listing={{ group: "Assistant", maintainer: "Built in" }}
      status={
        <BackofficeStatusLight tone="live" role="status">
          Answering
        </BackofficeStatusLight>
      }
      actions={profileToggle}
    />
  );
}

export function WhileSynchronizing() {
  return (
    <AgentDetailHeader
      mark={<AgentMonogram agentName="triage" displayName="Triage" size="header" />}
      displayName="Triage"
      listing={null}
      status={null}
      actions={profileToggle}
    />
  );
}
