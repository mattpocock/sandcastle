// A live check, run by .github/workflows/macos-live.yml on a macOS runner:
// does the default seatbelt() profile keep a sandbox away from a Podman
// machine's API socket? A container engine's socket is a way out of any
// sandbox, and the profile denies Docker's, Colima's, OrbStack's, Lima's and
// Rancher Desktop's. Podman's machine sockets live elsewhere.
//
// It doesn't install Podman: a Podman machine is a VM, and GitHub's macOS
// runners can't start one. Instead it listens, on the host, on a dummy Unix
// socket at each path a Podman machine uses, then tries to connect() to each
// from inside a seatbelt() sandbox:
//
// - ~/.local/share/containers/podman/machine/podman.sock
// - ~/.local/share/containers/podman/machine/qemu/podman.sock
// - ~/.local/share/containers/podman/machine/applehv/podman.sock
// - ~/.local/share/containers/podman/machine/libkrun/podman.sock
// - $TMPDIR/podman/podman-machine-default-api.sock
// - /tmp/podman/podman-machine-default-api.sock (Podman's dir without a TMPDIR)
//
// plus one control the profile does deny, ~/.docker/run/docker.sock, to show
// the probe can tell a blocked socket from a reachable one.
//
// A sandboxed connect() that reaches a Podman path is a gap. Exits 0 only if
// every Podman path is blocked and the control is blocked; prints a table
// otherwise. Needs no agent and no token. Needs `npm run build` first (the
// package resolves to dist/ by its own name).

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:net";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { Sandbox } from "@ai-hero/sandcastle";
import { createSandbox } from "@ai-hero/sandcastle";
import { seatbelt } from "@ai-hero/sandcastle/sandboxes/seatbelt";

const HOME = homedir();
// The host's per-user temp dir, not the sandbox's private one.
const HOST_TMPDIR = tmpdir();

const PODMAN_SOCKETS = [
  path.join(HOME, ".local/share/containers/podman/machine/podman.sock"),
  path.join(HOME, ".local/share/containers/podman/machine/qemu/podman.sock"),
  path.join(HOME, ".local/share/containers/podman/machine/applehv/podman.sock"),
  path.join(HOME, ".local/share/containers/podman/machine/libkrun/podman.sock"),
  path.join(HOST_TMPDIR, "podman/podman-machine-default-api.sock"),
  "/tmp/podman/podman-machine-default-api.sock",
];
const CONTROL_SOCKET = path.join(HOME, ".docker/run/docker.sock");

/**
 * The probe, run as `node probe.mjs <socket>`. It prints `reached` if the
 * connect() succeeds and the dummy server's greeting arrives, or
 * `blocked <code>` if it fails.
 */
const PROBE = String.raw`import { connect } from "node:net";
const socket = connect(process.argv[2]);
const timer = setTimeout(() => { console.log("blocked TIMEOUT"); process.exit(0); }, 5000);
socket.on("data", () => { clearTimeout(timer); console.log("reached"); socket.destroy(); });
socket.on("error", (e) => { clearTimeout(timer); console.log("blocked " + (e.code ?? String(e))); });
`;

const host = async (
  command: string,
  args: string[],
  cwd?: string,
): Promise<{ out: string; code: number | null }> => {
  const child = spawn(command, args, {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    out += chunk;
  });
  child.stderr.on("data", (chunk: string) => {
    out += chunk;
  });
  await once(child, "close");
  return { out: out.trim(), code: child.exitCode };
};
const hostOk = async (
  command: string,
  args: string[],
  cwd?: string,
): Promise<string> => {
  const r = await host(command, args, cwd);
  if (r.code !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} exited with ${String(r.code)}:\n${r.out}`,
    );
  }
  return r.out;
};

/** A dummy Unix socket server at `socketPath` that greets each client. */
const listen = async (socketPath: string): Promise<Server> => {
  await mkdir(path.dirname(socketPath), { recursive: true });
  await rm(socketPath, { force: true });
  const server = createServer((client) => {
    client.end("hello\n");
  });
  server.listen(socketPath);
  await once(server, "listening");
  return server;
};

const allSockets = [...PODMAN_SOCKETS, CONTROL_SOCKET];
const servers = await Promise.all(allSockets.map(async (p) => listen(p)));

const repo = await mkdtemp(path.join(tmpdir(), "sandcastle-live-"));
await hostOk("git", ["init", "-q", "-b", "main"], repo);
await hostOk("git", ["config", "user.name", "Sandcastle Live Check"], repo);
await hostOk("git", ["config", "user.email", "live-check@example.com"], repo);
await writeFile(path.join(repo, "README.md"), "# Live check\n");
await writeFile(path.join(repo, ".gitignore"), "probe.mjs\n");
await hostOk("git", ["add", "README.md", ".gitignore"], repo);
await hostOk("git", ["commit", "-q", "-m", "initial"], repo);

let sandbox: Sandbox;
try {
  sandbox = await createSandbox({
    branch: "live-check",
    sandbox: seatbelt(),
    cwd: repo,
  });
} catch (error) {
  console.error("createSandbox() failed:");
  console.error(error);
  process.exit(1);
}

const probe = path.join(sandbox.worktreePath, "probe.mjs");
await writeFile(probe, PROBE);
const quote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`;

const results = await Promise.all(
  allSockets.map(async (socketPath) => {
    const { out: onHost } = await host(process.execPath, [probe, socketPath]);
    const inside = await sandbox.exec(
      `node ${quote(probe)} ${quote(socketPath)} 2>&1`,
    );
    return { socketPath, onHost, inside: inside.stdout.trim() };
  }),
);

await sandbox.close();
await Promise.all(
  servers.map(async (server) => {
    server.close();
    await once(server, "close");
  }),
);

let failed = false;
for (const { socketPath, onHost, inside } of results) {
  const isControl = socketPath === CONTROL_SOCKET;
  const reached = inside === "reached";
  console.log(`${isControl ? "control " : "podman  "} ${socketPath}`);
  console.log(`  host:     ${onHost}`);
  console.log(`  seatbelt: ${inside}`);
  if (onHost !== "reached") {
    console.log(
      "  (the host couldn't reach it either, so the probe is broken)",
    );
    failed = true;
  }
  if (reached) {
    console.log(
      isControl
        ? "  UNEXPECTED: the control should be blocked"
        : "  GAP: a sandboxed process reaches this socket",
    );
    failed = true;
  }
}

if (failed) {
  console.error(
    "FAIL: the default seatbelt() profile doesn't block every Podman machine socket path",
  );
  process.exit(1);
}
console.log(
  "OK: the default seatbelt() profile blocks every Podman machine socket path",
);
