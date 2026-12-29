import { join } from "node:path";

import { addedProtocol, protocolReasons, releasedProtocol } from "@repo/definition/hosting";
import { isForAdded } from "@repo/module/host";
import { keepPromise } from "@repo/testing/promise";
import { expect, it } from "vitest";

import * as contracts from "../../src/contracts.ts";

const all = Object.values(contracts);
/** What a module gives back here isn't JSON, so none from outside can answer it. */
const onlyInside = ["accounts.section"];

it("keeps operation and hook payloads compatible with the recorded module protocol", async () => {
  const kept = keepPromise({
    file: join(import.meta.dirname, "modules.json"),
    asks: "module",
    answers: "Runtime",
    reasons: protocolReasons,
    oldest: addedProtocol,
    released: releasedProtocol,
    numbers: "packages/definition/src/hosting/added-modules.ts",
    parts: Object.fromEntries([
      ...all.flatMap(({ id, operations }) =>
        Object.entries(operations).flatMap(([name, { input, output, who }]) =>
          isForAdded(who) ? [[`${id}.${name}`, { input, output }]] : [],
        ),
      ),
      // At a hook the Runtime sends the input, and the module gives the output back.
      ...all.flatMap(({ id, hooks = {} }) =>
        Object.entries(hooks).flatMap(([name, { input, output }]) =>
          onlyInside.includes(`${id}.${name}`)
            ? []
            : [[`${id}.${name}, a hook`, { input: output, output: input }]],
        ),
      ),
    ]),
  });
  await expect(kept).resolves.toBeUndefined();
});
