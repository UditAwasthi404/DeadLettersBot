import { memo, useEffect, useRef, useState } from "react";
import { dataTransferHasFiles } from "../../clipboard-files.ts";

type DropOverlayProps = {
  enabled: boolean;
  onDropFiles: (files: FileList) => void;
};

function DropOverlayView({ enabled, onDropFiles }: DropOverlayProps) {
  const [active, setActive] = useState(false);
  const depth = useRef(0);
  const frame = useRef(0);

  useEffect(() => {
    if (!enabled) {
      depth.current = 0;
      setActive(false);
      return;
    }

    const setActiveSafe = (next: boolean) => {
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        setActive((current) => (current === next ? current : next));
      });
    };

    const onDragEnter = (event: DragEvent) => {
      if (!dataTransferHasFiles(event.dataTransfer)) return;
      event.preventDefault();
      depth.current += 1;
      if (depth.current === 1) setActiveSafe(true);
    };
    const onDragOver = (event: DragEvent) => {
      if (!dataTransferHasFiles(event.dataTransfer)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };
    const onDragLeave = (event: DragEvent) => {
      if (!dataTransferHasFiles(event.dataTransfer) && depth.current === 0) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setActiveSafe(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!dataTransferHasFiles(event.dataTransfer)) return;
      event.preventDefault();
      depth.current = 0;
      setActiveSafe(false);
      if (event.dataTransfer?.files?.length) onDropFiles(event.dataTransfer.files);
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      if (frame.current) cancelAnimationFrame(frame.current);
    };
  }, [enabled, onDropFiles]);

  return (
    <div className={`dlb-drop-overlay${active ? " is-active" : ""}`} aria-hidden={!active}>
      <div className="dlb-drop-overlay-card">
        <strong>Drop files to attach</strong>
        <span>Images, docs, and code land in the composer instantly.</span>
      </div>
    </div>
  );
}

export const DropOverlay = memo(DropOverlayView);
