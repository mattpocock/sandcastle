import { Config, Effect } from "effect";
import type { Redact } from "./redaction.js";
import { redactor } from "./redaction.js";
import type { RecordedEvent } from "./SessionRecord.js";
import type { SessionRequest } from "./supervisorProtocol.js";

// Inside the sandbox, while a session runs: masks each event before it goes
// into the session's events file, which `follow()` reads, with the session's
// own `redact`.

/** The value an env var had for the session: its own env first, then the supervisor's. */
const envValue = (
  name: string,
  sessionEnv: Readonly<Record<string, string>>,
): Effect.Effect<readonly [string, string]> => {
  const own = sessionEnv[name];
  if (own !== undefined) {
    return Effect.succeed([name, own]);
  }
  return Config.string(name).pipe(
    Config.withDefault(""),
    Effect.orElseSucceed(() => ""),
    Effect.map((value): readonly [string, string] => [name, value]),
  );
};

/** The values the named env vars had for the session. */
const envValues = (
  names: readonly string[],
  sessionEnv: Readonly<Record<string, string>>,
): Effect.Effect<Record<string, string>> =>
  Effect.all(names.map((name) => envValue(name, sessionEnv))).pipe(
    Effect.map((entries) => Object.fromEntries(entries)),
  );

/** One event with every secret masked. */
const redactEvent = (event: RecordedEvent, redact: Redact): RecordedEvent => {
  switch (event.type) {
    case "text": {
      return { ...event, text: redact(event.text) };
    }
    case "toolCall": {
      return { ...event, args: redact(event.args) };
    }
    case "input": {
      return {
        ...event,
        text: redact(event.text),
        ...(event.from === undefined ? {} : { from: redact(event.from) }),
      };
    }
  }
};

/**
 * Masks an event with the session's `redact`, or not at all when it set
 * none. For the events file, which `follow()` reads while the session runs.
 */
export const liveRedactor = (
  request: SessionRequest,
  sessionEnv: Readonly<Record<string, string>>,
): Effect.Effect<(event: RecordedEvent) => RecordedEvent> => {
  const { redact } = request;
  if (redact === undefined) {
    return Effect.succeed((event) => event);
  }
  return envValues(redact.envVars, sessionEnv).pipe(
    Effect.map((env) => {
      const mask = redactor(redact, env);
      return (event: RecordedEvent) => redactEvent(event, mask);
    }),
  );
};
