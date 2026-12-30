import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Files } from "./files.ts";

const nobody = (what: string) => {
  throw new Error(`${what} here.`);
};

/** For the tests of a module that only asks whether there are files. There are none. */
export const noFiles = Layer.succeed(Files, {
  save: () => nobody("Nobody uploads"),
  findSame: () => Effect.succeed([]),
  readBytes: () => Effect.undefined,
  readPart: () => Effect.undefined,
  use: () => [],
  forget: () => nobody("Nothing is deleted for good"),
  forgetUnnamed: (_, owners) => owners,
  erase: () => Effect.succeed([]),
  keep: () => nobody("Nobody uploads"),
  usersOf: () => Effect.succeed([]),
  recording: () => Effect.undefined,
  hiddenFromStaff: () => Effect.succeed(new Set<string>()),
  describe: () => Effect.succeed(new Map()),
  idsAt: () => Effect.succeed(new Map()),
});
