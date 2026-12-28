import type { ReactElement, SVGProps } from "react";

export type IconProps = SVGProps<SVGSVGElement> & {
  size?: number | string;
  strokeWidth?: number | string;
  absoluteStrokeWidth?: boolean;
  weight?: "regular" | "fill";
};

export function createIcon(name: string, regular: string, filled = regular): (props: IconProps) => ReactElement {
  function Icon({
    size = 24,
    strokeWidth,
    weight = "regular",
    absoluteStrokeWidth: _absolute,
    children: _children,
    ...rest
  }: IconProps) {
    const px = typeof size === "number" ? size : Number.parseFloat(String(size)) || 24;
    const width = strokeWidth ?? (px <= 16 ? 1.75 : 1.5);
    const markup = weight === "fill" ? filled : regular;
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={px}
        height={px}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={width}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden={rest["aria-hidden"] ?? true}
        data-ui-icon=""
        {...rest}
        dangerouslySetInnerHTML={{ __html: markup }}
      />
    );
  }
  Icon.displayName = name;
  return Icon;
}
