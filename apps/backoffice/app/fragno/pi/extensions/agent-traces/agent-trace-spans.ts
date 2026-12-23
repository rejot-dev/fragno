import { getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai/utils/transcript";
import type { CodemodeCalls, CodemodeCallSubject } from "@leyway/api/v0/pi";
import { getCodemodeCallsDetail } from "@leyway/api/v0/pi-conversation/codemode-result";

import type { Message } from "@earendil-works/pi-ai";
import type { EntryRecord, RunEnd } from "@earendil-works/pi-durable";

import { genAiFinishReasons, genAiProviderName } from "@/fragno/pi/agent/gen-ai-conventions";

type AssistantMessage = Extract<Message, { role: "assistant" }>;
type ToolResultMessage = Extract<Message, { role: "toolResult" }>;

/** Span attributes; a null one is left off the span. */
export type AgentTraceAttributes = Record<
  string,
  string | number | boolean | readonly string[] | null
>;

/** One run of an agent, which is one trace: from a prompt until it is answered or fails. */
export type AgentTraceRun = {
  traceId: string;
  /** The run's `invoke_agent` span, which its other spans are under. */
  spanId: string;
  agentName: string;
  /** Who and what the run is for, on each of its spans. IDs only, never content. */
  identity: AgentTraceAttributes;
  /** Whether spans carry what was said, called, and returned, or only that it was. */
  content: boolean;
};

type OtlpValue =
  | { stringValue: string }
  | { intValue: string }
  | { doubleValue: number }
  | { boolValue: boolean }
  | { arrayValue: { values: { stringValue: string }[] } };

/** A span as OTLP's JSON encoding has it. */
export type OtlpSpan = {
  traceId: string;
  spanId: string;
  /** Absent on a trace's root, as OTLP has it. */
  parentSpanId?: string;
  name: string;
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: { key: string; value: OtlpValue }[];
  status: { code: number; message: string };
};

const SPAN_KIND = { internal: 1, client: 3 } as const;
const STATUS_CODE = { unset: 0, error: 2 } as const;

/** Cloudflare refuses spans over 2.7 MB of JSON; the rest is room for what is not content. */
const MAX_CONTENT_BYTES = 2_600_000;
const MAX_ERROR_LENGTH = 500;

type SpanInput = {
  run: AgentTraceRun;
  spanId: string;
  /** Null for the trace's root. */
  parentSpanId: string | null;
  name: string;
  kind: number;
  startedAt: number;
  endedAt: number;
  attributes: AgentTraceAttributes;
  /** Null for a span that succeeded. */
  error: { type: string; message: string | null } | null;
};

function otlpValue(value: Exclude<AgentTraceAttributes[string], null>): OtlpValue {
  if (typeof value === "string") {
    return { stringValue: value };
  }
  if (typeof value === "boolean") {
    return { boolValue: value };
  }
  if (typeof value === "number") {
    return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  }
  return { arrayValue: { values: value.map((item) => ({ stringValue: item })) } };
}

export function otlpAttributes(attributes: AgentTraceAttributes): OtlpSpan["attributes"] {
  return Object.entries(attributes).flatMap(([key, value]) =>
    value === null ? [] : [{ key, value: otlpValue(value) }],
  );
}

function span(input: SpanInput): OtlpSpan {
  const { run, error } = input;
  return {
    traceId: run.traceId,
    spanId: input.spanId,
    ...(input.parentSpanId !== null && { parentSpanId: input.parentSpanId }),
    name: input.name,
    kind: input.kind,
    startTimeUnixNano: unixNano(input.startedAt),
    endTimeUnixNano: unixNano(Math.max(input.startedAt, input.endedAt)),
    attributes: otlpAttributes({
      ...run.identity,
      "gen_ai.agent.name": run.agentName,
      ...input.attributes,
      "error.type": error?.type ?? null,
    }),
    status: {
      code: error ? STATUS_CODE.error : STATUS_CODE.unset,
      // Errors quote providers and tools, which quote what they were given.
      message: run.content ? (error?.message ?? "").slice(0, MAX_ERROR_LENGTH) : "",
    },
  };
}

// Epoch nanoseconds outgrow a double's precision, so the zeros are appended as text.
function unixNano(epochMs: number) {
  return `${Math.round(epochMs)}000000`;
}

const TRACE_ID_BYTES = 16;
const SPAN_ID_BYTES = 8;

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomSpanId() {
  return hex(crypto.getRandomValues(new Uint8Array(SPAN_ID_BYTES)));
}

/**
 * The IDs of a run's trace and its `invoke_agent` span, always the same for the same `runKey`: a
 * run that outlives a restart stays one trace, without storing its IDs.
 */
export async function runTraceIds(
  runKey: string,
): Promise<Pick<AgentTraceRun, "traceId" | "spanId">> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(runKey)),
  );
  return {
    traceId: hex(digest.subarray(0, TRACE_ID_BYTES)),
    spanId: hex(digest.subarray(TRACE_ID_BYTES, TRACE_ID_BYTES + SPAN_ID_BYTES)),
  };
}

