import { backofficeUiCatalog } from "@fragno-private/backoffice-ui/catalog";
import type { BackofficeUiResultV1 } from "@fragno-private/backoffice-ui/result";
import { RUN_STATUS_LIGHTS } from "@fragno-private/backoffice-ui/run-status";
import { formatRelativeTime } from "@leyway/design-system/data/relative-time";
import type { BackofficeStatusTone } from "@leyway/design-system/feedback/status-tone";
import {
  Children,
  Component,
  createContext,
  useContext,
  useId,
  useMemo,
  useState,
  type ReactNode,
  useEffect,
} from "react";
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import {
  defineRegistry,
  JSONUIProvider,
  Renderer,
  useBoundProp,
  type Components,
} from "@json-render/react";

import { Button, Collapsible, DisclosureChevron, StatusLight } from "./controls";
import { Icon, type IconName } from "./icon";
import { MarkdownText, Picture } from "./markdown";
import { colors, fonts, pills, space, surfaces, tones } from "./theme";

// The interfaces a codemode program or a workflow step returns, drawn with React Native in place of
// the web's components (packages-private/backoffice-ui/src/components). The catalog, and so what an
// interface may hold and its props, is the web's own; each component here follows the web one of
// its name. Phones are narrower than the web's first breakpoint, so every grid is one column.

/**
 * What the reader may do in a workflow step's interface: fill it in while the run waits on it, and
 * send the events the run waits for. Null where an interface only reports, such as a result.
 */
export type WorkflowInput = {
  canEdit: boolean;
  canSend: (eventType: string) => boolean;
  send: (eventType: string, payload: unknown) => Promise<void>;
};

const WorkflowInputContext = createContext<WorkflowInput | null>(null);

/**
 * The required fields an interface shows, which its event buttons check before sending, as the
 * web's form does. `checked` once a send found one empty, so the empty ones say so.
 */
type RequiredFields = {
  fields: Map<string, { label: string; filled: boolean }>;
  checked: boolean;
  markChecked: () => void;
};

const RequiredFieldsContext = createContext<RequiredFields | null>(null);

function RequiredFieldsScope({ children }: { children: ReactNode }) {
  const [fields] = useState(() => new Map<string, { label: string; filled: boolean }>());
  const [checked, setChecked] = useState(false);
  const scope = useMemo(
    () => ({
      fields,
      checked,
      markChecked: () => {
        setChecked(true);
      },
    }),
    [fields, checked],
  );
  return <RequiredFieldsContext.Provider value={scope}>{children}</RequiredFieldsContext.Provider>;
}

/**
 * Counts a field the reader must fill toward its interface's check, while it can be filled. True
 * when a send found it empty and it still is.
 */
function useRequiredField(label: string, enforced: boolean, filled: boolean): boolean {
  const scope = useContext(RequiredFieldsContext);
  const id = useId();
  useEffect(() => {
    if (scope === null || !enforced) {
      return undefined;
    }
    scope.fields.set(id, { label, filled });
    return () => {
      scope.fields.delete(id);
    };
  }, [scope, id, label, enforced, filled]);
  return scope?.checked === true && enforced && !filled;
}

// A PanelTable's rows label their cells with its columns, as the web's do when they stack on phones.
const PanelTableColumnsContext = createContext<readonly { label: string }[]>([]);

const GAPS = { sm: space.s100, md: space.s100, lg: space.s200, xl: space.s400 };

const CALLOUT_ICONS: Record<BackofficeStatusTone, IconName> = {
  info: "info",
  live: "check-circle",
  waiting: "alert-circle",
  failed: "alert-triangle",
  muted: "minus-circle",
};

// The web's number-format.ts, which the catalog does not export.
function formatNumber(
  value: number,
  format: "integer" | "decimal" | "percent" | { currency: string },
  signed: boolean,
) {
  const rounded = {
    integer: { maximumFractionDigits: 0 },
    decimal: { maximumFractionDigits: 2 },
    percent: { style: "percent", maximumFractionDigits: 0 },
  } as const;
  return new Intl.NumberFormat("en-US", {
    ...(typeof format === "string"
      ? rounded[format]
      : { style: "currency", currency: format.currency }),
    signDisplay: signed ? "exceptZero" : "auto",
  }).format(value);
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/**
 * The time, ticking each minute, for the times an interface shows as "5m ago". The web's own clock
 * hook lives in a package that resolves its own copy of React, whose hooks this app cannot call.
 */
function useMinuteClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}

