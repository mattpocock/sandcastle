import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  NATIVE_PROVIDERS,
  assertUsable,
  skipsHere,
} from "./helpers/nativeProviders.js";

// A native sandbox's files are host files. A copy into or out of one must
// reach only what the sandbox itself could read or write, wherever its
// symlinks lead. Core copies session files this way.

/** Waits for a copy that may or may not be refused; the test checks what it did. */
const settle = async (copy: Promise<void>): Promise<void> =>
  copy.catch(() => undefined);

describe.each(NATIVE_PROVIDERS.map((provider) => ({ provider })))(
  "copying files with $provider.name",
  ({ provider }) => {
    describe.skipIf(skipsHere(provider))("on this host", () => {
      let work = "";
      let repo = "";
      let shared = "";
      let locked = "";
      let hostFile = "";
      let incoming = "";

      beforeAll(() => {
        assertUsable(provider);
      });

      beforeEach(() => {
        work = realpathSync(
          mkdtempSync(path.join(tmpdir(), "e2e-native-copy-")),
        );
        repo = path.join(work, "repo");
        shared = path.join(work, "shared");
        locked = path.join(work, "locked");
        hostFile = path.join(work, "host.txt");
        incoming = path.join(work, "incoming.txt");
        for (const dir of [repo, shared, locked]) {
          mkdirSync(dir);
        }
        writeFileSync(hostFile, "the host's\n");
        writeFileSync(path.join(locked, "file.txt"), "read-only\n");
        writeFileSync(incoming, "copied in\n");
      });

      afterEach(() => {
        rmSync(work, { recursive: true, force: true });
      });

      const open = async () =>
        provider.make().create({
          worktreePath: repo,
          hostRepoPath: repo,
          mounts: [
            { hostPath: repo, sandboxPath: repo },
            { hostPath: shared, sandboxPath: shared },
            { hostPath: locked, sandboxPath: locked, readonly: true },
          ],
          env: {},
        });

      it("copies in and out through a symlink that stays in the sandbox", async () => {
        const handle = await open();
        try {
          await handle.exec(`ln -s '${shared}' "$HOME/shared"`);
          await handle.copyFileIn(incoming, "/home/agent/shared/new/in.txt");
          const out = path.join(work, "out.txt");
          await handle.copyFileOut("/home/agent/shared/new/in.txt", out);

          expect(readFileSync(path.join(shared, "new", "in.txt"), "utf8")).toBe(
            "copied in\n",
          );
          expect(readFileSync(out, "utf8")).toBe("copied in\n");
        } finally {
          await handle.close();
        }
      });

      it("copies nothing in over a host file a symlink leads to", async () => {
        const handle = await open();
        try {
          await handle.exec(`ln -s '${hostFile}' "$HOME/in.txt"`);

          await settle(handle.copyFileIn(incoming, "/home/agent/in.txt"));
          expect(readFileSync(hostFile, "utf8")).toBe("the host's\n");
        } finally {
          await handle.close();
        }
      });

      it("makes no dirs or files in a host dir a symlink leads to", async () => {
        const handle = await open();
        try {
          await handle.exec(
            `ln -s '${work}' "$HOME/dir" && ln -s '${work}/dangling' "$HOME/dangling"`,
          );

          await settle(
            handle.copyFileIn(incoming, "/home/agent/dir/new/in.txt"),
          );
          await settle(handle.copyFileIn(incoming, "/home/agent/dangling"));
          expect(existsSync(path.join(work, "new"))).toBe(false);
          expect(existsSync(path.join(work, "dangling"))).toBe(false);
        } finally {
          await handle.close();
        }
      });

      it("refuses to copy in over a file in a read-only mount", async () => {
        const handle = await open();
        try {
          await handle.exec(`ln -s '${locked}' "$HOME/locked"`);

          await expect(
            handle.copyFileIn(incoming, "/home/agent/locked/file.txt"),
          ).rejects.toThrow(/Couldn't copy/u);
          expect(readFileSync(path.join(locked, "file.txt"), "utf8")).toBe(
            "read-only\n",
          );
        } finally {
          await handle.close();
        }
      });

      it("copies out a host file a symlink leads to only if the sandbox can read it", async () => {
        const handle = await open();
        const out = path.join(work, "out.txt");
        try {
          await handle.exec(`ln -s '${hostFile}' "$HOME/out.txt"`);
          const read = await handle.exec(`cat "$HOME/out.txt"`);
          await settle(handle.copyFileOut("/home/agent/out.txt", out));

          expect(existsSync(out)).toBe(read.exitCode === 0);
        } finally {
          await handle.close();
        }
      });

      it("writes nothing to a host path outside everything the sandbox sees", async () => {
        // Outside /tmp, which bwrap() maps to the sandbox's own.
        const outside = mkdtempSync(
          path.join(import.meta.dirname, ".native-copy-outside-"),
        );
        const handle = await open();
        try {
          await settle(handle.copyFileIn(incoming, `${outside}/new/in.txt`));
          await settle(
            handle.copyFileIn(incoming, `/home/agent/../..${outside}/in.txt`),
          );

          expect(readdirSync(outside)).toStrictEqual([]);
        } finally {
          await handle.close();
          rmSync(outside, { recursive: true, force: true });
        }
      });
    });
  },
);
