const MIRRORED_KEYS = [
  "agentos:theme",
  "agentos:brand-theme",
  "agentos:palette",
  "agentos:palette-monochrome-migrated",
  "agentos:companion-mark",
  "agentos:special-edition-snapshot",
];

/** Companion windows run in their own session so page zoom stays on the main window. */
export function mirrorAppearanceToCompanion(): void {
  const send = window.agentOS?.window?.mirrorAppearance;
  if (!send) return;
  let last = "";
  const push = () => {
    const snapshot: Record<string, string> = {};
    try {
      for (const key of MIRRORED_KEYS) {
        const value = localStorage.getItem(key);
        if (value !== null) snapshot[key] = value;
      }
    } catch {
      return;
    }
    const encoded = JSON.stringify(snapshot);
    if (encoded === last) return;
    last = encoded;
    send(snapshot);
  };
  let timer = 0;
  new MutationObserver(() => {
    window.clearTimeout(timer);
    timer = window.setTimeout(push, 50);
  }).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-palette", "data-brand-theme", "data-mark"],
  });
  push();
  window.addEventListener("load", push, { once: true });
}
