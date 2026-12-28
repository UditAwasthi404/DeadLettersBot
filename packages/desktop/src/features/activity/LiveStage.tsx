import { type ReactNode, memo } from "react";
import { liveStageRenders } from "../chat/render-probe.ts";

type LiveStageProps = {
  caption: string;
  children: ReactNode;
  onTakeOver?: () => void;
};

function LiveStageView({ caption, children, onTakeOver }: LiveStageProps) {
  liveStageRenders.count += 1;
  return (
    <section className="dlb-live-stage" data-testid="live-stage">
      <div className="dlb-live-stage-preview">{children}</div>
      <div className="dlb-live-stage-caption">
        <span className="dlb-live-dot" aria-hidden="true" />
        <span>{caption}</span>
        {onTakeOver ? (
          <button type="button" onClick={onTakeOver}>
            Take Over
          </button>
        ) : null}
      </div>
    </section>
  );
}

export const LiveStage = memo(LiveStageView);
