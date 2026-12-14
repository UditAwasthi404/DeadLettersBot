import { readFileSync, writeFileSync } from "node:fs";

const files = {
  "src/components/DuoSidebar.tsx": "../design/icons/index.ts",
  "src/components/ChatMessage.tsx": "../design/icons/index.ts",
  "src/components/FileCard.tsx": "../design/icons/index.ts",
  "src/components/ThemeToggle.tsx": "../design/icons/index.ts",
  "src/components/ActivityGroup.tsx": "../design/icons/index.ts",
  "src/components/AgentAvatar.tsx": "../design/icons/index.ts",
  "src/components/AgentScreen.tsx": "../design/icons/index.ts",
  "src/components/Welcome.tsx": "../design/icons/index.ts",
  "src/components/AuthShell.tsx": "../design/icons/index.ts",
  "src/components/ToolCard.tsx": "../design/icons/index.ts",
  "src/components/PlanChecklist.tsx": "../design/icons/index.ts",
  "src/components/Popover.tsx": "../design/icons/index.ts",
  "src/components/Dialog.tsx": "../design/icons/index.ts",
  "src/components/ApprovalCard.tsx": "../design/icons/index.ts",
  "src/components/CodeBlock.tsx": "../design/icons/index.ts",
  "src/components/Toast.tsx": "../design/icons/index.ts",
  "src/preview.tsx": "./design/icons/index.ts",
  "src/renderer.tsx": "./design/icons/index.ts",
  "src/titlebar.tsx": "./design/icons/index.ts",
  "src/gallery.tsx": "./design/icons/index.ts",
};

for (const [file, spec] of Object.entries(files)) {
  const before = readFileSync(file, "utf8");
  const after = before.replaceAll('from "lucide-react"', `from "${spec}"`);
  if (before === after) throw new Error(`no change ${file}`);
  writeFileSync(file, after);
  console.log(file);
}
