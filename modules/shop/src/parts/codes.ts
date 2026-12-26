import { inModule } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { CodeCalls } from "../contract/staff/codes.ts";
import { codeThing, deleteCode, listCodes, saveCode } from "../staff/codes.ts";
import type { Services } from "./services.ts";

/** Discount codes. */
export const codes = {
  things: { code: codeThing },
  layer: CodeCalls.toLayer(
    Effect.map(inModule<Services>(), (handle) => ({
      "shop.codes": handle(listCodes),
      "shop.save_code": handle(saveCode),
      "shop.delete_code": handle(deleteCode),
    })),
  ),
};
