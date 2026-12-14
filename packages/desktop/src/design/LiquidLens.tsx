/** SVG displacement filter for a few high-value glass edges. Blur still applies if the filter is skipped. */
export function LiquidLensDefs() {
  return (
    <svg
      width="0"
      height="0"
      aria-hidden="true"
      focusable="false"
      style={{ position: "absolute", width: 0, height: 0, overflow: "hidden" }}
    >
      <defs>
        <filter id="liquid-lens" x="-20%" y="-20%" width="140%" height="140%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="0.02" numOctaves="2" seed="2" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="8" xChannelSelector="R" yChannelSelector="G" result="displaced" />
          <feGaussianBlur in="displaced" stdDeviation="0.35" result="soft" />
          <feSpecularLighting in="noise" surfaceScale="1.5" specularConstant="0.45" specularExponent="18" lightingColor="#ffffff" result="rim">
            <fePointLight x="30" y="-10" z="70" />
          </feSpecularLighting>
          <feComposite in="rim" in2="soft" operator="arithmetic" k1="0" k2="1" k3="0.25" k4="0" />
        </filter>
      </defs>
    </svg>
  );
}
