# Third-party notices

OpenMausBot material is adapted in the files listed below. The adaptations retain the Apache-2.0 license notice and source paths.

The browser harness in `packages/tools` reimplements ideas after reading the projects below. Each note names the license of the checkout that was read. Permissive licenses (MIT, Apache-2.0, BSD) would have allowed a vendored copy with this notice kept beside it. Nothing was copied, including from those repositories. AGPL, Elastic License 2.0, OpenRAIL, and CC-BY material was not copied.

| Project | Checkout | License | What Kitty did |
| --- | --- | --- | --- |
| [browser-use](https://github.com/browser-use/browser-use) | `f109c38` | MIT | Reimplemented the "new control" marker as `freshInteractive`. |
| [browser-use/web-ui](https://github.com/browser-use/web-ui) | `e5355a0` | MIT | No code taken. |
| [Stagehand](https://github.com/browserbase/stagehand) | `e9c01b3` | MIT | Reimplemented one-shot selector repair as `healLabel`. |
| [Skyvern](https://github.com/Skyvern-AI/skyvern) | `8703dc0` | AGPL-3.0 | No code taken. |
| [Agent-E](https://github.com/EmergenceAI/Agent-E) | `f218c3c` | MIT | Reimplemented child-frame field collection. |
| [LaVague](https://github.com/lavague-ai/LaVague) | `9024bb8` | Apache-2.0 | No code taken. |
| [nanobrowser](https://github.com/nanobrowser/nanobrowser) | `09ffdf4` | Apache-2.0 | No code taken. |
| [steel-browser](https://github.com/steel-dev/steel-browser) | `315502d` | Apache-2.0 | No code taken. |
| [Magentic-UI](https://github.com/microsoft/magentic-ui) | `7904a83` | MIT | No code taken. |
| [OmniParser](https://github.com/microsoft/OmniParser) | `a255114` | CC-BY-4.0 | No code or weights taken. |
| [UI-TARS](https://github.com/bytedance/UI-TARS) | `582f3a7` | Apache-2.0 | No code taken. |
| [UI-TARS-desktop](https://github.com/bytedance/UI-TARS-desktop) | `3ac2cb8` | Apache-2.0 | No code taken. |
| [Agent S](https://github.com/simular-ai/Agent-S) | `9c9e192` | Apache-2.0 | No code taken. |
| [OS-Copilot](https://github.com/OS-Copilot/OS-Copilot) | `f720af8` | MIT | No code taken. |
| [Open Interpreter](https://github.com/OpenInterpreter/open-interpreter) | `c2bd7c7` | Apache-2.0 | No code taken. |
| [SeeAct](https://github.com/OSU-NLP-Group/SeeAct) | `2434627` | OpenRAIL-S | No code taken. |
| [Suna / Kortix](https://github.com/kortix-ai/suna) | `7d1e2eb` | Elastic License 2.0 | No code taken. |
| [Anthropic computer-use demo](https://github.com/anthropics/anthropic-quickstarts) | `4a4224b` | MIT | No code taken. |
| [OpenAI CUA sample app](https://github.com/openai/openai-cua-sample-app) | `6dd34b4` | MIT | No code taken. |
| [Playwright MCP](https://github.com/microsoft/playwright-mcp) | `1c32920` | Apache-2.0 | No code taken. |
| [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) | `dff6128` | Apache-2.0 | No code taken. |
| [agent-desktop](https://github.com/vercel-labs/agent-desktop) | `0cb38a8` | Apache-2.0 | No code taken. |
| [OpenManus](https://github.com/FoundationAgents/OpenManus) | `3309bf4` | MIT | No code taken. |
| [OpenMuse](https://github.com/CelestoAI/open-muse) | `06b4ecc` | Apache-2.0 | No code taken. |
| [OpenMausBot](https://github.com/milind-soni/OpenMausBot) | source ZIP from `main` (Apache-2.0) | Apache-2.0 | Adapted `evals/golden/trace/behavior-trace.ts` into `packages/tools/src/golden-trace.ts`; adapted `evals/golden/trace/diff-trace.ts` into `packages/tools/src/golden-trace-diff.ts`; adapted `evals/golden/redact/leak-scan.ts` into `packages/tools/src/golden-leak-scan.ts`. |

Checkouts were shallow clones used for reading. They are not submodules and they are not distributed with Kitty.

`pdfjs-dist` 4.10.38 (Apache-2.0, Mozilla) is an npm dependency of `@agentos/tools`, used by `packages/tools/src/pdf-text.ts` to read PDF text including compressed streams. Its source is not copied into this repository.
