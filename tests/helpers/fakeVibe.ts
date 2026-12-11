import path from "node:path";

// A stand-in for Mistral Vibe's `vibe -p --output streaming`. It keeps the
// session where the real CLI does, under `$HOME/.vibe/logs/session`: the
// session's own directory `unified/<id>/`, and the plugin store `plugins/`
// that a resume needs too. It prints a stream recorded from mistral-vibe
// 3.2.3, with the recorded session id swapped for this run's. Like the real
// CLI, it refuses `--model` on a resume, refuses to resume a session it
// doesn't hold, and puts its errors on stderr.
//
// It records the argv, stdin and cwd of each call, one JSON line per call, in
// $FAKE_VIBE_RECORD. Setting $FAKE_VIBE_EXIT makes it exit with that code
// after printing $FAKE_VIBE_STDERR.

/** The recorded `vibe -p --output streaming` run the fake prints. */
export const VIBE_STREAM_FIXTURE = path.join(
  import.meta.dirname,
  "..",
  "fixtures",
  "vibe-3.2.3.stream.ndjson",
);

export const FAKE_VIBE = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i === -1 ? undefined : argv[i + 1];
};
const stdin = fs.readFileSync(0, "utf8");
fs.appendFileSync(
  process.env.FAKE_VIBE_RECORD,
  JSON.stringify({ argv, stdin, cwd: process.cwd() }) + "\\n",
);
const fail = (code, message) => {
  process.stderr.write(message + "\\n");
  process.exit(code);
};
if (process.env.FAKE_VIBE_EXIT) {
  fail(Number(process.env.FAKE_VIBE_EXIT), process.env.FAKE_VIBE_STDERR || "");
}
const resume = flag("--resume");
if (resume !== undefined && argv.includes("--model")) {
  fail(1, "Error: --model only applies to a new session");
}
const id = resume === undefined ? flag("--session-id") : resume;
if (id === undefined) fail(1, "fake vibe: neither --session-id nor --resume");
const store = path.join(process.env.HOME, ".vibe", "logs", "session");
const dir = path.join(store, "unified", id);
if (resume !== undefined && !fs.existsSync(path.join(dir, "meta.json"))) {
  fail(1, "Error: Session not found: " + id);
}
fs.mkdirSync(path.join(dir, "journal"), { recursive: true });
fs.writeFileSync(
  path.join(dir, "meta.json"),
  JSON.stringify({ session_id: id, environment: { working_directory: process.cwd() } }),
);
fs.appendFileSync(path.join(dir, "journal", "0000000000000001.jsonl"), JSON.stringify({ prompt: stdin }) + "\\n");
fs.mkdirSync(path.join(store, "plugins", "blobs", "ab"), { recursive: true });
fs.writeFileSync(path.join(store, "plugins", "blobs", "ab", "abcdef"), "plugin\\n");
const lines = fs.readFileSync(process.env.FAKE_VIBE_STREAM, "utf8").split("\\n").filter(Boolean);
const recordedId = JSON.parse(lines[0]).sessionId;
for (const line of lines) process.stdout.write(line.replaceAll(recordedId, id) + "\\n");
`;
