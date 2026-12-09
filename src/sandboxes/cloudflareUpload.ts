/**
 * Uploading host files into a Cloudflare sandbox through the bridge, for
 * `./cloudflareFiles.ts`. A file larger than one request body goes in as
 * parts, which the sandbox joins.
 */

import { createReadStream } from "node:fs";
import { shellEscape } from "../AgentProvider.js";
import { bridgeRequest } from "./cloudflareHttp.js";
import type { Bridge } from "./cloudflareHttp.js";

/** Below Cloudflare's 100 MB request body limit on workers.dev. */
const PART_BYTES = 64 * 1024 * 1024;

/** What copying needs: the bridge, the sandbox, and a way to run a command. */
export interface FilesContext {
  readonly bridge: Bridge;
  readonly sandboxId: string;
  /** Run a setup command; reject when it exits non-zero. */
  readonly run: (command: string) => Promise<void>;
}

/** The bridge path of a sandbox file. */
export const filesPath = (ctx: FilesContext, sandboxPath: string): string =>
  `/v1/sandboxes/${ctx.sandboxId}/files?path=${encodeURIComponent(sandboxPath)}`;

/** A host file, or bytes `[start, end]` of it, bound for a sandbox path. */
interface Upload {
  readonly hostPath: string;
  readonly sandboxPath: string;
  readonly start: number;
  readonly end: number;
}

/** Upload one range of a host file. */
const upload = async (ctx: FilesContext, part: Upload): Promise<void> => {
  const response = await bridgeRequest(ctx.bridge, {
    method: "PUT",
    path: filesPath(ctx, part.sandboxPath),
    body: createReadStream(part.hostPath, { start: part.start, end: part.end }),
    timeoutMs: 300_000,
    what: `copying ${part.hostPath} to ${part.sandboxPath}`,
  });
  response.resume();
};

/** Upload a whole host file of `size` bytes, in parts when it is large. */
export const uploadFile = async (
  ctx: FilesContext,
  file: {
    readonly hostPath: string;
    readonly sandboxPath: string;
    readonly size: number;
  },
): Promise<void> => {
  const { hostPath, sandboxPath, size } = file;
  if (size <= PART_BYTES) {
    await upload(ctx, {
      hostPath,
      sandboxPath,
      start: 0,
      end: Math.max(size - 1, 0),
    });
    return;
  }
  const parts = Array.from(
    { length: Math.ceil(size / PART_BYTES) },
    (_, index) => ({
      hostPath,
      sandboxPath: `${sandboxPath}.sandcastle-part-${String(index)}`,
      start: index * PART_BYTES,
      end: Math.min((index + 1) * PART_BYTES, size) - 1,
    }),
  );
  await Promise.all(parts.map(async (part) => upload(ctx, part)));
  const quoted = parts.map((part) => shellEscape(part.sandboxPath)).join(" ");
  await ctx.run(
    `cat ${quoted} > ${shellEscape(sandboxPath)} && rm -f ${quoted}`,
  );
};
