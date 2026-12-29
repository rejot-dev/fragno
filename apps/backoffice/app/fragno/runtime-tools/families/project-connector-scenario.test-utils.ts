import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  PROJECT_CONNECTOR_TEST_WEBHOOK_SECRET,
  startProjectConnectorTestGateway,
} from "@fragno-dev/project-connector-fragment/testing";

import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioDefinitionInput,
} from "@/fragno/automation/scenario";

/** Exercises the production scoped host with real SQLite and HTTP, never a real project key. */
export async function runProjectConnectorScenario<TVars extends Record<string, unknown>>(
  defineScenario: (
    gateway: Awaited<ReturnType<typeof startProjectConnectorTestGateway>>,
  ) => BackofficeScenarioDefinitionInput<TVars>,
) {
  const gateway = await startProjectConnectorTestGateway();
  try {
    const directory = await mkdtemp(path.join(tmpdir(), "backoffice-project-connector-"));
    try {
      const scenario = defineScenario(gateway);
      await runBackofficeScenario(
        defineBackofficeScenario({
          ...scenario,
          env: { ...projectConnectorScenarioEnv(gateway), ...scenario.env },
          options: { ...scenario.options, sqliteDataDirectory: directory },
        }),
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  } finally {
    await gateway.close();
  }
}

/**
 * Points a scenario's runtime at the test gateway. Scenarios that advance time use it without
 * `runProjectConnectorScenario`: durable hooks in SQLite follow the database's clock, which scenario
 * time does not move, so their retries and schedules never come due.
 */
export function projectConnectorScenarioEnv(
  gateway: Awaited<ReturnType<typeof startProjectConnectorTestGateway>>,
) {
  return {
    OOMOL_CONNECTOR_BASE_URL: gateway.baseUrl,
    OOMOL_PROJECT_API_KEY: "test-project-key",
    OOMOL_CONNECTOR_CATALOG_API_KEY: "test-catalog-key",
    OOMOL_CONNECTOR_WEBHOOK_SECRET: PROJECT_CONNECTOR_TEST_WEBHOOK_SECRET,
  };
}