/** The bytes a text takes as a JSON string, as which content is sent. */
function encodedBytes(text: string) {
  return new TextEncoder().encode(JSON.stringify(text)).byteLength;
}

/**
 * A span's content within `MAX_CONTENT_BYTES`: each attribute whole, in the order given, or, once
 * the span is full, a note of its size.
 */
function boundedContent(content: AgentTraceAttributes): {
  attributes: AgentTraceAttributes;
  remaining: number;
} {
  let remaining = MAX_CONTENT_BYTES;
  const attributes: AgentTraceAttributes = {};
  for (const [key, value] of Object.entries(content)) {
    if (typeof value !== "string") {
      continue;
    }
    const bytes = encodedBytes(value);
    if (bytes > remaining) {
      attributes[key] = JSON.stringify({ omitted: "over the span size limit", bytes });
    } else {
      attributes[key] = value;
      remaining -= bytes;
    }
  }
  return { attributes, remaining };
}

/** The newest of `messages` that fit in `room` bytes, and how many older ones were left out. */
function newestMessages(messages: readonly GenAiMessage[], room: number): AgentTraceAttributes {
  const kept: string[] = [];
  let bytes = 0;
  for (const message of [...messages].reverse()) {
    const json = JSON.stringify(message);
    bytes += encodedBytes(json);
    if (bytes > room) {
      break;
    }
    kept.push(json);
  }
  const omitted = messages.length - kept.length;
  return {
    "gen_ai.input.messages": `[${kept.reverse().join(",")}]`,
    "rejot.input.messages_omitted": omitted === 0 ? null : omitted,
  };
}

type GenAiPart =
  | { type: "text" | "reasoning"; content: string }
  | { type: "tool_call"; id: string; name: string; arguments: unknown }
  | { type: "tool_call_response"; id: string; response: string }
  | { type: "blob"; modality: "image"; mime_type: string };
type GenAiMessage = { role: string; parts: GenAiPart[] };

function textOf(content: ToolResultMessage["content"]) {
  return content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
}

function genAiPart(
  part: Exclude<Exclude<Message, { role: "system" }>["content"], string>[number],
): GenAiPart {
  switch (part.type) {
    case "text":
      return { type: "text", content: part.text };
    case "thinking":
      return { type: "reasoning", content: part.thinking };
    case "toolCall":
      return { type: "tool_call", id: part.id, name: part.name, arguments: part.arguments };
    case "image":
      // An image alone can outgrow a span, so only that there was one is recorded.
      return { type: "blob", modality: "image", mime_type: part.mimeType };
  }
  throw new Error("Unsupported message content.", { cause: part satisfies never });
}

/** A message by the GenAI conventions; none for system messages, which are sent as instructions. */
function genAiMessages(message: Message): GenAiMessage[] {
  switch (message.role) {
    case "system":
      return [];
    case "user":
    case "assistant":
      return [
        {
          role: message.role,
          parts:
            typeof message.content === "string"
              ? [{ type: "text", content: message.content }]
              : message.content.map(genAiPart),
        },
      ];
    case "toolResult":
      return [
        {
          role: "tool",
          parts: [
            {
              type: "tool_call_response",
              id: message.toolCallId,
              response: textOf(message.content),
            },
          ],
        },
      ];
  }
  throw new Error("Unsupported message role.", { cause: message satisfies never });
}

function outputMessages(message: AssistantMessage) {
  return JSON.stringify(
    genAiMessages(message).map((output) => ({
      ...output,
      finish_reason: genAiFinishReasons(message.stopReason)?.[0],
    })),
  );
}

