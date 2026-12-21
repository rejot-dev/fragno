import feather, { type FeatherIconNames } from "feather-icons";
import { SvgXml } from "react-native-svg";

export type IconName = FeatherIconNames;

/** A Feather icon, the set the design system draws from. Decorative: text beside it says what. */
export function Icon({
  name,
  size,
  color,
  strokeWidth,
}: {
  name: IconName;
  size: number;
  color: string;
  strokeWidth: number;
}) {
  return (
    <SvgXml
      // Feather strokes in currentColor, which takes `color`.
      xml={feather.icons[name].toSvg({ "stroke-width": strokeWidth })}
      width={size}
      height={size}
      color={color}
    />
  );
}
