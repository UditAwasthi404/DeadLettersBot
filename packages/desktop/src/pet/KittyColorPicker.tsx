import { LiveKitty } from "./LiveKitty.tsx";
import { defaultFur } from "./kitty-color.ts";

export function KittyColorPicker({ color, onChange }: { color: string; onChange: (color: string) => void }) {
  return (
    <div className="kitty-color-picker">
      <LiveKitty fur={color} size={48} mood="idle" />
      <label>
        Kitty fur color
        <input type="color" value={color} onChange={(event) => onChange(event.target.value)} />
      </label>
      <button type="button" onClick={() => onChange(defaultFur)}>Reset color</button>
    </div>
  );
}
