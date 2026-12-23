import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import type { AutomationActors } from "@leyway/api/v0/automation";
import type { PiAgentConfig } from "@leyway/api/v0/pi";
import {
  backofficeScopeOrganization,
  backofficeScopeProjectOwner,
} from "@leyway/api/v0/shared/scope";

import type { Message } from "@earendil-works/pi-ai";
import {
  defineExtension,
  GenerationTask,
  hook,
  LiveDoc,
  ROOT_CONVERSATION_ID,
  type ConversationId,
  type DocumentReader,
  type EntryId,
  type RunEnd,
  type RunEndApi,
} from "@earendil-works/pi-durable";

import type { BackofficeAgentContext } from "@/fragno/pi/agent/backoffice-agent-context";
import { MAIN_PI_AGENT_NAME } from "@/fragno/pi/agent/pi-agent-name";

import {
  chatSpan,
  endedRunSpans,
  otlpAttributes,
  runTraceIds,
  type AgentTraceAttributes,
  type AgentTraceRun,
  type OtlpSpan,
} from "./agent-trace-spans";

/** Cloudflare's `otlp` binding, which takes agent spans only. */
export type AgentTraceSink = {
  ingest(payload: Record<string, unknown>): Promise<Response>;
};

/** A run's entries are read this few at a time: each may hold images of several megabytes. */
const ENTRY_PAGE_SIZE = 20;
/** Requests stay well under the 4 MB a request may hold; one span may take 2.7 MB of it. */
const MAX_BATCH_LENGTH = 1_000_000;
const SEND_TIMEOUT_MS = 10_000;
/** How many exports an object holds at most, so a slow sink cannot use up the agent's memory. */
const MAX_OUTSTANDING_EXPORTS = 16;

/** A run while this process works on it. */
type ActiveRun = {
  /** The run's first entry, which identifies it in its conversation. */
  first: EntryId;
  trace: Promise<AgentTraceRun>;
  /** What the run's current model request sent. */
  request: readonly Message[] | null;
};

/**
 * Names a kind of agent, as dashboards group runs by it. People choose their agents' names, so
 * those are left out.
 */
function agentKind(config: PiAgentConfig, conversationId: ConversationId) {
  if (conversationId !== ROOT_CONVERSATION_ID) {
    return "backoffice-subagent";
  }
  return config.agentName === MAIN_PI_AGENT_NAME ? "backoffice-assistant" : "backoffice-agent";
}

function actorAttributes({
  initiator,
  principal,
  delegation,
}: AutomationActors): AgentTraceAttributes {
  const automation = [initiator, principal, ...delegation].find(
    (actor) => actor?.scope === "internal" && actor.type === "automation",
  );
  return {
    "rejot.trigger": initiator.type,
    "user.id": principal?.scope === "internal" && principal.type === "user" ? principal.id : null,
    "rejot.automation.id": automation?.id ?? null,
  };
}

/**
 * Sends each of the agent's runs as an OpenTelemetry trace by the GenAI conventions. A subagent's
 * runs are traces of their own, under the same agent ID.
 *
 * A trace never delays or fails a run: hooks only note what happened, and `background` keeps the
 * object awake while it is sent. A process that stops right after a run ends loses that run's end.
 */
