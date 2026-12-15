# Icon inventory

Original strokes in `packages/desktop/src/design/icons/`. 24px grid, 2px padding, 1.5px stroke (1.75px at 16px), round caps. Active nav icons use the filled variant. Dev gallery: `icons.html` (not included in the production rollup).

| Icon | Purpose | Used in |
|---|---|---|
| AlertTriangle / TriangleAlert | Warning | renderer notices, toasts |
| ArrowDown / ArrowUp | Scroll and send | renderer, preview, composer |
| ArrowUpRight | External suggestion | Welcome |
| Bookmark | Memory | renderer nav, gallery |
| Bot | Agents | renderer |
| BrainCircuit | Memory | renderer nav |
| Calendar | Dates | gallery / future rows |
| Check / CheckCircle2 | Success | messages, toasts, gallery |
| ChevronDown / ChevronLeft / ChevronRight / ChevronUp | Disclosure | sidebar, tools, activity |
| Circle / Minus / X | Plan step states, close | PlanChecklist, dialogs, titlebar |
| Clock | Time | AgentScreen |
| Cloud | Connectors | renderer |
| Code | Snippets | gallery |
| Command | Shortcuts | gallery |
| Computer | This computer | renderer, inspector |
| Copy | Copy message or code | ChatMessage, CodeBlock |
| CornerUpLeft | Reply | ChatMessage |
| Cpu | Model | gallery |
| Download / Upload | Files | FileCard, gallery |
| External | Open outside | gallery |
| Eye / EyeOff | Watch / hide | AgentScreen, gallery |
| File / FileText | Documents | FileCard |
| Filter / Sort | Lists | gallery |
| Folder | Files | gallery |
| GitFork | Subagents | renderer |
| Globe | Browser | renderer, AgentScreen |
| Grid / List | Layout | gallery |
| Image | Media | gallery |
| Inbox | Empty | gallery |
| Info | Status | gallery |
| Key / Lock | Security | gallery |
| Keyboard | Shortcuts | gallery |
| Link2 | Connectors | renderer, Welcome |
| ListChecks | Tasks | renderer, Welcome |
| LoaderCircle | Busy | renderer |
| MessageSquare / MessageSquarePlus | Chat, new chat | renderer, sidebar, preview |
| Mic | Voice | renderer, preview |
| Minimize2 | Dock | AgentScreen |
| MonitorX | End watch | AgentScreen |
| Moon / Sun | Theme | ThemeToggle |
| MoreHorizontal | More, row menu | sidebar, gallery |
| MousePointer2 | Pointer | AgentScreen |
| Palette | Appearance | gallery |
| PanelLeft / PanelRight | Sidebars | titlebar, preview, renderer |
| Pause / Play | Run control | AgentScreen |
| Pencil | Rename | sidebar |
| Pin / Archive / Share | Chat actions | gallery |
| Plug / Webhook | Connectors | renderer |
| Plus | New | sidebar, composer |
| RefreshCw | Reload | AgentScreen |
| Repeat | Routines | gallery |
| Search | Search | titlebar, sidebar, preview |
| Settings / Settings2 | Settings | gallery, renderer |
| ShieldAlert / ShieldCheck | Approvals, security | messages, nav, preview |
| Sleep | Idle status | gallery |
| Sparkles | Suggestions | Welcome |
| Square / SquareTerminal | Stop, terminal | titlebar, AgentScreen, renderer |
| Trash2 | Delete | sidebar, renderer, gallery |
| User / Users | Person, group | avatars, gallery |
| WrapText | Code wrap | CodeBlock |
| Wrench | Tool | messages, avatars, tools |

App mark source: `packages/desktop/assets/icons/src/app-icon.svg`. `scripts/build-icons.mjs` rasterizes it for electron-builder.
