import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, StyleSheet } from "react-native";
import Svg, {
  Circle,
  Defs,
  FeGaussianBlur,
  Filter,
  G,
  Path,
  RadialGradient,
  Stop,
} from "react-native-svg";

import { brand } from "./theme";

// The face in the pill at the top of the chat, small enough to leave the pill room around it.
const SIZE = 20;

// Everything is drawn for a 28px face, as the design system's is (.bo-agent-face in
// components.css), and scaled to the face's size.
const DRAWN = 28;
// The swirl is larger than the face, so its turning corners never show.
const SWIRL = DRAWN * 1.7;
// Past the swirl's box, which clips them, so the blur never fades its edge.
const WEDGE_RADIUS = SWIRL;
// Between one of the mark's colors and the next.
const WEDGES_PER_TURN = 4;

/**
 * The swirl's colors: the mark's pink, yellow and violet around a circle and back to pink. SVG has
 * no conic gradient, so it is cut into wedges, which the swirl's blur runs together.
 */
function swirlWedges() {
  const turns = [
    { from: brand.pink, to: brand.yellow },
    { from: brand.yellow, to: brand.purple },
    { from: brand.purple, to: brand.pink },
  ];
  const wedgeCount = turns.length * WEDGES_PER_TURN;
  const point = (angle: number) =>
    `${WEDGE_RADIUS * Math.sin(angle)} ${-WEDGE_RADIUS * Math.cos(angle)}`;
  return turns.flatMap(({ from, to }, turn) =>
    Array.from({ length: WEDGES_PER_TURN }, (_, step) => {
      const mix = (step + 0.5) / WEDGES_PER_TURN;
      // Each of a hex color's red, green and blue, mixed on its own.
      const color = [1, 3, 5].map((at) => {
        const start = Number.parseInt(from.slice(at, at + 2), 16);
        const end = Number.parseInt(to.slice(at, at + 2), 16);
        return Math.round(start + (end - start) * mix);
      });
      const index = turn * WEDGES_PER_TURN + step;
      const start = (index / wedgeCount) * 2 * Math.PI;
      // A degree wider than its share, so no seam shows between wedges.
      const end = ((index + 1) / wedgeCount) * 2 * Math.PI + Math.PI / 180;
      return {
        d: `M0 0L${point(start)}A${WEDGE_RADIUS} ${WEDGE_RADIUS} 0 0 1 ${point(end)}Z`,
        fill: `rgb(${color.join(",")})`,
      };
    }),
  );
}

const wedges = swirlWedges();

// How many turns the swirl is sent on at a time.
const SWIRL_STRETCH = 40;

function linear(progress: number) {
  return progress;
}

function easeInOut(progress: number) {
  return Easing.inOut((at) => Easing.ease(at))(progress);
}

/** Whether the person asked their device for less motion. */
function useReduceMotion() {
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => {
      subscription.remove();
    };
  }, []);

  return reduceMotion;
}

/**
 * The agent's face: a rounded square of the Leyway mark's pink, yellow and violet, with two white
 * eyes. A lively face swirls and blinks; a thinking one swirls fast and glances from side to side,
 * as it does while a turn runs. With reduced motion it holds still. Decorative: the
 * label beside it says who it is.
 */
