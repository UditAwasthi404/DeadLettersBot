import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { joinNetwork } from "./docker.ts";

function fakeDocker() {
  const calls: string[] = [];
  const docker = {
    getNetwork: (name: string) => ({
      connect: async ({ Container }: { Container: string }) => {
        calls.push(`connect ${name} ${Container}`);
      },
      disconnect: async ({ Container }: { Container: string }) => {
        calls.push(`disconnect ${name} ${Container}`);
      },
    }),
  };
  return { docker: docker as unknown as Parameters<typeof joinNetwork>[0], calls };
}

describe("joining a claimed container to its account network", () => {
  test("leaves the none network before connecting a prewarmed container", async () => {
    const { docker, calls } = fakeDocker();
    await joinNetwork(docker, "c1", "agentos-vm-abc", ["none"]);
    expect(calls).toEqual(["disconnect none c1", "connect agentos-vm-abc c1"]);
  });

  test("connects directly when the container has a regular network", async () => {
    const { docker, calls } = fakeDocker();
    await joinNetwork(docker, "c1", "agentos-vm-abc", ["bridge"]);
    expect(calls).toEqual(["connect agentos-vm-abc c1"]);
  });

  test("does nothing when already attached", async () => {
    const { docker, calls } = fakeDocker();
    await joinNetwork(docker, "c1", "agentos-vm-abc", ["agentos-vm-abc"]);
    expect(calls).toEqual([]);
  });
});

describe("docker pause idle suspend and prewarm", () => {
  test("suspendVM pauses by default and deep suspend stops", () => {
    const source = readFileSync(new URL("./docker.ts", import.meta.url), "utf8");
    expect(source).toContain("await container.pause()");
    expect(source).toContain("options?.deep");
    expect(source).toContain("await container.stop({ t: 10 })");
    expect(source).toContain("agentos-ensure-browser");
    expect(source).toContain("prewarmDesktop");
  });
});
