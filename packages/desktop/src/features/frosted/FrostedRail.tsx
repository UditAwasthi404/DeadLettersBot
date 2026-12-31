import { LiveKitty } from "../../pet/LiveKitty.tsx";
import type { FrostedStatus } from "./status.ts";

export function FrostedRail({
  name,
  status,
  onPc,
  onVm,
  onModel,
  onMode,
}: {
  name: string;
  status: FrostedStatus;
  onPc: () => void;
  onVm: () => void;
  onModel: () => void;
  onMode: () => void;
}) {
  return (
    <div className="frosted-rail">
      <div className="frosted-hero">
        <LiveKitty mood="idle" size={148} />
        <p className="frosted-hero-name">{name}</p>
      </div>
      <div className="frosted-stats">
        <button type="button" className="frosted-stat" onClick={onPc}>
          <span>This PC</span>
          <strong>
            <i className={status.pcOn ? "is-on" : ""} />
            {status.pc}
          </strong>
        </button>
        <button type="button" className="frosted-stat" onClick={onVm}>
          <span>VM</span>
          <strong>
            <i className={status.vmOn ? "is-on" : ""} />
            {status.vm}
          </strong>
        </button>
        <button type="button" className="frosted-stat" onClick={onModel}>
          <span>Model</span>
          <strong>{status.model}</strong>
        </button>
        <button type="button" className="frosted-stat" onClick={onMode}>
          <span>Mode</span>
          <strong>{status.mode}</strong>
        </button>
      </div>
    </div>
  );
}