/**
 * The `chat` span of one model request, answered or failed. `request` is what was sent; null when
 * another process sent it, such as for a deferred response fetched after a restart.
 */
export function chatSpan(
  run: AgentTraceRun,
  request: readonly Message[] | null,
  response: AssistantMessage,
): OtlpSpan {
  const { usage } = response;
  let content: AgentTraceAttributes = {};
  if (run.content) {
    const { attributes, remaining } = boundedContent({
      "gen_ai.output.messages": outputMessages(response),
      ...(request && {
        "gen_ai.system_instructions": JSON.stringify([
          { type: "text", content: getCurrentSystemPrompt(request) },
        ]),
        "gen_ai.tool.definitions": JSON.stringify(
          getCurrentTools(request).map(({ name, description, parameters }) => ({
            type: "function",
            name,
            description,
            parameters,
          })),
        ),
      }),
    });
    content = {
      ...attributes,
      ...(request && newestMessages(request.flatMap(genAiMessages), remaining)),
    };
  }
  return span({
    run,
    spanId: randomSpanId(),
    parentSpanId: run.spanId,
    name: `chat ${response.model}`,
    kind: SPAN_KIND.client,
    startedAt: response.timestamp,
    endedAt: response.timestamp + (response.durationMs ?? 0),
    attributes: {
      "gen_ai.operation.name": "chat",
      "gen_ai.provider.name": genAiProviderName(response.provider),
      "gen_ai.request.model": response.model,
      "gen_ai.request.reasoning.level": response.thinkingLevel ?? null,
      "gen_ai.response.model": response.responseModel ?? response.model,
      "gen_ai.response.id": response.responseId ?? null,
      "gen_ai.response.finish_reasons": genAiFinishReasons(response.stopReason),
      // Pi counts input without cached tokens; the conventions' input total includes them.
      "gen_ai.usage.input_tokens": usage.input + usage.cacheRead + usage.cacheWrite,
      "gen_ai.usage.output_tokens": usage.output,
      "gen_ai.usage.cache_read.input_tokens": usage.cacheRead,
      "gen_ai.usage.cache_creation.input_tokens": usage.cacheWrite,
      "gen_ai.usage.reasoning.output_tokens": usage.reasoning ?? null,
      // The conventions have no cost; this is the attribute Cloudflare's Agents dashboard reads.
      "cloudflare.agents.usage.cost": usage.cost.total,
      ...content,
    },
    error:
      response.stopReason === "error" || response.stopReason === "aborted"
        ? {
            type: response.stopReason === "error" ? "model_error" : "aborted",
            message: response.errorMessage ?? null,
          }
        : null,
  });
}

/** The operation a codemode call ran, without what it ran on, which may be content. */
function codemodeCallName(subject: CodemodeCallSubject): string {
  switch (subject.kind) {
    case "skill":
    case "read":
      return "state.readFile";
    case "list":
      return "state.glob";
    case "search":
      return "state.searchFiles";
    case "action":
      return subject.actionId;
    case "tool":
    case "call":
      return subject.name;
  }
  throw new Error("Unsupported codemode call subject.", { cause: subject satisfies never });
}

function toolAttributes(name: string, callId: string | null): AgentTraceAttributes {
  return {
    "gen_ai.operation.name": "execute_tool",
    "gen_ai.tool.name": name,
    "gen_ai.tool.type": "function",
    "gen_ai.tool.call.id": callId,
  };
}

/** What a codemode program called, under the tool call that ran it. */
function codemodeCallSpans(
  run: AgentTraceRun,
  parentSpanId: string,
  calls: CodemodeCalls,
  programEndedAt: number,
): OtlpSpan[] {
  return calls.items.map((call) => {
    const name = codemodeCallName(call.subject);
    const startedAt = calls.startedAt + call.offsetMs;
    return span({
      run,
      spanId: randomSpanId(),
      parentSpanId,
      name: `execute_tool ${name}`,
      kind: SPAN_KIND.internal,
      startedAt,
      endedAt: call.status === "running" ? programEndedAt : startedAt + call.durationMs,
      attributes: {
        ...toolAttributes(name, null),
        // The conversation keeps one line of what a call acted on, not its whole input or output.
        "gen_ai.tool.call.arguments": run.content ? JSON.stringify(call.subject) : null,
      },
      error: call.status === "failed" ? { type: "tool_error", message: call.error } : null,
    });
  });
}

