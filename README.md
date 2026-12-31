# Kitty

A desktop agent that chats, uses the computer, and hands you the files.

![Tour of the chat, the thread, files, and first-run steps](docs/design/screenshots/demo.gif)

[Download the latest release](https://github.com/UditAwasthi404/DeadLettersBot/releases). Tagged builds publish a Windows installer, a macOS disk image, and a Linux AppImage. Those builds are unsigned until a code-signing certificate is configured for the release workflow.

![Empty chat](docs/design/screenshots/fixtures/light-empty.png)

The chat is a centered thread: your messages sit in a pill, the agent's reply is plain text, and a run shows its steps as they happen.

![A score answer with a source and a file preview](docs/design/screenshots/fixtures/light-tools.png)

Files the agent writes open beside the chat. Search, pin, and rename chats from the sidebar. The first launch asks you to connect the runtime, name an agent, and send one task.

```mermaid
flowchart LR
  desktop["Desktop app"] --> gateway["Gateway"]
  gateway --> runner["Turn loop"]
  runner --> model["Model provider"]
  runner --> vm["Browser VM"]
  gateway --> db["Postgres"]
  gateway --> blob["MinIO files"]
```

Kitty is a self-hostable, multi-bot agent runtime. The desktop app is Kitty. Package names and API types still use AgentOS. It combines a TypeScript monorepo, a WebSocket turn gateway, provider adapters, a Docker-backed browser VM, scoped memory, approvals, peer messages, skills, and routines.

> **Project status:** Phase 1–4 source implementations include the agent runtime, persistent memory and review workflows, approvals and secure handoff, multi-bot messaging and subagents, skills, scheduled and event-driven routines, Google/Microsoft/Salesforce connectors, MCP, signed webhooks, a typed SDK, and a Radix Themes desktop app. Compose self-hosting and a Kubernetes Helm chart are included. Remaining release gates are documented in [Project Status](docs/PROJECT_STATUS.md): Docker image/runtime acceptance, fresh-cluster Kubernetes acceptance, live provider credentials, measured performance and task evaluations, installer/signing acceptance, and credentialed package publication.

## Run the app

Requirements: Docker Desktop with Linux containers, Node.js 22, and pnpm 9.15. The first start builds the host and the browser VM image, so it takes several minutes.

From the repository root, copy `.env.example` to `.env`. Set `JWT_SECRET` to a long random value and a model provider key. The default provider is still xAI (`XAI_API_KEY`). That root file is the only env file. Compose reads it when the project directory is the repository root.

```sh
cp .env.example .env
```

```powershell
Copy-Item .env.example .env
```

Start PostgreSQL, Redis, MinIO, the VM image, and the gateway:

```sh
docker compose --project-directory . -f infra/docker/docker-compose.yml up -d --build
```

## Choosing a model provider

`INFERENCE_PROVIDERS` is a comma-separated chain. The first provider answers each turn. A later provider is used when an earlier key is missing, or when a request fails before the first token. The default is `xai`, so an existing `.env` that only sets `XAI_API_KEY` keeps using Grok. When several provider keys are present, cheap roles (intent, summarization, System 1 executor) prefer free or low-cost specialists and fall back across the chain on 402/429/5xx/timeout. Override with `AGENTOS_CHEAP_PROVIDER`, `AGENTOS_FRONTIER_PROVIDER`, or per-role vars such as `AGENTOS_INTENT_PROVIDER`. Set `AGENTOS_AUTO_ROUTE=0` to keep the listed chain exclusive.

| Provider | Key | Default model | Base URL |
| --- | --- | --- | --- |
| `xai` | `XAI_API_KEY` | `grok-4.3` | `https://api.x.ai/v1` |
| `openai` | `OPENAI_API_KEY` | `gpt-4.1` | OpenAI default, or `OPENAI_BASE_URL` |
| `anthropic` | `ANTHROPIC_API_KEY` | `claude-sonnet-4-6` | optional `ANTHROPIC_BASE_URL` |
| `google` (alias `gemini`) | `GEMINI_API_KEY`, `GOOGLE_API_KEY`, or `GOOGLE_GENERATIVE_AI_API_KEY` | `gemini-3.8-flash` (`gemini-3.5-flash-lite` for cheap roles) | Gemini's OpenAI-compatible endpoint |
| `nvidia` (aliases `nvidia-nim`, `nim`) | `NVIDIA_API_KEY` or `NGC_API_KEY` | `nvidia/nemotron-3.5-super-vl-120b-a12b` | `https://integrate.api.nvidia.com/v1` |
| `groq` | `GROQ_API_KEY` | `openai/gpt-oss-120b` (`openai/gpt-oss-20b` for cheap roles) | `https://api.groq.com/openai/v1` |
| `deepseek` | `DEEPSEEK_API_KEY` | `deepseek-v4-pro` (`deepseek-flash` for cheap roles) | `https://api.deepseek.com` |
| `cerebras` | `CEREBRAS_API_KEY` | `gpt-oss-120b` | `https://api.cerebras.ai/v1` |
| `together` | `TOGETHER_API_KEY` | `MiniMaxAI/MiniMax-M3` | `https://api.together.ai/v1` |
| `fireworks` | `FIREWORKS_API_KEY` | `accounts/fireworks/models/llama-v3p3-70b-instruct` | `https://api.fireworks.ai/inference/v1` |
| `openrouter` | `OPENROUTER_API_KEY` | `anthropic/claude-sonnet-4.6` | `https://openrouter.ai/api/v1` |
| `openai-compatible` (aliases `compatible`, `custom`) | `OPENAI_COMPATIBLE_API_KEY` | `gpt-4.1` | `OPENAI_COMPATIBLE_BASE_URL`, required |
| `ollama` | none | `llama3.2` | `OLLAMA_BASE_URL` (default `http://127.0.0.1:11434`, `/v1` is added) |
| `colab-fast` | session key from the Colab notebook | `RadixArk/Qwen4-35B-A3B-NVFP4` | session HTTPS URL from the notebook |

Colab Fast is experimental and stays off the automatic provider chain. Start the notebook, paste the printed URL, model id, and key in the model picker, then use Test Connection. NVIDIA and xAI remain the providers for hard reasoning. See `docs/COLAB_FAST.md`.

`INFERENCE_MODEL` and `INFERENCE_BASE_URL` apply only to the first provider. A model saved on the bot wins over both. `INFERENCE_API_KEY` fills in when that provider's own key is empty. A loopback base URL (Ollama, LM Studio, or another local server) does not need a key. A remote `openai-compatible` URL does.

If the selected provider has no key, startup or the turn fails with the variable name to set. When the chain lists another provider that does have a key, that later provider runs instead. Pinning a provider on the bot does not silently switch: a missing key for that provider is reported.

Tool calling and streaming are on for every provider above. Screenshots are sent when the provider can take images. Set `INFERENCE_VISION=0` to strip them and leave a text note, which is the default for Ollama unless the model name looks like a vision model (`llava`, `gemma3`, and similar). Set `INFERENCE_TOOLS=0` only for a text-only endpoint; the agent then stops with an explicit error because it cannot act without tools.

`INFERENCE_MOCK=1` keeps the deterministic local provider used by tests. It does not call a network.

The gateway listens on `http://localhost:8787`. Confirm it is up:

```sh
curl http://localhost:8787/health
```

```powershell
Invoke-RestMethod http://localhost:8787/health
```

The chat UI is the Electron desktop app. Install dependencies, then run these in two terminals:

```sh
pnpm install
pnpm --filter @agentos/desktop dev
```

```sh
pnpm --filter @agentos/desktop electron
```

In the app, enter your name and email and choose Create account. That creates the first account on the gateway, signs you in, and keeps the session on this computer. The route closes after the first account exists; a later setup uses **I already have a token**. Use ＋ to create a bot. The same session authorizes the `/v1` API and the `/ws` WebSocket.

After editing `.env`, apply it with the same `docker compose ... up -d` command. Stop the stack with:

```sh
docker compose --project-directory . -f infra/docker/docker-compose.yml down
```

PostgreSQL and MinIO data stay in Compose volumes. See [Self Hosting](docs/SELF_HOSTING.md) for TLS, metrics, connectors, and key rotation.

## Signing in with Clerk

App login uses [Clerk](https://dashboard.clerk.com). Gmail, Drive, Calendar, and Microsoft stay on their own OAuth clients in the next section. Clerk does not replace those.

In the Clerk dashboard, create an application and copy the publishable key and the secret key into the repository `.env`:

```powershell
Set-Location D:\CODE\DeadLettersBot
notepad .env
```

Set `CLERK_PUBLISHABLE_KEY` and `VITE_CLERK_PUBLISHABLE_KEY` to the same `pk_test_...` value, and `CLERK_SECRET_KEY` to the `sk_test_...` value. Leave `CLERK_MOCK=0`. Do not wrap the values in quotes.

In the Clerk dashboard, under **Configure**, **Domains** or **Paths** (the names vary by dashboard version), allow these origins and redirect URLs:

- `http://127.0.0.1:5173`
- `http://localhost:5173`

The Electron window is served from port 5173. The gateway on port 8787 only checks the session token; it is not a Clerk redirect URL. Add your Google or Microsoft social connection inside Clerk only if you want Clerk itself to offer those buttons. That is separate from the Gmail and Drive connectors.

Recreate the gateway after saving `.env`:

```powershell
Set-Location D:\CODE\DeadLettersBot
docker compose --project-directory . -f infra/docker/docker-compose.yml up -d --build
```

Then start the desktop app in two PowerShell windows:

```powershell
Set-Location D:\CODE\DeadLettersBot
pnpm install
pnpm --filter @agentos/desktop dev
```

```powershell
Set-Location D:\CODE\DeadLettersBot
pnpm --filter @agentos/desktop electron
```

The gateway field in the app should stay `http://127.0.0.1:8787`. The first Clerk sign-in creates the local account and keeps that user's connectors and bots.

Without Clerk keys, or with `CLERK_MOCK=1` or `INFERENCE_MOCK=1`, the app keeps the local token login so tests and a credential-free run still work. Production requires both Clerk keys and rejects `CLERK_MOCK`.

## Setting up connectors

Connectors are optional. The gateway still runs without them. Gmail, Google Calendar, Google Drive, OneDrive, Outlook, Teams, SharePoint, and Salesforce all use the same callback URL. The desktop Connect button opens that provider, and the provider sends the browser back to the gateway.

Compose publishes the gateway on **127.0.0.1 port 8787** only. On Windows, `localhost` can resolve to an IPv6 address that does not reach that binding, so the OAuth browser returns to a page that never loads. Use this redirect URI exactly, in the provider console and in `.env`:

`http://127.0.0.1:8787/v1/connectors/oauth/callback`

In the desktop app, set the gateway to `http://127.0.0.1:8787` as well. Do not wrap `.env` values in quotes, and do not leave a space at the end of a line. A trailing space or Windows carriage return is enough to make Google or Microsoft reject the client, or to make token encryption fail after consent.

From PowerShell, after you edit `.env`, recreate the gateway so it sees the new values:

```powershell
Set-Location D:\CODE\DeadLettersBot
docker compose --project-directory . -f infra/docker/docker-compose.yml up -d --build
```

`CONNECTOR_ENCRYPTION_KEY` in `.env.example` is an all-zero development key. It is enough on this PC. Replace it before any real account data leaves the machine. Generate one with:

```powershell
-join ((1..32 | ForEach-Object { "{0:x2}" -f (Get-Random -Max 256) }))
```

### Google (Gmail, Calendar, Drive)

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Enable the **Gmail API**, **Google Calendar API**, and **Google Drive API**.
3. Configure the OAuth consent screen as **External**. Add your Gmail address as a test user. Add these scopes:
   - `https://www.googleapis.com/auth/gmail.modify`
   - `https://www.googleapis.com/auth/gmail.send`
   - `https://www.googleapis.com/auth/calendar.events`
   - `https://www.googleapis.com/auth/calendar.readonly`
   - `https://www.googleapis.com/auth/drive`
4. Create an OAuth client ID of type **Web application**. Under **Authorized redirect URIs**, add `http://127.0.0.1:8787/v1/connectors/oauth/callback`. Do not add a trailing slash.
5. Put the client ID in `GOOGLE_OAUTH_CLIENT_ID` and the client secret in `GOOGLE_OAUTH_CLIENT_SECRET`.

Gmail, Calendar, and Drive are separate Connect buttons. Each one asks Google for only that product's scopes, and each stores its own token.

### Microsoft (OneDrive, Outlook, Teams, SharePoint)

1. Open [Azure App registrations](https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade) and choose **New registration**.
2. Supported account types: **Accounts in any organizational directory and personal Microsoft accounts**.
3. Platform: **Web**. Redirect URI: `http://127.0.0.1:8787/v1/connectors/oauth/callback`. A SPA platform will not work with the client secret.
4. Create a client secret under **Certificates & secrets**. Put the application (client) ID in `MICROSOFT_OAUTH_CLIENT_ID` and the secret value in `MICROSOFT_OAUTH_CLIENT_SECRET`.
5. Under **API permissions**, add these Microsoft Graph **delegated** permissions: `offline_access`, `User.Read`, `Files.ReadWrite`, `Mail.ReadWrite`, `Mail.Send`, `Calendars.ReadWrite`.

One Connect action signs in once and covers OneDrive, Outlook Mail, and Outlook Calendar. Personal Microsoft accounts reject Teams and SharePoint scopes, and Microsoft then cancels the entire login, including OneDrive. Leave `MICROSOFT_OAUTH_EXTRA_SCOPES` empty unless the account is a work account and an admin has granted:

`Team.ReadBasic.All` `Channel.ReadBasic.All` `ChannelMessage.Read.All` `ChannelMessage.Send` `Sites.ReadWrite.All`

### Salesforce

Create a connected app, enable OAuth, turn on **Require Proof Key for Code Exchange (PKCE)**, and set the callback to the same `http://127.0.0.1:8787/v1/connectors/oauth/callback` URL. Scopes: `api` and `refresh_token`. Put the consumer key and secret in `SALESFORCE_OAUTH_CLIENT_ID` and `SALESFORCE_OAUTH_CLIENT_SECRET`.

### Use a connector

Restart Compose with the command above. In the desktop app, open **Connectors** and choose **Connect**. Approve the action when a bot calls `ConnectorCall`; sending mail, changing a calendar, and writing files ask for approval. A normal Drive upload may use `text/plain` or `text/plain; charset=utf-8`. Both are accepted.

## Master bot

One bot can be the **master**. It controls this computer: it sees the real screen and moves the real mouse and keyboard in any app. Every other bot keeps using its own browser VM. The master bot can still use that VM when a task is only a website.

Host control is **off** until you turn it on. In Settings, open **This computer**, choose the master bot, and turn on **Control this computer**. The app explains what that allows before it starts. Marking a bot as master is also available when you create a bot. Only one bot on the account can be master; choosing another clears the previous one.

The desktop app asks for permission when you turn this on:

- **Windows:** no extra privacy toggle. The app captures the screen with Electron and sends input from the main process. A border stays on screen while the master bot is in control.
- **macOS:** macOS asks for **Screen Recording** (so the bot can see the display) and **Accessibility** (so it can move the pointer and type). Grant both to DeadLetterBot. Window focus and launching apps also use System Events.
- **Linux:** screen capture uses the desktop session. Typing and clicking use `xdotool` when it is installed; listing windows uses `wmctrl` when it is installed.

Safety controls, all on by default:

- **Kill switch.** `Ctrl+Alt+Shift+K` (on macOS, `⌘+Alt+Shift+K`) works even when DeadLetterBot is not focused. Pressing **Esc twice** while the bot is moving the pointer also stops it, and so does the **Stop** button on the overlay and in the chat. Stopping halts input immediately and ends that run.
- **On-screen border.** A click-through border, the current action, and a marker where the pointer is about to click stay above other windows.
- **You take over.** If you move the mouse or type, the bot pauses and does not resume until you press **Resume**.
- **Confirmation.** Sending a message or email, paying, deleting files, typing into a password field, running a terminal command, and changing system settings ask first. Turn individual categories off under **Ask before**.
- **Action log.** Every host action is stored with the time and a thumbnail when one was captured. It is listed under **This computer**.
- The screen is not captured or sent while host control is off.

Routing: a task that names this PC, a local app, or a local file uses the master bot's host tools. A web-only task stays on the VM browser. Apply the database migration (`pnpm db:migrate`) so the master flag can be saved.

## Workspace

- `packages/box-host` — HTTP/WebSocket gateway, turn runner, queue worker, API routes.
- `packages/agent-core` — prompt assembly, tool catalog, permissions and dispatch.
- `packages/inference` — xAI, OpenAI, Anthropic, Gemini, OpenRouter, OpenAI-compatible, Ollama, mock, and fallback providers.
- `packages/tools` — browser, web, file, shell, host computer, and MCP client tools.
- `packages/shared` — protocol types, Drizzle schema, PostgreSQL, Redis and blob storage.
- `packages/memory` — PostgreSQL memory store.
- `packages/routines` — cron expression parser.
- `packages/connectors` — OAuth PKCE, AES-GCM token storage helpers, and Gmail, Google Calendar/Drive, OneDrive, Outlook, Teams, SharePoint, and Salesforce actions.
- `packages/desktop` — Electron workspace for chat, tool activity, approvals, secure screen handoff, memory, skills, routines, connectors, subagents, webhooks, and settings. Radix Themes supplies accessible controls and dialogs; Lucide supplies icons.
- `packages/sdk` — typed HTTP and gateway client for JavaScript/TypeScript applications.
- `packages/tools/src/mcp.ts` — MCP HTTP JSON-RPC discovery and tool calls.
- Box Host webhook subscriptions — signed turn, routine, and approval event delivery.
- `packages/vm-manager` — Docker and Kubernetes VM backends plus a development no-op manager.
- `docs/` — product, architecture, technical, agent, and phase planning documents.

## Development

Use Node.js 22, pnpm 9.15, and Bun 1.1. Install dependencies with `pnpm install`, then run `pnpm typecheck` and `pnpm lint`. `pnpm dev` starts package development scripts; infrastructure services are in `infra/docker/docker-compose.yml`.

See [Self Hosting](docs/SELF_HOSTING.md), the [Build Plan](docs/BUILD_PLAN.md), and the [Project Status](docs/PROJECT_STATUS.md) for setup notes and remaining work.
Set `METRICS_ENABLED=1` to expose HTTP, turn, inference, step, tool, memory-extraction, and checkpoint latency metrics at `/metrics`. Enable the optional local dashboards with `GRAFANA_ADMIN_PASSWORD=...` and `docker compose --profile observability ...`; restrict metrics access to a trusted network.
