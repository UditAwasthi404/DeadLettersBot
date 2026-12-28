import { type ReactNode, memo } from "react";
import { liveStageRenders } from "../chat/render-probe.ts";

type LiveStageProps = {
  caption: string;
  children: ReactNode;
  paused?: boolean;
  onTakeOver?: () => void;
  onPause?: () => void;
  onResume?: () => void;
};

function LiveStageView({
  caption,
  children,
  paused,
  onTakeOver,
  onPause,
  onResume,
}: LiveStageProps) {
  liveStageRenders.count += 1;
  return (
    <section className="dlb-live-stage" data-testid="live-stage">
      <div className="dlb-live-stage-preview">{children}</div>
      <div className="dlb-live-stage-caption">
        <span className="dlb-live-dot" aria-hidden="true" />
        <span>{caption}</span>
        {paused && onResume ? (
          <button type="button" onClick={onResume}>
            Resume
          </button>
        ) : onPause ? (
          <button type="button" onClick={onPause}>
            Pause
          </button>
        ) : null}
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
