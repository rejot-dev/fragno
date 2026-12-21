import {
  parseBackofficeUiResult,
  type BackofficeUiParseResult,
} from "@fragno-private/backoffice-ui/result";
import type { CodemodeRun } from "@leyway/api/v0/pi-conversation/codemode-result";
import type { BackofficeStatusTone } from "@leyway/design-system/feedback/status-tone";
import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { Spinner, StatusLight } from "./controls";
import { GeneratedUi, InterfaceUnavailable, type WorkflowInput } from "./generated-ui";
import { Icon } from "./icon";
import type { Session } from "./session";
import { colors, fonts, space, surfaces, tones } from "./theme";

// A workflow run the assistant started or showed, as a card in the turn that showed it, after the
// design system's ChatWorkflow: where the run stands, every interface its steps produced, such as
// a form it waits on, and what it ended with. The web reads runs from a live replica; the app asks
// the API again while a run can still change.

type InstanceDetails = Awaited<ReturnType<typeof readRun>>["details"];

/** A step as the Workflows fragment records it; the API passes its steps through untyped. */
type RunStep = { id: string; name: string; status: string; result: unknown };

type Run = { details: InstanceDetails; steps: RunStep[] };

type RunView =
  | { kind: "loading" }
  | { kind: "unavailable"; error: string }
  | { kind: "loaded"; run: Run };

type RunStatus =
  | { kind: "running" }
  /** The step whose interface the reader is asked to complete. */
  | { kind: "waiting-for-input"; step: RunStep }
  /** Waiting on something other than the reader, such as a timer or an event. */
  | { kind: "waiting" }
  | { kind: "paused" }
  | { kind: "complete" }
  | { kind: "stopped" }
  | { kind: "failed"; step: string | null; error: string };

const STATUS_LIGHTS: Record<RunStatus["kind"], { tone: BackofficeStatusTone; label: string }> = {
  running: { tone: "info", label: "Running" },
  "waiting-for-input": { tone: "waiting", label: "Needs your input" },
  waiting: { tone: "muted", label: "Waiting" },
  paused: { tone: "muted", label: "Paused" },
  complete: { tone: "live", label: "Complete" },
  stopped: { tone: "muted", label: "Stopped" },
  failed: { tone: "failed", label: "Failed" },
};

// A running run changes by the second; one that waits changes when someone acts. A run that ended
// is not asked about again.
const POLL_INTERVALS_MS: Record<InstanceDetails["details"]["status"], number | null> = {
  active: 2_000,
  waiting: 8_000,
  paused: 8_000,
  errored: null,
  complete: null,
  terminated: null,
};

/** One of the run's interfaces: a step's, which may ask the reader for input, or its output. */
type RunElement = {
  id: string;
  label: string;
  parsed: Exclude<BackofficeUiParseResult, { kind: "ordinary" }>;
  /** The step that produced it; null for the run's output, which only reports. */
  step: RunStep | null;
};

async function readRun(session: Session, { instanceId, scope }: CodemodeRun) {
  const api = await session.api();
  // A run with no scope of its own ran in the conversation's.
  const runScope = scope ?? session.scope;
  const [details, history] = await Promise.all([
    api.call(runScope, "workflow.instances.get", { instanceId }),
    api.call(runScope, "workflow.instances.history", { instanceId }),
  ]);
  return { details, steps: history.steps as RunStep[] };
}

/** The completed steps that returned an interface, oldest first. */
function interfaceSteps(steps: readonly RunStep[]) {
  return steps.filter(
    (step) =>
      step.status === "completed" && parseBackofficeUiResult(step.result).kind !== "ordinary",
  );
}

/**
 * The interfaces the run's steps returned, oldest first, then its output. An output that returns
 * the last step's interface as it is would repeat it, so that step stands as the output instead.
 */
function runElements({ details, steps }: Run): RunElement[] {
  const output = parseBackofficeUiResult(details.details.output);
  const withInterface = interfaceSteps(steps);
  const lastStep = withInterface.at(-1);
  const outputRepeatsLastStep =
    output.kind !== "ordinary" &&
    lastStep !== undefined &&
    JSON.stringify(lastStep.result) === JSON.stringify(details.details.output);
  const elements = withInterface.flatMap((step): RunElement[] => {
    const parsed = parseBackofficeUiResult(step.result);
    return parsed.kind === "ordinary"
      ? []
      : [
          {
            id: step.id,
            label: step.name,
            parsed,
            step: outputRepeatsLastStep && step === lastStep ? null : step,
          },
        ];
  });
  return output.kind === "ordinary" || outputRepeatsLastStep
    ? elements
    : [...elements, { id: "output", label: "Result", parsed: output, step: null }];
}

