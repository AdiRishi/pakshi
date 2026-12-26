import type { InputOf } from "@repo/module/contract";
import { Call, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { files } from "../contract/index.ts";
import { Files } from "../files.ts";
import { mostInOneGo } from "../sizes.ts";
import { forVisitors } from "../texts/index.ts";
import { noUpload } from "./find.ts";
import { mostFor, mostMb } from "./parts.ts";

/** Saves a small file that came with the call. */
export const uploadWhole = Effect.fn("files.uploadWhole")(function* ({
  accepts: { image, types, maxMb },
}: InputOf<typeof files, "upload">) {
  const [file] = (yield* Call).files;
  if (!file || file.size > mostInOneGo)
    return yield* staffRefusal("invalid", forVisitors.said("file.tooLargeAtOnce"));
  const service = yield* Files;
  const id = yield* service.save(file, {
    image,
    ...(types && { types }),
    maxMb: mostFor({ image, maxMb: maxMb ?? mostMb }),
  });
  const saved = (yield* service.describe([id], { private: true })).get(id);
  return saved ?? (yield* noUpload());
});
