import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "design", "icons");

/** Original 24px strokes. Not SF Symbols and not a Lucide path copy. */
const icons = {
  AlertTriangle: [`<path d="M12 4.5 21 19.5H3L12 4.5Z"/><path d="M12 10v4"/><path d="M12 17h.01"/>`],
  ArrowDown: [`<path d="M12 4v16"/><path d="m7 15 5 5 5-5"/>`],
  ArrowUp: [`<path d="M12 20V4"/><path d="m7 9 5-5 5 5"/>`, `<path d="M12 20V8"/><path d="m7 11 5-6 5 6" fill="currentColor" stroke="none"/><path d="M12 20V10"/>`],
  ArrowUpRight: [`<path d="M7 17 17 7"/><path d="M9 7h8v8"/>`],
  Bookmark: [`<path d="M7 4.5h10v15l-5-3-5 3v-15Z"/>`, `<path d="M7 4.5h10v15l-5-3-5 3v-15Z" fill="currentColor"/>`],
  Bot: [`<rect x="5" y="7" width="14" height="11" rx="4"/><path d="M12 7V4"/><circle cx="9" cy="12" r="1" fill="currentColor"/><circle cx="15" cy="12" r="1" fill="currentColor"/>`],
  BrainCircuit: [`<path d="M8 8a3 3 0 0 1 3-3h1a3 3 0 0 1 3 4 3 3 0 0 1 1 5 3 3 0 0 1-4 3H10a3 3 0 0 1-2-5 3 3 0 0 1 0-4Z"/><path d="M12 8v8M9 12h6"/>`],
  Calendar: [`<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3.5v3M16 3.5v3M4 10h16"/>`],
  Check: [`<path d="m5 12 5 5 9-10"/>`],
  CheckCircle2: [`<circle cx="12" cy="12" r="8"/><path d="m8.5 12 2.5 2.5 4.5-5"/>`],
  ChevronDown: [`<path d="m6 9 6 6 6-6"/>`],
  ChevronLeft: [`<path d="m14 6-6 6 6 6"/>`],
  ChevronRight: [`<path d="m10 6 6 6-6 6"/>`],
  ChevronUp: [`<path d="m6 15 6-6 6 6"/>`],
  Circle: [`<circle cx="12" cy="12" r="7.5"/>`],
  Clock: [`<circle cx="12" cy="12" r="8"/><path d="M12 8v5l3 2"/>`],
  Cloud: [`<path d="M7 18h9a4 4 0 0 0 .4-8 5 5 0 0 0-9.6 1.5A3.5 3.5 0 0 0 7 18Z"/>`],
  Code: [`<path d="m8 8-4 4 4 4"/><path d="m16 8 4 4-4 4"/><path d="m13 6-2 12"/>`],
  Command: [`<path d="M8 8h8v8H8z"/><path d="M9 4v4M15 4v4M9 16v4M15 16v4M4 9h4M4 15h4M16 9h4M16 15h4"/>`],
  Computer: [`<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>`],
  Copy: [`<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M5 15V5h10"/>`],
  CornerUpLeft: [`<path d="M9 14 4 9l5-5"/><path d="M4 9h9a6 6 0 0 1 6 6v5"/>`],
  Cpu: [`<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9 3v4M12 3v4M15 3v4M9 17v4M12 17v4M15 17v4M3 9h4M3 12h4M3 15h4M17 9h4M17 12h4M17 15h4"/>`],
  Download: [`<path d="M12 4v11"/><path d="m7 11 5 5 5-5"/><path d="M5 19h14"/>`],
  External: [`<path d="M14 5h5v5"/><path d="M19 5 10 14"/><path d="M17 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h5"/>`],
  Eye: [`<path d="M2.5 12S6 6.5 12 6.5 21.5 12 21.5 12 18 17.5 12 17.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.5"/>`],
  EyeOff: [`<path d="M4 5 20 19"/><path d="M9.5 9.7A3 3 0 0 0 12 15a3 3 0 0 0 2.4-1.2"/><path d="M6.2 7.8C4 9.4 2.5 12 2.5 12S6 17.5 12 17.5c1.5 0 2.8-.4 4-.9"/><path d="M14.2 6.8c2.6.8 4.8 2.6 6.3 5.2 0 0-1.2 2-3.4 3.6"/>`],
  File: [`<path d="M7 3.5h6l5 5V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/><path d="M13 3.5V9h5"/>`],
  FileText: [`<path d="M7 3.5h6l5 5V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/><path d="M13 3.5V9h5M9 13h6M9 17h6"/>`],
  Filter: [`<path d="M4 6h16l-6 7v5l-4 2v-7L4 6Z"/>`],
  Folder: [`<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5v-10Z"/>`],
  GitFork: [`<circle cx="7" cy="6" r="2"/><circle cx="17" cy="6" r="2"/><circle cx="12" cy="18" r="2"/><path d="M7 8v2a3 3 0 0 0 3 3h4a3 3 0 0 0 3-3V8"/><path d="M12 13v3"/>`],
  Globe: [`<circle cx="12" cy="12" r="8"/><path d="M4 12h16"/><path d="M12 4c2.5 2.4 3.8 5 3.8 8s-1.3 5.6-3.8 8c-2.5-2.4-3.8-5-3.8-8S9.5 6.4 12 4Z"/>`],
  Grid: [`<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>`],
  Image: [`<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.4"/><path d="m4 16 4.5-4 3.5 3 2.2-2L20 16"/>`],
  Inbox: [`<path d="M4 13h4l1.5 2h5L16 13h4"/><path d="M5 13 7 5h10l2 8v6H5v-6Z"/>`],
  Info: [`<circle cx="12" cy="12" r="8"/><path d="M12 11v5"/><path d="M12 8h.01"/>`],
  Key: [`<circle cx="8" cy="14" r="3"/><path d="M11 14h9l-2 2 2 2"/>`],
  Keyboard: [`<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10"/>`],
  Link2: [`<path d="M10 13a4 4 0 0 0 5.7.3l2-2a4 4 0 0 0-5.7-5.6l-1 1"/><path d="M14 11a4 4 0 0 0-5.7-.3l-2 2a4 4 0 0 0 5.7 5.6l1-1"/>`],
  List: [`<path d="M9 7h11M9 12h11M9 17h11"/><path d="M4.5 7h.01M4.5 12h.01M4.5 17h.01"/>`],
  ListChecks: [`<path d="M10 7h9M10 12h9M10 17h9"/><path d="m4 7 1.2 1.2L7.5 6M4 12l1.2 1.2L7.5 11M4 17l1.2 1.2L7.5 16"/>`],
  LoaderCircle: [`<path d="M12 4a8 8 0 1 1-7 4"/>`],
  Lock: [`<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V8a4 4 0 0 1 8 0v2"/>`],
  MessageSquare: [`<path d="M6 6.5h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-3.5 3v-3H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z"/>`, `<path d="M6 6.5h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-3.5 3v-3H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z" fill="currentColor"/>`],
  MessageSquarePlus: [`<path d="M6 6.5h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-3.5 3v-3H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2Z"/><path d="M12 9.5v5M9.5 12h5"/>`],
  Mic: [`<rect x="9" y="3.5" width="6" height="10" rx="3"/><path d="M6.5 11a5.5 5.5 0 0 0 11 0M12 16.5V20"/>`],
  Minimize2: [`<path d="M4 14h6v6"/><path d="M10 14 4 20"/><path d="M20 10h-6V4"/><path d="M14 10 20 4"/>`],
  Minus: [`<path d="M5 12h14"/>`],
  MonitorX: [`<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4M9 8l6 6M15 8l-6 6"/>`],
  Moon: [`<path d="M16 3.5A8.5 8.5 0 1 0 20.5 14 6.5 6.5 0 0 1 16 3.5Z"/>`, `<path d="M16 3.5A8.5 8.5 0 1 0 20.5 14 6.5 6.5 0 0 1 16 3.5Z" fill="currentColor"/>`],
  MoreHorizontal: [`<circle cx="6" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="18" cy="12" r="1.2" fill="currentColor"/>`],
  MousePointer2: [`<path d="m5 3 6 16 2-6 6-2L5 3Z"/>`],
  Palette: [`<path d="M12 4a8 8 0 1 0 0 16h1.5a2 2 0 0 0 0-4H12a2 2 0 0 1 0-4 8 8 0 0 0 0-8Z"/><circle cx="8" cy="10" r="1" fill="currentColor"/><circle cx="12" cy="8" r="1" fill="currentColor"/><circle cx="16" cy="10" r="1" fill="currentColor"/>`],
  PanelLeft: [`<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M9 4.5v15"/>`],
  PanelRight: [`<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M15 4.5v15"/>`],
  Pause: [`<path d="M8 6v12M16 6v12"/>`],
  Pencil: [`<path d="M13 6.5 17.5 11 8 20.5H4V16.5L13 6.5Z"/><path d="m12 7.5 4 4"/>`],
  Pin: [`<path d="m9 4 6 6-2 1-4 4 1 3-4-4-3 1 3-1 4-4 1-2Z"/>`],
  Play: [`<path d="m8 5 11 7-11 7V5Z"/>`, `<path d="m8 5 11 7-11 7V5Z" fill="currentColor"/>`],
  Plug: [`<path d="M8 8V3M16 8V3"/><path d="M7 8h10v4a5 5 0 0 1-10 0V8Z"/><path d="M12 17v4"/>`],
  Plus: [`<path d="M12 5v14M5 12h14"/>`],
  RefreshCw: [`<path d="M20 12a8 8 0 1 1-2.2-5.5"/><path d="M20 4v5h-5"/>`],
  Repeat: [`<path d="M17 2v5H7a4 4 0 0 0 0 8"/><path d="M7 22v-5h10a4 4 0 0 0 0-8"/>`],
  Search: [`<circle cx="11" cy="11" r="6.2"/><path d="m16 16 4 4"/>`],
  Settings: [`<circle cx="12" cy="12" r="3"/><path d="M12 3.5v2.2M12 18.3v2.2M4.8 6.4l1.6 1.6M17.6 16l1.6 1.6M3.5 12h2.2M18.3 12h2.2M4.8 17.6 6.4 16M17.6 8l1.6-1.6"/>`, `<circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M12 3.5v2.2M12 18.3v2.2M4.8 6.4l1.6 1.6M17.6 16l1.6 1.6M3.5 12h2.2M18.3 12h2.2M4.8 17.6 6.4 16M17.6 8l1.6-1.6"/>`],
  Settings2: [`<path d="M4 8h10M18 8h2M4 16h2M10 16h10"/><circle cx="16" cy="8" r="2"/><circle cx="8" cy="16" r="2"/>`],
  Share: [`<circle cx="6" cy="12" r="2"/><circle cx="17" cy="6" r="2"/><circle cx="17" cy="18" r="2"/><path d="m8 11 7-4M8 13l7 4"/>`],
  ShieldAlert: [`<path d="M12 3.5 19 6.5v5.2c0 4.2-2.8 7.2-7 8.8-4.2-1.6-7-4.6-7-8.8V6.5L12 3.5Z"/><path d="M12 8.5v4"/><path d="M12 15.5h.01"/>`],
  ShieldCheck: [`<path d="M12 3.5 19 6.5v5.2c0 4.2-2.8 7.2-7 8.8-4.2-1.6-7-4.6-7-8.8V6.5L12 3.5Z"/><path d="m8.5 12 2.4 2.4 4.6-5"/>`],
  Sleep: [`<path d="M5 16c2-1 3-2 3-4M10 16c2.2-1 3.4-2.2 3.4-4.2M15 16c1.6-.6 2.6-1.6 2.6-3"/>`],
  Sort: [`<path d="M8 5v14M5 8l3-3 3 3M16 19V5M13 16l3 3 3-3"/>`],
  Sparkles: [`<path d="M12 3.5 13.4 9 19 10.5 13.4 12 12 17.5 10.6 12 5 10.5 10.6 9 12 3.5Z"/><path d="M18 15.5 18.6 17 20 17.6 18.6 18.2 18 19.7 17.4 18.2 16 17.6 17.4 17 18 15.5Z"/>`],
  Square: [`<rect x="5" y="5" width="14" height="14" rx="2"/>`],
  SquareTerminal: [`<rect x="4" y="4" width="16" height="16" rx="2"/><path d="m8 9 2.5 2.5L8 14M12.5 15H16"/>`],
  Sun: [`<circle cx="12" cy="12" r="3.5"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M5.8 5.8l1.4 1.4M16.8 16.8l1.4 1.4M18.2 5.8l-1.4 1.4M7.2 16.8l-1.4 1.4"/>`, `<circle cx="12" cy="12" r="3.5" fill="currentColor"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M5.8 5.8l1.4 1.4M16.8 16.8l1.4 1.4M18.2 5.8l-1.4 1.4M7.2 16.8l-1.4 1.4"/>`],
  Trash2: [`<path d="M5 7h14"/><path d="M9 7V5h6v2"/><path d="M7 7l1 13h8l1-13"/><path d="M10 11v5M14 11v5"/>`],
  TriangleAlert: [`<path d="M12 4.5 21 19.5H3L12 4.5Z"/><path d="M12 10v4"/><path d="M12 17h.01"/>`],
  Upload: [`<path d="M12 16V5"/><path d="m7 9 5-5 5 5"/><path d="M5 19h14"/>`],
  User: [`<circle cx="12" cy="9" r="3.2"/><path d="M5.5 19.2a6.5 6.5 0 0 1 13 0"/>`],
  Users: [`<circle cx="9" cy="9" r="2.6"/><circle cx="16" cy="10" r="2.2"/><path d="M4.5 18.5a5 5 0 0 1 9.2-2M13 18.5a4 4 0 0 1 6.5-1.6"/>`],
  Webhook: [`<path d="M12 5a3 3 0 0 0-3 3v1H7a3 3 0 1 0 3 5h1"/><circle cx="17" cy="8" r="2"/><circle cx="7" cy="17" r="2"/>`],
  WrapText: [`<path d="M4 7h16M4 12h10a3 3 0 0 1 0 6H9"/><path d="m11 16-2 2 2 2"/>`],
  Wrench: [`<path d="M14.5 6.5a3.5 3.5 0 0 0-4.8 4.6L4.5 16.3 7.7 19.5l5.2-5.2a3.5 3.5 0 0 0 4.6-4.8L15 12l-3-3 2.5-2.5Z"/>`],
  X: [`<path d="M6 6 18 18M18 6 6 18"/>`],
  Archive: [`<rect x="4" y="4" width="16" height="5" rx="1.5"/><path d="M6 9v9.5A1.5 1.5 0 0 0 7.5 20h9a1.5 1.5 0 0 0 1.5-1.5V9"/><path d="M10 14h4"/>`],
};

await mkdir(root, { recursive: true });

const names = Object.keys(icons);
for (const name of names) {
  const [regular, filled] = icons[name];
  const body = filled
    ? `export const ${name} = createIcon(${JSON.stringify(name)}, ${JSON.stringify(regular)}, ${JSON.stringify(filled)});\n`
    : `export const ${name} = createIcon(${JSON.stringify(name)}, ${JSON.stringify(regular)});\n`;
  await writeFile(
    path.join(root, `${name}.tsx`),
    `import { createIcon } from "./create-icon.tsx";\n\n${body}`,
  );
}

const index = `${names.map((name) => `export { ${name} } from "./${name}.tsx";`).join("\n")}\nexport const iconNames = ${JSON.stringify(names)} as const;\n`;
await writeFile(path.join(root, "index.ts"), index);
console.log(`wrote ${names.length} icons`);
