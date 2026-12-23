import type { Context } from "@earendil-works/chord/context";
import {
  piSubagentRequestIdSchema,
  type CodemodeCallSubject,
  type PiAgentConfig,
  type PiArchivedSubagents,
} from "@leyway/api/v0/pi";
import {
  getCodemodeCallsDetail,
  isCodemodeTool,
} from "@leyway/api/v0/pi-conversation/codemode-result";
import {
  parsePiNotificationRequest,
  PI_NOTIFICATION_ENTRY_KIND,
  type PiAgentNotification,
} from "@leyway/api/v0/pi-conversation/notification-entry";
import { backofficeScopePathSegment } from "@leyway/api/v0/shared/scope";
import { STATE_FILE_MAX_BYTES } from "@leyway/api/v0/state";
import { stringify as stringifyYaml } from "yaml";

import type { Message } from "@earendil-works/pi-ai";
import {
  AssistantEntry,
  defineDoc,
  StorageRequestError,
  ToolResultEntry,
  UserEntry,
  type Conversation,
  type Cursor,
  type EntryId,
  type EntryRecord,
  type Harness,
  type JsonObject,
  type Storage,
} from "@earendil-works/pi-durable";

import type { BlobsCommands, FetchCommands } from "@/backoffice-runtime/object-registry";
import { isSuccessStatus } from "@/fragno/runtime-tools/runtime-errors";
import { createUploadRouteCaller } from "@/fragno/upload-server";
import { parseFrontmatter } from "@/lib/frontmatter";

import type { PiSubagentArchivePage } from "./pi-agent-contract";
import { formatPiAgentName } from "./pi-agent-name";
import {
  nextSettledPiSubagent,
  scanEndedPiSubagents,
  settledPiSubagentsThrough,
  type PiEndedSubagent,
} from "./pi-agent-subagents";

const ENTRY_PAGE_SIZE = 256;
// A first pass over a long conversation writes its history a bounded batch at a time, so the alarm
// that runs it is not held long; the next pass, right after, continues where it stopped.
const MAX_ENTRIES_PER_PASS = 2_048;
// A pass that failed is retried after a minute, then twice as long each time, six times in all,
// about an hour; a later turn tries again.
const FIRST_RETRY_MS = 60_000;
const MAX_RETRIES = 6;
// One block, a message or a tool call's input, never fills a file on its own, so a day's prose
// always splits between blocks.
const MAX_BLOCK_CHARACTERS = 64_000;
const MAX_EVENT_CHARACTERS = 4_000;
const MAX_ERROR_CHARACTERS = 300;
// Room the frontmatter takes, which each write renders again.
const MAX_FRONTMATTER_BYTES = 1_024;
// A part of an archive is assembled in memory and stored in one request, so it stays well within an
// object's memory and a request's size.
const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024;
// Ended subagents `archiveSubagents` archives at once, each whole, so a call stays short.
const SUBAGENT_ARCHIVE_PAGE_SIZE = 8;

/**
 * A finished UTC day of the conversation, by the entries it holds, with the part of its archive to
 * store next and the entry that part starts at.
 */
type TranscriptDay = {
  date: string;
  firstEntryId: number;
  lastEntryId: number;
  nextPart: number;
  nextEntryId: number;
};

/**
 * How far the prose got: the newest entry of the root conversation written, the day it belongs to
 * with that day's first entry, and the part of the day's prose being written with that part's first
 * entry. A write that landed without being recorded here is found in the part's frontmatter.
 */
type TranscriptProgress = {
  throughEntryId: number;
  day: string;
  dayFirstEntryId: number;
  part: number;
  partFirstEntryId: number;
};

/**
 * How far subagents' transcripts got: every subagent anchor up to Pi ID `through` ended, and was
 * transcribed or ended before the agent transcribed subagents; null before the first. The next
 * one's archive continues with part `nextPart`, from entry `nextEntryId`; its prose is written with
 * the first.
 */
type SubagentArchiveProgress = { through: number | null; nextPart: number; nextEntryId: number };

type PiAgentTranscriptState = {
  /** Null before the first entry. */
  written: TranscriptProgress | null;
  /** Finished days whose entries wait to be archived as blobs, oldest first. */
  unarchived: TranscriptDay[];
  /** Passes that failed since the last that did not. */
  failures: number;
  /** Null until the agent opens, which passes the subagents that ended before (see `start`). */
  subagents: SubagentArchiveProgress | null;
};