/** Stands in for a component the app cannot draw yet, saying where it can be seen. */
function Unavailable({ what }: { what: string }) {
  return (
    <View style={[styles.callout, { backgroundColor: pills.muted.bg }]}>
      <Text style={styles.calloutText}>
        {what} can't be shown in the app yet. Open Leyway in a browser to see it.
      </Text>
    </View>
  );
}

function Caption({ children, color }: { children: string; color: string }) {
  return <Text style={[styles.caption, { color }]}>{children}</Text>;
}

/** A labelled form field around one control. */
function Field({
  label,
  description,
  required,
  missing,
  children,
}: {
  label: string;
  description: string | undefined;
  required: boolean;
  missing: boolean;
  children: ReactNode;
}) {
  return (
    <View style={styles.field}>
      <View style={styles.fieldLabelRow}>
        <Text style={styles.fieldLabel}>{label}</Text>
        <RequiredTag required={required} missing={missing} />
      </View>
      {description ? <Text style={styles.fieldDescription}>{description}</Text> : null}
      {children}
    </View>
  );
}

function Select({
  label,
  value,
  options,
  disabled,
  onValueChange,
}: {
  label: string;
  value: string;
  options: readonly { label: string; value: string }[];
  disabled: boolean;
  onValueChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        onPress={() => {
          setOpen(true);
        }}
        style={[styles.input, styles.select, disabled && styles.disabled]}
      >
        <Text style={[styles.selectValue, selected === undefined && styles.placeholder]}>
          {selected?.label ?? "Choose…"}
        </Text>
        <Icon name="chevron-down" size={16} color={colors.muted2} strokeWidth={2} />
      </Pressable>
      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setOpen(false);
        }}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => {
            setOpen(false);
          }}
        >
          <View style={styles.options}>
            <ScrollView>
              {options.map((option) => (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: option.value === value }}
                  onPress={() => {
                    onValueChange(option.value);
                    setOpen(false);
                  }}
                  style={({ pressed }) => [styles.option, pressed && styles.optionPressed]}
                >
                  <Text style={styles.optionLabel}>{option.label}</Text>
                  {option.value === value ? (
                    <Icon name="check" size={16} color={colors.fg} strokeWidth={2} />
                  ) : null}
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

/** Marks a required field, in the failure color while a send waits for it. */
function RequiredTag({ required, missing }: { required: boolean; missing: boolean }) {
  if (!required) {
    return null;
  }
  return (
    <Text
      accessibilityRole={missing ? "alert" : undefined}
      style={[styles.required, missing && styles.requiredMissing]}
    >
      Required
    </Text>
  );
}

type SubmissionState =
  | { kind: "idle" }
  | { kind: "incomplete"; fields: string[] }
  | { kind: "sending" }
  | { kind: "sent" }
  | { kind: "failed"; error: string };

function WorkflowEventButton({
  label,
  eventType,
  payload,
  danger,
  confirmation,
}: {
  label: string;
  eventType: string;
  payload: unknown;
  danger: boolean;
  confirmation: string | undefined;
}) {
  const input = useContext(WorkflowInputContext);
  const required = useContext(RequiredFieldsContext);
  const [submission, setSubmission] = useState<SubmissionState>({ kind: "idle" });
  const available = input?.canSend(eventType) === true;

  async function send(to: WorkflowInput) {
    setSubmission({ kind: "sending" });
    try {
      await to.send(eventType, payload);
      setSubmission({ kind: "sent" });
    } catch (cause) {
      setSubmission({
        kind: "failed",
        error: cause instanceof Error ? cause.message : "Could not send workflow input.",
      });
    }
  }

  function press() {
    if (input === null) {
      return;
    }
    // The run would take the event and go on without what it asked for.
    const empty = [...(required?.fields.values() ?? [])]
      .filter((field) => !field.filled)
      .map((field) => field.label);
    if (empty.length > 0) {
      required?.markChecked();
      setSubmission({ kind: "incomplete", fields: empty });
      return;
    }
    if (confirmation === undefined) {
      void send(input);
      return;
    }
    Alert.alert(label, confirmation, [
      { text: "Cancel", style: "cancel" },
      { text: label, style: danger ? "destructive" : "default", onPress: () => void send(input) },
    ]);
  }

  return (
    <View style={styles.eventButton}>
      <Button
        label={
          submission.kind === "sent" ? "Sent" : submission.kind === "failed" ? "Try again" : label
        }
        variant={danger ? "danger" : "accent"}
        busy={submission.kind === "sending"}
        disabled={!available || submission.kind === "sent"}
        onPress={press}
      />
      {input !== null && !available && submission.kind !== "sent" ? (
        <Text style={styles.eventNote}>This workflow is no longer waiting for {eventType}.</Text>
      ) : null}
      {submission.kind === "incomplete" ? (
        <Text accessibilityRole="alert" style={[styles.eventNote, { color: colors.failed }]}>
          Fill in {submission.fields.join(", ")} first.
        </Text>
      ) : null}
      {submission.kind === "failed" ? (
        <Text accessibilityRole="alert" style={[styles.eventNote, { color: colors.failed }]}>
          {submission.error}
        </Text>
      ) : null}
    </View>
  );
}

function ListRow({
  icon,
  tone,
  title,
  detail,
  trailing,
  expansion,
}: {
  icon: IconName | undefined;
  tone: BackofficeStatusTone | undefined;
  title: string;
  detail: string | undefined;
  trailing: ReactNode;
  expansion: { label: string; content: ReactNode } | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const leading =
    icon === undefined ? null : tone === undefined ? (
      <Icon name={icon} size={16} color={colors.muted2} strokeWidth={2} />
    ) : (
      <View style={[styles.rowIconTile, { backgroundColor: tones[tone].bg }]}>
        <Icon name={icon} size={16} color={tones[tone].color} strokeWidth={2} />
      </View>
    );
  const row = (
    <>
      {leading}
      <View style={styles.rowText}>
        <Text numberOfLines={1} style={styles.rowTitle}>
          {title}
        </Text>
        {detail === undefined ? null : (
          <Text numberOfLines={1} style={styles.rowDetail}>
            {detail}
          </Text>
        )}
      </View>
      <View style={styles.rowTrailing}>
        {trailing}
        {expansion === null ? null : (
          <View style={styles.rowExpand}>
            <Text style={styles.rowExpandLabel}>{expansion.label}</Text>
            <DisclosureChevron open={expanded} />
          </View>
        )}
      </View>
    </>
  );
  return (
    <View style={styles.row}>
      {expansion === null ? (
        <View style={styles.rowLine}>{row}</View>
      ) : (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => {
              setExpanded(!expanded);
            }}
            style={styles.rowLine}
          >
            {row}
          </Pressable>
          <Collapsible open={expanded}>
            {/* Lines up with the title past a leading tile. */}
            <View style={[styles.rowExpansion, leading !== null && { paddingLeft: space.s400 }]}>
              {expansion.content}
            </View>
          </Collapsible>
        </>
      )}
    </View>
  );
}

const components: Components<typeof backofficeUiCatalog> = {
  Stack: ({ props, children }) => (
    <View
      style={[
        { gap: GAPS[props.gap] },
        props.direction === "row" && styles.stackRow,
        props.justify === "between" && styles.between,
      ]}
    >
      {children}
    </View>
  ),
  Grid: ({ props, children }) => <View style={{ gap: GAPS[props.gap] }}>{children}</View>,
  Section: ({ props, children }) => {
    const tone = tones[props.tone ?? "muted"];
    return (
      <View style={[styles.toned, { backgroundColor: tone.bg, borderColor: tone.border }]}>
        {props.label ? <Caption color={tone.color}>{props.label}</Caption> : null}
        {children}
      </View>
    );
  },
  // A panel's link leads into the web app, so the app shows the panel without it.
  Panel: ({ props, children }) => (
    <View>
      <View style={styles.panelHeader}>
        <Text style={styles.panelTitle}>{props.title}</Text>
      </View>
      {children}
    </View>
  ),
  PanelTable: ({ props, children }) => (
    <View>
      <View style={styles.panelHeader}>
        <Text style={styles.panelTitle}>{props.title}</Text>
      </View>
      {Children.count(children) === 0 ? (
        <Text style={styles.empty}>{props.empty}</Text>
      ) : (
        <PanelTableColumnsContext.Provider value={props.columns}>
          <View style={styles.rows}>{children}</View>
        </PanelTableColumnsContext.Provider>
      )}
    </View>
  ),
  PanelTableRow: function PanelTableRow({ props, children }) {
    const columns = useContext(PanelTableColumnsContext);
    return (
      <View style={[styles.row, styles.tableCard]}>
        <Text style={styles.rowTitle}>{props.title}</Text>
        {Children.toArray(children).map((cell, index) => (
          // Cells are positional, so their index is their identity.
          // oxlint-disable-next-line no-array-index-key
          <View key={index} style={styles.tableCardCell}>
            <Caption color={colors.muted2}>{columns[index]?.label ?? ""}</Caption>
            {cell}
          </View>
        ))}
      </View>
    );
  },
  RowList: ({ props, children }) =>
    Children.count(children) === 0 ? (
      props.empty ? (
        <Text style={styles.empty}>{props.empty}</Text>
      ) : null
    ) : (
      <View style={styles.rows}>{children}</View>
    ),
  ListRow: ({ props, children, slots }) => (
    <ListRow
      icon={props.icon}
      tone={props.tone}
      title={props.title}
      detail={props.detail}
      trailing={children}
      expansion={
        slots?.expanded === undefined
          ? null
          : { label: props.expandLabel ?? "Details", content: slots.expanded }
      }
    />
  ),
  Divider: ({ props }) =>
    props.label ? (
      <View style={styles.dividerRow}>
        <View style={styles.dividerLine} />
        <Caption color={colors.muted2}>{props.label}</Caption>
        <View style={styles.dividerLine} />
      </View>
    ) : (
      <View style={styles.divider} />
    ),
  Heading: ({ props }) => (
    <Text accessibilityRole="header" style={styles[`heading${props.level ?? 3}`]}>
      {props.text}
    </Text>
  ),
  Text: ({ props }) => (
    <Text selectable style={[styles.text, props.tone === "muted" && { color: colors.muted }]}>
      {props.text}
    </Text>
  ),
  Code: ({ props }) => (
    <View style={styles.codeBlock}>
      {props.label || props.language ? (
        <View style={styles.codeCaption}>
          <Text style={styles.codeLabel}>{props.label ?? "Code"}</Text>
          {props.language ? <Text style={styles.codeLanguage}>{props.language}</Text> : null}
        </View>
      ) : null}
      <ScrollView style={styles.codeScroll} nestedScrollEnabled>
        <ScrollView horizontal>
          <Text selectable style={styles.code}>
            {props.code}
          </Text>
        </ScrollView>
      </ScrollView>
    </View>
  ),
  Markdown: ({ props }) => <MarkdownText text={props.text} />,
  Image: ({ props }) => <Picture source={props.path} alt={props.alt} />,
  Callout: ({ props }) => (
    <View
      accessibilityRole={props.tone === "failed" ? "alert" : "none"}
      style={[styles.callout, { backgroundColor: pills[props.tone].bg }]}
    >
      <View style={styles.calloutIcon}>
        <Icon
          name={CALLOUT_ICONS[props.tone]}
          size={16}
          color={pills[props.tone].fg}
          strokeWidth={2.5}
        />
      </View>
      <View style={styles.calloutBody}>
        <Text style={styles.calloutTitle}>{props.title}</Text>
        <Text style={styles.calloutText}>{props.text}</Text>
      </View>
    </View>
  ),
  Metric: ({ props }) => {
    // Info leaves the figure plain; any other tone colors it, such as a loss in failed.
    const tone = props.tone === undefined || props.tone === "info" ? null : props.tone;
    return (
      <View>
        <Text style={styles.metricLabel}>{props.label}</Text>
        <Text style={[styles.metricValue, tone !== null && { color: tones[tone].color }]}>
          {typeof props.value === "number"
            ? formatNumber(props.value, props.format ?? "decimal", props.signed ?? false)
            : props.value}
        </Text>
        {props.detail ? <Text style={styles.metricDetail}>{props.detail}</Text> : null}
      </View>
    );
  },
  Number: ({ props }) =>
    props.value === null ? (
      <Text style={styles.dash}>—</Text>
    ) : (
      <Text style={[styles.number, props.tone && { color: tones[props.tone].color }]}>
        {formatNumber(props.value, props.format, props.signed ?? false)}
      </Text>
    ),
  Badge: ({ props }) => (
    <StatusLight tone={props.tone} icon={false}>
      {props.label}
    </StatusLight>
  ),
  RunStatus: ({ props }) => (
    <StatusLight tone={RUN_STATUS_LIGHTS[props.status].tone} icon>
      {RUN_STATUS_LIGHTS[props.status].label}
    </StatusLight>
  ),
  Icon: ({ props }) => (
    <Icon name={props.name} size={16} color={tones[props.tone ?? "muted"].color} strokeWidth={2} />
  ),
  // Links lead into the web app, so the app shows their label alone, as the web does without a
  // scope to lead into.
  Link: ({ props }) => <Text style={styles.link}>{props.label}</Text>,
  RelativeTime: function RelativeTime({ props }) {
    const now = useMinuteClock();
    return props.time === null ? (
      <Text style={styles.dash}>—</Text>
    ) : (
      <Text style={styles.time}>{formatRelativeTime(props.time, now)}</Text>
    );
  },
  KeyValue: ({ props }) => (
    <View style={styles.box}>
      {props.items.map((item, index) => (
        <View key={item.key} style={[styles.keyValue, index > 0 && styles.divided]}>
          <Caption color={colors.muted2}>{item.label}</Caption>
          <Text selectable style={styles.text}>
            {item.value}
          </Text>
        </View>
      ))}
    </View>
  ),
  List: ({ props }) => (
    <View style={styles.box}>
      {props.items.map((item, index) => (
        <View key={item.key} style={[styles.record, index > 0 && styles.divided]}>
          <View
            style={[styles.recordDot, { backgroundColor: tones[item.tone ?? "muted"].color }]}
          />
          <View style={styles.recordBody}>
            <View style={styles.recordHead}>
              <Text style={styles.recordTitle}>{item.title}</Text>
              {item.status ? (
                <StatusLight tone={item.tone ?? "muted"} icon={false}>
                  {item.status}
                </StatusLight>
              ) : null}
            </View>
            {item.detail ? <Text style={styles.recordDetail}>{item.detail}</Text> : null}
          </View>
        </View>
      ))}
    </View>
  ),
  // Laid out by column, so each is as wide as its widest cell; cells keep one line, so rows of
  // different columns stay level.
  Table: ({ props }) => (
    <View style={styles.codeBlock}>
      <Text style={styles.tableCaption}>{props.caption}</Text>
      <ScrollView horizontal>
        {props.columns.map((column) => (
          <View key={column.key}>
            <Text
              numberOfLines={1}
              style={[styles.tableHeader, column.align === "end" && styles.alignEnd]}
            >
              {column.label}
            </Text>
            {props.rows.map((row, index) => (
              <Text
                // Rows are positional, so their index is their identity.
                // oxlint-disable-next-line no-array-index-key
                key={index}
                numberOfLines={1}
                style={[styles.tableCell, column.align === "end" && styles.alignEnd]}
              >
                {cellText(row[column.key])}
              </Text>
            ))}
          </View>
        ))}
      </ScrollView>
    </View>
  ),
  Progress: ({ props }) => {
    const tone = tones[props.tone];
    return (
      <View
        accessibilityRole="progressbar"
        accessibilityLabel={props.label}
        accessibilityValue={{ min: 0, max: 100, now: props.value }}
        style={[styles.toned, { backgroundColor: tone.bg, borderColor: tone.border }]}
      >
        <View style={styles.between}>
          <Caption color={tone.color}>{props.label}</Caption>
          <Text style={[styles.progressPercent, { color: tone.color }]}>{props.value}%</Text>
        </View>
        <View style={styles.progressTrack}>
          <View
            style={[styles.progressFill, { width: `${props.value}%`, backgroundColor: tone.color }]}
          />
        </View>
        {props.detail ? <Text style={styles.progressDetail}>{props.detail}</Text> : null}
      </View>
    );
  },
  SparkBars: () => <Unavailable what="Charts" />,
  BarChart: () => <Unavailable what="Charts" />,
  TextInput: function TextInputField({ props, bindings }) {
    const input = useContext(WorkflowInputContext);
    const [value, setValue] = useBoundProp(props.value, bindings?.value);
    const disabled = props.disabled === true || input?.canEdit !== true;
    const missing = useRequiredField(
      props.label,
      props.required === true && !disabled,
      (value ?? "") !== "",
    );
    return (
      <Field
        label={props.label}
        description={props.description}
        required={props.required === true}
        missing={missing}
      >
        <TextInput
          accessibilityLabel={props.label}
          style={[styles.input, disabled && styles.disabled]}
          value={value ?? ""}
          onChangeText={setValue}
          placeholder={props.placeholder}
          placeholderTextColor={colors.placeholder}
          secureTextEntry={props.secret === true}
          autoCapitalize={props.secret ? "none" : undefined}
          autoCorrect={!props.secret}
          editable={!disabled}
        />
      </Field>
    );
  },
  TextArea: function TextAreaField({ props, bindings }) {
    const input = useContext(WorkflowInputContext);
    const [value, setValue] = useBoundProp(props.value, bindings?.value);
    const disabled = props.disabled === true || input?.canEdit !== true;
    const missing = useRequiredField(
      props.label,
      props.required === true && !disabled,
      (value ?? "") !== "",
    );
    return (
      <Field
        label={props.label}
        description={props.description}
        required={props.required === true}
        missing={missing}
      >
        <TextInput
          accessibilityLabel={props.label}
          // A line of the field's text is 24 tall, above and below its padding.
          style={[
            styles.input,
            styles.textArea,
            { minHeight: (props.rows ?? 4) * 24 + 2 * space.s100 },
            disabled && styles.disabled,
          ]}
          value={value ?? ""}
          onChangeText={setValue}
          placeholder={props.placeholder}
          placeholderTextColor={colors.placeholder}
          editable={!disabled}
          multiline
        />
      </Field>
    );
  },
  Select: function SelectField({ props, bindings }) {
    const input = useContext(WorkflowInputContext);
    const [value, setValue] = useBoundProp(props.value, bindings?.value);
    const disabled = props.disabled === true || input?.canEdit !== true;
    const missing = useRequiredField(
      props.label,
      props.required === true && !disabled,
      (value ?? "") !== "",
    );
    return (
      <Field
        label={props.label}
        description={props.description}
        required={props.required === true}
        missing={missing}
      >
        <Select
          label={props.label}
          value={value ?? ""}
          options={props.options}
          disabled={disabled}
          onValueChange={setValue}
        />
      </Field>
    );
  },
  Checkbox: function CheckboxField({ props, bindings }) {
    const input = useContext(WorkflowInputContext);
    const [checked, setChecked] = useBoundProp(props.checked, bindings?.checked);
    const disabled = props.disabled === true || input?.canEdit !== true;
    const missing = useRequiredField(
      props.label,
      props.required === true && !disabled,
      checked === true,
    );
    return (
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: checked === true, disabled }}
        disabled={disabled}
        onPress={() => {
          setChecked(checked !== true);
        }}
        style={[styles.checkbox, disabled && styles.disabled]}
      >
        <View style={[styles.checkboxBox, checked === true && styles.checkboxBoxChecked]}>
          {checked === true ? (
            <Icon name="check" size={12} color={colors.panel} strokeWidth={3} />
          ) : null}
        </View>
        <View style={styles.calloutBody}>
          <View style={styles.fieldLabelRow}>
            <Text style={styles.fieldLabel}>{props.label}</Text>
            <RequiredTag required={props.required === true} missing={missing} />
          </View>
          {props.description ? (
            <Text style={styles.fieldDescription}>{props.description}</Text>
          ) : null}
        </View>
      </Pressable>
    );
  },
  FileUpload: () => <Unavailable what="File uploads" />,
  WorkflowEventButton: ({ props }) => (
    <WorkflowEventButton
      label={props.label}
      eventType={props.eventType}
      payload={props.payload}
      danger={props.variant === "danger"}
      confirmation={props.confirmation}
    />
  ),
  Orchestration: () => <Unavailable what="The agents at work" />,
  WorkflowResponse: () => <Unavailable what="A run's response form" />,
};

