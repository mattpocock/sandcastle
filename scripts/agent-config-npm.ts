// Reading one file out of an npm package tarball (a gzipped tar), in memory.
// npm packs every file under `package/`. Pure: bytes in, bytes out.

import { gunzipSync } from "node:zlib";
import { z } from "zod";
import type { Net } from "./agent-config-source.ts";

const BLOCK = 512;

const field = (header: Uint8Array, start: number, length: number): string => {
  const bytes = header.subarray(start, start + length);
  const end = bytes.indexOf(0);
  return new TextDecoder().decode(end === -1 ? bytes : bytes.subarray(0, end));
};

/** A pax extended header's `path`, if it has one. */
const paxPath = (data: Uint8Array): string | undefined =>
  /(?:^|\n)\d+ path=(?<path>[^\n]*)\n/u.exec(new TextDecoder().decode(data))
    ?.groups?.["path"];

/** The registry tarball URL of an npm package at an exact version. */
export const npmTarballUrl = (name: string, version: string): string =>
  `https://registry.npmjs.org/${name}/-/${name.split("/").at(-1) ?? name}-${version}.tgz`;

const Latest = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/u),
  dist: z.object({ integrity: z.string().regex(/^sha(?:256|384|512)-/u) }),
});

/**
 * The manifest entry (`{ version, integrity }`) that pins the version an npm
 * package's `latest` dist-tag points at, with the registry's integrity hash.
 * Throws when `latest` isn't a plain X.Y.Z release.
 */
export const npmLatest = async (
  net: Net,
  name: string,
): Promise<{ version: string; integrity: string }> => {
  const { version, dist } = Latest.parse(
    await net.json(`https://registry.npmjs.org/${name}/latest`),
  );
  return { version, integrity: dist.integrity };
};

/** The bytes of `path` (e.g. `package/dist/index.d.ts`) in a `.tgz`. */
export const readTarballFile = (tgz: Uint8Array, path: string): Uint8Array => {
  const tar = gunzipSync(tgz);
  let offset = 0;
  let longName: string | undefined;
  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const size = Number.parseInt(field(header, 124, 12).trim() || "0", 8);
    const type = field(header, 156, 1);
    const prefix = field(header, 345, 155);
    const name =
      longName ??
      (prefix === ""
        ? field(header, 0, 100)
        : `${prefix}/${field(header, 0, 100)}`);
    const data = tar.subarray(offset + BLOCK, offset + BLOCK + size);
    longName = type === "x" ? paxPath(data) : undefined;
    if ((type === "0" || type === "") && name === path) return data;
    offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
  }
  throw new Error(`the tarball has no ${path}`);
};
