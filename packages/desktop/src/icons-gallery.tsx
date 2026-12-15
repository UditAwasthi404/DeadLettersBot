import { useState } from "react";
import { createRoot } from "react-dom/client";
import { iconNames } from "./design/icons/index.ts";
import * as Icons from "./design/icons/index.ts";
import { ThemeController, useThemeMode } from "./theme.tsx";
import "./design/tokens.css";
import "./design/glass.css";

function Gallery() {
  const { mode, setMode } = useThemeMode();
  const [weight, setWeight] = useState<"regular" | "fill">("regular");
  return (
    <main style={{ padding: 24, color: "var(--text-base)", background: "var(--bg-base)", minHeight: "100vh" }}>
      <header style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 20 }}>
        <h1 style={{ font: "600 20px var(--font-body)", margin: 0 }}>Icons</h1>
        <button type="button" onClick={() => setMode(mode === "dark" ? "light" : "dark")}>
          {mode}
        </button>
        <button type="button" onClick={() => setWeight(weight === "regular" ? "fill" : "regular")}>
          {weight}
        </button>
      </header>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 12 }}>
        {iconNames.map((name) => {
          const Icon = Icons[name];
          return (
            <figure key={name} style={{ margin: 0, padding: 12, borderRadius: 12, background: "var(--glass-regular)" }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center", color: "var(--text-base)" }}>
                <Icon size={14} weight={weight} />
                <Icon size={16} weight={weight} />
                <Icon size={20} weight={weight} />
                <Icon size={24} weight={weight} />
              </div>
              <figcaption style={{ marginTop: 8, font: "12px var(--font-body)", color: "var(--text-muted)" }}>{name}</figcaption>
            </figure>
          );
        })}
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <ThemeController>
    <Gallery />
  </ThemeController>,
);
