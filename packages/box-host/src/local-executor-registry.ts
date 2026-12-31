/**
 * Paired outbound local executor registry.
 * The local service dials out. This module never exposes a general command endpoint.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export interface LocalExecutorRecord {
  deviceId: string;
  accountId: string;
  label: string;
  capabilities: string[];
  capacity: number;
  lastHeartbeatAt: number;
  revoked: boolean;
  tokenHash: string;
}

export interface PairingOffer {
  code: string;
  accountId: string;
  expiresAt: number;
}

const HEARTBEAT_FRESH_MS = 30_000;

export class LocalExecutorRegistry {
  private readonly devices = new Map<string, LocalExecutorRecord>();
  private readonly offers = new Map<string, PairingOffer>();

  constructor(private readonly now: () => number = Date.now) {}

  offer(accountId: string): PairingOffer {
    const offer = {
      code: randomBytes(4).toString("hex"),
      accountId,
      expiresAt: this.now() + 10 * 60_000,
    };
    this.offers.set(offer.code, offer);
    return offer;
  }

  pair(input: {
    code: string;
    accountId: string;
    label: string;
    capabilities: string[];
    capacity: number;
  }): { deviceId: string; token: string } {
    const offer = this.offers.get(input.code);
    if (!offer || offer.accountId !== input.accountId || offer.expiresAt <= this.now()) {
      throw new Error("pairing code is invalid or expired");
    }
    this.offers.delete(input.code);
    const deviceId = `dev-${randomBytes(6).toString("hex")}`;
    const token = randomBytes(24).toString("hex");
    this.devices.set(deviceId, {
      deviceId,
      accountId: input.accountId,
      label: input.label.slice(0, 80),
      capabilities: input.capabilities.slice(0, 20),
      capacity: Math.max(1, Math.min(input.capacity, 8)),
      lastHeartbeatAt: this.now(),
      revoked: false,
      tokenHash: hashToken(token),
    });
    return { deviceId, token };
  }

  heartbeat(deviceId: string, token: string, accountId: string): LocalExecutorRecord {
    const device = this.require(deviceId, token, accountId);
    device.lastHeartbeatAt = this.now();
    this.devices.set(deviceId, device);
    return publicDevice(device);
  }

  revoke(deviceId: string, accountId: string): void {
    const device = this.devices.get(deviceId);
    if (!device || device.accountId !== accountId) throw new Error("device not found");
    device.revoked = true;
    this.devices.set(deviceId, device);
  }

  list(accountId: string): LocalExecutorRecord[] {
    return [...this.devices.values()]
      .filter((device) => device.accountId === accountId)
      .map(publicDevice);
  }

  online(deviceId: string, accountId: string): boolean {
    const device = this.devices.get(deviceId);
    if (!device || device.accountId !== accountId || device.revoked) return false;
    return this.now() - device.lastHeartbeatAt <= HEARTBEAT_FRESH_MS;
  }

  private require(deviceId: string, token: string, accountId: string): LocalExecutorRecord {
    const device = this.devices.get(deviceId);
    if (!device || device.accountId !== accountId) throw new Error("device not found");
    if (device.revoked) throw new Error("device credentials were revoked");
    const expected = Uint8Array.from(Buffer.from(device.tokenHash, "hex"));
    const actual = Uint8Array.from(Buffer.from(hashToken(token), "hex"));
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      throw new Error("device credentials were rejected");
    }
    return { ...device };
  }
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function publicDevice(device: LocalExecutorRecord): LocalExecutorRecord {
  return { ...device, tokenHash: "" };
}

export const localExecutorRegistry = new LocalExecutorRegistry();
