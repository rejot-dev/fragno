import { boundOutput } from "@earendil-works/chord/output";
import type { PiAgentConfig, PiAgentEntryRange } from "@leyway/api/v0/pi";
import type { PiAgentNotification } from "@leyway/api/v0/pi-conversation/notification-entry";
import { DurableObject } from "cloudflare:workers";
import type { PostHog } from "posthog-node";
import type { z } from "zod";

import type {
  PiAgent,
  PiAgentTurn,
  PiAgentSteer,
  PiAgentWork,
  piAgentMessagePageRequestSchema,
  PiAgentCompactionStatus,
  PiAgentCompactionWork,
  PiAgentWaitingQueue,
  PiQueuedAsk,
  PiQueuedSubagent,
  PiSubagentArchivePage,
  PiSubagentPage,
  PiAgentSubmission,
} from "@/fragno/pi/agent/pi-agent-contract";
import type { PiAgentDependencies } from "@/fragno/pi/agent/pi-agent-harness";

import type { CloudflarePiTelemetry } from "./lib/cloudflare-pi-telemetry";
import type { PiAgentViewer } from "./pi-agent-viewers";
import type { PiObject, PiAgentViewerSession, PiAgentViewing } from "./pi-object";

/** One durable agent per object; scoped managers own agent discovery. */
export class Pi extends DurableObject<CloudflareEnv> implements PiAgent {
  #object!: PiObject;
  #telemetry!: CloudflarePiTelemetry;
  // View sockets hibernate with the object, so they outlive this map, which `ctx` restores.
  readonly #viewers = new Map<WebSocket, PiAgentViewerSession>();

