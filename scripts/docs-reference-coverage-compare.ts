// The allowlist half of the Reference coverage check (docs-reference-coverage.ts):
// the gaps must be exactly the committed allowlist of today's gaps, so a new
// gap fails, and so does a listed one that is gone.

import { referencePageOf } from "./docs-reference-coverage-gaps.ts";
import type { CoverageGaps } from "./docs-reference-coverage-gaps.ts";

/** `[key, name]` for every name in a key -> names record. */
const pairs = (
  record: CoverageGaps["missing"],
): (readonly [string, string])[] =>
  Object.entries(record).flatMap(([key, names]) =>
    names.map((name) => [key, name] as const),
  );

const lacks = (
  record: CoverageGaps["missing"],
  [key, name]: readonly [string, string],
): boolean => !(record[key] ?? []).includes(name);

/** Why a name with no entry needs one. */
const missingMessage = (key: string, name: string): string => {
  switch (key) {
    case "cli": {
      return name.includes(" --")
        ? `the CLI has \`${name}\`, which has no Reference entry under its command's`
        : `the CLI has \`${name}\`, which has no Reference entry`;
    }
    case "config-directory": {
      return `the config directory holds \`${name}\`, which has no Reference entry`;
    }
    case "environment-variables": {
      return `\`${name}\` is an environment variable with no Reference entry`;
    }
    default: {
      return `${key} exports ${name}, which has no Reference entry on ${key === "." ? "a Reference page" : `${referencePageOf(key)}.md`}`;
    }
  }
};

/**
 * Every way the gaps differ from the committed allowlist of today's gaps,
 * one line each: a gap it lacks, and a name it holds that is no longer a gap.
 */
export const compareWithAllowlist = (
  gaps: CoverageGaps,
  allowlist: CoverageGaps,
): string[] => [
  ...pairs(gaps.missing)
    .filter((pair) => lacks(allowlist.missing, pair))
    .map(([key, name]) => missingMessage(key, name)),
  ...pairs(gaps.stale)
    .filter((pair) => lacks(allowlist.stale, pair))
    .map(
      ([slug, anchor]) =>
        `${slug}.md#${anchor} is a Reference entry, but names no export of its entry point, CLI command or flag, config directory file or environment variable`,
    ),
  ...pairs(allowlist.missing)
    .filter((pair) => lacks(gaps.missing, pair))
    .map(
      ([key, name]) =>
        `${name} (${key}) is no longer missing an entry: remove it from the allowlist`,
    ),
  ...pairs(allowlist.stale)
    .filter((pair) => lacks(gaps.stale, pair))
    .map(
      ([slug, anchor]) =>
        `${slug}.md#${anchor} is no longer a stale entry: remove it from the allowlist`,
    ),
];
