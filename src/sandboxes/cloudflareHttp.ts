/**
 * The HTTP client of the Cloudflare sandbox provider (`./cloudflare.ts`): one
 * request to the Sandcastle bridge Worker, with its bearer token and a
 * timeout. It uses `node:http`/`node:https`, so a response body streams.
 */

import { once } from "node:events";
import { Data } from "effect";
import { IncomingMessage, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Readable } from "node:stream";
import { VERSION } from "../version.js";

/** Where the bridge is, and the token it wants. */
export interface Bridge {
  readonly url: string;
  readonly token: string;
}

/** One request to the bridge. */
export interface BridgeRequest {
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  readonly path: string;
  /** A JSON body, or a stream of bytes. */
  readonly body?: unknown;
  /** Fail when the connection is idle this long. */
  readonly timeoutMs: number;
  /** What the request does, for error messages. */
  readonly what: string;
}

/** A failed bridge request: an HTTP error status, or a network error. */
export class CloudflareBridgeError extends Data.TaggedError(
  "CloudflareBridgeError",
)<{
  readonly message: string;
  /** The HTTP status, or `undefined` when no response came back. */
  readonly status: number | undefined;
  readonly cause?: unknown;
}> {}

const isStream = (body: unknown): body is Readable =>
  typeof body === "object" &&
  body !== null &&
  "pipe" in body &&
  typeof body.pipe === "function";

/** Read a whole response body as text. */
export const readText = async (response: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of response as AsyncIterable<unknown>) {
    if (chunk instanceof Uint8Array) chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
};

/** The `error` of a bridge error body, or the body itself. */
const errorText = (text: string): string => {
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "error" in parsed &&
      typeof parsed.error === "string"
    ) {
      return parsed.error;
    }
  } catch {
    // Not JSON: a proxy's error page, say.
  }
  return text.trim().slice(0, 500);
};

/** Reject a response with an error status, naming the bridge's error. */
const checkStatus = async (
  request: BridgeRequest,
  response: IncomingMessage,
): Promise<IncomingMessage> => {
  const status = response.statusCode ?? 0;
  if (status < 400) return response;
  const text = errorText(await readText(response));
  throw new CloudflareBridgeError({
    message: `cloudflare(): ${request.what} failed: HTTP ${String(status)}: ${text}`,
    status,
  });
};

/** Open the request, write its body, and wait for the response. */
const exchange = async (
  bridge: Bridge,
  request: BridgeRequest,
): Promise<IncomingMessage> => {
  const url = new URL(request.path, bridge.url);
  const send = url.protocol === "http:" ? httpRequest : httpsRequest;
  const json = request.body !== undefined && !isStream(request.body);
  const req = send(url, {
    method: request.method,
    headers: {
      Authorization: `Bearer ${bridge.token}`,
      "User-Agent": `ai-hero-sandcastle/${VERSION}`,
      ...(json ? { "Content-Type": "application/json" } : {}),
    },
  });
  // A timeout after the response errors the response body, which its reader sees.
  req.on("error", () => undefined);
  req.setTimeout(request.timeoutMs, () => {
    req.destroy(new Error(`no response for ${String(request.timeoutMs)} ms`));
  });
  if (isStream(request.body)) {
    request.body.on("error", (error) => {
      req.destroy(error);
    });
    request.body.pipe(req);
  } else {
    req.end(json ? JSON.stringify(request.body) : undefined);
  }
  const events: unknown[] = await once(req, "response");
  const [response] = events;
  if (!(response instanceof IncomingMessage)) {
    throw new TypeError("no response");
  }
  return response;
};

/** Send a request to the bridge and resolve to its response, status checked. */
export const bridgeRequest = async (
  bridge: Bridge,
  request: BridgeRequest,
): Promise<IncomingMessage> => {
  const response = await exchange(bridge, request).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    throw new CloudflareBridgeError({
      message: `cloudflare(): ${request.what} failed: ${message}`,
      status: undefined,
      cause: error,
    });
  });
  return checkStatus(request, response);
};

/** Send a request and parse its JSON response body. */
export const bridgeJson = async (
  bridge: Bridge,
  request: BridgeRequest,
): Promise<unknown> => {
  const text = await readText(await bridgeRequest(bridge, request));
  return text === "" ? undefined : (JSON.parse(text) as unknown);
};
