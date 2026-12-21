import type { CodemodeCallSubject } from "@leyway/api/v0/pi";
import { isCodemodeTool } from "@leyway/api/v0/pi-conversation/codemode-result";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { ToolActivity } from "./assistant";
import { Collapsible, DisclosureChevron, Pulsing, WorkingIndicator } from "./controls";
import { Icon, type IconName } from "./icon";
import { colors, fonts, space, surfaces, tones } from "./theme";

// What the assistant is doing while it works on a turn, after the web chat's activity card
// (ChatActivity and ChatCodemodeStep in the design system): each tool it ran, and under a codemode
// program the calls it made, one line each, so a reader sees a skill load or a failed send as it
// happens. The web streams this over a socket; the app asks the API again every beat.

type Call = NonNullable<ToolActivity["calls"]>["items"][number];

// A long program shows its newest calls, so the list follows it as it goes; folding only a few
// more would hide less than the line saying so costs. The web's own numbers.
const FOLDED_CALLS = 8;
const FOLD_AFTER = 12;

type CallLine = {
  icon: IconName;
  title: Record<Call["status"], string>;
  detail: string;
  /** Names the tool in code, as the program wrote it. */
  code: boolean;
};

// The wording of the design system's chat-codemode-step.tsx, which lives in a web component and
// cannot be imported here; a change to one belongs in the other.
function callLine(subject: CodemodeCallSubject): CallLine {
  switch (subject.kind) {
    case "skill":
      return {
        icon: "book-open",
        title: { running: "Loading skill", succeeded: "Skill loaded", failed: "Skill not loaded" },
        detail: subject.name,
        code: false,
      };
    case "read":
      return {
        icon: "file-text",
        title: { running: "Reading", succeeded: "Read", failed: "Could not read" },
        detail: subject.path,
        code: false,
      };
    case "list":
      return {
        icon: "folder",
        title: { running: "Listing", succeeded: "Listed", failed: "Could not list" },
        detail: subject.pattern,
        code: false,
      };
    case "search":
      return {
        icon: "search",
        title: { running: "Searching", succeeded: "Searched", failed: "Could not search" },
        detail: `${subject.keywords.map((keyword) => JSON.stringify(keyword)).join(" ")} in ${subject.pattern}`,
        code: false,
      };
    case "action":
      return {
        icon: "zap",
        title: { running: subject.actionId, succeeded: subject.actionId, failed: subject.actionId },
        detail: subject.input,
        code: true,
      };
    case "tool":
      return {
        icon: "corner-down-right",
        title: { running: subject.label, succeeded: subject.label, failed: subject.label },
        detail: subject.target ?? "",
        code: false,
      };
    case "call":
      return {
        icon: "corner-down-right",
        title: { running: subject.name, succeeded: subject.name, failed: subject.name },
        detail: subject.input,
        code: true,
      };
  }
  throw new Error("Unsupported codemode call.", { cause: subject satisfies never });
}

/** What a running call is doing, for the card's headline, such as "Reading /workspace/notes.md". */
function callHeadline(subject: CodemodeCallSubject) {
  switch (subject.kind) {
    case "skill":
      return `Loading the ${subject.name} skill`;
    case "action":
      return `Running ${subject.actionId} on ${subject.connectionId}`;
    case "tool":
      return subject.target === null ? subject.label : `${subject.label}: ${subject.target}`;
    case "call":
      return `Calling ${subject.name}`;
    case "read":
    case "list":
    case "search": {
      const { title, detail } = callLine(subject);
      return `${title.running} ${detail}`;
    }
  }
  throw new Error("Unsupported codemode call.", { cause: subject satisfies never });
}

/** Where a call reached beyond the program: another scope, and an action's connection. */
function callTags(subject: CodemodeCallSubject): string[] {
  switch (subject.kind) {
    case "action":
      return subject.scope === null
        ? [subject.connectionId]
        : [subject.scope, subject.connectionId];
    case "tool":
    case "call":
      return subject.scope === null ? [] : [subject.scope];
    case "skill":
    case "read":
    case "list":
    case "search":
      return [];
  }
  throw new Error("Unsupported codemode call.", { cause: subject satisfies never });
}

