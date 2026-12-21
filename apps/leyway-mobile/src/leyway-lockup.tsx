import { View } from "react-native";
import Svg, { ClipPath, Defs, FeGaussianBlur, Filter, G, Path } from "react-native-svg";

import { brand, colors } from "./theme";

// The paths and proportions of the design system's LeywayMark, LeywayWordmark and LeywayLockup
// (packages/design-system/src/components/brand), which are web SVG and cannot render here.
const BACK = "M236 94.2Q250 70 264 94.2L360 260L140 260Z";
const FRONT = "M117.5 25Q130 0 144 24.3L280 260L0 260Z";
const GROUND =
  "M0 260L360 260L381.75 297.67Q395.75 321.92 367.75 321.92L-2.96 321.92Q-30.96 321.92 -18.44 296.88Z";

/**
 * The mark before the wordmark. `height` is the wordmark's, from descender to ascender (920
 * units); the mark is 550 of them tall, stands on the baseline, and sits 220 before the "l".
 */
export function LeywayLockup({ height }: { height: number }) {
  const unit = height / 920;
  const markHeight = 550 * unit;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel="Leyway"
      style={{ flexDirection: "row", alignItems: "center", gap: 220 * unit }}
    >
      <Svg
        viewBox="-30.96 12.32 426.71 309.6"
        height={markHeight}
        width={(markHeight * 426.71) / 309.6}
        // Centered, the mark's middle sits where the wordmark centers its "l"; moved down the 85
        // units that stand it on the baseline instead.
        style={{ transform: [{ translateY: 85 * unit }] }}
      >
        <Defs>
          <ClipPath id="leyway-mark-back">
            <Path d={BACK} />
          </ClipPath>
          <Filter id="leyway-mark-blur" x="-20%" y="-20%" width="140%" height="140%">
            <FeGaussianBlur stdDeviation={10} />
          </Filter>
        </Defs>
        <Path d={BACK} fill={brand.yellow} />
        {/* The front mountain's shadow, cast down and to the right, kept to the back one. */}
        <G clipPath="url(#leyway-mark-back)">
          <Path
            d={FRONT}
            transform="translate(8 6)"
            fill="#000"
            fillOpacity={0.28}
            filter="url(#leyway-mark-blur)"
          />
        </G>
        <Path d={GROUND} fill={brand.purple} />
        <Path d={FRONT} fill={brand.pink} />
      </Svg>
      <Svg
        viewBox="61 -720 3041 920"
        height={height}
        width={3041 * unit}
        // The box reaches down to the descenders, so it is drawn lower by the share of its height
        // that centers the "l" in the row.
        style={{ transform: [{ translateY: 0.109 * height }] }}
      >
        <G transform="scale(1,-1)" fill={colors.accent}>
          <Path d="M61 0V720H171V0Z" />
          <Path d="M528 -10Q456 -10 398.5 22.5 341 55 307.5 112 274 169 274 240 274 311 307 367.5 340 424 396.5 457 453 490 522 490 589 490 640.5 459 692 428 721.5 374 751 320 751 251 751 239 749.5 226.5 748 214 745 199H351V289H688L647 253Q645 297 630 327 615 357 587.5 373 560 389 520 389 478 389 447 371 416 353 399 320.5 382 288 382 243 382 198 400 164 418 130 451 111.5 484 93 527 93 564 93 595.5 106 627 119 649 144L719 73Q684 32 634 11 584 -10 528 -10Z" />
          <Path d="M986 -5L781 480H902L1042 124H1007L1155 480H1277L1054 -5ZM843 -200L992 107 1054 -5 965 -200Z" />
          <Path d="M1478 0L1285 480H1399L1529 131 1495 130 1622 480H1686L1813 130 1779 131 1909 480H2023L1830 0H1766L1636 332H1672L1542 0Z" />
          <Path d="M2281 -10Q2216 -10 2163.5 23 2111 56 2080.5 112.5 2050 169 2050 239 2050 310 2080.5 366.5 2111 423 2163.5 456.5 2216 490 2281 490 2336 490 2378.5 466.5 2421 443 2446 402 2471 361 2471 309V171Q2471 119 2446.5 78 2422 37 2379 13.5 2336 -10 2281 -10ZM2299 94Q2360 94 2397.5 135 2435 176 2435 240 2435 283 2418 316 2401 349 2370.5 367.5 2340 386 2299 386 2259 386 2228.5 367.5 2198 349 2180.5 316 2163 283 2163 240 2163 197 2180.5 164 2198 131 2228.5 112.5 2259 94 2299 94ZM2428 0V129L2447 246 2428 362V480H2538V0Z" />
          <Path d="M2800 -5L2595 480H2716L2856 124H2821L2969 480H3091L2868 -5ZM2657 -200L2806 107 2868 -5 2779 -200Z" />
        </G>
      </Svg>
    </View>
  );
}
