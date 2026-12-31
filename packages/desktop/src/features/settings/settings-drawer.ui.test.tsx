import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { ThemeController } from "../../theme.tsx";
import type { ExecutionMode } from "../host/execution-mode.ts";
import { SettingsDrawer } from "./SettingsDrawer.tsx";

function Harness() {
  const [pro, setPro] = useState(false);
  const [mode, setMode] = useState<ExecutionMode>("sandbox");
  return (
    <ThemeController>
      <SettingsDrawer
        pro={pro}
        onProChange={setPro}
        providers={["ollama"]}
        providerId=""
        model=""
        apiKey=""
        ollamaDetected
        onProviderId={() => {}}
        onModel={() => {}}
        onApiKey={() => {}}
        onSaveModel={() => {}}
        executionMode={mode}
        onExecutionMode={setMode}
        safetyTier={1}
        onSafetyTier={() => {}}
        companionEnabled
        onCompanionEnabled={() => {}}
        updateReady={false}
        onRestartUpdate={() => {}}
        versionLabel="2027"
        route={null}
        waterfall={null}
        grounding={null}
        live={null}
        history={[]}
        policyRules={[]}
        onExportTrace={() => {}}
      />
    </ThemeController>
  );
}

describe("settings drawer", () => {
  it("shows Simple groups and hides Pro instruments until the Pro toggle is on", () => {
    render(<Harness />);
    expect(screen.getByRole("heading", { name: "Model & Provider" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "PC Control & Safety" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Appearance & Companion" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Updates & About" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Voice download" })).toBeInTheDocument();
    expect(screen.getByTestId("provider-readiness")).toHaveTextContent("Requested Auto");
    expect(screen.getByRole("button", { name: "Download speech model" })).toBeDisabled();
    expect(screen.queryByTestId("pro-telemetry")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Decision Router" })).toBeNull();

    fireEvent.click(screen.getByRole("switch", { name: "Pro" }));

    expect(screen.getByTestId("pro-telemetry")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Decision Router" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Latency waterfall" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Policy gateway" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export .dlbtrace.zip" })).toBeInTheDocument();
  });

  it("switches Sandbox VM and Protected PC", () => {
    render(<Harness />);
    const sandbox = screen.getByRole("button", { name: "Sandbox VM" });
    const protectedPc = screen.getByRole("button", { name: "Protected PC" });
    expect(sandbox).toHaveAttribute("aria-pressed", "true");
    expect(protectedPc).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(protectedPc);
    expect(protectedPc).toHaveAttribute("aria-pressed", "true");
    expect(sandbox).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(sandbox);
    expect(sandbox).toHaveAttribute("aria-pressed", "true");
  });
});
