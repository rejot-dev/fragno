import { DurableObject } from "cloudflare:workers";

import { discardBackofficeTelemetry } from "@/backoffice-runtime/backoffice-telemetry";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import type { BackofficeMeData } from "@/fragno/auth/contracts";
import {
  piAgentObjectName,
  type PiAgent,
  type PiAgentSettledTurn,
} from "@/fragno/pi/agent/pi-agent-contract";

import { AuthObject } from "./auth-object";
import { Auth } from "./auth.do";
import { Automations } from "./automations.do";
import { Billing } from "./billing.do";
import { Codemode } from "./codemode.do";
import { createCloudflareBackofficeObjectContext } from "./lib/cloudflare-backoffice-object-implementation";
import { Mcp } from "./mcp.do";
import { Overrides } from "./overrides.do";
import { PiScenarioAgent } from "./pi-durable-scenario.test-support";
import { PiManagerObject } from "./pi-manager-object";
import { Upload } from "./upload.do";

export { PiScenarioAgent, Auth, Automations, Billing, Codemode, Mcp, Overrides, Upload };

/** Cloudflare test manager exposes the faux catalog used by PiScenarioAgent. */
export class PiScenarioManager extends DurableObject<CloudflareEnv> {
  readonly #object: PiManagerObject;

  constructor(state: DurableObjectState, env: CloudflareEnv) {
    super(state, env);
    this.#object = new PiManagerObject({
      ...createCloudflareBackofficeObjectContext(state, env),
      agent: (config): PiAgent =>
        // oxlint-disable-next-line typescript/no-unnecessary-type-assertion -- Relating the stub to PiAgent exceeds TypeScript's instantiation depth (TS2589).
        env.PI.get(env.PI.idFromName(piAgentObjectName(config))) as unknown as PiAgent,
      supportedAvailableModels: async () => [
        {
          provider: "faux",
          modelId: "faux-1",
          label: "Faux 1",
          contextWindow: 128_000,
          thinkingLevels: ["off"],
        },
      ],
      classifier: null,
      imageGenerator: null,
      extractor: null,
      workersAi: null,
      nowEpochMs: Date.now,
    });
  }

  async fetch(request: Request): Promise<Response> {
    return await this.#object.fetch(request);
  }

  async reportSettledTurn(input: PiAgentSettledTurn): Promise<void> {
    await this.#object.reportSettledTurn(input);
  }

  async authorizeViewer(
    input: Parameters<PiManagerObject["authorizeViewer"]>[0],
  ): ReturnType<PiManagerObject["authorizeViewer"]> {
    return await this.#object.authorizeViewer(input);
  }

  async alarm(): Promise<void> {
    await this.#object.alarm();
  }
}

export default {
  fetch() {
    return new Response("Backoffice Vitest worker");
  },
};

export class OutboxHarnessDurableObject extends DurableObject {
  async alarm() {}
}

export class WorkflowsHarnessDurableObject extends DurableObject {
  async alarm() {}
}

export class AuthSqlHarnessDurableObject extends DurableObject<CloudflareEnv> {
  readonly #auth: AuthObject;
  readonly #runtime: BackofficeRuntimeServices;

  constructor(state: DurableObjectState, env: CloudflareEnv) {
    super(state, env);
    const runtime = {
      config: {
        authEmailVerification: { enabled: false },
        mcpServer: null,
        sandboxBackofficeBaseUrl: null,
        sandboxContainers: true,
        signUpAccessCodesRequired: true,
        localEmailLog: false,
        sites: false,
        sitesDomain: null,
        workersAi: false,
      },
      objects: {
        auth: {
          singleton: () => ({
            commands: this.#auth,
            http: { fetch: async (request: Request) => await this.#auth.fetch(request) },
          }),
        },
        automations: {
          singleton: () => ({
            commands: { ingestEvent: async () => ({ accepted: true }) },
          }),
        },
        otp: {
          singleton: () => ({
            commands: {
              checkAccessCode: async (input: { code: string }) =>
                input.code === "AUTHSQL1"
                  ? { ok: true as const }
                  : { ok: false as const, reason: "invalid" as const },
              redeemAccessCode: async (input: { code: string }) =>
                input.code === "AUTHSQL1"
                  ? { ok: true as const }
                  : { ok: false as const, reason: "invalid" as const },
            },
          }),
        },
      },
    } as unknown as BackofficeRuntimeServices;
    this.#runtime = runtime;
    this.#auth = new AuthObject({
      state,
      env,
      runtime,
      implementation: { hostTelemetry: () => discardBackofficeTelemetry },
    });
  }

  fetch(request: Request) {
    return this.#auth.fetch(request);
  }

  async getBackofficeMe(input: {
    userId: string;
    activeOrganizationId: string | null;
  }): Promise<BackofficeMeData | null> {
    return await this.#auth.getBackofficeMe(input);
  }

  async getAllOrganizations(): Promise<Array<{ id: string }>> {
    return (await this.#auth.getAllOrganizations()).map(({ id }) => ({ id }));
  }

  async reinitializeAuth(): Promise<Array<{ id: string }>> {
    const auth = new AuthObject({
      state: this.ctx,
      env: this.env,
      runtime: this.#runtime,
      implementation: { hostTelemetry: () => discardBackofficeTelemetry },
    });
    return (await auth.getAllOrganizations()).map(({ id }) => ({ id }));
  }

  alarm() {
    return this.#auth.alarm();
  }
}
