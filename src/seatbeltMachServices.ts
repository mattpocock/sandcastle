/**
 * `seatbelt({ machServices })`: extra Mach services a sandbox may register or
 * look up, as Seatbelt rules. Pure: it checks names and returns profile text.
 *
 * A name is written into the profile as a string literal, so it is checked
 * first: no quotes, backslashes, parens, semicolons, whitespace or control
 * characters, and `*` only once, at the end, after a non-empty prefix.
 */

/** Mach services a sandbox may register (`bootstrap_check_in`) or look up (`bootstrap_look_up`). */
export interface SeatbeltMachServices {
  readonly register?: readonly string[];
  readonly lookup?: readonly string[];
}

/** A Mach service name, with an optional trailing `*` for a prefix. */
const NAME = /^[^\s\p{Cc}"\\();*]+\*?$/u;

/** Throws if any name in `services` can't be written into the profile safely. */
export const checkMachServices = (
  provider: string,
  services: SeatbeltMachServices,
): void => {
  for (const [kind, names] of [
    ["register", services.register ?? []],
    ["lookup", services.lookup ?? []],
  ] as const) {
    const bad = names.find((name) => !NAME.test(name));
    if (bad !== undefined) {
      throw new Error(
        `${provider}(): machServices.${kind} has an invalid Mach service name ${JSON.stringify(bad)}. ` +
          `Use a name like "com.example.service", or a prefix like "com.example.*": ` +
          `no quotes, backslashes, parens, semicolons or whitespace, and "*" only at the end, after a non-empty prefix.`,
      );
    }
  }
};

/** `(global-name "…")`, or `(global-name-prefix "…")` for a name ending in `*`. */
const filter = (name: string): string =>
  name.endsWith("*")
    ? `  (global-name-prefix "${name.slice(0, -1)}")`
    : `  (global-name "${name}")`;

const allow = (operation: string, names: readonly string[]): string[] =>
  names.length === 0
    ? []
    : [
        `(allow ${operation}\n${[...new Set(names)].map((name) => filter(name)).join("\n")})`,
      ];

/** The profile rules for `services`, or nothing when it names none. Check them first. */
export const machServiceRules = (
  services: SeatbeltMachServices | undefined,
): string[] => {
  const rules = [
    ...allow("mach-register", services?.register ?? []),
    ...allow("mach-lookup", services?.lookup ?? []),
  ];
  return rules.length === 0
    ? []
    : [
        "; Opt-in (machServices): Mach services the sandbox may register or look up.",
        ...rules,
      ];
};