const PiAgentTranscriptDoc = defineDoc<PiAgentTranscriptState>({
  kind: "backoffice.pi.transcript",
  version: 5,
  scope: "session",
  checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 31,
  initial: () => ({ written: null, unarchived: [], failures: 0, subagents: null }),
  // Version 1 kept no part's first entry; a later part's then starts at the newest written.
  // Versions before 3 archived a day at once, so a day waiting starts with its first part.
  // Versions before 4 archived no subagents. Version 4 named a subagent's files by its anchor, so
  // one it left partly archived starts over under its request ID.
  migrate: (value, fromVersion) => {
    if (fromVersion === 4) {
      const state = value as PiAgentTranscriptState;
      return {
        ...state,
        subagents: state.subagents && { ...state.subagents, nextPart: 1, nextEntryId: 0 },
      };
    }
    if (fromVersion === 3) {
      return { ...(value as Omit<PiAgentTranscriptState, "subagents">), subagents: null };
    }
    const { written, unarchived } = value as {
      written: TranscriptProgress | Omit<TranscriptProgress, "partFirstEntryId"> | null;
      unarchived: Pick<TranscriptDay, "date" | "firstEntryId" | "lastEntryId">[];
    };
    return {
      written:
        written === null || "partFirstEntryId" in written
          ? written
          : {
              ...written,
              partFirstEntryId:
                written.part === 1 ? written.dayFirstEntryId : written.throughEntryId,
            },
      unarchived: unarchived.map((day) => ({
        ...day,
        nextPart: 1,
        nextEntryId: day.firstEntryId,
      })),
      failures: 0,
      subagents: null,
    };
  },
});

function transcriptKey(agentName: string, date: string, part: number, extension: string) {
  return `agents/${agentName}/transcript/${date}${part === 1 ? "" : `-${part}`}.${extension}`;
}

/**
 * A subagent's prose or archive, by the request ID that asked for it, so whoever asked knows its
 * files. A later part follows a dot, which no such request ID holds: part 2 of `invoice` is never
 * `invoice-2`'s file.
 */
function subagentKey(
  agentName: string,
  { taskId, summary: { requestId } }: PiEndedSubagent,
  part: number,
  extension: string,
) {
  // Subagents were once named by their anchor's Pi ID, `42` and `42-2`. One whose request ID the
  // prompt route would refuse now still is: `piSubagentRequestIdSchema` keeps the two apart.
  const name = piSubagentRequestIdSchema.safeParse(requestId).success
    ? `${requestId}${part === 1 ? "" : `.${part}`}`
    : `${taskId}${part === 1 ? "" : `-${part}`}`;
  return `agents/${agentName}/subagents/${name}.${extension}`;
}

function utcDate(epochMs: number) {
  return new Date(epochMs).toISOString().slice(0, 10);
}

function utcTime(epochMs: number) {
  return new Date(epochMs).toISOString().slice(11, 16);
}