export function AgentFace({ motion }: { motion: "lively" | "thinking" }) {
  const reduceMotion = useReduceMotion();
  const swirl = useRef(new Animated.Value(0)).current;
  const blink = useRef(new Animated.Value(0)).current;
  const glance = useRef(new Animated.Value(0)).current;
  const bob = useRef(new Animated.Value(0)).current;

  // The swirl never starts over: it turns on from wherever it is, so neither a change of pace
  // between lively and thinking nor the end of a stretch shows as a jump. A stretch is many turns
  // long because the native driver lays out every frame of a timing ahead; the next one picks up
  // where it ended. An unmounted face's value detaches, which stops it.
  useEffect(() => {
    let current = true;
    function turnOnFrom(turns: number) {
      if (!current || reduceMotion) {
        return;
      }
      Animated.timing(swirl, {
        toValue: turns + SWIRL_STRETCH,
        duration: SWIRL_STRETCH * (motion === "thinking" ? 1500 : 6000),
        easing: linear,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) {
          turnOnFrom(turns + SWIRL_STRETCH);
        }
      });
    }
    swirl.stopAnimation(turnOnFrom);
    return () => {
      current = false;
    };
  }, [reduceMotion, motion, swirl]);

  // Each loop is started on its own, so the native driver repeats it without a gap; both begin and
  // end looking ahead with open eyes, so their repeats are seamless.
  useEffect(() => {
    if (reduceMotion) {
      return undefined;
    }
    const blinking = Animated.loop(
      Animated.timing(blink, { toValue: 1, duration: 4500, easing: linear, useNativeDriver: true }),
    );
    blinking.start();
    return () => {
      blinking.stop();
      blink.setValue(0);
    };
  }, [reduceMotion, blink]);

  useEffect(() => {
    if (reduceMotion || motion !== "thinking") {
      return undefined;
    }
    const glancing = Animated.loop(
      Animated.timing(glance, {
        toValue: 1,
        duration: 2400,
        easing: linear,
        useNativeDriver: true,
      }),
    );
    glancing.start();
    return () => {
      glancing.stop();
      glance.setValue(0);
    };
  }, [reduceMotion, motion, glance]);

  // A thinking face also bobs: at this size its faster swirl and glancing eyes alone are easy to
  // miss, and the bob says at a glance that the assistant is at work. It settles before it stops,
  // so the face never snaps back.
  useEffect(() => {
    if (reduceMotion || motion !== "thinking") {
      return undefined;
    }
    const half = { duration: 450, easing: easeInOut, useNativeDriver: true };
    const bobbing = Animated.loop(
      Animated.sequence([
        Animated.timing(bob, { toValue: 1, ...half }),
        Animated.timing(bob, { toValue: 0, ...half }),
      ]),
    );
    bobbing.start();
    return () => {
      bobbing.stop();
      Animated.timing(bob, { toValue: 0, ...half }).start();
    };
  }, [reduceMotion, motion, bob]);

  const unit = SIZE / DRAWN;
  // The glance's keyframes: ahead, up to the left, up to the right, and ahead again.
  const glanceAt = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.85, 1];
  const eye = {
    top: 10 * unit,
    width: 4 * unit,
    height: 7 * unit,
    borderRadius: 3 * unit,
    transform: [
      {
        translateX: glance.interpolate({
          inputRange: glanceAt,
          outputRange: [0, 0, -1.5, -1.5, 1.5, 1.5, 0, 0].map((x) => x * unit),
        }),
      },
      {
        translateY: glance.interpolate({
          inputRange: glanceAt,
          outputRange: [0, 0, -0.5, -0.5, -0.5, -0.5, 0, 0].map((y) => y * unit),
        }),
      },
      {
        scaleY: blink.interpolate({
          inputRange: [0, 0.94, 0.97, 1],
          outputRange: [1, 1, 0.1, 1],
        }),
      },
    ],
  };

  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.face,
        { width: SIZE, height: SIZE, borderRadius: 6 * unit },
        {
          transform: [
            { translateY: bob.interpolate({ inputRange: [0, 1], outputRange: [0, -2 * unit] }) },
            { scale: bob.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] }) },
          ],
        },
      ]}
    >
      <Animated.View
        style={{
          position: "absolute",
          top: (SIZE - SWIRL * unit) / 2,
          left: (SIZE - SWIRL * unit) / 2,
          transform: [
            { rotate: swirl.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) },
          ],
        }}
      >
        <Svg
          width={SWIRL * unit}
          height={SWIRL * unit}
          viewBox={`${-SWIRL / 2} ${-SWIRL / 2} ${SWIRL} ${SWIRL}`}
        >
          <Defs>
            <Filter id="agent-face-blur" x="-20%" y="-20%" width="140%" height="140%">
              <FeGaussianBlur stdDeviation={4} />
            </Filter>
          </Defs>
          <G filter="url(#agent-face-blur)">
            {wedges.map((wedge) => (
              <Path key={wedge.d} d={wedge.d} fill={wedge.fill} />
            ))}
          </G>
        </Svg>
      </Animated.View>
      {/* A soft highlight from the upper left, over the swirl and under the eyes. */}
      <Svg
        width={SIZE}
        height={SIZE}
        viewBox={`0 0 ${DRAWN} ${DRAWN}`}
        style={StyleSheet.absoluteFill}
      >
        <Defs>
          <RadialGradient
            id="agent-face-highlight"
            gradientUnits="userSpaceOnUse"
            cx={0.3 * DRAWN}
            cy={0.22 * DRAWN}
            // To the far corner, as CSS sizes a circle; the white is gone halfway there.
            r={Math.hypot(0.7, 0.78) * DRAWN}
          >
            <Stop offset={0} stopColor="#fff" stopOpacity={0.6} />
            <Stop offset={0.5} stopColor="#fff" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle
          cx={0.3 * DRAWN}
          cy={0.22 * DRAWN}
          r={DRAWN * 2}
          fill="url(#agent-face-highlight)"
        />
      </Svg>
      <Animated.View style={[styles.eye, eye, { left: 8 * unit }]} />
      <Animated.View style={[styles.eye, eye, { right: 8 * unit }]} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  face: { overflow: "hidden", flexShrink: 0 },
  // The faint shadow keeps the eyes' shape as the yellow passes behind them.
  eye: {
    position: "absolute",
    backgroundColor: "#fff",
    boxShadow: "0 0.5px 1.5px rgba(17, 24, 39, 0.4)",
  },
});