function toolSpans(
  run: AgentTraceRun,
  result: ToolResultMessage,
  toolArguments: unknown,
): OtlpSpan[] {
  const spanId = randomSpanId();
  const output = textOf(result.content);
  const calls = getCodemodeCallsDetail(result.details);
  return [
    span({
      run,
      spanId,
      parentSpanId: run.spanId,
      name: `execute_tool ${result.toolName}`,
      kind: SPAN_KIND.internal,
      startedAt: result.timestamp - (result.durationMs ?? 0),
      endedAt: result.timestamp,
      attributes: {
        ...toolAttributes(result.toolName, result.toolCallId),
        "rejot.tool.calls_omitted": calls && calls.omitted > 0 ? calls.omitted : null,
        ...(run.content &&
          boundedContent({
            "gen_ai.tool.call.arguments": JSON.stringify(toolArguments ?? null),
            "gen_ai.tool.call.result": output,
          }).attributes),
      },
      error: result.isError ? { type: "tool_error", message: output } : null,
    }),
    ...(calls ? codemodeCallSpans(run, spanId, calls, result.timestamp) : []),
  ];
}

/**
 * Builds the spans of a run that ended from the entries it wrote, handed over a few at a time,
 * oldest first: a long run's entries, with their images and tool details, may not fit in memory
 * together. Only what the run's own span needs is kept. Its model requests are recorded as they
 * are answered, by `chatSpan`.
 */
export function endedRunSpans(run: AgentTraceRun, end: RunEnd) {
  const inputs: GenAiMessage[] = [];
  // Arguments of the calls whose results have not come by yet.
  const toolArguments = new Map<string, unknown>();
  let startedAt: number | null = null;
  let model: { provider: string; name: string } | null = null;
  let answer: { output: string | null; finishReasons: [string] | null } | null = null;

  function readMessage(message: Message, answers: boolean): OtlpSpan[] {
    startedAt ??= message.timestamp;
    switch (message.role) {
      case "system":
        return [];
      case "user":
        if (run.content) {
          inputs.push(...genAiMessages(message));
        }
        return [];
      case "assistant":
        model = { provider: message.provider, name: message.model };
        if (answers) {
          answer = {
            output: run.content ? outputMessages(message) : null,
            finishReasons: genAiFinishReasons(message.stopReason),
          };
        }
        if (run.content) {
          for (const part of message.content) {
            if (part.type === "toolCall") {
              toolArguments.set(part.id, part.arguments);
            }
          }
        }
        return [];
      case "toolResult": {
        const spans = toolSpans(run, message, toolArguments.get(message.toolCallId));
        toolArguments.delete(message.toolCallId);
        return spans;
      }
    }
    throw new Error("Unsupported message role.", { cause: message satisfies never });
  }

  return {
    /** The spans of the tool calls that ended in `entries`, the run's next ones. */
    toolCalls(entries: readonly EntryRecord[]): OtlpSpan[] {
      return entries.flatMap((entry) =>
        // A compaction or reset restates earlier context, which nobody said in this run.
        entry.head === undefined
          ? (entry.model ?? []).flatMap((message) =>
              readMessage(message, end.kind === "answered" && entry.id === end.answer),
            )
          : [],
      );
    },
    /** The run's `invoke_agent` span, once all its entries were read. */
    invokeAgent(endedAt: number): OtlpSpan {
      const { attributes, remaining } = boundedContent({
        "gen_ai.output.messages": answer?.output ?? null,
      });
      return span({
        run,
        spanId: run.spanId,
        parentSpanId: null,
        name: `invoke_agent ${run.agentName}`,
        kind: SPAN_KIND.internal,
        startedAt: startedAt ?? endedAt,
        endedAt,
        attributes: {
          "gen_ai.operation.name": "invoke_agent",
          "gen_ai.provider.name": model && genAiProviderName(model.provider),
          "gen_ai.request.model": model?.name ?? null,
          "gen_ai.response.finish_reasons": answer?.finishReasons ?? null,
          "rejot.run.outcome": end.kind === "answered" ? (end.cut ?? "answered") : end.reason,
          ...attributes,
          ...(run.content && newestMessages(inputs, remaining)),
        },
        error: end.kind === "unanswered" ? { type: end.reason, message: end.detail ?? null } : null,
      });
    },
  };
}
