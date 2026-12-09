/**
 * The events the Sandcastle bridge streams for a command, one JSON object a
 * line: `stdout` chunks (base64, with the byte offset after each),
 * `heartbeat`s while idle, then `exit` or `lost`.
 */

/** One event of a command's stream. */
export type ExecEvent =
  | {
      readonly type: "stdout";
      readonly offset: number;
      readonly data: Uint8Array;
    }
  | { readonly type: "heartbeat" }
  | {
      readonly type: "exit";
      readonly exitCode: number;
      readonly stderr: string;
    }
  | { readonly type: "lost" };

const field = (value: object, key: string): unknown =>
  new Map<string, unknown>(Object.entries(value)).get(key);

/** Parse one line of the stream; throws on anything else. */
export const parseEvent = (line: string): ExecEvent => {
  const value: unknown = JSON.parse(line);
  if (typeof value !== "object" || value === null) {
    throw new Error(`cloudflare(): unexpected event from the bridge: ${line}`);
  }
  const type = field(value, "type");
  const offset = field(value, "offset");
  const data = field(value, "data");
  if (
    type === "stdout" &&
    typeof offset === "number" &&
    typeof data === "string"
  ) {
    return { type, offset, data: Buffer.from(data, "base64") };
  }
  const exitCode = field(value, "exitCode");
  const stderr = field(value, "stderr");
  if (
    type === "exit" &&
    typeof exitCode === "number" &&
    typeof stderr === "string"
  ) {
    return { type, exitCode, stderr };
  }
  if (type === "heartbeat" || type === "lost") return { type };
  throw new Error(`cloudflare(): unexpected event from the bridge: ${line}`);
};
