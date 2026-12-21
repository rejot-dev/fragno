import type { BackofficeStatusTone } from "@leyway/design-system/feedback/status-tone";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, type FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import Reanimated, {
  type AnimatedRef,
  measure,
  scrollTo,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { Icon, type IconName } from "./icon";
import { colors, fonts, pills, space, surfaces, tones } from "./theme";

// The design system's Button: accent is the raised surface, ghost that surface without its
// background, and danger that surface with failure-colored text, for stopping or rejecting.
export function Button({
  label,
  onPress,
  variant,
  busy,
  disabled,
}: {
  label: string;
  onPress: () => void;
  variant: "accent" | "ghost" | "danger";
  busy: boolean;
  disabled: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy, disabled }}
      onPress={onPress}
      disabled={busy || disabled}
      style={({ pressed }) => [
        styles.button,
        variant === "ghost" && styles.ghostButton,
        pressed && styles.buttonPressed,
        disabled && styles.buttonDisabled,
      ]}
    >
      {busy ? (
        <Spinner />
      ) : (
        <Text style={[styles.buttonLabel, variant === "danger" && styles.dangerLabel]}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

/** The small ring every loading state shows. */
export function Spinner() {
  const turn = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const spin = Animated.loop(
      Animated.timing(turn, {
        toValue: 1,
        duration: 1000,
        // Linear, so the ring turns at one speed.
        easing: (progress) => progress,
        useNativeDriver: true,
      }),
    );
    spin.start();
    return () => {
      spin.stop();
    };
  }, [turn]);

  return (
    <Animated.View
      style={[
        styles.spinner,
        {
          transform: [
            { rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) },
          ],
        },
      ]}
    />
  );
}

const STATUS_ICONS: Record<BackofficeStatusTone, IconName> = {
  info: "check",
  live: "check",
  failed: "alert-circle",
  waiting: "clock",
  muted: "minus",
};

/**
 * A status as a tinted pill: deep text over a pastel wash of its tone. The icon says the state
 * even without color; without it the pill is a label for a category rather than a state.
 */
export function StatusLight({
  tone,
  icon,
  children,
}: {
  tone: BackofficeStatusTone;
  icon: boolean;
  children: string;
}) {
  return (
    <View style={[styles.statusLight, { backgroundColor: pills[tone].bg }]}>
      {icon ? (
        <Icon name={STATUS_ICONS[tone]} size={16} color={pills[tone].fg} strokeWidth={2.75} />
      ) : null}
      <Text style={[styles.statusLabel, { color: pills[tone].fg }]}>{children}</Text>
    </View>
  );
}

const disclosureMs = 240;

/**
 * The list a fold sits in, for folds that keep their place in it. The chat's list is anchored at
 * its bottom, so left alone a fold that opens moves everything above it up, its own header
 * included. With this, it scrolls the list by what it grows, so its header stays put and what is
 * below it moves down, as far as the fold still ends above `visibleBottom`.
 */
export type FoldScroller = {
  list: AnimatedRef<FlatList>;
  /** How far the list is scrolled, from its newest end. */
  offset: SharedValue<number>;
  /** Where the list's visible part ends on the screen, above the composer. */
  visibleBottom: number;
};

export const FoldScrollContext = createContext<FoldScroller | null>(null);

/**
 * Content that folds away: it opens by growing to its height while it fades in, and closes the
 * other way. Its content is first drawn when it first opens, and measured where it does not take
 * part in the layout, so the fold animates to a known height. With reduced motion it switches.
 */
export function Collapsible({ open, children }: { open: boolean; children: ReactNode }) {
  const scroller = useContext(FoldScrollContext);
  // Kept once opened, so closing has something to fold away.
  const [drawn, setDrawn] = useState(open);
  if (open && !drawn) {
    setDrawn(true);
  }
  const fold = useAnimatedRef<Reanimated.View>();
  const height = useSharedValue(0);
  const wanted = useSharedValue(open ? 1 : 0);
  const shown = useSharedValue(open ? 1 : 0);
  // How far the list scrolls with the fold fully open, and where it was scrolled with it closed.
  const push = useSharedValue(0);
  const base = useSharedValue(0);
  const list = scroller?.list;
  const offset = scroller?.offset;
  const visibleBottom = scroller?.visibleBottom ?? 0;

  useEffect(() => {
    wanted.value = open ? 1 : 0;
  }, [open, wanted]);

  // Starts once the content's height is known, which on a first opening is a frame after `open`.
  useAnimatedReaction(
    () => (height.value > 0 ? wanted.value : null),
    (to, before) => {
      if (to === null || to === before || to === shown.value) {
        return;
      }
      if (list !== undefined && offset !== undefined) {
        if (shown.value === 0) {
          // Closed, the fold is a line where its content will start. What fits between there and
          // the end of the list's visible part opens downward; the rest moves the list up.
          const line = measure(fold);
          push.value =
            line === null ? 0 : Math.min(Math.max(visibleBottom - line.pageY, 0), height.value);
        }
        base.value = offset.value - push.value * shown.value;
      }
      shown.value = withTiming(to, { duration: disclosureMs });
    },
  );
  useAnimatedReaction(
    () => shown.value,
    (now, before) => {
      if (list !== undefined && before !== null && now !== before && push.value > 0) {
        scrollTo(list, 0, base.value + push.value * now, false);
      }
    },
  );

  const folding = useAnimatedStyle(() => ({
    height: height.value * shown.value,
    opacity: shown.value,
  }));
  return (
    <Reanimated.View ref={fold} style={[styles.collapsible, folding]}>
      {drawn ? (
        <View
          style={styles.collapsibleContent}
          onLayout={(event) => {
            height.value = event.nativeEvent.layout.height;
          }}
        >
          {children}
        </View>
      ) : null}
    </Reanimated.View>
  );
}

