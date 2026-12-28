import { inject } from "vitest";
import type { Engine, EngineImages } from "./engines.js";

/** The images built for `engine`, or undefined when the run leaves it out. */
export const imagesFor = (engine: Engine): EngineImages | undefined =>
  inject("localImages")[engine];