/** A duration as the web's activity shows it: 123ms, 1.2s, 12s, 1m 05s. */
function formatDuration(durationMs: number) {
  if (durationMs < 1_000) {
    return `${Math.round(durationMs)}ms`;
  }
  if (durationMs < 10_000) {
    return `${(durationMs / 1_000).toFixed(1)}s`;
  }
  const seconds = Math.round(durationMs / 1_000);
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/**
 * What the turn is on now: its newest running call, else its newest running tool, else the reply
 * it writes or thinks about.
 */
function headline(tools: readonly ToolActivity[], writing: boolean) {
  const running = tools.findLast((tool) => tool.status === "running");
  if (running === undefined) {
    return writing ? "Writing…" : "Thinking…";
  }
  const call = running.calls?.items.findLast((item) => item.status === "running");
  if (call !== undefined) {
    return callHeadline(call.subject);
  }
  return isCodemodeTool(running.name) ? "Running a program" : `Running ${running.name}`;
}

function CallRow({ call }: { call: Call }) {
  const { icon, title, detail, code } = callLine(call.subject);
  const failed = call.status === "failed";
  // A loaded skill reads as good news; everything else is plain work.
  const color = failed
    ? colors.failed
    : call.subject.kind === "skill"
      ? tones.live.color
      : colors.fg;
  const mark = (
    <Icon
      name={failed ? "x" : icon}
      size={12}
      color={
        call.status === "running" ? colors.accent : color === colors.fg ? colors.muted2 : color
      }
      strokeWidth={failed ? 2.5 : 2}
    />
  );
  return (
    <View>
      <View style={styles.call}>
        {call.status === "running" ? <Pulsing>{mark}</Pulsing> : mark}
        <Text style={[styles.callTitle, code && styles.code, { color }]}>{title[call.status]}</Text>
        {callTags(call.subject).map((tag) => (
          <Text key={tag} numberOfLines={1} style={styles.tag}>
            {tag}
          </Text>
        ))}
        <Text numberOfLines={1} style={styles.callDetail}>
          {detail}
        </Text>
        {call.status === "running" ? null : (
          <Text style={styles.duration}>{formatDuration(call.durationMs)}</Text>
        )}
      </View>
      {call.status === "failed" ? (
        <Text numberOfLines={2} style={styles.callError}>
          {call.error}
        </Text>
      ) : null}
    </View>
  );
}

function ToolStep({ tool }: { tool: ToolActivity }) {
  const codemode = isCodemodeTool(tool.name);
  const failed = tool.status === "failed";
  const calls = tool.calls?.items ?? [];
  const shown = calls.length > FOLD_AFTER ? calls.slice(-FOLDED_CALLS) : calls;
  const earlier = calls.length - shown.length + (tool.calls?.omitted ?? 0);
  const mark = (
    <Icon
      name={failed ? "alert-triangle" : codemode ? "code" : "tool"}
      size={14}
      color={failed ? colors.failed : tool.status === "running" ? colors.accent : colors.muted2}
      strokeWidth={2}
    />
  );
  return (
    <View style={styles.step}>
      <View style={styles.stepHead}>
        {tool.status === "running" ? <Pulsing>{mark}</Pulsing> : mark}
        <Text style={[styles.stepTitle, failed && { color: colors.failed }]}>
          {codemode ? "codemode" : tool.name}
        </Text>
      </View>
      {calls.length === 0 ? null : (
        <View style={styles.calls}>
          {earlier === 0 ? null : (
            <Text style={styles.skipped}>
              ⋯ {earlier} earlier {earlier === 1 ? "call" : "calls"}
            </Text>
          )}
          {shown.map((call, index) => (
            // A program's calls only ever grow at the end, so a call keeps its place from the end.
            // oxlint-disable-next-line no-array-index-key
            <CallRow key={calls.length - shown.length + index} call={call} />
          ))}
        </View>
      )}
    </View>
  );
}

/**
 * The assistant at work on a turn: a pulsing headline of what it is on now, over the tools it ran
 * for the turn. Before its first tool it is only thinking.
 */
export function ActivityCard({
  tools,
  writing,
}: {
  tools: readonly ToolActivity[];
  writing: boolean;
}) {
  if (tools.length === 0) {
    return <WorkingIndicator label={headline(tools, writing)} />;
  }
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <WorkingIndicator label={headline(tools, writing)} />
      </View>
      <View style={styles.steps}>
        {tools.map((tool) => (
          <ToolStep key={tool.toolCallId} tool={tool} />
        ))}
      </View>
    </View>
  );
}

