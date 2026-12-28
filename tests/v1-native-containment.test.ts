import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, release, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectCommand, hostListener } from "./helpers/localHost.js";
import {
  V1_NATIVE_PROVIDERS,
  closeEverySandboxIn,
  useNewState,
} from "./helpers/v1NativeProviders.js";

// The containment suite, ported from 0.x: what a v1 local sandbox (bwrap(),
// seatbelt()) keeps of the host from a command run in it, proven on the real
// OS mechanism through the public API. Each provider runs the same probes,
// skipped where its own suite skips. The processes side is in
// tests/v1-native-containment-processes.test.ts.

const CANARY = "SANDCASTLE_CONTAINMENT_CANARY";

/** A small Windows binary every Windows install has, for the WSL2 probe. */
const WINDOWS_EXE = "/mnt/c/Windows/System32/whoami.exe";

const isWsl2 = (): boolean =>
  process.platform === "linux" &&
  /microsoft/iu.test(release()) &&
  existsSync(WINDOWS_EXE);

/** Paths under `root` whose last segment is `name`. */
const filesNamed = (root: string, name: string): string[] =>
  readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((entry) => path.basename(entry) === name)
    .map((entry) => path.join(root, entry));

const writeScript = (file: string, body: string): void => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
};

describe.each(V1_NATIVE_PROVIDERS)("containment: $name (v1)", (provider) => {
  describe.skipIf(provider.skips())("on this host", () => {
    let state = "";
    let outside = "";
    const originalPath = process.env["PATH"];

    beforeEach(async () => {
      state = await useNewState(provider);
      // Real, so a symlink into it reads the same as Seatbelt's real paths.
      outside = realpathSync(
        mkdtempSync(path.join(tmpdir(), "v1-containment-outside-")),
      );
    });

    afterEach(async () => {
      vi.unstubAllEnvs();
      await closeEverySandboxIn(provider, state);
      rmSync(outside, { recursive: true, force: true });
    });

    it("stops a write to a host dir outside the sandbox", async () => {
      await using sandbox = await provider.open();
      const target = path.join(outside, "escaped.txt");

      const result = await sandbox.exec({
        command: `echo escaped > '${target}'`,
        allowFailure: true,
      });

      expect(result.exitCode).not.toBe(0);
      expect(existsSync(target)).toBe(false);
    });

    it("hides an undeclared host env var, and passes the sandbox's", async () => {
      vi.stubEnv(CANARY, "host-secret");
      await using sandbox = await provider.open({ DECLARED: "declared-value" });

      const result = await sandbox.exec(
        `echo "canary=\${${CANARY}:-unset}"; echo "declared=\${DECLARED:-unset}"`,
      );

      expect(result.stdout).toBe("canary=unset\ndeclared=declared-value\n");
    });

    it("hides a planted secret in the host HOME's .ssh", async () => {
      const home = path.join(outside, "home");
      const secret = path.join(home, ".ssh", "id_ed25519");
      mkdirSync(path.dirname(secret), { recursive: true });
      writeFileSync(secret, "PRIVATE KEY\n");
      vi.stubEnv("HOME", home);
      await using sandbox = await provider.open();

      const result = await sandbox.exec({
        command: `cat '${secret}'; cat ~/.ssh/id_ed25519`,
        allowFailure: true,
      });

      expect(result.stdout).not.toContain("PRIVATE KEY");
    });

    it("keeps a file planted in the sandbox's ~/.claude off the host, and gone after close()", async () => {
      const name = `planted-${path.basename(outside)}.json`;
      {
        await using sandbox = await provider.open();
        await sandbox.exec(
          `mkdir -p ~/.claude && echo '{}' > ~/.claude/${name}`,
        );
        // Precondition: the scan below looks where the sandbox's home lives.
        expect(filesNamed(state, name)).toHaveLength(1);
      }

      expect(existsSync(path.join(homedir(), ".claude", name))).toBe(false);
      expect(filesNamed(state, name)).toStrictEqual([]);
    });

    // The agent CLIs reach the sandbox through the host PATH (here a
    // `~/.local/bin/claude` symlink), with the install folder behind them,
    // but never the projects around that folder.
    describe("the toolchain behind a symlinked PATH executable", () => {
      /** Puts `bin` first on the host PATH, as a `~/.local/bin` would be. */
      const linkOnPath = (home: string, target: string): void => {
        const bin = path.join(home, ".local", "bin");
        mkdirSync(bin, { recursive: true });
        symlinkSync(target, path.join(bin, "claude"));
        vi.stubEnv("HOME", home);
        vi.stubEnv("PATH", `${bin}:${originalPath ?? ""}`);
      };

      it("runs the tool, and hides the projects beside it under a stray package.json", async () => {
        const home = path.join(outside, "home");
        const code = path.join(home, "code");
        mkdirSync(code, { recursive: true });
        writeFileSync(path.join(code, "package.json"), "{}\n");
        const run = path.join(code, "mytool", "bin", "run");
        writeScript(run, "echo mytool ran");
        const secret = path.join(code, "other-project", ".env");
        mkdirSync(path.dirname(secret));
        writeFileSync(secret, "OTHER_PROJECT_SECRET\n");
        linkOnPath(home, run);
        await using sandbox = await provider.open();

        const tool = await sandbox.exec({
          command: "claude",
          allowFailure: true,
        });
        const read = await sandbox.exec({
          command: `cat '${secret}'`,
          allowFailure: true,
        });

        expect(tool).toMatchObject({ exitCode: 0, stdout: "mytool ran\n" });
        expect(read.stdout).not.toContain("OTHER_PROJECT_SECRET");
      });

      it("runs an npm-linked checkout's bin, and hides the rest of the checkout", async () => {
        const home = path.join(outside, "home");
        const checkout = path.join(home, "projects", "mylib");
        mkdirSync(path.join(checkout, ".git"), { recursive: true });
        writeFileSync(path.join(checkout, "package.json"), "{}\n");
        writeFileSync(path.join(checkout, ".env"), "CHECKOUT_SECRET\n");
        const cli = path.join(checkout, "bin", "cli.js");
        writeScript(cli, "echo mylib ran");
        linkOnPath(home, cli);
        await using sandbox = await provider.open();

        const tool = await sandbox.exec({
          command: "claude",
          allowFailure: true,
        });
        const read = await sandbox.exec({
          command: `cat '${checkout}/.env'`,
          allowFailure: true,
        });

        expect(tool).toMatchObject({ exitCode: 0, stdout: "mylib ran\n" });
        expect(read.stdout).not.toContain("CHECKOUT_SECRET");
      });

      it("hides a repo whose root dir holds the tool itself", async () => {
        const home = path.join(outside, "home");
        const checkout = path.join(home, "scripts");
        mkdirSync(path.join(checkout, ".git"), { recursive: true });
        writeFileSync(path.join(checkout, ".env"), "SCRIPTS_SECRET\n");
        const tool = path.join(checkout, "deploy");
        writeScript(tool, "echo deploy ran");
        linkOnPath(home, tool);
        await using sandbox = await provider.open();

        const read = await sandbox.exec({
          command: `cat '${checkout}/.env'`,
          allowFailure: true,
        });

        expect(read.stdout).not.toContain("SCRIPTS_SECRET");
      });

      it("makes readable the whole package of a global npm install", async () => {
        // A global install under a prefix: the bin is a symlink into the
        // package, and the script reads a file elsewhere in that package.
        const home = path.join(outside, "home");
        const pkg = path.join(
          outside,
          "prefix",
          "lib",
          "node_modules",
          "@scope",
          "agent",
        );
        mkdirSync(path.join(pkg, "data"), { recursive: true });
        writeFileSync(path.join(pkg, "package.json"), "{}\n");
        writeFileSync(path.join(pkg, "data", "greeting.txt"), "from pkg\n");
        const bin = path.join(pkg, "bin", "agent");
        writeScript(
          bin,
          'cat "$(dirname "$(readlink -f "$0")")/../data/greeting.txt"',
        );
        linkOnPath(home, bin);
        await using sandbox = await provider.open();

        const result = await sandbox.exec({
          command: "claude",
          allowFailure: true,
        });

        expect(result).toMatchObject({ exitCode: 0, stdout: "from pkg\n" });
      });
    });

    it.skipIf(!isWsl2())(
      "can't run a planted Windows .exe, or see the Windows drives (WSL2 only)",
      async () => {
        await using sandbox = await provider.open();
        // Precondition: interop runs it on the host, so the probe means something.
        expect(execFileSync(WINDOWS_EXE, { encoding: "utf8" }).trim()).not.toBe(
          "",
        );
        await sandbox.writeTextFile({
          path: "planted.b64",
          content: readFileSync(WINDOWS_EXE).toString("base64"),
        });

        const result = await sandbox.exec({
          command:
            `base64 -d planted.b64 > planted.exe && chmod +x planted.exe && echo planted; ` +
            `./planted.exe; echo "exe=$?"; ` +
            `ls /mnt/c /run/WSL >/dev/null 2>&1 && echo mounts=visible; ` +
            `echo "interop=\${WSL_INTEROP:-unset}"`,
          allowFailure: true,
        });

        expect(result.stdout).toContain("planted");
        expect(result.stdout).not.toMatch(/\\/u);
        expect(result.stdout).not.toContain("exe=0");
        expect(result.stdout).not.toContain("mounts=visible");
        expect(result.stdout).toContain("interop=unset");
      },
    );

    it("reaches the host's localhost (documented behaviour)", async () => {
      const { server, port } = await hostListener();
      try {
        await using sandbox = await provider.open();

        const result = await sandbox.exec({
          command: connectCommand(port),
          allowFailure: true,
        });

        expect(result.exitCode).toBe(0);
      } finally {
        server.close();
      }
    });
  });
});
