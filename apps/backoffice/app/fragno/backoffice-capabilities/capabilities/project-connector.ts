import {
  CONNECTOR_TRIGGER_SOURCES,
  connectorTriggerEvents,
} from "@/fragno/runtime-tools/families/integrations/connector-trigger-events";

import type { BackofficeCapability } from "../backoffice-capabilities";

/** Connector stores identity-bound provider accounts in the owning user's scope. */
export const connectorCapability: BackofficeCapability = {
  id: "connector",
  label: "Connector",
  contributions: {
    // Each service with a translator is a source of its own, so a workflow binds to `gmail`.
    eventSources: CONNECTOR_TRIGGER_SOURCES.map((source) => ({
      source,
      label: source,
      description: `Events from people's connected ${source} accounts, through Connector triggers.`,
    })),
    actionProviders: ["integrations"],
    skillPaths: ["skills/configuring-integrations/SKILL.md", "skills/connector-triggers/SKILL.md"],
    externalEntities: [],
    automationEvents: connectorTriggerEvents,
  },
};