/** The mark of something that folds: it points right while closed and turns down as it opens. */
export function DisclosureChevron({ open }: { open: boolean }) {
  const turned = useDerivedValue(() => withTiming(open ? 1 : 0, { duration: disclosureMs }));
  const turn = useAnimatedStyle(() => ({ transform: [{ rotate: `${turned.value * 90}deg` }] }));
  return (
    <Reanimated.View style={turn}>
      <Icon name="chevron-right" size={14} color={colors.muted2} strokeWidth={2} />
    </Reanimated.View>
  );
}

/** Fades what it holds in and out, slowly, to say it is underway. */
export function Pulsing({ children }: { children: ReactNode }) {
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const beat = {
      duration: 1000,
      easing: Easing.inOut((progress) => Easing.ease(progress)),
      useNativeDriver: true,
    };
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.5, ...beat }),
        Animated.timing(opacity, { toValue: 1, ...beat }),
      ]),
    );
    pulse.start();
    return () => {
      pulse.stop();
    };
  }, [opacity]);

  return <Animated.View style={{ opacity }}>{children}</Animated.View>;
}

/** A pulsing dot beside what is in progress, for work that has no measurable progress. */
export function WorkingIndicator({ label }: { label: string }) {
  return (
    <View style={styles.working}>
      <Pulsing>
        <View style={styles.workingDot} />
      </Pulsing>
      <Text numberOfLines={1} style={styles.workingLabel}>
        {label}
      </Text>
    </View>
  );
}

/** An error that belongs to the content beside it, such as a failed send above its composer. */
export function InlineAlert({ children }: { children: string }) {
  return (
    <View accessibilityRole="alert" style={styles.alert}>
      {/* As tall as a line of the message, so the mark centers on its first line. */}
      <View style={styles.alertMark}>
        <Icon name={STATUS_ICONS.failed} size={16} color={pills.failed.fg} strokeWidth={2.75} />
      </View>
      <Text style={styles.alertText}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    ...surfaces.raised,
    minHeight: 44,
    paddingHorizontal: space.s150,
    alignItems: "center",
    justifyContent: "center",
  },
  ghostButton: { backgroundColor: "transparent" },
  buttonPressed: { backgroundColor: colors.panel2, transform: [{ scale: 0.96 }] },
  buttonDisabled: { opacity: 0.6 },
  buttonLabel: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20, color: colors.fg },
  dangerLabel: { color: colors.failed },
  spinner: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderTopColor: colors.fg,
  },
  statusLight: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    flexShrink: 1,
    gap: space.s100,
    minHeight: 28,
    borderRadius: 6,
    paddingHorizontal: space.s100,
    paddingVertical: space.s050,
  },
  statusLabel: { flexShrink: 1, fontFamily: fonts.medium, fontSize: 12, lineHeight: 16 },
  collapsible: { overflow: "hidden" },
  collapsibleContent: { position: "absolute", top: 0, left: 0, right: 0 },
  working: { flexDirection: "row", alignItems: "center", gap: space.s100 },
  workingDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
  workingLabel: {
    flexShrink: 1,
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 16,
    color: colors.muted2,
  },
  // The failed tone's wash and border on a card with the chat's soft corners, scaled down to a
  // note's size.
  alert: {
    flexDirection: "row",
    gap: space.s100,
    borderWidth: 1,
    borderColor: tones.failed.border,
    borderRadius: 12,
    backgroundColor: tones.failed.bg,
    paddingHorizontal: space.s150,
    paddingVertical: space.s100,
  },
  alertMark: { height: 20, justifyContent: "center" },
  alertText: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 13,
    lineHeight: 20,
    color: pills.failed.fg,
  },
});
