import type { ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon, type IconName } from "./icon";
import { LeywayLockup } from "./leyway-lockup";
import { colors, fonts, pills, space, surfaces, tones } from "./theme";
import type { SpeechLanguage } from "./voice";

/** The round button floating over the chat that opens its settings, `top` from the screen's top. */
export function SettingsButton({ top, onPress }: { top: number; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Settings"
      onPress={onPress}
      hitSlop={space.s100}
      style={({ pressed }) => [styles.floating, { top }, pressed && styles.pressed]}
    >
      <Icon name="settings" size={20} color={colors.fg} strokeWidth={2} />
    </Pressable>
  );
}

/** The chat's settings: how the assistant is spoken to and heard, and the account. */
export function SettingsSheet({
  visible,
  onClose,
  serverUrl,
  speechLanguage,
  onSpeechLanguageChange,
  talkMode,
  onTalkModeChange,
  onSignOut,
}: {
  visible: boolean;
  onClose: () => void;
  serverUrl: string;
  speechLanguage: SpeechLanguage;
  onSpeechLanguageChange: (language: SpeechLanguage) => void;
  talkMode: boolean;
  onTalkModeChange: (on: boolean) => void;
  onSignOut: () => void;
}) {
  const { bottom: homeIndicatorHeight } = useSafeAreaInsets();
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={styles.sheet}>
        {/* The page sheet is dragged down to close; the grabber says so. */}
        <View style={styles.grabber} />
        <View style={styles.titleBar}>
          <Text accessibilityRole="header" style={styles.title}>
            Settings
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onClose}
            hitSlop={space.s100}
            style={({ pressed }) => [styles.close, pressed && styles.pressed]}
          >
            <Icon name="x" size={18} color={colors.muted} strokeWidth={2.25} />
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingBottom: homeIndicatorHeight + space.s400 },
          ]}
        >
          <Section
            title="Voice"
            note="Leyway transcribes what you say, which counts toward your usage. Answers are read by your phone's own voice."
          >
            <SwitchRow
              icon="mic"
              tone="live"
              label="Talk mode"
              description="The microphone starts a hands-free conversation: what you say is sent after a short pause, the answer is read aloud, and it listens again."
              value={talkMode}
              onValueChange={onTalkModeChange}
            />
            <Divider />
            <View style={styles.row}>
              <IconTile icon="volume-2" tone="info" />
              <View style={styles.rowText}>
                <Text style={styles.rowLabel}>Language</Text>
                <Text style={styles.rowDescription}>
                  Answers are read aloud in this language. Automatic follows the language of each
                  answer.
                </Text>
                <Segmented
                  label="Language"
                  options={speechLanguageOptions}
                  value={speechLanguage}
                  onChange={onSpeechLanguageChange}
                />
              </View>
            </View>
          </Section>

          <Section title="Account" note={null}>
            <View style={styles.row}>
              <IconTile icon="globe" tone="muted" />
              <View style={styles.rowText}>
                <Text style={styles.rowLabel}>Server</Text>
                <Text style={styles.rowDescription} numberOfLines={1}>
                  {new URL(serverUrl).host}
                </Text>
              </View>
            </View>
            <Divider />
            <Pressable
              accessibilityRole="button"
              onPress={onSignOut}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <IconTile icon="log-out" tone="failed" />
              <Text style={[styles.rowLabel, styles.signOut]}>Sign out</Text>
            </Pressable>
          </Section>

          <View style={styles.brand}>
            <LeywayLockup height={14} />
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

function Section({
  title,
  note,
  children,
}: {
  title: string;
  note: string | null;
  children: ReactNode;
}) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.group}>{children}</View>
      {note === null ? null : <Text style={styles.sectionNote}>{note}</Text>}
    </View>
  );
}

/** A setting that is on or off; the whole row toggles it, not only the switch. */
function SwitchRow({
  icon,
  tone,
  label,
  description,
  value,
  onValueChange,
}: {
  icon: IconName;
  tone: keyof typeof tones;
  label: string;
  description: string;
  value: boolean;
  onValueChange: (on: boolean) => void;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={description}
      accessibilityState={{ checked: value }}
      onPress={() => {
        onValueChange(!value);
      }}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <IconTile icon={icon} tone={tone} />
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={styles.rowDescription}>{description}</Text>
      </View>
      <Switch
        style={styles.rowSwitch}
        // The row announces and toggles it.
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        // The system's own switch, in its own colors, as every other app's settings show it.
        value={value}
        onValueChange={onValueChange}
      />
    </Pressable>
  );
}