function clip(text: string, length: number) {
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

function messageText(message: Message) {
  if (typeof message.content === "string") {
    return message.content;
  }
  return message.content
    .flatMap((block) =>
      block.type === "text" ? [block.text] : block.type === "image" ? ["[image]"] : [],
    )
    .join("\n\n");
}

function callSubject(subject: CodemodeCallSubject) {
  switch (subject.kind) {
    case "skill":
      return `skill ${subject.name}`;
    case "read":
      return `read ${subject.path}`;
    case "list":
      return `list ${subject.pattern}`;
    case "search":
      return `search ${subject.keywords.join(" ")} in ${subject.pattern}`;
    case "action":
      return `${subject.connectionId}.${subject.actionId} ${subject.input}`;
    case "tool":
      return subject.target === null ? subject.name : `${subject.name} ${subject.target}`;
    case "call":
      return `${subject.name} ${subject.input}`;
  }
  throw new Error("Unsupported codemode call.", { cause: subject satisfies never });
}

function heading(message: Message, who: string) {
  return `\n### ${utcTime(message.timestamp)} ${who}\n\n`;
}

/** An error on one line of a list item. */
function errorLine(error: string) {
  return clip(error.replace(/\s+/g, " ").trim(), MAX_ERROR_CHARACTERS);
}

/** Why a tool failed: a codemode run's error, or the first line of another tool's output. */
function toolErrorText(message: Extract<Message, { role: "toolResult" }>) {
  const { details } = message;
  if (
    details &&
    typeof details === "object" &&
    "error" in details &&
    typeof details.error === "string"
  ) {
    return details.error;
  }
  return (
    messageText(message)
      .split("\n")
      .find((line) => line.trim() !== "") ?? "no reason given"
  );
}

/** A fence no backtick run in `text` can close. */
function fenced(text: string, language: string) {
  const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return `${fence}${language}\n${text}\n${fence}\n`;
}

type ToolCall = Extract<
  Extract<Message, { role: "assistant" }>["content"][number],
  { type: "toolCall" }
>;

/** A tool call with what it was given: a codemode program as JavaScript, any other call's input. */
function toolCallBlock({ name, arguments: input }: ToolCall) {
  const code = isCodemodeTool(name) && typeof input.code === "string" ? input.code : null;
  const shown = code ?? JSON.stringify(input, null, 2);
  const cut = shown.length > MAX_BLOCK_CHARACTERS;
  const dependencies =
    code !== null && input.dependencies && typeof input.dependencies === "object"
      ? Object.entries(input.dependencies).map(([pkg, version]) => `${pkg}@${String(version)}`)
      : [];
  return [
    "\n",
    code === null ? `${name}:\n\n` : "",
    dependencies.length === 0 ? "" : `Dependencies: ${dependencies.join(", ")}\n\n`,
    fenced(cut ? shown.slice(0, MAX_BLOCK_CHARACTERS) : shown, code === null ? "json" : "js"),
    cut
      ? `\nCut at ${MAX_BLOCK_CHARACTERS} of ${shown.length} characters; the archive holds all of it.\n`
      : "",
  ].join("");
}

/**
 * What an entry said, as Markdown blocks: people's messages, events, the agent's answers with the
 * full input of each tool it called, and what failed when a tool ran: the input already says what
 * it meant to do. Thinking, tool output, and
 * bookkeeping are left out. An answer a stop cut short is left out too, since recovery repeats it.
 * Each block is clipped, so it always fits a part of its own. People's messages are headed
 * `asker`: a subagent's only one is its task.
 */
function proseOf(entry: EntryRecord, agentName: string, asker: "User" | "Task"): string[] {
  const [message] = entry.model ?? [];
  if (message === undefined) {
    return [];
  }
  if (UserEntry.is(entry) && message.role === "user") {
    const text = messageText(message);
    // Each event a turn handles has an entry of its own; the request only names them.
    return text === "" || parsePiNotificationRequest(text)
      ? []
      : [`${heading(message, asker)}${clip(text, MAX_BLOCK_CHARACTERS)}\n`];
  }
  if (entry.kind === PI_NOTIFICATION_ENTRY_KIND && message.role === "user") {
    const { event } = entry.data as PiAgentNotification;
    const data = JSON.stringify({ subject: event.subject, payload: event.payload });
    return [
      `${heading(message, `Event ${event.source} ${event.eventType}`)}${clip(data, MAX_EVENT_CHARACTERS)}\n`,
    ];
  }
  if (AssistantEntry.is(entry) && message.role === "assistant") {
    if (message.stopReason === "aborted") {
      return [];
    }
    const text = messageText(message);
    // Only an answer that stopped to use tools ran the calls it holds.
    const calls =
      message.stopReason === "toolUse"
        ? message.content.filter((block) => block.type === "toolCall")
        : [];
    if (text === "" && calls.length === 0) {
      return [];
    }
    // Every block opens with a blank line, so a heading without text ends at its own line.
    const said =
      text === ""
        ? heading(message, formatPiAgentName(agentName)).trimEnd() + "\n"
        : `${heading(message, formatPiAgentName(agentName))}${clip(text, MAX_BLOCK_CHARACTERS)}\n`;
    return [said, ...calls.map(toolCallBlock)];
  }
  if (ToolResultEntry.is(entry) && message.role === "toolResult") {
    const calls = getCodemodeCallsDetail(message.details);
    const failedCalls = (calls?.items ?? []).flatMap((call) =>
      call.status === "failed"
        ? [{ subject: clip(callSubject(call.subject), 200), error: errorLine(call.error) }]
        : [],
    );
    if (!message.isError && failedCalls.length === 0) {
      return [];
    }
    const runError = message.isError ? errorLine(toolErrorText(message)) : null;
    // A run that failed because a call did says why once, with the call.
    const outcome =
      runError === null
        ? " ran, but calls failed:"
        : failedCalls.some((call) => call.error === runError)
          ? " failed:"
          : ` failed: ${runError}`;
    // A run keeps only its newest calls, so a failure may follow calls it left out.
    const omitted = calls?.omitted ?? 0;
    const lines = [
      ...(omitted === 0
        ? []
        : [`  - ${omitted} earlier ${omitted === 1 ? "call" : "calls"} not recorded\n`]),
      ...failedCalls.map((call) => `  - ${call.subject}: ${call.error}\n`),
    ];
    return [`\n- ${utcTime(message.timestamp)} ${message.toolName}${outcome}\n${lines.join("")}`];
  }
  return [];
}

function fileTitle(agentName: string, date: string, part: number) {
  return `# ${formatPiAgentName(agentName)} · ${date}${part === 1 ? "" : ` (part ${part})`}\n`;
}

/**
 * A transcript file's frontmatter. `firstEntryId` and `lastEntryId` bound the entries the file
 * covers, which the day's archive holds; `archive` names its first blob, as it will be named once
 * the day is over.
 */
type TranscriptFrontmatter = {
  agent: string;
  scope: string;
  date: string;
  timezone: "UTC";
  part: number;
  firstEntryId: number;
  lastEntryId: number;
  updatedAt: string;
  archive: string;
};

/**
 * A subagent's transcript file's frontmatter: who asked, how the subagent ended, and, as a day's
 * file does, the entries the file covers and its archive's first blob. Nothing in it changes, so a
 * file written again is the same.
 */
type SubagentTranscriptFrontmatter = {
  agent: string;
  scope: string;
  requestId: string;
  askedBy: PiEndedSubagent["summary"]["askedBy"]["kind"];
  status: PiEndedSubagent["summary"]["state"]["status"];
  startedAt: string;
  part: number;
  firstEntryId: number;
  lastEntryId: number;
  archive: string;
};

/** A workspace file's text and the revision it was read at. */
type WorkspaceFile = { content: string; revision: number };
type WritePrecondition = { kind: "absent" } | { kind: "revision"; revision: number };

/** A workspace file as it is now; null when there is none. */
async function readWorkspaceFile(
  workspace: FetchCommands,
  fileKey: string,
): Promise<WorkspaceFile | null> {
  // The revision is read first: content newer than it only makes a write naming it fail.
  const found = await createUploadRouteCaller(workspace)("GET", "/files/by-key", {
    query: { key: fileKey },
  });
  if (found.type === "error" && found.error.code === "FILE_NOT_FOUND") {
    return null;
  }
  if (found.type !== "json" || !isSuccessStatus(found.status)) {
    throw new Error(`Transcript ${fileKey} could not be read: ${JSON.stringify(found)}`);
  }
  if (found.data.status === "deleted") {
    return null;
  }
  const response = await workspace.fetch(
    new Request(
      `https://upload.internal/api/upload/files/by-key/content?${new URLSearchParams({ key: fileKey })}`,
    ),
  );
  // Deleted since: a write naming it absent creates it again.
  if (response.status === 404 || response.status === 410) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Transcript ${fileKey} could not be read: HTTP ${response.status}.`);
  }
  return { content: await response.text(), revision: found.data.revision };
}

/** Writes a workspace file only if it is still as read, so an edit meanwhile is never lost. */
async function writeWorkspaceFile(
  workspace: FetchCommands,
  fileKey: string,
  content: string,
  precondition: WritePrecondition,
): Promise<void> {
  const form = new FormData();
  form.set("fileKey", fileKey);
  form.set("filename", fileKey.slice(fileKey.lastIndexOf("/") + 1));
  form.set("file", new Blob([content], { type: "text/markdown" }));
  form.set("precondition", JSON.stringify(precondition));
  const written = await createUploadRouteCaller(workspace)("POST", "/files", { body: form });
  if (written.type !== "json" || !isSuccessStatus(written.status)) {
    throw new Error(`Transcript ${fileKey} could not be written: ${JSON.stringify(written)}`);
  }
}

/** A part of a day's prose being written, with the revision it was read at. */
type OpenPart = {
  part: number;
  firstEntryId: number;
  precondition: WritePrecondition;
  body: string;
  lastEntryId: number;
  /** Whether prose was added, so the part must be written. */
  appended: boolean;
};

/**
 * A transcript part as read: its body, and the entries its frontmatter says it covers. People and
 * agents may edit the file, so frontmatter that does not parse stays in the body, and the bounds
 * are only trusted where a write is known to be missing.
 */
function readTranscriptPart(file: WorkspaceFile) {
  const parsed = parseFrontmatter<Record<string, unknown>>(file.content);
  const entryId = (value: unknown) => (Number.isSafeInteger(value) ? (value as number) : null);
  if (!parsed.ok) {
    return { file, body: file.content, firstEntryId: null, lastEntryId: null };
  }
  const { firstEntryId, lastEntryId } = parsed.value.frontmatter;
  return {
    file,
    body: `${parsed.value.body}\n`,
    firstEntryId: entryId(firstEntryId),
    lastEntryId: entryId(lastEntryId),
  };
}

function byteLength(text: string) {
  return new TextEncoder().encode(text).byteLength;
}

/**
 * The days of consecutive entries, in order, continuing from `current`. An entry is of its
 * message's UTC day, and one without a message of the day before it. A day never goes back: a
 * message stamped before midnight but placed after belongs to the day it was placed in.
 */
function splitByDay(
  entries: readonly EntryRecord[],
  current: string | null,
  today: string,
): { date: string; entries: EntryRecord[] }[] {
  const days: { date: string; entries: EntryRecord[] }[] = [];
  let date = current;
  for (const entry of entries) {
    const timestamp = entry.model?.[0]?.timestamp;
    const stamped = timestamp === undefined ? null : utcDate(timestamp);
    const entryDate =
      date === null ? (stamped ?? today) : stamped !== null && stamped > date ? stamped : date;
    const last = days.at(-1);
    if (last?.date === entryDate) {
      last.entries.push(entry);
    } else {
      days.push({ date: entryDate, entries: [entry] });
    }
    date = entryDate;
  }
  return days;
}

/**
 * Keeps a transcript of an agent's root conversation in its scope: what was said, as Markdown in
 * the workspace at `agents/<agentName>/transcript/<date>.md`, a file per UTC day, written as the
 * conversation grows; and each finished day's entries, as JSONL blobs under the same keys. A day
 * whose prose outgrows a workspace file continues in `<date>-2.md`, and so on, as does an archive
 * past 8 MiB. Each subagent's conversation, once it ended, is transcribed the same way, its prose
 * at `agents/<agentName>/subagents/<requestId>.md` and its entries at `<requestId>.jsonl`, by the
 * request ID that asked for it, continuing in `<requestId>.2.md` and on; subagents that ended before
 * the agent transcribed them are left to `archiveSubagents`.
 *
 * Each pass writes the entries since the last, in order, and stores at most one part of a finished
 * day's archive and one of an ended subagent's, with that subagent's prose when it starts it, then
 * says when it wants the next: right away while
 * it is behind, later after a failure, which it reports, or never. Each write names the revision it
 * read, so it never overwrites an edit, and records how far it got in the file it writes, so one
 * that landed but went unrecorded is not repeated. Passes, and `archiveSubagents`, run one at a
 * time.
 */
export function createPiAgentTranscript(input: {
  config: PiAgentConfig;
  harness: Harness;
  storage: Storage;
  /** The scope's Upload object; null in runtimes without Upload. */
  workspace: FetchCommands | null;
  /** The scope's Blobs object; null in runtimes without Blobs. */
  blobs: Pick<BlobsCommands, "storeBlob"> | null;
  nowEpochMs: () => number;
  report: (error: unknown) => void;
}): {
  start: (context: Context) => Promise<void>;
  writeTranscript: (context: Context) => Promise<{ nextPassAt: number | null }>;
  archiveSubagents: (cursor: Cursor | null, context: Context) => Promise<PiSubagentArchivePage>;
} {
  const { config, harness, storage, workspace, blobs } = input;
  const { agentName } = config;

  // The alarm's passes and `archiveSubagents` write the same files and blobs, which two writers
  // fail at together: a second create finds the file there, and a second upload of a key discards
  // the first before it completes. Everything this agent writes runs here, one at a time.
  let writing: Promise<unknown> = Promise.resolve();
  function oneAtATime<T>(write: () => Promise<T>): Promise<T> {
    const written = writing.then(write);
    writing = written.catch(() => {});
    return written;
  }

  /**
   * Appends the entries' prose to the day's part `from.part`, which starts at
   * `from.partFirstEntryId`, continuing in new parts when one is full, and returns the part written
   * last with its first entry. Entries up to `writtenThrough` were written before. Parts are written
   * in order, each only if it did not change since it was read.
   */
  async function appendProse(
    files: FetchCommands,
    date: string,
    from: { part: number; partFirstEntryId: number },
    writtenThrough: number | null,
    entries: readonly EntryRecord[],
  ): Promise<{ part: number; partFirstEntryId: number }> {
    // A write that landed before its progress was recorded may have gone on to later parts.
    const parts: ReturnType<typeof readTranscriptPart>[] = [];
    for (let part = from.part; ; part += 1) {
      const file = await readWorkspaceFile(files, transcriptKey(agentName, date, part, "md"));
      if (file === null) {
        break;
      }
      parts.push(readTranscriptPart(file));
    }
    const newest = parts.at(-1);
    const batchLast = entries[entries.length - 1].id;
    // Such a write covered entries of this batch, as the newest part's frontmatter says.
    const landed =
      newest?.lastEntryId != null &&
      newest.lastEntryId > (writtenThrough ?? -1) &&
      newest.lastEntryId <= batchLast
        ? newest.lastEntryId
        : null;
    const newestPart = from.part + Math.max(0, parts.length - 1);
    let current: OpenPart = {
      part: newestPart,
      firstEntryId:
        newestPart === from.part
          ? from.partFirstEntryId
          : (newest?.firstEntryId ?? landed ?? entries[0].id),
      precondition: newest
        ? { kind: "revision", revision: newest.file.revision }
        : { kind: "absent" },
      body: newest?.body ?? fileTitle(agentName, date, newestPart),
      lastEntryId: landed ?? writtenThrough ?? entries[0].id,
      appended: false,
    };
    const write = async (part: OpenPart) => {
      const frontmatter: TranscriptFrontmatter = {
        agent: agentName,
        scope: backofficeScopePathSegment(config.scope),
        date,
        timezone: "UTC",
        part: part.part,
        firstEntryId: part.firstEntryId,
        lastEntryId: part.lastEntryId,
        updatedAt: new Date(input.nowEpochMs()).toISOString(),
        archive: transcriptKey(agentName, date, 1, "jsonl"),
      };
      await writeWorkspaceFile(
        files,
        transcriptKey(agentName, date, part.part, "md"),
        `---\n${stringifyYaml(frontmatter)}---\n\n${part.body.trim()}\n`,
        part.precondition,
      );
    };
    let size = byteLength(current.body);
    for (const entry of entries) {
      if (landed !== null && entry.id <= landed) {
        continue;
      }
      const blocks = proseOf(entry, agentName, "User").map((block) => ({
        block,
        size: byteLength(block),
      }));
      const entrySize = blocks.reduce((total, block) => total + block.size, 0);
      for (const [index, block] of blocks.entries()) {
        // An entry starts the next part when this one cannot hold all of it, so only one too large
        // for a part splits; a failure between that entry's parts loses the rest of it. Only a
        // part holding some rolls over, to a part after every one that exists, so a block always
        // fits the part it lands in.
        const needed = index === 0 ? entrySize : block.size;
        if (
          (current.precondition.kind === "revision" || current.appended) &&
          size + needed + MAX_FRONTMATTER_BYTES > STATE_FILE_MAX_BYTES
        ) {
          // Written before the next, so the newest part always says how far the prose got.
          if (current.appended) {
            await write(current);
          }
          current = {
            part: current.part + 1,
            firstEntryId: entry.id,
            precondition: { kind: "absent" },
            body: fileTitle(agentName, date, current.part + 1),
            lastEntryId: entry.id,
            appended: false,
          };
          size = byteLength(current.body);
        }
        current.body += block.block;
        current.lastEntryId = entry.id;
        current.appended = true;
        size += block.size;
      }
      current.lastEntryId = entry.id;
    }
    if (current.appended) {
      await write(current);
    }
    return { part: current.part, partFirstEntryId: current.firstEntryId };
  }

  /**
   * Stores part `part` of an archive at `key`: `header`, then the conversation's entries from
   * `range.from` through `range.through`, all of them for null, until the part holds 8 MiB. Returns
   * the entry the next part starts at, null once the entries are stored; `unconfigured` where the
   * deployment has no blobs. The bytes depend only on the entries, so storing a part again changes
   * nothing.
   */
  async function storeArchivePart(
    blobStore: Pick<BlobsCommands, "storeBlob">,
    conversation: Conversation,
    key: string,
    header: JsonObject,
    range: { from: number; through: number | null },
    context: Context,
  ): Promise<{ nextEntryId: number | null } | "unconfigured"> {
    const encoder = new TextEncoder();
    const headerLine = encoder.encode(`${JSON.stringify(header)}\n`);
    const lines: Uint8Array[] = [headerLine];
    let size = headerLine.byteLength;
    let nextEntryId: number | null = null;
    let cursor: Cursor | undefined;
    do {
      const page = await conversation.entries(
        {
          order: "ascending",
          minEntryId: range.from as EntryId,
          ...(range.through === null ? {} : { maxEntryId: range.through as EntryId }),
        },
        ENTRY_PAGE_SIZE,
        cursor,
        context,
      );
      for (const entry of page.items) {
        const line = encoder.encode(`${JSON.stringify({ type: "entry", entry })}\n`);
        // A part holds at least one entry, so one larger than a part fills a part of its own.
        if (lines.length > 1 && size + line.byteLength > MAX_ARCHIVE_BYTES) {
          nextEntryId = entry.id;
          break;
        }
        lines.push(line);
        size += line.byteLength;
      }
      cursor = nextEntryId === null ? page.next : undefined;
    } while (cursor !== undefined);
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const line of lines) {
      bytes.set(line, offset);
      offset += line.byteLength;
    }
    const stored = await blobStore.storeBlob({ key, contentType: "application/x-ndjson", bytes });
    return stored === "stored" ? { nextEntryId } : "unconfigured";
  }

  /**
   * Stores the day's archive part `day.nextPart`, from `day.nextEntryId` until it holds 8 MiB or the
   * day ends, and returns the day as it then waits, or null once it is archived. A scope whose
   * blobs are not configured has nowhere to keep it, which also returns null.
   */
  async function archivePart(
    blobStore: Pick<BlobsCommands, "storeBlob">,
    day: TranscriptDay,
    context: Context,
  ): Promise<TranscriptDay | null> {
    const stored = await storeArchivePart(
      blobStore,
      await harness.root(context),
      transcriptKey(agentName, day.date, day.nextPart, "jsonl"),
      {
        type: "pi-durable-agent",
        version: 3,
        order: "oldest-first",
        agent: { agentName, scope: config.scope },
        day: day.date,
      },
      { from: day.nextEntryId, through: day.lastEntryId },
      context,
    );
    return stored !== "unconfigured" && stored.nextEntryId !== null
      ? { ...day, nextPart: day.nextPart + 1, nextEntryId: stored.nextEntryId }
      : null;
  }

  async function subagentConversation(
    subagent: PiEndedSubagent,
    context: Context,
  ): Promise<Conversation> {
    const conversation = await harness.conversation(subagent.conversationId, context);
    if (conversation === undefined) {
      throw new Error(`Subagent ${subagent.summary.requestId}'s conversation is missing.`);
    }
    return conversation;
  }

  /** Stores part `part` of the ended subagent's archive, from entry `from`; see `storeArchivePart`. */
  async function storeSubagentPart(
    blobStore: Pick<BlobsCommands, "storeBlob">,
    subagent: PiEndedSubagent,
    part: number,
    from: number,
    context: Context,
  ): Promise<{ nextEntryId: number | null } | "unconfigured"> {
    return await storeArchivePart(
      blobStore,
      await subagentConversation(subagent, context),
      subagentKey(agentName, subagent, part, "jsonl"),
      {
        type: "pi-durable-subagent",
        version: 1,
        order: "oldest-first",
        agent: { agentName, scope: config.scope },
        subagent: subagent.summary,
      },
      { from, through: null },
      context,
    );
  }

  /**
   * Writes the ended subagent's prose, as a day's is written, to the workspace at
   * `agents/<agentName>/subagents/<requestId>.md`, continuing in `.2.md` and on past a workspace
   * file's size, and returns the parts' keys. A part that exists stays as it is: an earlier pass or
   * call wrote it, or someone edited it since.
   */
  async function writeSubagentProse(
    files: FetchCommands,
    subagent: PiEndedSubagent,
    context: Context,
  ): Promise<string[]> {
    const { summary } = subagent;
    const title = (part: number) =>
      `# ${formatPiAgentName(agentName)} · subagent ${summary.requestId}${part === 1 ? "" : ` (part ${part})`}\n`;
    const keys: string[] = [];
    let current = {
      part: 1,
      body: title(1),
      firstEntryId: null as number | null,
      lastEntryId: 0,
      appended: false,
    };
    let size = byteLength(current.body);
    const write = async () => {
      if (current.firstEntryId === null) {
        return;
      }
      const key = subagentKey(agentName, subagent, current.part, "md");
      keys.push(key);
      if ((await readWorkspaceFile(files, key)) !== null) {
        return;
      }
      const frontmatter: SubagentTranscriptFrontmatter = {
        agent: agentName,
        scope: backofficeScopePathSegment(config.scope),
        requestId: summary.requestId,
        askedBy: summary.askedBy.kind,
        status: summary.state.status,
        startedAt: summary.state.startedAt,
        part: current.part,
        firstEntryId: current.firstEntryId,
        lastEntryId: current.lastEntryId,
        archive: subagentKey(agentName, subagent, 1, "jsonl"),
      };
      // Written only where there is none, so a part someone edited since keeps their edit.
      await writeWorkspaceFile(
        files,
        key,
        `---\n${stringifyYaml(frontmatter)}---\n\n${current.body.trim()}\n`,
        { kind: "absent" },
      );
    };
    const conversation = await subagentConversation(subagent, context);
    let cursor: Cursor | undefined;
    do {
      const page = await conversation.entries(
        { order: "ascending" },
        ENTRY_PAGE_SIZE,
        cursor,
        context,
      );
      for (const entry of page.items) {
        const blocks = proseOf(entry, agentName, "Task").map((block) => ({
          block,
          size: byteLength(block),
        }));
        const entrySize = blocks.reduce((total, block) => total + block.size, 0);
        current.firstEntryId ??= entry.id;
        for (const [index, block] of blocks.entries()) {
          // As a day's: an entry starts the next part when this one cannot hold all of it, and
          // only one too large for a part splits.
          const needed = index === 0 ? entrySize : block.size;
          if (current.appended && size + needed + MAX_FRONTMATTER_BYTES > STATE_FILE_MAX_BYTES) {
            await write();
            current = {
              part: current.part + 1,
              body: title(current.part + 1),
              firstEntryId: entry.id,
              lastEntryId: entry.id,
              appended: false,
            };
            size = byteLength(current.body);
          }
          current.body += block.block;
          current.appended = true;
          size += block.size;
        }
        current.lastEntryId = entry.id;
      }
      cursor = page.next;
    } while (cursor !== undefined);
    await write();
    return keys;
  }

  /**
   * Writes the oldest ended subagent's prose that waits, with the first part of its archive, or
   * the next part of its archive, or passes one that said nothing; returns whether it did.
   */
  async function passSubagent(context: Context): Promise<boolean> {
    const { subagents: progress } = await readState(context);
    if (progress === null) {
      return false;
    }
    const next = await nextSettledPiSubagent(storage, progress.through, context);
    if (next === null) {
      return false;
    }
    if (next.subagent !== null && progress.nextPart === 1 && workspace !== null) {
      await writeSubagentProse(workspace, next.subagent, context);
    }
    const stored =
      next.subagent === null || blobs === null
        ? null
        : await storeSubagentPart(
            blobs,
            next.subagent,
            progress.nextPart,
            progress.nextEntryId,
            context,
          );
    // A subagent that said nothing, or a scope without blobs, has no archive to store.
    const subagents: SubagentArchiveProgress =
      stored === null || stored === "unconfigured" || stored.nextEntryId === null
        ? { through: next.taskId, nextPart: 1, nextEntryId: 0 }
        : { ...progress, nextPart: progress.nextPart + 1, nextEntryId: stored.nextEntryId };
    await harness.commit(async (tx) => {
      (await tx.doc(PiAgentTranscriptDoc)).subagents = subagents;
    }, context);
    return true;
  }

  /**
   * Stores the whole archive of each ended subagent on a page of their anchors, oldest first, from
   * `cursor`, which a page before left, or from the oldest; see `pi.agent.archiveSubagents`. It
   * keeps no record, and runs between passes, never beside one.
   */
  async function archiveSubagents(
    cursor: Cursor | null,
    context: Context,
  ): Promise<PiSubagentArchivePage> {
    if (blobs === null) {
      return { type: "unconfigured" };
    }
    let page: Awaited<ReturnType<typeof scanEndedPiSubagents>>;
    try {
      page = await scanEndedPiSubagents(storage, cursor, SUBAGENT_ARCHIVE_PAGE_SIZE, context);
    } catch (error) {
      // Pi refuses a cursor its scans never gave.
      if (error instanceof StorageRequestError) {
        return { type: "invalidCursor" };
      }
      throw error;
    }
    const archived: PiArchivedSubagents["archived"] = [];
    for (const subagent of page.subagents) {
      const transcript =
        workspace === null ? [] : await writeSubagentProse(workspace, subagent, context);
      const archive: string[] = [];
      let from: number | null = 0;
      while (from !== null) {
        const part = archive.length + 1;
        const stored = await storeSubagentPart(blobs, subagent, part, from, context);
        if (stored === "unconfigured") {
          return { type: "unconfigured" };
        }
        archive.push(subagentKey(agentName, subagent, part, "jsonl"));
        from = stored.nextEntryId;
      }
      archived.push({
        requestId: subagent.summary.requestId,
        transcript: transcript.map((key) => `/workspace/${key}`),
        archive,
      });
    }
    return {
      type: "archived",
      archived,
      next: page.next === null ? null : JSON.stringify(page.next),
    };
  }

  /** Writes the entries since the last pass, and returns whether more wait. */
  async function writeProse(files: FetchCommands, context: Context): Promise<boolean> {
    const root = await harness.root(context);
    let state = await readState(context);
    let read = 0;
    let more = true;
    while (more && read < MAX_ENTRIES_PER_PASS) {
      const { written } = state;
      const page = await root.entries(
        {
          order: "ascending",
          ...(written === null ? {} : { minEntryId: (written.throughEntryId + 1) as EntryId }),
        },
        ENTRY_PAGE_SIZE,
        undefined,
        context,
      );
      more = page.next !== undefined;
      read += page.items.length;
      const today = utcDate(input.nowEpochMs());
      // Each day's entries are appended together, then recorded.
      for (const { date, entries } of splitByDay(page.items, state.written?.day ?? null, today)) {
        const current = state.written;
        const sameDay = current?.day === date;
        const from = sameDay
          ? { part: current.part, partFirstEntryId: current.partFirstEntryId }
          : { part: 1, partFirstEntryId: entries[0].id };
        // An edit meanwhile fails the write, and the next pass reads the file again.
        const written = await appendProse(
          files,
          date,
          from,
          current?.throughEntryId ?? null,
          entries,
        );
        const finished: TranscriptDay | null =
          current === null || sameDay
            ? null
            : {
                date: current.day,
                firstEntryId: current.dayFirstEntryId,
                lastEntryId: current.throughEntryId,
                nextPart: 1,
                nextEntryId: current.dayFirstEntryId,
              };
        const next: PiAgentTranscriptState = {
          ...state,
          written: {
            throughEntryId: entries[entries.length - 1].id,
            day: date,
            dayFirstEntryId: sameDay ? current.dayFirstEntryId : entries[0].id,
            ...written,
          },
          // Without blobs, finished days have nowhere to go.
          unarchived:
            blobs === null || finished === null
              ? state.unarchived
              : [...state.unarchived, finished],
        };
        await harness.commit(async (tx) => {
          Object.assign(await tx.doc(PiAgentTranscriptDoc), next);
        }, context);
        state = next;
      }
    }
    return more;
  }

  /** Counts a failed pass and returns when to retry it; null once the retries are spent. */
  async function recordFailure(context: Context): Promise<number | null> {
    const failures = (await readState(context)).failures + 1;
    await harness.commit(async (tx) => {
      (await tx.doc(PiAgentTranscriptDoc)).failures = failures;
    }, context);
    return failures > MAX_RETRIES
      ? null
      : input.nowEpochMs() + FIRST_RETRY_MS * 2 ** (failures - 1);
  }

  async function readState(context: Context): Promise<PiAgentTranscriptState> {
    return (
      (await harness.snapshot(PiAgentTranscriptDoc, context)) ?? {
        written: null,
        unarchived: [],
        failures: 0,
        subagents: null,
      }
    );
  }

  /**
   * Creates the transcript's record as the agent opens. A record created later would take an ID from
   * the sequence a turn's entries and tasks share, at a point a replay after a crash need not
   * repeat, and the replay's IDs, its billing event's among them, would no longer match. Subagents
   * that ended before the agent archived subagents are passed, and left to `archiveSubagents`.
   */
  async function start(context: Context): Promise<void> {
    const state = await harness.snapshot(PiAgentTranscriptDoc, context);
    if (state !== undefined && state.subagents !== null) {
      return;
    }
    const through = await settledPiSubagentsThrough(storage, context);
    await harness.commit(async (tx) => {
      (await tx.doc(PiAgentTranscriptDoc)).subagents = { through, nextPart: 1, nextEntryId: 0 };
    }, context);
  }

  async function writeTranscript(context: Context): Promise<{ nextPassAt: number | null }> {
    if (workspace === null && blobs === null) {
      return { nextPassAt: null };
    }
    try {
      const behind = workspace === null ? false : await writeProse(workspace, context);
      // One part of a finished day per pass, so catching up never holds the alarm for long.
      const { unarchived, failures } = await readState(context);
      const [finished] = unarchived;
      const waiting =
        blobs !== null && finished !== undefined
          ? await archivePart(blobs, finished, context)
          : null;
      const remaining =
        finished === undefined
          ? []
          : waiting === null
            ? unarchived.slice(1)
            : [waiting, ...unarchived.slice(1)];
      // Recorded before the subagent's part, so a day stored is never stored again when that fails.
      if (finished !== undefined) {
        await harness.commit(async (tx) => {
          (await tx.doc(PiAgentTranscriptDoc)).unarchived = remaining;
        }, context);
      }
      // And one part of an ended subagent's.
      const passedSubagent = await passSubagent(context);
      // Only a pass that failed nowhere ends the retries, so their delay keeps growing meanwhile.
      if (failures > 0) {
        await harness.commit(async (tx) => {
          (await tx.doc(PiAgentTranscriptDoc)).failures = 0;
        }, context);
      }
      return {
        nextPassAt: behind || remaining.length > 0 || passedSubagent ? input.nowEpochMs() : null,
      };
    } catch (error) {
      input.report(error);
      // A failure that cannot be counted is not retried, so a broken agent does not wake forever.
      const nextPassAt = await recordFailure(context).catch((cause: unknown) => {
        input.report(cause);
        return null;
      });
      return { nextPassAt };
    }
  }

  return {
    start,
    writeTranscript: (context) => oneAtATime(() => writeTranscript(context)),
    archiveSubagents: (cursor, context) => oneAtATime(() => archiveSubagents(cursor, context)),
  };
}
