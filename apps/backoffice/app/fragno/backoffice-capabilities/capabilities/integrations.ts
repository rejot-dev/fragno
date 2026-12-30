import type { BackofficeCapability } from "@/fragno/backoffice-capabilities/backoffice-capabilities";
import {
  integrationConnectionDescribedEvent,
  integrationConnectionEvents,
} from "@/fragno/runtime-tools/families/integrations/integration-events";

export const integrationsCapability: BackofficeCapability = {
  id: "integrations",
  label: "Integrations",
  contributions: {
    eventSources: [
      {
        source: "integrations",
        label: "Integrations",
        description: "Connection state changes reported by every integration service.",
      },
    ],
    actionProviders: [],
    skillPaths: [],
    externalEntities: [],
    automationEvents: [...integrationConnectionEvents, integrationConnectionDescribedEvent],
  },
};
