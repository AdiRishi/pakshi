import * as Logger from "effect/Logger";

import { writeLine } from "./line.ts";
import { CurrentWork, describe } from "./work.ts";

/**
 * Takes the place of Effect's own loggers. Whatever a library logs keeps its error, and not its text,
 * because nobody has looked at what is in that.
 */
export const logOnly = Logger.layer([
  Logger.make(({ cause, fiber, logLevel }) => {
    const work = fiber.getRef(CurrentWork);
    const isBad = logLevel === "Error" || logLevel === "Fatal";
    if (!cause.reasons.length && !isBad) return;
    if (work && isBad) work.hasFailed = true;
    writeLine(isBad ? "error" : "warn", {
      what: "Something else was logged",
      request: work?.request ?? null,
      ...work?.facts,
      ...describe(cause),
    });
  }),
]);