  constructor(
    state: DurableObjectState,
    env: CloudflareEnv,
    loadDependencies: () => Promise<PiAgentDependencies> = async () => {
      const { createPiAgentDependencies } = await import("@/fragno/pi/agent/pi-agent-harness");
      const { createCloudflarePiImages } =
        await import("@earendil-works/pi-durable/images/pi-images/cloudflare");
      return createPiAgentDependencies(env, createCloudflarePiImages());
    },
  ) {
    super(state, env);
    // Imported on first use so that a cold isolate only evaluates the objects it wakes.
    void state.blockConcurrencyWhile(async () => {
      const { PiObject, openPiAgentStorage } = await import("./pi-object");
      const { createCloudflarePostHog, shutdownCloudflarePostHog } =
        await import("./lib/cloudflare-posthog");
      const { createBackofficeAttributor } =
        await import("@/backoffice-runtime/backoffice-attribution");
      const { createPiPostHogExtension } =
        await import("@/fragno/pi/extensions/posthog/posthog-extension");
      const { createCloudflareDurableObjectRuntimeServices } =
        await import("@/backoffice-runtime/runtime-services");
      const { piAgentDurableObjectId } =
        await import("@/backoffice-runtime/cloudflare-durable-object-factory");
      const { createCloudflarePiTelemetry } = await import("./lib/cloudflare-pi-telemetry");
      this.#telemetry = createCloudflarePiTelemetry();
      // Every Pi in Workers, scripted scenario agents included, traces through Cloudflare.
      const dependencies = {
        ...(await loadDependencies()),
        telemetry: this.#telemetry.telemetry,
      };
      const { createAgentTracesExtension } =
        await import("@/fragno/pi/extensions/agent-traces/agent-traces-extension");
      const { entitlementInScope } = await import("@/fragno/entitlements/entitlements.server");
      const deployed = import.meta.env.BACKOFFICE_TARGET === "cloudflare" && import.meta.env.PROD;
      const analyticsEnabled = deployed && Boolean(env.POSTHOG_PROJECT_TOKEN);
      async function queuePiGenerationEvent(event: Parameters<PostHog["capture"]>[0]) {
        const client = await createCloudflarePostHog(env);
        if (!client) {
          return;
        }
        try {
          client.capture(event);
        } finally {
          state.waitUntil(shutdownCloudflarePostHog(client));
        }
      }
      const runtime = createCloudflareDurableObjectRuntimeServices(env, state);
      this.#object = new PiObject({
        state,
        dependencies: {
          ...dependencies,
          extensions: (config, agent) => [
            ...dependencies.extensions(config, agent),
            ...(analyticsEnabled
              ? [
                  createPiPostHogExtension({
                    config,
                    agent,
                    auth: runtime.objects.auth.singleton().commands,
                    attribute: createBackofficeAttributor(
                      config.scope,
                      async ({ scope, routeId }) =>
                        await runtime.objects.automations
                          .for(scope)
                          .commands.getRouteProvenance({ id: routeId }),
                    ),
                    capture: queuePiGenerationEvent,
                  }),
                ]
              : []),
            // The binding has no local simulator.
            ...(deployed
              ? [
                  createAgentTracesExtension({
                    config,
                    agent,
                    objectId: state.id.toString(),
                    serviceVersion: env.CF_VERSION_METADATA.id,
                    recordsContent: async () =>
                      (await entitlementInScope(runtime, config.scope, "agent-traces.content")) ===
                      "full",
                    sink: env.OTLP,
                    background: (work) => {
                      state.waitUntil(work);
                    },
                  }),
                ]
              : []),
          ],
        },
        runtime,
        openStorage: () => openPiAgentStorage(state.storage),
        idFromConfig: (config) => piAgentDurableObjectId(env, config),
        nowEpochMs: Date.now,
      });
      // An object woken from hibernation still has the view sockets it accepted, but not what they
      // watched, which went with its memory; they reconnect once the agent opens.
      for (const socket of state.getWebSockets()) {
        this.#viewers.set(socket, this.#object.restoreViewer(piAgentSocketViewer(socket)));
      }
    });
  }

  async initialize(config: PiAgentConfig): Promise<void> {
    await this.#object.initialize(config);
  }

  async warm(): Promise<void> {
    await this.#object.warm();
  }
  async steer(config: PiAgentConfig, revision: number, turn: PiAgentTurn, steer: PiAgentSteer) {
    await this.#object.steer(config, revision, turn, steer);
  }
  async dispatch(config: PiAgentConfig, revision: number, turn: PiAgentTurn, work: PiAgentWork) {
    await this.#object.dispatch(config, revision, turn, work);
  }
  async writeNotifications(config: PiAgentConfig, notifications: PiAgentNotification[]) {
    await this.#object.writeNotifications(config, notifications);
  }
  async startSubagent(
    config: PiAgentConfig,
    revision: number,
    turn: PiAgentTurn,
    ask: PiQueuedAsk,
  ) {
    await this.#object.startSubagent(config, revision, turn, ask);
  }
  async recordSubagent(config: PiAgentConfig, requestId: string, subagent: PiQueuedSubagent) {
    await this.#object.recordSubagent(config, requestId, subagent);
  }
  async getSubmission(config: PiAgentConfig, requestId: string): Promise<PiAgentSubmission | null> {
    return await this.#object.getSubmission(config, requestId);
  }
  async listSubagents(
    config: PiAgentConfig,
    cursor: string | null,
  ): Promise<PiSubagentPage | null> {
    return await this.#object.listSubagents(config, cursor);
  }
  async listEntries(config: PiAgentConfig, range: PiAgentEntryRange, subagent: string | null) {
    return await this.#object.listEntries(config, range, subagent);
  }
  async listMessages(
    config: PiAgentConfig,
    request: z.infer<typeof piAgentMessagePageRequestSchema>,
  ) {
    return await this.#object.listMessages(config, request);
  }
  async exportEntries(
    config: PiAgentConfig,
    history: boolean,
  ): Promise<ReadableStream<Uint8Array>> {
    return await this.#object.exportEntries(config, history);
  }
  async archiveSubagents(
    config: PiAgentConfig,
    cursor: string | null,
  ): Promise<PiSubagentArchivePage> {
    return await this.#object.archiveSubagents(config, cursor);
  }
  async compact(
    config: PiAgentConfig,
    revision: number,
    turn: PiAgentTurn,
    work: PiAgentCompactionWork,
  ): Promise<{ taskId: number } | null> {
    return await this.#object.compact(config, revision, turn, work);
  }
  async getCompaction(
    config: PiAgentConfig,
    taskId: number,
  ): Promise<PiAgentCompactionStatus | null> {
    return await this.#object.getCompaction(config, taskId);
  }
  async getActivity(config: PiAgentConfig, subagent: string | null) {
    return await this.#object.getActivity(config, subagent);
  }
  async getView(config: PiAgentConfig): Promise<unknown> {
    return await this.#object.getView(config);
  }
  async publishQueue(queue: PiAgentWaitingQueue): Promise<void> {
    await this.#object.publishQueue(queue);
  }
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade") !== "websocket") {
      return new Response("A Pi agent serves only its view socket.", { status: 426 });
    }
    const [{ piAgentConfigSchema }, { verifyAuthorizedBackofficeObjectRequest }] =
      await Promise.all([
        import("@leyway/api/v0/pi"),
        import("@/backoffice-runtime/internal-object-request"),
      ]);
    let viewing: PiAgentViewing;
    try {
      // The request names the agent, so its signature can be checked before the agent is read.
      const { searchParams } = new URL(request.url);
      const agent = piAgentConfigSchema.parse(JSON.parse(searchParams.get("agent") ?? "null"));
      const verified = await verifyAuthorizedBackofficeObjectRequest({
        request,
        address: { binding: "PI", agent },
        env: this.env,
      });
      viewing = { agent, execution: verified.context.execution };
    } catch (cause) {
      return Response.json(
        {
          code: "INVALID_INTERNAL_CONTEXT",
          message: cause instanceof Error ? cause.message : "Invalid view socket request.",
        },
        { status: 401 },
      );
    }
    const { 0: client, 1: server } = new WebSocketPair();
    // Hibernatable: an idle agent's open sockets do not keep the object in memory.
    this.ctx.acceptWebSocket(server);
    this.#viewers.set(server, this.#object.connectViewer(piAgentSocketViewer(server), viewing));
    return new Response(null, { status: 101, webSocket: client });
  }
  // Viewers subscribe to subagents, and unsubscribe, in JSON messages.
  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    this.#viewers
      .get(socket)
      ?.receive(typeof message === "string" ? message : new TextDecoder().decode(message));
  }
  async webSocketClose(socket: WebSocket, code: number, reason: string): Promise<void> {
    this.#disconnect(socket);
    try {
      socket.close(code, reason);
    } catch {
      // A code such as 1005 cannot be sent back, and a socket may already have closed.
    }
  }
  async webSocketError(socket: WebSocket): Promise<void> {
    this.#disconnect(socket);
  }
  #disconnect(socket: WebSocket) {
    const viewer = this.#viewers.get(socket);
    this.#viewers.delete(socket);
    viewer?.disconnect();
  }
  async reset(config: PiAgentConfig, turn: PiAgentTurn | null): Promise<void> {
    await this.#object.reset(config, turn);
  }
  async abort(config: PiAgentConfig, revision: number): Promise<void> {
    await this.#object.abort(config, revision);
  }
  async alarm(): Promise<void> {
    await this.#telemetry.duringAlarm(() => this.#object.alarm());
  }
}

function piAgentSocketViewer(socket: WebSocket): PiAgentViewer {
  return {
    send(message) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(message);
      }
    },
    close(code, reason) {
      socket.close(code, closeReason(reason));
    },
  };
}

// close() throws on a reason over 123 UTF-8 bytes, which would turn a refusal into an unavailable
// close that viewers reconnect after. Denials name actors and grants, so they can be longer.
function closeReason(reason: string) {
  const bounded = boundOutput(reason, { maxBytes: 120, maxLines: 1, retain: "head" });
  return bounded.droppedBytes === 0 ? reason : `${bounded.text.trimEnd()}…`;
}