export function createAgentTracesExtension(input: {
  config: PiAgentConfig;
  agent: BackofficeAgentContext;
  /** The agent object's ID, which names no person. */
  objectId: string;
  serviceVersion: string;
  /** Whether traces hold what runs said and did, or only that they ran. */
  recordsContent: () => Promise<boolean>;
  sink: AgentTraceSink;
  background: (work: Promise<void>) => void;
}) {
  const { config, agent, objectId } = input;
  // A conversation has one run at a time.
  const runs = new Map<ConversationId, ActiveRun>();
  const workspace = backofficeScopeProjectOwner(config.scope);
  // Exports run one at a time. One the sink never answered counts until it does, as it is held.
  let outstanding = 0;
  let lastExport: Promise<void> = Promise.resolve();
  // The binding names the service after the Worker.
  const resource = { attributes: otlpAttributes({ "service.version": input.serviceVersion }) };

  async function trace(
    conversationId: ConversationId,
    first: EntryId,
    attribution: Promise<AgentTraceAttributes>,
  ): Promise<AgentTraceRun> {
    const [ids, content, attributed] = await Promise.all([
      runTraceIds(`${objectId}:${conversationId}:${first}`),
      input.recordsContent().catch((error: unknown) => {
        warn("content-setting", error);
        return false;
      }),
      attribution,
    ]);
    return {
      ...ids,
      agentName: agentKind(config, conversationId),
      identity: {
        "gen_ai.agent.id": objectId,
        "gen_ai.conversation.id": `${objectId}:${conversationId}`,
        "rejot.org.id": backofficeScopeOrganization(config.scope)?.orgId ?? null,
        "rejot.app.id": workspace?.kind === "app" ? workspace.appId : null,
        ...attributed,
      },
      content,
    };
  }

  /** The conversation's run; null between runs. */
  async function activeRun(
    read: DocumentReader,
    conversationId: ConversationId,
    context: Context,
  ): Promise<ActiveRun | null> {
    const first = (await read.snapshot(LiveDoc, conversationId, context))?.run?.first;
    if (first === undefined) {
      return null;
    }
    const known = runs.get(conversationId);
    if (known?.first === first) {
      return known;
    }
    const attribution = agent.activeTurn(conversationId, BACKGROUND_CONTEXT).then(
      ({ requestId, execution }): AgentTraceAttributes => ({
        // Prompts that join the run later are not named: the run is the first one's.
        "rejot.request.id": requestId,
        ...actorAttributes(execution.actors),
      }),
      (error: unknown): AgentTraceAttributes => {
        warn("attribution", error);
        return {};
      },
    );
    const run = { first, trace: trace(conversationId, first, attribution), request: null };
    runs.set(conversationId, run);
    return run;
  }

  async function send(spans: readonly OtlpSpan[]) {
    const ingesting = input.sink.ingest({
      resourceSpans: [
        { resource, scopeSpans: [{ scope: { name: "backoffice.agent-traces" }, spans }] },
      ],
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        resolve(null);
      }, SEND_TIMEOUT_MS);
    });
    const response = await Promise.race([ingesting, timeout]).finally(() => {
      clearTimeout(timer);
    });
    if (response === null) {
      outstanding += 1;
      function release() {
        outstanding -= 1;
      }
      void ingesting.then(release, release);
      throw new Error(`The trace sink did not answer within ${SEND_TIMEOUT_MS} ms.`);
    }
    await response.body?.cancel();
    if (!response.ok) {
      throw new Error(`The trace sink answered ${response.status}.`);
    }
  }

  async function sendInBatches(spans: AsyncIterable<readonly OtlpSpan[]>) {
    let batch: OtlpSpan[] = [];
    let length = 0;
    for await (const some of spans) {
      for (const span of some) {
        const spanLength = JSON.stringify(span).length;
        if (batch.length > 0 && length + spanLength > MAX_BATCH_LENGTH) {
          await send(batch);
          batch = [];
          length = 0;
        }
        batch.push(span);
        length += spanLength;
      }
    }
    if (batch.length > 0) {
      await send(batch);
    }
  }

  /** Exports what `spans` builds once the exports before it are done, or drops it when too many wait. */
  function record(spans: () => AsyncIterable<readonly OtlpSpan[]>) {
    if (outstanding >= MAX_OUTSTANDING_EXPORTS) {
      warn("dropped", new Error(`${outstanding} exports are already waiting for the trace sink.`));
      return;
    }
    outstanding += 1;
    lastExport = lastExport.then(async () => {
      try {
        await sendInBatches(spans());
      } catch (error) {
        warn("export", error);
      } finally {
        outstanding -= 1;
      }
    });
    input.background(lastExport);
  }

  function warn(stage: string, error: unknown) {
    console.warn({
      event: "pi.agent-trace.failed",
      stage,
      agentId: objectId,
      message: error instanceof Error ? error.message : String(error),
    });
  }

  async function* runEntries(end: RunEnd, first: EntryId, api: RunEndApi, context: Context) {
    let cursor: Parameters<RunEndApi["entries"]>[2];
    do {
      const page = await api.entries(
        {
          minEntryId: first,
          ...(end.last === undefined ? {} : { maxEntryId: end.last }),
          order: "ascending",
        },
        ENTRY_PAGE_SIZE,
        cursor,
        context,
      );
      yield page.items;
      cursor = page.next;
    } while (cursor !== undefined);
  }

  return defineExtension({
    name: "agent-traces",
    hooks: [
      hook(GenerationTask, {
        async beforeRequest({ messages }, api, context) {
          const run = await activeRun(api, api.conversationId, context);
          if (run) {
            run.request = messages;
          }
          return undefined;
        },
        async afterResponse(message, api, context) {
          const run = await activeRun(api, api.conversationId, context);
          if (!run) {
            return;
          }
          const { request } = run;
          run.request = null;
          record(async function* () {
            yield [chatSpan(await run.trace, request, message)];
          });
        },
        onRunEnd(end, api, context) {
          const { first } = end;
          // Only a request to continue with nothing to answer has no entries.
          if (first === undefined) {
            return;
          }
          const endedAt = api.now();
          const known = runs.get(api.conversationId);
          runs.delete(api.conversationId);
          // A run that ended before this process worked on it has no turn left to ask.
          const ended =
            known?.first === first
              ? known.trace
              : trace(api.conversationId, first, Promise.resolve({}));
          record(async function* () {
            const spans = endedRunSpans(await ended, end);
            for await (const entries of runEntries(end, first, api, context)) {
              yield spans.toolCalls(entries);
            }
            yield [spans.invokeAgent(endedAt)];
          });
        },
      }),
    ],
  });
}