const { registry } = defineRegistry(backofficeUiCatalog, { components });

type FailureBoundaryProps = { fallback: ReactNode; children: ReactNode };

// Props read from the interface's state reach a component unchecked, so one that cannot draw its
// data takes down its interface alone, not the conversation.
class FailureBoundary extends Component<FailureBoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Says an interface cannot be shown, and why. */
export function InterfaceUnavailable({ message }: { message: string }) {
  return (
    <View style={styles.failure}>
      <Text style={styles.failureTitle}>Generated interface unavailable</Text>
      <Text style={styles.failureText}>{message}</Text>
    </View>
  );
}

/** An interface a program or a workflow step returned, with what the reader may do in it. */
export function GeneratedUi({
  ui,
  input,
}: {
  ui: BackofficeUiResultV1["$ui"];
  input: WorkflowInput | null;
}) {
  return (
    <FailureBoundary
      fallback={<InterfaceUnavailable message="The app could not draw this interface." />}
    >
      <WorkflowInputContext.Provider value={input}>
        <RequiredFieldsScope>
          <JSONUIProvider registry={registry} initialState={ui.state}>
            <Renderer spec={ui.spec} registry={registry} />
          </JSONUIProvider>
        </RequiredFieldsScope>
      </WorkflowInputContext.Provider>
    </FailureBoundary>
  );
}

