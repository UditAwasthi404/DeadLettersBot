/**
 * Outbound paired local executor. It never listens for general commands.
 * Physical input stays in the logged-in user session.
 */

export interface LocalExecutorClientOptions {
  baseUrl: string;
  token: string;
  pairingCode: string;
  label?: string;
}

export async function pairLocalExecutor(options: LocalExecutorClientOptions): Promise<{
  deviceId: string;
  deviceToken: string;
}> {
  const response = await fetch(`${options.baseUrl.replace(/\/$/, "")}/v1/devices/pair`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${options.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      code: options.pairingCode,
      label: options.label ?? "Local PC",
      capabilities: ["local_vm", "on_my_pc"],
      capacity: 1,
    }),
  });
  const body = (await response.json()) as { ok?: boolean; deviceId?: string; token?: string; error?: string };
  if (!response.ok || !body.deviceId || !body.token) {
    throw new Error(body.error || "local executor pairing failed");
  }
  return { deviceId: body.deviceId, deviceToken: body.token };
}

export async function heartbeatLocalExecutor(input: {
  baseUrl: string;
  token: string;
  deviceId: string;
  deviceToken: string;
}): Promise<boolean> {
  const response = await fetch(`${input.baseUrl.replace(/\/$/, "")}/v1/devices/heartbeat`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${input.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ deviceId: input.deviceId, token: input.deviceToken }),
  });
  return response.ok;
}
