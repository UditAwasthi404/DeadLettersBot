import { useSlidingPill } from "../../design/motion.ts";
import type { ExecutionMode } from "./execution-mode.ts";
import { executionModeLabel } from "./execution-mode.ts";

type ExecutionModeSwitchProps = {
  mode: ExecutionMode;
  disabled?: boolean;
  onChange: (mode: ExecutionMode) => void;
};

export function ExecutionModeSwitch({ mode, disabled, onChange }: ExecutionModeSwitchProps) {
  const track = useSlidingPill<HTMLFieldSetElement>(mode);
  return (
    <fieldset ref={track} className="dlb-mode-toggle" aria-label="PC control mode">
      {(["sandbox", "protected_pc"] as const).map((value) => (
        <button
          key={value}
          type="button"
          className={mode === value ? "is-selected" : ""}
          aria-pressed={mode === value}
          disabled={disabled}
          onClick={() => onChange(value)}
        >
          {executionModeLabel(value)}
        </button>
      ))}
    </fieldset>
  );
}