const body = { fontFamily: fonts.regular, fontSize: 12, lineHeight: 20, color: colors.fg };
const heading = { fontFamily: fonts.semibold, color: colors.fg };

const styles = StyleSheet.create({
  stackRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap" },
  between: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: space.s100,
  },
  toned: { borderWidth: 1, padding: space.s100, gap: space.s100 },
  caption: {
    fontFamily: fonts.semibold,
    fontSize: 9,
    lineHeight: 14,
    letterSpacing: 1.8,
    textTransform: "uppercase",
  },

  panelHeader: {
    height: 36,
    justifyContent: "center",
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  panelTitle: { ...heading, fontSize: 14, lineHeight: 20 },
  empty: {
    paddingVertical: space.s200,
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 20,
    color: colors.muted,
  },

  // Each row draws the line above it; the first row's is pulled out of view.
  rows: { overflow: "hidden" },
  row: { marginTop: -1, borderTopWidth: 1, borderTopColor: colors.border },
  rowLine: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    columnGap: space.s100,
    rowGap: space.s050,
    paddingVertical: space.s100,
  },
  rowIconTile: {
    width: 32,
    height: 32,
    borderRadius: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  rowText: { flex: 1, minWidth: 144 },
  rowTitle: { ...heading, fontSize: 14, lineHeight: 20 },
  rowDetail: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 16, color: colors.muted2 },
  rowTrailing: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s100,
    marginLeft: "auto",
  },
  rowExpand: { flexDirection: "row", alignItems: "center", gap: space.s050 },
  rowExpandLabel: { ...heading, fontSize: 12, lineHeight: 16 },
  rowExpansion: { paddingBottom: space.s100 },
  tableCard: { paddingVertical: space.s100, gap: space.s100 },
  tableCardCell: { gap: space.s025 },

  dividerRow: { flexDirection: "row", alignItems: "center", gap: space.s100 },
  dividerLine: { flex: 1, height: 1, backgroundColor: colors.border },
  divider: { height: 1, backgroundColor: colors.border },

  heading2: { ...heading, fontSize: 18, lineHeight: 22 },
  heading3: { ...heading, fontSize: 14, lineHeight: 18 },
  heading4: { ...heading, fontSize: 12, lineHeight: 15 },
  text: body,
  link: { ...heading, fontSize: 12, lineHeight: 16 },
  dash: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 16, color: colors.muted2 },
  number: {
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ["tabular-nums"],
    color: colors.fg,
  },
  time: {
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ["tabular-nums"],
    color: colors.muted2,
  },

  codeBlock: { ...surfaces.raised, overflow: "hidden" },
  codeCaption: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s100,
    padding: space.s100,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  codeLabel: { ...heading, fontSize: 12, lineHeight: 16 },
  codeLanguage: { fontFamily: fonts.mono, fontSize: 11, lineHeight: 16, color: colors.muted2 },
  codeScroll: { maxHeight: 384 },
  code: {
    padding: space.s100,
    fontFamily: fonts.mono,
    fontSize: 11,
    lineHeight: 20,
    color: colors.fg,
  },

  callout: {
    flexDirection: "row",
    gap: space.s150,
    borderRadius: 6,
    paddingHorizontal: space.s200,
    paddingVertical: space.s150,
  },
  // One line tall, so the icon sits level with the title.
  calloutIcon: { height: 24, justifyContent: "center" },
  calloutBody: { flex: 1, gap: space.s025 },
  calloutTitle: { ...heading, fontSize: 14, lineHeight: 24 },
  calloutText: {
    flexShrink: 1,
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 24,
    color: colors.muted,
  },

  metricLabel: {
    fontFamily: fonts.regular,
    fontSize: 10,
    lineHeight: 15,
    letterSpacing: 2,
    textTransform: "uppercase",
    color: colors.muted2,
  },
  metricValue: {
    ...heading,
    marginTop: space.s050,
    fontSize: 24,
    lineHeight: 30,
    fontVariant: ["tabular-nums"],
  },
  metricDetail: { ...body, marginTop: space.s050, color: colors.muted },

  box: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.panel },
  divided: { borderTopWidth: 1, borderTopColor: colors.border },
  keyValue: { padding: space.s100, gap: space.s050 },
  record: { flexDirection: "row", alignItems: "flex-start", gap: space.s100, padding: space.s100 },
  recordDot: { width: 6, height: 6, marginTop: space.s100 },
  recordBody: { flex: 1 },
  recordHead: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.s100,
  },
  recordTitle: { ...heading, flexShrink: 1, fontSize: 12, lineHeight: 20 },
  recordDetail: {
    marginTop: space.s050,
    fontFamily: fonts.regular,
    fontSize: 11,
    lineHeight: 20,
    color: colors.muted,
  },

  tableCaption: {
    ...heading,
    fontSize: 12,
    lineHeight: 16,
    paddingHorizontal: space.s150,
    paddingVertical: space.s100,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  tableHeader: {
    maxWidth: 240,
    paddingHorizontal: space.s150,
    paddingVertical: space.s100,
    backgroundColor: colors.panel2,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    fontFamily: fonts.medium,
    fontSize: 12,
    lineHeight: 16,
    color: colors.muted2,
  },
  tableCell: {
    maxWidth: 240,
    paddingHorizontal: space.s150,
    paddingVertical: space.s100,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 16,
    color: colors.fg,
  },
  alignEnd: { textAlign: "right", fontVariant: ["tabular-nums"] },

  progressPercent: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ["tabular-nums"],
  },
  progressTrack: { height: 6, backgroundColor: colors.panel },
  progressFill: { height: 6 },
  progressDetail: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.fg },

  field: { gap: space.s050 },
  fieldLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s100,
  },
  fieldLabel: { ...heading, flexShrink: 1, fontSize: 12, lineHeight: 16 },
  required: {
    borderRadius: 4,
    backgroundColor: colors.panel2,
    paddingHorizontal: space.s050,
    paddingVertical: space.s025,
    fontFamily: fonts.medium,
    fontSize: 10,
    lineHeight: 15,
    color: colors.muted,
  },
  fieldDescription: {
    fontFamily: fonts.regular,
    fontSize: 11,
    lineHeight: 16,
    color: colors.muted,
  },
  // Fields are 16px, as the design system makes them on touch screens.
  input: {
    ...surfaces.raised,
    minHeight: 44,
    paddingHorizontal: space.s100,
    paddingVertical: space.s100,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: colors.fg,
  },
  textArea: { lineHeight: 24, textAlignVertical: "top" },
  disabled: { opacity: 0.5 },
  select: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s100,
  },
  selectValue: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: 16,
    lineHeight: 24,
    color: colors.fg,
  },
  placeholder: { color: colors.placeholder },
  backdrop: {
    flex: 1,
    justifyContent: "center",
    padding: space.s300,
    backgroundColor: "rgba(11, 11, 10, 0.3)",
  },
  options: { ...surfaces.screen, maxHeight: "70%", paddingVertical: space.s100 },
  option: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s100,
    minHeight: 44,
    paddingHorizontal: space.s200,
  },
  optionPressed: { backgroundColor: colors.panel2 },
  optionLabel: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: 16,
    lineHeight: 24,
    color: colors.fg,
  },
  checkbox: {
    ...surfaces.raised,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.s100,
    padding: space.s100,
  },
  checkboxBox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.muted2,
    backgroundColor: colors.panel,
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxBoxChecked: { borderColor: colors.accent, backgroundColor: colors.accent },

  eventButton: { alignItems: "flex-start", gap: space.s050 },
  requiredMissing: { backgroundColor: tones.failed.bg, color: tones.failed.color },
  eventNote: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 16, color: colors.muted2 },

  failure: {
    borderWidth: 1,
    borderColor: colors.failed,
    backgroundColor: colors.failedBg,
    padding: space.s100,
    gap: space.s050,
  },
  failureTitle: { fontFamily: fonts.semibold, fontSize: 12, lineHeight: 16, color: colors.failed },
  failureText: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 20, color: colors.failed },
});
