import { readFileSync } from "node:fs";
import { defineConfig } from "tsup";
import { z } from "zod";

const pkg = z
  .object({ version: z.string() })
  .parse(JSON.parse(readFileSync("./package.json", "utf8")));

export default defineConfig({
  entry: {
    index: "src/index.ts",
    main: "src/main.ts",
    "sandboxes/docker": "src/sandboxes/docker.ts",
    "sandboxes/podman": "src/sandboxes/podman.ts",
    "sandboxes/vercel": "src/sandboxes/vercel.ts",
    "sandboxes/daytona": "src/sandboxes/daytona.ts",
    "sandboxes/e2b": "src/sandboxes/e2b.ts",
    "sandboxes/modal": "src/sandboxes/modal.ts",
    "sandboxes/no-sandbox": "src/sandboxes/no-sandbox.ts",
    "sandboxes/bwrap": "src/sandboxes/bwrap.ts",
    "sandboxes/seatbelt": "src/sandboxes/seatbelt.ts",
    "sandboxes/sprites": "src/sandboxes/sprites.ts",
    v1: "src/v1.ts",
    "v1/testing": "src/v1/testing.ts",
    "v1/tasks": "src/v1/tasks.ts",
    "v1/sandboxes/bwrap": "src/v1/sandboxes/bwrap.ts",
    "v1/sandboxes/daytona": "src/v1/sandboxes/daytona.ts",
    "v1/sandboxes/docker": "src/v1/sandboxes/docker.ts",
    "v1/sandboxes/podman": "src/v1/sandboxes/podman.ts",
    "v1/sandboxes/e2b": "src/v1/sandboxes/e2b.ts",
    "v1/sandboxes/host": "src/v1/sandboxes/host.ts",
    "v1/sandboxes/modal": "src/v1/sandboxes/modal.ts",
    "v1/sandboxes/seatbelt": "src/v1/sandboxes/seatbelt.ts",
    "v1/sandboxes/sprites": "src/v1/sandboxes/sprites.ts",
    "v1/sandboxes/vercel": "src/v1/sandboxes/vercel.ts",
  },
  format: ["esm"],
  outDir: "dist",
  target: "node18",
  platform: "node",
  splitting: true,
  sourcemap: true,
  clean: true,
  dts: true,
  treeshake: true,
  // Shell scripts Sandcastle writes into a sandbox (src/seatbeltMktemp.sh).
  loader: { ".sh": "text" },
  external: ["@vercel/sandbox", "@daytona/sdk", "e2b", "modal", "@fly/sprites"],
  define: {
    __SANDCASTLE_VERSION__: JSON.stringify(pkg.version),
  },
  // Some bundled CJS dependencies (notably `undici` via `@effect/platform-node`)
  // use `require()` of Node built-ins. ESM has no `require`, so we install one
  // via `createRequire` so the bundled CJS-shaped code keeps working.
  banner: {
    js: [
      "import { createRequire as __sandcastleCreateRequire } from 'node:module';",
      "const require = __sandcastleCreateRequire(import.meta.url);",
    ].join("\n"),
  },
});
