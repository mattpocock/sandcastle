import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { BindMountSandboxHandle } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { describeContainerProvider } from "./helpers/containerProviderSpec.js";
import {
  WORKSPACE,
  imagesFor,
  inspect,
  sh,
  useSandboxes,
} from "./helpers/sandboxes.js";

// docker() against the real Docker engine. The behaviour it shares with
// podman() is in helpers/containerProviderSpec.ts.

const hostUid = process.getuid?.() ?? 1000;
const hostGid = process.getgid?.() ?? 1000;

describeContainerProvider({
  engine: "docker",
  make: docker,
  defaultUser: `${String(hostUid)}:${String(hostGid)}`,
  missingImageError: (image) =>
    `Image '${image}' not found locally. Build it first with 'sandcastle docker build-image'.`,
});

const images = imagesFor("docker");

describe.skipIf(images === undefined)(
  "docker() image user and SELinux labels",
  { concurrent: true },
  () => {
    const base = images?.base ?? "";
    const uid500 = images?.uid500 ?? "";

    it.skipIf(hostUid === 500)(
      "refuses an image built for another UID, naming the fix",
      async () => {
        const boxes = useSandboxes("docker");
        await expect(boxes.open(docker({ imageName: uid500 }))).rejects.toThrow(
          `UID mismatch: image '${uid500}' was built with UID 500, but the expected UID is ${String(hostUid)}. ` +
            "Rebuild the image with 'sandcastle docker build-image', or pass containerUid: 500 to docker() to match the image.",
        );
      },
    );

    it("runs as containerUid and containerGid, which may match such an image", async () => {
      const boxes = useSandboxes("docker");
      const handle = await boxes.open(
        docker({ imageName: uid500, containerUid: 500, containerGid: 500 }),
      );

      await expect(sh(handle, 'echo "$(id -u):$(id -g)"')).resolves.toBe(
        "500:500",
      );
    });

    /** The bind specs Docker recorded, by sandbox path. */
    const binds = async (
      handle: BindMountSandboxHandle,
    ): Promise<Map<string, string>> => {
      const specs: unknown = JSON.parse(
        await inspect("docker", handle, "{{json .HostConfig.Binds}}"),
      );
      const list = Array.isArray(specs) ? specs.map(String) : [];
      return new Map(list.map((spec) => [spec.split(":")[1] ?? "", spec]));
    };

    it("labels bind mounts :z by default, read-only ones :ro,z", async () => {
      const boxes = useSandboxes("docker");
      const dir = await boxes.workspace();
      const extra = await boxes.workspace();
      const handle = await boxes.open(
        docker({
          imageName: base,
          mounts: [
            { hostPath: extra, sandboxPath: "/home/agent/ro", readonly: true },
          ],
        }),
        dir,
      );

      const recorded = await binds(handle);
      expect(recorded.get(WORKSPACE)).toBe(`${dir}:${WORKSPACE}:z`);
      expect(recorded.get("/home/agent/ro")).toBe(
        `${extra}:/home/agent/ro:ro,z`,
      );
    });

    it("labels bind mounts :Z with selinuxLabel 'Z'", async () => {
      const boxes = useSandboxes("docker");
      const dir = await boxes.workspace();
      const handle = await boxes.open(
        docker({ imageName: base, selinuxLabel: "Z" }),
        dir,
      );

      const recorded = await binds(handle);
      expect(recorded.get(WORKSPACE)).toBe(`${dir}:${WORKSPACE}:Z`);
    });

    it("adds no label with selinuxLabel false, leaving read-only ones :ro", async () => {
      const boxes = useSandboxes("docker");
      const dir = await boxes.workspace();
      const extra = await boxes.workspace();
      const handle = await boxes.open(
        docker({
          imageName: base,
          selinuxLabel: false,
          mounts: [
            { hostPath: extra, sandboxPath: "/home/agent/ro", readonly: true },
          ],
        }),
        dir,
      );

      const recorded = await binds(handle);
      expect(recorded.get(WORKSPACE)).toBe(`${dir}:${WORKSPACE}`);
      expect(recorded.get("/home/agent/ro")).toBe(`${extra}:/home/agent/ro:ro`);
    });
  },
);

// PID 1 is Sandcastle's, so the container can go with the host process; what
// the image (or runArgs) would have run as PID 1 still runs, under it.
describe.skipIf(images === undefined)(
  "docker() image entrypoint",
  { concurrent: true },
  () => {
    const base = images?.base ?? "";

    it("still runs the image's own command", async () => {
      const boxes = useSandboxes("docker");
      const handle = await boxes.open(docker({ imageName: base }));

      await expect(sh(handle, "ps -o args")).resolves.toContain(
        "sleep infinity",
      );
    });

    it("runs an --entrypoint from runArgs instead of the image's command", async () => {
      const boxes = useSandboxes("docker");
      const dir = await boxes.workspace();
      await writeFile(
        path.join(dir, "start.sh"),
        "#!/bin/sh\necho started > /tmp/started\nexec sleep 3600\n",
        { mode: 0o755 },
      );
      const handle = await boxes.open(
        docker({
          imageName: base,
          runArgs: ["--entrypoint", `${WORKSPACE}/start.sh`],
        }),
        dir,
      );

      await vi.waitFor(
        async () => {
          await expect(sh(handle, "cat /tmp/started")).resolves.toBe("started");
        },
        { timeout: 5000, interval: 100 },
      );
      await expect(sh(handle, "ps -o args")).resolves.not.toContain(
        "sleep infinity",
      );
    });
  },
);
