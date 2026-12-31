# Colab Fast

Colab Fast is an experimental provider for short personal tests. It talks to Qwen4-35B-A3B that you serve yourself on a Google Colab G4 runtime. NVIDIA and xAI stay the providers for hard reasoning. Colab Fast does not join the automatic provider chain.

## Start the notebook

1. Open `notebooks/colab-fast-qwen4.ipynb` in Google Colab.
2. Choose a G4 runtime with an NVIDIA RTX PRO 6000. The first cell stops if that GPU is missing.
3. Run the cells from top to bottom. Do not mount Google Drive.
4. The notebook installs SGLang 1.0.1, downloads `RadixArk/Qwen4-35B-A3B-NVFP4`, starts an OpenAI-compatible server, and opens a temporary HTTPS tunnel.
5. Copy the printed base URL, model id, and API key. The key is new for every session.

The first weight download is about 47 GB and can take longer than the 5–10 minute test window. Later cells print measured time to first token and tokens per second from the smoke test.

Quasar was reviewed and is not used. Its install notes and install script disagree, and the script tracks moving revisions and patches SGLang. The notebook uses the official SGLang release only.

## Connect DeadLettersBot

1. Start the usual stack and open Settings, or open Model.
2. Set the provider to Colab Fast.
3. Paste the base URL, model id, and API key from the notebook.
4. Leave reasoning effort Off for speed, or raise it.
5. Click Test Connection, then Save model.

The key is stored with the app's existing encrypted secret storage. The gateway never returns the key, and it is not written to logs.

If the Colab endpoint is down or times out before the first token, the run continues on the previously selected NVIDIA or xAI provider and the chat says so. A tool that already ran is not repeated. Shell and other risky tools still use the existing approval checks.

While a run is streaming, the working strip shows time to first token and tokens per second.

## Benchmark

With the notebook still running and NVIDIA and xAI keys already configured:

```sh
bun bench/colab-fast.ts
```

The script runs the same short chat, long-context prompt, and multi-step tool task on each configured provider. It prints only measured time to first token, output tokens per second from the provider's completion-token count, total time, and whether the tool task succeeded. A provider that is not configured is skipped.

## Shut down

Run the last notebook cell. It stops the server and the tunnel, then releases the Colab runtime. The printed URL and key stop working after that. Paste the new URL and key the next time you start a session.

## Not verified without a live Colab G4 session

- The G4 GPU name and memory check.
- Native install of SGLang 1.0.1 with the CUDA 13.4 PyTorch wheels on the Colab driver.
- Weight download time, server startup, FlashInfer kernels, and the smoke-test timings.
- Whether `/v1/models` rejects a missing or wrong session key on that server.
- The Cloudflare tunnel URL and a live Test Connection from DeadLettersBot.
- Live fallback from Colab Fast to NVIDIA or xAI.
