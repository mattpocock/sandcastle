/**
 * Copying files in and out of a Cloudflare sandbox, for the Cloudflare
 * sandbox provider (`./cloudflare.ts`). Bytes stream through the bridge, and
 * a directory goes in as one tarball.
 */

import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { shellEscape } from "../AgentProvider.js";
import { bridgeRequest } from "./cloudflareHttp.js";
import { filesPath, uploadFile } from "./cloudflareUpload.js";
import type { FilesContext } from "./cloudflareUpload.js";
import { tarDirectory } from "./cloudflareTar.js";

/** Copy a host directory in as a tarball, unpacked at `sandboxPath`. */
const copyDirIn = async (
  ctx: FilesContext,
  hostPath: string,
  sandboxPath: string,
): Promise<void> => {
  const id = randomUUID();
  const archive = join(tmpdir(), `sandcastle-copyin-${id}.tar.gz`);
  const sandboxArchive = `/tmp/sandcastle-copyin-${id}.tar.gz`;
  try {
    await tarDirectory(archive, hostPath);
    const { size } = await stat(archive);
    await uploadFile(ctx, {
      hostPath: archive,
      sandboxPath: sandboxArchive,
      size,
    });
    const tar = shellEscape(sandboxArchive);
    const dest = shellEscape(sandboxPath);
    // Remove the archive even if extraction fails, keeping its exit code
    await ctx.run(
      `mkdir -p ${dest} && tar -xzf ${tar} -C ${dest}; s=$?; rm -f ${tar}; exit $s`,
    );
  } finally {
    await rm(archive, { force: true });
  }
};

/** The handle's `copyIn`: a file or a directory, keeping a file's mode. */
export const makeCopyIn =
  (ctx: FilesContext) =>
  async (hostPath: string, sandboxPath: string): Promise<void> => {
    const info = await stat(hostPath);
    if (info.isDirectory()) {
      await copyDirIn(ctx, hostPath, sandboxPath);
      return;
    }
    await uploadFile(ctx, { hostPath, sandboxPath, size: info.size });
    const mode = (info.mode % 0o1000).toString(8);
    await ctx.run(`chmod ${mode} ${shellEscape(sandboxPath)}`);
  };

/** The handle's `copyFileOut`: stream one sandbox file to the host. */
export const makeCopyFileOut =
  (ctx: FilesContext) =>
  async (sandboxPath: string, hostPath: string): Promise<void> => {
    const response = await bridgeRequest(ctx.bridge, {
      method: "GET",
      path: filesPath(ctx, sandboxPath),
      timeoutMs: 300_000,
      what: `copying ${sandboxPath} out`,
    });
    await mkdir(dirname(hostPath), { recursive: true });
    await pipeline(response, createWriteStream(hostPath));
  };
