import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Files } from "./files.ts";
import { Shelf } from "./storing/shelf.ts";

const nobody = (what: string) => {
  throw new Error(`${what} here.`);
};

/** For the tests of a module that never opens the library. */
export const noShelf = Layer.succeed(Shelf, {
  list: () => Effect.succeed({ items: [], nextCursor: null, total: null, readAt: null }),
  size: Effect.succeed({ files: 0, bytes: 0 }),
  find: () => nobody("Nobody opens a file"),
  change: () => nobody("Nobody changes a file"),
  replace: () => nobody("Nobody replaces a file"),
  bringBack: () => nobody("Nobody brings a file back"),
  remove: () => nobody("Nobody deletes a file"),
});

/** For the tests of a module that only asks whether there are files. There are none. */
export const noFiles = Layer.merge(
  noShelf,
  Layer.succeed(Files, {
    save: () => nobody("Nobody uploads"),
    readBytes: () => Effect.undefined,
    readPart: () => Effect.undefined,
    use: () => [],
    forget: () => nobody("Nothing is deleted for good"),
    forgetUnnamed: (_, owners) => owners,
    erase: () => Effect.succeed([]),
    keep: () => nobody("Nobody uploads"),
    usersOf: () => Effect.succeed([]),
    describe: () => Effect.succeed(new Map()),
    idsAt: () => Effect.succeed(new Map()),
  }),
);
