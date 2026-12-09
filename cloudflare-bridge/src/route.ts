/**
 * The bridge's routes, all under `/v1/sandboxes/:id`.
 */

import { isSandboxId } from "./http";

/** A parsed route. */
export type Route =
  | { readonly kind: "sandbox"; readonly id: string }
  | { readonly kind: "exec"; readonly id: string }
  | { readonly kind: "events"; readonly id: string; readonly execId: string }
  | { readonly kind: "kill"; readonly id: string; readonly execId: string }
  | { readonly kind: "files"; readonly id: string };

const EXEC_ID = /^[\da-f-]{36}$/u;

/** The route of a URL, or `undefined` when it names none. */
export const parseRoute = (url: URL): Route | undefined => {
  const [v1, sandboxes, id, ...rest] = url.pathname.split("/").slice(1);
  if (v1 !== "v1" || sandboxes !== "sandboxes" || id === undefined) {
    return undefined;
  }
  if (!isSandboxId(id)) return undefined;
  const [first, execId, action] = rest;
  if (first === undefined) return { kind: "sandbox", id };
  if (first === "files" && rest.length === 1) return { kind: "files", id };
  if (first !== "exec") return undefined;
  if (execId === undefined) return { kind: "exec", id };
  if (!EXEC_ID.test(execId) || rest.length !== 3) return undefined;
  if (action === "events") return { kind: "events", id, execId };
  if (action === "kill") return { kind: "kill", id, execId };
  return undefined;
};