/**
 * Where the run stands. It waits for the reader when it waits for an event and its newest
 * interface is a step's, as the web's runs waiting for input do.
 */
function runStatus({ details, steps }: Run): RunStatus {
  const { status, error, output } = details.details;
  switch (status) {
    case "active":
      return { kind: "running" };
    case "waiting": {
      const newestStep = interfaceSteps(steps).at(-1);
      return details.waitingFor.length > 0 &&
        newestStep !== undefined &&
        parseBackofficeUiResult(output).kind === "ordinary"
        ? { kind: "waiting-for-input", step: newestStep }
        : { kind: "waiting" };
    }
    case "paused":
      return { kind: "paused" };
    case "complete":
      return { kind: "complete" };
    case "errored":
      return {
        kind: "failed",
        step: steps.findLast((step) => step.status === "errored")?.name ?? null,
        error: error?.message ?? error?.name ?? "The run failed.",
      };
    case "terminated":
      return { kind: "stopped" };
  }
  throw new Error("Unsupported workflow run status.", { cause: status satisfies never });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function WorkflowRunCard({ session, run }: { session: Session; run: CodemodeRun }) {
  const [view, setView] = useState<RunView>({ kind: "loading" });
  // Bumped to ask about the run at once, after the reader acted on it.
  const [asked, setAsked] = useState(0);
  // The element shown; null follows the run to its newest.
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function ask() {
      try {
        const read = await readRun(session, run);
        if (!current) {
          return;
        }
        setView({ kind: "loaded", run: read });
        const interval = POLL_INTERVALS_MS[read.details.details.status];
        if (interval !== null) {
          timer = setTimeout(() => void ask(), interval);
        }
      } catch (error) {
        if (current) {
          setView({ kind: "unavailable", error: errorMessage(error) });
        }
      }
    }
    void ask();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [session, run, asked]);

  // Asks about the run again once the API took what the reader did to it.
  async function sendEvent(type: string, payload: unknown) {
    const api = await session.api();
    await api.call(run.scope ?? session.scope, "workflow.instances.send-event", {
      instanceId: run.instanceId,
      type,
      payload,
    });
    setAsked((count) => count + 1);
  }

  async function stop() {
    const api = await session.api();
    await api.call(run.scope ?? session.scope, "workflow.instances.terminate", {
      instanceId: run.instanceId,
    });
    setAsked((count) => count + 1);
  }

  if (view.kind === "loading") {
    return (
      <View style={[styles.card, styles.loading]}>
        <Spinner />
        <Text style={styles.note}>Loading the run</Text>
      </View>
    );
  }
  if (view.kind === "unavailable") {
    return (
      <View style={styles.card}>
        <Text style={styles.failure}>This run could not be shown: {view.error}</Text>
      </View>
    );
  }

  const status = runStatus(view.run);
  const elements = runElements(view.run);
  const { details } = view.run;
  const shown = elements.find((element) => element.id === selectedId) ?? elements.at(-1);
  const shownIndex = shown === undefined ? -1 : elements.indexOf(shown);
  const output = details.details.output;
  const light = STATUS_LIGHTS[status.kind];
  const waitsOn = status.kind === "waiting-for-input" ? status.step : null;

  function inputFor(step: RunStep): WorkflowInput {
    // A step's interface locks once it is no longer the one the run waits on.
    const awaited = step === waitsOn;
    return {
      canEdit: awaited,
      canSend: (eventType) => awaited && details.waitingFor.includes(eventType),
      send: sendEvent,
    };
  }

  function confirmStop() {
    Alert.alert("Stop the run?", "A stopped run does not continue.", [
      { text: "Keep", style: "cancel" },
      {
        text: "Stop the run",
        style: "destructive",
        onPress: () => {
          stop().catch((error: unknown) => {
            Alert.alert("The run was not stopped", errorMessage(error));
          });
        },
      },
    ]);
  }

  return (
    <View style={[styles.card, waitsOn !== null && styles.cardWaiting]}>
      <View style={styles.header}>
        <Icon name="share-2" size={14} color={colors.muted2} strokeWidth={2} />
        <Text numberOfLines={1} style={styles.name}>
          {details.meta.name}
        </Text>
        <StatusLight tone={light.tone} icon>
          {light.label}
        </StatusLight>
        {POLL_INTERVALS_MS[details.details.status] === null ? null : (
          <Pressable
            accessibilityRole="button"
            onPress={confirmStop}
            hitSlop={space.s100}
            style={styles.stop}
          >
            <Text style={styles.note}>Stop</Text>
          </Pressable>
        )}
      </View>

      {elements.length > 1 && shown !== undefined ? (
        <View style={styles.strip}>
          <Text numberOfLines={1} style={styles.stripLabel}>
            {shownIndex + 1} {shown.label}
          </Text>
          <Text style={styles.stripCount}>
            {shownIndex + 1}/{elements.length}
          </Text>
          {(["chevron-left", "chevron-right"] as const).map((icon, direction) => {
            const next = elements[shownIndex + (direction === 0 ? -1 : 1)];
            return (
              <Pressable
                key={icon}
                accessibilityRole="button"
                accessibilityLabel={direction === 0 ? "Earlier" : "Later"}
                disabled={next === undefined}
                onPress={() => {
                  setSelectedId(next?.id ?? null);
                }}
                hitSlop={space.s050}
                style={[styles.stripButton, next === undefined && styles.stripButtonDisabled]}
              >
                <Icon name={icon} size={14} color={colors.fg} strokeWidth={2} />
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {shown === undefined ? null : (
        // Keyed, so each interface keeps what the reader typed into it and no other's.
        <View key={shown.id} style={styles.section}>
          {shown.parsed.kind === "valid" ? (
            <GeneratedUi
              ui={shown.parsed.value.$ui}
              input={shown.step === null ? null : inputFor(shown.step)}
            />
          ) : (
            <InterfaceUnavailable message={shown.parsed.message} />
          )}
        </View>
      )}

      {/* A run that ended with data rather than an interface shows the data as it is. */}
      {status.kind === "complete" &&
      output !== undefined &&
      output !== null &&
      parseBackofficeUiResult(output).kind === "ordinary" ? (
        <View style={styles.section}>
          <Text style={styles.outputLabel}>Output</Text>
          <ScrollView style={styles.json} nestedScrollEnabled>
            <Text selectable style={styles.jsonText}>
              {typeof output === "string" ? output : JSON.stringify(output, null, 2)}
            </Text>
          </ScrollView>
        </View>
      ) : null}

      {status.kind === "failed" ? (
        <Text style={[styles.failure, styles.failed]}>
          {status.step === null ? status.error : `${status.step}: ${status.error}`}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { ...surfaces.soft, overflow: "hidden" },
  // A run that waits on the reader stands out: an amber edge with a faint ring around it.
  cardWaiting: {
    borderColor: tones.waiting.color,
    boxShadow: "0 0 0 3px rgba(167, 101, 12, 0.14)",
  },
  loading: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s100,
    minHeight: 80,
    paddingHorizontal: space.s100,
  },
  note: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 16, color: colors.muted },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s100,
    minHeight: 44,
    paddingVertical: space.s050,
    // Clear of the card's rounded corners.
    paddingLeft: space.s150,
    paddingRight: space.s100,
  },
  name: { flex: 1, fontFamily: fonts.medium, fontSize: 12, lineHeight: 16, color: colors.fg },
  stop: { minHeight: 32, justifyContent: "center", paddingHorizontal: space.s100 },
  strip: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s100,
    minHeight: 32,
    paddingLeft: space.s150,
    paddingRight: space.s100,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  stripLabel: { flex: 1, fontFamily: fonts.medium, fontSize: 12, lineHeight: 16, color: colors.fg },
  stripCount: {
    fontFamily: fonts.regular,
    fontSize: 10,
    lineHeight: 15,
    fontVariant: ["tabular-nums"],
    color: colors.muted2,
  },
  stripButton: { minHeight: 32, justifyContent: "center", paddingHorizontal: space.s050 },
  stripButtonDisabled: { opacity: 0.35 },
  section: {
    padding: space.s150,
    gap: space.s100,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  outputLabel: {
    fontFamily: fonts.semibold,
    fontSize: 9,
    lineHeight: 14,
    letterSpacing: 1.8,
    textTransform: "uppercase",
    color: colors.muted2,
  },
  // The design system's ScrollablePre.
  json: {
    maxHeight: 288,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 4,
    backgroundColor: colors.panel2,
  },
  jsonText: {
    paddingHorizontal: space.s150,
    paddingVertical: space.s100,
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 20,
    color: colors.fg,
  },
  failure: {
    padding: space.s100,
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 20,
    color: colors.failed,
  },
  failed: { borderTopWidth: 1, borderTopColor: colors.failed, backgroundColor: colors.failedBg },
});