// Each language is named in itself, as people look for their own.
const speechLanguageOptions: { value: SpeechLanguage; label: string }[] = [
  { value: "auto", label: "Automatic" },
  { value: "nl", label: "Nederlands" },
  { value: "en", label: "English" },
];

/** One choice out of a few, shown side by side, as iOS's segmented control does. */
function Segmented<TValue extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: TValue; label: string }[];
  value: TValue;
  onChange: (value: TValue) => void;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.segmented}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            onPress={() => {
              onChange(option.value);
            }}
            style={[styles.segment, selected && styles.segmentSelected]}
          >
            <Text style={[styles.segmentLabel, selected && styles.segmentLabelSelected]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function IconTile({ icon, tone }: { icon: IconName; tone: keyof typeof tones }) {
  return (
    <View style={[styles.iconTile, { backgroundColor: tones[tone].bg }]}>
      <Icon name={icon} size={16} color={tones[tone].color} strokeWidth={2.25} />
    </View>
  );
}

function Divider() {
  return <View style={styles.divider} />;
}

// The sheet's edges, the cards' inner edges, and the room between a row's icon and its text.
const pageInset = space.s300;
const rowInset = space.s200;
const tileGap = space.s150;
const tileSize = 32;
// Dividers start under the labels, as iOS lists do.
const labelInset = rowInset + tileSize + tileGap;

const styles = StyleSheet.create({
  floating: {
    ...surfaces.raised,
    position: "absolute",
    right: space.s150,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { transform: [{ scale: 0.94 }] },

  sheet: { flex: 1, backgroundColor: colors.bg },
  grabber: {
    alignSelf: "center",
    width: 36,
    height: 5,
    borderRadius: 3,
    marginTop: space.s100,
    backgroundColor: colors.border,
  },
  titleBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: pageInset,
    paddingTop: space.s300,
    paddingBottom: space.s200,
  },
  title: {
    fontFamily: fonts.semibold,
    fontSize: 28,
    lineHeight: 34,
    letterSpacing: -0.4,
    color: colors.fg,
  },
  close: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: pills.muted.bg,
  },

  content: { paddingHorizontal: pageInset, paddingTop: space.s100, gap: space.s400 },
  section: { gap: space.s100 },
  // Section titles and notes line up with the text inside the cards.
  sectionTitle: {
    paddingHorizontal: rowInset,
    fontFamily: fonts.medium,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 1.2,
    textTransform: "uppercase",
    color: colors.muted2,
  },
  sectionNote: {
    paddingHorizontal: rowInset,
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 18,
    color: colors.muted2,
  },
  group: { ...surfaces.screen, overflow: "hidden" },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: labelInset,
    backgroundColor: colors.border,
  },

  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tileGap,
    minHeight: 64,
    paddingHorizontal: rowInset,
    paddingVertical: space.s200,
  },
  // The switch keeps more room from the text than the tile does, so it reads as the row's control.
  rowSwitch: { marginLeft: space.s050 },
  rowPressed: { backgroundColor: colors.panel2 },
  rowText: { flex: 1, gap: space.s050 },
  rowLabel: { fontFamily: fonts.medium, fontSize: 16, lineHeight: 22, color: colors.fg },
  rowDescription: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: colors.muted },
  signOut: { color: colors.failed },
  segmented: {
    flexDirection: "row",
    marginTop: space.s150,
    padding: space.s025,
    borderRadius: 8,
    backgroundColor: pills.muted.bg,
  },
  segment: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 32,
    borderRadius: 6,
  },
  segmentSelected: {
    backgroundColor: colors.panel,
    boxShadow: "0 1px 2px 0 rgba(11, 11, 10, 0.12)",
  },
  segmentLabel: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 18, color: colors.muted },
  segmentLabelSelected: { color: colors.fg },
  iconTile: {
    width: tileSize,
    height: tileSize,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },

  brand: { alignItems: "center", opacity: 0.5 },
});