/**
 * The tools a finished turn ran, folded to one line that says how many and whether any failed;
 * pressing it shows each, as they showed while they ran.
 */
export function WorkSummary({ tools }: { tools: readonly ToolActivity[] }) {
  const [open, setOpen] = useState(false);
  const failed = tools.filter((tool) => tool.status === "failed").length;
  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => {
          setOpen(!open);
        }}
        style={styles.summary}
      >
        <View
          style={[
            styles.summaryDot,
            { backgroundColor: failed > 0 ? colors.failed : tones.live.color },
          ]}
        />
        <Text style={styles.summaryTitle}>Worked</Text>
        <Text style={styles.summaryNote}>
          {tools.length} {tools.length === 1 ? "tool" : "tools"}
        </Text>
        {failed === 0 ? null : (
          <Text style={[styles.summaryNote, { color: colors.failed }]}>{failed} failed</Text>
        )}
        <View style={styles.summaryChevron}>
          <DisclosureChevron open={open} />
        </View>
      </Pressable>
      <Collapsible open={open}>
        <View style={styles.steps}>
          {tools.map((tool) => (
            <ToolStep key={tool.toolCallId} tool={tool} />
          ))}
        </View>
      </Collapsible>
    </View>
  );
}

const small = { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16 };

const styles = StyleSheet.create({
  card: { ...surfaces.soft, overflow: "hidden" },
  header: { minHeight: 40, justifyContent: "center", paddingHorizontal: space.s150 },
  summary: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s100,
    minHeight: 40,
    paddingHorizontal: space.s150,
  },
  summaryDot: { width: 6, height: 6, borderRadius: 3 },
  summaryTitle: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 16, color: colors.fg },
  summaryNote: { ...small, fontSize: 10, color: colors.muted2 },
  summaryChevron: { marginLeft: "auto" },
  steps: {
    gap: space.s100,
    paddingHorizontal: space.s150,
    paddingVertical: space.s100,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  step: { gap: space.s050 },
  stepHead: { flexDirection: "row", alignItems: "center", gap: space.s100, minHeight: 24 },
  stepTitle: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 16, color: colors.fg },
  // Set in under the step's icon, along the rail the web draws there.
  calls: {
    marginLeft: 6,
    paddingLeft: space.s150,
    borderLeftWidth: 1,
    borderLeftColor: colors.border,
  },
  call: { flexDirection: "row", alignItems: "center", gap: space.s100, minHeight: 24 },
  callTitle: { ...small, flexShrink: 0 },
  code: { fontFamily: fonts.mono },
  tag: {
    ...small,
    // A connection's ID can run to a line of its own; its start is what tells connections apart.
    maxWidth: 96,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: space.s050,
    fontFamily: fonts.mono,
    fontSize: 10,
    color: colors.muted,
  },
  callDetail: { ...small, flex: 1, fontFamily: fonts.mono, fontSize: 10, color: colors.muted2 },
  duration: {
    ...small,
    fontSize: 10,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
    color: colors.muted2,
  },
  callError: { ...small, marginLeft: space.s200 + space.s050, color: colors.failed },
  skipped: { ...small, fontSize: 10, color: colors.muted2 },
});
